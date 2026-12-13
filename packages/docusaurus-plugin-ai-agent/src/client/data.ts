import { recordError, setIndexVersion } from './diagnostics.js';
import {
  IndexLoadError,
  indexInvalidError,
  indexMissingError,
  indexNetworkError,
} from './indexErrors.js';
import { markUpdated, startFreshnessWatch } from './freshness.js';
import type { ChunksFile, DocChunk, DocPage, IndexPointer, Manifest } from '../shared/types.js';

export interface DocsData {
  version: string;
  pages: DocPage[];
  chunks: DocChunk[];
  pageByUrl: Map<string, DocPage>;
  chunksByPage: Map<number, DocChunk[]>;
}

const cache = new Map<string, Promise<DocsData>>();

async function getJson<T>(
  url: string,
  ok: (v: unknown) => boolean,
  init?: RequestInit,
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (err) {
    throw indexNetworkError(url, err);
  }
  if (!res.ok) throw indexMissingError(url, res.status);
  let text: string;
  try {
    text = await res.text();
  } catch (err) {
    throw indexNetworkError(url, err);
  }
  // A server with a catch-all rewrite answers a missing file with the site's HTML.
  if (/^\s*</.test(text)) throw indexMissingError(url);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (err) {
    throw indexInvalidError(url, `not valid JSON: ${(err as Error).message}`);
  }
  if (!ok(json)) throw indexInvalidError(url, 'unexpected contents');
  return json as T;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object';
const isPointer = (v: unknown) =>
  isObj(v) && typeof v.manifest === 'string' && typeof v.chunks === 'string';
const isManifest = (v: unknown) => isObj(v) && Array.isArray(v.pages);
const isChunks = (v: unknown) => isObj(v) && Array.isArray(v.chunks);

export function normalizePath(url: string): string {
  let p = url;
  try {
    p = new URL(url, 'http://x').pathname;
  } catch {
    /* keep as is */
  }
  p = decodeURI(p)
    .replace(/\/index\.html$/, '')
    .replace(/\.html$/, '');
  return p.length > 1 ? p.replace(/\/+$/, '') : p;
}

export function buildDocsData(manifest: Manifest, chunksFile: ChunksFile): DocsData {
  const pageByUrl = new Map(manifest.pages.map((p) => [p.url, p]));
  const chunksByPage = new Map<number, DocChunk[]>();
  for (const c of chunksFile.chunks) {
    const list = chunksByPage.get(c.pageId) ?? [];
    list.push(c);
    chunksByPage.set(c.pageId, list);
  }
  return {
    version: manifest.version,
    pages: manifest.pages,
    chunks: chunksFile.chunks,
    pageByUrl,
    chunksByPage,
  };
}

/** The pointer is tiny and must always be fresh; hashed files are immutable. */
const fetchPointer = (dataPath: string) =>
  getJson<IndexPointer>(`${dataPath}index.json`, isPointer, { cache: 'no-cache' });

async function loadSet(dataPath: string, pointer: IndexPointer): Promise<DocsData> {
  const [manifest, chunks] = await Promise.all([
    getJson<Manifest>(dataPath + pointer.manifest, isManifest),
    getJson<ChunksFile>(dataPath + pointer.chunks, isChunks),
  ]);
  return buildDocsData(manifest, chunks);
}

const dataListeners = new Set<() => void>();

/** Called after the cached docs data was swapped for a newer index. Returns an unsubscriber. */
export function subscribeDocsData(listener: () => void): () => void {
  dataListeners.add(listener);
  return () => dataListeners.delete(listener);
}

/**
 * Looks at index.json; when its version changed, loads the new set in the background and
 * swaps it in (search uses it at once), then raises the "Docs updated" prompt. A failure
 * keeps the old data and says nothing: the next check tries again.
 */
export async function checkForUpdate(dataPath: string): Promise<boolean> {
  const current = await cache.get(dataPath);
  if (!current) return false;
  const pointer = await fetchPointer(dataPath);
  if (pointer.version === current.version) return false;
  const next = await loadSet(dataPath, pointer);
  cache.set(dataPath, Promise.resolve(next));
  setIndexVersion(pointer.version);
  for (const l of Array.from(dataListeners)) l();
  markUpdated(pointer.version);
  return true;
}

/** Drops the cached data and loads it again (the search worker's own copy). */
export function refreshDocsData(dataPath: string): Promise<DocsData> {
  cache.delete(dataPath);
  return loadDocsData(dataPath);
}

/** Load (once per dataPath) the manifest + chunks produced at build time. */
export function loadDocsData(dataPath: string): Promise<DocsData> {
  let p = cache.get(dataPath);
  if (!p) {
    p = (async () => {
      const pointer = await fetchPointer(dataPath);
      setIndexVersion(pointer.version);
      let data: DocsData;
      let moved = false;
      try {
        data = await loadSet(dataPath, pointer);
      } catch (err) {
        // A deploy replaced the hashed files after we read the pointer: read it once more.
        if (!(err instanceof IndexLoadError) || err.kind !== 'index-missing') throw err;
        const again = await fetchPointer(dataPath);
        if (again.version === pointer.version) throw err;
        setIndexVersion(again.version);
        data = await loadSet(dataPath, again);
        moved = true;
      }
      startFreshnessWatch(dataPath, async () => {
        await checkForUpdate(dataPath);
      });
      if (moved) markUpdated(data.version);
      return data;
    })();
    p.catch((err: unknown) => {
      cache.delete(dataPath);
      recordError('index', err);
    });
    cache.set(dataPath, p);
  }
  return p;
}

export function findPage(data: DocsData, url: string): DocPage | undefined {
  return data.pageByUrl.get(normalizePath(url));
}

/** Procedure the page is (or is a step of), plus the 1-based current step. */
export function findProcedure(
  data: DocsData,
  page: DocPage | undefined,
): { procedure: DocPage; stepIndex: number } | undefined {
  if (!page) return undefined;
  if (page.steps?.length) return { procedure: page, stepIndex: 0 };
  const procUrl = page.partOf?.[0];
  const procedure = procUrl ? data.pageByUrl.get(procUrl) : undefined;
  if (!procedure?.steps) return undefined;
  const idx = procedure.steps.findIndex((s) => s.url && normalizePath(s.url) === page.url);
  return { procedure, stepIndex: idx + 1 };
}

/** Target page for a navigating skill, or undefined when there is nowhere to go. */
export function navigationTarget(
  proc: { procedure: { url: string; steps?: { url?: string }[] }; stepIndex: number } | undefined,
  direction: 'next' | 'previous',
): string | undefined {
  const steps = proc?.procedure.steps;
  if (!proc || !steps?.length) return undefined;
  if (direction === 'next') return steps[proc.stepIndex]?.url;
  if (proc.stepIndex > 1) return steps[proc.stepIndex - 2]?.url;
  return proc.stepIndex === 1 ? proc.procedure.url : undefined;
}

export function pageText(
  data: DocsData,
  page: DocPage,
  maxChars: number,
  heading?: string,
): string {
  let chunks = data.chunksByPage.get(page.id) ?? [];
  if (heading) {
    const h = heading.toLowerCase().replace(/^#/, '');
    const filtered = chunks.filter(
      (c) => c.anchor.toLowerCase() === h || c.heading.toLowerCase().includes(h),
    );
    if (filtered.length) chunks = filtered;
  }
  let out = '';
  let lastHeading: string | null = null;
  for (const c of chunks) {
    const block = (c.heading !== lastHeading && c.heading ? `\n## ${c.heading}\n` : '') + c.text;
    lastHeading = c.heading;
    if (out.length + block.length > maxChars) {
      out += block.slice(0, Math.max(0, maxChars - out.length)) + '\n…[truncated]';
      break;
    }
    out += block + '\n';
  }
  return out.trim();
}
