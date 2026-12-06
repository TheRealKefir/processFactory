import 'fake-indexeddb/auto';
import { afterEach, expect, it } from 'vitest';
import { createEmptyProject, createEmptySheet } from '../../data/defaultConfigs';
import { ApiError } from '../../api/client';
import type { LossCase8D } from '../../types/domain';
import { openRepository, type ClientRepository } from '../../storage/indexedDb';
import { createProjectStore, type ProjectGateway } from '../useProjectStore';

const repositories: ClientRepository[] = [];
afterEach(() => repositories.splice(0).forEach(repository => repository.close()));
async function setup() {
  const repository = await openRepository(`lifecycle-${crypto.randomUUID()}`); repositories.push(repository);
  const store = createProjectStore({ repository });
  await store.getState().initialize('guest');
  await store.getState().openProject(createEmptyProject('p', 'guest'));
  return { store, repository };
}

it('duplicates sheets independently and repairs active/baseline selection on deletion', async () => {
  const { store } = await setup();
  await store.getState().renameSheet('p', 'sheet_1', 'Исходная');
  await store.getState().duplicateSheet('p', 'sheet_1', 'target', 'Целевая');
  await store.getState().setCompareBaselineSheet('p', 'sheet_1');
  await store.getState().editSheet('p', 'target', sheet => { sheet.shiftConfig.targetOutput = 20; });
  expect(store.getState().projects.p?.sheets.map(sheet => [sheet.name, sheet.shiftConfig.targetOutput]))
    .toEqual([['Исходная', 10], ['Целевая', 20]]);
  await store.getState().deleteSheet('p', 'sheet_1');
  expect(store.getState().projects.p).toMatchObject({ activeSheetId: 'target', compareBaselineSheetId: null });
  await expect(store.getState().deleteSheet('p', 'target')).rejects.toThrow();
  expect(store.getState().projects.p?.sheets).toHaveLength(1);
});

it('removes only the selected local project and its outbox/draft runs, surviving reload', async () => {
  const { store, repository } = await setup();
  const other = createEmptyProject('other', 'guest');
  other.sheets = [createEmptySheet('other-sheet', 'Другая')]; other.activeSheetId = 'other-sheet';
  await store.getState().openProject(other);
  await repository.putDraftRun('guest', { id: 'run-p', projectId: 'p', sheetId: 'sheet_1', inputSnapshot: store.getState().projects.p!.sheets[0]! }, 0);
  await repository.putDraftRun('guest', { id: 'run-other', projectId: 'other', sheetId: 'other-sheet', inputSnapshot: other.sheets[0]! }, 0);
  await store.getState().removeProject('p');
  await store.getState().initialize('guest');
  expect(Object.keys(store.getState().projects)).toEqual(['other']);
  expect((await repository.listDraftRuns('guest')).map(run => run.id)).toEqual(['run-other']);
});

const owner = 'user:team:user' as const;
function loss(): LossCase8D {
  return { id: 'loss', sheetId: 'sheet_1', nodeOrEdgeId: 'sheet_1_op_1', nodeTitle: 'Узел', mudaType: 'Ожидание',
    observation: 'Ожидание', whys: [], rootWhyIndex: -1,
    ishikawa6M: { Люди: '', Оборудование: '', Материалы: '', Методы: '', Среда: '', Измерения: '' },
    d3Containment: '', d5Action: '', targetMetric: 'vpp', d8Standardization: '', status: 'draft' };
}
async function teamStore(options: { serverLoss?: boolean; deleteLoss?: ProjectGateway['deleteLoss'] } = {}) {
  const name = `sheet-deletion-${crypto.randomUUID()}`;
  const repository = await openRepository(name); repositories.push(repository);
  const project = createEmptyProject('p', 'team');
  project.sheets.push(createEmptySheet('other-sheet', 'Другой лист'));
  if (options.serverLoss) project.losses = [{ ...loss(), version: 1 }];
  const api: ProjectGateway = {
    getProject: async () => structuredClone(project),
    updateProject: async (document, expected) => ({ ...document, version: expected + 1 }),
    saveLoss: async (_id, item, expected) => ({ ...item, version: (expected ?? 0) + 1 }),
    deleteLoss: options.deleteLoss ?? (async () => undefined),
  };
  const store = createProjectStore({ repository, api });
  await store.getState().initialize(owner);
  await store.getState().openProject(project);
  return { store, repository, name, api };
}

it.each([false, true])('preserves a sheet until its offline loss deletion is acknowledged after reload (legacy=%s)', async legacy => {
  let online = false, acknowledged = false;
  const { store, repository, name, api } = await teamStore({ serverLoss: true, deleteLoss: async () => {
    if (!online) throw new ApiError('offline', 0, { detail: 'Нет сети.', code: 'NETWORK_OFFLINE', field_errors: [] });
    acknowledged = true;
  } });
  await store.getState().deleteLoss('p', 'loss');
  expect(store.getState().projects.p?.losses).toEqual([]);
  await expect(store.getState().deleteSheet('p', 'sheet_1')).rejects.toThrow(/удалени/i);
  await store.getState().sync();
  expect(acknowledged).toBe(false);
  if (legacy) await repository.mutate(owner, 'p', snapshot => ({ project: snapshot.project!,
    operations: snapshot.operations.map(operation => {
      const { submitted: _submitted, ...old } = operation;
      return old;
    }),
  }));
  repository.close();
  const reopened = await openRepository(name); repositories.push(reopened);
  const recovered = createProjectStore({ repository: reopened, api });
  await recovered.getState().initialize(owner);
  await expect(recovered.getState().deleteSheet('p', 'sheet_1')).rejects.toThrow(/удалени/i);
  expect(recovered.getState().projects.p?.sheets.map(sheet => sheet.id)).toEqual(['sheet_1', 'other-sheet']);
  online = true;
  await recovered.getState().sync();
  expect(acknowledged).toBe(true);
  expect(recovered.getState().outbox).toEqual([]);
  await recovered.getState().deleteSheet('p', 'sheet_1');
  expect(recovered.getState().projects.p?.sheets.map(sheet => sheet.id)).toEqual(['other-sheet']);
});

it('allows deleting a sheet after its never-submitted local loss was created and discarded', async () => {
  const { store } = await teamStore();
  await store.getState().saveLoss('p', loss());
  await store.getState().deleteLoss('p', 'loss');
  expect(store.getState().outbox).toEqual([]);
  await store.getState().deleteSheet('p', 'sheet_1');
  expect(store.getState().projects.p?.sheets.map(sheet => sheet.id)).toEqual(['other-sheet']);
  expect(store.getState().outbox.map(operation => operation.kind)).toEqual(['UPDATE_PROJECT']);
});
