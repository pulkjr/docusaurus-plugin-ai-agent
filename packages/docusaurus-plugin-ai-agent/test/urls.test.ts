/** Plan A6: URL hygiene for links from users, the model and imports. */
import { describe, expect, it } from 'vitest';
import { hostOf, isHttpUrl, safeHref, sameSitePath } from '../src/client/urls.js';
import { addEntry, closeChecklist, createIncident } from '../src/client/incident.js';
import { sanitizeIncidentUrls } from '../src/client/importMerge.js';

const UNSAFE = [
  'javascript:alert(1)',
  'JaVaScRiPt:alert(1)',
  '  javascript:alert(1)',
  'java\tscript:alert(1)',
  'java\nscript:alert(1)',
  'javascript&colon;alert(1)'.replace('&colon;', ':'),
  'data:text/html,<script>alert(1)</script>',
  'vbscript:msgbox(1)',
  'file:///etc/passwd',
  'mailto:x@example.com',
  '//evil.example/x',
  '\\\\evil.example\\x',
  '/\\evil.example',
  'https://',
  '',
  null,
  undefined,
];
const SAFE = [
  'https://wiki.corp.example/aar/1',
  'http://intranet/x',
  '/docs/runbooks/vcenter',
  '#step-2',
  'prechecks',
  './prechecks',
  '../patch-esxi-host/',
];

describe('safeHref', () => {
  for (const u of UNSAFE) it(`rejects ${JSON.stringify(u)}`, () => expect(safeHref(u)).toBeNull());
  for (const u of SAFE) it(`allows ${u}`, () => expect(safeHref(u)).toBe(u));
});

describe('isHttpUrl, sameSitePath, hostOf', () => {
  it('isHttpUrl is for absolute http(s) only', () => {
    expect(isHttpUrl('https://a.example/x')).toBe(true);
    expect(isHttpUrl('/docs/x')).toBe(false);
    expect(isHttpUrl('javascript:x')).toBe(false);
  });
  it('sameSitePath allows /paths only', () => {
    expect(sameSitePath('/docs/procedures/patch')).toBe('/docs/procedures/patch');
    expect(sameSitePath('https://evil.example/docs')).toBeNull();
    expect(sameSitePath('//evil.example/docs')).toBeNull();
    expect(sameSitePath('docs/x')).toBeNull();
  });
  it('hostOf names the destination', () => {
    expect(hostOf('https://kb.vmware.example/article/1')).toBe('kb.vmware.example');
    expect(hostOf('/docs/x')).toBeNull();
  });
});

describe('imported incidents', () => {
  it('drop unsafe links, foreign pinned pages and a non-http review link', () => {
    let inc = createIncident({ title: 'X' }, 'Ana', 0);
    inc = addEntry(
      inc,
      { category: 'note', text: 'a', link: { url: 'javascript:alert(1)', title: 'x' } },
      'Ana',
      1,
    );
    inc = addEntry(
      inc,
      { category: 'note', text: 'b', link: { url: '/docs/ok', title: 'ok' } },
      'Ana',
      2,
    );
    inc = {
      ...inc,
      actions: [
        {
          id: 'a1',
          text: 't',
          owner: 'o',
          priority: 'P2',
          done: false,
          createdAt: 0,
          link: { url: '//evil/x', title: 'x' },
        },
      ],
      pages: [
        { url: 'https://evil.example/', title: 'evil', kind: 'runbook', at: 0, by: 'x' } as never,
        { url: '/docs/ok', title: 'ok', kind: 'runbook', at: 0, by: 'x' } as never,
      ],
      closure: { kind: 'external', externalUrl: 'data:text/html,x', externalRef: 'PRB1' },
    };
    const out = sanitizeIncidentUrls(inc);
    expect(out.entries.find((e) => e.text === 'a')!.link).toBeUndefined();
    expect(out.entries.find((e) => e.text === 'b')!.link?.url).toBe('/docs/ok');
    expect(out.actions[0]!.link).toBeUndefined();
    expect(out.pages!.map((p) => p.url)).toEqual(['/docs/ok']);
    expect(out.closure).toEqual({ kind: 'external', externalRef: 'PRB1' });
  });
});

describe('closing with a review held elsewhere', () => {
  it('needs an http(s) URL or a ticket id', () => {
    const inc = createIncident({ title: 'X' }, 'Ana', 0);
    const met = (closure: object) =>
      closeChecklist(inc, { kind: 'external', ...closure } as never).find(
        (c) => c.where === 'aar-close',
      )?.done;
    expect(met({ externalUrl: 'javascript:alert(1)' })).toBe(false);
    expect(met({ externalUrl: 'https://wiki/aar' })).toBe(true);
    expect(met({ externalRef: 'PRB1' })).toBe(true);
  });
});
