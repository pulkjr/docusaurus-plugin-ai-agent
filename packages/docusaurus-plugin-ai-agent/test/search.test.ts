import { describe, expect, it } from 'vitest';
import { SearchEngine, makeSnippet } from '../src/client/search/engine.js';
import {
  buildDocsData,
  findPage,
  findProcedure,
  navigationTarget,
  normalizePath,
  pageText,
} from '../src/client/data.js';
import { createToolImpls } from '../src/client/llm/tools.js';
import type { DocChunk, DocPage } from '../src/shared/types.js';

const pages: DocPage[] = [
  {
    id: 0,
    url: '/docs/vcenter',
    title: 'Restart vCenter services',
    tags: ['outage'],
    headings: [],
    boost: 1,
    section: 'Runbooks',
  },
  {
    id: 1,
    url: '/docs/proc',
    title: 'Patch ESXi host',
    tags: [],
    headings: [],
    boost: 1.25,
    type: 'procedure',
    section: 'Procedures',
    steps: [{ title: 'Maintenance', url: '/docs/proc/mm' }],
  },
  {
    id: 2,
    url: '/docs/proc/mm',
    title: 'Enter maintenance mode',
    tags: [],
    headings: [],
    boost: 1,
    partOf: ['/docs/proc'],
    section: 'Procedures',
  },
];
const chunks: DocChunk[] = [
  {
    id: 0,
    pageId: 0,
    anchor: '',
    heading: 'Restart vCenter services',
    text: 'Use when the vSphere client returns 503.',
  },
  {
    id: 1,
    pageId: 0,
    anchor: 'restart-vpxd',
    heading: 'Restart vpxd',
    text: '```\nservice-control --stop vmware-vpxd\n```',
  },
  {
    id: 2,
    pageId: 1,
    anchor: '',
    heading: 'Patch ESXi host',
    text: 'Monthly patching. Requires maintenance mode.',
  },
  {
    id: 3,
    pageId: 2,
    anchor: '',
    heading: 'Enter maintenance mode',
    text: 'Set-VMHost -State Maintenance',
  },
];
const engine = new SearchEngine(pages, chunks);

describe('SearchEngine', () => {
  it('groups hits by page with anchors and snippets', () => {
    const res = engine.search('vpxd');
    expect(res.pages[0]).toMatchObject({
      url: '/docs/vcenter',
      hits: [{ url: '/docs/vcenter#restart-vpxd' }],
    });
    expect(res.pages[0]!.hits[0]!.snippet).toContain('vmware-vpxd');
  });

  it('is fuzzy/prefix tolerant and falls back to OR', () => {
    expect(engine.search('vcentr').total).toBeGreaterThan(0);
    expect(engine.search('maint').total).toBe(2);
    expect(engine.search('vpxd nonexistentword').total).toBe(1);
  });

  it('filters by type/section while reporting facets for all', () => {
    const res = engine.search('maintenance', { type: 'procedure' });
    expect(res.pages.map((p) => p.url)).toEqual(['/docs/proc']);
    expect(res.facets.sections).toEqual({ Procedures: 2 });
  });

  it('returns empty for blank queries', () => {
    expect(engine.search('  ').total).toBe(0);
  });
});

describe('makeSnippet', () => {
  it('centres on the first match', () => {
    const text = 'x '.repeat(200) + 'needle here';
    expect(makeSnippet(text, ['needle'])).toMatch(/^….*needle here$/);
  });
});

describe('docs data helpers', () => {
  const data = buildDocsData({ version: '1', pages }, { version: '1', chunks });

  it('normalizes paths', () => {
    expect(normalizePath('https://x.y/docs/a/?q=1#h')).toBe('/docs/a');
    expect(normalizePath('/docs/a/index.html')).toBe('/docs/a');
    expect(normalizePath('/')).toBe('/');
  });

  it('finds procedures from overview and step pages', () => {
    expect(findProcedure(data, findPage(data, '/docs/proc/'))).toMatchObject({ stepIndex: 0 });
    expect(findProcedure(data, findPage(data, '/docs/proc/mm'))).toMatchObject({
      stepIndex: 1,
      procedure: { url: '/docs/proc' },
    });
    expect(findProcedure(data, findPage(data, '/docs/vcenter'))).toBeUndefined();
  });

  it('pageText truncates and filters by heading', () => {
    const page = pages[0]!;
    expect(pageText(data, page, 1000, 'restart-vpxd')).toContain('vmware-vpxd');
    expect(pageText(data, page, 1000, 'restart-vpxd')).not.toContain('503');
    expect(pageText(data, page, 20)).toMatch(/truncated/);
  });

  it('agent tools return grounded data', async () => {
    const tools = createToolImpls({
      data,
      maxChars: 5000,
      search: {
        ready: Promise.resolve(),
        search: async (q) => engine.search(q),
        searchChunks: async (q, l, t) => engine.searchChunks(q, l, t),
      },
    });
    const hits = JSON.parse(await tools.search_docs({ query: 'vpxd' }));
    expect(hits[0]).toMatchObject({
      url: '/docs/vcenter#restart-vpxd',
      page: 'Restart vCenter services',
    });
    expect(await tools.get_doc({ url: '/docs/proc/mm' })).toMatch(
      /Part of procedure: Patch ESXi host .* step 1 of 1/,
    );
    expect(await tools.get_doc({ url: '/nope' })).toMatch(/^Error:/);
    expect(JSON.parse(await tools.get_procedure({ url: '/docs/proc/mm' })).steps).toEqual([
      { step: 1, title: 'Maintenance', url: '/docs/proc/mm' },
    ]);
    expect(await tools.search_docs({})).toMatch(/^Error/);
  });
});

describe('navigationTarget', () => {
  const procedure = {
    url: '/p',
    steps: [{ url: '/p/a' }, { url: '/p/b' }, { url: '/p/c' }],
  };
  it.each([
    [0, 'next', '/p/a'],
    [1, 'next', '/p/b'],
    [3, 'next', undefined],
    [3, 'previous', '/p/b'],
    [1, 'previous', '/p'],
    [0, 'previous', undefined],
  ] as const)('step %i %s → %s', (stepIndex, dir, want) => {
    expect(navigationTarget({ procedure, stepIndex }, dir)).toBe(want);
  });
  it('is undefined outside a procedure', () => {
    expect(navigationTarget(undefined, 'next')).toBeUndefined();
  });
});

describe('search_docs context boost', () => {
  it('ranks hits from the current procedure above slightly better unrelated hits', async () => {
    const hit = (url: string, title: string, score: number) => ({
      chunkId: 0,
      pageId: 0,
      url,
      anchor: '',
      title,
      heading: '',
      snippet: title,
      terms: [],
      score,
    });
    const fake = {
      ready: Promise.resolve(),
      search: async () => ({
        query: '',
        total: 0,
        pages: [],
        facets: { sections: {}, types: {} },
      }),
      searchChunks: async () => [
        hit('/docs/ai-agent/writing-skills#format', 'Writing agent skills', 10),
        hit('/docs/proc/mm#run', 'Enter maintenance mode', 8),
      ],
    };
    const run = async (contextUrls?: string[]) =>
      JSON.parse(
        await createToolImpls({
          data: buildDocsData({ version: '1', pages }, { version: '1', chunks }),
          maxChars: 5000,
          search: fake,
          contextUrls,
        }).search_docs({
          query: 'command error',
        }),
      ) as { page: string; currentContext?: boolean }[];

    expect((await run())[0]!.page).toBe('Writing agent skills');
    const boosted = await run(['/docs/proc', '/docs/proc/mm/']);
    expect(boosted[0]).toMatchObject({ page: 'Enter maintenance mode', currentContext: true });
    expect(boosted[1]!.currentContext).toBeUndefined();
  });
});

describe('duplicate collapsing', () => {
  it('collapses identical step copies, preferring the procedure copy', () => {
    const ps: DocPage[] = [
      { id: 0, url: '/docs/shared/mm', title: 'MM', tags: [], headings: [], boost: 1 },
      {
        id: 1,
        url: '/docs/proc/mm',
        title: 'MM',
        tags: [],
        headings: [],
        boost: 1,
        partOf: ['/docs/proc'],
      },
      { id: 2, url: '/docs/other', title: 'MM', tags: [], headings: [], boost: 1 },
    ];
    const cs: DocChunk[] = [
      { id: 0, pageId: 0, anchor: '', heading: 'MM', text: 'enter maintenance' },
      { id: 1, pageId: 1, anchor: '', heading: 'MM', text: 'enter maintenance' },
      { id: 2, pageId: 2, anchor: '', heading: 'MM', text: 'different maintenance text' },
    ];
    const res = new SearchEngine(ps, cs).search('maintenance');
    expect(res.pages.map((p) => p.url).sort()).toEqual(['/docs/other', '/docs/proc/mm']);
    expect(res.pages.find((p) => p.url === '/docs/proc/mm')!.duplicates).toEqual([
      '/docs/shared/mm',
    ]);
  });
});
