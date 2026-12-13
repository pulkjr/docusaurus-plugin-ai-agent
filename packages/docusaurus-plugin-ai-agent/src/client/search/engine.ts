import MiniSearch, { type SearchResult } from 'minisearch';
import type { DocChunk, DocPage } from '../../shared/types.js';

export interface SearchOptions {
  limit?: number;
  section?: string;
  type?: string;
}

export interface ChunkHit {
  chunkId: number;
  pageId: number;
  url: string;
  anchor: string;
  title: string;
  heading: string;
  section?: string;
  type?: string;
  snippet: string;
  terms: string[];
  score: number;
}

export interface PageHit {
  pageId: number;
  url: string;
  title: string;
  section?: string;
  type?: string;
  score: number;
  terms: string[];
  /** Best matching sections of the page, best first. */
  hits: ChunkHit[];
  /** Other URLs with identical content (e.g. procedure step copies). */
  duplicates?: string[];
}

export interface SearchResponse {
  query: string;
  total: number;
  pages: PageHit[];
  facets: { sections: Record<string, number>; types: Record<string, number> };
}

interface IndexedChunk {
  id: number;
  title: string;
  heading: string;
  text: string;
  tags: string;
}

const SNIPPET = 180;

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function makeSnippet(text: string, terms: string[]): string {
  const flat = text.replace(/```/g, '').replace(/\s+/g, ' ').trim();
  if (!terms.length) return flat.slice(0, SNIPPET);
  const re = new RegExp(terms.map(escapeRe).join('|'), 'i');
  const m = re.exec(flat);
  const idx = m?.index ?? 0;
  const start = Math.max(0, idx - 60);
  const end = Math.min(flat.length, start + SNIPPET);
  return (start > 0 ? '…' : '') + flat.slice(start, end) + (end < flat.length ? '…' : '');
}

export class SearchEngine {
  private ms: MiniSearch<IndexedChunk>;
  private pages: DocPage[];
  private chunks: DocChunk[];
  /** pageId → canonical pageId for pages with identical title + content. */
  private canonical = new Map<number, number>();
  private duplicatesOf = new Map<number, string[]>();

  constructor(pages: DocPage[], chunks: DocChunk[]) {
    this.pages = pages;
    this.chunks = chunks;
    this.dedupe();
    this.ms = new MiniSearch<IndexedChunk>({
      fields: ['title', 'heading', 'text', 'tags'],
      storeFields: [],
      searchOptions: {
        boost: { title: 4, heading: 2.5, tags: 2, text: 1 },
        prefix: (term) => term.length > 2,
        fuzzy: (term) => (term.length > 4 ? 0.2 : false),
        boostDocument: (id) => this.pageOfChunk(Number(id))?.boost ?? 1,
      },
    });
    this.ms.addAll(
      chunks.map((c) => {
        const page = pages[c.pageId];
        return {
          id: c.id,
          title: page?.title ?? '',
          heading: c.heading,
          text: c.text,
          tags: [...(page?.tags ?? []), page?.type ?? ''].join(' '),
        };
      }),
    );
  }

  /**
   * Procedures copy shared step files into their own folder, so the same
   * content exists at several URLs. Collapse them in results, preferring the
   * copy that belongs to a procedure (keeps the user in procedure context).
   */
  private dedupe() {
    const text = new Map<number, string>();
    for (const c of this.chunks)
      text.set(c.pageId, (text.get(c.pageId) ?? '') + c.heading + c.text);
    const bySig = new Map<string, DocPage[]>();
    for (const p of this.pages) {
      const sig = `${p.title}\u0000${text.get(p.id) ?? ''}`;
      bySig.set(sig, [...(bySig.get(sig) ?? []), p]);
    }
    for (const group of bySig.values()) {
      if (group.length < 2) continue;
      const best = group.find((p) => p.partOf?.length) ?? group[0]!;
      this.duplicatesOf.set(
        best.id,
        group.filter((p) => p !== best).map((p) => p.url),
      );
      for (const p of group) if (p !== best) this.canonical.set(p.id, best.id);
    }
  }

  private pageOfChunk(id: number): DocPage | undefined {
    const c = this.chunks[id];
    return c ? this.pages[c.pageId] : undefined;
  }

  search(query: string, opts: SearchOptions = {}): SearchResponse {
    const q = query.trim();
    const empty: SearchResponse = {
      query: q,
      total: 0,
      pages: [],
      facets: { sections: {}, types: {} },
    };
    if (!q) return empty;
    let raw: SearchResult[] = this.ms.search(q, { combineWith: 'AND' });
    if (!raw.length) raw = this.ms.search(q, { combineWith: 'OR' });

    const byPage = new Map<number, PageHit>();
    const facets = { sections: {} as Record<string, number>, types: {} as Record<string, number> };
    for (const r of raw) {
      const chunk = this.chunks[Number(r.id)];
      const page = chunk ? this.pages[chunk.pageId] : undefined;
      if (!chunk || !page || this.canonical.has(page.id)) continue;
      let hit = byPage.get(page.id);
      if (!hit) {
        if (page.section) facets.sections[page.section] = (facets.sections[page.section] ?? 0) + 1;
        if (page.type) facets.types[page.type] = (facets.types[page.type] ?? 0) + 1;
        if (opts.section && page.section !== opts.section) continue;
        if (opts.type && page.type !== opts.type) continue;
        hit = {
          pageId: page.id,
          url: page.url,
          title: page.title,
          section: page.section,
          type: page.type,
          score: r.score,
          terms: [],
          hits: [],
          duplicates: this.duplicatesOf.get(page.id),
        };
        byPage.set(page.id, hit);
      }
      hit.terms = Array.from(new Set([...hit.terms, ...r.terms]));
      if (hit.hits.length < 3) {
        hit.hits.push({
          chunkId: chunk.id,
          pageId: page.id,
          url: chunk.anchor ? `${page.url}#${chunk.anchor}` : page.url,
          anchor: chunk.anchor,
          title: page.title,
          heading: chunk.heading,
          section: page.section,
          type: page.type,
          snippet: makeSnippet(chunk.text, r.terms),
          terms: r.terms,
          score: r.score,
        });
      }
    }
    const pages = Array.from(byPage.values()).sort((a, b) => b.score - a.score);
    return {
      query: q,
      total: pages.length,
      pages: opts.limit ? pages.slice(0, opts.limit) : pages,
      facets,
    };
  }

  /** Flat chunk-level results, used by the agent's search_docs tool. */
  searchChunks(query: string, limit = 8, type?: string): ChunkHit[] {
    const res = this.search(query, { type });
    return res.pages
      .flatMap((p) => p.hits)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }
}
