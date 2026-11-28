import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiError } from '../../api/client';
import { createEmptyProject, createEmptySheet } from '../../data/defaultConfigs';
import type { LossCase8D, ProjectDocument } from '../../types/domain';
import { openRepository, type ClientRepository } from '../../storage/indexedDb';
import { createProjectStore, type ProjectGateway } from '../useProjectStore';

const owner = 'user:t:u' as const;
const repositories: ClientRepository[] = [];
afterEach(() => { repositories.splice(0).forEach((repo) => repo.close()); });
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>((done) => { resolve = done; }); return { promise, resolve }; }
const conflict = () => new ApiError('conflict', 409, { detail: 'Конфликт версий', code: 'VERSION_CONFLICT',
  field_errors: [], meta: { server_version: 8, server_updated_at: '2026-11-28T01:00:00Z' } });
function loss(): LossCase8D { return { id: 'loss', sheetId: 'sheet_1', nodeOrEdgeId: 'sheet_1_op_1', nodeTitle: 'Узел',
  mudaType: 'Ожидание', observation: 'Наблюдение', whys: ['Почему'], rootWhyIndex: 0,
  ishikawa6M: { Люди: '', Оборудование: '', Материалы: '', Методы: '', Среда: '', Измерения: '' },
  d3Containment: 'Сдерживание', d5Action: 'Действие', targetMetric: 'vpp', d8Standardization: 'Стандарт', status: 'draft' }; }
async function setup(apiOverrides: Partial<ProjectGateway> = {}, project = createEmptyProject('p', 't')) {
  const name = `qa-sync-${crypto.randomUUID()}`, repo = await openRepository(name); repositories.push(repo);
  project.version = 7;
  const api: ProjectGateway = { getProject: async () => structuredClone(project),
    updateProject: async (doc, version) => ({ ...structuredClone(doc), version: version + 1 }),
    saveLoss: async (_projectId, item, version) => ({ ...structuredClone(item), version: (version ?? 0) + 1 }),
    deleteLoss: async () => undefined, ...apiOverrides };
  const store = createProjectStore({ repository: repo, api });
  await store.getState().initialize(owner); await store.getState().openProject(project);
  return { store, repo, name, api, project };
}
const doc = (store: ReturnType<typeof createProjectStore>) => store.getState().projects['p']!;

describe('independent offline sync boundary regressions', () => {
  it('preserves earliest OCC version after reconnecting to IndexedDB and sends latest coalesced edit', async () => {
    const sent: Array<{ name: string; expected: number }> = [];
    const { store, repo, name, api } = await setup({ updateProject: async (project, expected) => {
      sent.push({ name: project.name, expected }); return { ...project, version: expected + 1 };
    } });
    await store.getState().renameProject('p', 'Offline1'); await store.getState().renameProject('p', 'Offline2');
    expect(store.getState().outbox).toMatchObject([{ expectedServerVersion: 7, localRevision: 2 }]);
    repo.close();
    const reopened = await openRepository(name); repositories.push(reopened);
    const next = createProjectStore({ repository: reopened, api }); await next.getState().initialize(owner);
    await next.getState().renameProject('p', 'Offline3'); await next.getState().sync();
    expect(sent).toEqual([{ name: 'Offline3', expected: 7 }]);
    expect(next.getState().outbox).toEqual([]);
    expect(doc(next).syncMetadata).toMatchObject({ localRevision: 3, serverVersion: 8, syncState: 'synced' });
  });

  it('retains edit made in-flight through full close/reopen and rebases exactly one new mutation', async () => {
    const response = deferred<ProjectDocument>(), sent = deferred<ProjectDocument>();
    const { store, repo, name, api } = await setup({ updateProject: async (project) => { sent.resolve(project); return response.promise; } });
    await store.getState().renameProject('p', 'Sent'); const syncing = store.getState().sync();
    const old = await sent.promise;
    await store.getState().renameProject('p', 'Newest'); response.resolve({ ...old, version: 8 }); await syncing;
    repo.close(); const reopened = await openRepository(name); repositories.push(reopened);
    const recovered = createProjectStore({ repository: reopened, api }); await recovered.getState().initialize(owner);
    expect(doc(recovered).name).toBe('Newest');
    expect(recovered.getState().outbox).toMatchObject([{ expectedServerVersion: 8, localRevision: 2, status: 'pending' }]);
  });

  it('two concurrent undo actions consume two history entries without losing the second redo', async () => {
    const { store } = await setup();
    await store.getState().editSheet('p', 'sheet_1', (sheet) => { sheet.name = 'A'; });
    await store.getState().editSheet('p', 'sheet_1', (sheet) => { sheet.name = 'B'; });
    await Promise.all([store.getState().undo('p', 'sheet_1'), store.getState().undo('p', 'sheet_1')]);
    expect(doc(store).sheets[0]?.name).toBe('Смена 1 (Базовая)');
    await store.getState().redo('p', 'sheet_1'); expect(doc(store).sheets[0]?.name).toBe('A');
    await store.getState().redo('p', 'sheet_1'); expect(doc(store).sheets[0]?.name).toBe('B');
  });

  it.each(['server', 'overwrite', 'fork'] as const)('resolves 409 via explicit %s with server project and preserves independent losses', async (strategy) => {
    let rejects = true; const sent: Array<{ project: ProjectDocument; expected: number }> = [];
    const remote = createEmptyProject('p', 't', 'ServerName'); remote.version = 8;
    remote.sheets.push(createEmptySheet('server_added', 'ServerAdded'));
    remote.sheets[0]!.name = 'ServerSheet';
    const { store } = await setup({ getProject: async () => structuredClone(remote),
      updateProject: async (project, expected) => { if (rejects) throw conflict();
        sent.push({ project: structuredClone(project), expected }); return { ...project, version: expected + 1 }; },
      saveLoss: async () => { throw conflict(); } });
    await store.getState().editSheet('p', 'sheet_1', (sheet) => { sheet.name = 'LocalSheet'; });
    await store.getState().saveLoss('p', loss()); await store.getState().sync();
    expect(store.getState().outbox).toHaveLength(2);
    expect(doc(store).sheets[0]?.name).toBe('LocalSheet');
    rejects = false; await store.getState().resolveConflict('p', strategy, 'sheet_1');
    expect(doc(store).losses[0]?.observation).toBe('Наблюдение');
    expect(store.getState().outbox.find((op) => op.kind === 'SAVE_LOSS')?.status).toBe('conflict');
    await store.getState().sync();
    if (strategy === 'server') { expect(sent).toEqual([]); expect(doc(store).sheets.map((s) => s.name)).toEqual(['ServerSheet', 'ServerAdded']); }
    else {
      expect(sent[0]?.expected).toBe(8);
      if (strategy === 'overwrite') expect(sent[0]?.project.sheets[0]?.name).toBe('LocalSheet');
      else expect(sent[0]?.project.sheets.map((s) => s.name)).toEqual(['ServerSheet', 'ServerAdded', 'LocalSheet (локальная копия)']);
    }
  });

  it('keeps per-loss OCC version independent of newer project version', async () => {
    const calls: Array<number | null> = [];
    const project = createEmptyProject('p', 't'); project.losses = [{ ...loss(), version: 3 }];
    const { store } = await setup({ saveLoss: async (_id, item, expected) => { calls.push(expected); return { ...item, version: 4 }; } }, project);
    await store.getState().renameProject('p', 'GraphEdit');
    await store.getState().saveLoss('p', { ...loss(), version: 3, observation: 'CardEdit1' });
    await store.getState().saveLoss('p', { ...loss(), version: 3, observation: 'CardEdit2' });
    await store.getState().sync();
    expect(calls).toEqual([3]); expect(doc(store).version).toBe(8);
    expect(doc(store).losses[0]).toMatchObject({ observation: 'CardEdit2', version: 4 });
  });

  it('does not leave a never-submitted create-then-delete card blocking later project sync', async () => {
    const sent: string[] = [];
    const { store } = await setup({
      deleteLoss: async () => { throw new ApiError('http', 404, { detail: 'Ресурс не найден.',
        code: 'RESOURCE_NOT_FOUND', field_errors: [] }); },
      updateProject: async (project, expected) => { sent.push(project.name); return { ...project, version: expected + 1 }; },
    });
    // No request to create this card has ever been sent to the server.
    await store.getState().saveLoss('p', loss());
    await store.getState().deleteLoss('p', 'loss');
    await store.getState().renameProject('p', 'Must reach server');
    await store.getState().sync();
    expect(sent).toEqual(['Must reach server']);
    expect(store.getState().outbox).toEqual([]);
    expect(doc(store).losses).toEqual([]);
    expect(store.getState().error).toBeNull();
  });

  it.each([false, true, undefined])('preserves whether a create was submitted across reload before deletion (submitted=%s)', async (submitted) => {
    const mayExistOnServer = submitted !== false;
    const remoteLosses = new Set<string>();
    const sentProjects: string[] = [];
    const deleted: string[] = [];
    const { store, repo, api } = await setup({
      saveLoss: async (_id, item) => {
        remoteLosses.add(item.id);
        throw new ApiError('offline', 0, { detail: 'Ответ потерян.', code: 'NETWORK_OFFLINE', field_errors: [] });
      },
      deleteLoss: async (_id, lossId) => {
        deleted.push(lossId);
        if (!remoteLosses.delete(lossId)) throw new ApiError('http', 404, { detail: 'Карточки нет.',
          code: 'RESOURCE_NOT_FOUND', field_errors: [] });
      },
      updateProject: async (project, expected) => {
        sentProjects.push(project.name);
        return { ...project, version: expected + 1 };
      },
    });
    await store.getState().saveLoss('p', loss());
    if (mayExistOnServer) await store.getState().sync();
    if (submitted === undefined) await repo.mutate(owner, 'p', snapshot => ({
      project: snapshot.project!,
      operations: snapshot.operations.map(operation => {
        const { submitted: _submitted, ...legacy } = operation;
        return legacy;
      }),
    }));
    const recovered = createProjectStore({ repository: repo, api });
    await recovered.getState().initialize(owner);
    await recovered.getState().deleteLoss('p', 'loss');
    await recovered.getState().renameProject('p', 'После перезапуска');
    await recovered.getState().sync();
    expect(deleted).toEqual(mayExistOnServer ? ['loss'] : []);
    expect(remoteLosses.size).toBe(0);
    expect(sentProjects).toEqual(['После перезапуска']);
    expect(recovered.getState().outbox).toEqual([]);
    expect(recovered.getState().error).toBeNull();
  });

  it.each([0, 401, 403, 404])('handles an absent ambiguous create without masking deletion error status %s', async (status) => {
    const sentProjects: string[] = [];
    const failure = new ApiError(status === 0 ? 'offline' : status === 401 ? 'unauthorized' : 'http', status,
      { detail: 'Ответ удаления', code: 'DELETE_RESPONSE', field_errors: [] });
    const { store, repo, api } = await setup({
      saveLoss: async () => { throw new ApiError('offline', 0, { detail: 'Запрос не доставлен.',
        code: 'NETWORK_OFFLINE', field_errors: [] }); },
      deleteLoss: async () => { throw failure; },
      updateProject: async (project, expected) => {
        sentProjects.push(project.name);
        return { ...project, version: expected + 1 };
      },
    });
    await store.getState().saveLoss('p', loss());
    await store.getState().sync();
    const recovered = createProjectStore({ repository: repo, api });
    await recovered.getState().initialize(owner);
    await recovered.getState().deleteLoss('p', 'loss');
    await recovered.getState().renameProject('p', 'Поздняя правка графа');
    await recovered.getState().sync();
    expect(doc(recovered).losses).toEqual([]);
    if (status === 404) {
      expect(sentProjects).toEqual(['Поздняя правка графа']);
      expect(recovered.getState().outbox).toEqual([]);
      expect(recovered.getState().error).toBeNull();
    } else {
      expect(sentProjects).toEqual([]);
      expect(recovered.getState().outbox.map(operation => operation.kind)).toEqual(['DELETE_LOSS', 'UPDATE_PROJECT']);
      expect(recovered.getState().error).toBe(failure);
    }
  });
});
