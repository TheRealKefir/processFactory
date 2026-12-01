import { describe, expect, it } from 'vitest';
import type { EdgeBufferHistory, EdgeBufferState, SimulationResult } from '../../types/domain';
import { createBufferHistoryRecorder } from '../bufferHistory';
import { edgeBuffersAt } from '../index';

const state = (edgeId: string, readyQty = 0, inTransitQty = 0, receivedQty = 0): EdgeBufferState =>
  ({ edgeId, readyQty, inTransitQty, receivedQty });
const history = (): EdgeBufferHistory => ({ timelineVersion: 1, source: 'simulation', status: 'available',
  initial: [state('z'), state('a', 0, 0, 2)],
  changes: [
    { ...state('z', 1), timeSec: 0, observationSequence: 0, cause: 'release' },
    { ...state('z', 0, 1), timeSec: 2, observationSequence: 1, cause: 'transport_start' },
    { ...state('z', 0, 0, 1), timeSec: 2, observationSequence: 2, cause: 'transport_arrive' },
    { ...state('a', 0, 0, 1), timeSec: 4, observationSequence: 3, cause: 'station_start' },
  ], final: [state('a', 0, 0, 1), state('z', 0, 0, 1)] });

describe('edgeBuffersAt', () => {
  it.each([
    [0, [state('a', 0, 0, 2), state('z', 1)]],
    [1.99, [state('a', 0, 0, 2), state('z', 1)]],
    [2, [state('a', 0, 0, 2), state('z', 0, 0, 1)]],
    [4, [state('a', 0, 0, 1), state('z', 0, 0, 1)]],
  ] as const)('returns the right-continuous post-state at t=%s', (time, expected) => {
    expect(edgeBuffersAt(history(), time, 4)).toEqual(expected);
  });
  it('returns a new sorted copy without mutating the history or sharing its states', () => {
    const input = history(), before = structuredClone(input);
    const first = edgeBuffersAt(input, 0, 4)!;
    first[0]!.receivedQty = 99; first.reverse();
    expect(edgeBuffersAt(input, 0, 4)).toEqual([state('a', 0, 0, 2), state('z', 1)]);
    expect(input).toEqual(before);
  });
  it('accepts a zero horizon for a historical boundary slice', () => {
    expect(edgeBuffersAt(history(), 0, 0)).toEqual([state('a', 0, 0, 2), state('z', 1)]);
  });
  it.each(['not_recorded', 'limit_exceeded'] as const)('returns null for %s without fabricating zero queues', status => {
    expect(edgeBuffersAt({ timelineVersion: 1, source: 'simulation', status, final: [state('a', 9)] }, 0, 4)).toBeNull();
  });
  it.each([
    [-1, 4], [5, 4], [NaN, 4], [Infinity, 4], [0, -1], [0, NaN], [0, Infinity],
  ])('validates time=%s and horizon=%s before availability', (time, horizon) => {
    const unavailable: EdgeBufferHistory = { timelineVersion: 1, source: 'simulation', status: 'not_recorded', final: [] };
    expect(() => edgeBuffersAt(history(), time!, horizon!)).toThrow(RangeError);
    expect(() => edgeBuffersAt(unavailable, time!, horizon!)).toThrow(RangeError);
  });
  it('keeps legacy missing history optional instead of inventing a final state', () => {
    const legacy: Pick<SimulationResult, 'completed' | 'edgeBufferHistory'> = { completed: true };
    expect(legacy.edgeBufferHistory).toBeUndefined();
    expect(Object.hasOwn(legacy, 'edgeBufferHistory')).toBe(false);
  });
});

describe('bounded buffer observations', () => {
  it('records independent sequences and snapshots only the supplied changed edge', () => {
    const initial = [state('z'), state('a')], recorder = createBufferHistoryRecorder(initial);
    const changed = state('z', 1);
    recorder.record(changed, 0, 'release'); changed.readyQty = 99;
    recorder.record(state('z', 0, 1), 0, 'transport_start');
    const final = [state('z', 0, 1), state('a')];
    expect(recorder.finish(final)).toEqual({ timelineVersion: 1, source: 'simulation', status: 'available',
      initial: [state('a'), state('z')], final: [state('a'), state('z', 0, 1)], changes: [
        { ...state('z', 1), timeSec: 0, observationSequence: 0, cause: 'release' },
        { ...state('z', 0, 1), timeSec: 0, observationSequence: 1, cause: 'transport_start' },
      ] });
    expect(initial).toEqual([state('z'), state('a')]);
    expect(final).toEqual([state('z', 0, 1), state('a')]);
  });
  it('allows exactly 200000 changes', () => {
    const recorder = createBufferHistoryRecorder([state('edge')]);
    for (let index = 0; index < 200_000; index++) recorder.record(state('edge', index + 1), index, 'release');
    const result = recorder.finish([state('edge', 200_000)]);
    expect(result.status).toBe('available');
    if (result.status !== 'available') throw new Error('History should remain available at the exact cap');
    expect(result.changes).toHaveLength(200_000);
    expect(result.changes.at(-1)).toMatchObject({ observationSequence: 199_999, readyQty: 200_000 });
  });
  it('drops initial and the retained prefix on change 200001 while keeping the exact final', () => {
    const recorder = createBufferHistoryRecorder([state('edge')]);
    for (let index = 0; index < 200_001; index++) recorder.record(state('edge', index + 1), index, 'release');
    expect(recorder.finish([state('edge', 200_001)])).toEqual({ timelineVersion: 1, source: 'simulation',
      status: 'limit_exceeded', final: [state('edge', 200_001)] });
    recorder.record(state('edge', 200_002), 200_001, 'release');
    expect(recorder.finish([state('edge', 200_002)])).toEqual({ timelineVersion: 1, source: 'simulation',
      status: 'limit_exceeded', final: [state('edge', 200_002)] });
  });
});
