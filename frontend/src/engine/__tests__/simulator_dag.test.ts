import { describe, expect, it } from 'vitest';
import { createEmptySheet } from '../../data/defaultConfigs';
import type { ProcessNode, ProcessSheet } from '../../types/domain';
import { validateAndNormalizeSheet } from '../validator';

type Api = typeof import('../simulator');
async function api(): Promise<Api> {
  const module = await import('../simulator').catch(() => null);
  expect(module, 'DES module must exist').not.toBeNull();
  return module!;
}

function node(id: string, duration: number, extra: Partial<ProcessNode> = {}): ProcessNode {
  return { id, kind: 'operation', title: id, x: 0, y: 0, timeValue: duration,
    timeUnit: 'сек', staff: 1, overheadRub: 0, locked: false, ...extra };
}

function model(durations: number[] = [5], units = 3, horizon = 16): ProcessSheet {
  const sheet = createEmptySheet('des');
  sheet.nodes = [node('source', 0, { kind: 'warehouse', staff: 0, stockQty: units }),
    ...durations.map((duration, i) => node(`op${i}`, duration)),
    node('output', 0, { kind: 'output', staff: 0 })];
  sheet.edges = sheet.nodes.slice(1).map((to, i) => ({ id: `e${i}`, from: sheet.nodes[i]!.id,
    to: to.id, method: 'Вручную', timeValue: 0, timeUnit: 'сек', batchSize: 1, costRub: 0 }));
  sheet.shiftConfig.durationMin = horizon / 60;
  sheet.shiftConfig.controlMarkMinutes = [];
  return sheet;
}

async function run(sheet: ProcessSheet) {
  const module = await api();
  const normalized = validateAndNormalizeSheet(sheet);
  expect(normalized.errors).toEqual([]);
  return module.runDiscreteSimulation(normalized.normalizedGraph, sheet);
}

describe('finite deterministic DAG simulation', () => {
  it('D1 clips service and waiting at the horizon and keeps lead-time distinct', async () => {
    const sheet = model();
    sheet.edges[0]!.timeValue = 2;
    sheet.edges[1]!.timeValue = 3;
    const result = await run(sheet);
    expect(result.outputs.map((o) => o.timeSec)).toEqual([10, 15]);
    expect(result.simulation).toMatchObject({ completed: false, rawOutput: 2, goodOutput: 2,
      vaTimeSec: 14, nvaTimeSec: 27, firstRawOutputLeadTimeSec: 10,
      meanGoodLeadTimeSec: 12.5, medianGoodLeadTimeSec: 12.5 });
    expect(result.stationMetrics[0]).toMatchObject({ busyTimeSec: 14, availableTimeSec: 16 });
  });

  it('D2 preserves full per-unit duration for independent staff', async () => {
    const sheet = model([5], 4, 12);
    Object.assign(sheet.nodes[1]!, { staff: 2, executionMode: 'parallel_independent' });
    const result = await run(sheet);
    expect(result.outputs.map((o) => o.timeSec)).toEqual([5, 5, 10, 10]);
    expect(result.stationMetrics[0]).toMatchObject({ busyTimeSec: 20, availableTimeSec: 24 });
    expect(result.simulation.completed).toBe(true);
  });

  it('D3 split uses explicit elapsed and occupies every team member', async () => {
    const sheet = model([10], 3, 12);
    Object.assign(sheet.nodes[1]!, { staff: 2, executionMode: 'parallel_split', elapsedCycleSec: 4 });
    const result = await run(sheet);
    expect(result.outputs.map((o) => o.timeSec)).toEqual([4, 8, 12]);
    expect(result.simulation.vaTimeSec).toBe(12);
    expect(result.personnel).toMatchObject({ totalAvailablePersonSec: 24, totalBusyPersonSec: 24 });
  });

  it('D4 AND merge waits for both branch components', async () => {
    const sheet = model([4, 7, 3], 1, 20);
    sheet.edges = [['source', 'op0'], ['source', 'op1'], ['op0', 'op2'], ['op1', 'op2'], ['op2', 'output']]
      .map(([from, to], i) => ({ ...sheet.edges[0]!, id: `e${i}`, from: from!, to: to! }));
    const result = await run(sheet);
    expect(result.outputs.map((o) => o.timeSec)).toEqual([10]);
    expect(result.trace.filter((t) => t.type === 'process_start' && t.entityId === 'op2').map((t) => t.timeSec)).toEqual([7]);
    expect(result.simulation.completed).toBe(true);
  });

  it('D5 serializes shared cart trips and scales logist capacity', async () => {
    const sheet = model([2, 2], 1, 10);
    sheet.edges = [['source', 'op0'], ['source', 'op1'], ['op0', 'output'], ['op1', 'output']]
      .map(([from, to], i) => ({ ...sheet.edges[0]!, id: `e${i}`, from: from!, to: to!,
        method: i < 2 ? 'Тележка' : 'Вручную', timeValue: i < 2 ? 4 : 0 }));
    const one = await run(sheet);
    expect(one.outputs.map((o) => o.timeSec)).toEqual([6, 10]);
    expect(one.simulation.logistBusyTimeSec).toBe(8);
    expect(one.simulation.logistUtilizationPct).toBe(80);
    sheet.finance.logistCount = 2;
    const two = await run(sheet);
    expect(two.outputs.map((o) => o.timeSec)).toEqual([6, 6]);
    expect(two.simulation.logistUtilizationPct).toBe(40);
  });

  it('D6 holds an incomplete final batch without flush', async () => {
    const sheet = model([3], 3, 20);
    Object.assign(sheet.edges[1]!, { batchSize: 2, timeValue: 1 });
    const result = await run(sheet);
    expect(result.outputs.map((o) => o.timeSec)).toEqual([7, 7]);
    expect(result.remainingByEdge['e1']).toBe(1);
    expect(result.simulation.completed).toBe(false);
    expect(result.diagnostics.some((d) => d.code === 'SIMULATION_STALLED')).toBe(true);
  });

  it('D7 blocks completed upstream slots until downstream consumes buffer', async () => {
    const sheet = model([2, 5], 4, 25);
    sheet.edges[1]!.bufferCapacity = 1;
    const result = await run(sheet);
    expect(result.outputs.map((o) => o.timeSec)).toEqual([7, 12, 17, 22]);
    expect(result.trace.filter((t) => t.type === 'process_start' && t.entityId === 'op0').map((t) => t.timeSec)).toEqual([0, 2, 4, 7]);
    expect(result.stationMetrics.find((s) => s.stationId === 'op0')!.busyTimeSec).toBe(8);
    expect(result.trace.filter((t) => t.type === 'blocked').map((t) => t.timeSec)).toEqual([6, 9]);
  });

  it('D8 starts only the explicitly supplied WIP', async () => {
    const sheet = model([2, 3], 0, 6);
    sheet.shiftConfig.initialWipByEdge = { e1: 2 };
    const explicit = await run(sheet);
    expect(explicit.outputs.map((o) => o.timeSec)).toEqual([3, 6]);
    expect(explicit.stationMetrics.find((s) => s.stationId === 'op0')!.processedUnits).toBe(0);
    sheet.shiftConfig.initialWipByEdge = {};
    sheet.shiftConfig.initialPipelineWip = true;
    const legacy = await run(sheet);
    expect(legacy.simulation.rawOutput).toBe(0);
    expect(legacy.diagnostics.some((d) => d.code === 'INITIAL_WIP_QUANTITIES_REQUIRED')).toBe(true);
  });

  it('D9 deterministic yield accumulator keeps raw and good lead times separate', async () => {
    const sheet = model([5], 4, 20);
    sheet.shiftConfig.qualityYieldPct = 50;
    const result = await run(sheet);
    expect(result.simulation).toMatchObject({ rawOutput: 4, goodOutput: 2, defectUnits: 2,
      firstRawOutputLeadTimeSec: 5, firstGoodOutputLeadTimeSec: 10,
      meanGoodLeadTimeSec: 15, medianGoodLeadTimeSec: 15, simulatedVppSec: 10 });
  });

  it('D10 explicit quality sequences override percentage without double counting', async () => {
    const sheet = model([5], 4, 20);
    Object.assign(sheet.shiftConfig, { qualityYieldPct: 0,
      defectSequence: [false, true, false, false], reworkSequence: [false, false, true, false] });
    const result = await run(sheet);
    expect(result.simulation).toMatchObject({ rawOutput: 4, goodOutput: 2, defectUnits: 1, reworkUnits: 1,
      firstGoodOutputLeadTimeSec: 5, meanGoodLeadTimeSec: 12.5 });
  });

  it('D11 includes boundary outputs in control marks', async () => {
    const sheet = model([10], 6, 60);
    Object.assign(sheet.shiftConfig, { targetOutput: 6, controlMarkMinutes: [0.5, 1] });
    const result = await run(sheet);
    expect(result.marks).toEqual([{ minute: 0.5, plan: 3, fact: 3, deviation: 0, reason: '' },
      { minute: 1, plan: 6, fact: 6, deviation: 0, reason: '' }]);
  });

  it('D12 separates serial station calendar time from personnel time', async () => {
    const sheet = model([5], 2, 10);
    Object.assign(sheet.nodes[1]!, { staff: 2, executionMode: 'serial' });
    const result = await run(sheet);
    expect(result.personnel).toMatchObject({ totalAvailablePersonSec: 20, totalBusyPersonSec: 10,
      personnelIdlePct: 50, stationIdlePct: 0 });
  });

  it('keeps manual facts separate and diagnoses missing final mark', async () => {
    const sheet = model([5], 2, 60);
    sheet.shiftConfig.marksMode = 'manual';
    sheet.shiftConfig.controlMarkMinutes = [0.5];
    sheet.manualMarks = [{ minute: 0.5, plan: 7, fact: 4, reason: 'Факт' }];
    const result = await run(sheet);
    expect(result.simulation.goodOutput).toBe(2);
    expect(result.marks).toEqual([{ minute: 0.5, plan: 7, fact: 4, reason: 'Факт', deviation: -3 }]);
    expect(result.diagnostics.some((d) => d.code === 'INCOMPLETE_MANUAL_DATA')).toBe(true);
  });

  it('handles zero-time finite flows and zero output quality without nonfinite results', async () => {
    const sheet = model([0], 20, 1);
    sheet.shiftConfig.qualityYieldPct = 0;
    const result = await run(sheet);
    expect(result.simulation).toMatchObject({ completed: true, rawOutput: 20, goodOutput: 0, simulatedVppSec: null });
    expect(result.outputs.every((o) => o.timeSec === 0)).toBe(true);
  });

  it('is deterministic under input permutation and does not mutate frozen input', async () => {
    const sheet = model([2, 3], 5, 30);
    const original = JSON.stringify(sheet);
    const one = await run(sheet);
    sheet.nodes.reverse(); sheet.edges.reverse();
    const two = await run(sheet);
    expect(two).toEqual(one);
    sheet.nodes.reverse(); sheet.edges.reverse();
    expect(JSON.stringify(sheet)).toBe(original);
    const freeze = (value: object): void => {
      for (const child of Object.values(value)) if (child && typeof child === 'object') freeze(child);
      Object.freeze(value);
    };
    freeze(sheet);
    expect(await run(sheet)).toEqual(one);
  });

  it.each(['__proto__', 'constructor', 'toString'])('supports arbitrary source ID %s', async (id) => {
    const sheet = model([1], 2, 10);
    sheet.nodes[0]!.id = id; sheet.edges[0]!.from = id;
    expect((await run(sheet)).simulation.rawOutput).toBe(2);
  });
});

describe('simulation preflight fails closed', () => {
  it.each([
    ['missing supply', (s: ProcessSheet) => { delete s.nodes[0]!.stockQty; }],
    ['fractional supply', (s: ProcessSheet) => { s.nodes[0]!.stockQty = 1.5; }],
    ['fractional WIP', (s: ProcessSheet) => { s.shiftConfig.initialWipByEdge = { e0: 0.5 }; }],
    ['unknown WIP edge', (s: ProcessSheet) => { s.shiftConfig.initialWipByEdge = { ghost: 1 }; }],
    ['zero buffer', (s: ProcessSheet) => { s.edges[0]!.bufferCapacity = 0; }],
    ['WIP buffer overflow', (s: ProcessSheet) => { s.edges[0]!.bufferCapacity = 1; s.shiftConfig.initialWipByEdge = { e0: 2 }; }],
    ['contradictory quality', (s: ProcessSheet) => { s.shiftConfig.defectSequence = [true]; s.shiftConfig.reworkSequence = [true]; }],
    ['shared operator', (s: ProcessSheet) => { s.nodes[1]!.assignedStaffIds = ['x']; s.nodes[2]!.assignedStaffIds = ['x']; }],
    ['large materialization', (s: ProcessSheet) => { s.nodes[0]!.stockQty = 100_001; }],
  ])('rejects %s with structured diagnostics', async (_label, change) => {
    const sheet = model([1, 1]); change(sheet);
    const graph = validateAndNormalizeSheet(sheet).normalizedGraph;
    const module = await api();
    expect(() => module.runDiscreteSimulation(graph, sheet)).toThrow(module.SimulationInputError);
    try { module.runDiscreteSimulation(graph, sheet); } catch (error) {
      expect((error as { diagnostics: unknown[] }).diagnostics.length).toBeGreaterThan(0);
    }
  });

  it('rejects malformed normalized graphs even when bypassing validator', async () => {
    const sheet = model();
    const module = await api();
    const graph = validateAndNormalizeSheet(sheet).normalizedGraph;
    graph.edges[0]!.to = 'missing';
    expect(() => module.runDiscreteSimulation(graph, sheet)).toThrow(module.SimulationInputError);
  });

  it('accepts explicit source overrides without filling missing stock from target', async () => {
    const sheet = model(); delete sheet.nodes[0]!.stockQty;
    const module = await api();
    const graph = validateAndNormalizeSheet(sheet).normalizedGraph;
    const result = module.runDiscreteSimulation(graph, sheet, { sourceUnitsById: { source: 2 } });
    expect(result.simulation.goodOutput).toBe(2);
  });

  it('requires own quantities instead of inherited prototype properties', async () => {
    const sheet = model();
    sheet.nodes[0]!.id = 'toString'; sheet.edges[0]!.from = 'toString';
    const module = await api();
    const graph = validateAndNormalizeSheet(sheet).normalizedGraph;
    expect(() => module.runDiscreteSimulation(graph, sheet, { sourceUnitsById: {} })).toThrow(module.SimulationInputError);
  });

  it('rejects sparse quality sequences rather than interpreting missing entries as booleans', async () => {
    const sheet = model();
    sheet.shiftConfig.defectSequence = new Array<boolean>(2);
    const module = await api();
    const graph = validateAndNormalizeSheet(sheet).normalizedGraph;
    expect(() => module.runDiscreteSimulation(graph, sheet)).toThrow(module.SimulationInputError);
  });

  it('rejects a split graph without original explicit elapsed even if normalized duration exists', async () => {
    const sheet = model();
    const graph = validateAndNormalizeSheet(sheet).normalizedGraph;
    graph.stations.find((s) => s.id === 'op0')!.executionMode = 'parallel_split';
    const module = await api();
    expect(() => module.runDiscreteSimulation(graph, sheet)).toThrow(module.SimulationInputError);
  });

  it('retains a bounded batch deadlock as explicit remaining WIP', async () => {
    const sheet = model([1], 3, 10);
    sheet.edges[1]!.bufferCapacity = 1; sheet.edges[1]!.batchSize = 2;
    const result = await run(sheet);
    expect(result.simulation).toMatchObject({ completed: false, rawOutput: 0 });
    expect(result.remainingByEdge.e1).toBe(1);
    expect(result.diagnostics.some((d) => d.code === 'SIMULATION_STALLED')).toBe(true);
  });

  it('uses a WIP arrival at output at time zero without retransport or negative age', async () => {
    const sheet = model([10], 0, 10);
    Object.assign(sheet.edges[1]!, { batchSize: 3, timeValue: 20 });
    sheet.shiftConfig.initialWipByEdge = { e1: 2 };
    const result = await run(sheet);
    expect(result.outputs.map((o) => o.timeSec)).toEqual([0, 0]);
    expect(result.simulation).toMatchObject({ completed: true, firstRawOutputLeadTimeSec: 0, vaTimeSec: 0, nvaTimeSec: 0 });
  });

  it('requires explicit custom plan values for every requested control mark', async () => {
    const sheet = model([1], 2, 60);
    Object.assign(sheet.shiftConfig, { controlMarkMinutes: [0.5, 1], planProfile: 'custom', customPlanByMinute: { 0.5: 1 } });
    const module = await api();
    const graph = validateAndNormalizeSheet(sheet).normalizedGraph;
    expect(() => module.runDiscreteSimulation(graph, sheet)).toThrow(module.SimulationInputError);
    sheet.shiftConfig.customPlanByMinute![1] = 2;
    expect((await run(sheet)).marks.map((m) => m.plan)).toEqual([1, 2]);
  });
});
