import { describe, expect, it } from 'vitest';

type QueueEvent = { timeSec: number; eventSequence: number; entityId: string; type: string };
type SimulationModule = {
  createEventQueue: () => { push(event: QueueEvent): void; pop(): QueueEvent | undefined };
  simulateLinearFlow: (graph: unknown, options: { inputUnits: number; horizonSec: number }) => {
    completed: boolean;
    inputUnits: number;
    horizonSec: number;
    rawOutput: number;
    firstRawOutputLeadTimeSec: number | null;
    meanRawLeadTimeSec: number | null;
    outputLeadTimesSec: number[];
    stationBusyTimeSec: Record<string, number>;
    stationAvailableTimeSec: Record<string, number>;
    vaTimeSec: number;
    nvaTimeSec: number;
    modelStatus: 'PROVISIONAL';
  };
};

async function loadSimulator(): Promise<SimulationModule | null> {
  const module = await import('../simulator').catch(() => null);
  return module as SimulationModule | null;
}

function station(id: string, kind: string, options: Record<string, unknown> = {}) {
  const durationSec = options.durationSec ?? (kind === 'warehouse' || kind === 'output' ? null : 5);
  return {
    id, kind, title: id, code: id, isGroup: false, isOtk: false, locked: false,
    staff: 1, executionMode: 'serial', durationSec, elapsedCycleSec: durationSec,
    cycleTimeSource: 'steps_sum', stepIds: [], overheadRub: 0, tableCostRub: 0,
    equipmentCostRub: 0, areaSqm: 0, ...options,
  };
}

function edge(id: string, from: string, to: string, options: Record<string, unknown> = {}) {
  return {
    id, from, to, method: 'Вручную', transportTimeSec: 0, batchSize: 1,
    bufferCapacity: null, requiresSharedLogist: false, costRub: 0, ...options,
  };
}

function lineGraph(operation: Record<string, unknown> = {}, transportTimes: [number, number] = [0, 0]) {
  return {
    stations: [station('warehouse', 'warehouse'), station('operation', 'operation', operation), station('output', 'output')],
    edges: [
      edge('in', 'warehouse', 'operation', { transportTimeSec: transportTimes[0] }),
      edge('out', 'operation', 'output', { transportTimeSec: transportTimes[1] }),
    ],
    sourceIds: ['warehouse'], outputIds: ['output'], excludedRefNodeIds: [],
    topologicalOrder: ['warehouse', 'operation', 'output'],
  };
}

describe('deterministic event queue', () => {
  it('orders events by time, sequence, then stable entity id', async () => {
    const simulator = await loadSimulator();
    expect(simulator).not.toBeNull();
    const queue = simulator!.createEventQueue();
    queue.push({ timeSec: 3, eventSequence: 2, entityId: 'z', type: 'test' });
    queue.push({ timeSec: 3, eventSequence: 1, entityId: 'z', type: 'test' });
    queue.push({ timeSec: 1, eventSequence: 5, entityId: 'z', type: 'test' });
    queue.push({ timeSec: 3, eventSequence: 2, entityId: 'a', type: 'test' });

    expect([queue.pop()?.entityId, queue.pop()?.eventSequence, queue.pop()?.entityId, queue.pop()?.entityId])
      .toEqual(['z', 1, 'a', 'z']);
    expect(queue.pop()).toBeUndefined();
  });
});

describe('simulateLinearFlow', () => {
  it('simulates processing and transfer time and excludes output beyond the horizon', async () => {
    const simulator = await loadSimulator();
    expect(simulator).not.toBeNull();
    const result = simulator!.simulateLinearFlow(lineGraph({}, [2, 3]), { inputUnits: 3, horizonSec: 16 });

    expect(result).toMatchObject({
      completed: false, inputUnits: 3, horizonSec: 16, rawOutput: 2,
      firstRawOutputLeadTimeSec: 10, meanRawLeadTimeSec: 12.5,
      stationBusyTimeSec: { operation: 14 }, stationAvailableTimeSec: { operation: 16 },
      // Observed component-time is 10 + 15 + 16; subtract 14 service seconds.
      vaTimeSec: 14, nvaTimeSec: 27, modelStatus: 'PROVISIONAL',
    });
    expect(result.outputLeadTimesSec).toEqual([10, 15]);
  });

  it('uses parallel independent staff slots without dividing operation duration', async () => {
    const simulator = await loadSimulator();
    expect(simulator).not.toBeNull();
    const graph = lineGraph({ staff: 2, executionMode: 'parallel_independent' });
    const result = simulator!.simulateLinearFlow(graph, { inputUnits: 4, horizonSec: 12 });

    expect(result.rawOutput).toBe(4);
    expect(result.outputLeadTimesSec).toEqual([5, 5, 10, 10]);
    expect(result.stationBusyTimeSec.operation).toBe(20);
    expect(result.stationAvailableTimeSec.operation).toBe(24);
  });

  it('returns the same output and event history for identical input', async () => {
    const simulator = await loadSimulator();
    expect(simulator).not.toBeNull();
    const graph = lineGraph({ staff: 2, executionMode: 'parallel_independent' }, [1, 1]);
    const options = { inputUnits: 5, horizonSec: 30 };

    expect(simulator!.simulateLinearFlow(graph, options)).toEqual(simulator!.simulateLinearFlow(graph, options));
  });

  it.each([
    ['branching', (graph: ReturnType<typeof lineGraph>) => graph.edges.push(edge('branch', 'warehouse', 'output'))],
    ['batch transfer', (graph: ReturnType<typeof lineGraph>) => Object.assign(graph.edges[0]!, { batchSize: 2 })],
    ['bounded buffer', (graph: ReturnType<typeof lineGraph>) => Object.assign(graph.edges[0]!, { bufferCapacity: 4 })],
    ['shared logist', (graph: ReturnType<typeof lineGraph>) => Object.assign(graph.edges[0]!, { requiresSharedLogist: true })],
    ['parallel split', (graph: ReturnType<typeof lineGraph>) => Object.assign(graph.stations[1]!, { executionMode: 'parallel_split' })],
  ])('refuses unsupported %s simulation without a partial result', async (_label, mutate) => {
    const simulator = await loadSimulator();
    expect(simulator).not.toBeNull();
    const graph = lineGraph();
    mutate(graph);

    expect(() => simulator!.simulateLinearFlow(graph, { inputUnits: 1, horizonSec: 10 })).toThrow();
  });

  it('rejects invalid input quantities and horizons', async () => {
    const simulator = await loadSimulator();
    expect(simulator).not.toBeNull();
    const graph = lineGraph();

    expect(() => simulator!.simulateLinearFlow(graph, { inputUnits: -1, horizonSec: 10 })).toThrow();
    expect(() => simulator!.simulateLinearFlow(graph, { inputUnits: 1.5, horizonSec: 10 })).toThrow();
    expect(() => simulator!.simulateLinearFlow(graph, { inputUnits: 1, horizonSec: Number.NaN })).toThrow();
  });
});
