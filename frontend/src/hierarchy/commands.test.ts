import { describe, expect, it } from 'vitest';
import type { ProcessNode, WorkstationGroup } from '../types/domain';
import type { HierarchyCommandResult, HierarchyIntent, HierarchyPlan, HierarchySheetInput, ProcessContainer } from './types';
import { prepareHierarchyCommand } from './commands';
import { validateHierarchy } from './validation';

function group(id: string): WorkstationGroup {
  return { id, code: id, title: id, kind: 'workstation', x: 0, y: 0, w: 200, h: 100,
    staff: 1, tableCostRub: 0, equipmentCostRub: 0, areaSqm: 0, locked: false };
}

function node(id: string, kind: ProcessNode['kind'] = 'operation'): ProcessNode {
  return { id, kind, title: id, x: 0, y: 0, timeValue: 1, timeUnit: 'сек', staff: 1, overheadRub: 0, locked: false,
    ...(kind === 'step' ? { stationGroupId: 'a', stepNo: 1, dependsOnStepIds: [] } : {}) };
}

function container(id: string, members: string[], parent: string | null = null): ProcessContainer {
  return { id, title: id, parentContainerId: parent, memberEntityIds: members };
}

function input(containers?: ProcessContainer[]): HierarchySheetInput {
  return { groups: ['a', 'b', 'c', 'd', 'keep'].map(group),
    nodes: [node('op'), node('wh', 'warehouse'), node('out', 'output'), node('step', 'step'), node('ref', 'ref')],
    edges: [{ id: 'edge', from: 'wh', to: 'a', method: 'Вручную', timeValue: 1, timeUnit: 'сек', batchSize: 1, costRub: 0 }],
    stickies: [{ id: 'note', x: 0, y: 0, text: 'Исходная заметка' }],
    ...(containers === undefined ? {} : { hierarchy: { containers } }) };
}

function chain(): HierarchySheetInput {
  return input([container('P', []), container('C', [], 'P'), container('D', ['a'], 'C'), container('R', ['c'])]);
}

function freezeDeep<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    Object.values(value).forEach(freezeDeep);
    Object.freeze(value);
  }
  return value;
}

function planOf(result: HierarchyCommandResult, status: 'ready' | 'confirmation_required' = 'ready'): HierarchyPlan {
  expect(result.status).toBe(status);
  if (result.status !== 'ready' && result.status !== 'confirmation_required') throw new Error('Expected a pure plan.');
  return result.plan;
}

function containersOf(plan: HierarchyPlan): ProcessContainer[] {
  expect(plan.patch.kind).toBe('set');
  if (plan.patch.kind !== 'set') throw new Error('Expected hierarchy to remain present.');
  return plan.patch.hierarchy.containers;
}

function expectRejected(result: HierarchyCommandResult, reason: 'input' | 'intent' | 'confirmation', path?: string): void {
  expect(result.status).toBe('rejected');
  if (result.status !== 'rejected') throw new Error('Expected rejection.');
  expect(result.reason).toBe(reason);
  expect(result.diagnostics.length).toBeGreaterThan(0);
  if (path !== undefined) expect(result.diagnostics).toContainEqual(expect.objectContaining({ fieldPath: path }));
  result.diagnostics.forEach(issue => {
    expect(issue.messageRu).toMatch(/[А-Яа-яЁё]/);
    expect(issue.entityIds.every(id => typeof id === 'string')).toBe(true);
  });
}

function assertValidPatch(sheet: HierarchySheetInput, plan: HierarchyPlan): void {
  const hierarchy = plan.patch.kind === 'set' ? plan.patch.hierarchy : undefined;
  expect(validateHierarchy({ ...sheet, hierarchy })).toEqual({ isValid: true, diagnostics: [] });
}

describe('pure hierarchy command plans', () => {
  it('creates a caller-named container on a flat sheet with deterministic new membership order', () => {
    const sheet = freezeDeep(input());
    const plan = planOf(prepareHierarchyCommand(sheet,
      { kind: 'create', id: 'New', title: '  Сборка 🔧  ', parentContainerId: null, memberEntityIds: ['op', 'b', 'a'] }));
    expect(plan).toEqual({ patch: { kind: 'set', hierarchy: { containers: [
      { ...container('New', ['a', 'b', 'op']), title: '  Сборка 🔧  ' },
    ] } }, dissolveIds: [], membershipDelta: ['a', 'b', 'op'].map(entityId => ({ entityId, fromContainerId: null, toContainerId: 'New' })) });
    expect(sheet).not.toHaveProperty('hierarchy');
    assertValidPatch(sheet, plan);
  });

  it('creates a nested child and transfers parent direct members without emptying that parent transitively', () => {
    const sheet = freezeDeep(chain());
    const plan = planOf(prepareHierarchyCommand(sheet,
      { kind: 'create', id: 'N', title: 'Новый', parentContainerId: 'D', memberEntityIds: ['a'] }));
    expect(plan.dissolveIds).toEqual([]);
    expect(containersOf(plan)).toEqual([container('P', []), container('C', [], 'P'), container('D', [], 'C'),
      container('R', ['c']), { ...container('N', ['a'], 'D'), title: 'Новый' }]);
    expect(plan.membershipDelta).toEqual([{ entityId: 'a', fromContainerId: 'D', toContainerId: 'N' }]);
    assertValidPatch(sheet, plan);
  });

  it('previews the entire deepest-first P→C→D cascade before moving the last leaf into a new root', () => {
    const sheet = freezeDeep(chain());
    const before = structuredClone(sheet);
    const intent: HierarchyIntent = { kind: 'create', id: 'N', title: 'N', parentContainerId: null, memberEntityIds: ['a'] };
    const plan = planOf(prepareHierarchyCommand(sheet, intent), 'confirmation_required');
    expect(plan).toEqual({ patch: { kind: 'set', hierarchy: { containers: [container('R', ['c']), container('N', ['a'])] } },
      dissolveIds: ['D', 'C', 'P'], membershipDelta: [{ entityId: 'a', fromContainerId: 'D', toContainerId: 'N' }] });
    expect(planOf(prepareHierarchyCommand(sheet, intent, ['P', 'D', 'C']))).toEqual(plan);
    expect(sheet).toEqual(before);
    assertValidPatch(sheet, plan);
  });

  it('keeps a still-nonempty ancestor while requiring all empty descendants', () => {
    const sheet = input([container('P', ['keep']), container('C', [], 'P'), container('D', ['a'], 'C')]);
    const plan = planOf(prepareHierarchyCommand(sheet,
      { kind: 'create', id: 'N', title: 'N', parentContainerId: null, memberEntityIds: ['a'] }), 'confirmation_required');
    expect(plan.dissolveIds).toEqual(['D', 'C']);
    expect(containersOf(plan)).toEqual([container('P', ['keep']), container('N', ['a'])]);
    assertValidPatch(sheet, plan);
  });

  it('renames exactly one container while preserving untouched array order and text', () => {
    const sheet = chain();
    const plan = planOf(prepareHierarchyCommand(sheet, { kind: 'rename', containerId: 'C', title: '  Новый 🔧  ' }));
    expect(containersOf(plan)).toEqual(sheet.hierarchy!.containers.map(entry => entry.id === 'C' ? { ...entry, title: '  Новый 🔧  ' } : entry));
    expect(plan.membershipDelta).toEqual([]);
    expect(plan.dissolveIds).toEqual([]);
  });

  it('transfers selected members and preserves retained target order with sorted new additions', () => {
    const sheet = input([container('P', ['d', 'b']), container('R', ['a', 'c', 'keep'])]);
    const plan = planOf(prepareHierarchyCommand(sheet,
      { kind: 'replace_membership', containerId: 'P', memberEntityIds: ['c', 'b', 'a', 'd'] }));
    expect(containersOf(plan)).toEqual([container('P', ['d', 'b', 'a', 'c']), container('R', ['keep'])]);
    expect(plan.membershipDelta).toEqual(['a', 'c'].map(entityId => ({ entityId, fromContainerId: 'R', toContainerId: 'P' })));
    assertValidPatch(sheet, plan);
  });

  it('excludes members to unassigned root rather than assigning them to the container parent', () => {
    const sheet = input([container('P', ['a']), container('C', ['b'], 'P'), container('D', ['c'], 'C')]);
    const plan = planOf(prepareHierarchyCommand(sheet, { kind: 'replace_membership', containerId: 'C', memberEntityIds: [] }));
    expect(containersOf(plan)).toEqual([container('P', ['a']), container('C', [], 'P'), container('D', ['c'], 'C')]);
    expect(plan.membershipDelta).toEqual([{ entityId: 'b', fromContainerId: 'C', toContainerId: null }]);
    expect(plan.dissolveIds).toEqual([]);
    assertValidPatch(sheet, plan);
  });

  it('requires the target and all transitively empty ancestors after excluding the final member', () => {
    const sheet = chain();
    const plan = planOf(prepareHierarchyCommand(sheet,
      { kind: 'replace_membership', containerId: 'D', memberEntityIds: [] }), 'confirmation_required');
    expect(plan.dissolveIds).toEqual(['D', 'C', 'P']);
    expect(containersOf(plan)).toEqual([container('R', ['c'])]);
    expect(plan.membershipDelta).toEqual([{ entityId: 'a', fromContainerId: 'D', toContainerId: null }]);
  });

  it('reparents the whole subtree while retaining its member owners and descendant parent links', () => {
    const sheet = input([container('P', ['keep']), container('C', [], 'P'), container('D', ['a'], 'C'), container('R', ['b'])]);
    const plan = planOf(prepareHierarchyCommand(sheet, { kind: 'reparent', containerId: 'C', parentContainerId: 'R' }));
    expect(containersOf(plan)).toEqual([container('P', ['keep']), container('C', [], 'R'), container('D', ['a'], 'C'), container('R', ['b'])]);
    expect(plan.membershipDelta).toEqual([]);
    assertValidPatch(sheet, plan);
  });

  it('previews old ancestor collapse after reparent and keeps the moved subtree nonempty', () => {
    const sheet = chain();
    const intent: HierarchyIntent = { kind: 'reparent', containerId: 'D', parentContainerId: 'R' };
    const plan = planOf(prepareHierarchyCommand(sheet, intent), 'confirmation_required');
    expect(plan.dissolveIds).toEqual(['C', 'P']);
    expect(containersOf(plan)).toEqual([container('D', ['a'], 'R'), container('R', ['c'])]);
    expect(plan.membershipDelta).toEqual([]);
    expect(planOf(prepareHierarchyCommand(sheet, intent, ['P', 'C']))).toEqual(plan);
    assertValidPatch(sheet, plan);
  });

  it('explicit dissolve requires the nonempty target and lifts members and children to its parent', () => {
    const sheet = input([container('P', ['d', 'keep']), container('C', ['b', 'a'], 'P'), container('D', ['c'], 'C')]);
    const intent: HierarchyIntent = { kind: 'dissolve', containerId: 'C' };
    const plan = planOf(prepareHierarchyCommand(sheet, intent), 'confirmation_required');
    expect(plan.dissolveIds).toEqual(['C']);
    expect(containersOf(plan)).toEqual([container('P', ['d', 'keep', 'a', 'b']), container('D', ['c'], 'P')]);
    expect(plan.membershipDelta).toEqual(['a', 'b'].map(entityId => ({ entityId, fromContainerId: 'C', toContainerId: 'P' })));
    expect(planOf(prepareHierarchyCommand(sheet, intent, ['C']))).toEqual(plan);
    assertValidPatch(sheet, plan);
  });

  it('dissolves a root wrapper to unassigned members and root children', () => {
    const sheet = input([container('P', ['a']), container('C', ['b'], 'P')]);
    const plan = planOf(prepareHierarchyCommand(sheet, { kind: 'dissolve', containerId: 'P' }, ['P']));
    expect(containersOf(plan)).toEqual([container('C', ['b'])]);
    expect(plan.membershipDelta).toEqual([{ entityId: 'a', fromContainerId: 'P', toContainerId: null }]);
    assertValidPatch(sheet, plan);
  });

  it.each(['explicit', 'excluded'] as const)('removes the optional hierarchy after its last wrapper is confirmed: %s', mode => {
    const sheet = input([container('P', ['a'])]);
    const intent: HierarchyIntent = mode === 'explicit' ? { kind: 'dissolve', containerId: 'P' }
      : { kind: 'replace_membership', containerId: 'P', memberEntityIds: [] };
    const plan = planOf(prepareHierarchyCommand(sheet, intent, ['P']));
    expect(plan).toEqual({ patch: { kind: 'remove' }, dissolveIds: ['P'],
      membershipDelta: [{ entityId: 'a', fromContainerId: 'P', toContainerId: null }] });
    assertValidPatch(sheet, plan);
    expect(sheet.hierarchy!.containers).toEqual([container('P', ['a'])]);
  });

  it('sorts equal-depth dissolve IDs by code units, independent of container array order', () => {
    const sheet = input([container('ä-box', ['a']), container('a-box', ['b']), container('Z-box', ['c']), container('Target', ['d'])]);
    const plan = planOf(prepareHierarchyCommand(sheet,
      { kind: 'replace_membership', containerId: 'Target', memberEntityIds: ['d', 'a', 'c', 'b'] }), 'confirmation_required');
    expect(plan.dissolveIds).toEqual(['Z-box', 'a-box', 'ä-box']);
    expect(plan.membershipDelta.map(entry => entry.entityId)).toEqual(['a', 'b', 'c']);
    expect(containersOf(plan)).toEqual([container('Target', ['d', 'a', 'b', 'c'])]);
  });

  it.each([
    { kind: 'rename', containerId: 'P', title: 'P' },
    { kind: 'reparent', containerId: 'P', parentContainerId: null },
    { kind: 'replace_membership', containerId: 'P', memberEntityIds: ['b', 'a'] },
  ] satisfies HierarchyIntent[])('returns noop for actual nochange $kind', intent => {
    const sheet = freezeDeep(input([container('P', ['a', 'b'])]));
    expect(prepareHierarchyCommand(sheet, intent)).toEqual({ status: 'noop' });
    expect(prepareHierarchyCommand(sheet, intent, [])).toEqual({ status: 'noop' });
  });

  it.each([[], ['D'], ['C', 'D'], ['P', 'C', 'D', 'R'], ['P', 'C', 'D', 'D'], [null], 'D', null, 7]
    .map(raw => ({ raw })))('rejects an incomplete/extra/duplicate/malformed cascade confirmation $raw atomically', ({ raw }) => {
      const sheet = freezeDeep(chain());
      const before = structuredClone(sheet);
      const result = prepareHierarchyCommand(sheet,
        { kind: 'create', id: 'N', title: 'N', parentContainerId: null, memberEntityIds: ['a'] }, raw as readonly string[]);
      expectRejected(result, 'confirmation');
      expect(sheet).toEqual(before);
      expect(result).not.toHaveProperty('plan');
    });

  it.each([
    { kind: 'rename', containerId: 'P', title: 'P' },
    { kind: 'rename', containerId: 'P', title: 'New' },
  ] satisfies HierarchyIntent[])('rejects surplus confirmation even without any required dissolve: $title', intent => {
    expectRejected(prepareHierarchyCommand(input([container('P', ['a'])]), intent, ['P']), 'confirmation');
  });

  it('rejects an empty new container instead of offering to create and dissolve it', () => {
    const result = prepareHierarchyCommand(input(), { kind: 'create', id: 'N', title: 'N', parentContainerId: null, memberEntityIds: [] }, ['N']);
    expectRejected(result, 'intent');
    if (result.status === 'rejected') expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: 'HIERARCHY_EMPTY_CONTAINER' }));
  });

  it.each([
    { kind: 'create', id: 'N', title: 'N', parentContainerId: 'N', memberEntityIds: ['a'] },
    { kind: 'reparent', containerId: 'P', parentContainerId: 'P' },
    { kind: 'reparent', containerId: 'P', parentContainerId: 'D' },
  ] satisfies HierarchyIntent[])('rejects parent cycles before a confirmation plan: $kind $parentContainerId', intent => {
    const result = prepareHierarchyCommand(chain(), intent);
    expectRejected(result, 'intent');
    if (result.status === 'rejected') expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: 'HIERARCHY_PARENT_CYCLE' }));
  });

  it.each(['a', 'op', 'edge', 'note', 'P'])('rejects create ID collision with existing source/container %s', id => {
    const result = prepareHierarchyCommand(chain(), { kind: 'create', id, title: id, parentContainerId: null, memberEntityIds: ['d'] });
    expectRejected(result, 'intent');
    if (result.status === 'rejected') expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: 'HIERARCHY_DUPLICATE_ID' }));
  });

  it.each(['missing', 'step', 'ref', 'wh', 'out', 'P', 'edge', 'note'])('rejects unknown or forbidden member %s', member => {
    expectRejected(prepareHierarchyCommand(chain(), { kind: 'replace_membership', containerId: 'R', memberEntityIds: [member] }), 'intent');
  });

  it.each([
    { kind: 'rename', containerId: 'missing', title: 'New' },
    { kind: 'dissolve', containerId: 'a' },
    { kind: 'replace_membership', containerId: 'missing', memberEntityIds: ['a'] },
    { kind: 'reparent', containerId: 'P', parentContainerId: 'missing' },
    { kind: 'create', id: 'N', title: 'N', parentContainerId: 'a', memberEntityIds: ['d'] },
  ] satisfies HierarchyIntent[])('rejects unknown container references for $kind', intent => {
    expectRejected(prepareHierarchyCommand(chain(), intent), 'intent');
  });

  it.each([null, [], 'rename', 7, { kind: 'unknown' }, { kind: 'rename' },
    { kind: 'rename', containerId: 'P', title: '   ' },
    { kind: 'rename', containerId: 'P', title: 'a'.repeat(201) },
    { kind: 'rename', containerId: 'P', title: 'New', x: 1 },
    { kind: 'reparent', containerId: 'P' },
    { kind: 'reparent', containerId: 'P', parentContainerId: 7 },
    { kind: 'replace_membership', containerId: 'P', memberEntityIds: null },
    { kind: 'replace_membership', containerId: 'P', memberEntityIds: ['a', 7] },
    { kind: 'replace_membership', containerId: 'P', memberEntityIds: ['a', 'a'] },
    { kind: 'replace_membership', containerId: 'P', memberEntityIds: ['\t '] },
    { kind: 'dissolve', containerId: '' },
    { kind: 'create', id: ' ', title: 'N', parentContainerId: null, memberEntityIds: ['a'] },
    { kind: 'create', id: 'a'.repeat(65), title: 'N', parentContainerId: null, memberEntityIds: ['a'] },
  ].map(raw => ({ raw })))('rejects malformed intent without hidden coercion $raw', ({ raw }) => {
    const sheet = freezeDeep(chain());
    const before = structuredClone(sheet);
    expectRejected(prepareHierarchyCommand(sheet, raw as HierarchyIntent), 'intent');
    expect(sheet).toEqual(before);
  });

  it('reports stable paths for strict shape, membership and confirmation diagnostics', () => {
    expectRejected(prepareHierarchyCommand(chain(), { kind: 'rename', containerId: 'P', title: 'N', staff: 1 } as HierarchyIntent),
      'intent', 'intent.staff');
    expectRejected(prepareHierarchyCommand(chain(), { kind: 'replace_membership', containerId: 'P', memberEntityIds: ['a', null] } as unknown as HierarchyIntent),
      'intent', 'intent.memberEntityIds[1]');
    expectRejected(prepareHierarchyCommand(chain(), { kind: 'dissolve', containerId: 'P' }, [null] as unknown as string[]),
      'confirmation', 'confirmedDissolveIds[0]');
  });

  it('rejects sparse member arrays rather than creating and immediately dissolving an empty target', () => {
    const members = freezeDeep(new Array<string>(1));
    expectRejected(prepareHierarchyCommand(input(),
      { kind: 'create', id: 'N', title: 'N', parentContainerId: null, memberEntityIds: members }),
    'intent', 'intent.memberEntityIds[0]');
    expect(members).toHaveLength(1);
    expect(0 in members).toBe(false);
  });

  it('rejects sparse confirmation arrays even for an otherwise valid noop', () => {
    const confirmed = freezeDeep(new Array<string>(1));
    const sheet = freezeDeep(input([container('P', ['a'])]));
    expectRejected(prepareHierarchyCommand(sheet, { kind: 'rename', containerId: 'P', title: 'P' }, confirmed),
      'confirmation', 'confirmedDissolveIds[0]');
    expect(confirmed).toHaveLength(1);
    expect(0 in confirmed).toBe(false);
  });

  it.each([
    { label: 'sparse', confirmed: new Array<string>(1001) },
    { label: 'dense', confirmed: Array<string>(1001).fill('P') },
  ])('bounds an oversized $label confirmation to one limit diagnostic', ({ confirmed }) => {
    const sheet = freezeDeep(input([container('P', ['a'])]));
    const result = prepareHierarchyCommand(sheet, { kind: 'rename', containerId: 'P', title: 'P' }, Object.freeze(confirmed));
    expect(result.status).toBe('rejected');
    if (result.status !== 'rejected') throw new Error('Expected bounded confirmation rejection.');
    expect(result.reason).toBe('confirmation');
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]).toMatchObject({ code: 'HIERARCHY_LIMIT_EXCEEDED', fieldPath: 'confirmedDissolveIds', entityIds: [] });
    expect(result.diagnostics[0]!.messageRu).toMatch(/[А-Яа-яЁё]/);
  });

  it('rejects oversized confirmation before reading any element', () => {
    const confirmed = new Array<string>(1001);
    Object.defineProperty(confirmed, 0, { get() { throw new Error('Do not read oversized confirmation elements.'); } });
    const result = prepareHierarchyCommand(input([container('P', ['a'])]),
      { kind: 'rename', containerId: 'P', title: 'New' }, Object.freeze(confirmed));
    expectRejected(result, 'confirmation', 'confirmedDissolveIds');
    if (result.status === 'rejected') expect(result.diagnostics).toHaveLength(1);
  });

  it('validates the original hierarchy before inspecting oversized confirmation', () => {
    const confirmed = new Array<string>(1001);
    Object.defineProperty(confirmed, 0, { get() { throw new Error('Do not read confirmation for invalid input.'); } });
    const sheet = freezeDeep(input([]));
    expectRejected(prepareHierarchyCommand(sheet, { kind: 'rename', containerId: 'P', title: 'P' }, Object.freeze(confirmed)), 'input');
  });

  it('accepts an exact consent set at the 1000-container boundary in arbitrary order', () => {
    const groups = Array.from({ length: 1000 }, (_, i) => group(`g${i}`));
    const containers = groups.map((entry, i) => container(`box${i}`, [entry.id]));
    const sheet = freezeDeep({ ...input(containers), groups, nodes: [], edges: [], stickies: [] });
    const confirmed = Object.freeze(containers.map(entry => entry.id).reverse());
    const plan = planOf(prepareHierarchyCommand(sheet,
      { kind: 'create', id: 'New', title: 'New', parentContainerId: null, memberEntityIds: groups.map(entry => entry.id) }, confirmed));
    expect(plan.dissolveIds).toEqual(containers.map(entry => entry.id).sort());
    expect(containersOf(plan)).toHaveLength(1);
    expect(containersOf(plan)[0]!.id).toBe('New');
    assertValidPatch(sheet, plan);
  });

  it('recomputes the whole plan and exact confirmation set from the supplied current input', () => {
    const intent: HierarchyIntent = { kind: 'create', id: 'N', title: 'N', parentContainerId: null, memberEntityIds: ['a'] };
    expect(planOf(prepareHierarchyCommand(chain(), intent), 'confirmation_required').dissolveIds).toEqual(['D', 'C', 'P']);
    const current = freezeDeep(input([container('P', ['keep']), container('C', [], 'P'), container('D', ['a'], 'C')]));
    expectRejected(prepareHierarchyCommand(current, intent, ['D', 'C', 'P']), 'confirmation');
    const plan = planOf(prepareHierarchyCommand(current, intent, ['D', 'C']));
    expect(containersOf(plan)).toEqual([container('P', ['keep']), container('N', ['a'])]);
  });

  it.each([[], [container('P', [])], [container('P', ['absent'])],
    [container('P', ['a'], 'C'), container('C', ['b'], 'P')]].map(containers => ({ containers })))
    ('rejects original invalid hierarchy before parsing or repairing the intent', ({ containers }) => {
      const sheet = freezeDeep(input(containers));
      const before = structuredClone(sheet);
      expectRejected(prepareHierarchyCommand(sheet, null as unknown as HierarchyIntent), 'input');
      expectRejected(prepareHierarchyCommand(sheet, { kind: 'dissolve', containerId: 'P' }, ['P']), 'input');
      expect(sheet).toEqual(before);
    });

  it('honors final container count: rejects 1001 nonempty wrappers but permits an explicitly confirmed replacement', () => {
    const groups = Array.from({ length: 1001 }, (_, i) => group(`g${i}`));
    const containers = groups.slice(0, 1000).map((entry, i) => container(`c${i}`, [entry.id]));
    const sheet = { ...input(containers), groups, nodes: [], edges: [], stickies: [] };
    expectRejected(prepareHierarchyCommand(sheet,
      { kind: 'create', id: 'New', title: 'New', parentContainerId: null, memberEntityIds: ['g1000'] }), 'intent');
    const replacement = planOf(prepareHierarchyCommand(sheet,
      { kind: 'create', id: 'New', title: 'New', parentContainerId: null, memberEntityIds: ['g0'] }, ['c0']));
    expect(containersOf(replacement)).toHaveLength(1000);
    expect(replacement.dissolveIds).toEqual(['c0']);
    assertValidPatch(sheet, replacement);
  });

  it('rejects a newly created depth-33 container without changing the valid depth-32 source', () => {
    const containers = Array.from({ length: 32 }, (_, i) => container(`c${i}`, i === 31 ? ['a'] : [], i === 0 ? null : `c${i - 1}`));
    const sheet = freezeDeep(input(containers));
    expectRejected(prepareHierarchyCommand(sheet,
      { kind: 'create', id: 'New', title: 'New', parentContainerId: 'c31', memberEntityIds: ['a'] }), 'intent');
    expect(sheet.hierarchy!.containers).toEqual(containers);
  });

  it('rejects membership above the 6000 total bound even when each replacement list fits', () => {
    const groups = Array.from({ length: 6001 }, (_, i) => group(`g${i}`));
    const sheet = { ...input([container('P', groups.slice(0, 6000).map(entry => entry.id))]), groups, nodes: [], edges: [], stickies: [] };
    expectRejected(prepareHierarchyCommand(sheet,
      { kind: 'create', id: 'New', title: 'New', parentContainerId: null, memberEntityIds: ['g6000'] }), 'intent');
  });

  it('accepts nonconvex selection and does not read or rewrite production parameters or dependencies', () => {
    const sheet = input();
    Object.defineProperty(sheet.groups[0]!, 'elapsedCycleSec', { get() { throw new Error('No calculation.'); } });
    Object.defineProperty(sheet.edges[0]!, 'timeValue', { get() { throw new Error('No normalization.'); } });
    const plan = planOf(prepareHierarchyCommand(sheet,
      { kind: 'create', id: 'AC', title: 'AC', parentContainerId: null, memberEntityIds: ['c', 'a'] }));
    expect(containersOf(plan)).toEqual([container('AC', ['a', 'c'])]);
    expect(sheet.nodes.find(entry => entry.id === 'step')).toMatchObject({ stationGroupId: 'a', dependsOnStepIds: [] });
  });

  it('preserves frozen source graph identities and returns fresh detached plans', () => {
    const sheet = freezeDeep(chain());
    const before = structuredClone(sheet);
    const intent = freezeDeep<HierarchyIntent>({ kind: 'create', id: 'N', title: 'N', parentContainerId: null, memberEntityIds: ['a'] });
    const confirmation = freezeDeep(['P', 'D', 'C']);
    const arrays = [sheet.groups, sheet.nodes, sheet.edges, sheet.stickies, sheet.hierarchy!.containers];
    const first = planOf(prepareHierarchyCommand(sheet, intent, confirmation));
    const second = planOf(prepareHierarchyCommand(sheet, intent, confirmation));
    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(containersOf(first)).not.toBe(containersOf(second));
    expect(containersOf(first)[0]).not.toBe(sheet.hierarchy!.containers[3]);
    [sheet.groups, sheet.nodes, sheet.edges, sheet.stickies, sheet.hierarchy!.containers]
      .forEach((value, index) => expect(value).toBe(arrays[index]));
    expect(sheet).toEqual(before);
    expect(confirmation).toEqual(['P', 'D', 'C']);
  });
});
