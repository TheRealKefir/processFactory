import type { EdgeBufferChange, EdgeBufferState, NormalizedEdge, NormalizedStation } from '../types/domain';
import { createBufferHistoryRecorder } from './bufferHistory';
import { compareEventKeys, createEventQueue, type EventKey } from './eventQueue';
import { compareIds } from './graphValidation';
import { MAX_COMPONENTS, MAX_EVENTS, rejectSimulation } from './simulationPreflight';
import type { RuntimeResult, ServiceInterval, SimulationSettings, SimulationTraceRecord } from './simulationTypes';

// An event cap alone does not bound the full-graph scans performed by wake().
// Counting inspected entities keeps refusal deterministic across machines.
const MAX_RUNTIME_WORK = 500_000;

/** Head-index FIFO avoids quadratic shifts for large finite cohorts. */
class Fifo<T> {
  private items: T[] = [];
  private head = 0;
  get length(): number { return this.items.length - this.head; }
  at(index: number): T | undefined { return this.items[this.head + index]; }
  push(value: T): void { this.items.push(value); }
  shift(): T {
    const value = this.items[this.head++]!;
    if (this.head > 1024 && this.head * 2 > this.items.length) {
      this.items = this.items.slice(this.head);
      this.head = 0;
    }
    return value;
  }
}

interface Unit { id: string; enteredAtSec: number; waitingSince: number | null }
interface ReadyUnit { unit: Unit; timeSec: number; eventSequence: number }
interface EdgeState {
  edge: NormalizedEdge;
  ready: Fifo<ReadyUnit>;
  received: Fifo<Unit>;
  inTransit: number;
}
interface Slot {
  station: NormalizedStation;
  index: number;
  unit: Unit | null;
  finishedAt: number | null;
  finishedSequence: number;
  blocked: boolean;
}
interface Event extends EventKey {
  payload: { type: 'process_end'; slot: Slot }
    | { type: 'transport_arrive'; edge: EdgeState; units: Unit[]; logist: number | null };
}

/** Executes one finite material cohort. All mutation is confined to this runtime. */
export function executeSimulation(settings: SimulationSettings): RuntimeResult {
  const { graph, horizonSec } = settings;
  const queue = createEventQueue<Event>();
  const active = new Map<string, Unit>();
  const edges = new Map<string, EdgeState>([...graph.edges].sort((a, b) => compareIds(a.id, b.id))
    .map((edge) => [edge.id, { edge, ready: new Fifo(), received: new Fifo(), inTransit: 0 }]));
  const incoming = new Map(graph.stations.map((station) => [station.id, [] as EdgeState[]]));
  const outgoing = new Map(graph.stations.map((station) => [station.id, [] as EdgeState[]]));
  for (const state of edges.values()) {
    incoming.get(state.edge.to)!.push(state);
    outgoing.get(state.edge.from)!.push(state);
  }
  const outputs: RuntimeResult['outputs'] = [];
  const trace: SimulationTraceRecord[] = [];
  const serviceByStation = new Map<string, ServiceInterval[]>();
  const processedByStation = new Map<string, number>();
  const logistIntervals: ServiceInterval[] = [];
  const logists = Array.from({ length: settings.logistCapacity }, () => false);
  const slots: Slot[] = [];
  const sources = new Map<string, Fifo<Unit>>();
  let bufferHistory: ReturnType<typeof createBufferHistoryRecorder>;
  let sequence = 0, unitSequence = 0, eventCount = 0, now = 0, nvaTimeSec = 0, runtimeWork = 0;

  function accountWork(count: number): void {
    runtimeWork += count;
    if (runtimeWork > MAX_RUNTIME_WORK) rejectSimulation('Превышен лимит вычислительной работы симуляции.', '', [], 'SIMULATION_LIMIT_EXCEEDED');
  }

  function nextSequence(): number { return sequence++; }
  function record(entityId: string, type: SimulationTraceRecord['type'], details: Partial<SimulationTraceRecord> = {}): void {
    if (trace.length >= MAX_EVENTS) rejectSimulation('Превышен лимит истории симуляции.', '', [], 'SIMULATION_LIMIT_EXCEEDED');
    trace.push({ ...details, timeSec: now, eventSequence: nextSequence(), entityId, type });
  }
  function makeUnit(enteredAtSec: number, waiting = true): Unit {
    if (active.size >= MAX_COMPONENTS) rejectSimulation('Превышен лимит одновременных компонентов.', '', [], 'SIMULATION_LIMIT_EXCEEDED');
    const unit: Unit = { id: `unit_${unitSequence++}`, enteredAtSec, waitingSince: waiting ? now : null };
    active.set(unit.id, unit);
    return unit;
  }
  function settleWaiting(unit: Unit): void {
    if (unit.waitingSince !== null) nvaTimeSec += now - unit.waitingSince;
    unit.waitingSince = null;
  }
  function retire(unit: Unit): void { settleWaiting(unit); active.delete(unit.id); }
  function schedule(timeSec: number, entityId: string, payload: Event['payload']): void {
    if (!Number.isFinite(timeSec)) rejectSimulation('Переполнение времени события.', '', [entityId], 'SIMULATION_LIMIT_EXCEEDED');
    queue.push({ timeSec, eventSequence: nextSequence(), entityId, payload });
  }
  function occupancy(state: EdgeState): number { return state.ready.length + state.received.length + state.inTransit; }
  function bufferState(state: EdgeState): EdgeBufferState {
    return { edgeId: state.edge.id, readyQty: state.ready.length, inTransitQty: state.inTransit, receivedQty: state.received.length };
  }
  function observe(state: EdgeState, cause: EdgeBufferChange['cause']): void {
    bufferHistory.record(bufferState(state), now, cause);
  }
  function hasRoom(stationId: string): boolean {
    accountWork(outgoing.get(stationId)!.length);
    return outgoing.get(stationId)!.every((state) => state.edge.bufferCapacity === null || occupancy(state) < state.edge.bufferCapacity);
  }
  function release(stationId: string, unit: Unit): void {
    const enteredAtSec = unit.enteredAtSec;
    retire(unit);
    accountWork(outgoing.get(stationId)!.length);
    for (const state of outgoing.get(stationId)!) {
      state.ready.push({ unit: makeUnit(enteredAtSec), timeSec: now, eventSequence: nextSequence() });
      observe(state, 'release');
    }
  }

  for (const station of [...graph.stations].sort((a, b) => compareIds(a.id, b.id))) {
    if (station.kind === 'warehouse') {
      const units = new Fifo<Unit>();
      for (let i = 0; i < settings.sourceUnits.get(station.id)!; i++) units.push(makeUnit(0));
      sources.set(station.id, units);
    } else if (station.kind !== 'output') {
      serviceByStation.set(station.id, []);
      processedByStation.set(station.id, 0);
      const count = station.executionMode === 'parallel_independent' ? station.staff : 1;
      for (let index = 0; index < count; index++) slots.push({ station, index, unit: null,
        finishedAt: null, finishedSequence: 0, blocked: false });
    }
  }
  for (const [id, count] of settings.initialWip) {
    const state = edges.get(id)!;
    for (let i = 0; i < count; i++) {
      const unit = makeUnit(0);
      if (graph.outputIds.includes(state.edge.to)) finishOutput(state.edge.to, unit);
      else state.received.push(unit);
    }
  }
  bufferHistory = createBufferHistoryRecorder([...edges.values()].map(bufferState));

  function finishOutput(outputId: string, unit: Unit): void {
    retire(unit);
    outputs.push({ unitId: unit.id, outputId, timeSec: now, enteredAtSec: unit.enteredAtSec,
      leadTimeSec: now - unit.enteredAtSec });
    record(outputId, 'output', { unitId: unit.id, quantity: 1 });
  }

  function releaseFinished(): boolean {
    let changed = false;
    accountWork(slots.length);
    const finished = slots.filter((slot) => slot.finishedAt !== null)
      .sort((a, b) => a.finishedAt! - b.finishedAt! || a.finishedSequence - b.finishedSequence
        || compareIds(a.station.id, b.station.id) || a.index - b.index);
    accountWork(finished.length * Math.ceil(Math.log2(finished.length + 1)));
    for (const slot of finished) {
      if (!hasRoom(slot.station.id)) {
        if (!slot.blocked) record(slot.station.id, 'blocked', { unitId: slot.unit!.id });
        slot.blocked = true;
        continue;
      }
      if (slot.blocked) record(slot.station.id, 'released', { unitId: slot.unit!.id });
      release(slot.station.id, slot.unit!);
      slot.unit = null;
      slot.finishedAt = null;
      slot.blocked = false;
      changed = true;
    }
    return changed;
  }

  function releaseSources(): boolean {
    let changed = false;
    accountWork(sources.size);
    for (const [id, source] of sources) {
      while (source.length && hasRoom(id)) {
        release(id, source.shift());
        changed = true;
      }
    }
    return changed;
  }

  function dispatchTransport(): boolean {
    accountWork(edges.size);
    const requests = [...edges.values()].filter((state) => state.inTransit === 0 && state.ready.length >= state.edge.batchSize)
      .map((state) => ({ state, key: { timeSec: state.ready.at(state.edge.batchSize - 1)!.timeSec,
        eventSequence: state.ready.at(state.edge.batchSize - 1)!.eventSequence, entityId: state.edge.id } }))
      .sort((a, b) => compareEventKeys(a.key, b.key));
    accountWork(requests.length * Math.ceil(Math.log2(requests.length + 1)));
    let changed = false;
    for (const { state } of requests) {
      const { edge } = state;
      accountWork(edge.requiresSharedLogist ? logists.length : 1);
      const logist = edge.requiresSharedLogist ? logists.findIndex((busy) => !busy) : null;
      if (logist === -1) continue;
      const units: Unit[] = [];
      for (let i = 0; i < edge.batchSize; i++) units.push(state.ready.shift().unit);
      state.inTransit = units.length;
      observe(state, 'transport_start');
      if (logist !== null) {
        logists[logist] = true;
        logistIntervals.push({ start: now, end: now + edge.transportTimeSec! });
      }
      record(edge.id, 'transport_start', { quantity: units.length,
        ...(logist !== null ? { resourceId: `logist_${logist}` } : {}) });
      schedule(now + edge.transportTimeSec!, edge.id, { type: 'transport_arrive', edge: state, units, logist });
      changed = true;
    }
    return changed;
  }

  function startProcessing(): boolean {
    let changed = false;
    accountWork(slots.length);
    for (const slot of slots) {
      const inputs = incoming.get(slot.station.id)!;
      if (!slot.unit) accountWork(inputs.length);
      if (slot.unit || !inputs.every((state) => state.received.length > 0)) continue;
      let enteredAtSec = now;
      for (const state of inputs) {
        const unit = state.received.shift();
        observe(state, 'station_start');
        enteredAtSec = Math.min(enteredAtSec, unit.enteredAtSec);
        retire(unit);
      }
      const unit = makeUnit(enteredAtSec, false);
      slot.unit = unit;
      const end = now + (slot.station.elapsedCycleSec ?? slot.station.durationSec)!;
      serviceByStation.get(slot.station.id)!.push({ start: now, end });
      record(slot.station.id, 'process_start', { unitId: unit.id, resourceId: `${slot.station.id}:${slot.index}` });
      schedule(end, slot.station.id, { type: 'process_end', slot });
      changed = true;
    }
    return changed;
  }

  function wake(): void {
    let changed: boolean;
    do {
      changed = releaseFinished();
      changed = releaseSources() || changed;
      changed = dispatchTransport() || changed;
      changed = startProcessing() || changed;
    } while (changed);
  }

  function applyEvent(event: Event): void {
    const payload = event.payload;
    if (payload.type === 'process_end') {
      const { slot } = payload;
      slot.finishedAt = now;
      slot.finishedSequence = event.eventSequence;
      slot.unit!.waitingSince = now;
      processedByStation.set(slot.station.id, processedByStation.get(slot.station.id)! + 1);
      record(slot.station.id, 'process_end', { unitId: slot.unit!.id });
      return;
    }
    const { edge: state, units, logist } = payload;
    state.inTransit = 0;
    if (logist !== null) logists[logist] = false;
    record(state.edge.id, 'transport_arrive', { quantity: units.length,
      ...(logist !== null ? { resourceId: `logist_${logist}` } : {}) });
    for (const unit of units) {
      accountWork(graph.outputIds.length);
      if (graph.outputIds.includes(state.edge.to)) finishOutput(state.edge.to, unit);
      else state.received.push(unit);
    }
    observe(state, 'transport_arrive');
  }

  wake();
  let exhausted = false;
  while (true) {
    const event = queue.pop();
    if (!event) { exhausted = true; break; }
    if (event.timeSec > horizonSec) break;
    if (++eventCount > MAX_EVENTS) rejectSimulation('Превышен лимит событий симуляции.', '', [], 'SIMULATION_LIMIT_EXCEEDED');
    now = event.timeSec;
    applyEvent(event);
    wake();
  }
  for (const unit of active.values()) if (unit.waitingSince !== null) nvaTimeSec += horizonSec - unit.waitingSince;
  return {
    edgeBufferHistory: bufferHistory.finish([...edges.values()].map(bufferState)),
    completed: active.size === 0, stalled: exhausted && active.size > 0, outputs, trace,
    remainingByEdge: Object.fromEntries([...edges].map(([id, state]) => [id, occupancy(state)])),
    serviceByStation, processedByStation, logistIntervals, nvaTimeSec,
  };
}
