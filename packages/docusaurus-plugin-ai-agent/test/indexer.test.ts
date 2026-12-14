import { describe, expect, it } from 'vitest';
import { buildIndexData, shouldIndex, type PageInput } from '../src/node/indexer.js';
import { DEFAULT_OPTIONS, type PluginOptions } from '../src/options.js';

const opts = DEFAULT_OPTIONS as PluginOptions;

const input = (
  url: string,
  title: string,
  fm: Record<string, unknown> = {},
  headings: { id: string; text: string }[] = [],
): PageInput => ({
  url,
  meta: { source: '', permalink: url, title, frontMatter: fm, tags: [{ label: 't' }] },
  page: {
    title,
    breadcrumbs: ['Section'],
    headings: headings.map((h) => ({ ...h, level: 2 })),
    sections: [{ anchor: '', heading: title, level: 1, text: `${title} body` }],
  },
});

describe('shouldIndex', () => {
  it('applies prefix and **/segment patterns relative to baseUrl', () => {
    const idx = { ...opts.index };
    expect(shouldIndex('/base/docs/a', '/base/', idx)).toBe(true);
    expect(shouldIndex('/base/docs/tags/x', '/base/', idx)).toBe(false);
    expect(shouldIndex('/base/docs/tags', '/base/', idx)).toBe(false);
    expect(shouldIndex('/base/search', '/base/', idx)).toBe(false);
    expect(shouldIndex('/base/searching', '/base/', idx)).toBe(true);
    expect(shouldIndex('/base/404', '/base/', idx)).toBe(false);
    expect(shouldIndex('/base/blog/x', '/base/', { ...idx, includeRoutes: ['/docs'] })).toBe(false);
  });
});

describe('buildIndexData', () => {
  it('builds pages, chunks, boosts and procedure links', () => {
    const steps = new Map([
      [
        '/docs/proc',
        [
          { title: 'Step A', url: '/docs/proc/a/', copyOf: '/docs/shared/a/' },
          { title: 'Inline Step', url: undefined },
          { title: 'Nowhere', url: undefined },
        ],
      ],
    ]);
    const { manifest, chunks } = buildIndexData(
      [
        input('/docs/proc/', 'Proc', { type: 'procedure' }, [
          { id: 'inline-step', text: 'Inline Step' },
        ]),
        input('/docs/proc/a', 'A'),
        input('/docs/proc/a/', 'A duplicate'),
      ],
      steps,
      opts,
      '/',
    );
    expect(manifest.pages).toHaveLength(2);
    const proc = manifest.pages.find((p) => p.url === '/docs/proc')!;
    expect(proc.type).toBe('procedure');
    expect(proc.boost).toBe(1.25);
    expect(proc.section).toBe('Section');
    expect(proc.steps).toEqual([
      { title: 'Step A', url: '/docs/proc/a', copyOf: '/docs/shared/a' },
      { title: 'Inline Step', url: '/docs/proc#inline-step' },
      { title: 'Nowhere', url: undefined },
    ]);
    expect(manifest.pages.find((p) => p.url === '/docs/proc/a')!.partOf).toEqual(['/docs/proc']);
    expect(manifest.pages.find((p) => p.url === '/docs/proc/a')!.copyOf).toBe('/docs/shared/a');
    expect(proc.copyOf).toBeUndefined();
    expect(chunks.chunks).toHaveLength(2);
    expect(chunks.chunks.every((c, i) => c.id === i)).toBe(true);
  });
});
