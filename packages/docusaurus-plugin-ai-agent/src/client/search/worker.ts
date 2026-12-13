/// <reference lib="webworker" />
import { loadDocsData, refreshDocsData } from '../data.js';
import { SearchEngine } from './engine.js';
import type { WorkerRequest, WorkerResponse } from './protocol.js';

let engine: Promise<SearchEngine> | undefined;

const scope = self as unknown as DedicatedWorkerGlobalScope;

scope.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  const reply = (r: WorkerResponse) => scope.postMessage(r);
  try {
    if (msg.type === 'init') {
      engine ??= loadDocsData(msg.dataPath).then((d) => new SearchEngine(d.pages, d.chunks));
      await engine;
      reply({ id: msg.id, ok: true, result: null });
      return;
    }
    if (msg.type === 'reload') {
      // Keep answering from the old index until the new one is ready.
      const next = await refreshDocsData(msg.dataPath).then(
        (d) => new SearchEngine(d.pages, d.chunks),
      );
      engine = Promise.resolve(next);
      reply({ id: msg.id, ok: true, result: null });
      return;
    }
    if (!engine) throw new Error('search worker not initialised');
    const e = await engine;
    if (msg.type === 'search')
      reply({ id: msg.id, ok: true, result: e.search(msg.query, msg.options) });
    else reply({ id: msg.id, ok: true, result: e.searchChunks(msg.query, msg.limit, msg.docType) });
  } catch (err) {
    engine = msg.type === 'init' ? undefined : engine;
    reply({ id: msg.id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
