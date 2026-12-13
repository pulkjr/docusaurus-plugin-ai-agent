import { describe, expect, it } from 'vitest';
import {
  createRunGuard,
  resolveFallbackHits,
  showFallbackHits,
  toFallbackHits,
} from '../src/client/fallbackHits.js';

const r = (url: string, title = 't', snippet = 's') => ({ url, title, snippet });

describe('fallback hits', () => {
  it('keeps safe on-site urls, dedupes and caps at five', () => {
    const hits = toFallbackHits([
      r('/a'),
      r('/a'),
      r('javascript:alert(1)'),
      r('https://evil.example/x'),
      r('//evil.example'),
      r('/b'),
      r('/c'),
      r('/d'),
      r('/e'),
      r('/f'),
    ]);
    expect(hits.map((h) => h.url)).toEqual(['/a', '/b', '/c', '/d', '/e']);
  });

  it('shortens long snippets to one plain line', () => {
    const [h] = toFallbackHits([r('/a', 'T', `x\n${'y '.repeat(200)}`)]);
    expect(h.snippet.length).toBeLessThanOrEqual(140);
    expect(h.snippet).not.toContain('\n');
  });

  it('uses the seed and does not search when the seed has hits', async () => {
    let called = 0;
    const hits = await resolveFallbackHits({ results: [r('/seed')] }, 'q', async () => {
      called++;
      return [];
    });
    expect(hits.map((h) => h.url)).toEqual(['/seed']);
    expect(called).toBe(0);
  });

  it('falls back to a local search without a seed, and survives a search failure', async () => {
    const found = await resolveFallbackHits(undefined, ' datastore ', async (q, n) => {
      expect(q).toBe('datastore');
      expect(n).toBe(5);
      return [r('/ds')];
    });
    expect(found.map((h) => h.url)).toEqual(['/ds']);
    const failed = await resolveFallbackHits({ results: [] }, 'q', async () => {
      throw new Error('index');
    });
    expect(failed).toEqual([]);
    expect(await resolveFallbackHits(undefined, '  ', async () => [r('/x')])).toEqual([]);
  });

  it('shows after a failure or while slow, never when there are no hits', () => {
    const base = { failed: false, running: false, slow: false, count: 2 };
    expect(showFallbackHits({ ...base, failed: true })).toBe(true);
    expect(showFallbackHits({ ...base, running: true })).toBe(false);
    expect(showFallbackHits({ ...base, running: true, slow: true })).toBe(true);
    expect(showFallbackHits(base)).toBe(false);
    expect(showFallbackHits({ ...base, failed: true, count: 0 })).toBe(false);
  });
});

describe('run guard for late hits', () => {
  it('drops a result after a newer run or a clear', () => {
    const g = createRunGuard();
    const first = g.next('c1');
    expect(g.isCurrent('c1', first)).toBe(true);
    g.next('c1'); // a success or a background key error cleared the hits
    expect(g.isCurrent('c1', first)).toBe(false);
  });
  it('keeps chats independent', () => {
    const g = createRunGuard();
    const a = g.next('a');
    g.next('b');
    expect(g.isCurrent('a', a)).toBe(true);
  });
});
