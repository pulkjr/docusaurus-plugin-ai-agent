/**
 * Network resilience for LLM requests (plan B4): the timeout limits, the single
 * automatic retry, and Retry-After handling. Pure helpers plus one sleep, so the
 * policy can be tested with fake timers.
 */

export interface RequestLimits {
  /** Abort when no first chunk arrives within this long of sending the request. */
  firstTokenMs: number;
  /** Abort when the gap between two stream chunks exceeds this. */
  idleMs: number;
  /** Jittered pause before retrying a 5xx or a network error. */
  retryDelayMs: readonly [min: number, max: number];
  /** Jittered pause before retrying a 429 that carries no usable Retry-After. */
  rateLimitDelayMs: readonly [min: number, max: number];
  /** A Retry-After longer than this is capped to it. */
  maxRetryAfterMs: number;
  /** Source of randomness in [0, 1); injectable for tests. */
  random: () => number;
}

export const DEFAULT_LIMITS: RequestLimits = {
  firstTokenMs: 60_000,
  idleMs: 30_000,
  retryDelayMs: [500, 1500],
  rateLimitDelayMs: [2000, 5000],
  maxRetryAfterMs: 60_000,
  random: Math.random,
};

/** After this long without an answer the UI shows elapsed time and Cancel. */
export const SLOW_AFTER_MS = 20_000;

/** What the client is waiting for before it sends the request again. */
export interface WaitInfo {
  kind: 'rateLimited' | 'retry';
  /** Epoch milliseconds at which the request is sent again. */
  until: number;
}

/** Retry-After as milliseconds: delta-seconds or an HTTP date. Undefined if absent or unusable. */
export function parseRetryAfter(
  value: string | null | undefined,
  now = Date.now(),
): number | undefined {
  const v = value?.trim();
  if (!v) return undefined;
  if (/^\d+(\.\d+)?$/.test(v)) return Math.round(Number(v) * 1000);
  const at = Date.parse(v);
  if (Number.isNaN(at)) return undefined;
  return Math.max(0, at - now);
}

export function jitter(range: readonly [number, number], random: () => number): number {
  return Math.round(range[0] + (range[1] - range[0]) * random());
}

/** How long to wait after a 429: the server's Retry-After (capped), else a jittered default. */
export function rateLimitDelay(retryAfterMs: number | undefined, limits: RequestLimits): number {
  if (retryAfterMs === undefined) return jitter(limits.rateLimitDelayMs, limits.random);
  return Math.min(retryAfterMs, limits.maxRetryAfterMs);
}

/** Resolves after `ms`, or rejects with an AbortError as soon as `signal` aborts. */
export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
    const onAbort = () => {
      clearTimeout(t);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function describeLimit(ms: number): string {
  const s = ms / 1000;
  return Number.isInteger(s) ? `${s} seconds` : `${s.toFixed(1)} seconds`;
}

/** Whole seconds until `until`, rounded up, never negative: the rate-limit countdown. */
export function countdownSeconds(until: number, now: number): number {
  return Math.max(0, Math.ceil((until - now) / 1000));
}

/** 83000 ms -> "1:23". */
export function formatElapsed(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
