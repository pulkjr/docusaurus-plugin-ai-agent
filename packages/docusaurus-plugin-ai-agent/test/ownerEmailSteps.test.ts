import { describe, expect, it } from 'vitest';
import {
  EXCERPT_SHORT,
  MAILTO_MAX,
  improvementEmailTemplate,
  mailtoPlan,
  outputExcerpt,
  ownerRecipients,
  resolveStepTarget,
} from '../src/client/ownerEmail.js';
import type { PageNote } from '../src/client/annotations.js';
import type { DocPage } from '../src/shared/types.js';

const page = (url: string, extra: Partial<DocPage> = {}): DocPage => ({
  id: 1,
  url,
  title: url,
  tags: [],
  headings: [],
  boost: 1,
  ...extra,
});

const proc = page('/docs/p', {
  sourcePath: 'docs/runbooks/p.md',
  owners: ['proc@x.example'],
  steps: [{ title: 'Check', url: '/docs/p/check' }],
});
// A generated copy sits in the procedure's folder; the original lives elsewhere.
const copy = page('/docs/p/check', {
  sourcePath: 'docs/runbooks/check.md',
  owners: ['proc@x.example'],
  copyOf: '/docs/shared/check',
});
const original = page('/docs/shared/check', {
  sourcePath: 'docs/shared/check.md',
  owners: ['shared@x.example'],
  commit: 'a1b2c3d',
  lastUpdatedAt: '2026-12-01T10:00:00.000Z',
});
const direct = page('/docs/p/own', {
  sourcePath: 'docs/runbooks/own.md',
  owners: ['own@x.example'],
  commit: 'ffff000',
});
const all = [proc, copy, original, direct];
const lookup = (u: string) => all.find((p) => p.url === u);

const note = (extra: Partial<PageNote> = {}): PageNote => ({
  id: 'n',
  kind: 'improvement',
  text: 'List the services',
  pageUrl: '/docs/p/check',
  pageTitle: 'Check',
  anchor: { headingId: 'verify' },
  stepN: 1,
  at: 1,
  by: 'Ana',
  struck: false,
  edited: false,
  from: { runId: 'r', noteId: 'n' },
  ...extra,
});

describe('step target (E3)', () => {
  it('an included step names the included doc, its owner and revision', () => {
    const t = resolveStepTarget(note(), lookup, 'https://docs.example.com')!;
    expect(t.sourcePath).toBe('docs/shared/check.md');
    expect(t.owners).toEqual(['shared@x.example']);
    expect(t.revision).toEqual({ commit: 'a1b2c3d', lastUpdatedAt: '2026-12-01T10:00:00.000Z' });
    // The link is the step page the note was taken on, with its anchor.
    expect(t.url).toBe('https://docs.example.com/docs/p/check#verify');
  });

  it('a normal step names its own doc', () => {
    const t = resolveStepTarget(note({ pageUrl: '/docs/p/own', anchor: {} }), lookup)!;
    expect(t.sourcePath).toBe('docs/runbooks/own.md');
    expect(t.owners).toEqual(['own@x.example']);
    expect(t.url).toBe('/docs/p/own');
  });

  it('does not guess by file name: a page without copyOf is its own source', () => {
    // Same file name as `original`, in the procedure's folder, but not recorded as a copy.
    const twin = page('/docs/p/twin', { sourcePath: 'docs/runbooks/check.md' });
    const lk = (u: string) => (u === twin.url ? twin : lookup(u));
    expect(resolveStepTarget(note({ pageUrl: '/docs/p/twin' }), lk)!.sourcePath).toBe(
      'docs/runbooks/check.md',
    );
  });

  it('falls back to the page when the recorded original is not in the index', () => {
    const lk = (u: string) => (u === original.url ? undefined : lookup(u));
    expect(resolveStepTarget(note(), lk)!.sourcePath).toBe('docs/runbooks/check.md');
    expect(resolveStepTarget(note({ pageUrl: '/nope' }), lookup)).toBeUndefined();
  });
});

describe('step owners when the original only has the default owner (QA)', () => {
  const dflt = page('/docs/shared/check', {
    sourcePath: 'docs/shared/check.md',
    owners: ['docs-team@x.example'],
    ownerSource: 'default',
  });
  const stepCopy = page('/docs/p/check', {
    owners: ['proc@x.example'],
    ownerSource: 'procedure',
    copyOf: dflt.url,
  });
  const lk = (u: string) => [dflt, stepCopy].find((p) => p.url === u);
  it("uses the step's (procedure) owners, not the default", () => {
    const t = resolveStepTarget(note(), lk)!;
    expect(t.owners).toEqual(['proc@x.example']);
    expect(ownerRecipients([t], ['p2@x.example'], 'P').emails).toEqual(['proc@x.example']);
  });
  it('keeps the default last: the procedure owner beats it, and it is used when nothing else is', () => {
    const bare = { ...stepCopy, owners: ['docs-team@x.example'], ownerSource: 'default' as const };
    const t = resolveStepTarget(note(), (u) => (u === bare.url ? bare : lk(u)))!;
    expect(t.owners).toBeUndefined();
    expect(ownerRecipients([t], ['p2@x.example'], 'P').emails).toEqual(['p2@x.example']);
    expect(ownerRecipients([t], undefined, 'P').emails).toEqual(['docs-team@x.example']);
  });
});

describe('owner email body (E3)', () => {
  const base = (extra = {}) => ({
    procedureTitle: 'vCenter down',
    procedureUrl: 'https://docs.example.com/docs/p',
    notes: [note()],
    context: 'During incident INC-1',
    sender: 'Ana',
    steps: {
      '/docs/p/check': resolveStepTarget(note(), lookup, 'https://docs.example.com')!,
    },
    ...extra,
  });

  it('names the source file, the step link, the reporter and the revisions', () => {
    const b = improvementEmailTemplate(base()).body;
    expect(b).toContain('Source file: docs/shared/check.md');
    expect(b).not.toContain('docs/runbooks/check.md');
    expect(b).toContain('Step link: https://docs.example.com/docs/p/check#verify');
    expect(b).toContain('Step revision: rev a1b2c3d, updated 2026-12-01');
    expect(b).toContain('Reporter: Ana');
  });

  it('says when the reporter is not set', () => {
    expect(improvementEmailTemplate(base({ sender: '' })).body).toContain('Reporter: (not set)');
  });

  it('quotes an output excerpt, masked before it is cut', () => {
    const secret = 'Bearer ' + 'abcdefghij'.repeat(10);
    const text = `${'x'.repeat(1990)} ${secret}`;
    const ex = outputExcerpt(text);
    expect(ex).toContain('… (truncated)');
    // The cut falls inside the secret, yet no piece of it survives.
    expect(ex).not.toContain('abcdefghij');
    expect(outputExcerpt('a\nb')).toBe('a\nb');
    expect(outputExcerpt(Array.from({ length: 50 }, (_, i) => `l${i}`).join('\n'))).toContain(
      '… (truncated)',
    );
    const out = note({
      kind: 'output',
      text: 'vpxd: STOPPED',
      command: 'service-control --status',
    });
    const b = improvementEmailTemplate(base({ notes: [note(), out] })).body;
    expect(b).toContain('- Output of `service-control --status`:\n    vpxd: STOPPED');
  });

  it('adds the full-output note only when an output is quoted', () => {
    const out = note({ kind: 'output', text: 'x' });
    const full = { fullOutputNote: 'Full output: copied to your clipboard.' };
    expect(improvementEmailTemplate(base(full)).body).not.toContain('Full output');
    expect(improvementEmailTemplate(base({ ...full, notes: [note(), out] })).body).toContain(
      'Full output: copied',
    );
  });
});

describe('owner recipients (E3)', () => {
  const t = (owners?: string[]) => ({ url: '/x', title: 'x', owners });
  it('uses the step owners, else the procedure owners', () => {
    expect(ownerRecipients([t(['a@x.example'])], ['p@x.example'], 'P').emails).toEqual([
      'a@x.example',
    ]);
    expect(ownerRecipients([t()], ['p@x.example'], 'P').emails).toEqual(['p@x.example']);
  });

  it('skips owners named without an address and falls down the chain', () => {
    expect(ownerRecipients([t(['Ops team'])], ['p@x.example'], 'P').emails).toEqual([
      'p@x.example',
    ]);
    const dflt = { url: '/x', title: 'x', owners: ['Ops team'], defaultOwners: ['d@x.example'] };
    const r = ownerRecipients([dflt], ['Also a team'], 'P');
    expect(r.emails).toEqual(['d@x.example']);
    expect(r.named).toEqual(['Ops team', 'Also a team']);
    expect(ownerRecipients([t(['Ops team'])], ['Also a team'], 'P').notice).toContain(
      '(owner: Ops team, Also a team)',
    );
  });

  it('tells the user when nobody has an address', () => {
    const r = ownerRecipients([t(['Ops team'])], undefined, 'P');
    expect(r.emails).toEqual([]);
    expect(r.notice).toContain('No owner address found for “P” (owner: Ops team)');
    expect(ownerRecipients([], undefined, 'P').notice).toContain('No owner address found');
  });

  it('keeps the drafted content when there is no owner', () => {
    const d = improvementEmailTemplate({
      procedureTitle: 'P',
      procedureUrl: '/docs/p',
      notes: [note()],
      context: 'c',
      sender: 'Ana',
    });
    const plan = mailtoPlan([], d);
    expect(plan.href.startsWith('mailto:?subject=')).toBe(true);
    expect(decodeURIComponent(plan.href)).toContain('List the services');
  });
});

describe('mailto length cap (E3)', () => {
  const big = note({
    kind: 'output',
    text: Array.from({ length: 40 }, (_, i) => `line ${i} ${'y'.repeat(40)}`).join('\n'),
  });
  const input = {
    procedureTitle: 'P',
    procedureUrl: '/docs/p',
    notes: [note(), big],
    context: 'c',
    sender: 'Ana',
  };
  const full = improvementEmailTemplate(input);
  const compact = improvementEmailTemplate({
    ...input,
    excerpt: EXCERPT_SHORT,
    fullOutputNote: 'Full output: copied',
  });

  it('sends everything when it fits', () => {
    const small = improvementEmailTemplate({ ...input, notes: [note()] });
    expect(mailtoPlan(['a@x.example'], small).mode).toBe('full');
  });

  it('falls back to short excerpts and copies the full text', () => {
    const p = mailtoPlan(['a@x.example'], full, compact);
    expect(p.mode).toBe('short');
    expect(p.href.length).toBeLessThanOrEqual(MAILTO_MAX);
    expect(p.copy).toBe(full.body);
    expect(decodeURIComponent(p.href)).toContain('Full output: copied');
  });

  it('with no usable short form, sends the subject and copies the body', () => {
    const p = mailtoPlan(['a@x.example'], full);
    expect(p.mode).toBe('copy');
    expect(p.href).not.toContain('body=');
    expect(p.copy).toBe(full.body);
  });
});
