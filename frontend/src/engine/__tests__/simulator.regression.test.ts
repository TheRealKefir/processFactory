import { describe, expect, it } from 'vitest';
import { createEmptySheet } from '../../data/defaultConfigs';
import type { ProcessNode, ProcessSheet } from '../../types/domain';
import { validateAndNormalizeSheet } from '../validator';
import { runDiscreteSimulation, SimulationInputError } from '../simulator';
import { prepareSimulation } from '../simulationPreflight';

function node(id: string, duration: number, extra: Partial<ProcessNode> = {}): ProcessNode {
  return { id, title: id, kind: 'operation', x: 0, y: 0, timeValue: duration,
    timeUnit: 'сек', staff: 1, overheadRub: 0, locked: false, ...extra };
}

function wire(sheet: ProcessSheet, pairs: readonly (readonly [string, string])[]): void {
  sheet.edges = pairs.map(([from, to], index) => ({ id: `edge${index}`, from, to,
    method: 'Вручную', timeValue: 0, timeUnit: 'сек', batchSize: 1, costRub: 0 }));
}

function model(durations = [5], units = 3, horizon = 16): ProcessSheet {
  const sheet = createEmptySheet('qa-des');
  sheet.nodes = [node('source', 0, { kind: 'warehouse', staff: 0, stockQty: units }),
    ...durations.map((duration, index) => node(`op${index}`, duration)),
    node('output', 0, { kind: 'output', staff: 0 })];
  wire(sheet, sheet.nodes.slice(1).map((to, index) => [sheet.nodes[index]!.id, to.id] as const));
  sheet.shiftConfig.durationMin = horizon / 60;
  sheet.shiftConfig.controlMarkMinutes = [];
  return sheet;
}

function graphFor(sheet: ProcessSheet) {
  const validation = validateAndNormalizeSheet(sheet);
  expect(validation.errors).toEqual([]);
  return validation.normalizedGraph;
}

function run(sheet: ProcessSheet, options: Parameters<typeof runDiscreteSimulation>[2] = {}) {
  return runDiscreteSimulation(graphFor(sheet), sheet, options);
}

function freeze(value: unknown): void {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
}

function limitError(callback: () => unknown): void {
  expect(callback).toThrow(SimulationInputError);
  try { callback(); } catch (error) {
    expect((error as SimulationInputError).diagnostics.some((d) => d.code === 'SIMULATION_LIMIT_EXCEEDED')).toBe(true);
  }
}

describe('independent finite DES boundary regressions', () => {
  it.each([
    [9, [], 7, 20, false], [10, [10], 8, 22, false],
    [16, [10, 15], 14, 27, false], [20, [10, 15, 20], 15, 30, true],
  ] as const)('D1 observed accounting at H=%s', (horizon, outputs, va, nva, completed) => {
    const sheet = model([5], 3, horizon);
    sheet.edges[0]!.timeValue = 2; sheet.edges[1]!.timeValue = 3;
    const result = run(sheet);
    expect(result.outputs.map((o) => o.timeSec)).toEqual(outputs);
    expect(result.simulation).toMatchObject({ rawOutput: outputs.length, goodOutput: outputs.length,
      vaTimeSec: va, nvaTimeSec: nva, completed });
    // All three input units enter at zero; incomplete units accrue observed age until H.
    const observedAges = outputs.reduce<number>((sum, time) => sum + time, 0)
      + (3 - outputs.length) * horizon;
    expect(va + nva).toBe(observedAges);
  });

  it('finishes all zero-time transitions caused by a service ending exactly at H', () => {
    const result = run(model([5], 2, 10));
    expect(result.outputs.map((o) => o.timeSec)).toEqual([5, 10]);
    expect(result.simulation.completed).toBe(true);
    expect(result.trace.filter((t) => t.timeSec === 10).map((t) => t.type))
      .toContain('transport_arrive');
    expect(result.trace.at(-1)?.type).toBe('output');
  });

  it('does not duplicate upstream VA or inherited waiting when a processed unit forks', () => {
    const sheet = model([2, 4, 7, 3], 1, 12);
    wire(sheet, [['source', 'op0'], ['op0', 'op1'], ['op0', 'op2'],
      ['op1', 'op3'], ['op2', 'op3'], ['op3', 'output']]);
    const result = run(sheet);
    expect(result.outputs.map((o) => o.timeSec)).toEqual([12]);
    expect(result.simulation).toMatchObject({ vaTimeSec: 16, nvaTimeSec: 3, completed: true });
    expect(result.trace.filter((t) => t.type === 'process_start' && t.entityId === 'op3')
      .map((t) => t.timeSec)).toEqual([9]);
  });

  it('counts direct arrivals to passive output separately from assembly completions', () => {
    const sheet = model([4, 7], 1, 10);
    wire(sheet, [['source', 'op0'], ['source', 'op1'], ['op0', 'output'], ['op1', 'output']]);
    const result = run(sheet);
    expect(result.outputs.map((o) => o.timeSec)).toEqual([4, 7]);
    expect(result.simulation).toMatchObject({ rawOutput: 2, vaTimeSec: 11, nvaTimeSec: 0 });
  });

  it('clips a shared logist in transit and counts branch waiting separately', () => {
    const sheet = model([2, 2], 1, 5);
    wire(sheet, [['source', 'op0'], ['source', 'op1'], ['op0', 'output'], ['op1', 'output']]);
    for (const edge of sheet.edges.slice(0, 2)) Object.assign(edge, { method: 'Тележка', timeValue: 4 });
    const result = run(sheet);
    expect(result.simulation).toMatchObject({ rawOutput: 0, logistBusyTimeSec: 5,
      logistUtilizationPct: 100, vaTimeSec: 1, nvaTimeSec: 9, completed: false });
    expect(result.trace.filter((t) => t.type === 'transport_start' && t.resourceId)
      .map((t) => [t.entityId, t.timeSec])).toEqual([['edge0', 0], ['edge1', 4]]);
  });

  it('split clips service once and operator time once per assigned member', () => {
    const sheet = model([10], 3, 9);
    Object.assign(sheet.nodes[1]!, { staff: 2, executionMode: 'parallel_split', elapsedCycleSec: 4 });
    const result = run(sheet);
    expect(result.outputs.map((o) => o.timeSec)).toEqual([4, 8]);
    expect(result.simulation).toMatchObject({ vaTimeSec: 9, nvaTimeSec: 12 });
    expect(result.stationMetrics[0]).toMatchObject({ busyTimeSec: 9, availableTimeSec: 9, processedUnits: 2 });
    expect(result.personnel).toMatchObject({ totalBusyPersonSec: 18, totalAvailablePersonSec: 18,
      personnelIdlePct: 0, stationIdlePct: 0 });
  });

  it.each([1, 4, 6, 7, 9, 12, 17, 22])('preserves line material including blocked/unfinished units at H=%s', (horizon) => {
    const sheet = model([2, 5], 4, horizon); sheet.edges[1]!.bufferCapacity = 1;
    const result = run(sheet);
    const count = (type: string) => result.trace.filter((t) => t.type === type).length;
    const processing = count('process_start') - count('process_end');
    const blocked = count('blocked') - count('released');
    const inEdges = Object.values(result.remainingByEdge).reduce((sum, n) => sum + n, 0);
    expect(result.simulation.rawOutput + processing + blocked + inEdges).toBe(4);
    expect(result.remainingByEdge['edge1']).toBeLessThanOrEqual(1);
    for (const station of result.stationMetrics) expect(station.busyTimeSec).toBeLessThanOrEqual(station.availableTimeSec);
  });

  it('blocking waiting contributes to NVA without inflating useful service', () => {
    const sheet = model([2, 5], 4, 25); sheet.edges[1]!.bufferCapacity = 1;
    const result = run(sheet);
    expect(result.simulation).toMatchObject({ vaTimeSec: 28, nvaTimeSec: 30, completed: true });
    expect(result.trace.filter((t) => t.type === 'blocked').map((t) => t.timeSec)).toEqual([6, 9]);
    expect(result.trace.filter((t) => t.type === 'released').map((t) => t.timeSec)).toEqual([7, 12]);
  });

  it('supports own prototype-looking source/edge/operation IDs and explicit initial WIP', () => {
    const sheet = model([1], 0, 3);
    sheet.nodes[0]!.id = '__proto__'; sheet.nodes[1]!.id = 'constructor'; sheet.nodes[2]!.id = 'toString';
    wire(sheet, [['__proto__', 'constructor'], ['constructor', 'toString']]);
    sheet.edges[0]!.id = '__proto__';
    // IDs must be unique across nodes and edges, so use a separate prototype name for the WIP edge.
    sheet.nodes[0]!.id = 'warehouse'; sheet.edges[0]!.from = 'warehouse';
    sheet.shiftConfig.initialWipByEdge = Object.fromEntries([['__proto__', 2]]);
    const result = run(sheet, { sourceUnitsById: Object.fromEntries([['warehouse', 0]]) });
    expect(result.outputs.map((o) => o.timeSec)).toEqual([1, 2]);
    expect(Object.hasOwn(result.remainingByEdge, '__proto__')).toBe(true);
    expect(result.remainingByEdge['__proto__']).toBe(0);
  });

  it.each(['__proto__', 'constructor', 'toString'])('uses only own supply quantities for %s', (id) => {
    const sheet = model([1], 0, 3);
    sheet.nodes[0]!.id = id; sheet.edges[0]!.from = id;
    const graph = graphFor(sheet);
    const own = Object.fromEntries([[id, 2]]);
    expect(runDiscreteSimulation(graph, sheet, { sourceUnitsById: own }).simulation.rawOutput).toBe(2);
    const inherited = Object.create(own) as Record<string, number>;
    expect(() => runDiscreteSimulation(graph, sheet, { sourceUnitsById: inherited })).toThrow(SimulationInputError);
  });

  it('does not create WIP from inherited numeric properties', () => {
    const sheet = model([1], 0, 3);
    sheet.shiftConfig.initialWipByEdge = Object.create({ edge0: 2 }) as Record<string, number>;
    expect(run(sheet).simulation).toMatchObject({ rawOutput: 0, completed: true });
  });

  it.each(['supply', 'supply plus WIP'] as const)('rejects %s over budget in preflight', (kind) => {
    const sheet = model([0], kind === 'supply' ? 100_001 : 100_000, 1);
    if (kind !== 'supply') sheet.shiftConfig.initialWipByEdge = { edge0: 1 };
    limitError(() => prepareSimulation(graphFor(sheet), sheet, {}));
  });

  it('fails closed when an AND fork exceeds the concurrent material budget', () => {
    const sheet = model([1, 1], 50_001, 1);
    wire(sheet, [['source', 'op0'], ['source', 'op1'], ['op0', 'output'], ['op1', 'output']]);
    limitError(() => run(sheet));
  });

  it('runs a zero-time finite fork/join to completion without mutating frozen inputs', () => {
    const sheet = model([0, 0, 0], 3, 1);
    wire(sheet, [['source', 'op0'], ['source', 'op1'], ['op0', 'op2'], ['op1', 'op2'], ['op2', 'output']]);
    const graph = graphFor(sheet); freeze(sheet); freeze(graph);
    const first = runDiscreteSimulation(graph, sheet);
    expect(first.outputs.map((o) => o.timeSec)).toEqual([0, 0, 0]);
    expect(first.simulation).toMatchObject({ completed: true, vaTimeSec: 0, nvaTimeSec: 0 });
    expect(runDiscreteSimulation(graph, sheet)).toEqual(first);
  });

  it('preserves finite-cohort invariants on 100 seeded layered AND DAGs', () => {
    let seed = 20261128;
    const integer = (max: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % max; };
    for (let sample = 0; sample < 100; sample++) {
      const supply = 1 + integer(5), sheet = model([], supply, 1000);
      const pairs: Array<[string, string]> = [];
      let previous = ['source'];
      let durationSum = 0;
      for (let layer = 0; layer < 3; layer++) {
        const current = Array.from({ length: layer === 2 ? 1 : 1 + integer(3) }, (_, i) => `layer${layer}_${i}`);
        for (const id of current) {
          const duration = integer(8); durationSum += duration;
          sheet.nodes.splice(sheet.nodes.length - 1, 0, node(id, duration,
            { executionMode: 'parallel_independent', staff: 1 + integer(3) }));
          for (const from of previous) pairs.push([from, id]);
        }
        previous = current;
      }
      pairs.push([previous[0]!, 'output']); wire(sheet, pairs);
      const first = run(sheet);
      expect(first.simulation, `sample ${sample}`).toMatchObject({ completed: true, rawOutput: supply,
        goodOutput: supply, defectUnits: 0, reworkUnits: 0, vaTimeSec: durationSum * supply });
      expect(Object.values(first.remainingByEdge).every((n) => n === 0)).toBe(true);
      for (const row of first.stationMetrics) {
        expect(row.processedUnits).toBe(supply);
        expect(row.busyTimeSec).toBeLessThanOrEqual(row.availableTimeSec);
      }
      for (const edge of sheet.edges) {
        const arrivals = first.trace.filter((t) => t.entityId === edge.id && t.type === 'transport_arrive')
          .reduce((sum, t) => sum + t.quantity!, 0);
        expect(arrivals).toBe(supply);
      }
      sheet.nodes.reverse(); sheet.edges.reverse();
      expect(run(sheet)).toEqual(first);
    }
  });
});
