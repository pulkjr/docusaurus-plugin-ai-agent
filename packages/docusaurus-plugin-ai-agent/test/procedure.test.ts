import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseIncludes, resolveProcedures, type DocMeta } from '../src/node/procedure.js';
import { DEFAULT_OPTIONS } from '../src/options.js';

const opts = DEFAULT_OPTIONS.procedure;

describe('parseIncludes', () => {
  it('reads include:: lines in order', () => {
    const md =
      'intro\ninclude::[One](./one.md)\n  include::[](../shared/two.md#x)\nnot include::[x](y.md) inline';
    expect(parseIncludes(md, opts.includePattern)).toEqual([
      { title: 'One', ref: './one.md' },
      { title: '', ref: '../shared/two.md#x' },
    ]);
  });
});

describe('resolveProcedures', () => {
  it('prefers the copied file inside the procedure dir, then the original path', async () => {
    const site = mkdtempSync(path.join(tmpdir(), 'aiagent-'));
    mkdirSync(path.join(site, 'docs/proc'), { recursive: true });
    mkdirSync(path.join(site, 'docs/shared'), { recursive: true });
    writeFileSync(
      path.join(site, 'docs/proc/index.md'),
      '---\ntype: procedure\n---\ninclude::[Local](./a.md)\ninclude::[Shared](../shared/b.md)\ninclude::[Orig only](../shared/c.md)\ninclude::[Missing](./zzz.md)\n',
    );
    const doc = (source: string, permalink: string, fm: Record<string, unknown> = {}): DocMeta => ({
      source,
      permalink,
      title: path.basename(source),
      frontMatter: fm,
      tags: [],
    });
    const docs = [
      doc('@site/docs/proc/index.md', '/docs/proc', { type: 'procedure' }),
      doc('@site/docs/proc/a.md', '/docs/proc/a'),
      doc('@site/docs/shared/b.md', '/docs/shared/b'),
      doc('@site/docs/proc/b.md', '/docs/proc/b'),
      doc('@site/docs/shared/c.md', '/docs/shared/c'),
    ];
    const res = await resolveProcedures(site, docs, opts);
    expect(res.get('/docs/proc')).toEqual([
      { title: 'Local', url: '/docs/proc/a' },
      { title: 'Shared', url: '/docs/proc/b', copyOf: '/docs/shared/b' },
      { title: 'Orig only', url: '/docs/shared/c' },
      { title: 'Missing', url: undefined },
    ]);
  });
});
