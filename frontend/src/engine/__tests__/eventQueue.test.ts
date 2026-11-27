import { expect, it } from 'vitest';
import { createEventQueue } from '../eventQueue';

it('sorts a descending cohort by the exact three-part key without losing payloads', () => {
  const queue = createEventQueue<{ timeSec: number; eventSequence: number; entityId: string; payload: number }>();
  const events = Array.from({ length: 1000 }, (_, payload) => ({ timeSec: payload % 7,
    eventSequence: payload % 11, entityId: String(payload), payload }));
  for (const event of [...events].reverse()) queue.push(Object.freeze(event));
  const expected = [...events].sort((a, b) => a.timeSec - b.timeSec || a.eventSequence - b.eventSequence || (a.entityId < b.entityId ? -1 : 1));
  expect(events.map(() => queue.pop())).toEqual(expected);
  expect(queue.pop()).toBeUndefined();
});

it.each([
  { timeSec: NaN, eventSequence: 0 }, { timeSec: Infinity, eventSequence: 0 },
  { timeSec: -1, eventSequence: 0 }, { timeSec: 0, eventSequence: 0.5 },
  { timeSec: 0, eventSequence: -1 }, { timeSec: 0, eventSequence: Number.MAX_SAFE_INTEGER + 1 },
])('rejects invalid event key %o without corrupting the queue', (key) => {
  const queue = createEventQueue();
  const valid = { timeSec: 0, eventSequence: 0, entityId: 'valid' };
  queue.push(valid);
  expect(() => queue.push({ ...key, entityId: 'bad' })).toThrow(RangeError);
  expect(queue.pop()).toEqual(valid);
  expect(queue.pop()).toBeUndefined();
});
