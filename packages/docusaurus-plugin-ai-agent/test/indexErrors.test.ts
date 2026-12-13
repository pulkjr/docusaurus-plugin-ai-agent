// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadDocsData } from '../src/client/data.js';
import { IndexLoadError } from '../src/client/indexErrors.js';
import { lastError, resetDiagnostics } from '../src/client/diagnostics.js';
import {
  API_ERROR_HEADLINE,
  ApiError,
  classifyHttpError,
  toApiError,
  type ApiErrorKind,
} from '../src/client/llm/errors.js';

const matcher = { statuses: [423], messagePattern: 'locked' };
const pointer = { version: 'v1', manifest: 'manifest.abc.json', chunks: 'chunks.abc.json' };
const manifest = { version: 'v1', pages: [] };
const chunks = { chunks: [] };

type Reply = Response | Error;
function stubFetch(routes: Record<string, Reply>) {
  vi.stubGlobal('fetch', async (url: string) => {
    const hit = Object.entries(routes).find(([k]) => url.endsWith(k));
    const r = hit?.[1] ?? new Response('', { status: 404 });
    if (r instanceof Error) throw r;
    return r.clone();
  });
}
const json = (v: unknown) => new Response(JSON.stringify(v));

let n = 0;
const fresh = () => `/idx${++n}/`; // loadDocsData caches per path

afterEach(() => {
  vi.unstubAllGlobals();
  resetDiagnostics();
});

async function failure(routes: Record<string, Reply>): Promise<IndexLoadError> {
  stubFetch(routes);
  const err = await loadDocsData(fresh()).catch((e: unknown) => e);
  expect(err).toBeInstanceOf(IndexLoadError);
  return err as IndexLoadError;
}

const good = {
  'index.json': json(pointer),
  'manifest.abc.json': json(manifest),
  'chunks.abc.json': json(chunks),
};

describe('index load failures', () => {
  const cases: [string, Record<string, Reply>, string, RegExp][] = [
    [
      'network',
      { ...good, 'index.json': new TypeError('Failed to fetch') },
      'index-network',
      /download/,
    ],
    [
      'index.json 404',
      { ...good, 'index.json': new Response('', { status: 404 }) },
      'index-missing',
      /index\.json.*HTTP 404/,
    ],
    [
      'hashed file 404',
      { ...good, 'chunks.abc.json': new Response('', { status: 404 }) },
      'index-missing',
      /chunks\.abc\.json.*HTTP 404.*mid-deploy/,
    ],
    [
      'HTML catch-all',
      { ...good, 'index.json': new Response('<!doctype html><html>') },
      'index-missing',
      /web page instead of data/,
    ],
    [
      'bad JSON',
      { ...good, 'manifest.abc.json': new Response('{nope') },
      'index-invalid',
      /not valid JSON/,
    ],
    [
      'bad shape',
      { ...good, 'manifest.abc.json': json({ nope: 1 }) },
      'index-invalid',
      /unexpected contents/,
    ],
  ];
  const seen: string[] = [];

  it.each(cases)('%s', async (_n, routes, kind, re) => {
    const err = await failure(routes);
    expect(err.kind).toBe(kind);
    expect(err.message).toMatch(re);
    expect(err.message).toContain('docs search index');
    expect(err.message).not.toMatch(/LLM|endpoint|CORS/i);
    expect(lastError()).toMatchObject({ source: 'index', kind });
    seen.push(err.message);
    expect(new Set(seen).size).toBe(seen.length);
  });

  it('loads when everything is fine, and maps to its own ApiError kind', async () => {
    stubFetch(good);
    await expect(loadDocsData(fresh())).resolves.toMatchObject({ version: 'v1' });
    const api = toApiError(await failure({}));
    expect(api.kind).toBe('index');
    expect(api.message).not.toMatch(/LLM|endpoint|CORS/i);
  });
});

describe('LLM error kinds', () => {
  const byKind: Record<ApiErrorKind, ApiError> = {
    keyLocked: classifyHttpError(423, '{"error":"key is locked"}', matcher),
    invalidKey: classifyHttpError(401, '{"error":"bad key"}', matcher),
    rateLimited: classifyHttpError(429, '', matcher),
    badRequest: classifyHttpError(400, '{"message":"bad model"}', matcher),
    server: classifyHttpError(502, 'bad gateway', matcher),
    network: toApiError(new TypeError('Failed to fetch')),
    stream: new ApiError('stream', 'upstream closed'),
    aborted: toApiError(new DOMException('x', 'AbortError')),
    index: new ApiError('index', 'The docs search index file x was not available.'),
  };

  it.each(Object.keys(byKind) as ApiErrorKind[])('%s has its own kind and headline', (k) => {
    expect(byKind[k].kind).toBe(k);
    expect(API_ERROR_HEADLINE[k]).toBeTruthy();
  });

  it('headlines are distinct', () => {
    const all = Object.values(API_ERROR_HEADLINE);
    expect(new Set(all).size).toBe(all.length);
  });

  it('network names the endpoint and CORS; the others do not blame CORS', () => {
    expect(byKind.network.message).toMatch(/CORS/);
    for (const k of Object.keys(byKind) as ApiErrorKind[]) {
      if (k !== 'network') expect(byKind[k].message).not.toMatch(/CORS/);
    }
  });

  it('masks secrets echoed by the server', () => {
    const e = classifyHttpError(
      500,
      '{"error":{"message":"failed Authorization: Bearer abcdef0123456789abcdef"}}',
      matcher,
    );
    expect(e.message).not.toContain('abcdef0123456789abcdef');
  });
});
