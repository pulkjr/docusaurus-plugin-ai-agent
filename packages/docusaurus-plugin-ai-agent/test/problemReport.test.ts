import { describe, expect, it } from 'vitest';
import {
  URL_MAX,
  answerContext,
  buildProblemReport,
  deliveryPlan,
  expandTemplate,
  reportRecipients,
  urlPlan,
  type ProblemInput,
} from '../src/client/problemReport.js';
import { EXCERPT_SHORT, MAILTO_MAX, type StepTarget } from '../src/client/ownerEmail.js';

// Built at run time so no key-like literal sits in the source.
const SECRET = 'Bearer ' + 'abcdefghij'.repeat(10);

const input = (extra: Partial<ProblemInput> = {}): ProblemInput => ({
  pageUrl: 'https://docs.example.com/docs/p/check#verify',
  pageTitle: 'Check',
  heading: 'Verify',
  kind: 'outdated',
  text: 'The cmdlet was renamed',
  output: 'Get-Foo: not found',
  reporter: 'Ana',
  revision: { commit: 'a1b2c3d', lastUpdatedAt: '2026-12-01T10:00:00.000Z' },
  sourcePath: 'docs/shared/check.md',
  editUrl: 'https://github.com/org/repo/edit/main/docs/shared/check.md',
  ...extra,
});

describe('buildProblemReport (E2)', () => {
  it('carries page, anchor link, kind, text, output, reporter, revision, source and edit link', () => {
    const { title, body } = buildProblemReport(input());
    expect(title).toBe('Docs outdated: Check - Verify');
    expect(body).toContain('Problem report: Outdated');
    expect(body).toContain('Page: Check');
    expect(body).toContain('Section: Verify');
    expect(body).toContain('Link: https://docs.example.com/docs/p/check#verify');
    expect(body).toContain('Source file: docs/shared/check.md');
    expect(body).toContain('Edit: https://github.com/org/repo/edit/main/docs/shared/check.md');
    expect(body).toContain('Revision: rev a1b2c3d, updated 2026-12-01');
    expect(body).toContain('Reporter: Ana');
    expect(body).toContain("What's wrong:\nThe cmdlet was renamed");
    expect(body).toContain('Output seen:\nGet-Foo: not found');
  });

  it('says when the reporter is unknown and leaves out empty parts', () => {
    const { body } = buildProblemReport(
      input({ reporter: '', output: '', heading: '', revision: undefined, sourcePath: undefined }),
    );
    expect(body).toContain('Reporter: (not set)');
    expect(body).not.toContain('Output seen');
    expect(body).not.toContain('Section:');
    expect(body).not.toContain('Revision:');
    expect(body).not.toContain('Source file');
  });

  it('masks secrets in the output, the text and the context, before cutting', () => {
    const long = `${'x'.repeat(1990)} ${SECRET}`;
    const { body } = buildProblemReport(
      input({ output: long, text: `token ${SECRET}`, context: `answer ${SECRET}` }),
    );
    expect(body).toContain('… (truncated)');
    expect(body).not.toContain('abcdefghij');
  });

  it('uses a short excerpt for the compact variant', () => {
    const out = Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n');
    const full = buildProblemReport(input({ output: out })).body;
    const short = buildProblemReport(input({ output: out, excerpt: EXCERPT_SHORT })).body;
    expect(full).toContain('line 29');
    expect(short).not.toContain('line 29');
    expect(short).toContain('… (truncated)');
  });

  it('only shows an edit link that is a safe web address', () => {
    expect(buildProblemReport(input({ editUrl: 'javascript:alert(1)' })).body).not.toContain(
      'Edit:',
    );
    expect(buildProblemReport(input({ editUrl: '/relative/edit' })).body).not.toContain('Edit:');
  });

  it('keeps the title on one line and short', () => {
    const t = buildProblemReport(input({ pageTitle: 'A\nB'.repeat(200), heading: '' })).title;
    expect(t).not.toContain('\n');
    expect(t.length).toBeLessThanOrEqual(170);
  });
});

describe('mask before clip (QA)', () => {
  it('leaves no fragment of a token that straddles the context cut', () => {
    const token = 'gh' + 'p_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8';
    for (const offset of [0, 2, 6, 15, 30]) {
      const context = 'x'.repeat(3000 - 4 - offset) + ' ' + 'tok=' + token + ' tail';
      const { body } = buildProblemReport(input({ context }));
      for (let i = 4; i + 4 <= token.length; i++) expect(body).not.toContain(token.slice(i, i + 4));
      const short = buildProblemReport(
        input({ context: 'y'.repeat(590) + ' ' + token, excerpt: EXCERPT_SHORT }),
      );
      for (let i = 4; i + 4 <= token.length; i++)
        expect(short.body).not.toContain(token.slice(i, i + 4));
    }
  });
});

describe('answerContext (E2)', () => {
  it('has the question, answer, sources and index version, masked', () => {
    const c = answerContext({
      question: `why ${SECRET}`,
      answer: 'Run the thing. See [x](/docs/x).',
      sources: ['https://docs.example.com/docs/x'],
      indexVersion: 'v123',
    });
    expect(c).toContain('The question:\nwhy ');
    expect(c).toContain('The answer:\nRun the thing.');
    expect(c).toContain('- https://docs.example.com/docs/x');
    expect(c).toContain('Index version: v123');
    expect(c).not.toContain('abcdefghij');
    expect(answerContext({ question: 'q', answer: 'a', sources: [] })).toContain('(none cited)');
  });
});

describe('template (E2)', () => {
  const v = { title: 'T & U', body: 'a b\nc=d#e', page: 'https://x.example/p#h', kind: 'wrong' };
  it('fills the placeholders, URL-encoded', () => {
    const u = expandTemplate('https://github.com/o/r/issues/new?title={title}&body={body}', v);
    expect(u).toBe('https://github.com/o/r/issues/new?title=T%20%26%20U&body=a%20b%0Ac%3Dd%23e');
    expect(expandTemplate('https://t.example/?p={page}&k={kind}', v)).toBe(
      'https://t.example/?p=https%3A%2F%2Fx.example%2Fp%23h&k=wrong',
    );
  });
  it('leaves other braces alone and does not re-expand substituted text', () => {
    expect(
      expandTemplate('https://t.example/?a={other}&b={title}', { ...v, title: '{body}' }),
    ).toBe('https://t.example/?a={other}&b=%7Bbody%7D');
  });
  it('fills an ADO work-item template', () => {
    const u = expandTemplate(
      'https://dev.azure.com/o/p/_workitems/create/Bug?[System.Title]={title}&[System.Description]={body}',
      v,
    );
    expect(u).toContain('[System.Title]=T%20%26%20U&[System.Description]=a%20b');
  });
});

describe('url length cap (E2)', () => {
  const tpl = 'https://github.com/o/r/issues/new?title={title}&body={body}';
  const report = { title: 'Docs wrong: Check', body: 'é€😀 line\n'.repeat(3000) };
  it('keeps a short report whole', () => {
    const p = urlPlan(tpl, { title: 't', body: 'short' }, 'p', 'wrong');
    expect(p.truncated).toBe(false);
    expect(p.href).toBe('https://github.com/o/r/issues/new?title=t&body=short');
  });
  it('cuts a long body to the cap, never mid-character, and says so', () => {
    const p = urlPlan(tpl, report, 'p', 'wrong');
    expect(p.truncated).toBe(true);
    expect(p.href!.length).toBeLessThanOrEqual(URL_MAX);
    expect(p.href!.length).toBeGreaterThan(URL_MAX - 100);
    expect(() => decodeURIComponent(p.href!.split('body=')[1]!)).not.toThrow();
    expect(decodeURIComponent(p.href!.split('body=')[1]!)).toContain('(truncated; the full report');
  });
  it('is not a link at all unless it is http(s)', () => {
    expect(urlPlan('javascript:alert({title})', report, 'p', 'wrong').href).toBeNull();
  });
});

describe('delivery (E2)', () => {
  const report = buildProblemReport(input());
  const step: StepTarget = { url: 'u', title: 'Check', owners: ['own@x.example', 'Ana B'] };
  const base = { report, page: 'p', kind: 'wrong' as const };

  it('routes a mailto report to the doc owner, or to the configured address', () => {
    expect(reportRecipients({ kind: 'mailto' }, step, 'Check').emails).toEqual(['own@x.example']);
    expect(
      reportRecipients({ kind: 'mailto', to: 'docs@x.example' }, step, 'Check').emails,
    ).toEqual(['docs@x.example']);
  });

  it('builds a mail link with the subject and body', () => {
    const target = { kind: 'mailto' as const };
    const d = deliveryPlan({
      ...base,
      target,
      recipients: reportRecipients(target, step, 'Check'),
    });
    expect(d.kind).toBe('mailto');
    if (d.kind !== 'mailto') return;
    expect(d.mode).toBe('full');
    expect(d.href).toMatch(/^mailto:own%40x\.example\?subject=/);
    expect(decodeURIComponent(d.href)).toContain('Reporter: Ana');
  });

  it('copies the full report when a mail link would be too long', () => {
    const long = buildProblemReport(input({ output: 'x'.repeat(30000), text: 'y'.repeat(4000) }));
    const compact = buildProblemReport(
      input({ output: 'x'.repeat(30000), text: 'y'.repeat(4000), excerpt: EXCERPT_SHORT }),
    );
    const target = { kind: 'mailto' as const };
    const d = deliveryPlan({
      ...base,
      report: long,
      compact,
      target,
      recipients: reportRecipients(target, step, 'Check'),
    });
    if (d.kind !== 'mailto') throw new Error('expected mailto');
    expect(d.href.length).toBeLessThanOrEqual(MAILTO_MAX);
    expect(d.mode).not.toBe('full');
    expect(d.copy).toBe(long.body);
  });

  it('with no owner address, says so and offers the copy', () => {
    const target = { kind: 'mailto' as const };
    const noOwner: StepTarget = { url: 'u', title: 'Check', owners: ['Ana B'] };
    const d = deliveryPlan({
      ...base,
      target,
      recipients: reportRecipients(target, noOwner, 'Check'),
    });
    expect(d.kind).toBe('copy');
    if (d.kind === 'copy') {
      expect(d.notice).toContain('No owner address found for “Check”');
      expect(d.notice).toContain('Copy the report');
    }
  });

  it('opens a tracker URL, and copies the full body when it had to be cut', () => {
    const target = {
      kind: 'url' as const,
      template: 'https://github.com/o/r/issues/new?title={title}&body={body}',
    };
    const recipients = reportRecipients(target, step, 'Check');
    const d = deliveryPlan({ ...base, target, recipients });
    expect(d.kind === 'url' && d.href.startsWith('https://github.com/o/r/issues/new?title=')).toBe(
      true,
    );
    const big = buildProblemReport(input({ text: 'z '.repeat(8000) }));
    const d2 = deliveryPlan({ ...base, report: big, target, recipients });
    if (d2.kind !== 'url') throw new Error('expected url');
    expect(d2.truncated).toBe(true);
    expect(d2.copy).toBe(big.body);
    expect(d2.href.length).toBeLessThanOrEqual(URL_MAX);
  });
});

describe('report recipient fallback (QA)', () => {
  it('uses docsOwner when the answer has no source page', () => {
    const r = reportRecipients({ kind: 'mailto' }, undefined, 'Chat', 'docs@example.com');
    expect(r.emails).toEqual(['docs@example.com']);
    expect(reportRecipients({ kind: 'mailto' }, undefined, 'Chat').emails).toEqual([]);
    expect(
      reportRecipients(
        { kind: 'mailto' },
        undefined,
        'Chat',
        'a@example.com, b@example.com; c@example.com',
      ).emails,
    ).toEqual(['a@example.com', 'b@example.com', 'c@example.com']);
    // A doc's own owner still comes first.
    const step: StepTarget = { url: '/x', title: 'x', owners: ['own@example.com'] };
    expect(reportRecipients({ kind: 'mailto' }, step, 'x', 'docs@example.com').emails).toEqual([
      'own@example.com',
    ]);
  });
});

describe('feedback option (E2)', () => {
  const run = async (feedback: unknown) => {
    const { validateOptions } = await import('../src/options.js');
    const { normalizePluginOptions } = await import('@docusaurus/utils-validation');
    return validateOptions({
      validate: normalizePluginOptions as never,
      options: { feedback } as never,
    });
  };
  it('is off unless set; a bare object means mailto to the owner', async () => {
    expect((await run(undefined)).feedback).toBeUndefined();
    expect((await run({})).feedback).toEqual({ enabled: true, target: { kind: 'mailto' } });
  });
  it('accepts mailto with an address and http(s) templates', async () => {
    expect(
      (await run({ target: { kind: 'mailto', to: 'docs@example.com' } })).feedback?.target,
    ).toEqual({
      kind: 'mailto',
      to: 'docs@example.com',
    });
    const tpl = 'https://github.com/o/r/issues/new?title={title}&body={body}';
    expect((await run({ target: { kind: 'url', template: tpl } })).feedback?.target).toEqual({
      kind: 'url',
      template: tpl,
    });
  });
  it('rejects a template that is not http(s), and a bad address', async () => {
    await expect(
      run({ target: { kind: 'url', template: 'javascript:alert({title})' } }),
    ).rejects.toThrow();
    await expect(
      run({ target: { kind: 'url', template: 'ftp://x.example/?t={title}' } }),
    ).rejects.toThrow();
    await expect(run({ target: { kind: 'mailto', to: 'not an address' } })).rejects.toThrow();
  });
});
