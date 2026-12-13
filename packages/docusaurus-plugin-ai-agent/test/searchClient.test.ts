import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildDocsData } from '../src/client/data.js';
import type * as DataModule from '../src/client/data.js';
import type { DocChunk, DocPage } from '../src/shared/types.js';

const pages: DocPage[] = [
  {
    id: 0,
    url: '/docs/vcenter',
    title: 'Restart vCenter services',
    tags: [],
    headings: [],
    boost: 1,
    section: 'Runbooks',
  },
];
const chunks: DocChunk[] = [
  { id: 0, pageId: 0, anchor: '', heading: 'Restart', text: 'The vpxd service is stopped.' },
];

vi.mock('../src/client/data.js', async (orig) => {
  const real = await orig<typeof DataModule>();
  return {
    ...real,
    loadDocsData: vi.fn(async () =>
      buildDocsData({ version: 't', pages } as never, { chunks } as never),
    ),
  };
});

/** A Worker that fails while loading its script, like a mis-bundled worker chunk. */
class CrashingWorker {
  onerror: ((ev: ErrorEvent) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  terminated = false;
  static last: CrashingWorker | undefined;
  constructor() {
    CrashingWorker.last = this;
  }
  postMessage() {
    queueMicrotask(() =>
      this.onerror?.({
        message: '__webpack_require__ is not defined',
        preventDefault: () => undefined,
      } as ErrorEvent),
    );
  }
  terminate() {
    this.terminated = true;
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('getSearchClient', () => {
  it('falls back to main-thread search when the worker crashes', async () => {
    vi.stubGlobal('Worker', CrashingWorker);
    const { getSearchClient } = await import('../src/client/search/searchClient.js');
    const client = getSearchClient('/ai-agent/');
    await expect(client.ready).resolves.toBeUndefined();
    const res = await client.searchChunks('vpxd', 5);
    expect(res.map((h) => h.pageId)).toEqual([0]);
    expect(CrashingWorker.last?.terminated).toBe(true);
  });

  it('searches on the main thread when Worker is unavailable', async () => {
    vi.stubGlobal('Worker', undefined);
    const { getSearchClient } = await import('../src/client/search/searchClient.js');
    const res = await getSearchClient('/ai-agent/').search('vcenter');
    expect(res.pages[0]?.title).toBe('Restart vCenter services');
  });
});
