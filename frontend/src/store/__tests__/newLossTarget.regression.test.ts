import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { createEmptyProject, createEmptySheet } from '../../data/defaultConfigs';
import { openRepository, type ClientRepository, type OwnerKey } from '../../storage/indexedDb';
import type { LossCase8D, ProcessSheet } from '../../types/domain';
import { createProjectStore } from '../useProjectStore';

const owner = 'user:team:a' as const;
const loss = (target: string, id = 'loss'): LossCase8D => ({ id, sheetId: 'sheet_1', nodeOrEdgeId: target,
  nodeTitle: 'Выбранный объект', mudaType: 'Ожидание', observation: 'Новая карточка', whys: [], rootWhyIndex: -1,
  ishikawa6M: { Люди: '', Оборудование: '', Материалы: '', Методы: '', Среда: '', Измерения: '' },
  d3Containment: '', d5Action: '', targetMetric: 'vpp', d8Standardization: '', status: 'draft' });
const targets = { node: 'sheet_1_op_1', group: 'group', edge: 'sheet_1_edge_1' } as const;
type TargetKind = keyof typeof targets;
const repositories: ClientRepository[] = [];
afterEach(() => { repositories.splice(0).forEach(repo => repo.close()); });
async function setup(selectedOwner: OwnerKey = owner) {
  const name = `new-loss-target-${crypto.randomUUID()}`, repo = await openRepository(name); repositories.push(repo);
  const project = createEmptyProject('p', selectedOwner === 'guest' ? 'guest' : 'team');
  project.sheets.push(createEmptySheet('other', 'Другой лист'));
  project.sheets[0]!.groups.push({ id: targets.group, code: 'РМ', title: 'Группа', kind: 'workstation', x: 0, y: 0,
    w: 200, h: 100, staff: 1, tableCostRub: 0, equipmentCostRub: 0, areaSqm: 0, locked: false });
  project.sheets[0]!.stickies.push({ id: 'sticky', x: 0, y: 0, text: 'Заметка' });
  const store = createProjectStore({ repository: repo });
  await store.getState().initialize(selectedOwner); await store.getState().openProject(project);
  return { store, repo, name };
}
const removeTarget = (kind: TargetKind) => (sheet: ProcessSheet) => {
  if (kind === 'node') sheet.nodes = sheet.nodes.filter(item => item.id !== targets.node);
  if (kind === 'group') sheet.groups = sheet.groups.filter(item => item.id !== targets.group);
  if (kind === 'edge') sheet.edges = sheet.edges.filter(item => item.id !== targets.edge);
};

describe('atomic target validation for new loss cards', () => {
  it.each(Object.keys(targets) as TargetKind[])('rejects a new card when its %s deletion is already queued', async kind => {
    const { store, repo } = await setup();
    const visible = store.getState().projects.p!;
    const removing = store.getState().editSheet('p', 'sheet_1', removeTarget(kind));
    // The UI still sees the target while both writes are being queued.
    expect(store.getState().projects.p).toBe(visible);
    const saving = store.getState().saveLoss('p', loss(targets[kind]));
    await expect(saving).rejects.toThrow(/объект|узел|групп|связ/i); await removing;
    const snapshot = await repo.loadOwner(owner);
    expect(snapshot.projects[0]?.losses).toEqual([]);
    expect(snapshot.outbox).toHaveLength(1); expect(snapshot.outbox[0]?.kind).toBe('UPDATE_PROJECT');
    expect(snapshot.projects[0]?.syncMetadata?.localRevision).toBe(1);
    expect(store.getState().projects.p?.losses).toEqual([]);
  });

  it.each(Object.keys(targets) as TargetKind[])('accepts a new card for an existing %s', async kind => {
    const { store, repo } = await setup(), card = loss(targets[kind]);
    await store.getState().saveLoss('p', card);
    const snapshot = await repo.loadOwner(owner);
    const nodeTitle = kind === 'node' ? 'Рабочее место 1' : kind === 'group' ? 'Группа' : 'Склад → Рабочее место 1';
    expect(snapshot.projects[0]?.losses).toEqual([{ ...card, nodeTitle }]);
    expect(snapshot.outbox).toMatchObject([{ kind: 'SAVE_LOSS', loss: { ...card, nodeTitle }, status: 'pending' }]);
  });

  it.each(Object.keys(targets) as TargetKind[])('allows journal editing of an existing orphan card after queued %s deletion', async kind => {
    const { store, repo } = await setup(), card = loss(targets[kind]);
    await store.getState().saveLoss('p', card);
    const removing = store.getState().editSheet('p', 'sheet_1', removeTarget(kind));
    const saving = store.getState().saveLoss('p', { ...card, observation: 'Правка существующей карточки' });
    await Promise.all([removing, saving]);
    const snapshot = await repo.loadOwner(owner);
    expect(snapshot.projects[0]?.losses).toMatchObject([{ id: card.id, observation: 'Правка существующей карточки' }]);
    expect(snapshot.outbox.find(op => op.kind === 'SAVE_LOSS')).toMatchObject({
      loss: { id: card.id, observation: 'Правка существующей карточки' }, localRevision: 3,
    });
  });

  it.each(['sticky', 'other_op_1', 'missing'])('rejects a new card for invalid target %s without changing storage', async target => {
    const { store, repo } = await setup(), before = await repo.loadOwner(owner);
    await expect(store.getState().saveLoss('p', loss(target))).rejects.toThrow(/объект|узел|групп|связ/i);
    expect(await repo.loadOwner(owner)).toEqual(before);
  });

  it('checks the durable project when another connection deleted a target absent from the visible snapshot', async () => {
    const { store, repo, name } = await setup();
    const otherRepo = await openRepository(name); repositories.push(otherRepo);
    const other = createProjectStore({ repository: otherRepo }); await other.getState().initialize(owner);
    await other.getState().editSheet('p', 'sheet_1', removeTarget('node'));
    expect(store.getState().projects.p?.sheets[0]?.nodes.some(item => item.id === targets.node)).toBe(true);
    const before = await repo.loadOwner(owner);
    await expect(store.getState().saveLoss('p', loss(targets.node))).rejects.toThrow(/объект|узел|групп|связ/i);
    expect(await repo.loadOwner(owner)).toEqual(before);
  });

  it('allows only the existing orphan ID to be edited and rejects a new UUID for its removed target', async () => {
    const { store, repo } = await setup(), card = loss(targets.node);
    await store.getState().saveLoss('p', card);
    await store.getState().editSheet('p', 'sheet_1', removeTarget('node'));
    await store.getState().saveLoss('p', { ...card, observation: 'Правка orphan' });
    const before = await repo.loadOwner(owner);
    await expect(store.getState().saveLoss('p', { ...card, id: 'new-uuid', version: 10 })).rejects.toThrow(/объект/i);
    expect(await repo.loadOwner(owner)).toEqual(before);
  });

  it('enforces the same new-card target rule in guest storage', async () => {
    const { store, repo } = await setup('guest');
    const removing = store.getState().editSheet('p', 'sheet_1', removeTarget('node'));
    const saving = store.getState().saveLoss('p', loss(targets.node));
    await expect(saving).rejects.toThrow(/объект|узел|групп|связ/i); await removing;
    const snapshot = await repo.loadOwner('guest');
    expect(snapshot.projects[0]?.losses).toEqual([]); expect(snapshot.outbox).toEqual([]);
    expect(snapshot.projects[0]?.syncMetadata?.localRevision).toBe(1);
  });

  it.each(['node', 'group', 'edge'] as const)('derives a new %s card title after a queued target rename', async kind => {
    const { store, repo } = await setup();
    const renaming = store.getState().editSheet('p', 'sheet_1', sheet => {
      const entity = kind === 'group' ? sheet.groups[0]! : sheet.nodes.find(node => node.id === targets.node)!;
      entity.title = 'Новое имя';
    });
    const saving = store.getState().saveLoss('p', loss(targets[kind])); await Promise.all([renaming, saving]);
    const expected = kind === 'edge' ? 'Склад → Новое имя' : 'Новое имя', snapshot = await repo.loadOwner(owner);
    expect(snapshot.projects[0]?.losses[0]?.nodeTitle).toBe(expected);
    expect(snapshot.outbox.find(op => op.kind === 'SAVE_LOSS')).toMatchObject({ loss: { nodeTitle: expected } });
  });

  it('bounds a newly derived title to 200 Unicode codepoints without truncating the target itself', async () => {
    const { store, repo } = await setup(), title = '😀'.repeat(220);
    await store.getState().editSheet('p', 'sheet_1', sheet => { sheet.nodes.find(node => node.id === targets.node)!.title = title; });
    await store.getState().saveLoss('p', loss(targets.node));
    const project = (await repo.loadOwner(owner)).projects[0]!;
    expect(project.losses[0]?.nodeTitle).toBe('😀'.repeat(199) + '…');
    expect(Array.from(project.losses[0]!.nodeTitle)).toHaveLength(200);
    expect(project.sheets[0]?.nodes.find(node => node.id === targets.node)?.title).toBe(title);
  });

  it('keeps the stored title of an existing orphan card when editing its journal fields', async () => {
    const { store, repo } = await setup();
    await store.getState().saveLoss('p', loss(targets.node));
    const saved = (await repo.loadOwner(owner)).projects[0]!.losses[0]!;
    await store.getState().editSheet('p', 'sheet_1', removeTarget('node'));
    await store.getState().saveLoss('p', { ...saved, observation: 'Новое наблюдение' });
    expect((await repo.loadOwner(owner)).projects[0]?.losses[0]).toEqual({ ...saved, observation: 'Новое наблюдение' });
  });
});
