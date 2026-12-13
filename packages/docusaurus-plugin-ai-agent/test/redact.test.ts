/**
 * Plan A1: no secret in any outbound payload or file. A corpus of realistic
 * secrets goes through every path that leaves the browser.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { findSecrets, maskDeep, maskSecrets } from '../src/client/redact.js';
import { maskMessages, streamChat } from '../src/client/llm/chatClient.js';
import { addEntry, createIncident, editEntry } from '../src/client/incident.js';
import { incidentExport, reportMarkdown } from '../src/client/incidentReport.js';
import {
  mergeIncident,
  mergeRun,
  restoreMasked,
  worklogExport,
} from '../src/client/importMerge.js';
import { mailtoHref } from '../src/client/ownerEmail.js';
import { createRun } from '../src/client/worklog.js';
import { addRunNote } from '../src/client/annotations.js';

const T0 = Date.UTC(2026, 11, 1, 9, 0);

/** [text containing a secret, the secret itself]. */
const CORPUS: [string, string][] = [
  ['password=Hunter2!', 'Hunter2!'],
  ['Password: s3cr3t-Pa55', 's3cr3t-Pa55'],
  ['--password=Tr0ub4dor&3', 'Tr0ub4dor&3'],
  ['api_key: 9f8e7d6c5b4a39281706', '9f8e7d6c5b4a39281706'],
  ['client_secret=Xy9-abcDEF_123456', 'Xy9-abcDEF_123456'],
  ['Authorization: Bearer abcdefghijklmnop123', 'abcdefghijklmnop123'],
  ['authorization: Basic dXNlcjpwYXNzd29yZA==', 'dXNlcjpwYXNzd29yZA=='],
  ['curl -H "Authorization: Token 0123456789abcdef"', '0123456789abcdef'],
  [
    'jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
    'eyJzdWIiOiIxMjM0NTY3ODkwIn0',
  ],
  ['OPENAI key sk-proj-AbCdEfGhIjKlMnOpQrStUv123', 'AbCdEfGhIjKlMnOpQrStUv123'],
  ['key sk-ant-api03-ZYXWVUTSRQPONMLK9876', 'ZYXWVUTSRQPONMLK9876'],
  ['token ghp_aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789', 'aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789'],
  ['pat github_pat_11ABCDEFG0abcdefghijklmnopqrstuv', '11ABCDEFG0abcdefghijklmnopqrstuv'],
  ['AKIAIOSFODNN7EXAMPLE was used', 'IOSFODNN7EXAMPLE'],
  [
    'https://acct.blob.core.windows.net/c/f?sv=2022-11-02&ss=b&sig=AbCd%2BEfGh1234567890%3D',
    'AbCd%2BEfGh1234567890%3D',
  ],
  ['Server=db01;Database=ops;User Id=sa;Password=P@ssw0rd!;Encrypt=true', 'P@ssw0rd!'],
  [
    'DefaultEndpointsProtocol=https;AccountName=x;AccountKey=q1w2e3r4t5y6u7i8o9p0==;',
    'q1w2e3r4t5y6u7i8o9p0==',
  ],
  ['Endpoint=sb://ns/;SharedAccessKeyName=root;SharedAccessKey=K3yV4lue+/abc=', 'K3yV4lue+/abc='],
  ['mysql -u root -pS3cretRoot ops', 'S3cretRoot'],
  ['mysqldump -h db01 -u bak -pB4ckup! ops > ops.sql', 'B4ckup!'],
  ['connect to postgres://admin:Sup3rS3cret@db01:5432/ops', 'Sup3rS3cret'],
  [
    '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\n-----END OPENSSH PRIVATE KEY-----',
    'b3BlbnNzaC1rZXktdjEAAAAA',
  ],
];

/** Ops text that must come through unchanged. */
const BENIGN = [
  'vmware-vpxd: STOPPED',
  'ssh -p 22 root@esx01',
  'mysql -u root -p ops',
  'Reset the password in the vCenter UI, then retry.',
  'eyJ is how a JWT starts',
  'https://vcenter-bos-01.corp.example/ui/',
  'grep -i sig= /var/log/messages',
  'Token expired; ask the user to sign in again.',
];

const ALL = CORPUS.map(([t]) => t).join('\n');
const SECRETS = CORPUS.map(([, s]) => s);

function expectNoSecret(out: string) {
  for (const s of SECRETS) expect(out, `leaked ${s}`).not.toContain(s);
}

describe('maskSecrets', () => {
  for (const [text, secret] of CORPUS) {
    it(`finds and masks ${JSON.stringify(text.slice(0, 40))}`, () => {
      expect(findSecrets(text)).not.toEqual([]);
      const m = maskSecrets(text);
      expect(m).not.toContain(secret);
      expect(m).toMatch(/\*{4}|REMOVED/);
      expect(findSecrets(m)).toEqual([]);
    });
  }

  it('is idempotent', () => {
    const once = maskSecrets(ALL);
    expect(maskSecrets(once)).toBe(once);
  });

  it('keeps the label so the text still reads', () => {
    expect(maskSecrets('password=Hunter2!')).toBe('password=****');
    expect(maskSecrets('Authorization: Bearer abcdefghijklmnop123')).toBe(
      'Authorization: Bearer ****',
    );
    expect(maskSecrets('mysql -u root -pS3cretRoot ops')).toBe('mysql -u root -p**** ops');
    expect(maskSecrets('postgres://admin:Sup3rS3cret@db01')).toBe('postgres://admin:****@db01');
  });

  for (const text of BENIGN) {
    it(`leaves ${JSON.stringify(text)} alone`, () => {
      expect(maskSecrets(text)).toBe(text);
    });
  }

  it('masks JSON values without breaking the JSON', () => {
    const data = { a: ALL, list: [{ text: 'password: "x y"' }], n: 3, ok: true, nil: null };
    const out = JSON.stringify(maskDeep(data));
    expect(() => JSON.parse(out)).not.toThrow();
    expectNoSecret(out);
    expect(JSON.parse(out)).toMatchObject({ n: 3, ok: true, nil: null });
  });
});

describe('every outbound path is masked', () => {
  afterEach(() => vi.unstubAllGlobals());

  function incidentWithSecrets() {
    let inc = createIncident({ title: 'DB login failures', symptom: ALL }, 'Ana', T0);
    inc = addEntry(inc, { category: 'triage', text: ALL, detail: ALL }, 'Ana', T0 + 60_000);
    return inc;
  }

  it('LLM requests: messages and tool-call arguments', async () => {
    let body = '';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        body = String(init.body);
        return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), {
          headers: { 'content-type': 'application/json' },
        });
      }),
    );
    await streamChat({
      conn: {
        endpoint: 'https://llm.example/v1',
        apiKey: 'k',
        keyLockedMatcher: { statuses: [423], messagePattern: 'lock' },
      },
      model: 'm',
      messages: [
        { role: 'system', content: ALL },
        { role: 'user', content: ALL },
        {
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              id: 'c1',
              type: 'function',
              function: { name: 'search_docs', arguments: JSON.stringify({ query: ALL }) },
            },
          ],
        },
        { role: 'tool', tool_call_id: 'c1', content: ALL },
      ],
    });
    expectNoSecret(body);
    const sent = JSON.parse(body) as {
      messages: { tool_calls?: { function: { arguments: string } }[] }[];
    };
    expect(() => JSON.parse(sent.messages[2]!.tool_calls![0]!.function.arguments)).not.toThrow();
  });

  it('maskMessages leaves ids and roles alone', () => {
    const out = maskMessages([{ role: 'tool', tool_call_id: 'password=x', content: 'password=x' }]);
    expect(out[0]).toEqual({ role: 'tool', tool_call_id: 'password=x', content: 'password=****' });
  });

  it('the after-action report (print, Markdown download, copy)', () => {
    expectNoSecret(reportMarkdown(incidentWithSecrets(), T0 + 120_000));
  });

  it('incident and work-log JSON exports', () => {
    expectNoSecret(JSON.stringify(maskDeep(incidentExport(incidentWithSecrets(), 'https://s/'))));
    const run = addRunNote(
      createRun({ url: '/docs/p', title: 'P', steps: [] }, ALL, T0),
      { kind: 'output', text: ALL, stepId: undefined } as never,
      T0,
    );
    expectNoSecret(JSON.stringify(maskDeep(worklogExport([run], 'https://s/'))));
  });

  it('mailto links', () => {
    const href = decodeURIComponent(mailtoHref(['o@x.example'], { subject: ALL, body: ALL }));
    expectNoSecret(href);
  });
});

describe('a masked export round-trips to the browser that made it', () => {
  it('re-importing an incident is a no-op', () => {
    let inc = createIncident({ title: 'Outage', symptom: 'password=Hunter2!' }, 'Ana', T0);
    inc = addEntry(inc, { category: 'triage', text: 'pwd=abc123', detail: ALL }, 'Ana', T0 + 1);
    inc = editEntry(inc, inc.entries.at(-1)!.id, 'token=zzz999', 'Ana', T0 + 2);
    const exported = maskDeep(inc);
    expect(JSON.stringify(exported)).not.toContain('Hunter2!');
    const res = mergeIncident(inc, exported, 'Bo', T0 + 10);
    expect(res.changed).toBe(false);
    expect(res.incident).toEqual(inc);
  });

  it('re-importing a run is a no-op', () => {
    const run = createRun({ url: '/docs/p', title: 'P', steps: [] }, 'password=Hunter2!', T0);
    const res = mergeRun(run, maskDeep(run));
    expect(res.changed).toBe(false);
  });

  it('a real edit elsewhere still wins over a masked value', () => {
    expect(restoreMasked({ a: 'new text' }, { a: 'password=x' })).toEqual({ a: 'new text' });
    expect(restoreMasked({ a: 'password=****' }, { a: 'password=x' })).toEqual({ a: 'password=x' });
  });
});
