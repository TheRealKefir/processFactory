import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEmptyProject } from '../../data/defaultConfigs';
import { migrateProjectDocument, type ProjectDocument } from '../../types/domain';
import { ApiClient, ApiError } from '../../api/client';
import { projectFromDto, projectToUpdateDto, type ProjectDto } from '../../api/dto';
import { createProjectStore, type ProjectGateway } from '../../store/useProjectStore';
import { openRepository, type ClientRepository, type OutboxOperation } from '../indexedDb';

const owner = 'user:team:user' as const;
const repositories: ClientRepository[] = [];
afterEach(() => repositories.splice(0).forEach(repository => repository.close()));
function legacy(id = 'p') {
  const project = createEmptyProject(id, 'team');
  project.schemaVersion = 2;
  project.sheets.forEach(sheet => { sheet.schemaVersion = 2; });
  project.version = 7;
  project.syncMetadata = { localRevision: 12, serverVersion: 7, syncState: 'pending' as const, lastSyncedAt: null };
  return project;
}
const pending = (status: 'pending' | 'conflict' = 'pending'): OutboxOperation => ({
  key: 'project:p', ownerKey: owner, projectId: 'p', kind: 'UPDATE_PROJECT', localRevision: 12,
  expectedServerVersion: 5, idempotencyKey: 'keep-original-operation', status,
  ...(status === 'conflict' ? { serverVersion: 9, serverUpdatedAt: '2026-12-02T00:00:00Z' } : {}),
});
function wire(project: ProjectDocument): ProjectDto {
  return { id: project.id, team_id: project.teamId, name: project.name, template_code: project.templateCode,
    schema_version: project.schemaVersion, active_sheet_id: project.activeSheetId,
    compare_baseline_sheet_id: project.compareBaselineSheetId, version: project.version,
    updated_at: project.updatedAt, sheets: project.sheets, losses: project.losses };
}
async function setup() {
  const name = `hierarchy-migration-${crypto.randomUUID()}`, repository = await openRepository(name);
  repositories.push(repository);
  return { name, repository, raw: await openDB(name) };
}

describe('editable migration across durable boundaries', () => {
  it.each(['pending', 'conflict'] as const)('atomically recovers v2 with its exact %s operation and sidecars', async status => {
    const { repository, raw } = await setup();
    try {
      const project = legacy(), operation = pending(status);
      await raw.put('projects', { ownerKey: owner, id: 'p', document: project, lossGenerations: { absent: 4 } });
      await raw.put('outbox', { ownerKey: owner, key: operation.key, operation });
      const snapshot = await repository.loadOwner(owner);
      expect(snapshot.projects).toEqual([migrateProjectDocument(project).document]);
      expect(snapshot.outbox).toEqual([operation]);
      expect(snapshot.lossGenerations).toEqual({ p: { absent: 4 } });
      expect((await raw.get('projects', [owner, 'p'])).document).toEqual(snapshot.projects[0]);
      expect((await raw.get('outbox', [owner, operation.key])).operation).toEqual(operation);
      expect(raw.version).toBe(1);
      expect(await repository.loadOwner(owner)).toEqual(snapshot);
    } finally { raw.close(); }
  });

  it('does not partially migrate earlier projects when another owner record has a future version', async () => {
    const { repository, raw } = await setup();
    try {
      const a = { ownerKey: owner, id: 'a', document: legacy('a') };
      const z = { ownerKey: owner, id: 'z', document: { ...legacy('z'), schemaVersion: 99 } };
      await raw.put('projects', a); await raw.put('projects', z);
      const operation = pending();
      await raw.put('outbox', { ownerKey: owner, key: operation.key, operation });
      await expect(repository.loadOwner(owner)).rejects.toMatchObject({ code: 'UNSUPPORTED_SCHEMA_VERSION' });
      expect(await raw.get('projects', [owner, 'a'])).toEqual(a);
      expect(await raw.get('projects', [owner, 'z'])).toEqual(z);
      expect((await raw.get('outbox', [owner, operation.key])).operation).toEqual(operation);
    } finally { raw.close(); }
  });

  it('presents v3 inside the existing atomic mutation and retains the earliest expected version', async () => {
    const { repository, raw } = await setup();
    try {
      const project = legacy(), operation = pending();
      await raw.put('projects', { ownerKey: owner, id: 'p', document: project });
      await raw.put('outbox', { ownerKey: owner, key: operation.key, operation });
      const next = await repository.mutate(owner, 'p', before => {
        expect(before.project?.schemaVersion).toBe(3);
        expect(before.operations).toEqual([operation]);
        return { project: { ...before.project!, name: 'Edited after upgrade' }, operations: before.operations };
      });
      expect(next.project?.schemaVersion).toBe(3);
      expect(next.operations).toEqual([operation]);
      expect((await raw.get('projects', [owner, 'p'])).document).toEqual(next.project);
    } finally { raw.close(); }
  });

  it('aborts upgrade along with a failing mutation instead of publishing a partial migration', async () => {
    const { repository, raw } = await setup();
    try {
      const record = { ownerKey: owner, id: 'p', document: legacy() };
      await raw.put('projects', record);
      await expect(repository.mutate(owner, 'p', () => { throw new Error('Rejected intent'); })).rejects.toThrow('Rejected intent');
      expect(await raw.get('projects', [owner, 'p'])).toEqual(record);
    } finally { raw.close(); }
  });

  it('migrates editable templates on a copy while historical draft snapshots stay byte-for-byte v2', async () => {
    const { repository, raw } = await setup();
    try {
      const project = legacy();
      const draft = { id: 'old-run', projectId: 'p', sheetId: 'sheet_1', inputSnapshot: project.sheets[0]!,
        analysis: { calculationMetadata: { schemaVersion: 2, engineVersion: '2.1.0-provisional', inputHash: 'immutable-hash' } } };
      await raw.put('projects', { ownerKey: owner, id: 'p', document: project });
      await raw.put('templates', { ownerKey: owner, id: 't', document: project });
      await raw.put('draftRuns', { ownerKey: owner, id: draft.id, run: draft });
      await repository.loadOwner(owner);
      expect((await repository.getTemplate(owner, 't'))?.schemaVersion).toBe(3);
      expect((await raw.get('templates', [owner, 't'])).document).toEqual(project);
      expect(await repository.listDraftRuns(owner)).toEqual([draft]);
      expect((await raw.get('draftRuns', [owner, draft.id])).run).toEqual(draft);
    } finally { raw.close(); }
  });

  it('converts v2 REST editable input/output without changing wire data or server version', () => {
    const project = legacy(), dto = wire(project), before = structuredClone(dto);
    const opened = projectFromDto(dto);
    expect(opened.schemaVersion).toBe(3);
    expect(opened.version).toBe(7);
    expect(opened.sheets[0]!.schemaVersion).toBe(3);
    expect(dto).toEqual(before);
    expect(projectToUpdateDto(project, 5)).toMatchObject({ expected_version: 5, schema_version: 3,
      sheets: [{ schemaVersion: 3 }] });
    expect(project.schemaVersion).toBe(2);
  });

  it('does not PUT merely on opening old server data; the first edit uploads v3 with the original base version', async () => {
    const { repository, raw } = await setup(); raw.close();
    const old = legacy(); delete old.syncMetadata;
    const update = vi.fn(async (project: ProjectDocument) => ({ ...project, version: 8 }));
    const api: ProjectGateway = { getProject: async () => old, updateProject: update,
      saveLoss: async (_id, loss) => loss, deleteLoss: async () => {} };
    const store = createProjectStore({ repository, api, newId: () => 'first-edit-key' });
    await store.getState().initialize(owner);
    await store.getState().openProject(old);
    expect(store.getState().projects.p?.schemaVersion).toBe(3);
    expect(store.getState().outbox).toEqual([]);
    await store.getState().sync();
    expect(update).not.toHaveBeenCalled();
    await store.getState().editSheet('p', 'sheet_1', sheet => { sheet.name = 'First edit'; });
    await store.getState().sync();
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ schemaVersion: 3,
      sheets: [expect.objectContaining({ schemaVersion: 3, name: 'First edit' })] }), 7, 'first-edit-key');
    expect(store.getState().projects.p?.schemaVersion).toBe(3);
  });

  it('retains the upgraded local document and earliest base after a real 409 envelope', async () => {
    const { repository, raw } = await setup();
    const operation = pending(), old = legacy();
    await raw.put('projects', { ownerKey: owner, id: 'p', document: old });
    await raw.put('outbox', { ownerKey: owner, key: operation.key, operation }); raw.close();
    const api: ProjectGateway = { getProject: async () => old,
      updateProject: async () => { throw new ApiError('conflict', 409, {
        code: 'VERSION_CONFLICT', detail: 'conflict', field_errors: [], meta: { server_version: 9 } }); },
      saveLoss: async (_id, loss) => loss, deleteLoss: async () => {} };
    const store = createProjectStore({ repository, api });
    await store.getState().initialize(owner);
    await store.getState().sync();
    expect(store.getState().projects.p?.schemaVersion).toBe(3);
    expect(store.getState().outbox).toEqual([{ ...operation, status: 'conflict', serverVersion: 9,
      serverUpdatedAt: undefined }]);
  });

  it('uploads an imported v2 project as v3 without mutating the caller or sending sync metadata', async () => {
    const project = legacy(), before = structuredClone(project);
    let submitted: Record<string, unknown> | undefined;
    const client = new ApiClient({ fetch: async (_url, init) => {
      submitted = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify(wire(project)), { status: 201 });
    } });
    const opened = await client.createProject('Import', project);
    expect(submitted?.['initial_document']).toMatchObject({ schemaVersion: 3, sheets: [{ schemaVersion: 3 }] });
    expect(submitted?.['initial_document']).not.toHaveProperty('syncMetadata');
    expect(opened.schemaVersion).toBe(3);
    expect(project).toEqual(before);
  });

  it.each(['server', 'overwrite', 'fork'] as const)('resolves %s using migrated old-server sheets without mixed versions', async strategy => {
    const { repository, raw } = await setup();
    const operation = pending('conflict'), old = legacy();
    await raw.put('projects', { ownerKey: owner, id: 'p', document: old });
    await raw.put('outbox', { ownerKey: owner, key: operation.key, operation }); raw.close();
    const server = legacy(); server.version = 9;
    const api: ProjectGateway = { getProject: async () => server, updateProject: async project => project,
      saveLoss: async (_id, loss) => loss, deleteLoss: async () => {} };
    const store = createProjectStore({ repository, api, newId: () => 'fork-id' });
    await store.getState().initialize(owner);
    await store.getState().resolveConflict('p', strategy);
    const resolved = store.getState().projects.p!;
    expect(resolved.schemaVersion).toBe(3);
    expect(resolved.sheets.map(sheet => sheet.schemaVersion)).toEqual(strategy === 'fork' ? [3, 3] : [3]);
    expect(resolved.version).toBe(9);
    expect(server.schemaVersion).toBe(2);
  });
});
