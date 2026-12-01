import type { EdgeBufferChange, EdgeBufferHistory, EdgeBufferState } from '../types/domain';
import { compareIds } from './graphValidation';

export const MAX_BUFFER_HISTORY_CHANGES = 200_000;

function copyState(state: EdgeBufferState): EdgeBufferState {
  return { edgeId: state.edgeId, readyQty: state.readyQty, inTransitQty: state.inTransitQty, receivedQty: state.receivedQty };
}
function sortedCopy(states: readonly EdgeBufferState[]): EdgeBufferState[] {
  return states.map(copyState).sort((left, right) => compareIds(left.edgeId, right.edgeId));
}

/** Bounded sparse observer; it never shares the DES scheduler's sequence counter. */
export function createBufferHistoryRecorder(initial: readonly EdgeBufferState[]) {
  let initialSnapshot: EdgeBufferState[] | undefined = sortedCopy(initial);
  let changes: EdgeBufferChange[] | undefined = [];
  return {
    record(state: EdgeBufferState, timeSec: number, cause: EdgeBufferChange['cause']): void {
      if (!changes) return;
      if (changes.length === MAX_BUFFER_HISTORY_CHANGES) {
        initialSnapshot = undefined;
        changes = undefined;
        return;
      }
      changes.push({ ...copyState(state), timeSec, observationSequence: changes.length, cause });
    },
    finish(final: readonly EdgeBufferState[]): EdgeBufferHistory {
      const base = { timelineVersion: 1 as const, source: 'simulation' as const, final: sortedCopy(final) };
      return changes && initialSnapshot ? { ...base, status: 'available', initial: initialSnapshot, changes }
        : { ...base, status: 'limit_exceeded' };
    },
  };
}

/** Right-continuous model slice after all changes at or before timeSec; no interpolation. */
export function edgeBuffersAt(history: EdgeBufferHistory, timeSec: number, horizonSec: number): EdgeBufferState[] | null {
  if (!Number.isFinite(horizonSec) || horizonSec < 0 || !Number.isFinite(timeSec) || timeSec < 0 || timeSec > horizonSec) {
    throw new RangeError('Время среза должно находиться в пределах конечного неотрицательного горизонта.');
  }
  if (history.status !== 'available') return null;
  const states = new Map(history.initial.map(state => [state.edgeId, copyState(state)]));
  for (const change of history.changes) {
    if (change.timeSec > timeSec) break;
    states.set(change.edgeId, copyState(change));
  }
  return [...states.values()].sort((left, right) => compareIds(left.edgeId, right.edgeId));
}
