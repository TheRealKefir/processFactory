import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { createEmptyProject, createEmptySheet } from '../../data/defaultConfigs';
import { ApiError } from '../../api/client';
import type { ProjectDocument, LossCase8D } from '../../types/domain';
import { openRepository, type ClientRepository } from '../../storage/indexedDb';
import { createProjectStore, type ProjectGateway } from '../useProjectStore';

const owner = 'user:team:a' as const;
const offline = () => new ApiError('offline', 0, { detail: 'Нет сети', code: 'NETWORK_OFFLINE', field_errors: [] });
const conflict = () => new ApiError('conflict', 409, { detail: 'Конфликт', code: 'VERSION_CONFLICT', field_errors: [], meta: { server_version: 4 } });
const loss = (id = 'loss'): LossCase8D => ({ id, sheetId: 'sheet_1', nodeOrEdgeId: 'sheet_1_op_1', nodeTitle: 'Узел', mudaType: 'Ожидание', observation: 'Ожидание', whys: [], rootWhyIndex: -1, ishikawa6M: { Люди: '', Оборудование: '', Материалы: '', Методы: '', Среда: '', Измерения: '' }, d3Containment: '', d5Action: '', targetMetric: 'vpp', d8Standardization: '', status: 'draft' });
const repositories: ClientRepository[] = [];
afterEach(() => { repositories.splice(0).forEach(repo => repo.close()); });
async function setup(options: { guest?: boolean; api?: Partial<ProjectGateway> } = {}) {
  const repo = await openRepository(`store-${crypto.randomUUID()}`); repositories.push(repo);
  const server = createEmptyProject('p', 'team'); server.sheets.push(createEmptySheet('second', 'Вторая'));
  const api: ProjectGateway = { getProject: async () => structuredClone(server), updateProject: async (doc, expected) => ({ ...structuredClone(doc), version: expected + 1 }), saveLoss: async (_id, item, expected) => ({ ...item, version: (expected ?? 0) + 1 }), deleteLoss: async () => {}, ...options.api };
  const store = createProjectStore({ repository: repo, api });
  await store.getState().initialize(options.guest ? 'guest' : owner);
  await store.getState().openProject({ ...server, teamId: options.guest ? 'guest' : 'team' });
  return { store, repo, api, server };
}
const docOf = (store: ReturnType<typeof createProjectStore>) => store.getState().projects.p!;

describe('offline project store', () => {
  it('recovers guest edits after reinitialization and never queues guest server writes', async () => {
    const { store, repo } = await setup({ guest: true });
    await store.getState().editSheet('p', 'sheet_1', sheet => { sheet.name = 'Локальная смена'; });
    const recovered = createProjectStore({ repository: repo });
    await recovered.getState().initialize('guest');
    expect(docOf(recovered).sheets[0]?.name).toBe('Локальная смена');
    expect(docOf(recovered).syncMetadata).toMatchObject({ localRevision: 1, serverVersion: null, syncState: 'offline' });
    expect(recovered.getState().outbox).toEqual([]);
  });

  it('keeps undo and redo histories independent for each sheet', async () => {
    const { store } = await setup(); const actions = store.getState();
    await actions.editSheet('p', 'sheet_1', sheet => { sheet.name = 'Первая правка'; });
    await actions.editSheet('p', 'second', sheet => { sheet.name = 'Вторая правка'; });
    await actions.undo('p', 'sheet_1');
    expect(docOf(store).sheets.map(sheet => sheet.name)).toEqual(['Смена 1 (Базовая)', 'Вторая правка']);
    await actions.redo('p', 'sheet_1');
    await actions.undo('p', 'second');
    expect(docOf(store).sheets.map(sheet => sheet.name)).toEqual(['Первая правка', 'Вторая']);
    expect(docOf(store).syncMetadata?.localRevision).toBe(5);
  });

  it('coalesces offline edits keeping earliest expectedVersion and recovers pending writes', async () => {
    const { store, repo } = await setup({ api: { updateProject: async () => { throw offline(); } } });
    const actions = store.getState();
    await actions.editSheet('p', 'sheet_1', sheet => { sheet.name = '1'; });
    await actions.sync();
    await actions.editSheet('p', 'sheet_1', sheet => { sheet.name = '2'; });
    expect(store.getState().outbox).toHaveLength(1);
    expect(store.getState().outbox[0]).toMatchObject({ expectedServerVersion: 1, localRevision: 2 });
    const recovered = createProjectStore({ repository: repo });
    await recovered.getState().initialize(owner);
    expect(docOf(recovered).sheets[0]?.name).toBe('2');
    expect(docOf(recovered).syncMetadata?.syncState).toBe('offline');
  });

  it('clears visible data on owner switch and isolates same project ids across users', async () => {
    const { store } = await setup();
    await store.getState().editSheet('p', 'sheet_1', sheet => { sheet.name = 'Секрет команды'; });
    const changing = store.getState().initialize('user:other:b');
    expect(store.getState().projects).toEqual({});
    await changing;
    expect(store.getState().projects).toEqual({});
    await store.getState().initialize(owner);
    expect(docOf(store).sheets[0]?.name).toBe('Секрет команды');
  });

  it('does not overwrite local revisions created while a request was in flight', async () => {
    let finish!: (value: ProjectDocument) => void;
    const { store, server } = await setup({ api: { updateProject: async () => new Promise(resolve => { finish = resolve; }) } });
    await store.getState().editSheet('p', 'sheet_1', sheet => { sheet.name = 'Отправлено'; });
    const syncing = store.getState().sync();
    while (!finish) await new Promise(resolve => setTimeout(resolve, 0));
    await store.getState().editSheet('p', 'sheet_1', sheet => { sheet.name = 'Более новая правка'; });
    finish({ ...server, version: 2 });
    await syncing;
    expect(docOf(store).sheets[0]?.name).toBe('Более новая правка');
    expect(store.getState().outbox[0]).toMatchObject({ localRevision: 2, expectedServerVersion: 2 });
  });

  it('discards late sync responses when switching owners', async () => {
    let finish!: (value: ProjectDocument) => void;
    const { store, server } = await setup({ api: { updateProject: async () => new Promise(resolve => { finish = resolve; }) } });
    await store.getState().editSheet('p', 'sheet_1', sheet => { sheet.name = 'Старый владелец'; });
    const syncing = store.getState().sync();
    while (!finish) await new Promise(resolve => setTimeout(resolve, 0));
    await store.getState().initialize('guest');
    finish({ ...server, version: 2 }); await syncing;
    expect(store.getState().projects).toEqual({});
    await store.getState().initialize(owner);
    expect(docOf(store).sheets[0]?.name).toBe('Старый владелец');
  });

  it('retains local changes on 409 and never retries before explicit resolution', async () => {
    let calls = 0;
    const { store } = await setup({ api: { updateProject: async () => { calls++; throw conflict(); } } });
    await store.getState().editSheet('p', 'sheet_1', sheet => { sheet.name = 'Моя смена'; });
    await store.getState().sync(); await store.getState().sync();
    expect(calls).toBe(1);
    expect(docOf(store).sheets[0]?.name).toBe('Моя смена');
    expect(docOf(store).syncMetadata?.syncState).toBe('conflict');
  });

  it.each(['server', 'overwrite', 'fork'] as const)('resolves project conflicts explicitly using %s', async strategy => {
    let reject = true; const sent: { doc: ProjectDocument; version: number }[] = [];
    const remote = createEmptyProject('p', 'team', 'Сервер'); remote.version = 4; remote.sheets[0]!.name = 'Серверная смена';
    const { store } = await setup({ api: { getProject: async () => remote, updateProject: async (doc, version) => {
      if (reject) throw conflict(); sent.push({ doc: structuredClone(doc), version }); return { ...doc, version: version + 1 };
    } } });
    await store.getState().editSheet('p', 'sheet_1', sheet => { sheet.name = 'Моя смена'; });
    await store.getState().sync(); reject = false;
    await store.getState().resolveConflict('p', strategy, 'sheet_1');
    if (strategy === 'server') { expect(docOf(store).sheets[0]?.name).toBe('Серверная смена'); expect(sent).toEqual([]); }
    else {
      await store.getState().sync();
      expect(sent[0]?.version).toBe(4);
      if (strategy === 'overwrite') expect(sent[0]?.doc.sheets[0]?.name).toBe('Моя смена');
      else {
        expect(sent[0]?.doc.id).toBe('p'); expect(sent[0]?.doc.sheets).toHaveLength(2);
        expect(sent[0]?.doc.sheets[0]?.name).toBe('Серверная смена');
        expect(sent[0]?.doc.sheets[1]?.name).toBe('Моя смена (локальная копия)');
        expect(sent[0]?.doc.sheets[1]?.id).not.toBe('sheet_1');
      }
    }
  });

  it('sends losses through their own channel and preserves pending cards on project response', async () => {
    const { store, server } = await setup({ api: { updateProject: async () => ({ ...server, version: 2, losses: [] }) } });
    await store.getState().editSheet('p', 'sheet_1', sheet => { sheet.name = 'Правка'; });
    await store.getState().saveLoss('p', loss());
    await store.getState().sync();
    expect(docOf(store).losses[0]).toMatchObject({ id: 'loss', observation: 'Ожидание', version: 1 });
    expect(store.getState().outbox).toEqual([]);
  });
});

describe('concurrent and failure boundaries', () => {
  it('keeps a loss conflict independent and allows graph synchronization to proceed', async () => {
    const { store } = await setup({ api: { saveLoss: async () => { throw conflict(); } } });
    await store.getState().saveLoss('p', loss());
    await store.getState().sync();
    await store.getState().editSheet('p', 'sheet_1', sheet => { sheet.name = 'Граф сохранён'; });
    await store.getState().sync();
    expect(store.getState().outbox).toHaveLength(1);
    expect(store.getState().outbox[0]).toMatchObject({ kind: 'SAVE_LOSS', status: 'conflict' });
    expect(docOf(store).version).toBe(2);
    expect(docOf(store).losses).toHaveLength(1);
  });

  it('rebases a new loss edit after create acknowledgement without overwriting its fields', async () => {
    let finish!: (value: LossCase8D) => void;
    const { store } = await setup({ api: { saveLoss: async () => new Promise(resolve => { finish = resolve; }) } });
    await store.getState().saveLoss('p', loss());
    const syncing = store.getState().sync();
    while (!finish) await new Promise(resolve => setTimeout(resolve, 0));
    await store.getState().saveLoss('p', { ...loss(), observation: 'Новая правка во время POST' });
    finish({ ...loss(), version: 1 }); await syncing;
    expect(docOf(store).losses[0]?.observation).toBe('Новая правка во время POST');
    expect(store.getState().outbox[0]).toMatchObject({ expectedServerVersion: 1, kind: 'SAVE_LOSS' });
  });

  it('does not resurrect a deleted card when an earlier create completes', async () => {
    let finish!: (value: LossCase8D) => void;
    const { store } = await setup({ api: { saveLoss: async () => new Promise(resolve => { finish = resolve; }) } });
    await store.getState().saveLoss('p', loss());
    const syncing = store.getState().sync();
    while (!finish) await new Promise(resolve => setTimeout(resolve, 0));
    await store.getState().deleteLoss('p', 'loss');
    finish({ ...loss(), version: 1 }); await syncing;
    expect(docOf(store).losses).toEqual([]);
    expect(store.getState().outbox[0]).toMatchObject({ kind: 'DELETE_LOSS' });
    await store.getState().sync();
    expect(store.getState().outbox).toEqual([]);
  });

  it('retains undo history for two edits submitted without awaiting the first one', async () => {
    const { store } = await setup(); const actions = store.getState();
    await Promise.all([
      actions.editSheet('p', 'sheet_1', sheet => { sheet.name = 'Первая'; }),
      actions.editSheet('p', 'sheet_1', sheet => { sheet.name = 'Вторая'; }),
    ]);
    await actions.undo('p', 'sheet_1'); expect(docOf(store).sheets[0]?.name).toBe('Первая');
    await actions.undo('p', 'sheet_1'); expect(docOf(store).sheets[0]?.name).toBe('Смена 1 (Базовая)');
  });

  it('does not classify HTTP 401 as offline or discard its queued operation', async () => {
    const { store } = await setup({ api: { updateProject: async () => { throw new ApiError('unauthorized', 401, { detail: 'Войдите', code: 'AUTH_REQUIRED', field_errors: [] }); } } });
    await store.getState().editSheet('p', 'sheet_1', sheet => { sheet.name = 'Сохранено локально'; });
    await store.getState().sync();
    expect(store.getState().error).toMatchObject({ kind: 'unauthorized' });
    expect(docOf(store).syncMetadata?.syncState).toBe('pending');
    expect(store.getState().online).toBe(true);
    expect(store.getState().outbox).toHaveLength(1);
  });

  it('preserves both documents when another local store edits the same IndexedDB project', async () => {
    const { store, repo } = await setup();
    const second = createProjectStore({ repository: repo }); await second.getState().initialize(owner);
    await store.getState().editSheet('p', 'sheet_1', sheet => { sheet.name = 'Первый клиент'; });
    await second.getState().editSheet('p', 'second', sheet => { sheet.name = 'Второй клиент'; });
    const snapshot = await repo.loadOwner(owner);
    expect(snapshot.projects[0]?.sheets.map(sheet => sheet.name)).toEqual(['Первый клиент', 'Второй клиент']);
    expect(snapshot.projects[0]?.syncMetadata?.localRevision).toBe(2);
  });

  it('rejects stale conflict decisions if the document changes while fetching server version', async () => {
    let finish!: (value: ProjectDocument) => void;
    const { store, server } = await setup({ api: { updateProject: async () => { throw conflict(); }, getProject: async () => new Promise(resolve => { finish = resolve; }) } });
    await store.getState().editSheet('p', 'sheet_1', sheet => { sheet.name = 'Правка 1'; });
    await store.getState().sync();
    const resolving = store.getState().resolveConflict('p', 'server');
    await store.getState().editSheet('p', 'sheet_1', sheet => { sheet.name = 'Правка 2'; });
    finish({ ...server, version: 4 });
    await expect(resolving).rejects.toThrow('изменился');
    expect(docOf(store).sheets[0]?.name).toBe('Правка 2');
  });
});

it('recreates a card explicitly saved while its previous server card was being deleted', async () => {
  let finish!: () => void;
  const versions: (number | null)[] = [];
  const { store } = await setup({ api: {
    deleteLoss: async () => new Promise<void>(resolve => { finish = resolve; }),
    saveLoss: async (_id, item, expected) => { versions.push(expected); return { ...item, version: 1 }; },
  } });
  await store.getState().saveLoss('p', loss()); await store.getState().sync();
  await store.getState().deleteLoss('p', 'loss');
  const syncing = store.getState().sync();
  while (!finish) await new Promise(resolve => setTimeout(resolve, 0));
  await store.getState().saveLoss('p', { ...loss(), observation: 'Восстановленная карточка' });
  finish(); await syncing;
  await store.getState().sync();
  expect(versions).toEqual([null, null]);
  expect(docOf(store).losses[0]?.observation).toBe('Восстановленная карточка');
});
