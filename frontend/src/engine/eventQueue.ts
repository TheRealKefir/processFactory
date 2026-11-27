import { compareIds } from './graphValidation';

export interface EventKey {
  timeSec: number;
  eventSequence: number;
  entityId: string;
}

export function compareEventKeys(left: EventKey, right: EventKey): number {
  return left.timeSec - right.timeSec || left.eventSequence - right.eventSequence
    || compareIds(left.entityId, right.entityId);
}

/** Stable min-heap; caller payload is retained without modification. */
export function createEventQueue<T extends EventKey>() {
  const heap: T[] = [];
  return {
    push(event: T): void {
      if (!Number.isFinite(event.timeSec) || event.timeSec < 0
        || !Number.isSafeInteger(event.eventSequence) || event.eventSequence < 0
        || typeof event.entityId !== 'string') throw new RangeError('Некорректный ключ события.');
      let index = heap.length;
      heap.push(event);
      while (index > 0) {
        const parent = Math.floor((index - 1) / 2);
        if (compareEventKeys(heap[parent]!, event) <= 0) break;
        heap[index] = heap[parent]!;
        index = parent;
      }
      heap[index] = event;
    },
    pop(): T | undefined {
      if (heap.length === 0) return undefined;
      const first = heap[0]!;
      const last = heap.pop()!;
      if (heap.length === 0) return first;
      let index = 0;
      while (2 * index + 1 < heap.length) {
        let child = 2 * index + 1;
        if (child + 1 < heap.length && compareEventKeys(heap[child + 1]!, heap[child]!) < 0) child++;
        if (compareEventKeys(last, heap[child]!) <= 0) break;
        heap[index] = heap[child]!;
        index = child;
      }
      heap[index] = last;
      return first;
    },
  };
}
