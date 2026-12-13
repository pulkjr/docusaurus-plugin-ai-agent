// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkForUpdate, loadDocsData, subscribeDocsData } from '../src/client/data.js';
import {
  CHECK_INTERVAL_MS,
  CHECK_THROTTLE_MS,
  dismissFreshness,
  getFreshness,
  markUpdated,
  resetFreshness,
  startFreshnessWatch,
} from '../src/client/freshness.js';
import { IndexLoadError } from '../src/client/indexErrors.js';
import { getIndexVersion, lastError, resetDiagnostics } from '../src/client/diagnostics.js';

function setVisibility(v: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { value: v, configurable: true });
}
function setOnline(v: boolean) {
  Object.defineProperty(navigator, 'onLine', { value: v, configurable: true });
}

describe('startFreshnessWatch', () => {
  let check: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.useFakeTimers();
    setVisibility('visible');
    setOnline(true);
    check = vi.fn(async () => undefined);
  });
  afterEach(() => {
    resetFreshness();
    vi.useRealTimers();
  });

  it('throttles focus and visibilitychange checks to one a minute', () => {
    startFreshnessWatch('k', check);
    window.dispatchEvent(new Event('focus'));
    expect(check).not.toHaveBeenCalled(); // the first load counted as a check
    vi.advanceTimersByTime(CHECK_THROTTLE_MS);
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
    expect(check).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(CHECK_THROTTLE_MS - 1);
    window.dispatchEvent(new Event('focus'));
    expect(check).toHaveBeenCalledTimes(1);
  });

  it('ignores visibilitychange to hidden', async () => {
    startFreshnessWatch('k', check);
    vi.advanceTimersByTime(CHECK_THROTTLE_MS);
    setVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(check).not.toHaveBeenCalled();
    setVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(check).toHaveBeenCalledTimes(1);
  });

  it('checks every 10 minutes only while visible and online', async () => {
    startFreshnessWatch('k', check);
    setVisibility('hidden');
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);
    expect(check).not.toHaveBeenCalled();
    setVisibility('visible');
    setOnline(false);
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);
    expect(check).not.toHaveBeenCalled();
    setOnline(true);
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);
    expect(check).toHaveBeenCalledTimes(1);
  });

  it('stops listening and ticking when stopped', async () => {
    const stop = startFreshnessWatch('k', check);
    stop();
    vi.advanceTimersByTime(CHECK_INTERVAL_MS);
    window.dispatchEvent(new Event('focus'));
    expect(check).not.toHaveBeenCalled();
  });

  it('is idempotent per key', () => {
    const a = startFreshnessWatch('k', check);
    const b = startFreshnessWatch('k', vi.fn());
    expect(b).toBe(a);
  });
});

describe('dismissal', () => {
  afterEach(() => resetFreshness());
  it('lasts until the next version', () => {
    expect(getFreshness().visible).toBe(false);
    markUpdated('v2');
    expect(getFreshness().visible).toBe(true);
    dismissFreshness();
    expect(getFreshness().visible).toBe(false);
    markUpdated('v2');
    expect(getFreshness().visible).toBe(false);
    markUpdated('v3');
    expect(getFreshness().visible).toBe(true);
  });
});

const set = (v: string, tag: string) => ({
  pointer: { version: v, manifest: `manifest.${tag}.json`, chunks: `chunks.${tag}.json` },
  manifest: { version: v, pages: [] },
  chunks: { chunks: [] },
});

/** Serves a mutable site: `files` maps a path suffix to a body, or null for 404. */
function fakeSite(files: Record<string, unknown>) {
  const log: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    log.push(url);
    const hit = Object.entries(files).find(([k]) => url.endsWith(k));
    const v = hit?.[1];
    if (v instanceof Error) throw v;
    if (v === undefined || v === null) return new Response('', { status: 404 });
    return new Response(JSON.stringify(v));
  });
  return log;
}

let n = 0;
const fresh = () => `/fresh${++n}/`;

describe('loadDocsData / checkForUpdate', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetFreshness();
    resetDiagnostics();
  });

  it('swaps the cached data for a new version and raises the prompt', async () => {
    const a = set('v1', 'aaa');
    const b = set('v2', 'bbb');
    const files: Record<string, unknown> = {
      'index.json': a.pointer,
      'manifest.aaa.json': a.manifest,
      'chunks.aaa.json': a.chunks,
      'manifest.bbb.json': b.manifest,
      'chunks.bbb.json': b.chunks,
    };
    fakeSite(files);
    const path = fresh();
    expect((await loadDocsData(path)).version).toBe('v1');
    expect(getFreshness().visible).toBe(false);
    const swapped = vi.fn();
    subscribeDocsData(swapped);
    expect(await checkForUpdate(path)).toBe(false); // same version
    files['index.json'] = b.pointer;
    expect(await checkForUpdate(path)).toBe(true);
    expect((await loadDocsData(path)).version).toBe('v2');
    expect(getIndexVersion()).toBe('v2');
    expect(swapped).toHaveBeenCalledTimes(1);
    expect(getFreshness().visible).toBe(true);
  });

  it('keeps the old data and shows no prompt when the new set fails', async () => {
    const a = set('v1', 'aaa');
    const b = set('v2', 'bbb');
    const files: Record<string, unknown> = {
      'index.json': a.pointer,
      'manifest.aaa.json': a.manifest,
      'chunks.aaa.json': a.chunks,
      'manifest.bbb.json': b.manifest,
      'chunks.bbb.json': null,
    };
    fakeSite(files);
    const path = fresh();
    await loadDocsData(path);
    files['index.json'] = b.pointer;
    await expect(checkForUpdate(path)).rejects.toBeInstanceOf(IndexLoadError);
    expect((await loadDocsData(path)).version).toBe('v1');
    expect(getFreshness().visible).toBe(false);
    expect(lastError()).toBeNull();
  });

  it('on a 404 re-fetches the pointer once and loads the new set, with the prompt', async () => {
    const stale = set('v1', 'old');
    const b = set('v2', 'bbb');
    let pointerReads = 0;
    const files: Record<string, unknown> = {
      'manifest.bbb.json': b.manifest,
      'chunks.bbb.json': b.chunks,
    };
    const log = fakeSite(files);
    const base = globalThis.fetch;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url.endsWith('index.json')) {
        log.push(url);
        return new Response(JSON.stringify(++pointerReads === 1 ? stale.pointer : b.pointer));
      }
      return base(url, init);
    });
    const data = await loadDocsData(fresh());
    expect(data.version).toBe('v2');
    expect(pointerReads).toBe(2);
    expect(getFreshness().visible).toBe(true);
  });

  it('on a 404 with an unchanged pointer, re-fetches once then raises index-missing', async () => {
    const a = set('v1', 'aaa');
    const log = fakeSite({ 'index.json': a.pointer, 'manifest.aaa.json': a.manifest });
    const err = await loadDocsData(fresh()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(IndexLoadError);
    expect((err as IndexLoadError).kind).toBe('index-missing');
    expect(log.filter((u) => u.endsWith('index.json'))).toHaveLength(2);
    expect(getFreshness().visible).toBe(false);
  });
});
