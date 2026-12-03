/// <reference types="node" />
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createEmptySheet } from '../../data/defaultConfigs';
import type { EdgeBufferHistory, EdgeBufferState, ProcessNode, ProcessSheet, SimulationResult } from '../../types/domain';
import { analyzeSheet } from '../analysis';
import { createBufferHistoryRecorder, edgeBuffersAt } from '../bufferHistory';
import * as bufferHistoryModule from '../bufferHistory';
import { buildSimulationResult } from '../simulationResults';
import { executeSimulation } from '../simulationRuntime';
import { prepareSimulation } from '../simulationPreflight';
import { runDiscreteSimulation } from '../simulator';
import { validateAndNormalizeSheet } from '../validator';
import serialFixture from './fixtures/serial_and_branching.fixture.json';
import batchFixture from './fixtures/bottleneck_and_batch.fixture.json';
import { currentFixtureSheet } from './fixtureMigration';

function node(id: string, duration: number, extra: Partial<ProcessNode> = {}): ProcessNode {
  return { id, title: id, kind: 'operation', x: 0, y: 0, timeValue: duration,
    timeUnit: 'сек', staff: 1, overheadRub: 0, locked: false, ...extra };
}
function model(units = 3, horizon = 16): ProcessSheet {
  const sheet = createEmptySheet('buffer-history');
  sheet.nodes = [node('source', 0, { kind: 'warehouse', staff: 0, stockQty: units }),
    node('op', 5), node('output', 0, { kind: 'output', staff: 0 })];
  sheet.edges = [['source', 'op'], ['op', 'output']].map(([from, to], index) => ({
    id: `e${index}`, from: from!, to: to!, method: 'Вручную', timeValue: 0,
    timeUnit: 'сек', batchSize: 1, costRub: 0,
  }));
  sheet.shiftConfig.durationMin = horizon / 60;
  sheet.shiftConfig.controlMarkMinutes = [];
  return sheet;
}
function run(sheet: ProcessSheet) {
  const validation = validateAndNormalizeSheet(sheet);
  expect(validation.errors).toEqual([]);
  return runDiscreteSimulation(validation.normalizedGraph, sheet);
}
function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
function withoutHistory(simulation: SimulationResult): Omit<SimulationResult, 'edgeBufferHistory'> {
  const { edgeBufferHistory: _history, ...numeric } = simulation;
  return numeric;
}
function available(result: ReturnType<typeof run>): Extract<EdgeBufferHistory, { status: 'available' }> {
  const history = result.simulation.edgeBufferHistory;
  expect(history?.status).toBe('available');
  if (history?.status !== 'available') throw new Error('A complete model history is required');
  return history;
}
const state = (edgeId: string, readyQty = 0, inTransitQty = 0, receivedQty = 0): EdgeBufferState =>
  ({ edgeId, readyQty, inTransitQty, receivedQty });

describe('DES buffer history integration', () => {
  it.each([
    { name: 'serial and branching', fixture: serialFixture, expected: '1ad41063c6e11897d1d039c6e79a98843601bb0b7740c62986db5efed6184876' },
    { name: 'bottleneck and batch', fixture: batchFixture, expected: 'cba9ff3e5943704268a87f8fda9341a0ae7134460e44a6f4b8f8be3b312ecf12' },
  ])('preserves the complete 2.0 numeric baseline for $name', ({ fixture, expected }) => {
    const { calculationMetadata: _metadata, ...baseline } = analyzeSheet(currentFixtureSheet(fixture.inputSheet as ProcessSheet));
    expect(digest({ ...baseline, simulation: baseline.simulation ? withoutHistory(baseline.simulation) : null })).toBe(expected);
    expect(_metadata).toMatchObject({ engineVersion: '2.2.0-provisional', schemaVersion: 3 });
  });
  it('records post-mutation edge states without changing the baseline trace or aggregates', () => {
    const sheet = model();
    sheet.edges[0]!.timeValue = 2; sheet.edges[1]!.timeValue = 3;
    const result = run(sheet);
    expect(digest({ ...result, simulation: withoutHistory(result.simulation) }))
      .toBe('3f14aae7ee5ba6f0d67a31e8ce41acda85530f052bf70f2b801ee95527c66a56');
    expect(result.simulation.edgeBufferHistory).toMatchObject({ timelineVersion: 1, source: 'simulation', status: 'available' });
  });
  it('records exact ready/transit/received post-states through a horizon-crossing trip', () => {
    const sheet = model(2, 12);
    sheet.edges[0]!.timeValue = 2; sheet.edges[1]!.timeValue = 3;
    const result = run(sheet), history = available(result);
    expect(history.initial).toEqual([state('e0'), state('e1')]);
    expect(history.changes.map(change => [change.timeSec, change.edgeId, change.readyQty, change.inTransitQty, change.receivedQty, change.cause]))
      .toEqual([
        [0, 'e0', 1, 0, 0, 'release'], [0, 'e0', 2, 0, 0, 'release'],
        [0, 'e0', 1, 1, 0, 'transport_start'], [2, 'e0', 1, 0, 1, 'transport_arrive'],
        [2, 'e0', 0, 1, 1, 'transport_start'], [2, 'e0', 0, 1, 0, 'station_start'],
        [4, 'e0', 0, 0, 1, 'transport_arrive'], [7, 'e1', 1, 0, 0, 'release'],
        [7, 'e1', 0, 1, 0, 'transport_start'], [7, 'e0', 0, 0, 0, 'station_start'],
        [10, 'e1', 0, 0, 0, 'transport_arrive'], [12, 'e1', 1, 0, 0, 'release'],
        [12, 'e1', 0, 1, 0, 'transport_start'],
      ]);
    expect(history.final).toEqual([state('e0'), state('e1', 0, 1)]);
    expect(edgeBuffersAt(history, 12, 12)).toEqual(history.final);
    expect(result.outputs.map(output => output.timeSec)).toEqual([10]);
  });
  it('provides full zero states and no changes for explicitly zero supply', () => {
    const history = available(run(model(0)));
    expect(history).toEqual({ timelineVersion: 1, source: 'simulation', status: 'available',
      initial: [state('e0'), state('e1')], final: [state('e0'), state('e1')], changes: [] });
  });
  it('captures initial WIP before wake while output WIP has already exited at t=0', () => {
    const sheet = model(0, 1); sheet.shiftConfig.initialWipByEdge = { e0: 2, e1: 3 };
    const before = structuredClone(sheet), result = run(sheet), history = available(result);
    expect(history.initial).toEqual([state('e0', 0, 0, 2), state('e1')]);
    expect(history.changes).toEqual([{ ...state('e0', 0, 0, 1), timeSec: 0, observationSequence: 0, cause: 'station_start' }]);
    expect(history.final).toEqual([state('e0', 0, 0, 1), state('e1')]);
    expect(result.outputs.map(output => output.timeSec)).toEqual([0, 0, 0]);
    expect(sheet).toEqual(before);
  });
  it('retains an incomplete batch as ready while downstream work consumes only received units', () => {
    const sheet = model(3, 1); sheet.edges[0]!.batchSize = 2;
    const result = run(sheet), history = available(result);
    expect(history.final).toEqual([state('e0', 1, 0, 1), state('e1')]);
    expect(edgeBuffersAt(history, 0, 1)).toEqual(history.final);
    expect(result.simulation.rawOutput).toBe(0);
  });
  it('keeps blocked finished work in its station slot until an actual release', () => {
    const sheet = model(3, 3); sheet.nodes[1]!.timeValue = 1;
    sheet.edges.forEach(edge => { edge.bufferCapacity = 1; }); sheet.edges[1]!.timeValue = 10;
    const result = run(sheet), history = available(result);
    expect(history.final).toEqual([state('e0', 0, 0, 1), state('e1', 0, 1)]);
    expect(history.changes.filter(change => change.edgeId === 'e1' && change.cause === 'release').map(change => change.timeSec)).toEqual([1]);
    expect(result.trace.filter(event => event.type === 'blocked').map(event => event.timeSec)).toEqual([2]);
    expect(result.stationMetrics[0]!.processedUnits).toBe(2);
  });
  it('records all zero-time transitions at t=0 and exactly at the horizon', () => {
    const sheet = model(2, 5), history = available(run(sheet));
    expect(edgeBuffersAt(history, 0, 5)).toEqual([state('e0', 0, 0, 1), state('e1')]);
    expect(history.changes.filter(change => change.timeSec === 5).map(change => change.cause))
      .toEqual(['release', 'transport_start', 'station_start', 'transport_arrive']);
    expect(edgeBuffersAt(history, 5, 5)).toEqual([state('e0'), state('e1')]);
  });
  it.each(['fork-and', 'multiple-warehouses', 'shared-logist'] as const)('preserves local accounting and deterministic serialized order for %s', scenario => {
    const sheet = model(2, 20);
    let pairs: string[][];
    if (scenario === 'multiple-warehouses') {
      sheet.nodes.splice(1, 0, node('source2', 0, { kind: 'warehouse', staff: 0, stockQty: 3 }));
      pairs = [['source', 'op'], ['source2', 'op'], ['op', 'output']];
    } else {
      sheet.nodes = [sheet.nodes[0]!, node('left', 4), node('right', 7), node('join', 3), sheet.nodes.at(-1)!];
      pairs = [['source', 'left'], ['source', 'right'], ['left', 'join'], ['right', 'join'], ['join', 'output']];
    }
    sheet.edges = pairs.map(([from, to], index) => ({ ...sheet.edges[0]!, id: `e${index}`, from: from!, to: to!,
      method: scenario === 'shared-logist' && index < 2 ? 'Тележка' : 'Вручную', timeValue: scenario === 'shared-logist' && index < 2 ? 2 : 0 }));
    const result = run(sheet), history = available(result);
    const previous = new Map(history.initial.map(state => [state.edgeId, state]));
    const occupancy = (state: EdgeBufferState) => state.readyQty + state.inTransitQty + state.receivedQty;
    history.changes.forEach((change, index) => {
      expect(change.observationSequence).toBe(index);
      expect(change.timeSec).toBeGreaterThanOrEqual(history.changes[index - 1]?.timeSec ?? 0);
      const old = previous.get(change.edgeId)!, edge = sheet.edges.find(edge => edge.id === change.edgeId)!;
      const difference = change.cause === 'release' ? 1 : change.cause === 'station_start' ? -1
        : change.cause === 'transport_arrive' && edge.to === 'output' ? -old.inTransitQty : 0;
      expect(occupancy(change) - occupancy(old)).toBe(difference);
      for (const quantity of [change.readyQty, change.inTransitQty, change.receivedQty]) {
        expect(Number.isSafeInteger(quantity) && quantity >= 0).toBe(true);
      }
      previous.set(change.edgeId, change);
    });
    expect(Object.fromEntries(history.final.map(state => [state.edgeId, occupancy(state)]))).toEqual(result.remainingByEdge);
    const reordered = structuredClone(sheet); reordered.nodes.reverse(); reordered.edges.reverse();
    expect(run(reordered)).toEqual(result);
  });
  it('adds one history-limit warning while retaining exact final buffers and every DES aggregate', () => {
    const sheet = model(0), graph = validateAndNormalizeSheet(sheet).normalizedGraph;
    const settings = prepareSimulation(graph, sheet, {}), runtime = executeSimulation(settings);
    const baseline = buildSimulationResult(settings, sheet, runtime), final = runtime.edgeBufferHistory.final;
    const recorder = createBufferHistoryRecorder(final);
    for (let index = 0; index < 200_001; index++) recorder.record(state('e0', index + 1), 0, 'release');
    const limited = buildSimulationResult(settings, sheet, { ...runtime, edgeBufferHistory: recorder.finish(final) });
    expect(limited.simulation.edgeBufferHistory).toEqual({ timelineVersion: 1, source: 'simulation', status: 'limit_exceeded', final });
    const warnings = limited.diagnostics.filter(diagnostic => diagnostic.code === 'BUFFER_HISTORY_LIMIT_EXCEEDED');
    expect(warnings).toEqual([{ code: 'BUFFER_HISTORY_LIMIT_EXCEEDED', severity: 'warning', entityIds: [],
      fieldPath: 'simulation.edgeBufferHistory', messageRu: 'История очередей не записана: превышен лимит 200 000 изменений. Итоговое состояние буферов доступно.' }]);
    expect({ ...limited, simulation: withoutHistory(limited.simulation), diagnostics: limited.diagnostics.filter(diagnostic => diagnostic.code !== 'BUFFER_HISTORY_LIMIT_EXCEEDED') })
      .toEqual({ ...baseline, simulation: withoutHistory(baseline.simulation) });
  });
  it('continues the real DES when its first release exceeds a primed 200000-change recorder', () => {
    const sheet = model(2, 12);
    sheet.edges[0]!.timeValue = 2; sheet.edges[1]!.timeValue = 3;
    const baseline = run(sheet), createRecorder = bufferHistoryModule.createBufferHistoryRecorder;
    let firstMutation: { state: EdgeBufferState; timeSec: number; cause: string; status: string } | undefined;
    const factory = vi.spyOn(bufferHistoryModule, 'createBufferHistoryRecorder').mockImplementation(initial => {
      const recorder = createRecorder(initial);
      for (let index = 0; index < 200_000; index++) recorder.record(state('e0', index + 1), 0, 'release');
      const primed = recorder.finish(initial);
      expect(primed.status).toBe('available');
      if (primed.status !== 'available') throw new Error('The exact cap must remain available');
      expect(primed.changes).toHaveLength(200_000);
      return { finish: recorder.finish, record(next, timeSec, cause) {
        recorder.record(next, timeSec, cause);
        if (!firstMutation) firstMutation = { state: { ...next }, timeSec, cause, status: recorder.finish([next]).status };
      } };
    });
    let result: ReturnType<typeof run>;
    try { result = run(sheet); } finally { factory.mockRestore(); }
    expect(firstMutation).toEqual({ state: state('e0', 1), timeSec: 0, cause: 'release', status: 'limit_exceeded' });
    const history = result.simulation.edgeBufferHistory!;
    expect(history).toEqual({ timelineVersion: 1, source: 'simulation', status: 'limit_exceeded', final: available(baseline).final });
    expect(Object.hasOwn(history, 'initial')).toBe(false);
    expect(Object.hasOwn(history, 'changes')).toBe(false);
    expect(Object.fromEntries(history.final.map(value => [value.edgeId, value.readyQty + value.inTransitQty + value.receivedQty])))
      .toEqual(result.remainingByEdge);
    expect(history.final).toEqual([state('e0'), state('e1', 0, 1)]);
    expect(result.trace).toEqual(baseline.trace);
    expect(result.diagnostics.filter(diagnostic => diagnostic.code === 'BUFFER_HISTORY_LIMIT_EXCEEDED')).toHaveLength(1);
    expect({ ...result, simulation: withoutHistory(result.simulation), diagnostics: result.diagnostics.filter(diagnostic => diagnostic.code !== 'BUFFER_HISTORY_LIMIT_EXCEEDED') })
      .toEqual({ ...baseline, simulation: withoutHistory(baseline.simulation) });
  });
});
