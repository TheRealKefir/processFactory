import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClient } from '../../api/client';
import { projectFromDto, projectToUpdateDto, type ProjectDto } from '../../api/dto';
import { createEmptyProject } from '../../data/defaultConfigs';
import { openRepository, type ClientRepository } from '../../storage/indexedDb';
import type { ProjectDocument } from '../../types/domain';
import { createProjectStore, type ProjectGateway } from '../useProjectStore';

const owner = 'user:team:user' as const;
const unsupported = expect.objectContaining({ code: 'UNSUPPORTED_SCHEMA_VERSION' });
const repositories: ClientRepository[] = [];
afterEach(() => { repositories.splice(0).forEach(repository => repository.close()); });
const document = () => createEmptyProject('p', 'team');
function future(location: 'root' | 'sheet' = 'root') {
  const project = document();
  if (location === 'root') project.schemaVersion = 99;
  else project.sheets[0]!.schemaVersion = 99;
  return project;
}
function wire(project: ProjectDocument): ProjectDto {
  return { id: project.id, team_id: project.teamId, name: project.name, template_code: project.templateCode,
    schema_version: project.schemaVersion, active_sheet_id: project.activeSheetId,
    compare_baseline_sheet_id: project.compareBaselineSheetId, version: project.version,
    updated_at: project.updatedAt, sheets: project.sheets, losses: project.losses };
}
async function setup() {
  const name = `version-boundaries-${crypto.randomUUID()}`;
  const repository = await openRepository(name); repositories.push(repository);
  const store = createProjectStore({ repository });
  await store.getState().initialize(owner);
  await store.getState().openProject(document());
  return { name, repository, store };
}

describe('editable document version boundaries', () => {
  it.each([false, true])('rechecks a template changed by its caller during the pending transaction (existing=%s)', async existing => {
    const { name, repository } = await setup();
    const original = document();
    if (existing) await repository.putTemplate(owner, 'template', original);
    const candidate = document();
    const pending = repository.putTemplate(owner, 'template', candidate);
    candidate.sheets[0]!.schemaVersion = 99;
    await expect(pending).rejects.toThrowError(unsupported);
    const raw = await openDB(name);
    try {
      const record = await raw.get('templates', [owner, 'template']);
      expect(record?.document).toEqual(existing ? original : undefined);
    } finally { raw.close(); }
  });

  it('rejects replacing a raw future template with a supported older document', async () => {
    const { name, repository } = await setup();
    const raw = await openDB(name);
    try {
      const record = { ownerKey: owner, id: 'template', document: future() };
      await raw.put('templates', record);
      await expect(repository.putTemplate(owner, 'template', document())).rejects.toThrowError(unsupported);
      expect(await raw.get('templates', [owner, 'template'])).toEqual(record);
    } finally { raw.close(); }
  });

  it('fails recovery explicitly before analyzing an unsupported local project', async () => {
    const { name, repository } = await setup();
    const raw = await openDB(name), analyze = vi.fn();
    try {
      const record = { ownerKey: owner, id: 'p', document: future() };
      await raw.put('projects', record);
      const recovered = createProjectStore({ repository, analyzeSheet: analyze });
      await expect(recovered.getState().initialize(owner)).rejects.toThrowError(unsupported);
      expect(recovered.getState()).toMatchObject({ loading: false, projects: {}, activeProjectId: null, error: unsupported });
      expect(analyze).not.toHaveBeenCalled();
      expect(await raw.get('projects', [owner, 'p'])).toEqual(record);
    } finally { raw.close(); }
  });

  it('does not acknowledge, rekey or rebase a pending update after a future gateway response', async () => {
    const { repository } = await setup();
    const api: ProjectGateway = { getProject: async () => future(), updateProject: vi.fn(async () => future('sheet')),
      saveLoss: async (_project, loss) => loss, deleteLoss: async () => {} };
    const synced = createProjectStore({ repository, api });
    await synced.getState().initialize(owner);
    await synced.getState().editSheet('p', 'sheet_1', sheet => { sheet.name = 'Local edit'; });
    const before = await repository.loadOwner(owner), history = synced.getState().historyBySheetId;
    await synced.getState().sync();
    expect(api.updateProject).toHaveBeenCalledTimes(1);
    expect(await repository.loadOwner(owner)).toEqual(before);
    expect(synced.getState().historyBySheetId).toEqual(history);
    expect(synced.getState().error).toEqual(unsupported);
  });

  it.each(['server', 'overwrite', 'fork'] as const)('keeps a whole project conflict untouched when %s receives an unsupported server document', async strategy => {
    const { repository, store } = await setup();
    await store.getState().renameProject('p', 'Local pending');
    const pending = await repository.loadOwner(owner);
    const operations = pending.outbox.map(op => ({ ...op, status: 'conflict' as const }));
    await repository.commit(owner, pending.projects[0]!, operations);
    const api: ProjectGateway = { getProject: async () => future(), updateProject: vi.fn(async () => document()),
      saveLoss: async (_project, loss) => loss, deleteLoss: async () => {} };
    const conflicted = createProjectStore({ repository, api });
    await conflicted.getState().initialize(owner);
    const before = await repository.loadOwner(owner);
    await expect(conflicted.getState().resolveConflict('p', strategy)).rejects.toThrowError(unsupported);
    expect(await repository.loadOwner(owner)).toEqual(before);
    expect(conflicted.getState().projects.p).toEqual(before.projects[0]);
    expect(api.updateProject).not.toHaveBeenCalled();
  });

  it.each(['root', 'sheet'] as const)('rejects future %s in both REST DTO directions without changing input', location => {
    const project = future(location), before = structuredClone(project);
    expect(() => projectFromDto(wire(project))).toThrowError(unsupported);
    expect(() => projectToUpdateDto(project, 1)).toThrowError(unsupported);
    expect(project).toEqual(before);
  });

  it('does not POST or PUT an imported future project', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(wire(document()))));
    const client = new ApiClient({ fetch });
    await expect(client.createProject('Future', future())).rejects.toThrowError(unsupported);
    await expect(client.updateProject(future('sheet'), 1)).rejects.toThrowError(unsupported);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['get', 'create', 'update'] as const)('keeps the specific unsupported-version reason on %s response', async method => {
    const client = new ApiClient({ fetch: async () => new Response(JSON.stringify(wire(future('sheet')))) });
    const result = method === 'get' ? client.getProject('p')
      : method === 'create' ? client.createProject('Current') : client.updateProject(document(), 1);
    await expect(result).rejects.toThrowError(unsupported);
  });

  it('rejects the proposed IDB snapshot before changing its existing project or outbox', async () => {
    const { repository, store } = await setup();
    await store.getState().renameProject('p', 'Pending');
    const before = await repository.loadOwner(owner);
    await expect(repository.commit(owner, future(), [])).rejects.toThrowError(unsupported);
    expect(await repository.loadOwner(owner)).toEqual(before);
  });

  it('checks the existing IDB version before invoking a mutation or replacing it with an older server project', async () => {
    const { name, repository, store } = await setup();
    const raw = await openDB(name);
    try {
      const record = { ownerKey: owner, id: 'p', document: future(), lossGenerations: { card: 3 } };
      await raw.put('projects', record);
      const update = vi.fn(() => ({ project: document(), operations: [] }));
      await expect(repository.mutate(owner, 'p', update)).rejects.toThrowError(unsupported);
      expect(update).not.toHaveBeenCalled();
      await expect(store.getState().openProject(document())).rejects.toThrowError(unsupported);
      expect(await raw.get('projects', [owner, 'p'])).toEqual(record);
    } finally { raw.close(); }
  });

  it('reports unsupported local recovery without rewriting any owner records or outbox', async () => {
    const { name, repository } = await setup();
    await repository.commit(owner, { ...document(), id: 'other' }, []);
    const raw = await openDB(name);
    try {
      await raw.put('projects', { ownerKey: owner, id: 'p', document: future('sheet') });
      const before = await raw.getAll('projects');
      const outbox = await raw.getAll('outbox');
      await expect(repository.loadOwner(owner)).rejects.toThrowError(unsupported);
      expect(await raw.getAll('projects')).toEqual(before);
      expect(await raw.getAll('outbox')).toEqual(outbox);
      expect((await repository.loadOwner('guest')).projects).toEqual([]);
    } finally { raw.close(); }
  });

  it('guards template writes and reads while preserving unsupported saved data', async () => {
    const { name, repository } = await setup();
    await repository.putTemplate(owner, 'template', document());
    await expect(repository.putTemplate(owner, 'template', future())).rejects.toThrowError(unsupported);
    expect(await repository.getTemplate(owner, 'template')).toEqual(document());
    const raw = await openDB(name);
    try {
      const record = { ownerKey: owner, id: 'future', document: future() };
      await raw.put('templates', record);
      await expect(repository.getTemplate(owner, 'future')).rejects.toThrowError(unsupported);
      expect(await raw.get('templates', [owner, 'future'])).toEqual(record);
    } finally { raw.close(); }
  });

  it('rejects a new local snapshot of an unsupported input without modifying historical snapshots', async () => {
    const { repository } = await setup();
    const saved = { id: 'run', projectId: 'p', sheetId: 'sheet_1', inputSnapshot: document().sheets[0]! };
    await repository.putDraftRun(owner, saved, 0);
    await expect(repository.putDraftRun(owner, { ...saved, inputSnapshot: future('sheet').sheets[0]! }, 0))
      .rejects.toThrowError(unsupported);
    expect(await repository.listDraftRuns(owner)).toEqual([saved]);
  });

  it('rejects future open before a pending project can swallow it or reset active history', async () => {
    const { repository, store } = await setup();
    await store.getState().editSheet('p', 'sheet_1', sheet => { sheet.name = 'Pending edit'; });
    const before = await repository.loadOwner(owner), state = store.getState();
    await expect(store.getState().openProject(future())).rejects.toThrowError(unsupported);
    expect(await repository.loadOwner(owner)).toEqual(before);
    expect(store.getState().projects).toEqual(state.projects);
    expect(store.getState().historyBySheetId).toEqual(state.historyBySheetId);
    expect(store.getState().activeProjectId).toBe(state.activeProjectId);
  });

  it('rolls back a callback that introduces a future sheet, keeping history and pending operation identity', async () => {
    const { repository, store } = await setup();
    await store.getState().editSheet('p', 'sheet_1', sheet => { sheet.name = 'Pending edit'; });
    const before = await repository.loadOwner(owner), history = store.getState().historyBySheetId;
    await expect(store.getState().editSheet('p', 'sheet_1', sheet => { sheet.schemaVersion = 99; }))
      .rejects.toThrowError(unsupported);
    expect(await repository.loadOwner(owner)).toEqual(before);
    expect(store.getState().historyBySheetId).toEqual(history);
  });
});
