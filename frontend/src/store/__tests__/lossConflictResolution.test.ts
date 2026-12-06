import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiError } from '../../api/client';
import { createEmptyProject, createEmptySheet } from '../../data/defaultConfigs';
import { openRepository, type ClientRepository, type OutboxOperation } from '../../storage/indexedDb';
import type { LossCase8D, ProjectDocument } from '../../types/domain';
import { createProjectStore, type LossConflictDecision, type ProjectGateway } from '../useProjectStore';

const owner = 'user:team:a' as const;
const loss = (id = 'loss', version: number | undefined = 2): LossCase8D => ({ id, version, sheetId: 'sheet_1',
  nodeOrEdgeId: 'node', nodeTitle: id, mudaType: 'Ожидание', observation: `Локальная ${id}`, whys: [], rootWhyIndex: -1,
  ishikawa6M: { Люди: '', Оборудование: '', Материалы: '', Методы: '', Среда: '', Измерения: '' },
  d3Containment: '', d5Action: '', targetMetric: 'vpp', d8Standardization: '', status: 'draft' });
const conflict = () => new ApiError('conflict', 409, { detail: 'Другой конфликт.', code: 'VERSION_CONFLICT',
  field_errors: [], meta: { server_version: 99, server_updated_at: 'stale-conflict-time' } });
const missing = () => new ApiError('http', 404, { detail: 'Ресурс недоступен.', code: 'RESOURCE_NOT_FOUND', field_errors: [] });
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
const repositories: ClientRepository[] = [];
afterEach(() => { repositories.splice(0).forEach(repo => repo.close()); });
type Store = ReturnType<typeof createProjectStore>;
const document = (store: Store) => store.getState().projects.p!;
const operation = (store: Store, id = 'loss') => store.getState().outbox.find((op): op is Extract<OutboxOperation, { kind: 'SAVE_LOSS' }> =>
  op.kind === 'SAVE_LOSS' && op.lossId === id)!;
const byKey = (operations: OutboxOperation[]) => Object.fromEntries(operations.map(op => [op.key, op]));
const decision = (store: Store, strategy: 'server' | 'overwrite' | 'recreate' = 'server', version: number | null = 7): LossConflictDecision =>
  ({ strategy, operationRevision: operation(store).localRevision, operationIdempotencyKey: operation(store).idempotencyKey,
    observedServerVersion: version }) as LossConflictDecision;
async function setup(options: { failure?: ApiError; create?: boolean; absent?: boolean; canWrite?: () => boolean } = {}) {
  const databaseName = `loss-resolution-${crypto.randomUUID()}`;
  const repo = await openRepository(databaseName); repositories.push(repo);
  const server = createEmptyProject('p', 'team'); server.version = 13;
  server.losses = options.absent ? [] : [{ ...loss(), observation: 'Серверная карточка', version: 7, updatedAt: 'server-time' }];
  const local = structuredClone(server); local.version = 2;
  const original = loss(); if (options.create) delete original.version;
  local.losses = [original, loss('other', 3), loss('deleted', 4)];
  const sent: Array<{ loss: LossCase8D; expected: number | null }> = [];
  const api: ProjectGateway = {
    getProject: async () => structuredClone(server), updateProject: async () => { throw conflict(); },
    saveLoss: async (_id, item, expected) => { sent.push({ loss: structuredClone(item), expected }); throw options.failure ?? conflict(); },
    deleteLoss: async () => {},
  };
  const store = createProjectStore({ repository: repo, api, canWrite: options.canWrite });
  await store.getState().initialize(owner); await store.getState().openProject(local);
  await store.getState().saveLoss('p', { ...original, observation: 'Мой конфликтный текст' });
  await store.getState().sync();
  return { store, repo, api, server, sent, databaseName };
}
function pauseRead(api: ProjectGateway) {
  const reading = deferred<void>(), finish = deferred<ProjectDocument>();
  api.getProject = async () => { reading.resolve(); return finish.promise; };
  return { reading: reading.promise, finish: finish.resolve };
}

describe('explicit per-card loss conflict resolution', () => {
  it.each(['server', 'overwrite', 'recreate'] as const)('refuses %s resolution through invalid durable hierarchy without partial writes', async strategy => {
    const { store, repo } = await setup({ absent: strategy === 'recreate' });
    const before = await repo.loadOwner(owner), invalid = structuredClone(before.projects[0]!);
    invalid.sheets[0]!.hierarchy = { containers: [] };
    await repo.commit(owner, invalid, before.outbox);
    const durableBefore = await repo.loadOwner(owner), historyBefore = structuredClone(store.getState().historyBySheetId);
    await expect(store.getState().resolveLossConflict('p', 'loss', decision(store, strategy, strategy === 'recreate' ? null : 7)))
      .rejects.toMatchObject({ code: 'INVALID_HIERARCHY' });
    expect(await repo.loadOwner(owner)).toEqual(durableBefore);
    expect(store.getState().historyBySheetId).toEqual(historyBefore);
    expect(document(store)).toEqual(before.projects[0]);
  });

  it('refuses a read-only conflict resolution before fetching server state', async () => {
    let writable = true;
    const { store, repo, api } = await setup({ canWrite: () => writable });
    let reads = 0;
    api.getProject = async () => { reads += 1; throw new Error('Read-only action reached the server'); };
    const before = await repo.loadOwner(owner), token = decision(store);
    writable = false;
    await expect(store.getState().resolveLossConflict('p', 'loss', token)).rejects.toMatchObject({ code: 'SHEET_READ_ONLY' });
    expect(reads).toBe(0);
    expect(await repo.loadOwner(owner)).toEqual(before);
  });

  it('rechecks write permission in the durable transaction after conflict preview fetch', async () => {
    let writable = true;
    const { store, repo, api, server } = await setup({ canWrite: () => writable });
    const gate = pauseRead(api), before = await repo.loadOwner(owner), token = decision(store);
    const resolving = store.getState().resolveLossConflict('p', 'loss', token);
    await gate.reading;
    writable = false;
    gate.finish(server);
    await expect(resolving).rejects.toMatchObject({ code: 'SHEET_READ_ONLY' });
    expect(await repo.loadOwner(owner)).toEqual(before);
  });

  it('retains a loss-only 409 across edits/reload and refuses the graph resolver and automatic retries', async () => {
    const { store, repo, api, sent } = await setup();
    await expect(store.getState().resolveConflict('p', 'overwrite')).rejects.toThrow('Конфликт проекта не найден');
    await store.getState().saveLoss('p', { ...loss(), observation: 'Повторно сохранённая карточка' });
    const recovered = createProjectStore({ repository: repo, api }); await recovered.getState().initialize(owner);
    await recovered.getState().sync();
    expect(sent).toHaveLength(1);
    expect(operation(recovered)).toMatchObject({ status: 'conflict', loss: { observation: 'Повторно сохранённая карточка' } });
    expect((await recovered.getState().loadLossConflict('p', 'loss')).local.observation).toBe('Повторно сохранённая карточка');
  });

  it('loads cloned preview values without replacing graph, project OCC base or queues', async () => {
    const { store, repo } = await setup();
    await store.getState().editSheet('p', 'sheet_1', sheet => { sheet.name = 'Мой граф'; });
    const before = await repo.loadOwner(owner), history = structuredClone(store.getState().historyBySheetId);
    const view = await store.getState().loadLossConflict('p', 'loss');
    expect(view).toMatchObject({ projectId: 'p', lossId: 'loss', operationRevision: operation(store).localRevision,
      local: { observation: 'Мой конфликтный текст' }, server: { observation: 'Серверная карточка', version: 7 } });
    view.local.observation = 'Не сохранять'; view.server!.observation = 'Не сохранять';
    expect(await repo.loadOwner(owner)).toEqual(before);
    expect(store.getState().historyBySheetId).toEqual(history);
  });

  it.each(['server', 'overwrite'] as const)('resolves one existing card with %s while retaining graph/history/other operations and OCC base', async strategy => {
    const { store, repo, api, sent } = await setup();
    await store.getState().editSheet('p', 'sheet_1', sheet => { sheet.name = 'Независимый граф'; });
    await store.getState().saveLoss('p', { ...loss('other', 3), observation: 'Другая правка' });
    await store.getState().deleteLoss('p', 'deleted');
    const before = structuredClone(document(store)), history = structuredClone(store.getState().historyBySheetId);
    const others = structuredClone(store.getState().outbox.filter(op => op.key !== operation(store).key));
    const old = structuredClone(operation(store));
    await store.getState().resolveLossConflict('p', 'loss', decision(store, strategy));
    const after = document(store);
    expect(after.sheets).toEqual(before.sheets); expect(after.version).toBe(before.version);
    expect(after.syncMetadata).toMatchObject({ serverVersion: before.syncMetadata!.serverVersion,
      localRevision: before.syncMetadata!.localRevision + 1, syncState: 'pending' });
    expect(store.getState().historyBySheetId).toEqual(history);
    expect(byKey(store.getState().outbox.filter(op => op.key !== old.key))).toEqual(byKey(others));
    expect(after.losses.find(item => item.id === 'other')).toEqual(before.losses.find(item => item.id === 'other'));
    if (strategy === 'server') {
      expect(after.losses.find(item => item.id === 'loss')).toMatchObject({ observation: 'Серверная карточка', version: 7 });
      expect(store.getState().outbox.some(op => op.key === old.key)).toBe(false);
    } else {
      expect(operation(store)).toMatchObject({ status: 'pending', expectedServerVersion: 7,
        localRevision: after.syncMetadata!.localRevision, loss: { observation: 'Мой конфликтный текст', version: 7 } });
      expect(operation(store).idempotencyKey).not.toBe(old.idempotencyKey);
      expect(operation(store)).not.toHaveProperty('serverVersion'); expect(operation(store)).not.toHaveProperty('serverUpdatedAt');
      api.updateProject = async (project, expected) => ({ ...project, version: expected + 1 });
      api.saveLoss = async (_id, item, expected) => { sent.push({ loss: structuredClone(item), expected }); return { ...item, version: (expected ?? 0) + 1 }; };
      await store.getState().sync();
      expect(sent.find(item => item.expected === 7)?.loss.observation).toBe('Мой конфликтный текст');
      expect(store.getState().outbox).toEqual([]);
    }
    expect((await repo.loadOwner(owner)).projects[0]?.version).toBe(document(store).version);
  });

  it.each(['server', 'recreate'] as const)('handles a confirmed missing card with %s without adopting a remote project snapshot', async strategy => {
    const { store, api, sent } = await setup({ failure: missing(), absent: true });
    expect(operation(store).status).toBe('conflict');
    const before = structuredClone(document(store));
    await store.getState().resolveLossConflict('p', 'loss', decision(store, strategy, null));
    expect(document(store).sheets).toEqual(before.sheets); expect(document(store).version).toBe(2);
    if (strategy === 'server') {
      expect(document(store).losses.some(item => item.id === 'loss')).toBe(false);
      expect(store.getState().outbox).toEqual([]); expect(document(store).syncMetadata?.syncState).toBe('synced');
    } else {
      expect(operation(store)).toMatchObject({ expectedServerVersion: null, status: 'pending', submitted: false });
      expect(document(store).losses.find(item => item.id === 'loss')).not.toHaveProperty('version');
      expect(document(store).losses.find(item => item.id === 'loss')).not.toHaveProperty('updatedAt');
      api.saveLoss = async (_id, item, expected) => { sent.push({ loss: structuredClone(item), expected }); return { ...item, version: 1 }; };
      await store.getState().sync();
      expect(sent.at(-1)?.expected).toBeNull(); expect(sent.at(-1)?.loss.id).toBe('loss');
      expect(store.getState().outbox).toEqual([]);
    }
  });

  it('resolves an ambiguous POST RESOURCE_ALREADY_EXISTS with the actual card version', async () => {
    const { store } = await setup({ create: true, failure: new ApiError('conflict', 409,
      { detail: 'UUID существует.', code: 'RESOURCE_ALREADY_EXISTS', field_errors: [] }) });
    expect(operation(store)).toMatchObject({ expectedServerVersion: null, submitted: true, status: 'conflict' });
    await store.getState().resolveLossConflict('p', 'loss', decision(store, 'overwrite'));
    expect(operation(store)).toMatchObject({ expectedServerVersion: 7, loss: { version: 7 }, status: 'pending' });
  });

  it.each(['graph-first', 'loss-first'] as const)('preserves two remaining conflicts and their messages when resolving in %s order', async order => {
    const { store } = await setup();
    await store.getState().editSheet('p', 'sheet_1', sheet => { sheet.name = 'Мой конфликтный граф'; });
    await store.getState().saveLoss('p', loss('other', 3)); await store.getState().sync();
    const other = structuredClone(operation(store, 'other')), failure = store.getState().error;
    if (order === 'graph-first') await store.getState().resolveConflict('p', 'overwrite');
    await store.getState().resolveLossConflict('p', 'loss', decision(store));
    if (order === 'loss-first') {
      expect(document(store).syncMetadata?.syncState).toBe('conflict');
      expect(store.getState().error).toBe(failure);
      await store.getState().resolveConflict('p', 'overwrite');
    }
    expect(operation(store, 'other')).toEqual(other);
    expect(document(store).syncMetadata?.syncState).toBe('conflict');
    expect(store.getState().error).toBe(failure);
    expect(store.getState().outbox.find(op => op.kind === 'UPDATE_PROJECT')?.status).toBe('pending');
  });

  it.each(['edit', 'delete'] as const)('rejects a stale decision when the same loss receives an %s during GET', async change => {
    const { store, repo, api, server } = await setup();
    const token = decision(store), gate = pauseRead(api);
    const resolving = store.getState().resolveLossConflict('p', 'loss', token); await gate.reading;
    if (change === 'edit') await store.getState().saveLoss('p', { ...loss(), observation: 'Новее выбора' });
    else await store.getState().deleteLoss('p', 'loss');
    const before = await repo.loadOwner(owner); gate.finish(server);
    await expect(resolving).rejects.toThrow(/измен|конфликт/i);
    expect(await repo.loadOwner(owner)).toEqual(before);
  });

  it('rejects a preview if that loss changes during GET', async () => {
    const { store, api, server } = await setup(), gate = pauseRead(api);
    const loading = store.getState().loadLossConflict('p', 'loss'); await gate.reading;
    await store.getState().saveLoss('p', { ...loss(), observation: 'Правка во время preview' });
    gate.finish(server); await expect(loading).rejects.toThrow(/измен/i);
  });

  it('checks durable loss revisions against another connection even when the visible outbox is stale', async () => {
    const { store, repo, api, server, databaseName } = await setup();
    const secondRepo = await openRepository(databaseName); repositories.push(secondRepo);
    const second = createProjectStore({ repository: secondRepo, api }); await second.getState().initialize(owner);
    const token = decision(store), gate = pauseRead(api);
    const resolving = store.getState().resolveLossConflict('p', 'loss', token); await gate.reading;
    await second.getState().saveLoss('p', { ...loss(), observation: 'Правка другой вкладки' });
    expect(operation(store).localRevision).toBe(token.operationRevision);
    const latest = await repo.loadOwner(owner); gate.finish(server);
    await expect(resolving).rejects.toThrow(/измен/i);
    expect(await repo.loadOwner(owner)).toEqual(latest);
    expect(latest.projects[0]?.losses.find(item => item.id === 'loss')?.observation).toBe('Правка другой вкладки');
  });

  it('applies a double choice only once and invalidates the other decision atomically', async () => {
    const { store, repo } = await setup(), token = decision(store), before = document(store).syncMetadata!.localRevision;
    const results = await Promise.allSettled([
      store.getState().resolveLossConflict('p', 'loss', token),
      store.getState().resolveLossConflict('p', 'loss', token),
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(result => result.status === 'rejected')).toHaveLength(1);
    expect((await repo.loadOwner(owner)).outbox).toEqual([]);
    expect(document(store).syncMetadata?.localRevision).toBe(before + 1);
  });

  it('keeps independent graph/other-card edits made while resolving a loss', async () => {
    const { store, api, server } = await setup(), gate = pauseRead(api);
    const resolving = store.getState().resolveLossConflict('p', 'loss', decision(store)); await gate.reading;
    await store.getState().editSheet('p', 'sheet_1', sheet => { sheet.name = 'Поздний граф'; });
    await store.getState().saveLoss('p', { ...loss('other', 3), observation: 'Поздняя другая карточка' });
    const ops = structuredClone(store.getState().outbox.filter(op => op.key !== operation(store).key));
    const history = structuredClone(store.getState().historyBySheetId); gate.finish(server); await resolving;
    expect(document(store).sheets[0]?.name).toBe('Поздний граф');
    expect(document(store).losses.find(item => item.id === 'other')?.observation).toBe('Поздняя другая карточка');
    expect(byKey(store.getState().outbox)).toEqual(byKey(ops)); expect(store.getState().historyBySheetId).toEqual(history);
  });

  it.each(['owner', 'clear'] as const)('discards loss resolution after workspace %s changes', async change => {
    const { store, repo, api, server } = await setup(), before = await repo.loadOwner(owner), gate = pauseRead(api);
    const resolving = store.getState().resolveLossConflict('p', 'loss', decision(store)); await gate.reading;
    if (change === 'owner') await store.getState().initialize('user:other:b'); else store.getState().clear();
    gate.finish(server); await expect(resolving).rejects.toThrow(/владел|хранилищ|сеанс/i);
    expect(await repo.loadOwner(owner)).toEqual(before); expect(store.getState().projects).toEqual({});
  });

  it.each(['before', 'during-get'] as const)('refuses loss resolution with an in-flight UPDATE starting %s', async timing => {
    const { store, repo, api, server } = await setup();
    await store.getState().renameProject('p', 'Отправленный граф');
    const updating = deferred<void>(), finishUpdate = deferred<ProjectDocument>();
    api.updateProject = async () => { updating.resolve(); return finishUpdate.promise; };
    const token = decision(store), gate = timing === 'during-get' ? pauseRead(api) : null;
    const resolving = gate ? store.getState().resolveLossConflict('p', 'loss', token) : null;
    if (gate) await gate.reading;
    const syncing = store.getState().sync(); await updating.promise;
    const before = await repo.loadOwner(owner);
    if (gate) gate.finish(server);
    const rejected = resolving ?? store.getState().resolveLossConflict('p', 'loss', token);
    await expect(rejected).rejects.toThrow(/синхронизац/i);
    expect(await repo.loadOwner(owner)).toEqual(before);
    finishUpdate.resolve({ ...server, version: 14 }); await syncing;
    api.getProject = async () => structuredClone(server);
    await store.getState().resolveLossConflict('p', 'loss', token);
    expect(store.getState().outbox).toEqual([]);
  });

  it('requires a fresh explicit choice if the server card changes after preview', async () => {
    const { store, repo, server } = await setup();
    const view = await store.getState().loadLossConflict('p', 'loss'), before = await repo.loadOwner(owner);
    server.losses[0]!.version = 8;
    await expect(store.getState().resolveLossConflict('p', 'loss', {
      strategy: 'overwrite', operationRevision: view.operationRevision, operationIdempotencyKey: view.operationIdempotencyKey,
      observedServerVersion: view.server!.version!,
    })).rejects.toThrow(/сервер|измен/i);
    expect(await repo.loadOwner(owner)).toEqual(before);
    expect((await store.getState().loadLossConflict('p', 'loss')).server?.version).toBe(8);
  });

  it.each([false, true])('requires a new deletion/existence choice after the server card presence changes (absent=%s)', async absent => {
    const { store, repo, server } = await setup({ absent });
    const view = await store.getState().loadLossConflict('p', 'loss'), before = await repo.loadOwner(owner);
    server.losses = absent ? [{ ...loss(), version: 7 }] : [];
    await expect(store.getState().resolveLossConflict('p', 'loss', {
      strategy: 'server', operationRevision: view.operationRevision, operationIdempotencyKey: view.operationIdempotencyKey,
      observedServerVersion: view.server?.version ?? null,
    })).rejects.toThrow(/сервер|измен/i);
    expect(await repo.loadOwner(owner)).toEqual(before);
  });

  it('ignores unrelated server project version changes when the observed loss version still matches', async () => {
    const { store, server } = await setup(), view = await store.getState().loadLossConflict('p', 'loss');
    server.version = 100;
    await store.getState().resolveLossConflict('p', 'loss', { strategy: 'overwrite',
      operationRevision: view.operationRevision, operationIdempotencyKey: view.operationIdempotencyKey, observedServerVersion: view.server!.version! });
    expect(operation(store).expectedServerVersion).toBe(7);
    expect(document(store).version).toBe(2); expect(document(store).syncMetadata?.serverVersion).toBe(2);
  });

  it('keeps a second PUT conflict explicit after overwrite instead of bypassing OCC', async () => {
    const { store, sent } = await setup();
    await store.getState().resolveLossConflict('p', 'loss', decision(store, 'overwrite'));
    await store.getState().sync(); await store.getState().sync();
    expect(sent).toHaveLength(2); expect(sent[1]?.expected).toBe(7);
    expect(operation(store)).toMatchObject({ status: 'conflict', loss: { observation: 'Мой конфликтный текст' } });
  });

  it.each([404, 409])('preserves the recreated UUID and classifies a subsequent POST response %s', async status => {
    const { store, api, sent } = await setup({ failure: missing(), absent: true });
    await store.getState().resolveLossConflict('p', 'loss', decision(store, 'recreate', null));
    api.saveLoss = async (_id, item, expected) => {
      sent.push({ loss: structuredClone(item), expected });
      throw status === 404 ? missing() : new ApiError('conflict', 409,
        { detail: 'UUID существует.', code: 'RESOURCE_ALREADY_EXISTS', field_errors: [] });
    };
    await store.getState().sync();
    expect(sent.at(-1)?.expected).toBeNull();
    expect(operation(store)).toMatchObject({ status: status === 409 ? 'conflict' : 'pending', submitted: true });
    // A missing parent remains a normal POST failure; only PUT 404 implies a loss conflict.
    expect(operation(store).lossId).toBe('loss');
  });

  it.each([missing(), new ApiError('offline', 0, { detail: 'Нет сети.', code: 'NETWORK_OFFLINE', field_errors: [] }),
    new ApiError('unauthorized', 401, { detail: 'Нет доступа.', code: 'AUTH_REQUIRED', field_errors: [] })])(
    'does not mistake an unavailable parent project for a deleted loss (%s)', async failure => {
      const { store, repo, api } = await setup({ failure: missing(), absent: true });
      api.getProject = async () => { throw failure; }; const before = await repo.loadOwner(owner);
      await expect(store.getState().loadLossConflict('p', 'loss')).rejects.toBe(failure);
      await expect(store.getState().resolveLossConflict('p', 'loss', decision(store, 'server', null))).rejects.toBe(failure);
      expect(await repo.loadOwner(owner)).toEqual(before);
    },
  );

  it('refuses recreate until the card sheet exists on the server', async () => {
    const { store, repo, api, server } = await setup({ failure: missing(), absent: true });
    server.sheets = [createEmptySheet('remote-only', 'Другой лист')];
    const before = await repo.loadOwner(owner);
    await expect(store.getState().resolveLossConflict('p', 'loss', decision(store, 'recreate', null))).rejects.toThrow(/лист/i);
    expect(await repo.loadOwner(owner)).toEqual(before);
    api.getProject = async () => ({ ...server, sheets: [createEmptySheet('sheet_1', 'Теперь есть')] });
    await store.getState().resolveLossConflict('p', 'loss', decision(store, 'recreate', null));
    expect(operation(store)).toMatchObject({ status: 'pending', expectedServerVersion: null });
  });

  it('refuses PUT overwrite that would move a card to a different sheet', async () => {
    const { store, repo, server } = await setup(); server.losses[0]!.sheetId = 'other-sheet';
    const before = await repo.loadOwner(owner);
    await expect(store.getState().resolveLossConflict('p', 'loss', decision(store, 'overwrite'))).rejects.toThrow(/лист/i);
    expect(await repo.loadOwner(owner)).toEqual(before);
  });

  it.each([0, -1, 1.5, undefined, NaN])('refuses an invalid server loss version %s', async version => {
    const { store, repo, server } = await setup(); server.losses[0]!.version = version;
    const before = await repo.loadOwner(owner);
    await expect(store.getState().loadLossConflict('p', 'loss')).rejects.toThrow(/верс/i);
    await expect(store.getState().resolveLossConflict('p', 'loss', decision(store))).rejects.toThrow(/верс/i);
    expect(await repo.loadOwner(owner)).toEqual(before);
  });

  it.each(['id', 'teamId'] as const)('rejects a server project with an unrelated %s', async field => {
    const { store, repo, server } = await setup(); server[field] = 'other';
    const before = await repo.loadOwner(owner);
    await expect(store.getState().loadLossConflict('p', 'loss')).rejects.toThrow();
    await expect(store.getState().resolveLossConflict('p', 'loss', decision(store))).rejects.toThrow();
    expect(await repo.loadOwner(owner)).toEqual(before);
  });
});
