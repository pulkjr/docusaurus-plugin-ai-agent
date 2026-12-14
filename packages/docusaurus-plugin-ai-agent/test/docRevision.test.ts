import { describe, expect, it, vi } from 'vitest';
import {
  formatSummary,
  ownersOf,
  parseCadenceDays,
  parseReviewDate,
  resolveOwners,
  reviewProblems,
  summarizeOwnership,
} from '../src/node/ownership.js';
import { lastCommits, parseLastCommits, SHALLOW_NOTE } from '../src/node/revision.js';
import { buildIndexData, isoFromDocs, type PageInput } from '../src/node/indexer.js';
import { DEFAULT_OPTIONS, validateOptions, type PluginOptions } from '../src/options.js';
import { revisionOf, revisionText } from '../src/client/revision.js';
import { improvementEmailMessages, improvementEmailTemplate } from '../src/client/ownerEmail.js';
import { incidentNotes, addRunNote, runNotes, type PageNote } from '../src/client/annotations.js';
import { addEntry, createIncident, pinPage } from '../src/client/incident.js';
import { proceduresUsed, reportMarkdown, incidentRecord } from '../src/client/incidentReport.js';
import { saveProcessNote } from '../src/client/saveNote.js';
import { incidents } from '../src/client/useIncidents.js';
import { buildDocsData } from '../src/client/data.js';
import { citedUrls } from '../src/client/citations.js';

vi.mock('../src/client/useIncidents.js', () => ({
  incidents: { logTo: vi.fn(() => true), actor: () => 'Ana' },
}));

const opts = (docsOwner?: string) => ({ ...DEFAULT_OPTIONS, docsOwner }) as PluginOptions;

const input = (
  url: string,
  fm: Record<string, unknown> = {},
  meta: Record<string, unknown> = {},
): PageInput => ({
  url,
  meta: {
    source: `@site/docs${url.replace('/docs', '')}.md`,
    permalink: url,
    title: url,
    frontMatter: fm,
    tags: [],
    ...meta,
  },
  page: {
    title: url,
    breadcrumbs: [],
    headings: [],
    sections: [{ anchor: '', heading: url, level: 1, text: url }],
  },
});

describe('owner resolution (plan E4, D5)', () => {
  it('uses the doc, then its procedure, then docsOwner', () => {
    expect(resolveOwners({ doc: 'a@x.com', procedure: ['p@x.com'], docsOwner: 'd@x.com' })).toEqual(
      {
        owners: ['a@x.com'],
        source: 'doc',
      },
    );
    expect(resolveOwners({ doc: undefined, procedure: ['p@x.com'], docsOwner: 'd@x.com' })).toEqual(
      {
        owners: ['p@x.com'],
        source: 'procedure',
      },
    );
    expect(resolveOwners({ doc: undefined, docsOwner: 'd@x.com' })).toEqual({
      owners: ['d@x.com'],
      source: 'default',
    });
    expect(resolveOwners({ doc: undefined })).toEqual({ owners: [] });
  });

  it('keeps several owners and ignores invalid values', () => {
    expect(resolveOwners({ doc: 'a@x.com; b@x.com, a@x.com' }).owners).toEqual([
      'a@x.com',
      'b@x.com',
    ]);
    for (const bad of [42, {}, true, '  ', [3, null]]) {
      expect(resolveOwners({ doc: bad, docsOwner: 'd@x.com' })).toEqual({
        owners: ['d@x.com'],
        source: 'default',
      });
    }
    expect(ownersOf(['x@y.com', 7])).toEqual(['x@y.com']);
  });

  it('applies the chain in the manifest, with ownerSource', () => {
    const { manifest } = buildIndexData(
      [
        input('/docs/p', { type: 'procedure', owner: 'ops@x.com' }),
        input('/docs/p/a'),
        input('/docs/q', { owner: 7 }),
        input('/docs/r', { owner: 'me@x.com' }),
      ],
      new Map([['/docs/p', [{ title: 'A', url: '/docs/p/a' }]]]),
      opts('docs-team@x.com'),
      '/',
    );
    const by = (u: string) => manifest.pages.find((p) => p.url === u)!;
    expect([by('/docs/p').owners, by('/docs/p').ownerSource]).toEqual([['ops@x.com'], 'doc']);
    expect([by('/docs/p/a').owners, by('/docs/p/a').ownerSource]).toEqual([
      ['ops@x.com'],
      'procedure',
    ]);
    expect([by('/docs/q').owners, by('/docs/q').ownerSource]).toEqual([
      ['docs-team@x.com'],
      'default',
    ]);
    expect(by('/docs/r').ownerSource).toBe('doc');
  });

  it('a step of a procedure that itself uses the default gets the default', () => {
    const { manifest } = buildIndexData(
      [input('/docs/p', { type: 'procedure' }), input('/docs/p/a')],
      new Map([['/docs/p', [{ title: 'A', url: '/docs/p/a' }]]]),
      opts('docs-team@x.com'),
      '/',
    );
    expect(manifest.pages.map((p) => p.ownerSource)).toEqual(['default', 'default']);
  });

  it('leaves owners empty when no docsOwner is set', () => {
    const { manifest } = buildIndexData([input('/docs/q')], new Map(), opts(), '/');
    expect(manifest.pages[0]!.owners).toBeUndefined();
    expect(manifest.pages[0]!.ownerSource).toBeUndefined();
  });

  it('accepts docsOwner as an option', () => {
    const validate = (o: object) =>
      validateOptions({ validate: (schema, v) => schema.validate(v).value, options: o } as never);
    expect(validate({ docsOwner: ' docs-team@example.com ' }).docsOwner).toBe(
      'docs-team@example.com',
    );
    expect(validate({}).docsOwner).toBeUndefined();
  });
});

describe('review cadence', () => {
  it('parses d, w, m and y and rejects the rest', () => {
    expect(parseCadenceDays('90d')).toBe(90);
    expect(parseCadenceDays('12w')).toBe(84);
    expect(parseCadenceDays('6m')).toBe(180);
    expect(parseCadenceDays(' 1Y ')).toBe(365);
    for (const bad of ['90', 'd', '0d', '-5d', '1.5y', '3 months', 90, null, '99999d']) {
      expect(parseCadenceDays(bad)).toBeNull();
    }
  });

  it('reads lastReviewed from strings and YAML dates only', () => {
    expect(parseReviewDate('2026-09-01')).toBe('2026-09-01');
    expect(parseReviewDate(new Date('2026-09-01T00:00:00Z'))).toBe('2026-09-01');
    for (const bad of ['yesterday', '2026-13-45', '2026-02-30', '2025-02-29', 5, undefined]) {
      expect(parseReviewDate(bad)).toBeNull();
    }
    expect(parseReviewDate('2024-02-29')).toBe('2024-02-29');
    // A time zone never shifts the day as written; a YAML Date is read by its UTC date.
    expect(parseReviewDate('2026-03-01T23:30:00-05:00')).toBe('2026-03-01');
    expect(parseReviewDate('2026-03-01T00:30:00+09:00')).toBe('2026-03-01');
    expect(parseReviewDate(new Date('2026-03-01T23:30:00-05:00'))).toBe('2026-03-02');
    expect(parseReviewDate(new Date('x'))).toBeNull();
  });

  it('computes reviewDue and the summary from the build date', () => {
    const { manifest } = buildIndexData(
      [
        input('/docs/old', { lastReviewed: '2026-01-01', reviewCadence: '90d' }),
        input('/docs/new', { lastReviewed: '2026-12-01', reviewCadence: '90d' }),
        input('/docs/bad', { lastReviewed: '2026-01-01', reviewCadence: 'often' }),
        input('/docs/nodate', { reviewCadence: '90d' }),
      ],
      new Map(),
      opts('d@x.com'),
      '/',
    );
    const by = (u: string) => manifest.pages.find((p) => p.url === u)!;
    expect(by('/docs/old').reviewDue).toBe('2026-04-01');
    expect(by('/docs/old').reviewCadence).toBe('90d');
    expect(by('/docs/bad').reviewCadence).toBeUndefined();
    expect(by('/docs/nodate').reviewDue).toBeUndefined();
    const problems = reviewProblems([
      { permalink: '/docs/bad', frontMatter: { reviewCadence: 'often' } },
      { permalink: '/docs/badr', frontMatter: { lastReviewed: 'soon' } },
      { permalink: '/docs/ok', frontMatter: { reviewCadence: '1y', lastReviewed: '2026-01-01' } },
    ]);
    expect(problems).toEqual({ badCadence: ['/docs/bad'], badReviewed: ['/docs/badr'] });
    const s = summarizeOwnership(manifest.pages, new Date('2026-12-13T00:00:00Z'), problems);
    expect(s.overdue.map((o) => o.url)).toEqual(['/docs/old']);
    expect(s.defaultOwner).toHaveLength(4);
  });
});

describe('build summary', () => {
  it('prints counts and a capped list, and is null when there is nothing to say', () => {
    expect(formatSummary(summarizeOwnership([]))).toBeNull();
    const pages = Array.from({ length: 8 }, (_, i) => ({
      id: i,
      url: `/docs/d${i}`,
      title: 'T',
      tags: [],
      headings: [],
      boost: 1,
      owners: ['d@x.com'],
      ownerSource: 'default' as const,
      ...(i === 0
        ? {
            reviewDue: '2026-01-01',
            steps: [{ title: 'Missing step', url: undefined }],
          }
        : {}),
    }));
    const text = formatSummary(
      summarizeOwnership(pages, new Date('2026-12-13T00:00:00Z'), {
        badCadence: ['/docs/x'],
        badReviewed: [],
      }),
    )!;
    expect(text).toContain('8 doc(s) use the default owner');
    expect(text).toContain('… and 3 more');
    expect(text).toContain('1 review(s) overdue');
    expect(text).toContain('/docs/d0 (was due 2026-01-01)');
    expect(text).toContain('invalid reviewCadence');
    expect(text).toContain('1 include:: step(s) did not resolve');
    expect(text).toContain('/docs/d0: Missing step');
  });
});

describe('revision in the index (plan E1)', () => {
  it('records source path, update time, commit and edit link', () => {
    const { manifest } = buildIndexData(
      [
        input(
          '/docs/a',
          {},
          {
            lastUpdatedAt: Date.UTC(2026, 11, 1, 10),
            commit: 'a1b2c3d',
            editUrl: 'https://git.example.com/edit/docs/a.md',
          },
        ),
        input('/docs/b', {}, { lastUpdatedAt: null }),
      ],
      new Map(),
      opts(),
      '/',
    );
    const a = manifest.pages[0]!;
    expect(a).toMatchObject({
      sourcePath: 'docs/a.md',
      lastUpdatedAt: '2026-12-01T10:00:00.000Z',
      commit: 'a1b2c3d',
      editUrl: 'https://git.example.com/edit/docs/a.md',
    });
    const b = manifest.pages[1]!;
    expect(b.commit).toBeUndefined();
    expect(b.lastUpdatedAt).toBeUndefined();
    expect(b.editUrl).toBeUndefined();
  });

  it('accepts update times in seconds or milliseconds', () => {
    expect(isoFromDocs(1_764_583_200)).toBe(isoFromDocs(1_764_583_200_000));
    expect(isoFromDocs(undefined)).toBeUndefined();
    expect(isoFromDocs(0)).toBeUndefined();
  });

  const git =
    (top: string, log = '', shallow = 'false') =>
    async (_cwd: string, args: string[]) =>
      args[0] === 'rev-parse' ? (args[1] === '--show-toplevel' ? `${top}\n` : `${shallow}\n`) : log;

  it('maps each file to its newest commit in one git pass', async () => {
    const log = [
      '\u0001bbbb222',
      'docs/a.md',
      'docs/sub/c.md',
      '',
      '\u0001aaaa111',
      'docs/a.md',
      'docs/b.md',
      '',
    ].join('\n');
    const run = vi.fn(git('/site', log));
    const out = await lastCommits(
      '/site',
      ['docs/a.md', 'docs/b.md', 'docs/sub/c.md', 'docs/x.md'],
      run,
    );
    expect(out.shallow).toBe(false);
    expect(Object.fromEntries(out.commits)).toEqual({
      'docs/a.md': 'bbbb222',
      'docs/b.md': 'aaaa111',
      'docs/sub/c.md': 'bbbb222',
    });
    expect(run).toHaveBeenCalledTimes(3);
    const args = run.mock.calls[2]![1];
    expect(run.mock.calls[2]![0]).toBe('/site');
    expect(args).toContain('--no-renames');
    expect(args).not.toContain('--relative');
    expect(args.slice(args.indexOf('--') + 1)).toEqual(['docs']);
  });

  it('finds docs outside the site folder (a monorepo), from the repository top level', async () => {
    const log = ['\u0001cccc333', 'shared/s.md', '', '\u0001dddd444', 'site/docs/a.md', ''].join(
      '\n',
    );
    const run = vi.fn(git('/repo', log));
    const out = await lastCommits(
      '/repo/site',
      ['docs/a.md', '../shared/s.md', '../../x/y.md'],
      run,
    );
    expect(Object.fromEntries(out.commits)).toEqual({
      'docs/a.md': 'dddd444',
      '../shared/s.md': 'cccc333',
    });
    const call = run.mock.calls[2]!;
    expect(call[0]).toBe('/repo');
    expect(call[1].slice(call[1].indexOf('--') + 1).sort()).toEqual(['shared', 'site/docs']);
  });

  it('gives a conflict-resolving merge the file (--cc), as the per-file lookup does', async () => {
    const log = [
      '\u0001fed08de', // the merge: only the conflicted file is listed under --cc
      'docs/a.md',
      '',
      '\u00012842813',
      'docs/a.md',
      'docs/b.md',
      '',
    ].join('\n');
    const run = vi.fn(git('/site', log));
    const out = await lastCommits('/site', ['docs/a.md', 'docs/b.md'], run);
    expect(run.mock.calls[2]![1]).toContain('--cc');
    expect(Object.fromEntries(out.commits)).toEqual({
      'docs/a.md': 'fed08de',
      'docs/b.md': '2842813',
    });
  });

  it('records no commit in a shallow clone, and says why', async () => {
    const run = vi.fn(git('/site', 'never used', 'true'));
    const out = await lastCommits('/site', ['docs/a.md'], run);
    expect(out.shallow).toBe(true);
    expect(out.commits.size).toBe(0);
    expect(run).toHaveBeenCalledTimes(1);
    expect(SHALLOW_NOTE).toContain('shallow clone');
    expect(SHALLOW_NOTE).toContain('fetch-depth: 0');
  });

  it('does not throw without git or on a failed log, and says why', async () => {
    const fail = vi.fn(async () => {
      throw new Error('spawn git ENOENT');
    });
    expect(await lastCommits('/site', ['docs/a.md'], fail)).toEqual({
      commits: new Map(),
      shallow: false,
      failed: 'spawn git ENOENT',
    });
    const overflow = vi.fn(async (_c: string, args: string[]) => {
      if (args[0] === 'log' || args.includes('log'))
        throw new Error('stdout maxBuffer length exceeded');
      return args[1] === '--show-toplevel' ? '/site\n' : 'false\n';
    });
    const out = await lastCommits('/site', ['docs/a.md'], overflow);
    expect(out.commits.size).toBe(0);
    expect(out.failed).toContain('maxBuffer');
    expect(parseLastCommits('junk\n\u0001not a hash\ndocs/a.md\n').size).toBe(0);
  });
});

describe('revision text', () => {
  it('formats whichever parts are known', () => {
    expect(revisionText({ commit: 'a1b2c3d', lastUpdatedAt: '2026-12-01T10:00:00.000Z' })).toBe(
      'rev a1b2c3d, updated 2026-12-01',
    );
    expect(revisionText({ commit: 'a1b2c3d' })).toBe('rev a1b2c3d');
    expect(revisionText({ lastUpdatedAt: '2026-12-01T10:00:00.000Z' })).toBe('updated 2026-12-01');
    expect(revisionText(undefined)).toBe('');
    expect(revisionOf({ commit: 'not a hash!', lastUpdatedAt: 'nope' })).toBeUndefined();
  });
});

const REV = { commit: 'a1b2c3d', lastUpdatedAt: '2026-12-01T10:00:00.000Z' };

describe('revision in the owner email', () => {
  const note: PageNote = {
    id: 'n',
    kind: 'improvement',
    text: 'List the services',
    pageUrl: '/docs/p/a',
    pageTitle: 'Check',
    anchor: {},
    at: 0,
    by: 'Ana',
    struck: false,
    edited: false,
    from: { runId: 'r', noteId: 'n' },
  };
  const base = {
    procedureTitle: 'vCenter down',
    procedureUrl: 'https://docs.example.com/docs/p',
    notes: [note],
    context: 'During incident INC-1',
    sender: 'Ana',
  };

  it('adds a revision line from the procedure, else from a note', () => {
    expect(improvementEmailTemplate({ ...base, revision: REV }).body).toContain(
      'Procedure: https://docs.example.com/docs/p\nRevision: rev a1b2c3d, updated 2026-12-01\n',
    );
    expect(
      improvementEmailTemplate({ ...base, notes: [{ ...note, revision: { commit: 'ffff000' } }] })
        .body,
    ).toContain('Revision: rev ffff000');
    expect(improvementEmailTemplate(base).body).not.toContain('Revision:');
    expect(improvementEmailMessages({ ...base, revision: REV })[1]!.content).toContain(
      'Revision: rev a1b2c3d',
    );
  });
});

describe('revision on notes and in the AAR', () => {
  it('stores the revision on a run note and reads it back', () => {
    const run = addRunNote(
      { id: 'r1', procedureUrl: '/docs/p', updatedAt: 0 } as {
        id: string;
        procedureUrl: string;
        updatedAt: number;
        notes?: never[];
      },
      {
        kind: 'note',
        text: 'hi',
        pageUrl: '/docs/p/a',
        pageTitle: 'A',
        anchor: {},
        by: 'Ana',
        revision: REV,
      },
    );
    expect(runNotes(run as never)[0]!.revision).toEqual(REV);
  });

  it('saveProcessNote records the page revision on the incident entry', () => {
    const inc = createIncident({ title: 'vCenter down' }, 'Ana');
    const out = { logged: undefined as unknown };
    const spy = vi.mocked(incidents.logTo).mockImplementation((_id, entry) => {
      out.logged = entry;
      return true;
    });
    const r = saveProcessNote({
      kind: 'note',
      text: 'check the cert',
      page: { url: '/docs/p/a', title: 'Check', ...REV },
      inc,
    });
    expect(spy).toHaveBeenCalledOnce();
    expect(r.incident).toBe(true);
    expect((out.logged as { annotation: { revision: unknown } }).annotation.revision).toEqual(REV);
    const withNote = addEntry(
      inc,
      { category: 'note', text: 'x', annotation: (out.logged as { annotation: never }).annotation },
      'Ana',
    );
    expect(incidentNotes(withNote)[0]!.revision).toEqual(REV);
  });

  it('shows the revision for pinned procedures and notes in the AAR', () => {
    let inc = createIncident({ title: 'vCenter down' }, 'Ana');
    inc = pinPage(inc, { url: '/docs/p', title: 'Patch', kind: 'procedure', ...REV }, 'Ana');
    inc = pinPage(inc, { url: '/docs/q', title: 'Other', kind: 'procedure' }, 'Ana');
    inc = addEntry(
      inc,
      {
        category: 'note',
        text: 'worked',
        annotation: {
          kind: 'note',
          pageUrl: '/docs/n',
          pageTitle: 'Noted',
          anchor: {},
          revision: { commit: 'beef123' },
        },
      },
      'Ana',
    );
    const used = proceduresUsed(inc);
    expect(used.map((u) => u.revision)).toEqual([REV, undefined, { commit: 'beef123' }]);
    const md = reportMarkdown(inc);
    expect(md).toContain('Revision: rev a1b2c3d, updated 2026-12-01.');
    expect(md).toContain('Revision: rev beef123.');
    expect(incidentRecord(inc)).toContain('(/docs/p), pinned, rev a1b2c3d, updated 2026-12-01');
  });
});

describe('agent answers record cited pages', () => {
  const page = (id: number, url: string) => ({
    id,
    url,
    title: url,
    tags: [],
    headings: [],
    boost: 1,
  });
  const data = buildDocsData(
    { version: 'v1', pages: [page(0, '/docs/a'), page(1, '/docs/b/c')] },
    { version: 'v1', chunks: [] },
  );

  it('keeps linked pages and pages the tools opened, known ones only, once each', () => {
    const urls = citedUrls(
      data,
      'See [A](/docs/a#step) and [B](/docs/b/c/), [x](https://evil.example/docs/a), [y](/docs/nope).',
      [
        { name: 'get_doc', args: { url: '/docs/b/c' } },
        { name: 'search_docs', args: { url: '/docs/zzz' } },
        { name: 'get_procedure', args: { url: '/docs/a' } },
        { name: 'get_doc', args: { url: 5 } },
      ],
    );
    expect(urls).toEqual(['/docs/a', '/docs/b/c']);
    expect(citedUrls(data, 'No links.', [])).toEqual([]);
  });
});
