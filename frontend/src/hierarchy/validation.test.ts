import { describe, expect, it } from 'vitest';
import type { ProcessNode, WorkstationGroup } from '../types/domain';
import type { HierarchySheetInput, ProcessContainer, ProcessHierarchy } from './types';
import { validateHierarchy } from './validation';

function group(id: string): WorkstationGroup {
  return { id, code: id, title: id, kind: 'workstation', x: 0, y: 0, w: 200, h: 100,
    staff: 1, tableCostRub: 0, equipmentCostRub: 0, areaSqm: 0, locked: false };
}

function node(id: string, kind: ProcessNode['kind'] = 'operation'): ProcessNode {
  return { id, kind, title: id, x: 0, y: 0, timeValue: 1, timeUnit: 'сек', staff: 1,
    overheadRub: 0, locked: false, ...(kind === 'step' ? { stationGroupId: 'rm1', stepNo: 1 } : {}) };
}

function container(id: string, members: string[], parent: string | null = null): ProcessContainer {
  return { id, title: id, parentContainerId: parent, memberEntityIds: members };
}

function input(hierarchy?: unknown): HierarchySheetInput {
  return { groups: [group('rm1'), group('rm2')],
    nodes: [node('op'), node('wh', 'warehouse'), node('out', 'output'), node('step', 'step'), node('ref', 'ref')],
    edges: [{ id: 'edge', from: 'wh', to: 'rm1', method: 'Вручную', timeValue: 1, timeUnit: 'сек', batchSize: 1, costRub: 0 }],
    stickies: [{ id: 'note', x: 0, y: 0, text: 'Заметка' }], hierarchy: hierarchy as ProcessHierarchy };
}

function invalidContainer(change: Record<string, unknown>): HierarchySheetInput {
  return input({ containers: [{ ...container('process', ['rm1']), ...change }] });
}

function expectIssue(sheet: HierarchySheetInput, code: string, path: string): void {
  const result = validateHierarchy(sheet);
  expect(result.isValid).toBe(false);
  expect(result.diagnostics).toContainEqual(expect.objectContaining({ code, fieldPath: path }));
  for (const diagnostic of result.diagnostics) {
    expect(diagnostic.messageRu).toMatch(/[А-Яа-яЁё]/);
  }
}

function freezeDeep<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    Object.values(value).forEach(freezeDeep);
    Object.freeze(value);
  }
  return value;
}

function chain(length: number): ProcessContainer[] {
  return Array.from({ length }, (_, index) => container(`c${index}`,
    index === length - 1 ? ['rm1'] : [], index === 0 ? null : `c${index - 1}`));
}

describe('hierarchy structure and membership validation', () => {
  it('accepts missing and explicit undefined hierarchy without inventing a wrapper', () => {
    const { hierarchy: _hierarchy, ...flat } = input();
    expect(validateHierarchy(flat)).toEqual({ isValid: true, diagnostics: [] });
    expect(validateHierarchy(input())).toEqual({ isValid: true, diagnostics: [] });
    expect(flat).not.toHaveProperty('hierarchy');
  });

  it('accepts multiple roots, unassigned entities and nonempty transitive descendants', () => {
    const sheet = input({ containers: [container('parent', []),
      container('child', ['rm1'], 'parent'), container('other', ['op'])] });
    expect(validateHierarchy(sheet)).toEqual({ isValid: true, diagnostics: [] });
  });

  it('does not validate or rewrite the production DAG, quantities, times or step assignments', () => {
    const sheet = input({ containers: [container('process', ['rm1'])] });
    const cyclic = { ...sheet, edges: [
      { ...sheet.edges[0]!, from: 'rm1', to: 'op', timeValue: -1 },
      { ...sheet.edges[0]!, id: 'back', from: 'op', to: 'rm1' },
    ] };
    const before = structuredClone(cyclic);
    expect(validateHierarchy(freezeDeep(cyclic))).toEqual({ isValid: true, diagnostics: [] });
    expect(cyclic).toEqual(before);
  });

  it('never reads unrelated production fields', () => {
    const sheet = input({ containers: [container('process', ['rm1', 'op'])] });
    Object.defineProperty(sheet.nodes[0]!, 'timeValue', { get() { throw new Error('Do not calculate.'); } });
    expect(validateHierarchy(sheet)).toEqual({ isValid: true, diagnostics: [] });
  });

  it('accepts groups and every supported standalone production node kind', () => {
    const kinds: ProcessNode['kind'][] = ['workstation', 'machine', 'assembly', 'otk', 'operation'];
    const sheet = { ...input(), nodes: kinds.map(kind => node(kind, kind)),
      hierarchy: { containers: [container('process', ['rm1', ...kinds])] } };
    expect(validateHierarchy(sheet)).toEqual({ isValid: true, diagnostics: [] });
  });

  it('preserves deep-frozen input and gives deterministic fresh diagnostics', () => {
    const sheet = freezeDeep(input({ containers: [container('process', ['missing'])] }));
    const before = structuredClone(sheet);
    const first = validateHierarchy(sheet), second = validateHierarchy(sheet);
    expect(first).toEqual(second);
    expect(first.diagnostics).not.toBe(second.diagnostics);
    expect(sheet).toEqual(before);
    expectIssue(sheet, 'HIERARCHY_DANGLING_REFERENCE', 'hierarchy.containers[0].memberEntityIds[0]');
  });

  it.each([null, [], 'tree', 3, new Date(0)].map(raw => ({ raw })))('rejects a non-object hierarchy $raw', ({ raw }) => {
    expectIssue(input(raw), 'HIERARCHY_INVALID_STRUCTURE', 'hierarchy');
  });

  it.each([{}, { containers: null }, { containers: 'tree' }])('requires a containers array %s', raw => {
    expectIssue(input(raw), 'HIERARCHY_INVALID_STRUCTURE', 'hierarchy.containers');
  });

  it('rejects an explicitly empty hierarchy without deleting it', () => {
    const sheet = freezeDeep(input({ containers: [] }));
    expectIssue(sheet, 'HIERARCHY_EMPTY_CONTAINER', 'hierarchy.containers');
    expect(sheet.hierarchy).toEqual({ containers: [] });
  });

  it('forbids additional hierarchy-level properties', () => {
    expectIssue(input({ containers: [container('process', ['rm1'])], version: 1 }),
      'HIERARCHY_INVALID_STRUCTURE', 'hierarchy.version');
  });

  it.each(['staff', 'durationSec', 'ports', 'x'])('forbids container extra field %s', key => {
    expectIssue(invalidContainer({ [key]: 1 }), 'HIERARCHY_INVALID_STRUCTURE', `hierarchy.containers[0].${key}`);
  });

  it.each([null, [], 'process', 1].map(entry => ({ entry })))('rejects malformed container entries $entry', ({ entry }) => {
    expectIssue(input({ containers: [entry] }), 'HIERARCHY_INVALID_STRUCTURE', 'hierarchy.containers[0]');
  });

  it.each([undefined, null, 7, '', 'a'.repeat(65)])('rejects invalid container ID %s', id => {
    expectIssue(invalidContainer({ id }), 'HIERARCHY_INVALID_STRUCTURE', 'hierarchy.containers[0].id');
  });

  it.each([undefined, null, '', 'a'.repeat(201)])('rejects invalid title %s', title => {
    expectIssue(invalidContainer({ title }), 'HIERARCHY_INVALID_STRUCTURE', 'hierarchy.containers[0].title');
  });

  it.each([undefined, 7, '', 'a'.repeat(65)])('rejects invalid parent ID %s', parentContainerId => {
    expectIssue(invalidContainer({ parentContainerId }), 'HIERARCHY_INVALID_STRUCTURE', 'hierarchy.containers[0].parentContainerId');
  });

  it.each([undefined, null, 'rm1'])('requires a member array %s', memberEntityIds => {
    expectIssue(invalidContainer({ memberEntityIds }), 'HIERARCHY_INVALID_STRUCTURE', 'hierarchy.containers[0].memberEntityIds');
  });

  it.each([null, 7, '', 'a'.repeat(65)])('rejects invalid member ID %s', member => {
    expectIssue(invalidContainer({ memberEntityIds: [member] }), 'HIERARCHY_INVALID_STRUCTURE', 'hierarchy.containers[0].memberEntityIds[0]');
  });

  it('accepts boundary-length Unicode IDs and titles without changing source text', () => {
    const id = '🔧'.repeat(64), title = 'Я'.repeat(200);
    const sheet = input({ containers: [{ ...container(id, ['rm1']), title }] });
    expect(validateHierarchy(sheet)).toEqual({ isValid: true, diagnostics: [] });
    expect(sheet.hierarchy!.containers[0]).toMatchObject({ id, title });
  });

  it.each([' ', '\t\n', '\u00a0\u2003'])('rejects a whitespace-only title %j', title => {
    expectIssue(invalidContainer({ title }), 'HIERARCHY_INVALID_STRUCTURE', 'hierarchy.containers[0].title');
  });

  it.each(['id', 'parentContainerId', 'memberEntityIds'] as const)('rejects whitespace-only %s', field => {
    const value = ' \t\u00a0';
    const change = { [field]: field === 'memberEntityIds' ? [value] : value };
    const path = `hierarchy.containers[0].${field}${field === 'memberEntityIds' ? '[0]' : ''}`;
    expectIssue(invalidContainer(change), 'HIERARCHY_INVALID_STRUCTURE', path);
  });

  it('preserves significant Unicode text and surrounding whitespace without normalization', () => {
    const memberId = '  🔧 участок  ', parentId = '\tРодитель\u00a0', childId = ' Дочерний ', title = '  Сборка 🔧  ';
    const sheet = freezeDeep({ ...input(), groups: [group(memberId)],
      hierarchy: { containers: [container(parentId, []),
        { ...container(childId, [memberId], parentId), title }] } });
    const before = structuredClone(sheet);
    expect(validateHierarchy(sheet)).toEqual({ isValid: true, diagnostics: [] });
    expect(sheet).toEqual(before);
  });

  it.each(['rm1', 'op', 'edge', 'note'])('rejects a container ID colliding with source entity %s', id => {
    expectIssue(input({ containers: [container(id, ['rm2'])] }),
      'HIERARCHY_DUPLICATE_ID', 'hierarchy.containers[0].id');
  });

  it('rejects duplicate container IDs instead of overwriting one', () => {
    expectIssue(input({ containers: [container('same', ['rm1']), container('same', ['rm2'])] }),
      'HIERARCHY_DUPLICATE_ID', 'hierarchy.containers[1].id');
  });

  it.each(['step', 'ref', 'wh', 'out'])('forbids membership of source kind %s', member => {
    expectIssue(input({ containers: [container('process', [member])] }),
      'HIERARCHY_INVALID_STRUCTURE', 'hierarchy.containers[0].memberEntityIds[0]');
  });

  it('requires parent references to name containers rather than physical entities', () => {
    expectIssue(input({ containers: [container('process', ['rm1'], 'rm2')] }),
      'HIERARCHY_DANGLING_REFERENCE', 'hierarchy.containers[0].parentContainerId');
  });

  it('rejects an unknown parent', () => {
    expectIssue(input({ containers: [container('process', ['rm1'], 'missing')] }),
      'HIERARCHY_DANGLING_REFERENCE', 'hierarchy.containers[0].parentContainerId');
  });

  it('rejects an unknown member', () => {
    expectIssue(input({ containers: [container('process', ['missing'])] }),
      'HIERARCHY_DANGLING_REFERENCE', 'hierarchy.containers[0].memberEntityIds[0]');
  });

  it('does not accept a nested container in memberEntityIds', () => {
    expectIssue(input({ containers: [container('parent', ['child']), container('child', ['rm1'], 'parent')] }),
      'HIERARCHY_INVALID_STRUCTURE', 'hierarchy.containers[0].memberEntityIds[0]');
  });

  it('rejects duplicate membership inside one container', () => {
    expectIssue(input({ containers: [container('process', ['rm1', 'rm1'])] }),
      'HIERARCHY_DUPLICATE_MEMBERSHIP', 'hierarchy.containers[0].memberEntityIds[1]');
  });

  it('rejects membership in both an ancestor and descendant', () => {
    expectIssue(input({ containers: [container('parent', ['rm1']), container('child', ['rm1'], 'parent')] }),
      'HIERARCHY_DUPLICATE_MEMBERSHIP', 'hierarchy.containers[1].memberEntityIds[0]');
  });

  it('rejects a self parent', () => {
    expectIssue(input({ containers: [container('self', ['rm1'], 'self')] }),
      'HIERARCHY_PARENT_CYCLE', 'hierarchy.containers[0].parentContainerId');
  });

  it('rejects a multi-container cycle without calling it empty', () => {
    const sheet = input({ containers: [container('first', [], 'second'), container('second', ['rm1'], 'first')] });
    expectIssue(sheet, 'HIERARCHY_PARENT_CYCLE', 'hierarchy.containers[0].parentContainerId');
    expect(validateHierarchy(sheet).diagnostics.some(issue => issue.code === 'HIERARCHY_EMPTY_CONTAINER')).toBe(false);
  });

  it('detects a cycle when a descendant appears before the cycle participants', () => {
    const sheet = input({ containers: [container('leaf', ['rm1'], 'first'),
      container('first', [], 'second'), container('second', [], 'first')] });
    expectIssue(sheet, 'HIERARCHY_PARENT_CYCLE', 'hierarchy.containers[1].parentContainerId');
  });

  it('rejects direct and transitive empty wrappers', () => {
    const sheet = input({ containers: [container('parent', []), container('child', [], 'parent')] });
    expectIssue(sheet, 'HIERARCHY_EMPTY_CONTAINER', 'hierarchy.containers[0]');
    expectIssue(sheet, 'HIERARCHY_EMPTY_CONTAINER', 'hierarchy.containers[1]');
  });

  it.each([1000, 1001])('enforces the container-count boundary at %s', count => {
    const sheet = { ...input(), groups: [], nodes: Array.from({ length: count }, (_, i) => node(`n${i}`)),
      hierarchy: { containers: Array.from({ length: count }, (_, i) => container(`c${i}`, [`n${i}`])) } };
    if (count === 1000) expect(validateHierarchy(sheet)).toEqual({ isValid: true, diagnostics: [] });
    else expectIssue(sheet, 'HIERARCHY_LIMIT_EXCEEDED', 'hierarchy.containers');
  });

  it.each([32, 33])('enforces root-inclusive depth boundary at %s', depth => {
    const sheet = input({ containers: chain(depth) });
    if (depth === 32) expect(validateHierarchy(sheet)).toEqual({ isValid: true, diagnostics: [] });
    else expectIssue(sheet, 'HIERARCHY_LIMIT_EXCEEDED', 'hierarchy.containers[32].parentContainerId');
  });

  it.each([6000, 6001])('enforces total direct-membership boundary at %s', count => {
    const members = Array.from({ length: count }, (_, i) => `n${i}`);
    const sheet = { ...input(), groups: [], nodes: members.map(id => node(id)),
      hierarchy: { containers: [container('process', members)] } };
    if (count === 6000) expect(validateHierarchy(sheet)).toEqual({ isValid: true, diagnostics: [] });
    else expectIssue(sheet, 'HIERARCHY_LIMIT_EXCEEDED', 'hierarchy.containers');
  });

  it('supports prototype-like IDs safely using actual membership', () => {
    const sheet = { ...input(), nodes: [node('__proto__')],
      hierarchy: { containers: [container('constructor', ['__proto__'])] } };
    expect(validateHierarchy(sheet)).toEqual({ isValid: true, diagnostics: [] });
  });

  it('rejects a hierarchy section that alone exceeds the existing two-megabyte payload budget', () => {
    const id = (prefix: string, index: number) => {
      const head = `${prefix}${index}_`;
      return head + '🔧'.repeat(64 - head.length);
    };
    const members = Array.from({ length: 6000 }, (_, i) => id('n', i));
    const sheet = { ...input(), groups: [], nodes: members.map(member => node(member)),
      hierarchy: { containers: Array.from({ length: 1000 }, (_, i) => ({
        ...container(id('c', i), members.slice(i * 6, i * 6 + 6)), title: '🔧'.repeat(200),
      })) } };
    expectIssue(sheet, 'HIERARCHY_LIMIT_EXCEEDED', 'hierarchy');
  });
});
