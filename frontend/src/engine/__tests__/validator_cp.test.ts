import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { createEmptySheet } from '../../data/defaultConfigs';
import type { DiagnosticCode, ProcessNode, ProcessSheet, WorkstationGroup } from '../../types/domain';
import serialFixture from './fixtures/serial_and_branching.fixture.json';
import batchFixture from './fixtures/bottleneck_and_batch.fixture.json';
import { currentFixtureSheet } from './fixtureMigration';
import { validateAndNormalizeSheet } from '../validator';
import { computeCriticalPathLowerBound } from '../criticalPath';

function fixture(): ProcessSheet {
  return currentFixtureSheet(serialFixture.inputSheet as ProcessSheet);
}

function node(sheet: ProcessSheet, id: string): ProcessNode {
  return sheet.nodes.find((entry) => entry.id === id)!;
}

function group(sheet: ProcessSheet, id = 'grp_a'): WorkstationGroup {
  return sheet.groups.find((entry) => entry.id === id)!;
}

function expectError(sheet: ProcessSheet, code: DiagnosticCode, path?: string): void {
  const result = validateAndNormalizeSheet(sheet);
  expect(result.isValid).toBe(false);
  expect(result.errors).toEqual(expect.arrayContaining([
    expect.objectContaining({ code, severity: 'error', ...(path ? { fieldPath: path } : {}) }),
  ]));
  expect(computeCriticalPathLowerBound(result.normalizedGraph).criticalPathLowerBoundSec).toBeNull();
}

describe('validateAndNormalizeSheet', () => {
  it('normalizes grouped steps, minutes, shared transport and preserves the input', () => {
    const sheet = fixture();
    node(sheet, 'step_a1').timeValue = 0.5;
    node(sheet, 'step_a1').timeUnit = 'мин';
    group(sheet).staff = 3;
    group(sheet).executionMode = undefined;
    sheet.edges[0]!.method = 'Тележка';
    const before = structuredClone(sheet);
    const result = validateAndNormalizeSheet(sheet);
    expect(result.isValid).toBe(true);
    expect(result.normalizedGraph.stations.find((entry) => entry.id === 'grp_a')).toMatchObject({
      durationSec: 50, elapsedCycleSec: 50, staff: 3, executionMode: 'parallel_independent',
      stepIds: ['step_a1', 'step_a2'],
    });
    expect(result.normalizedGraph.edges.find((entry) => entry.id === 'e_wh_a')).toMatchObject({
      transportTimeSec: 2, requiresSharedLogist: true,
    });
    expect(result.normalizedGraph.stations.some((entry) => entry.kind === 'step')).toBe(false);
    expect(sheet).toEqual(before);
  });

  it.each([
    ['CYCLE_DETECTED', (sheet: ProcessSheet) => { sheet.edges.push({ ...sheet.edges[2]!, id: 'back', from: 'grp_merge', to: 'grp_a' }); }],
    ['SELF_LOOP_EDGE', (sheet: ProcessSheet) => { sheet.edges[0]!.to = 'wh'; }],
    ['DANGLING_EDGE_REF', (sheet: ProcessSheet) => { sheet.edges[0]!.to = 'missing'; }],
    ['DANGLING_EDGE_REF', (sheet: ProcessSheet) => { sheet.edges[0]!.to = 'step_a1'; }],
    ['MISSING_SOURCE_NODE', (sheet: ProcessSheet) => { node(sheet, 'wh').kind = 'operation'; node(sheet, 'wh').staff = 1; }],
    ['MISSING_OUTPUT_NODE', (sheet: ProcessSheet) => { node(sheet, 'out').kind = 'operation'; node(sheet, 'out').staff = 1; }],
    ['UNREACHABLE_FROM_SOURCE', (sheet: ProcessSheet) => { sheet.edges = sheet.edges.filter((edge) => edge.id !== 'e_wh_branch'); }],
    ['NO_PATH_TO_OUTPUT', (sheet: ProcessSheet) => { sheet.edges = sheet.edges.filter((edge) => edge.id !== 'e_branch_merge'); }],
    ['ORPHAN_STEP_GROUP', (sheet: ProcessSheet) => { node(sheet, 'step_a1').stationGroupId = 'missing'; }],
    ['DUPLICATE_ENTITY_ID', (sheet: ProcessSheet) => { sheet.edges[0]!.id = 'grp_a'; }],
    ['DUPLICATE_STEP_NO', (sheet: ProcessSheet) => { node(sheet, 'step_a2').stepNo = 1; }],
    ['DUPLICATE_STEP_NO', (sheet: ProcessSheet) => { node(sheet, 'step_a2').stepNo = 0; }],
  ] as const)('reports %s without computing a partial critical path', (code, mutate) => {
    const sheet = fixture();
    mutate(sheet);
    expectError(sheet, code);
  });

  it('excludes navigation refs and their incident edges, even a navigation cycle', () => {
    const sheet = fixture();
    sheet.nodes.push({ ...node(sheet, 'wh'), id: 'nav', kind: 'ref', refSheetId: 'other', timeValue: null, timeUnit: null });
    sheet.edges.push({ ...sheet.edges[0]!, id: 'nav-in', from: 'out', to: 'nav' });
    sheet.edges.push({ ...sheet.edges[0]!, id: 'nav-out', from: 'nav', to: 'wh' });
    const result = validateAndNormalizeSheet(sheet);
    expect(result.isValid).toBe(true);
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: 'REF_NODE_EXCLUDED_FROM_DAG', entityIds: ['nav'] }));
    expect(result.normalizedGraph.excludedRefNodeIds).toEqual(['nav']);
    expect(result.normalizedGraph.edges).toHaveLength(6);
    expect(computeCriticalPathLowerBound(result.normalizedGraph).criticalPathLowerBoundSec).toBe(148);
  });

  it.each([-1, NaN, Infinity, -Infinity])('rejects invalid numeric times %s without modifying the input', (value) => {
    const sheet = fixture();
    node(sheet, 'step_a1').timeValue = value;
    expectError(sheet, 'NEGATIVE_VALUE', 'nodes[1].timeValue');
    expect(Object.is(node(sheet, 'step_a1').timeValue, value)).toBe(true);
  });

  it.each([0, 1.5, NaN, Infinity])('rejects non-positive/non-integer batches %s', (value) => {
    const sheet = fixture(); sheet.edges[0]!.batchSize = value;
    expectError(sheet, 'INVALID_BATCH_SIZE', 'edges[0].batchSize');
  });

  it.each([0, -1, 1.5, NaN, Infinity])('rejects invalid active staff %s', (value) => {
    const sheet = fixture(); group(sheet).staff = value;
    expectError(sheet, 'INVALID_STAFF_COUNT', 'groups[0].staff');
  });

  it('reports missing values and units without treating null as zero', () => {
    const sheet = fixture(); node(sheet, 'step_a1').timeValue = null;
    expectError(sheet, 'MISSING_TIME_VALUE', 'nodes[1].timeValue');
    node(sheet, 'step_a1').timeValue = 30;
    node(sheet, 'step_a1').timeUnit = null;
    expectError(sheet, 'MISSING_TIME_UNIT', 'nodes[1].timeUnit');
    node(sheet, 'step_a1').timeUnit = 'час' as never;
    expectError(sheet, 'MISSING_TIME_UNIT');
  });

  it('accepts unspecified source/output time as zero and zero-time operations', () => {
    const sheet = fixture();
    for (const id of ['wh', 'out']) { node(sheet, id).timeValue = null; node(sheet, id).timeUnit = null; }
    node(sheet, 'step_a1').timeValue = 0;
    expect(validateAndNormalizeSheet(sheet).isValid).toBe(true);
  });

  it.each([
    ['finance.operatorWageRub', (s: ProcessSheet) => { s.finance.operatorWageRub = NaN; }],
    ['nzpItems[0].qtyEnd', (s: ProcessSheet) => { s.nzpItems[0]!.qtyEnd = -1; }],
    ['shiftConfig.durationMin', (s: ProcessSheet) => { s.shiftConfig.durationMin = 0; }],
    ['shiftConfig.qualityYieldPct', (s: ProcessSheet) => { s.shiftConfig.qualityYieldPct = 101; }],
    ['personnel.workScore', (s: ProcessSheet) => { s.personnel.workScore = 11; }],
    ['safety.violations[0].count', (s: ProcessSheet) => { s.safety.violations[0]!.count = 0.5; }],
    ['shiftConfig.initialWipByEdge.e_wh_a', (s: ProcessSheet) => { s.shiftConfig.initialWipByEdge = { e_wh_a: Infinity }; }],
    ['edges[0].bufferCapacity', (s: ProcessSheet) => { s.edges[0]!.bufferCapacity = -1; }],
    ['finance.operatorWageRub', (s: ProcessSheet) => { s.finance.operatorWageRub = '100' as never; }],
    ['finance.operatorWageRub', (s: ProcessSheet) => { s.finance.operatorWageRub = null as never; }],
  ] as const)('validates quantity/financial boundaries at %s', (path, mutate) => {
    const sheet = fixture(); mutate(sheet); expectError(sheet, 'NEGATIVE_VALUE', path);
  });

  it('detects dangling initial WIP edge references', () => {
    const sheet = fixture(); sheet.shiftConfig.initialWipByEdge = { missing: 2 };
    expectError(sheet, 'DANGLING_EDGE_REF', 'shiftConfig.initialWipByEdge.missing');
  });

  it('does not silently accept missing required financial inputs', () => {
    const sheet = fixture(); delete (sheet.finance as Partial<typeof sheet.finance>).operatorWageRub;
    expectError(sheet, 'NEGATIVE_VALUE', 'finance.operatorWageRub');
  });

  it('validates duplicate or unsorted control-mark minutes', () => {
    const sheet = fixture(); sheet.shiftConfig.controlMarkMinutes = [4, 2, 2];
    expectError(sheet, 'NON_MONOTONIC_MANUAL_MARKS', 'shiftConfig.controlMarkMinutes[1]');
  });

  it('keeps unconfirmed units and unspecified initial WIP as non-blocking warnings', () => {
    const sheet = fixture(); sheet.shiftConfig.timeUnitConfirmed = false; sheet.shiftConfig.initialPipelineWip = true;
    const result = validateAndNormalizeSheet(sheet);
    expect(result.isValid).toBe(true);
    expect(result.warnings.map((entry) => entry.code)).toEqual(expect.arrayContaining(['UNCONFIRMED_TIME_UNIT', 'INITIAL_WIP_QUANTITIES_REQUIRED']));
    expect(sheet.shiftConfig.initialWipByEdge).toEqual({});
  });

  it('rejects an empty group unless it has an explicit positive elapsed cycle', () => {
    const sheet = fixture(); sheet.nodes = sheet.nodes.filter((entry) => entry.stationGroupId !== 'grp_a');
    expectError(sheet, 'MISSING_TIME_VALUE');
    group(sheet).elapsedCycleSec = 15;
    expect(validateAndNormalizeSheet(sheet).isValid).toBe(true);
    expect(validateAndNormalizeSheet(sheet).normalizedGraph.stations.find((entry) => entry.id === 'grp_a')).toMatchObject({ durationSec: null, elapsedCycleSec: 15 });
  });

  it('rejects a group with a missing child time even if elapsed is explicit', () => {
    const sheet = fixture(); group(sheet).elapsedCycleSec = 15; node(sheet, 'step_a1').timeValue = null;
    expectError(sheet, 'MISSING_TIME_VALUE');
  });

  it.each([0, -1, NaN, Infinity])('rejects invalid explicit elapsed cycle %s', (value) => {
    const sheet = fixture(); group(sheet).elapsedCycleSec = value;
    expectError(sheet, 'NEGATIVE_VALUE', 'groups[0].elapsedCycleSec');
  });

  it('requires confirmed elapsed time for parallel split', () => {
    const sheet = fixture(); group(sheet).executionMode = 'parallel_split';
    expectError(sheet, 'MISSING_TIME_VALUE', 'groups[0].elapsedCycleSec');
  });

  it('uses longest internal dependency path rather than summing parallel branches', () => {
    const sheet = fixture();
    node(sheet, 'step_a1').dependsOnStepIds = [];
    node(sheet, 'step_a2').dependsOnStepIds = [];
    sheet.nodes.push({ ...node(sheet, 'step_a2'), id: 'step_a3', stepNo: 3, timeValue: 10, dependsOnStepIds: ['step_a1', 'step_a2'] });
    const result = validateAndNormalizeSheet(sheet);
    expect(result.isValid).toBe(true);
    expect(result.normalizedGraph.stations.find((entry) => entry.id === 'grp_a')).toMatchObject({ durationSec: 40, elapsedCycleSec: 40 });
  });

  it('keeps an omitted step dependency serial when another step declares an explicit root', () => {
    const sheet = fixture();
    node(sheet, 'step_a1').dependsOnStepIds = [];
    const before = structuredClone(sheet);
    const result = validateAndNormalizeSheet(sheet);
    expect(result.isValid).toBe(true);
    expect(result.normalizedGraph.stations.find((entry) => entry.id === 'grp_a')).toMatchObject({
      durationSec: 50, elapsedCycleSec: 50, stepIds: ['step_a1', 'step_a2'],
    });
    expect(computeCriticalPathLowerBound(result.normalizedGraph).criticalPathLowerBoundSec).toBe(148);
    expect(sheet).toEqual(before);
  });

  it('mixes default predecessors, explicit roots and explicit dependencies using step-number order', () => {
    const sheet = fixture();
    node(sheet, 'step_a1').dependsOnStepIds = [];
    const base = node(sheet, 'step_a2');
    sheet.nodes.push(
      { ...base, id: 'step_a3', stepNo: 3, timeValue: 10, dependsOnStepIds: [] },
      { ...base, id: 'step_a4', stepNo: 4, timeValue: 5 },
      { ...base, id: 'step_a5', stepNo: 5, timeValue: 7, dependsOnStepIds: ['step_a2', 'step_a4'] },
    );
    const result = validateAndNormalizeSheet(sheet);
    expect(result.isValid).toBe(true);
    expect(result.normalizedGraph.stations.find((entry) => entry.id === 'grp_a')).toMatchObject({
      durationSec: 57, elapsedCycleSec: 57,
    });
    sheet.nodes.reverse();
    expect(validateAndNormalizeSheet(sheet).normalizedGraph).toEqual(result.normalizedGraph);
  });

  it('treats explicit dependency IDs as replacing the default predecessor', () => {
    const sheet = fixture();
    node(sheet, 'step_a1').dependsOnStepIds = [];
    node(sheet, 'step_a2').dependsOnStepIds = [];
    sheet.nodes.push({ ...node(sheet, 'step_a2'), id: 'step_a3', stepNo: 3, timeValue: 10, dependsOnStepIds: ['step_a1'] });
    const result = validateAndNormalizeSheet(sheet);
    expect(result.isValid).toBe(true);
    expect(result.normalizedGraph.stations.find((entry) => entry.id === 'grp_a')).toMatchObject({ durationSec: 40, elapsedCycleSec: 40 });
  });

  it('detects cycles introduced by combining an explicit dependency with an implicit predecessor', () => {
    const sheet = fixture();
    node(sheet, 'step_a1').dependsOnStepIds = ['step_a2'];
    expectError(sheet, 'CYCLE_DETECTED');
  });

  it('aggregates measured child elapsed cycles separately from raw serial duration', () => {
    const sheet = fixture();
    node(sheet, 'step_a1').elapsedCycleSec = 1;
    node(sheet, 'step_a1').cycleTimeSource = 'measured_elapsed';
    const result = validateAndNormalizeSheet(sheet);
    expect(result.isValid).toBe(true);
    expect(result.normalizedGraph.stations.find((entry) => entry.id === 'grp_a')).toMatchObject({
      durationSec: 50, elapsedCycleSec: 21, cycleTimeSource: 'measured_elapsed',
    });
    expect(result.warnings).toContainEqual(expect.objectContaining({
      code: 'PROVISIONAL_ELAPSED_CYCLE_TIME', entityIds: ['step_a1', 'grp_a'], fieldPath: 'nodes[1].elapsedCycleSec',
    }));
    const criticalPath = computeCriticalPathLowerBound(result.normalizedGraph);
    // The unchanged 45-second machine branch now governs the merge's start.
    expect(criticalPath.criticalPathLowerBoundSec).toBe(143);
    expect(criticalPath.diagnostics).toContainEqual(expect.objectContaining({ code: 'PROVISIONAL_ELAPSED_CYCLE_TIME', entityIds: ['grp_a'] }));
    node(sheet, 'nd_branch').timeValue = 0;
    expect(computeCriticalPathLowerBound(validateAndNormalizeSheet(sheet).normalizedGraph).criticalPathLowerBoundSec).toBe(119);
  });

  it('uses child elapsed times to choose the longest dependency branch independently of raw durations', () => {
    const sheet = fixture();
    node(sheet, 'step_a1').dependsOnStepIds = [];
    node(sheet, 'step_a1').elapsedCycleSec = 1;
    node(sheet, 'step_a1').cycleTimeSource = 'measured_elapsed';
    node(sheet, 'step_a2').dependsOnStepIds = [];
    sheet.nodes.push({ ...node(sheet, 'step_a2'), id: 'step_a3', stepNo: 3, timeValue: 10, dependsOnStepIds: ['step_a1', 'step_a2'] });
    const result = validateAndNormalizeSheet(sheet);
    expect(result.isValid).toBe(true);
    expect(result.normalizedGraph.stations.find((entry) => entry.id === 'grp_a')).toMatchObject({ durationSec: 40, elapsedCycleSec: 30 });
    expect(result.warnings).toContainEqual(expect.objectContaining({ code: 'PROVISIONAL_ELAPSED_CYCLE_TIME' }));
  });

  it('honors an explicit group elapsed cycle over measured children', () => {
    const sheet = fixture();
    node(sheet, 'step_a1').elapsedCycleSec = 1;
    node(sheet, 'step_a1').cycleTimeSource = 'measured_elapsed';
    group(sheet).elapsedCycleSec = 15;
    group(sheet).cycleTimeSource = 'parallel_split_confirmed';
    const result = validateAndNormalizeSheet(sheet);
    expect(result.isValid).toBe(true);
    expect(result.normalizedGraph.stations.find((entry) => entry.id === 'grp_a')).toMatchObject({
      durationSec: 50, elapsedCycleSec: 15, cycleTimeSource: 'parallel_split_confirmed',
    });
  });

  it('validates internal dependency cycles and references within the same group', () => {
    const sheet = fixture();
    node(sheet, 'step_a1').dependsOnStepIds = ['step_a2'];
    node(sheet, 'step_a2').dependsOnStepIds = ['step_a1'];
    expectError(sheet, 'CYCLE_DETECTED');
    node(sheet, 'step_a1').dependsOnStepIds = ['step_m1'];
    expectError(sheet, 'DANGLING_EDGE_REF', 'nodes[1].dependsOnStepIds[0]');
    node(sheet, 'step_a1').dependsOnStepIds = ['missing'];
    expectError(sheet, 'DANGLING_EDGE_REF');
  });

  it('uses topological step order when dependencies disagree with step numbers', () => {
    const sheet = fixture(); node(sheet, 'step_a1').dependsOnStepIds = ['step_a2']; node(sheet, 'step_a2').dependsOnStepIds = [];
    const result = validateAndNormalizeSheet(sheet);
    expect(result.isValid).toBe(true);
    expect(result.normalizedGraph.stations.find((entry) => entry.id === 'grp_a')!.stepIds).toEqual(['step_a2', 'step_a1']);
  });

  it('identifies the original field for an unreachable station', () => {
    const sheet = fixture(); sheet.edges = sheet.edges.filter((entry) => entry.id !== 'e_wh_branch');
    expectError(sheet, 'UNREACHABLE_FROM_SOURCE', 'nodes[3]');
  });

  it('returns deterministic graph order independent of storage order', () => {
    const sheet = fixture(); const before = validateAndNormalizeSheet(sheet).normalizedGraph;
    sheet.nodes.reverse(); sheet.groups.reverse(); sheet.edges.reverse();
    expect(validateAndNormalizeSheet(sheet).normalizedGraph).toEqual(before);
  });

  it('does not allow conversion or aggregation overflow into infinity', () => {
    const sheet = fixture(); node(sheet, 'step_a1').timeValue = Number.MAX_VALUE; node(sheet, 'step_a1').timeUnit = 'мин';
    expectError(sheet, 'NEGATIVE_VALUE');
    node(sheet, 'step_a1').timeUnit = 'сек'; node(sheet, 'step_a2').timeValue = Number.MAX_VALUE;
    expectError(sheet, 'NEGATIVE_VALUE');
  });
});

describe('manual marks validation', () => {
  it('preserves nonmonotonic facts, duplicate minutes and unsorted input instead of sorting/coercing it', () => {
    const sheet = fixture(); sheet.shiftConfig.marksMode = 'manual';
    sheet.manualMarks = [
      { minute: 4, plan: 2, fact: 3, reason: '' },
      { minute: 2, plan: 1, fact: 2, reason: '' },
      { minute: 2, plan: 1, fact: 2, reason: '' },
    ];
    const before = structuredClone(sheet.manualMarks);
    expectError(sheet, 'NON_MONOTONIC_MANUAL_MARKS');
    expectError(sheet, 'DUPLICATE_MANUAL_MARK_MINUTE');
    expect(sheet.manualMarks).toEqual(before);
  });

  it('marks missing control/end marks as incomplete while keeping a valid simulation graph', () => {
    const sheet = fixture(); sheet.shiftConfig.marksMode = 'manual';
    sheet.manualMarks = [{ minute: 2, plan: 1, fact: 0, reason: 'Ожидание' }];
    const result = validateAndNormalizeSheet(sheet);
    expect(result.isValid).toBe(true);
    expect(result.warnings).toContainEqual(expect.objectContaining({ code: 'INCOMPLETE_MANUAL_DATA' }));
  });

  it.each([NaN, Infinity, -1])('rejects invalid manual facts %s', (value) => {
    const sheet = fixture(); sheet.shiftConfig.marksMode = 'manual'; sheet.manualMarks = [{ minute: 20, plan: 10, fact: value, reason: '' }];
    expectError(sheet, 'NEGATIVE_VALUE', 'manualMarks[0].fact');
  });

  it('rejects control marks beyond the end of the shift without removing them', () => {
    const sheet = fixture(); sheet.shiftConfig.controlMarkMinutes = [2, 22];
    expectError(sheet, 'NEGATIVE_VALUE', 'shiftConfig.controlMarkMinutes[1]');
    expect(sheet.shiftConfig.controlMarkMinutes).toEqual([2, 22]);
  });

  it('rejects manual marks beyond the end of the shift without removing them', () => {
    const sheet = fixture(); sheet.shiftConfig.marksMode = 'manual';
    sheet.manualMarks = [{ minute: 22, plan: 10, fact: 10, reason: 'Исходный ввод' }];
    const before = structuredClone(sheet.manualMarks);
    expectError(sheet, 'NEGATIVE_VALUE', 'manualMarks[0].minute');
    expect(sheet.manualMarks).toEqual(before);
  });

  it('rejects off-grid manual marks while preserving the entered minute', () => {
    const sheet = fixture(); sheet.shiftConfig.marksMode = 'manual';
    sheet.shiftConfig.controlMarkMinutes = [5, 10, 15, 20];
    sheet.manualMarks = [{ minute: 6, plan: 3, fact: 1, reason: 'Исходный ввод' }];
    expectError(sheet, 'INCOMPLETE_MANUAL_DATA', 'manualMarks[0].minute');
    expect(sheet.manualMarks[0]!.minute).toBe(6);
  });

  it('permits the endpoint in addition to the explicit control grid', () => {
    const sheet = fixture(); sheet.shiftConfig.marksMode = 'manual';
    sheet.shiftConfig.durationMin = 7;
    sheet.shiftConfig.controlMarkMinutes = [2, 4, 6];
    sheet.manualMarks = [2, 4, 6, 7].map((minute) => ({ minute, plan: minute, fact: minute, reason: '' }));
    const result = validateAndNormalizeSheet(sheet);
    expect(result.isValid).toBe(true);
    expect(result.warnings.some((entry) => entry.code === 'INCOMPLETE_MANUAL_DATA')).toBe(false);
  });
});

describe('computeCriticalPathLowerBound', () => {
  it.each([[serialFixture, 148], [batchFixture, 560]] as const)('matches hand checked fixture $0.fixtureId', (data, expected) => {
    const result = validateAndNormalizeSheet(currentFixtureSheet(data.inputSheet as ProcessSheet));
    expect(result.isValid).toBe(true);
    expect(computeCriticalPathLowerBound(result.normalizedGraph).criticalPathLowerBoundSec).toBe(expected);
  });

  it('returns the longest branch and both source and output identifiers', () => {
    const result = computeCriticalPathLowerBound(validateAndNormalizeSheet(fixture()).normalizedGraph);
    expect(result.criticalPathStationIds).toEqual(['wh', 'grp_a', 'grp_merge', 'nd_otk', 'out']);
  });

  it('never divides by staff and honors an explicit measured elapsed time', () => {
    const sheet = createEmptySheet('arbitrary', 'Процесс');
    const operation = sheet.nodes.find((entry) => entry.kind === 'operation' || entry.kind === 'workstation')!;
    operation.timeValue = 171; operation.timeUnit = 'сек'; operation.staff = 3;
    expect(computeCriticalPathLowerBound(validateAndNormalizeSheet(sheet).normalizedGraph).criticalPathLowerBoundSec).toBe(175);
    operation.elapsedCycleSec = 85.5; operation.cycleTimeSource = 'measured_elapsed';
    const result = computeCriticalPathLowerBound(validateAndNormalizeSheet(sheet).normalizedGraph);
    expect(result.criticalPathLowerBoundSec).toBe(89.5);
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: 'PROVISIONAL_ELAPSED_CYCLE_TIME', entityIds: [operation.id] }));
  });

  it('returns null for missing station/transport durations or cycles, not a partial path', () => {
    const graph = validateAndNormalizeSheet(fixture()).normalizedGraph;
    graph.stations.find((entry) => entry.id === 'grp_a')!.elapsedCycleSec = null;
    graph.stations.find((entry) => entry.id === 'grp_a')!.durationSec = null;
    expect(computeCriticalPathLowerBound(graph).criticalPathLowerBoundSec).toBeNull();
    const graph2 = validateAndNormalizeSheet(fixture()).normalizedGraph;
    graph2.edges[0]!.transportTimeSec = null;
    expect(computeCriticalPathLowerBound(graph2).criticalPathLowerBoundSec).toBeNull();
    const graph3 = validateAndNormalizeSheet(fixture()).normalizedGraph;
    graph3.topologicalOrder.reverse();
    expect(computeCriticalPathLowerBound(graph3).criticalPathLowerBoundSec).toBeNull();
  });

  it('rejects arithmetic overflow in the batch lower bound', () => {
    const graph = validateAndNormalizeSheet(fixture()).normalizedGraph;
    graph.edges.find((entry) => entry.from === 'grp_a')!.batchSize = Number.MAX_VALUE;
    expect(computeCriticalPathLowerBound(graph).criticalPathLowerBoundSec).toBeNull();
  });

  it('rejects unknown source/output IDs on a normalized graph', () => {
    const graph = validateAndNormalizeSheet(fixture()).normalizedGraph;
    graph.sourceIds.push('missing'); graph.outputIds.push('missing');
    expect(computeCriticalPathLowerBound(graph).criticalPathLowerBoundSec).toBeNull();
  });

  it('matches the specified production topology with hand-calculated processing and batch sums', () => {
    const sheet = createEmptySheet('topology');
    const base = sheet.nodes[1]!;
    sheet.nodes = [
      { ...sheet.nodes[0]!, id: 'source' },
      ...[83, 66, 13, 61, 35, 39, 102, 171, 82, 22].map((seconds, index) => ({ ...base, id: String(index + 1), timeValue: seconds, timeUnit: 'сек' as const })),
      { ...sheet.nodes[2]!, id: 'output' },
    ];
    const routes = [
      ['source', '1'], ['1', '2'], ['2', '4'], ['source', '3'], ['3', '4'], ['4', '7'],
      ['source', '5'], ['5', '7'], ['source', '6'], ['6', '7'], ['7', '8'], ['8', '9'], ['9', '10'], ['10', 'output'],
    ];
    sheet.edges = routes.map(([from, to], index) => ({ ...sheet.edges[0]!, id: `route${index}`, from: from!, to: to!, batchSize: 1, timeValue: 0 }));
    expect(computeCriticalPathLowerBound(validateAndNormalizeSheet(sheet).normalizedGraph).criticalPathLowerBoundSec).toBe(587);
    sheet.edges.forEach((edge) => { edge.batchSize = 2; edge.timeValue = 15; });
    // Eight transfers (including warehouse/output) + processing 587 + batch accumulation 587.
    expect(computeCriticalPathLowerBound(validateAndNormalizeSheet(sheet).normalizedGraph).criticalPathLowerBoundSec).toBe(1294);
  });

  it('is deterministic over 100 generated DAGs and rejects a backward cycle', () => {
    fc.assert(fc.property(fc.array(fc.integer({ min: 0, max: 100 }), { minLength: 1, maxLength: 15 }), (durations) => {
      const sheet = createEmptySheet('generated');
      const base = sheet.nodes[1]!;
      sheet.nodes = [
        { ...sheet.nodes[0]!, id: 'source' },
        ...durations.map((seconds, index) => ({ ...base, id: `op${index}`, timeValue: seconds, staff: 3 })),
        { ...sheet.nodes[2]!, id: 'output' },
      ];
      sheet.edges = sheet.nodes.slice(1).map((entry, index) => ({ ...sheet.edges[0]!, id: `link${index}`, from: sheet.nodes[index]!.id, to: entry.id, timeValue: 0, batchSize: 1 }));
      const first = validateAndNormalizeSheet(sheet);
      expect(first.isValid).toBe(true);
      const result = computeCriticalPathLowerBound(first.normalizedGraph);
      expect(result.criticalPathLowerBoundSec).toBe(durations.reduce((sum, value) => sum + value, 0));
      expect(computeCriticalPathLowerBound(validateAndNormalizeSheet(sheet).normalizedGraph)).toEqual(result);
      sheet.edges.push({ ...sheet.edges[0]!, id: 'back', from: 'output', to: 'source' });
      expectError(sheet, 'CYCLE_DETECTED');
    }), { numRuns: 100, seed: 4281 });
  });
});
