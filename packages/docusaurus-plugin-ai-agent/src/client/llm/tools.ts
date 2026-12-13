import type { AgentToolName } from '../../shared/types.js';
import { findPage, findProcedure, normalizePath, pageText, type DocsData } from '../data.js';
import type { SearchClient } from '../search/searchClient.js';
import type { ToolDefinition } from './types.js';

export const TOOL_DEFINITIONS: Record<AgentToolName, ToolDefinition> = {
  search_docs: {
    type: 'function',
    function: {
      name: 'search_docs',
      description:
        'Keyword search over this documentation site. Returns matching sections with URLs and excerpts. Try several short keyword queries (product names, error strings, service names) if the first finds nothing.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Keywords to search for' },
          limit: {
            type: 'integer',
            minimum: 1,
            maximum: 15,
            description: 'Max results (default 8)',
          },
          type: {
            type: 'string',
            description: 'Optional page type filter, e.g. "procedure"',
          },
        },
        required: ['query'],
        additionalProperties: false,
      },
    },
  },
  get_doc: {
    type: 'function',
    function: {
      name: 'get_doc',
      description:
        'Read the full text of a documentation page (or one section of it) by URL path, as returned by search_docs.',
      parameters: {
        type: 'object',
        properties: {
          url: {
            type: 'string',
            description: 'Page URL path, e.g. /docs/runbooks/restart-vcenter',
          },
          heading: {
            type: 'string',
            description: 'Optional heading text or anchor id to return only that section',
          },
        },
        required: ['url'],
        additionalProperties: false,
      },
    },
  },
  get_procedure: {
    type: 'function',
    function: {
      name: 'get_procedure',
      description:
        'Get the ordered steps (titles + URLs) of a multi-step procedure. Accepts the procedure URL or the URL of any of its steps.',
      parameters: {
        type: 'object',
        properties: { url: { type: 'string', description: 'Procedure or step URL path' } },
        required: ['url'],
        additionalProperties: false,
      },
    },
  },
};

export type ToolImpl = (args: Record<string, unknown>) => Promise<string>;

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

/** Score multiplier for search hits on the page or procedure the user is viewing. */
export const CONTEXT_BOOST = 1.5;

export function createToolImpls(deps: {
  search: SearchClient;
  data: DocsData;
  maxChars: number;
  /** Page paths the user is working in (current page, its procedure and steps). */
  contextUrls?: string[];
}): Record<AgentToolName, ToolImpl> {
  const { search, data, maxChars } = deps;
  const context = new Set((deps.contextUrls ?? []).map((u) => normalizePath(u)));
  const clip = (s: string) => (s.length > maxChars ? s.slice(0, maxChars) + '…[truncated]' : s);

  return {
    async search_docs(args) {
      const query = str(args.query);
      if (!query) return 'Error: query is required';
      const limit = Math.min(15, Math.max(1, Number(args.limit) || 8));
      // Over-fetch, then favour the user's current page/procedure so a generic word
      // like "command" doesn't surface unrelated pages ahead of the step at hand.
      const raw = await search.searchChunks(query, limit * 2, str(args.type) || undefined);
      const inContext = (url: string) => context.has(normalizePath(url));
      const hits = raw
        .map((h) => ({ h, score: h.score * (inContext(h.url) ? CONTEXT_BOOST : 1) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)
        .map(({ h }) => h);
      if (!hits.length) return `No results for "${query}". Try different keywords.`;
      return clip(
        JSON.stringify(
          hits.map((h) => ({
            url: h.url,
            page: h.title,
            section: h.heading || undefined,
            type: h.type,
            ...(inContext(h.url) ? { currentContext: true } : {}),
            excerpt: (data.chunks[h.chunkId]?.text ?? h.snippet).slice(0, 700),
          })),
        ),
      );
    },

    async get_doc(args) {
      const url = str(args.url);
      const page = findPage(data, url);
      if (!page) {
        return `Error: no page at "${url}". Use search_docs to find valid URLs.`;
      }
      const heading = str(args.heading) || (url.includes('#') ? url.split('#')[1] : undefined);
      const proc = findProcedure(data, page);
      const header = [
        `# ${page.title}`,
        `URL: ${page.url}`,
        page.type ? `Type: ${page.type}` : '',
        proc && proc.procedure !== page
          ? `Part of procedure: ${proc.procedure.title} (${proc.procedure.url}), step ${proc.stepIndex} of ${proc.procedure.steps?.length}`
          : '',
      ]
        .filter(Boolean)
        .join('\n');
      return clip(`${header}\n\n${pageText(data, page, maxChars, heading)}`);
    },

    async get_procedure(args) {
      const page = findPage(data, normalizePath(str(args.url)));
      const proc = findProcedure(data, page);
      if (!proc?.procedure.steps)
        return `Error: "${str(args.url)}" is not part of a known procedure.`;
      return JSON.stringify({
        title: proc.procedure.title,
        url: proc.procedure.url,
        steps: proc.procedure.steps.map((s, i) => ({ step: i + 1, title: s.title, url: s.url })),
      });
    },
  };
}
