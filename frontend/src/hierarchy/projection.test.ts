import { describe, expect, it } from 'vitest';
import type { ProcessEdge, ProcessNode, WorkstationGroup } from '../types/domain';
import type { BoundaryPort, HierarchyFocus, HierarchyProjection, HierarchySheetInput, ProcessContainer } from './types';
import { projectHierarchy } from './projection';

function group(id: string): WorkstationGroup {
  return { id, code: id, title: id, kind: 'workstation', x: 0, y: 0, w: 200, h: 100,
    staff: 1, tableCostRub: 0, equipmentCostRub: 0, areaSqm: 0, locked: false };
}

function node(id: string, kind: ProcessNode['kind'] = 'operation'): ProcessNode {
  return { id, kind, title: id, x: 0, y: 0, timeValue: 1, timeUnit: 'сек', staff: 1, overheadRub: 0, locked: false };
}

function step(id: string, groupId: string, stepNo: number, dependencies?: string[]): ProcessNode {
  return { ...node(id, 'step'), stationGroupId: groupId, stepNo,
    ...(dependencies === undefined ? {} : { dependsOnStepIds: dependencies }) };
}

function edge(id: string, from: string, to: string): ProcessEdge {
  return { id, from, to, method: 'Вручную', timeValue: 1, timeUnit: 'сек', batchSize: 1, costRub: 0 };
}

function container(id: string, members: string[], parent: string | null = null): ProcessContainer {
  return { id, title: id, memberEntityIds: members, parentContainerId: parent };
}

function fixture(): HierarchySheetInput {
  return {
    groups: ['a', 'b', 'c', 'd', 'spare'].map(group),
    nodes: [node('wh', 'warehouse'), node('out', 'output'), node('ref', 'ref'),
      step('a1', 'a', 1), step('a2', 'a', 2), step('b1', 'b', 1)],
    edges: [edge('in-a', 'wh', 'a'), edge('in-b', 'wh', 'b'), edge('a-b', 'a', 'b'),
      edge('b-c', 'b', 'c'), edge('b-d', 'b', 'd'), edge('c-out', 'c', 'out'),
      edge('parallel', 'c', 'out'), edge('outside', 'd', 'out'), edge('direct', 'wh', 'spare')],
    stickies: [{ id: 'note', x: 0, y: 0, text: 'Не производственная сущность' }],
    hierarchy: { containers: [container('P', ['a']), container('C', ['b', 'c'], 'P'), container('R', ['d'])] },
  };
}

function port(ownerId: string, direction: 'in' | 'out', edgeId: string,
  ownerKind: BoundaryPort['ownerKind'] = 'container'): BoundaryPort {
  return { id: `hport:${JSON.stringify([ownerKind, ownerId, direction, edgeId])}`, ownerKind, ownerId, direction, edgeId };
}

const entity = (entityId: string) => ({ kind: 'entity' as const, entityId });
const boundary = (owner: string, direction: 'in' | 'out', id: string) => ({ kind: 'port' as const, portId: port(owner, direction, id).id });
const sortIds = (ids: string[]) => [...ids].sort();

function coverage(projection: HierarchyProjection): Record<string, string> {
  return Object.fromEntries(projection.edgeCoverage.map(entry => [entry.edgeId, entry.visibility]));
}

function assertEveryEdge(sheet: HierarchySheetInput, projection: HierarchyProjection): void {
  expect(projection.edgeCoverage.map(entry => entry.edgeId)).toEqual(sortIds(sheet.edges.map(entry => entry.id)));
  const originalIds = new Set(sheet.edges.map(entry => entry.id));
  for (const link of projection.materialLinks) expect(originalIds.has(link.edgeId)).toBe(true);
  for (const entry of projection.ports) expect(originalIds.has(entry.edgeId)).toBe(true);
  expect(new Set(projection.ports.map(entry => entry.id)).size).toBe(projection.ports.length);
}

function freezeDeep<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    Object.values(value).forEach(freezeDeep);
    Object.freeze(value);
  }
  return value;
}

describe('pure hierarchy projection', () => {
  it('projects a flat sheet without exposing steps or stickies as material entities', () => {
    const sheet = { ...fixture(), hierarchy: undefined };
    const projection = projectHierarchy(sheet, { kind: 'sheet' });
    expect(projection.isValid).toBe(true);
    expect(projection.entities).toEqual(['a', 'b', 'c', 'd', 'out', 'ref', 'spare', 'wh']
      .map(id => ({ id, kind: 'entity' })));
    expect(projection.ports).toEqual([]);
    expect(projection.materialLinks).toHaveLength(sheet.edges.length);
    expect(projection.materialLinks).toContainEqual({ edgeId: 'a-b', from: entity('a'), to: entity('b') });
    expect(Object.values(coverage(projection))).toEqual(Array(sheet.edges.length).fill('visible'));
    expect(projection.stepDependencies).toEqual([]);
    assertEveryEdge(sheet, projection);
  });

  it('shows root containers and unassigned entities with exact collapsed-boundary links', () => {
    const sheet = fixture();
    const projection = projectHierarchy(sheet, { kind: 'sheet' });
    expect(projection.isValid).toBe(true);
    expect(projection.entities).toEqual([{ id: 'P', kind: 'container' }, { id: 'R', kind: 'container' },
      ...['out', 'ref', 'spare', 'wh'].map(id => ({ id, kind: 'entity' }))]);
    expect(projection.materialLinks).toEqual([
      { edgeId: 'b-d', from: boundary('P', 'out', 'b-d'), to: boundary('R', 'in', 'b-d') },
      { edgeId: 'c-out', from: boundary('P', 'out', 'c-out'), to: entity('out') },
      { edgeId: 'direct', from: entity('wh'), to: entity('spare') },
      { edgeId: 'in-a', from: entity('wh'), to: boundary('P', 'in', 'in-a') },
      { edgeId: 'in-b', from: entity('wh'), to: boundary('P', 'in', 'in-b') },
      { edgeId: 'outside', from: boundary('R', 'out', 'outside'), to: entity('out') },
      { edgeId: 'parallel', from: boundary('P', 'out', 'parallel'), to: entity('out') },
    ]);
    expect(coverage(projection)).toEqual({ 'a-b': 'internal', 'b-c': 'internal', 'b-d': 'visible',
      'c-out': 'visible', direct: 'visible', 'in-a': 'visible', 'in-b': 'visible', outside: 'visible', parallel: 'visible' });
    expect(projection.ports).toHaveLength(7);
    expect(projection.ports.some(entry => entry.ownerId === 'C')).toBe(false);
    assertEveryEdge(sheet, projection);
  });

  it('projects immediate children and current-container cuts without flattening transitive leaves', () => {
    const sheet = fixture();
    const projection = projectHierarchy(sheet, { kind: 'container', containerId: 'P' });
    expect(projection.entities).toEqual([{ id: 'C', kind: 'container' }, { id: 'a', kind: 'entity' }]);
    expect(projection.materialLinks).toEqual([
      { edgeId: 'a-b', from: entity('a'), to: boundary('C', 'in', 'a-b') },
      { edgeId: 'b-d', from: boundary('C', 'out', 'b-d'), to: boundary('P', 'out', 'b-d') },
      { edgeId: 'c-out', from: boundary('C', 'out', 'c-out'), to: boundary('P', 'out', 'c-out') },
      { edgeId: 'in-a', from: boundary('P', 'in', 'in-a'), to: entity('a') },
      { edgeId: 'in-b', from: boundary('P', 'in', 'in-b'), to: boundary('C', 'in', 'in-b') },
      { edgeId: 'parallel', from: boundary('C', 'out', 'parallel'), to: boundary('P', 'out', 'parallel') },
    ]);
    expect(coverage(projection)).toEqual({ 'a-b': 'visible', 'b-c': 'internal', 'b-d': 'visible',
      'c-out': 'visible', direct: 'outside', 'in-a': 'visible', 'in-b': 'visible', outside: 'outside', parallel: 'visible' });
    expect(projection.ports).toHaveLength(10);
    assertEveryEdge(sheet, projection);
  });

  it('projects a nested focus with exact inbound and outbound original edge IDs', () => {
    const sheet = fixture();
    const projection = projectHierarchy(sheet, { kind: 'container', containerId: 'C' });
    expect(projection.entities).toEqual([{ id: 'b', kind: 'entity' }, { id: 'c', kind: 'entity' }]);
    expect(projection.ports).toEqual([
      port('C', 'in', 'a-b'), port('C', 'in', 'in-b'), port('C', 'out', 'b-d'),
      port('C', 'out', 'c-out'), port('C', 'out', 'parallel'),
    ]);
    expect(projection.materialLinks).toContainEqual({ edgeId: 'b-c', from: entity('b'), to: entity('c') });
    expect(coverage(projection)).toMatchObject({ 'b-c': 'visible', 'in-a': 'outside', outside: 'outside' });
    assertEveryEdge(sheet, projection);
  });

  it('keeps distinct ports and links for parallel flows between the same blocks', () => {
    const sheet = fixture();
    const projection = projectHierarchy(sheet, { kind: 'sheet' });
    const flows = projection.materialLinks.filter(link => ['c-out', 'parallel'].includes(link.edgeId));
    expect(flows).toHaveLength(2);
    expect(flows[0]!.from).not.toEqual(flows[1]!.from);
    expect(flows.map(link => link.edgeId)).toEqual(['c-out', 'parallel']);
    expect(flows.map(link => link.to)).toEqual([entity('out'), entity('out')]);
  });

  it('keeps nonconvex quotient cycles as two original cuts without diagnosing a production cycle', () => {
    const sheet = { ...fixture(), groups: ['a', 'b', 'c'].map(group), nodes: [],
      hierarchy: { containers: [container('AC', ['a', 'c'])] }, edges: [edge('ab', 'a', 'b'), edge('bc', 'b', 'c')] };
    const projection = projectHierarchy(sheet, { kind: 'sheet' });
    expect(projection.isValid).toBe(true);
    expect(projection.diagnostics).toEqual([]);
    expect(projection.materialLinks).toEqual([
      { edgeId: 'ab', from: boundary('AC', 'out', 'ab'), to: entity('b') },
      { edgeId: 'bc', from: entity('b'), to: boundary('AC', 'in', 'bc') },
    ]);
    expect(coverage(projection)).toEqual({ ab: 'visible', bc: 'visible' });
  });

  it('uses collision-free JSON tuple port IDs for punctuation and Unicode identifiers', () => {
    const id = 'Процесс:["in",",]"', edgeId = 'поток:["x",":]';
    const sheet = { ...fixture(), hierarchy: { containers: [container(id, ['a'])] },
      edges: [edge(edgeId, 'wh', 'a')] };
    const projection = projectHierarchy(sheet, { kind: 'sheet' });
    expect(projection.ports).toEqual([port(id, 'in', edgeId)]);
    expect(JSON.parse(projection.ports[0]!.id.slice('hport:'.length))).toEqual(['container', id, 'in', edgeId]);
  });

  it('classifies ref links as navigation at every focus without material ports or links', () => {
    const sheet = { ...fixture(), edges: [edge('navigation', 'ref', 'a')] };
    for (const focus of [{ kind: 'sheet' }, { kind: 'container', containerId: 'P' }, { kind: 'group', groupId: 'a' }] as const) {
      const projection = projectHierarchy(sheet, focus);
      expect(projection.isValid).toBe(true);
      expect(projection.edgeCoverage).toEqual([{ edgeId: 'navigation', visibility: 'navigation' }]);
      expect(projection.ports).toEqual([]);
      expect(projection.materialLinks).toEqual([]);
    }
  });

  it('shows only the focused group steps and keeps omitted dependencies distinct from explicit roots', () => {
    const sheet = { ...fixture(), edges: [], nodes: [step('a5', 'a', 5, ['a4', 'a2']), step('other', 'b', 1),
      step('a3', 'a', 3, []), step('a1', 'a', 1, []), step('a4', 'a', 4), step('a2', 'a', 2)] };
    const projection = projectHierarchy(sheet, { kind: 'group', groupId: 'a' });
    expect(projection.entities).toEqual(['a1', 'a2', 'a3', 'a4', 'a5'].map(id => ({ id, kind: 'step' })));
    expect(projection.stepDependencies).toEqual([
      { id: 'hdep:["a","a1","a2"]', fromStepId: 'a1', toStepId: 'a2', source: 'implicit' },
      { id: 'hdep:["a","a2","a5"]', fromStepId: 'a2', toStepId: 'a5', source: 'explicit' },
      { id: 'hdep:["a","a3","a4"]', fromStepId: 'a3', toStepId: 'a4', source: 'implicit' },
      { id: 'hdep:["a","a4","a5"]', fromStepId: 'a4', toStepId: 'a5', source: 'explicit' },
    ]);
    expect(projection.entities.some(entry => entry.id === 'other')).toBe(false);
    expect(projectHierarchy(sheet, { kind: 'group', groupId: 'b' }).entities).toEqual([{ id: 'other', kind: 'step' }]);
  });

  it('uses stepNo rather than node-array order for implicit predecessors and explicit replacement', () => {
    const sheet = { ...fixture(), edges: [], nodes: [step('third', 'a', 3, ['first']), step('first', 'a', 1), step('second', 'a', 2, [])] };
    const projection = projectHierarchy(sheet, { kind: 'group', groupId: 'a' });
    expect(projection.stepDependencies).toEqual([
      { id: 'hdep:["a","first","third"]', fromStepId: 'first', toStepId: 'third', source: 'explicit' },
    ]);
  });

  it('keeps group cut ports unbound to actions instead of inventing first or last step material links', () => {
    const sheet = fixture();
    const projection = projectHierarchy(sheet, { kind: 'group', groupId: 'a' });
    expect(projection.isValid).toBe(true);
    expect(projection.entities).toEqual([{ id: 'a1', kind: 'step' }, { id: 'a2', kind: 'step' }]);
    expect(projection.ports).toEqual([port('a', 'in', 'in-a', 'group'), port('a', 'out', 'a-b', 'group')]);
    expect(projection.materialLinks).toEqual([]);
    expect(coverage(projection)).toEqual({ 'a-b': 'visible', 'b-c': 'outside', 'b-d': 'outside', 'c-out': 'outside',
      direct: 'outside', 'in-a': 'visible', 'in-b': 'outside', outside: 'outside', parallel: 'outside' });
    assertEveryEdge(sheet, projection);
  });

  it('diagnoses dependencies outside the focused group without connecting another group step', () => {
    const sheet = { ...fixture(), edges: [], nodes: [step('a1', 'a', 1, []), step('b1', 'b', 1, []),
      step('a2', 'a', 2, ['b1', 'missing', 'a1'])] };
    const projection = projectHierarchy(sheet, { kind: 'group', groupId: 'a' });
    expect(projection.isValid).toBe(false);
    expect(projection.stepDependencies).toEqual([
      { id: 'hdep:["a","a1","a2"]', fromStepId: 'a1', toStepId: 'a2', source: 'explicit' },
    ]);
    expect(projection.diagnostics).toEqual([
      expect.objectContaining({ code: 'HIERARCHY_DANGLING_REFERENCE', fieldPath: 'nodes[2].dependsOnStepIds[0]', entityIds: ['a2', 'b1', 'a'] }),
      expect.objectContaining({ code: 'HIERARCHY_DANGLING_REFERENCE', fieldPath: 'nodes[2].dependsOnStepIds[1]', entityIds: ['a2', 'missing', 'a'] }),
    ]);
  });

  it('represents repeated local dependency IDs once without rewriting their original array', () => {
    const sheet = freezeDeep({ ...fixture(), edges: [], nodes: [step('a1', 'a', 1), step('a2', 'a', 2, ['a1', 'a1'])] });
    const projection = projectHierarchy(sheet, { kind: 'group', groupId: 'a' });
    expect(projection.isValid).toBe(true);
    expect(projection.stepDependencies).toEqual([
      { id: 'hdep:["a","a1","a2"]', fromStepId: 'a1', toStepId: 'a2', source: 'explicit' },
    ]);
    expect(sheet.nodes[1]!.dependsOnStepIds).toEqual(['a1', 'a1']);
  });

  it.each(['a1', 7, { predecessor: 'a1' }, false, true].map(raw => ({ raw })))
    ('diagnoses malformed explicit dependency shape $raw without inventing an implicit predecessor', ({ raw }) => {
      const sheet = freezeDeep({ ...fixture(), edges: [], nodes: [step('a1', 'a', 1),
        { ...step('a2', 'a', 2), dependsOnStepIds: raw as unknown as string[] }] });
      const before = structuredClone(sheet);
      const projection = projectHierarchy(sheet, { kind: 'group', groupId: 'a' });
      expect(projection.isValid).toBe(false);
      expect(projection.stepDependencies).toEqual([]);
      expect(projection.diagnostics).toEqual([expect.objectContaining({ code: 'HIERARCHY_INVALID_STRUCTURE',
        fieldPath: 'nodes[1].dependsOnStepIds', entityIds: ['a2', 'a'] })]);
      expect(projection.diagnostics[0]!.messageRu).toMatch(/[А-Яа-яЁё]/);
      expect(sheet).toEqual(before);
    });

  it('diagnoses nonstring dependency items without leaking them into entity IDs or losing valid local dependencies', () => {
    const raw = ['a1', null, 7, { id: 'a1' }, false, ['a1']];
    const sheet = freezeDeep({ ...fixture(), edges: [], nodes: [step('a1', 'a', 1),
      { ...step('a2', 'a', 2), dependsOnStepIds: raw as unknown as string[] }] });
    const before = structuredClone(sheet);
    const projection = projectHierarchy(sheet, { kind: 'group', groupId: 'a' });
    expect(projection.isValid).toBe(false);
    expect(projection.stepDependencies).toEqual([
      { id: 'hdep:["a","a1","a2"]', fromStepId: 'a1', toStepId: 'a2', source: 'explicit' },
    ]);
    expect(projection.diagnostics).toEqual([1, 2, 3, 4, 5].map(index => expect.objectContaining({
      code: 'HIERARCHY_INVALID_STRUCTURE', fieldPath: `nodes[1].dependsOnStepIds[${index}]`, entityIds: ['a2', 'a'],
    })));
    projection.diagnostics.forEach(issue => {
      expect(issue.entityIds.every(id => typeof id === 'string')).toBe(true);
      expect(issue.messageRu).toMatch(/[А-Яа-яЁё]/);
    });
    expect(sheet).toEqual(before);
  });

  it.each([undefined, null].map(raw => ({ raw })))('preserves nullish engine dependency semantics for $raw', ({ raw }) => {
    const sheet = freezeDeep({ ...fixture(), edges: [], nodes: [step('a1', 'a', 1),
      { ...step('a2', 'a', 2), dependsOnStepIds: raw as unknown as string[] }] });
    const projection = projectHierarchy(sheet, { kind: 'group', groupId: 'a' });
    expect(projection.isValid).toBe(true);
    expect(projection.diagnostics).toEqual([]);
    expect(projection.stepDependencies).toEqual([
      { id: 'hdep:["a","a1","a2"]', fromStepId: 'a1', toStepId: 'a2', source: 'implicit' },
    ]);
    expect(sheet.nodes[1]!.dependsOnStepIds).toBe(raw);
  });

  it('does not reinterpret a local step cycle as a hierarchy parent cycle', () => {
    const sheet = { ...fixture(), edges: [], nodes: [step('a1', 'a', 1, ['a2']), step('a2', 'a', 2)] };
    const projection = projectHierarchy(sheet, { kind: 'group', groupId: 'a' });
    expect(projection.diagnostics).toEqual([]);
    expect(projection.stepDependencies).toHaveLength(2);
  });

  it('rejects bad material endpoints before navigation while preserving other original flows', () => {
    const sheet = { ...fixture(), edges: [edge('missing', 'wh', 'absent'), edge('step-target', 'a', 'a1'),
      edge('bad-ref', 'ref', 'absent'), edge('good', 'wh', 'a'), edge('navigation', 'ref', 'a')] };
    const projection = projectHierarchy(sheet, { kind: 'sheet' });
    expect(projection.isValid).toBe(false);
    expect(coverage(projection)).toEqual({ 'bad-ref': 'invalid', good: 'visible', missing: 'invalid',
      navigation: 'navigation', 'step-target': 'invalid' });
    expect(projection.materialLinks).toEqual([{ edgeId: 'good', from: entity('wh'), to: boundary('P', 'in', 'good') }]);
    expect(projection.ports).toEqual([port('P', 'in', 'good')]);
    expect(projection.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'HIERARCHY_DANGLING_REFERENCE', fieldPath: 'edges[0].to', entityIds: ['missing', 'absent'] }),
      expect.objectContaining({ code: 'HIERARCHY_INVALID_STRUCTURE', fieldPath: 'edges[1].to', entityIds: ['step-target', 'a1'] }),
      expect.objectContaining({ code: 'HIERARCHY_DANGLING_REFERENCE', fieldPath: 'edges[2].to', entityIds: ['bad-ref', 'absent'] }),
    ]));
    projection.diagnostics.forEach(issue => expect(issue.messageRu).toMatch(/[А-Яа-яЁё]/));
    assertEveryEdge(sheet, projection);
  });

  it('returns flat sheet recovery for invalid hierarchy without classifying valid physical edges as invalid', () => {
    const sheet = freezeDeep({ ...fixture(), hierarchy: { containers: [] } });
    const before = structuredClone(sheet);
    const projection = projectHierarchy(sheet, { kind: 'container', containerId: 'P' });
    const flat = projectHierarchy({ ...sheet, hierarchy: undefined }, { kind: 'sheet' });
    expect(projection).toEqual({ ...flat, isValid: false, diagnostics: [expect.objectContaining({
      code: 'HIERARCHY_EMPTY_CONTAINER', fieldPath: 'hierarchy.containers',
    })] });
    expect(projection.focus).toEqual({ kind: 'sheet' });
    expect(projection.edgeCoverage.every(entry => entry.visibility === 'visible')).toBe(true);
    expect(sheet).toEqual(before);
  });

  it.each([
    { focus: { kind: 'container', containerId: 'missing' } as const, fieldPath: 'focus.containerId' },
    { focus: { kind: 'group', groupId: 'a1' } as const, fieldPath: 'focus.groupId' },
  ])('returns a diagnosed valid root projection for unknown $fieldPath', ({ focus, fieldPath }) => {
    const sheet = fixture();
    const projection = projectHierarchy(sheet, freezeDeep(focus));
    const root = projectHierarchy(sheet, { kind: 'sheet' });
    expect(projection).toEqual({ ...root, isValid: false, diagnostics: [expect.objectContaining({
      code: 'HIERARCHY_DANGLING_REFERENCE', fieldPath,
    })] });
    assertEveryEdge(sheet, projection);
  });

  it.each([null, { kind: 'other' }, { kind: 'container' }, { kind: 'group', groupId: '  ' }].map(raw => ({ raw })))
    ('returns a diagnosed root projection for malformed focus $raw', ({ raw }) => {
      const sheet = fixture();
      const projection = projectHierarchy(sheet, raw as HierarchyFocus);
      expect(projection).toEqual({ ...projectHierarchy(sheet, { kind: 'sheet' }), isValid: false,
        diagnostics: [expect.objectContaining({ code: 'HIERARCHY_INVALID_STRUCTURE', fieldPath: 'focus' })] });
    });

  it('is deterministic under independent array reordering using code-unit ID sorting', () => {
    const sheet = { ...fixture(), edges: [edge('ä', 'wh', 'a'), edge('a', 'wh', 'a'), edge('Z', 'wh', 'a')] };
    const reversed = { ...sheet, groups: [...sheet.groups].reverse(), nodes: [...sheet.nodes].reverse(),
      edges: [...sheet.edges].reverse(), stickies: [...sheet.stickies].reverse(),
      hierarchy: { containers: sheet.hierarchy!.containers.map(entry => ({ ...entry, memberEntityIds: [...entry.memberEntityIds].reverse() })).reverse() } };
    const original = projectHierarchy(sheet, { kind: 'container', containerId: 'P' });
    expect(original).toEqual(projectHierarchy(reversed, { kind: 'container', containerId: 'P' }));
    expect(original.edgeCoverage.map(entry => entry.edgeId)).toEqual(['Z', 'a', 'ä']);
  });

  it('preserves deep-frozen graph structure, array identity and original material attributes', () => {
    const sheet = freezeDeep(fixture());
    const before = structuredClone(sheet);
    const arrays = [sheet.groups, sheet.nodes, sheet.edges, sheet.stickies, sheet.hierarchy!.containers];
    const first = projectHierarchy(sheet, { kind: 'container', containerId: 'P' });
    const second = projectHierarchy(sheet, { kind: 'container', containerId: 'P' });
    expect(first).toEqual(second);
    expect(first.ports).not.toBe(second.ports);
    expect(sheet).toEqual(before);
    [sheet.groups, sheet.nodes, sheet.edges, sheet.stickies, sheet.hierarchy!.containers]
      .forEach((value, index) => expect(value).toBe(arrays[index]));
    expect(sheet.edges.find(entry => entry.id === 'in-a')).toMatchObject({ from: 'wh', to: 'a', batchSize: 1, costRub: 0 });
  });

  it('does not read production times, costs or quantities or validate the physical DAG', () => {
    const sheet = fixture();
    Object.defineProperty(sheet.edges[0]!, 'timeValue', { get() { throw new Error('Do not analyze.'); } });
    Object.defineProperty(sheet.groups[0]!, 'elapsedCycleSec', { get() { throw new Error('Do not calculate.'); } });
    const cyclic = { ...sheet, edges: [...sheet.edges, edge('cycle', 'c', 'a')] };
    const projection = projectHierarchy(cyclic, { kind: 'container', containerId: 'P' });
    expect(projection.isValid).toBe(true);
    expect(projection.diagnostics).toEqual([]);
    assertEveryEdge(cyclic, projection);
  });
});
