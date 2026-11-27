import { createEmptySheet } from '../data/defaultConfigs';
import type { NormalizedGraph, ProcessSheet } from '../types/domain';
import { prepareSimulation, rejectSimulation } from './simulationPreflight';
import { buildSimulationResult } from './simulationResults';
import { executeSimulation } from './simulationRuntime';
import type { FiniteSimulationOptions, SimulationRun } from './simulationTypes';

export { createEventQueue } from './eventQueue';
export { SimulationInputError } from './simulationPreflight';
export type { FiniteSimulationOptions, OutputRecord, SimulationRun, SimulationTraceRecord } from './simulationTypes';

/** Simulates only explicitly supplied finite material; target output never creates stock. */
export function runFiniteSimulation(graph: NormalizedGraph, sheet: ProcessSheet, options: FiniteSimulationOptions): SimulationRun {
  return runDiscreteSimulation(graph, sheet, options);
}

/** Uses explicit options or finite warehouse stock from the corresponding sheet. */
export function runDiscreteSimulation(graph: NormalizedGraph, sheet: ProcessSheet,
  options: Partial<FiniteSimulationOptions> = {}): SimulationRun {
  const settings = prepareSimulation(graph, sheet, options);
  return buildSimulationResult(settings, sheet, executeSimulation(settings));
}

/** Limited legacy test adapter; shares the full DES runtime and accounting. */
export function simulateLinearFlow(graph: NormalizedGraph, options: { inputUnits: number; horizonSec: number }) {
  const incoming = new Map<string, number>(), outgoing = new Map<string, number>();
  for (const edge of graph.edges) {
    incoming.set(edge.to, (incoming.get(edge.to) ?? 0) + 1);
    outgoing.set(edge.from, (outgoing.get(edge.from) ?? 0) + 1);
  }
  if (graph.sourceIds.length !== 1 || graph.outputIds.length !== 1
    || graph.edges.some((e) => e.batchSize !== 1 || e.bufferCapacity !== null || e.requiresSharedLogist)
    || graph.stations.some((s) => s.executionMode === 'parallel_split' || (incoming.get(s.id) ?? 0) > 1 || (outgoing.get(s.id) ?? 0) > 1)) {
    rejectSimulation('Линейный адаптер допускает только простую цепочку без партий, буферов и общего логиста.');
  }
  const sheet = createEmptySheet('linear-adapter');
  sheet.shiftConfig.durationMin = options.horizonSec / 60;
  sheet.shiftConfig.controlMarkMinutes = [];
  sheet.nodes = graph.stations.map((s) => ({ id: s.id, kind: s.kind === 'zone' ? 'operation' : s.kind,
    title: s.title, x: 0, y: 0, timeValue: s.durationSec, timeUnit: s.durationSec === null ? null : 'сек',
    staff: s.kind === 'warehouse' || s.kind === 'output' ? 0 : s.staff, overheadRub: 0, locked: false,
    executionMode: s.executionMode, elapsedCycleSec: s.elapsedCycleSec && s.elapsedCycleSec > 0 ? s.elapsedCycleSec : undefined,
    ...(s.kind === 'warehouse' ? { stockQty: options.inputUnits } : {}) }));
  sheet.edges = graph.edges.map((e) => ({ id: e.id, from: e.from, to: e.to, method: e.method,
    timeValue: e.transportTimeSec, timeUnit: e.transportTimeSec === null ? null : 'сек', batchSize: 1, costRub: 0 }));
  // The adapter input may encode passive duration as null or zero. Canonicalize only
  // those nonproductive fields; the original normalized graph remains unchanged.
  const normalized = { ...graph, stations: graph.stations.map((s) => s.kind === 'warehouse' || s.kind === 'output'
    ? { ...s, staff: 0, durationSec: 0, elapsedCycleSec: 0 } : s) };
  const result = runDiscreteSimulation(normalized, sheet, { horizonSec: options.horizonSec });
  const leadTimes = result.outputs.map((output) => output.leadTimeSec);
  return {
    completed: result.simulation.completed, inputUnits: options.inputUnits, horizonSec: options.horizonSec,
    rawOutput: result.simulation.rawOutput, firstRawOutputLeadTimeSec: result.simulation.firstRawOutputLeadTimeSec,
    meanRawLeadTimeSec: leadTimes.length ? leadTimes.reduce((sum, value) => sum + value, 0) / leadTimes.length : null,
    outputLeadTimesSec: leadTimes,
    stationBusyTimeSec: Object.fromEntries(result.stationMetrics.map((s) => [s.stationId, s.busyTimeSec])),
    stationAvailableTimeSec: Object.fromEntries(result.stationMetrics.map((s) => [s.stationId, s.availableTimeSec])),
    vaTimeSec: result.simulation.vaTimeSec, nvaTimeSec: result.simulation.nvaTimeSec,
    modelStatus: 'PROVISIONAL' as const,
  };
}
