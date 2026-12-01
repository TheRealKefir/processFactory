import { describe, expect, it } from 'vitest';
import { createEmptyProject } from '../../data/defaultConfigs';
import { lossFromDto, lossToDto } from '../../api/dto';
import { collectMapProblems, createMapProblem, mapObjectTitle, type MapProblemContext } from './mapProblems';

function setup() {
  const project = createEmptyProject('project', 'guest', 'Поток', '2026-11-28T00:00:00Z');
  const sheet = project.sheets[0]!;
  const context: MapProblemContext = { projectId: project.id, sheetId: sheet.id, entityId: sheet.nodes[1]!.id, id: 'problem' };
  return { project, sheet, context };
}
describe('map problem drafts and markers', () => {
  it('bounds the persisted edge label to 200 Unicode codepoints while keeping the full UI title', () => {
    const { project, sheet, context } = setup();
    const edge = sheet.edges[0]!;
    sheet.nodes.find(node => node.id === edge.from)!.title = 'А'.repeat(150);
    sheet.nodes.find(node => node.id === edge.to)!.title = '😀'.repeat(150);
    const title = mapObjectTitle(sheet, edge.id)!;
    expect(Array.from(title)).toHaveLength(303);
    const loss = createMapProblem(project, { ...context, entityId: edge.id }, { observation: 'Очередь', mudaType: 'Ожидание', hypothesis: '' });
    expect(Array.from(loss.nodeTitle)).toHaveLength(200);
    expect(loss.nodeTitle).toBe('А'.repeat(150) + ' → ' + '😀'.repeat(46) + '…');
    const dto = { ...lossToDto(loss), id: loss.id, sheet_key: loss.sheetId, version: 1, updated_at: '2026-11-28T00:00:00Z' };
    expect(Array.from(dto.node_title)).toHaveLength(200);
    expect(lossFromDto(dto).nodeTitle).toBe(loss.nodeTitle);
    expect(mapObjectTitle(sheet, edge.id)).toBe(title);
  });
  it('creates a minimal draft with explicit Muda and no asserted root cause', () => {
    const { project, context } = setup();
    expect(createMapProblem(project, context, { observation: '  Очередь  ', mudaType: 'Ожидание', hypothesis: '' })).toMatchObject({
      id: 'problem', nodeOrEdgeId: context.entityId, observation: 'Очередь', mudaType: 'Ожидание', status: 'draft', whys: [], rootWhyIndex: -1, d5Action: '',
    });
    expect(createMapProblem(project, context, { observation: 'Очередь', mudaType: 'Ожидание', hypothesis: '  Партия  ' }).whys).toEqual(['Партия']);
  });
  it('rejects an implicit Muda, empty observation, stale sheet and removed object', () => {
    const { project, sheet, context } = setup();
    expect(() => createMapProblem(project, context, { observation: 'Очередь', mudaType: '', hypothesis: '' })).toThrow();
    expect(() => createMapProblem(project, context, { observation: '  ', mudaType: 'Ожидание', hypothesis: '' })).toThrow();
    expect(() => createMapProblem(project, { ...context, sheetId: 'removed' }, { observation: 'Очередь', mudaType: 'Ожидание', hypothesis: '' })).toThrow();
    sheet.nodes = sheet.nodes.filter(node => node.id !== context.entityId);
    expect(() => createMapProblem(project, context, { observation: 'Очередь', mudaType: 'Ожидание', hypothesis: '' })).toThrow(/удалён/);
  });
  it('uses the current title and describes edge endpoints', () => {
    const { project, sheet, context } = setup();
    sheet.nodes[1]!.title = 'Переименованное РМ';
    expect(createMapProblem(project, context, { observation: 'Очередь', mudaType: 'Ожидание', hypothesis: '' }).nodeTitle).toBe('Переименованное РМ');
    const edge = sheet.edges[0]!;
    expect(mapObjectTitle(sheet, edge.id)).toBe(`${sheet.nodes.find(node => node.id === edge.from)!.title} → ${sheet.nodes.find(node => node.id === edge.to)!.title}`);
  });
  it('keeps global numbers, filters missing objects and aggregates hidden steps by unique loss ID', () => {
    const { project, sheet, context } = setup();
    const first = createMapProblem(project, context, { observation: 'Очередь', mudaType: 'Ожидание', hypothesis: '' });
    sheet.groups.push({ id: 'table', code: 'РМ1', title: 'Стол', kind: 'workstation', x: 0, y: 0, w: 240, h: 180, staff: 1, executionMode: 'serial', tableCostRub: 0, equipmentCostRub: 0, areaSqm: 0, locked: false });
    sheet.nodes.push({ ...sheet.nodes[1]!, id: 'step', kind: 'step', stationGroupId: 'table', stepNo: 1 });
    project.losses = [{ ...first, id: 'other-sheet', sheetId: 'elsewhere' }, first, { ...first, id: 'child', nodeOrEdgeId: 'step' }, { ...first, id: 'own', nodeOrEdgeId: 'table' }, { ...first, id: 'child', nodeOrEdgeId: 'step' }, { ...first, id: 'orphan', nodeOrEdgeId: 'gone' }];
    const collapsed = collectMapProblems(project.losses, sheet);
    expect(collapsed.get(context.entityId)?.map(item => item.number)).toEqual([2]);
    expect(collapsed.get('table')?.map(item => item.loss.id)).toEqual(['child', 'own']);
    expect(collapsed.has('step')).toBe(false);
    expect(collapsed.has('gone')).toBe(false);
    sheet.viewLevel = 'steps';
    const expanded = collectMapProblems(project.losses, sheet);
    expect(expanded.get('step')?.map(item => item.loss.id)).toEqual(['child']);
    expect(expanded.get('table')?.map(item => item.loss.id)).toEqual(['own']);
  });
});
