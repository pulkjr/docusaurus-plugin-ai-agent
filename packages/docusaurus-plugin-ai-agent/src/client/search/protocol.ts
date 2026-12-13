import type { ChunkHit, SearchOptions, SearchResponse } from './engine.js';

export type WorkerRequest =
  | { id: number; type: 'init'; dataPath: string }
  | { id: number; type: 'reload'; dataPath: string }
  | { id: number; type: 'search'; query: string; options?: SearchOptions }
  | { id: number; type: 'searchChunks'; query: string; limit?: number; docType?: string };

export type WorkerResponse =
  | { id: number; ok: true; result: SearchResponse | ChunkHit[] | null }
  | { id: number; ok: false; error: string };
