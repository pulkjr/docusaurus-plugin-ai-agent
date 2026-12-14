/**
 * The services file (plan G1) and its icons (G4): the parser, the shipped JSON
 * Schema agreeing with it, icon resolution, the loader and the CLI.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';
import {
  classifyIcon,
  isSecretParam,
  parseServicesFile,
  SERVICE_ICON_NAMES,
  serviceUrlProblem,
} from '../src/shared/servicesFile.js';
import { resolveServiceIcon } from '../src/client/serviceIcon.js';
import { fetchServicesFile } from '../src/client/servicesStore.js';
import { validateEnvFileText } from '../src/cli.js';
import { validateOptions } from '../src/options.js';

const PKG = join(import.meta.dirname, '..');
const schema = JSON.parse(readFileSync(join(PKG, 'schemas/ai-agent.services.v1.json'), 'utf8'));
const example = JSON.parse(
  readFileSync(join(PKG, 'schemas/examples/ai-agent.services.example.json'), 'utf8'),
);
const ajv = new Ajv({ allErrors: true, strict: true, strictRequired: false });
const schemaValid = ajv.compile(schema);

const base = { schema: 'ai-agent.services/v1' };
const item = (o: object = {}) => ({
  id: 'a',
  name: 'A',
  url: 'https://a.corp.example/',
  ...o,
});
const file = (...items: object[]) => ({ ...base, groups: [{ name: 'G', items }] });

/**
 * [name, file, problems, ajv]. `problems` is how many problems the code reports.
 * `ajv` is whether the JSON Schema accepts the file. They differ where the code is
 * more tolerant (an invalid item is skipped, the file stays usable) or where a
 * rule is beyond JSON Schema (duplicate ids, secret-looking query parameters).
 */
const CASES: [string, unknown, number, boolean][] = [
  ['example', example, 0, true],
  ['minimal', { ...base, groups: [] }, 0, true],
  ['one item', file(item()), 0, true],
  ['unknown fields ignored', { ...file(item({ later: 1 })), future: true }, 0, true],
  ['built-in icon', file(item({ icon: 'database' })), 0, true],
  ['env icon', file(item({ icon: '_env/icons/a.svg' })), 0, true],
  ['http url', file(item({ url: 'http://a.corp.example:8080/x?y=1' })), 0, true],
  // Per-item tolerance: the code skips the item; the schema rejects the file.
  ['item without id', file({ name: 'A', url: 'https://a/' }), 1, false],
  ['item without name', file({ id: 'a', url: 'https://a/' }), 1, false],
  ['item without url', file({ id: 'a', name: 'A' }), 1, false],
  ['javascript url', file(item({ url: 'javascript:alert(1)' })), 1, false],
  ['ftp url', file(item({ url: 'ftp://a.corp.example/' })), 1, false],
  ['relative url', file(item({ url: '/docs/x' })), 1, false],
  ['url with credentials', file(item({ url: 'https://u:p@a.corp.example/' })), 1, false],
  ['bad id', file(item({ id: 'a b' })), 1, false],
  ['tags not a list', file(item({ tags: 'x' })), 1, false],
  ['pinned not boolean', file(item({ pinned: 'yes' })), 1, false],
  ['name too long', file(item({ name: 'x'.repeat(201) })), 1, false],
  ['item not an object', file('x'), 1, false],
  // The icon is dropped, the item stays.
  ['unknown icon', file(item({ icon: 'rocket' })), 1, false],
  ['remote icon', file(item({ icon: 'https://evil.example/i.svg' })), 1, false],
  ['data icon', file(item({ icon: 'data:image/svg+xml,x' })), 1, false],
  ['icon with ..', file(item({ icon: '_env/../x.svg' })), 1, false],
  ['icon with %2e%2e', file(item({ icon: '_env/%2e%2e/x.svg' })), 1, false],
  ['icon with %2f', file(item({ icon: '_env/a%2fb.svg' })), 1, false],
  ['icon outside _env', file(item({ icon: 'icons/x.svg' })), 1, false],
  // Beyond JSON Schema: both pass it, the code reports them.
  ['duplicate id', file(item(), item({ name: 'B' })), 1, true],
  ['secret in query', file(item({ url: 'https://a.corp.example/?token=abc' })), 1, true],
  // Whole-file failures.
  ['not an object', [], 1, false],
  ['wrong schema', { schema: 'ai-agent.services/v2', groups: [] }, 1, false],
  ['no groups', base, 1, false],
  ['group without name', { ...base, groups: [{ items: [item()] }] }, 1, false],
];

describe('parseServicesFile', () => {
  it.each(CASES)('%s: code and schema agree as documented', (_n, f, problems, ajvOk) => {
    const res = parseServicesFile(f);
    expect(res.problems).toHaveLength(problems);
    expect(schemaValid(f)).toBe(ajvOk);
  });

  it('keeps a valid file whole, in order, with pinned flags', () => {
    const res = parseServicesFile(example);
    expect(res.ok).toBe(true);
    expect(res.file?.groups.map((g) => g.items.map((i) => i.id))).toEqual([
      ['vcenter-bos-01', 'vcenter-bos-02'],
      ['service-manager'],
    ]);
    expect(res.file?.groups[0]!.items[0]!.pinned).toBe(true);
    expect(res.file?.groups[0]!.items[1]!.pinned).toBeUndefined();
  });

  it('skips a bad item and keeps the rest', () => {
    const res = parseServicesFile(
      file(
        item({ id: 'good' }),
        item({ id: 'bad', url: 'javascript:alert(1)' }),
        item({ id: 'x' }),
      ),
    );
    expect(res.ok).toBe(true);
    expect(res.file?.groups[0]!.items.map((i) => i.id)).toEqual(['good', 'x']);
    expect(res.problems).toEqual(['groups[0].items[1].url must be an http(s) URL (item skipped)']);
  });

  it('keeps the first of two equal ids', () => {
    const res = parseServicesFile(file(item({ name: 'First' }), item({ name: 'Second' })));
    expect(res.file?.groups[0]!.items.map((i) => i.name)).toEqual(['First']);
    expect(res.problems[0]).toContain('items[1].id "a" is used twice');
  });

  it('skips a group without a name, and drops a group left with no items', () => {
    const res = parseServicesFile({
      ...base,
      groups: [{ items: [item()] }, { name: 'Empty', items: [item({ url: 'x' })] }],
    });
    expect(res.ok).toBe(true);
    expect(res.file?.groups).toEqual([]);
    expect(res.problems).toHaveLength(2);
  });

  it('keeps the item but drops a rejected icon', () => {
    const res = parseServicesFile(file(item({ icon: 'https://evil.example/i.svg' })));
    expect(res.file?.groups[0]!.items[0]!.icon).toBeUndefined();
    expect(res.problems[0]).toContain('items[0].icon must not be a remote URL');
  });

  it('names a missing file kind and a wrong schema', () => {
    expect(parseServicesFile({ schema: 'nope' })).toEqual({
      ok: false,
      problems: ['schema must be "ai-agent.services/v1"'],
    });
  });
});

describe('secret parameter names', () => {
  it.each([
    'authorization',
    'Authorization',
    'pass',
    'jwt',
    'otp',
    'code',
    'auth_code',
    'authCode',
    'apiKey',
    'api_key',
    'key',
    'accessToken',
    'access_token',
    'accesstoken',
    'sessionid',
    'client_secret',
    'clientsecret',
    'X-Auth-Token',
    'secretKey',
    'privateKey',
    'sid',
  ])('flags %s', (n) => expect(isSecretParam(n)).toBe(true));
  it.each([
    'sortKey',
    'publicKey',
    'hotkey',
    'monkey',
    'oauth_state',
    'author',
    'keyword',
    'countryCode',
    'zipCode',
    'view',
    'page',
    'q',
    'tag',
    'passenger',
  ])('allows %s', (n) => expect(isSecretParam(n)).toBe(false));
});

describe('encoded paths and secret names (QA)', () => {
  it.each([
    '_env/%2e%2e/x.svg',
    '_env/%2E%2E/x.svg',
    '_env/a%2fb.svg',
    '_env/a%5cb.svg',
    '_env/.%2e/x.svg',
  ])('rejects the icon %s', (icon) => {
    expect(classifyIcon(icon).kind).toBe('rejected');
  });
  it.each([
    ['https://a.example/?accesstoken=1', 'secret'],
    ['https://a.example/?sessionid=1', 'secret'],
    ['https://a.example/?apiKey=1', 'secret'],
    ['https://a.example/#access_token=abc', 'fragment'],
    ['https://a.example/#/page?id=1&client_secret=x', 'fragment'],
    ['https://a.example/?keyword=vpn&author=ana&q=x', null],
    ['https://a.example/#section-2', null],
    ['https://a.example/#tab=keys-list', null],
  ])('%s', (url, why) => {
    const res = serviceUrlProblem(url);
    if (why === null) expect(res).toBeNull();
    else expect(res).toContain(why);
  });
});

describe('serviceUrlProblem', () => {
  it.each([
    ['https://a.corp.example/ui/', null],
    ['http://a.corp.example/', null],
    ['https://a.corp.example/?page=2&view=list', null],
    ['https://a.corp.example/?api_key=1', 'secret'],
    ['https://a.corp.example/?X-Token=1', 'secret'],
    ['https://a.corp.example/?sig=1', 'secret'],
    ['https://a.corp.example/?password=1', 'secret'],
    ['https://u@a.corp.example/', 'credentials'],
    ['mailto:x@y.example', 'http(s)'],
    ['//a.corp.example/', 'absolute'],
    ['not a url', 'absolute'],
  ])('%s', (url, why) => {
    const res = serviceUrlProblem(url);
    if (why === null) expect(res).toBeNull();
    else expect(res).toContain(why);
  });
});

describe('icons (G4)', () => {
  it('ships the 14 built-ins, and each resolves to itself', () => {
    expect(SERVICE_ICON_NAMES).toHaveLength(14);
    for (const name of SERVICE_ICON_NAMES)
      expect(resolveServiceIcon(name)).toEqual({ kind: 'builtin', name });
  });

  it('resolves an _env/ image against the base URL', () => {
    expect(resolveServiceIcon('_env/icons/x.svg')).toEqual({
      kind: 'env',
      src: '/_env/icons/x.svg',
    });
    expect(resolveServiceIcon('_env/icons/x.svg', '/docs-site/')).toEqual({
      kind: 'env',
      src: '/docs-site/_env/icons/x.svg',
    });
    expect(resolveServiceIcon('_env/a/b.PNG'.toLowerCase(), '/s')).toEqual({
      kind: 'env',
      src: '/s/_env/a/b.png',
    });
  });

  it.each(['svg', 'png', 'webp', 'jpg', 'jpeg', 'gif'])('allows .%s', (ext) => {
    expect(classifyIcon(`_env/i.${ext}`).kind).toBe('env');
  });

  it.each([
    'https://evil.example/i.svg',
    'http://evil.example/i.svg',
    '//evil.example/i.svg',
    'data:image/svg+xml,<svg/>',
    'javascript:alert(1)',
    '_env/../secret.svg',
    '_env//evil.example/i.svg',
    '_env/a\\b.svg',
    '_env/i.svg?x=1',
    '_env/i.svg#x',
    '_env/i.html',
    '_env/i.SVG',
    '_env/',
    '/_env/i.svg',
    'icons/i.svg',
    'rocket',
  ])('falls back to link for %s', (icon) => {
    expect(classifyIcon(icon).kind).toBe('rejected');
    expect(resolveServiceIcon(icon)).toEqual({ kind: 'builtin', name: 'link' });
  });

  it('falls back to link when the icon is missing or not a string', () => {
    for (const v of [undefined, null, '', 5, {}])
      expect(resolveServiceIcon(v)).toEqual({ kind: 'builtin', name: 'link' });
    expect(classifyIcon(undefined).kind).toBe('none');
  });
});

describe('fetchServicesFile', () => {
  const url = '/_env/ai-agent.services.json';
  const reply = (body: string, status = 200) =>
    (async () => new Response(body, { status })) as unknown as typeof fetch;

  it('loads a valid file with no-cache', async () => {
    let init: RequestInit | undefined;
    const f = (async (_u: string, i: RequestInit) => {
      init = i;
      return new Response(JSON.stringify(example));
    }) as unknown as typeof fetch;
    const res = await fetchServicesFile(url, f);
    expect(res).toMatchObject({ status: 'ok', itemCount: 3, problems: [] });
    expect(init?.cache).toBe('no-cache');
  });

  it('counts a missing file and an HTML catch-all as missing', async () => {
    expect((await fetchServicesFile(url, reply('', 404))).status).toBe('missing');
    expect((await fetchServicesFile(url, reply('<!doctype html><html>'))).status).toBe('missing');
  });

  it('reports invalid JSON and a wrong schema as invalid', async () => {
    expect((await fetchServicesFile(url, reply('{nope'))).status).toBe('invalid');
    expect(await fetchServicesFile(url, reply('{"schema":"x"}'))).toMatchObject({
      status: 'invalid',
      errors: ['schema must be "ai-agent.services/v1"'],
    });
  });

  it('keeps the valid items and lists the skipped ones', async () => {
    const res = await fetchServicesFile(
      url,
      reply(JSON.stringify(file(item(), item({ id: 'b', url: 'javascript:x' })))),
    );
    expect(res).toMatchObject({ status: 'ok', itemCount: 1 });
    expect(res.status === 'ok' && res.problems).toHaveLength(1);
  });

  it('reports a server error and a network failure as error', async () => {
    expect((await fetchServicesFile(url, reply('x', 500))).status).toBe('error');
    const down = (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    expect((await fetchServicesFile(url, down)).status).toBe('error');
  });
});

describe('validate-env with services files', () => {
  it('passes the shipped example', () => {
    const res = validateEnvFileText(JSON.stringify(example));
    expect(res.ok).toBe(true);
    expect(res.lines[0]).toBe('3 services in 2 groups, 2 pinned');
  });

  it('fails on a skipped item and prints its path', () => {
    const res = validateEnvFileText(JSON.stringify(file(item({ url: 'javascript:alert(1)' }))));
    expect(res.ok).toBe(false);
    expect(res.lines.join('\n')).toContain('groups[0].items[0].url must be an http(s) URL');
  });

  it('fails on a wrong services schema, and still validates environment files', () => {
    expect(validateEnvFileText('{"schema":"ai-agent.services/v1"}').ok).toBe(false);
    expect(validateEnvFileText('{"schema":"ai-agent.env/v1","ai":{"enabled":false}}').ok).toBe(
      true,
    );
  });
});

describe('servicesFile option', () => {
  it('defaults to _env/ai-agent.services.json and accepts same-server paths only', () => {
    const v = (servicesFile?: string) =>
      validateOptions({
        validate: (s, o) => {
          const r = s.validate(o);
          if (r.error) throw r.error;
          return r.value;
        },
        options: servicesFile === undefined ? {} : { servicesFile },
      } as never) as { servicesFile: string };
    expect(v().servicesFile).toBe('_env/ai-agent.services.json');
    expect(v('/_env/tools.json').servicesFile).toBe('/_env/tools.json');
    expect(() => v('https://evil.example/s.json')).toThrow();
    expect(() => v('//evil.example/s.json')).toThrow();
    expect(() => v('_env/s.txt')).toThrow();
  });
});
