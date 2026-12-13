import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { streamChat } from '../src/client/llm/chatClient.js';
import { runAgent } from '../src/client/llm/agentLoop.js';
import {
  countdownSeconds,
  DEFAULT_LIMITS,
  formatElapsed,
  jitter,
  parseRetryAfter,
  rateLimitDelay,
  type WaitInfo,
} from '../src/client/llm/resilience.js';
import { SseParser } from '../src/client/llm/sse.js';
import { API_ERROR_HEADLINE } from '../src/client/llm/errors.js';
import { DEFAULT_OPTIONS } from '../src/options.js';

const conn = {
  endpoint: 'https://llm.test/v1',
  apiKey: 'k-123',
  keyLockedMatcher: DEFAULT_OPTIONS.keyLockedMatcher,
};
const enc = new TextEncoder();
const frame = (content: string) =>
  enc.encode(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content } }] })}\n\n`);
const DONE = enc.encode('data: [DONE]\n\n');

/** A response whose chunks the test pushes by hand; aborting the fetch errors the body. */
function liveStream(signal?: AbortSignal) {
  let ctrl!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      ctrl = c;
    },
  });
  signal?.addEventListener('abort', () => ctrl.error(new DOMException('Aborted', 'AbortError')));
  return {
    res: new Response(body, { headers: { 'content-type': 'text/event-stream' } }),
    push: (b: Uint8Array) => ctrl.enqueue(b),
    close: () => ctrl.close(),
    fail: () => ctrl.error(new TypeError('network error')),
  };
}

/** A fetch that never answers but rejects when aborted. */
function hangingFetch(_url: unknown, init?: RequestInit): Promise<Response> {
  return new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () =>
      reject(new DOMException('Aborted', 'AbortError')),
    );
  });
}

const okResponse = () => {
  const s = liveStream();
  s.push(frame('Hi'));
  s.push(DONE);
  s.close();
  return s.res;
};
const status = (code: number, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ error: { message: `HTTP ${code} body` } }), {
    status: code,
    headers,
  });

const noJitter = { random: () => 0 };

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('timeouts', () => {
  it('has a distinct headline for the timeout kind', () => {
    expect(API_ERROR_HEADLINE.timeout).toBe('The LLM stopped responding.');
    expect(new Set(Object.values(API_ERROR_HEADLINE)).size).toBe(
      Object.values(API_ERROR_HEADLINE).length,
    );
  });

  it('defaults to 60 s for the first token and 30 s between chunks', () => {
    expect(DEFAULT_LIMITS.firstTokenMs).toBe(60_000);
    expect(DEFAULT_LIMITS.idleMs).toBe(30_000);
  });

  it('aborts with a timeout when no response arrives within the first-token limit', async () => {
    const fetchMock = vi.fn(hangingFetch);
    vi.stubGlobal('fetch', fetchMock);
    const p = streamChat({ conn, model: 'm', messages: [] });
    const assertion = expect(p).rejects.toMatchObject({ kind: 'timeout' });
    await vi.advanceTimersByTimeAsync(59_999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await assertion;
    await expect(p).rejects.toThrow(/No response within 60 seconds/);
    expect(fetchMock).toHaveBeenCalledTimes(1); // a timeout is not retried
  });

  it('times out when headers arrive but no chunk does', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_u: unknown, init?: RequestInit) => liveStream(init?.signal ?? undefined).res),
    );
    const p = streamChat({ conn, model: 'm', messages: [], limits: { firstTokenMs: 5000 } });
    const assertion = expect(p).rejects.toMatchObject({ kind: 'timeout' });
    await vi.advanceTimersByTimeAsync(5000);
    await assertion;
  });

  it('stops a stream that goes quiet for longer than the idle limit, keeping the text so far', async () => {
    const s = liveStream();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_u: unknown, init?: RequestInit) => {
        init?.signal?.addEventListener('abort', () => s.fail());
        return s.res;
      }),
    );
    const got: string[] = [];
    const p = streamChat({
      conn,
      model: 'm',
      messages: [],
      onText: (d) => got.push(d),
    });
    const assertion = expect(p).rejects.toMatchObject({ kind: 'timeout' });
    await vi.advanceTimersByTimeAsync(40_000); // slow to first token, but within 60 s
    s.push(frame('one '));
    await vi.advanceTimersByTimeAsync(29_000); // under the idle limit
    s.push(frame('two '));
    await vi.advanceTimersByTimeAsync(29_999);
    expect(got).toEqual(['one ', 'two ']);
    await vi.advanceTimersByTimeAsync(1);
    await assertion;
    await expect(p).rejects.toThrow(/No new text for 30 seconds/);
  });

  it('applies the limits to every request of a tool-calling run', async () => {
    vi.stubGlobal('fetch', vi.fn(hangingFetch));
    const p = runAgent({
      conn,
      model: 'm',
      messages: [],
      tools: [],
      impls: {},
      maxToolRounds: 1,
      limits: { firstTokenMs: 1000 },
      onEvent: () => undefined,
    });
    const assertion = expect(p).rejects.toMatchObject({ kind: 'timeout' });
    await vi.advanceTimersByTimeAsync(1000);
    await assertion;
  });

  it('a user abort stays an abort, not a timeout', async () => {
    vi.stubGlobal('fetch', vi.fn(hangingFetch));
    const ctrl = new AbortController();
    const p = streamChat({ conn, model: 'm', messages: [], signal: ctrl.signal });
    const assertion = expect(p).rejects.toMatchObject({ kind: 'aborted' });
    await vi.advanceTimersByTimeAsync(1000);
    ctrl.abort();
    await assertion;
  });
});

describe('retry', () => {
  it('retries a 5xx once, after a jittered delay, then succeeds', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(status(503))
      .mockResolvedValueOnce(okResponse());
    vi.stubGlobal('fetch', fetchMock);
    const waits: (WaitInfo | null)[] = [];
    const p = streamChat({
      conn,
      model: 'm',
      messages: [],
      limits: noJitter,
      onWait: (w) => waits.push(w),
    });
    await vi.advanceTimersByTimeAsync(499);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect((await p).content).toBe('Hi');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(waits[0]).toMatchObject({ kind: 'retry' });
    expect(waits.at(-1)).toBeNull();
  });

  it('gives up after exactly one retry', async () => {
    const fetchMock = vi.fn(async () => status(503));
    vi.stubGlobal('fetch', fetchMock);
    const p = streamChat({ conn, model: 'm', messages: [], limits: noJitter });
    const assertion = expect(p).rejects.toMatchObject({ kind: 'server', status: 503 });
    await vi.advanceTimersByTimeAsync(10_000);
    await assertion;
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retries a network error once', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(okResponse());
    vi.stubGlobal('fetch', fetchMock);
    const p = streamChat({ conn, model: 'm', messages: [], limits: noJitter });
    await vi.advanceTimersByTimeAsync(500);
    expect((await p).content).toBe('Hi');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([400, 401, 403, 404, 423])('never retries a %i', async (code) => {
    const fetchMock = vi.fn(async () => status(code));
    vi.stubGlobal('fetch', fetchMock);
    await expect(streamChat({ conn, model: 'm', messages: [] })).rejects.toBeDefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('never retries after the stream has started', async () => {
    const s = liveStream();
    const fetchMock = vi.fn(async () => s.res);
    vi.stubGlobal('fetch', fetchMock);
    const got: string[] = [];
    const p = streamChat({ conn, model: 'm', messages: [], onText: (d) => got.push(d) });
    const assertion = expect(p).rejects.toMatchObject({ kind: 'network' });
    await vi.advanceTimersByTimeAsync(10);
    s.push(frame('partial '));
    await vi.advanceTimersByTimeAsync(10);
    s.fail();
    await assertion;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(got).toEqual(['partial ']);
  });

  it('Stop during the wait cancels the retry', async () => {
    const fetchMock = vi.fn(async () => status(503));
    vi.stubGlobal('fetch', fetchMock);
    const ctrl = new AbortController();
    const p = streamChat({ conn, model: 'm', messages: [], signal: ctrl.signal, limits: noJitter });
    const assertion = expect(p).rejects.toMatchObject({ kind: 'aborted' });
    await vi.advanceTimersByTimeAsync(100);
    ctrl.abort();
    await assertion;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('429 and Retry-After', () => {
  it('waits for Retry-After, reports the countdown, then retries once', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(status(429, { 'retry-after': '3' }))
      .mockResolvedValueOnce(okResponse());
    vi.stubGlobal('fetch', fetchMock);
    const waits: (WaitInfo | null)[] = [];
    const t0 = Date.now();
    const p = streamChat({ conn, model: 'm', messages: [], onWait: (w) => waits.push(w) });
    await vi.advanceTimersByTimeAsync(2999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(waits[0]).toEqual({ kind: 'rateLimited', until: t0 + 3000 });
    await vi.advanceTimersByTimeAsync(1);
    expect((await p).content).toBe('Hi');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(waits.at(-1)).toBeNull();
  });

  it('surfaces rateLimited when the second attempt is also a 429', async () => {
    const fetchMock = vi.fn(async () => status(429, { 'retry-after': '1' }));
    vi.stubGlobal('fetch', fetchMock);
    const p = streamChat({ conn, model: 'm', messages: [] });
    const assertion = expect(p).rejects.toMatchObject({ kind: 'rateLimited', status: 429 });
    await vi.advanceTimersByTimeAsync(5000);
    await assertion;
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('uses a jittered default when Retry-After is absent', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(status(429))
      .mockResolvedValueOnce(okResponse());
    vi.stubGlobal('fetch', fetchMock);
    const p = streamChat({ conn, model: 'm', messages: [], limits: noJitter });
    await vi.advanceTimersByTimeAsync(1999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await p;
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('Retry-After parsing', () => {
  const now = Date.parse('2026-12-01T09:00:00Z');
  it('reads delta-seconds', () => {
    expect(parseRetryAfter('7', now)).toBe(7000);
    expect(parseRetryAfter(' 1.5 ', now)).toBe(1500);
    expect(parseRetryAfter('0', now)).toBe(0);
  });
  it('reads an HTTP date, never negative', () => {
    expect(parseRetryAfter('Tue, 01 Dec 2026 09:00:12 GMT', now)).toBe(12_000);
    expect(parseRetryAfter('Tue, 01 Dec 2026 08:00:00 GMT', now)).toBe(0);
  });
  it('treats absent or unusable values as absent', () => {
    expect(parseRetryAfter(null, now)).toBeUndefined();
    expect(parseRetryAfter('', now)).toBeUndefined();
    expect(parseRetryAfter('soon', now)).toBeUndefined();
  });
  it('caps the wait and falls back to a jittered default', () => {
    expect(rateLimitDelay(300_000, DEFAULT_LIMITS)).toBe(60_000);
    expect(rateLimitDelay(4000, DEFAULT_LIMITS)).toBe(4000);
    expect(rateLimitDelay(undefined, { ...DEFAULT_LIMITS, random: () => 0 })).toBe(2000);
    expect(rateLimitDelay(undefined, { ...DEFAULT_LIMITS, random: () => 0.999999 })).toBe(5000);
    expect(jitter([500, 1500], () => 0.5)).toBe(1000);
  });
});

describe('status text helpers', () => {
  it('counts a rate-limit wait down in whole seconds, rounding up', () => {
    expect(countdownSeconds(12_000, 0)).toBe(12);
    expect(countdownSeconds(12_000, 100)).toBe(12);
    expect(countdownSeconds(12_000, 11_001)).toBe(1);
    expect(countdownSeconds(12_000, 12_000)).toBe(0);
    expect(countdownSeconds(12_000, 20_000)).toBe(0);
  });
  it('formats elapsed time as m:ss', () => {
    expect(formatElapsed(0)).toBe('0:00');
    expect(formatElapsed(23_900)).toBe('0:23');
    expect(formatElapsed(83_000)).toBe('1:23');
  });
});

describe('SSE parsing of buffered and split input', () => {
  const ev = (n: number) => `data: {"n":${n}}\n\n`;
  it('yields every event of a single buffered write', () => {
    const p = new SseParser();
    expect(p.push(ev(1) + ev(2) + ev(3) + 'data: [DONE]\n\n')).toEqual([
      '{"n":1}',
      '{"n":2}',
      '{"n":3}',
      '[DONE]',
    ]);
  });
  it('joins an event split at any character boundary', () => {
    const whole = ev(1) + ev(2);
    for (let cut = 1; cut < whole.length; cut++) {
      const p = new SseParser();
      expect([...p.push(whole.slice(0, cut)), ...p.push(whole.slice(cut))]).toEqual([
        '{"n":1}',
        '{"n":2}',
      ]);
    }
  });
  it('streamChat reassembles a multi-byte character split across reads', async () => {
    const bytes = enc.encode(
      `data: ${JSON.stringify({ choices: [{ delta: { content: 'a — b' } }] })}\n\n` +
        'data: [DONE]\n\n',
    );
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        for (let i = 0; i < bytes.length; i++) c.enqueue(bytes.slice(i, i + 1));
        c.close();
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(stream, { headers: { 'content-type': 'text/event-stream' } })),
    );
    expect((await streamChat({ conn, model: 'm', messages: [] })).content).toBe('a — b');
  });
});
