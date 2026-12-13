/**
 * The one-deep question queue (plan B4), as pure functions so the rules are testable.
 *
 * A question sent while an answer runs waits here. When that answer completes it is
 * sent; when it fails or is stopped it is kept (`held`) for the user to send or remove.
 * A second question while one is waiting is refused, never silently dropped.
 * In memory only: the queue is not a stored schema.
 */
export interface QueuedQuestion<R> {
  request: R;
  /** Why it has not been sent although nothing is running; null while it waits its turn. */
  held: 'failed' | 'stopped' | null;
}

export type QueueMap<R> = Record<string, QueuedQuestion<R>>;

export function enqueue<R>(
  queues: QueueMap<R>,
  chatId: string,
  request: R,
): { queues: QueueMap<R>; result: 'queued' | 'queueFull' } {
  if (queues[chatId]) return { queues, result: 'queueFull' };
  return { queues: { ...queues, [chatId]: { request, held: null } }, result: 'queued' };
}

export function remove<R>(queues: QueueMap<R>, chatId: string): QueueMap<R> {
  if (!queues[chatId]) return queues;
  const next = { ...queues };
  delete next[chatId];
  return next;
}

/** The answer ahead of a waiting question ended. Returns the request to send now, if any. */
export function settle<R>(
  queues: QueueMap<R>,
  chatId: string,
  outcome: 'completed' | 'failed' | 'stopped',
): { queues: QueueMap<R>; send?: R } {
  const q = queues[chatId];
  if (!q || q.held) return { queues };
  if (outcome === 'completed') return { queues: remove(queues, chatId), send: q.request };
  return { queues: { ...queues, [chatId]: { ...q, held: outcome } } };
}

/** "Send now" on a held question. */
export function takeHeld<R>(
  queues: QueueMap<R>,
  chatId: string,
): { queues: QueueMap<R>; send?: R } {
  const q = queues[chatId];
  if (!q?.held) return { queues };
  return { queues: remove(queues, chatId), send: q.request };
}
