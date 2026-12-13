/**
 * Keyword hits kept for an LLM outage (plan C1, D4). When an agent call fails or stalls,
 * the user still gets the top docs matches for what they asked: from the search seed the
 * request already carries, or, when the question was typed in the composer, from a local
 * keyword search. In memory only; no network on the failure path.
 */
import { sameSitePath } from './urls.js';

export interface FallbackHit {
  url: string;
  title: string;
  snippet: string;
}

export interface SeedLike {
  query?: string;
  results: { url: string; title: string; snippet: string }[];
}

export const MAX_FALLBACK_HITS = 5;
const SNIPPET_CHARS = 140;

function shorten(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > SNIPPET_CHARS ? `${t.slice(0, SNIPPET_CHARS - 1)}…` : t;
}

/** Up to five distinct on-site hits with safe URLs and short plain-text snippets. */
export function toFallbackHits(results: SeedLike['results'] | undefined): FallbackHit[] {
  const out: FallbackHit[] = [];
  const seen = new Set<string>();
  for (const r of results ?? []) {
    const url = sameSitePath(r.url);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push({ url, title: (r.title || url).trim(), snippet: shorten(r.snippet ?? '') });
    if (out.length >= MAX_FALLBACK_HITS) break;
  }
  return out;
}

/**
 * Hits for a request: the seed when it has any (already in memory), else a local keyword
 * search for the question text. Never throws; an index problem means no hits.
 */
export async function resolveFallbackHits(
  seed: SeedLike | undefined,
  question: string,
  search: (q: string, limit: number) => Promise<SeedLike['results']>,
): Promise<FallbackHit[]> {
  const fromSeed = toFallbackHits(seed?.results);
  if (fromSeed.length) return fromSeed;
  const q = question.trim();
  if (!q) return [];
  try {
    return toFallbackHits(await search(q, MAX_FALLBACK_HITS));
  } catch {
    return [];
  }
}

/** Whether the hits block shows: after a real failure, or while an answer is slow. */
export function showFallbackHits(state: {
  failed: boolean;
  running: boolean;
  slow: boolean;
  count: number;
}): boolean {
  if (!state.count) return false;
  return state.running ? state.slow : state.failed;
}

/**
 * Per-chat run tokens. `next` starts a new run (and invalidates older ones); a result
 * that arrives late checks `isCurrent` and is dropped when something newer started or
 * cleared the hits.
 */
export function createRunGuard() {
  const gen = new Map<string, number>();
  return {
    next(id: string): number {
      const g = (gen.get(id) ?? 0) + 1;
      gen.set(id, g);
      return g;
    },
    isCurrent(id: string, token: number): boolean {
      return gen.get(id) === token;
    },
  };
}
