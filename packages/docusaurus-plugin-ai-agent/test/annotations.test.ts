import { describe, expect, it } from 'vitest';
import {
  addRunNote,
  blockHash,
  clampOutput,
  findSecrets,
  maskSecrets,
  mergeNotes,
  noteEntryText,
  place,
  runNotes,
  updateRunNote,
  type PageNote,
} from '../src/client/annotations.js';
import { notesOf, type Run } from '../src/client/worklog.js';
import {
  emailsOf,
  improvementEmailMessages,
  improvementEmailTemplate,
  mailtoHref,
  parseEmailDraft,
} from '../src/client/ownerEmail.js';
import { ownersOf, buildIndexData } from '../src/node/indexer.js';
import { DEFAULT_OPTIONS, type PluginOptions } from '../src/options.js';

describe('anchoring', () => {
  const page = {
    blocks: [
      { hash: blockHash('ls -l'), headingId: 'one' },
      { hash: blockHash('service-control --status'), headingId: 'two' },
      { hash: blockHash('ls -l'), headingId: 'two' },
    ],
    headings: ['one', 'two'],
  };

  it('finds the code block by its text first, preferring the same heading', () => {
    expect(
      place({ blockHash: blockHash('service-control  --status\n'), blockIndex: 0 }, page),
    ).toEqual({
      at: 'block',
      index: 1,
    });
    expect(place({ blockHash: blockHash('ls -l'), headingId: 'two' }, page)).toEqual({
      at: 'block',
      index: 2,
    });
  });

  it('falls back to the heading, then the position, then keeps it apart', () => {
    expect(place({ blockHash: 'gone', headingId: 'two', blockIndex: 0 }, page)).toEqual({
      at: 'heading',
      id: 'two',
    });
    expect(place({ blockIndex: 1 }, page)).toEqual({ at: 'block', index: 1 });
    expect(place({ blockHash: 'gone', headingId: 'removed', blockIndex: 0 }, page)).toEqual({
      at: 'orphan',
    });
    expect(place({ headingId: 'removed' }, page)).toEqual({ at: 'orphan' });
    expect(place({}, page)).toEqual({ at: 'page' });
  });
});

describe('secrets and size', () => {
  it('spots and masks common secrets', () => {
    const t = 'user=root password=hunter2\nAuthorization: Bearer abcdefghijklmnop123\napi_key: XYZ';
    expect(findSecrets(t)).toEqual(
      expect.arrayContaining(['password', 'token or key', 'authorization header']),
    );
    const m = maskSecrets(t);
    expect(m).toContain('password=****');
    expect(m).toContain('Bearer ****');
    expect(m).toContain('api_key: ****');
    expect(m).not.toContain('hunter2');
    expect(findSecrets(m)).toEqual([]);
    expect(
      findSecrets('-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----'),
    ).toEqual(['private key']);
    expect(findSecrets('vmware-vpxd: STOPPED')).toEqual([]);
  });

  it('trims long output and says so', () => {
    const r = clampOutput('x'.repeat(25), 10);
    expect(r.cut).toBe(15);
    expect(r.text).toBe('xxxxxxxxxx\n… (trimmed, 15 more characters)');
    expect(clampOutput('ok\n\n').text).toBe('ok');
  });

  it('labels output entries with the command and step', () => {
    expect(
      noteEntryText({
        kind: 'output',
        text: 'x',
        command: '$ service-control --status\nmore',
        stepN: 2,
        pageTitle: 'Check',
      }),
    ).toBe('Output of `service-control --status` at step 2 (Check).');
    expect(noteEntryText({ kind: 'improvement', text: ' Fix it ', pageTitle: 'P' })).toBe('Fix it');
  });
});

describe('run notes', () => {
  const run: Run = {
    id: 'r1',
    procedureUrl: '/docs/vc',
    procedureTitle: 'vCenter',
    label: 'Prod',
    steps: [],
    done: {},
    startedAt: 0,
    updatedAt: 0,
  };
  it('adds, edits, strikes and marks sent', () => {
    let r = addRunNote(
      run,
      { kind: 'note', text: '  hi ', pageUrl: '/p', pageTitle: 'P', anchor: {}, by: 'Ana' },
      10,
    );
    expect(notesOf(r)).toHaveLength(1);
    expect(notesOf(r)[0]!.text).toBe('hi');
    expect(
      addRunNote(r, {
        kind: 'note',
        text: '  ',
        pageUrl: '/p',
        pageTitle: 'P',
        anchor: {},
        by: 'Ana',
      }),
    ).toBe(r);
    const id = notesOf(r)[0]!.id;
    r = updateRunNote(r, id, { text: 'hello', sentAt: 5, strike: { by: 'Bo' } }, 20);
    expect(notesOf(r)[0]).toMatchObject({ text: 'hello', sentAt: 5, struck: { at: 20, by: 'Bo' } });
    r = updateRunNote(r, id, { strike: null }, 30);
    expect(notesOf(r)[0]!.struck).toBeUndefined();
    expect(runNotes(r, '/p')[0]).toMatchObject({
      kind: 'note',
      procedureUrl: '/docs/vc',
      from: { runId: 'r1' },
    });
    expect(runNotes(r, '/other')).toEqual([]);
  });

  it('shows a note saved to both the incident and the run once', () => {
    const base = {
      kind: 'note' as const,
      text: 'x',
      pageUrl: '/p',
      pageTitle: 'P',
      anchor: {},
      by: 'A',
      struck: false,
      edited: false,
    };
    const a: PageNote = { ...base, id: 'run:1', at: 1000, from: { runId: 'r', noteId: '1' } };
    const b: PageNote = { ...base, id: 'inc:1', at: 1500, from: { incidentId: 'i', entryId: '1' } };
    const out = mergeNotes([a], [b]);
    expect(out).toHaveLength(1);
    expect(out[0]!.id).toBe('inc:1');
  });
});

describe('process owners', () => {
  it('reads owners from front matter and steps inherit them', () => {
    expect(ownersOf('a@x.com; Bo ,a@x.com')).toEqual(['a@x.com', 'Bo']);
    expect(ownersOf(['a@x.com', 3, ''])).toEqual(['a@x.com']);
    expect(ownersOf(undefined)).toEqual([]);
    const opts = DEFAULT_OPTIONS as PluginOptions;
    const input = (url: string, title: string, fm: Record<string, unknown> = {}) => ({
      url,
      meta: { source: '', permalink: url, title, frontMatter: fm, tags: [] },
      page: {
        title,
        breadcrumbs: [],
        headings: [],
        sections: [{ anchor: '', heading: title, level: 1, text: title }],
      },
    });
    const { manifest } = buildIndexData(
      [input('/docs/p', 'P', { type: 'procedure', owner: 'ops@x.com' }), input('/docs/p/a', 'A')],
      new Map([['/docs/p', [{ title: 'A', url: '/docs/p/a' }]]]),
      opts,
      '/',
    );
    expect(manifest.pages.find((p) => p.url === '/docs/p/a')!.owners).toEqual(['ops@x.com']);
  });

  const note = (kind: 'improvement' | 'output', text: string, stepN?: number): PageNote => ({
    id: text,
    kind,
    text,
    pageUrl: '/docs/p/a',
    pageTitle: 'Check services',
    anchor: {},
    ...(stepN ? { stepN } : {}),
    at: 0,
    by: 'Ana',
    struck: false,
    edited: false,
    from: { runId: 'r', noteId: text },
    ...(kind === 'output' ? { command: 'service-control --status' } : {}),
  });

  it('drafts an email by template, for the model, and as a mailto link', () => {
    const input = {
      procedureTitle: 'vCenter down',
      procedureUrl: 'https://docs.example.com/docs/p',
      notes: [note('improvement', 'List the services that must run', 2)],
      context: 'During incident INC-1 (vCenter down)',
      sender: 'Ana',
    };
    const t = improvementEmailTemplate(input);
    expect(t.subject).toBe('Suggested changes to “vCenter down”');
    expect(t.body).toContain('Step 2 (Check services):\n- List the services that must run');
    expect(t.body).toContain('Procedure: https://docs.example.com/docs/p');
    const msgs = improvementEmailMessages({
      ...input,
      notes: [...input.notes, note('output', 'vpxd: STOPPED', 2)],
    });
    expect(msgs[1]!.content).toContain('for `service-control --status`');
    expect(parseEmailDraft('Subject: Hi\n\nBody', 'x')).toEqual({ subject: 'Hi', body: 'Body\n' });
    expect(parseEmailDraft('Just body', 'Fallback')).toEqual({
      subject: 'Fallback',
      body: 'Just body\n',
    });
    expect(emailsOf(['Ops team', 'ops@x.com'])).toEqual(['ops@x.com']);
    expect(mailtoHref(['ops@x.com'], { subject: 'A b', body: 'c&d' })).toBe(
      'mailto:ops%40x.com?subject=A%20b&body=c%26d',
    );
  });
});
