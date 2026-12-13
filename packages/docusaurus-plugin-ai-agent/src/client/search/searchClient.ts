import { loadDocsData, subscribeDocsData } from '../data.js';
import { SearchEngine, type ChunkHit, type SearchOptions, type SearchResponse } from './engine.js';
import type { WorkerRequest, WorkerResponse } from './protocol.js';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/**
 * Keyword search over the build-time index. Runs in a Web Worker when
 * possible so building the index never blocks typing; falls back to the
 * main thread otherwise.
 */
export interface SearchClient {
  ready: Promise<void>;
  search(query: string, options?: SearchOptions): Promise<SearchResponse>;
  searchChunks(query: string, limit?: number, type?: string): Promise<ChunkHit[]>;
  /** Rebuilds the index from the (newer) docs data; searches use the old one until then. */
  reload(): Promise<void>;
}

class WorkerSearchClient implements SearchClient {
  private seq = 0;
  private pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void }
  >();
  ready: Promise<void>;

  constructor(
    private worker: Worker,
    private dataPath: string,
  ) {
    // A worker that fails to load or crashes (bundler quirk, CSP worker-src, old browser)
    // rejects everything pending, so getSearchClient can fall back to the main thread.
    worker.onerror = (ev: ErrorEvent) => {
      ev.preventDefault();
      this.fail(new Error(`search worker failed${ev.message ? `: ${ev.message}` : ''}`));
    };
    worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const p = this.pending.get(ev.data.id);
      if (!p) return;
      this.pending.delete(ev.data.id);
      if (ev.data.ok) p.resolve(ev.data.result);
      else p.reject(new Error(ev.data.error));
    };
    this.ready = this.call({ type: 'init', dataPath }).then(() => undefined);
  }

  private failed: Error | undefined;

  private fail(err: Error) {
    this.failed = err;
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
  }

  private call<T>(req: DistributiveOmit<WorkerRequest, 'id'>): Promise<T> {
    const id = ++this.seq;
    if (this.failed) return Promise.reject(this.failed);
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.worker.postMessage({ ...req, id } as WorkerRequest);
    });
  }

  async reload() {
    await this.ready;
    await this.call({ type: 'reload', dataPath: this.dataPath });
  }

  async search(query: string, options?: SearchOptions) {
    await this.ready;
    return this.call<SearchResponse>({ type: 'search', query, options });
  }

  async searchChunks(query: string, limit?: number, docType?: string) {
    await this.ready;
    return this.call<ChunkHit[]>({ type: 'searchChunks', query, limit, docType });
  }
}

class InlineSearchClient implements SearchClient {
  private engine: Promise<SearchEngine>;
  ready: Promise<void>;
  constructor(private dataPath: string) {
    this.engine = loadDocsData(dataPath).then((d) => new SearchEngine(d.pages, d.chunks));
    this.ready = this.engine.then(() => undefined);
  }
  async reload() {
    const d = await loadDocsData(this.dataPath);
    this.engine = Promise.resolve(new SearchEngine(d.pages, d.chunks));
  }
  async search(query: string, options?: SearchOptions) {
    return (await this.engine).search(query, options);
  }
  async searchChunks(query: string, limit?: number, type?: string) {
    return (await this.engine).searchChunks(query, limit, type);
  }
}

/**
 * Prefers the worker; if it cannot start, the same calls run on the main thread instead,
 * so search keeps working. A data load failure still rejects (the inline client fails too).
 */
class ResilientSearchClient implements SearchClient {
  private impl: Promise<SearchClient>;
  ready: Promise<void>;

  constructor(dataPath: string, worker: Worker | undefined) {
    this.impl = (async () => {
      if (worker) {
        const viaWorker = new WorkerSearchClient(worker, dataPath);
        try {
          await viaWorker.ready;
          return viaWorker;
        } catch {
          worker.terminate();
        }
      }
      const inline = new InlineSearchClient(dataPath);
      await inline.ready;
      return inline;
    })();
    this.ready = this.impl.then(() => undefined);
  }

  async reload() {
    await (await this.impl).reload();
  }

  async search(query: string, options?: SearchOptions) {
    return (await this.impl).search(query, options);
  }

  async searchChunks(query: string, limit?: number, type?: string) {
    return (await this.impl).searchChunks(query, limit, type);
  }
}

const clients = new Map<string, SearchClient>();

export function getSearchClient(dataPath: string): SearchClient {
  let c = clients.get(dataPath);
  if (!c) {
    let worker: Worker | undefined;
    try {
      if (typeof Worker !== 'undefined') {
        worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
      }
    } catch {
      worker = undefined;
    }
    c = new ResilientSearchClient(dataPath, worker);
    // A newer index replaced the cached data: rebuild the search index from it.
    const client = c;
    const off = subscribeDocsData(() => {
      client.reload().catch(() => undefined);
    });
    c.ready.catch(() => {
      clients.delete(dataPath);
      off();
    });
    clients.set(dataPath, c);
  }
  return c;
}
