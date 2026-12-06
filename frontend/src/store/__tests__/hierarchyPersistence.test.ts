import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEmptyProject } from '../../data/defaultConfigs';
import { computeInputHash } from '../../engine/hash';
import type { HierarchyIntent } from '../../hierarchy/types';
import { openRepository, type ClientRepository } from '../../storage/indexedDb';
import type { ProjectDocument } from '../../types/domain';
import { createProjectStore, type ProjectGateway } from '../useProjectStore';

const owner = 'user:team:user' as const;
const repositories: ClientRepository[] = [];
afterEach(() => repositories.splice(0).forEach(repository => repository.close()));
const createIntent = (member: string): HierarchyIntent => ({ kind: 'create', id: 'P', title: 'Процесс',
  parentContainerId: null, memberEntityIds: [member] });
async function setup(options: { tree?: boolean; guest?: boolean; canWrite?: () => boolean; api?: ProjectGateway } = {}) {
  const repository = await openRepository(`hierarchy-persistence-${crypto.randomUUID()}`);
  repositories.push(repository);
  const project = createEmptyProject('p', options.guest ? 'guest' : 'team');
  const member = project.sheets[0]!.nodes[1]!.id;
  if (options.tree) project.sheets[0]!.hierarchy = { containers: [
    { id: 'P', title: 'Процесс', parentContainerId: null, memberEntityIds: [] },
    { id: 'C', title: 'Участок', parentContainerId: 'P', memberEntityIds: [member] },
  ] };
  const store = createProjectStore({ repository, api: options.api, canWrite: options.canWrite });
  const scopeOwner = options.guest ? 'guest' as const : owner;
  await store.getState().initialize(scopeOwner);
  await store.getState().openProject(project);
  return { repository, store, project, member, scopeOwner };
}
const saved = (store: ReturnType<typeof createProjectStore>) => store.getState().projects.p!;
const history = (store: ReturnType<typeof createProjectStore>) => store.getState().historyBySheetId[JSON.stringify(['p', 'sheet_1'])];

describe('atomic hierarchy commands on the current durable revision', () => {
  it('saves one whole command, undo and redo without touching production data or calculation hash', async () => {
    const { repository, store, member } = await setup();
    const before = structuredClone(saved(store)), digest = computeInputHash(before.sheets[0]!);
    const result = await store.getState().applyHierarchyCommand(store.getState().captureSheetEdit('p', 'sheet_1'), createIntent(member));
    expect(result.status).toBe('ready');
    const applied = structuredClone(saved(store));
    expect(applied.sheets[0]!.hierarchy?.containers).toEqual([
      { id: 'P', title: 'Процесс', parentContainerId: null, memberEntityIds: [member] },
    ]);
    expect(applied.syncMetadata?.localRevision).toBe(1);
    expect(store.getState().outbox).toMatchObject([{ kind: 'UPDATE_PROJECT', expectedServerVersion: 1, localRevision: 1 }]);
    expect(history(store)?.undo).toEqual([before.sheets[0]]);
    const { hierarchy: _tree, ...physical } = applied.sheets[0]!;
    expect(physical).toEqual(before.sheets[0]);
    expect(computeInputHash(applied.sheets[0]!)).toBe(digest);
    await store.getState().undo('p', 'sheet_1');
    expect(saved(store).sheets).toEqual(before.sheets);
    await store.getState().redo('p', 'sheet_1');
    expect(saved(store).sheets).toEqual(applied.sheets);
    expect(saved(store).syncMetadata?.localRevision).toBe(3);
    expect(store.getState().outbox).toMatchObject([{ expectedServerVersion: 1, localRevision: 3 }]);
    expect((await repository.loadOwner(owner)).projects[0]).toEqual(saved(store));
  });

  it.each(['undo', 'redo'] as const)('refuses stale %s after another store edits the same hierarchy without changing its hash', async direction => {
    const { repository, store } = await setup({ tree: true });
    await store.getState().applyHierarchyCommand(store.getState().captureSheetEdit('p', 'sheet_1'),
      { kind: 'rename', containerId: 'P', title: 'Моя правка' });
    if (direction === 'redo') await store.getState().undo('p', 'sheet_1');
    const other = createProjectStore({ repository }); await other.getState().initialize(owner);
    await other.getState().applyHierarchyCommand(other.getState().captureSheetEdit('p', 'sheet_1'),
      { kind: 'rename', containerId: 'P', title: 'Правка другой вкладки' });
    const before = await repository.loadOwner(owner), previousHistory = structuredClone(history(store));
    const visible = structuredClone(saved(store)), visibleOutbox = structuredClone(store.getState().outbox);
    expect(computeInputHash(before.projects[0]!.sheets[0]!)).toBe(computeInputHash(visible.sheets[0]!));
    await expect(store.getState()[direction]('p', 'sheet_1')).rejects.toMatchObject({ code: 'STALE_SHEET_EDIT' });
    expect(await repository.loadOwner(owner)).toEqual(before);
    expect(saved(store)).toEqual(visible);
    expect(store.getState().outbox).toEqual(visibleOutbox);
    expect(history(store)).toEqual(previousHistory);
  });

  it('does not launder stale history when sync refreshes the visible project from another store', async () => {
    const api: ProjectGateway = { getProject: async () => createEmptyProject('p', 'team'),
      updateProject: async project => ({ ...structuredClone(project), version: project.version + 1 }),
      saveLoss: async (_id, loss) => loss, deleteLoss: async () => {} };
    const { repository, store } = await setup({ tree: true, api });
    await store.getState().editSheet('p', 'sheet_1', sheet => { sheet.hierarchy!.containers[0]!.title = 'Local'; });
    const other = createProjectStore({ repository }); await other.getState().initialize(owner);
    await other.getState().editSheet('p', 'sheet_1', sheet => { sheet.hierarchy!.containers[0]!.title = 'Remote'; });
    const previousHistory = structuredClone(history(store));
    await store.getState().sync();
    const before = await repository.loadOwner(owner);
    expect(saved(store)).toEqual(before.projects[0]);
    expect(saved(store).sheets[0]!.hierarchy!.containers[0]!.title).toBe('Remote');
    expect(history(store)).toEqual(previousHistory);
    await expect(store.getState().undo('p', 'sheet_1')).rejects.toMatchObject({ code: 'STALE_SHEET_EDIT' });
    expect(await repository.loadOwner(owner)).toEqual(before);
    expect(history(store)).toEqual(previousHistory);
  });

  it('refuses history after a server ACK changes the whole sheet without advancing localRevision', async () => {
    const api: ProjectGateway = { getProject: async () => createEmptyProject('p', 'team'),
      updateProject: async project => {
        const response = structuredClone(project); response.version += 1;
        response.sheets[0]!.hierarchy!.containers[0]!.title = 'Server'; return response;
      }, saveLoss: async (_id, loss) => loss, deleteLoss: async () => {} };
    const { repository, store } = await setup({ tree: true, api });
    await store.getState().editSheet('p', 'sheet_1', sheet => { sheet.hierarchy!.containers[0]!.title = 'Local'; });
    await store.getState().sync();
    expect(saved(store).syncMetadata?.localRevision).toBe(1);
    const before = await repository.loadOwner(owner), previousHistory = structuredClone(history(store));
    await expect(store.getState().undo('p', 'sheet_1')).rejects.toMatchObject({ code: 'STALE_SHEET_EDIT' });
    expect(await repository.loadOwner(owner)).toEqual(before);
    expect(history(store)).toEqual(previousHistory);
  });

  it('starts a fresh history chain for a new local edit after the durable sheet changed elsewhere', async () => {
    const { repository, store } = await setup({ tree: true });
    await store.getState().editSheet('p', 'sheet_1', sheet => { sheet.hierarchy!.containers[0]!.title = 'Local'; });
    const other = createProjectStore({ repository }); await other.getState().initialize(owner);
    await other.getState().editSheet('p', 'sheet_1', sheet => { sheet.hierarchy!.containers[0]!.title = 'Remote'; });
    const remoteSheet = structuredClone(saved(other).sheets[0]!);
    await store.getState().editSheet('p', 'sheet_1', sheet => { sheet.name = 'Новая локальная правка'; });
    await store.getState().undo('p', 'sheet_1');
    const before = await repository.loadOwner(owner);
    expect(saved(store).sheets[0]).toEqual(remoteSheet);
    await store.getState().undo('p', 'sheet_1');
    expect(await repository.loadOwner(owner)).toEqual(before);
    expect(saved(store).sheets[0]).toEqual(remoteSheet);
  });

  it('keeps the history cursor current for an edit and undo queued together', async () => {
    const { repository, store } = await setup({ tree: true });
    const actions = store.getState(), original = structuredClone(saved(store).sheets[0]!);
    await Promise.all([
      actions.applyHierarchyCommand(actions.captureSheetEdit('p', 'sheet_1'), { kind: 'rename', containerId: 'P', title: 'Queued' }),
      actions.undo('p', 'sheet_1'),
    ]);
    expect(saved(store).sheets[0]).toEqual(original);
    expect(saved(store).syncMetadata?.localRevision).toBe(2);
    expect(history(store)?.undo).toEqual([]);
    expect(history(store)?.redo).toHaveLength(1);
    await actions.redo('p', 'sheet_1');
    expect(saved(store).sheets[0]!.hierarchy!.containers[0]!.title).toBe('Queued');
    expect(saved(store).syncMetadata?.localRevision).toBe(3);
    expect((await repository.loadOwner(owner)).outbox).toMatchObject([{ localRevision: 3, expectedServerVersion: 1 }]);
  });

  it('requires the exact whole empty cascade before removing hierarchy and records one undo', async () => {
    const { repository, store } = await setup({ tree: true });
    const scope = store.getState().captureSheetEdit('p', 'sheet_1');
    const intent: HierarchyIntent = { kind: 'replace_membership', containerId: 'C', memberEntityIds: [] };
    const before = await repository.loadOwner(owner);
    expect(await store.getState().applyHierarchyCommand(scope, intent)).toMatchObject({
      status: 'confirmation_required', plan: { dissolveIds: ['C', 'P'] },
    });
    expect(await store.getState().applyHierarchyCommand(scope, intent, ['C'])).toMatchObject({ status: 'rejected', reason: 'confirmation' });
    expect(await repository.loadOwner(owner)).toEqual(before);
    expect(history(store)).toBeUndefined();
    expect((await store.getState().applyHierarchyCommand(scope, intent, ['P', 'C'])).status).toBe('ready');
    expect(saved(store).sheets[0]).not.toHaveProperty('hierarchy');
    expect(saved(store).sheets[0]!.nodes).toEqual(before.projects[0]!.sheets[0]!.nodes);
    expect(history(store)?.undo).toHaveLength(1);
    await store.getState().undo('p', 'sheet_1');
    expect(saved(store).sheets).toEqual(before.projects[0]!.sheets);
  });

  it.each(['noop', 'invalid'] as const)('does not write or add undo for a %s intent', async mode => {
    const { repository, store } = await setup({ tree: true });
    const before = await repository.loadOwner(owner);
    const result = await store.getState().applyHierarchyCommand(store.getState().captureSheetEdit('p', 'sheet_1'),
      { kind: 'rename', containerId: 'P', title: mode === 'noop' ? 'Процесс' : '' });
    expect(result.status).toBe(mode === 'noop' ? 'noop' : 'rejected');
    expect(await repository.loadOwner(owner)).toEqual(before);
    expect(history(store)).toBeUndefined();
  });

  it('rejects an old preview after a same-hash hierarchy edit', async () => {
    const { repository, store, member } = await setup();
    const scope = store.getState().captureSheetEdit('p', 'sheet_1'), digest = computeInputHash(saved(store).sheets[0]!);
    await store.getState().applyHierarchyCommand(scope, createIntent(member));
    expect(computeInputHash(saved(store).sheets[0]!)).toBe(digest);
    const before = await repository.loadOwner(owner), previousHistory = structuredClone(history(store));
    await expect(store.getState().applyHierarchyCommand(scope, { kind: 'rename', containerId: 'P', title: 'Stale' }))
      .rejects.toMatchObject({ code: 'STALE_SHEET_EDIT' });
    expect(await repository.loadOwner(owner)).toEqual(before);
    expect(history(store)).toEqual(previousHistory);
  });

  it('checks the durable revision rather than the visible store copy', async () => {
    const { repository, store, member } = await setup();
    const scope = store.getState().captureSheetEdit('p', 'sheet_1');
    const other = createProjectStore({ repository });
    await other.getState().initialize(owner);
    await other.getState().editSheet('p', 'sheet_1', sheet => { sheet.name = 'Other tab'; });
    expect(saved(store).syncMetadata?.localRevision).toBe(0);
    const before = await repository.loadOwner(owner);
    await expect(store.getState().applyHierarchyCommand(scope, createIntent(member))).rejects.toMatchObject({ code: 'STALE_SHEET_EDIT' });
    expect(await repository.loadOwner(owner)).toEqual(before);
    expect(history(store)).toBeUndefined();
  });

  it('rejects a preview after owner ABA even when IDs and revision match again', async () => {
    const { repository, store, member } = await setup();
    const scope = store.getState().captureSheetEdit('p', 'sheet_1');
    await store.getState().initialize('guest'); await store.getState().initialize(owner);
    const before = await repository.loadOwner(owner);
    await expect(store.getState().applyHierarchyCommand(scope, createIntent(member))).rejects.toMatchObject({ code: 'STALE_SHEET_EDIT' });
    expect(await repository.loadOwner(owner)).toEqual(before);
    expect(history(store)).toBeUndefined();
  });

  it('rechecks permission for hierarchy, ordinary edits and undo', async () => {
    let writable = true;
    const { repository, store, member } = await setup({ canWrite: () => writable });
    await store.getState().applyHierarchyCommand(store.getState().captureSheetEdit('p', 'sheet_1'), createIntent(member));
    const scope = store.getState().captureSheetEdit('p', 'sheet_1');
    writable = false;
    const before = await repository.loadOwner(owner), previousHistory = structuredClone(history(store)), update = vi.fn();
    await expect(store.getState().applyHierarchyCommand(scope, { kind: 'rename', containerId: 'P', title: 'Forbidden' })).rejects.toMatchObject({ code: 'SHEET_READ_ONLY' });
    await expect(store.getState().editSheet('p', 'sheet_1', update)).rejects.toMatchObject({ code: 'SHEET_READ_ONLY' });
    await expect(store.getState().undo('p', 'sheet_1')).rejects.toMatchObject({ code: 'SHEET_READ_ONLY' });
    expect(update).not.toHaveBeenCalled();
    expect(await repository.loadOwner(owner)).toEqual(before);
    expect(history(store)).toEqual(previousHistory);
  });

  it('preserves invalid hierarchy for recovery and refuses ordinary edits or undo before their callback', async () => {
    const { repository, store, project, member } = await setup();
    project.sheets[0]!.hierarchy = { containers: [] };
    await store.getState().openProject(project);
    const before = await repository.loadOwner(owner), update = vi.fn();
    await expect(store.getState().editSheet('p', 'sheet_1', update)).rejects.toMatchObject({ code: 'INVALID_HIERARCHY' });
    await expect(store.getState().undo('p', 'sheet_1')).rejects.toMatchObject({ code: 'INVALID_HIERARCHY' });
    await expect(store.getState().applyHierarchyCommand(store.getState().captureSheetEdit('p', 'sheet_1'), createIntent(member)))
      .rejects.toMatchObject({ code: 'INVALID_HIERARCHY' });
    expect(update).not.toHaveBeenCalled();
    expect(await repository.loadOwner(owner)).toEqual(before);
  });

  it('refuses a physical edit leaving dangling hierarchy instead of partially saving deletion', async () => {
    const { repository, store, member } = await setup({ tree: true });
    const before = await repository.loadOwner(owner);
    await expect(store.getState().editSheet('p', 'sheet_1', sheet => {
      sheet.nodes = sheet.nodes.filter(node => node.id !== member);
    })).rejects.toMatchObject({ code: 'INVALID_HIERARCHY' });
    expect(await repository.loadOwner(owner)).toEqual(before);
    expect(history(store)).toBeUndefined();
  });

  it('allows exactly one of two previews for the same revision', async () => {
    const { repository, store, member } = await setup();
    const scope = store.getState().captureSheetEdit('p', 'sheet_1');
    const results = await Promise.allSettled([
      store.getState().applyHierarchyCommand(scope, createIntent(member)),
      store.getState().applyHierarchyCommand(scope, { ...createIntent(member), id: 'Other' } as HierarchyIntent),
    ]);
    expect(results.map(result => result.status)).toEqual(['fulfilled', 'rejected']);
    expect(results[1]).toMatchObject({ reason: { code: 'STALE_SHEET_EDIT' } });
    expect((await repository.loadOwner(owner)).outbox).toHaveLength(1);
    expect(saved(store).syncMetadata?.localRevision).toBe(1);
    expect(history(store)?.undo).toHaveLength(1);
  });

  it('captures the submitted intent before yielding to the durable transaction', async () => {
    const { store, member } = await setup();
    const intent: HierarchyIntent = createIntent(member);
    const applying = store.getState().applyHierarchyCommand(store.getState().captureSheetEdit('p', 'sheet_1'), intent);
    if (intent.kind === 'create') intent.title = 'Changed by caller';
    await applying;
    expect(saved(store).sheets[0]!.hierarchy?.containers[0]!.title).toBe('Процесс');
  });

  it('recovers whole guest hierarchy after reopen without queuing team writes', async () => {
    const { repository, store, member } = await setup({ guest: true });
    await store.getState().applyHierarchyCommand(store.getState().captureSheetEdit('p', 'sheet_1'), createIntent(member));
    const recovered = createProjectStore({ repository });
    await recovered.getState().initialize('guest');
    expect(saved(recovered).sheets).toEqual(saved(store).sheets);
    expect(recovered.getState().outbox).toEqual([]);
    expect(saved(recovered).syncMetadata?.localRevision).toBe(1);
  });

  it('keeps a newer same-hash H edit when an earlier project ACK arrives', async () => {
    let finish!: (project: ProjectDocument) => void, began!: () => void;
    const started = new Promise<void>(resolve => { began = resolve; });
    let sent!: ProjectDocument;
    const api: ProjectGateway = { getProject: async () => sent, updateProject: async project => {
      sent = structuredClone(project); began(); return new Promise(resolve => { finish = resolve; });
    }, saveLoss: async (_id, loss) => loss, deleteLoss: async () => {} };
    const { store, member } = await setup({ api });
    await store.getState().renameProject('p', 'Sent');
    const syncing = store.getState().sync(); await started;
    await store.getState().applyHierarchyCommand(store.getState().captureSheetEdit('p', 'sheet_1'), createIntent(member));
    expect(computeInputHash(saved(store).sheets[0]!)).toBe(computeInputHash(sent.sheets[0]!));
    finish({ ...sent, version: 2 }); await syncing;
    expect(saved(store).sheets[0]!.hierarchy?.containers[0]!.id).toBe('P');
    expect(saved(store).syncMetadata?.localRevision).toBe(2);
    expect(store.getState().outbox).toMatchObject([{ expectedServerVersion: 2, localRevision: 2 }]);
  });

  it('reads an exact revision-bound sheet snapshot without creating edits or outbox entries', async () => {
    const { repository, store } = await setup({ tree: true });
    const before = await repository.loadOwner(owner), scope = store.getState().captureSheetEdit('p', 'sheet_1');
    const snapshot = await store.getState().readSheetSnapshot(scope);
    expect(snapshot).toEqual({ projectVersion: 1, localRevision: 0, sheet: before.projects[0]!.sheets[0] });
    snapshot.sheet.name = 'Changed returned copy';
    expect(await repository.loadOwner(owner)).toEqual(before);
    expect(history(store)).toBeUndefined();
  });

  it('refuses a run snapshot from a stale same-hash preview', async () => {
    const { repository, store, member } = await setup();
    const scope = store.getState().captureSheetEdit('p', 'sheet_1');
    await store.getState().applyHierarchyCommand(scope, createIntent(member));
    await expect(store.getState().readSheetSnapshot(scope)).rejects.toMatchObject({ code: 'STALE_SHEET_EDIT' });
    expect(await repository.listDraftRuns(owner)).toEqual([]);
  });

  it('saves the exact whole current hierarchy in a local run without changing project history', async () => {
    const { repository, store } = await setup({ tree: true });
    const scope = store.getState().captureSheetEdit('p', 'sheet_1'), before = await repository.loadOwner(owner);
    const run = { id: 'r', projectId: 'p', sheetId: 'sheet_1', inputSnapshot: structuredClone(saved(store).sheets[0]!) };
    await store.getState().saveDraftRun(scope, run);
    expect(await repository.listDraftRuns(owner)).toEqual([run]);
    expect(await repository.loadOwner(owner)).toEqual(before);
    expect(history(store)).toBeUndefined();
  });

  it('cancels a queued local snapshot when the owner generation changes', async () => {
    const { repository, store } = await setup({ tree: true });
    const scope = store.getState().captureSheetEdit('p', 'sheet_1');
    const run = { id: 'r', projectId: 'p', sheetId: 'sheet_1', inputSnapshot: structuredClone(saved(store).sheets[0]!) };
    const saving = store.getState().saveDraftRun(scope, run);
    const observed = expect(saving).rejects.toMatchObject({ code: 'STALE_SHEET_EDIT' });
    await store.getState().initialize('guest'); await observed;
    expect(await repository.listDraftRuns(owner)).toEqual([]);
    expect(await repository.listDraftRuns('guest')).toEqual([]);
  });

  it('refuses a local snapshot when its caller context expires before the durable transaction', async () => {
    const { repository, store } = await setup({ tree: true });
    const scope = store.getState().captureSheetEdit('p', 'sheet_1'), before = await repository.loadOwner(owner);
    const run = { id: 'r', projectId: 'p', sheetId: 'sheet_1', inputSnapshot: structuredClone(saved(store).sheets[0]!) };
    let active = true;
    const saving = store.getState().saveDraftRun(scope, run, () => active);
    active = false;
    await expect(saving).rejects.toMatchObject({ code: 'STALE_SNAPSHOT' });
    expect(await repository.listDraftRuns(owner)).toEqual([]);
    expect(await repository.loadOwner(owner)).toEqual(before);
  });

  it.each(['UPDATE_PROJECT', 'SAVE_LOSS'] as const)('does not submit or change pending %s through invalid hierarchy', async kind => {
    const update = vi.fn(async (project: ProjectDocument) => project), saveLoss = vi.fn();
    const api: ProjectGateway = { getProject: async () => createEmptyProject('p', 'team'), updateProject: update,
      saveLoss, deleteLoss: async () => {} };
    const { repository, store } = await setup({ api });
    const project = structuredClone(saved(store)); project.sheets[0]!.hierarchy = { containers: [] };
    const base = { ownerKey: owner, projectId: 'p', localRevision: 1, expectedServerVersion: null,
      idempotencyKey: 'pending-key', status: 'pending' as const };
    const operation = kind === 'UPDATE_PROJECT'
      ? { ...base, key: 'project:p', kind, expectedServerVersion: 1 }
      : { ...base, key: 'loss:l', kind, lossId: 'l', submitted: false,
        loss: { id: 'l' } as ProjectDocument['losses'][number] };
    await repository.commit(owner, project, [operation]);
    await store.getState().initialize(owner);
    const before = await repository.loadOwner(owner);
    await store.getState().sync();
    expect(update).not.toHaveBeenCalled(); expect(saveLoss).not.toHaveBeenCalled();
    expect(store.getState().error).toMatchObject({ code: 'INVALID_HIERARCHY' });
    expect(await repository.loadOwner(owner)).toEqual(before);
  });
});
