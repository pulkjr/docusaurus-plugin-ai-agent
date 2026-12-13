import { describe, expect, it } from 'vitest';
import { enqueue, remove, settle, takeHeld, type QueueMap } from '../src/client/queue.js';

const empty: QueueMap<string> = {};

describe('question queue', () => {
  it('queues one question per chat', () => {
    const a = enqueue(empty, 'c1', 'first');
    expect(a.result).toBe('queued');
    expect(a.queues.c1).toEqual({ request: 'first', held: null });
    expect(enqueue(a.queues, 'c2', 'other chat').result).toBe('queued');
  });

  it('refuses a second question and keeps the first', () => {
    const a = enqueue(empty, 'c1', 'first');
    const b = enqueue(a.queues, 'c1', 'second');
    expect(b.result).toBe('queueFull');
    expect(b.queues).toBe(a.queues);
    expect(b.queues.c1.request).toBe('first');
  });

  it('sends the question when the answer completes, and empties the slot', () => {
    const { queues } = enqueue(empty, 'c1', 'first');
    const done = settle(queues, 'c1', 'completed');
    expect(done.send).toBe('first');
    expect(done.queues.c1).toBeUndefined();
  });

  it.each(['failed', 'stopped'] as const)('keeps the question when the answer %s', (outcome) => {
    const { queues } = enqueue(empty, 'c1', 'first');
    const r = settle(queues, 'c1', outcome);
    expect(r.send).toBeUndefined();
    expect(r.queues.c1).toEqual({ request: 'first', held: outcome });
    // A held question is not touched by the next run's outcome, and still blocks a second.
    expect(settle(r.queues, 'c1', 'completed').send).toBeUndefined();
    expect(enqueue(r.queues, 'c1', 'second').result).toBe('queueFull');
  });

  it('sends a held question on request, and only a held one', () => {
    const waiting = enqueue(empty, 'c1', 'first').queues;
    expect(takeHeld(waiting, 'c1').send).toBeUndefined();
    const held = settle(waiting, 'c1', 'failed').queues;
    const r = takeHeld(held, 'c1');
    expect(r.send).toBe('first');
    expect(r.queues.c1).toBeUndefined();
  });

  it('can be removed, which frees the slot', () => {
    const waiting = enqueue(empty, 'c1', 'first').queues;
    const gone = remove(waiting, 'c1');
    expect(gone.c1).toBeUndefined();
    expect(enqueue(gone, 'c1', 'again').result).toBe('queued');
    expect(remove(gone, 'nope')).toBe(gone);
  });

  it('settling with nothing queued does nothing', () => {
    expect(settle(empty, 'c1', 'completed')).toEqual({ queues: empty });
  });
});
