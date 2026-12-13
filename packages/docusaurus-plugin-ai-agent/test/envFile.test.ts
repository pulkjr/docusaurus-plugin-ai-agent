/**
 * The environment file (plan B2 / D6): validation, the shipped JSON Schema
 * agreeing with the code, applying it to the config, loading it, and the CLI.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';
import { compareVersions, endpointProblem, parseEnvFile } from '../src/shared/envFile.js';
import { applyEnv } from '../src/client/envConfig.js';
import { fetchEnvFile } from '../src/client/envStore.js';
import { secretLookingFields, validateEnvFileText } from '../src/cli.js';
import { devEnvFile, envFileUrl } from '../src/index.js';
import { validateOptions, type PluginOptions } from '../src/options.js';
import type { ClientConfig } from '../src/shared/types.js';

const PKG = join(import.meta.dirname, '..');
const schema = JSON.parse(readFileSync(join(PKG, 'schemas/ai-agent.env.v1.json'), 'utf8'));
const ajv = new Ajv({ allErrors: true, strict: true, strictRequired: false });
const schemaValid = ajv.compile(schema);

const base = { schema: 'ai-agent.env/v1' };
const ai = { endpoint: 'https://llm.corp.example/v1', chatModel: 'gpt-x' };

/** [name, file, valid]. `codeOnly` marks rules JSON Schema can't express. */
const CASES: [string, unknown, boolean, { codeOnly?: boolean }?][] = [
  ['minimal', base, true],
  ['AI off with no endpoint', { ...base, ai: { enabled: false } }, true],
  ['AI on', { ...base, ai }, true],
  ['http localhost', { ...base, ai: { ...ai, endpoint: 'http://localhost:4010/v1' } }, true],
  ['http 127.0.0.1', { ...base, ai: { ...ai, endpoint: 'http://127.0.0.1:8080' } }, true],
  ['unknown fields kept', { ...base, future: { x: 1 }, ai: { ...ai, later: true } }, true],
  ['message null', { ...base, ai: { ...ai, message: null } }, true],
  ['message text', { ...base, ai: { ...ai, message: 'Proxy maintenance until 14:00 UTC' } }, true],
  ['site help path', { ...base, ai: { ...ai, apiKeyHelpUrl: '/docs/key' } }, true],
  [
    'mailto doc issue',
    { ...base, links: { docIssue: 'mailto:docs@corp.example?subject={title}' } },
    true,
  ],
  [
    'cmdb path',
    { ...base, cmdb: { items: [{ id: 'CI1', name: 'cl01' }], url: '/_env/cmdb.json' } },
    true,
  ],
  ['not an object', [], false],
  ['wrong schema', { schema: 'ai-agent.env/v2' }, false],
  ['no schema', { ai }, false],
  [
    'http remote endpoint',
    { ...base, ai: { ...ai, endpoint: 'http://llm.corp.example/v1' } },
    false,
  ],
  [
    'endpoint with credentials',
    { ...base, ai: { ...ai, endpoint: 'https://u:p@llm.corp/v1' } },
    false,
  ],
  ['endpoint with query', { ...base, ai: { ...ai, endpoint: 'https://llm.corp/v1?key=1' } }, false],
  ['javascript endpoint', { ...base, ai: { ...ai, endpoint: 'javascript:alert(1)' } }, false],
  ['AI on without endpoint', { ...base, ai: { chatModel: 'gpt-x' } }, false],
  ['AI on without model', { ...base, ai: { endpoint: ai.endpoint } }, false],
  ['enabled not boolean', { ...base, ai: { ...ai, enabled: 'yes' } }, false],
  ['bad check path', { ...base, ai: { ...ai, apiKeyCheckPath: 'models' } }, false],
  ['javascript unlock url', { ...base, ai: { ...ai, apiKeyUnlockUrl: 'javascript:x' } }, false],
  ['protocol-relative help', { ...base, ai: { ...ai, apiKeyHelpUrl: '//evil.example/x' } }, false],
  ['data: itsm link', { ...base, links: { itsmIncident: 'data:text/html,x' } }, false],
  ['mailto itsm link', { ...base, links: { itsmIncident: 'mailto:x@y' } }, false],
  ['cmdb item without id', { ...base, cmdb: { items: [{ name: 'x' }] } }, false],
  ['remote cmdb url', { ...base, cmdb: { url: 'https://evil.example/cmdb.json' } }, false],
  ['bad version', { ...base, minPluginVersion: '1.0' }, false],
  ['bad environment name', { ...base, environment: { name: 'prod boston' } }, false],
  ['label too long', { ...base, environment: { label: 'x'.repeat(61) } }, false],
  [
    'allowlist without the chat model',
    { ...base, ai: { ...ai, modelAllowlist: ['other'] } },
    false,
    { codeOnly: true },
  ],
];

describe('parseEnvFile', () => {
  for (const [name, file, valid] of CASES) {
    it(`${valid ? 'accepts' : 'rejects'} ${name}`, () => {
      const res = parseEnvFile(file);
      expect(res.ok, res.ok ? '' : res.errors.join('; ')).toBe(valid);
    });
  }

  it('names the field in each error', () => {
    const res = parseEnvFile({ ...base, ai: { endpoint: 'http://x.example' } });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors).toEqual([
        'ai.endpoint must use https (http is allowed for localhost only)',
        'ai.chatModel is required unless ai.enabled is false',
      ]);
    }
  });

  it('checks endpoints', () => {
    expect(endpointProblem('https://a.example/v1')).toBeNull();
    expect(endpointProblem('http://[::1]:4010/v1')).toBeNull();
    expect(endpointProblem('nope')).toMatch(/absolute/);
  });

  it('compares versions', () => {
    expect(compareVersions('0.1.0', '0.1.0')).toBe(0);
    expect(compareVersions('0.1.0', '0.2.0')).toBe(-1);
    expect(compareVersions('1.0.0-rc.1', '0.9.9')).toBe(1);
  });
});

describe('the shipped JSON Schema agrees with parseEnvFile', () => {
  for (const [name, file, valid, opts] of CASES) {
    if (opts?.codeOnly) continue;
    it(name, () => {
      expect(schemaValid(file), ajv.errorsText(schemaValid.errors)).toBe(valid);
    });
  }

  it('the example files are valid both ways', () => {
    const dir = join(PKG, 'schemas/examples');
    const files = readdirSync(dir).filter((f) => !f.includes('services'));
    expect(files.length).toBeGreaterThan(1);
    for (const f of files) {
      const json = JSON.parse(readFileSync(join(dir, f), 'utf8'));
      expect(schemaValid(json), `${f}: ${ajv.errorsText(schemaValid.errors)}`).toBe(true);
      expect(parseEnvFile(json).ok, f).toBe(true);
    }
  });
});

const CONFIG = {
  aiEnabled: false,
  pluginVersion: '0.2.0',
  gitSha: 'abc123',
  builtAt: '2026-01-01T00:00:00.000Z',
  envFileUrl: '/_env/ai-agent.env.json',
  aboutRoute: '/about',
  apiKeyCheckPath: '/models',
  apiKeyHelpUrl: '/docs/key',
} as ClientConfig;
const URL_ = CONFIG.envFileUrl;

describe('applyEnv', () => {
  it('keeps AI off while loading, with no reason yet', () => {
    const c = applyEnv(CONFIG, { status: 'loading' });
    expect(c.aiEnabled).toBe(false);
    expect(c.aiStatus).toEqual({ state: 'loading', reason: undefined, errors: undefined });
  });

  it.each([
    [{ status: 'missing', url: URL_ } as const, /No environment file/],
    [{ status: 'invalid', url: URL_, errors: ['x'] } as const, /not valid/],
    [{ status: 'error', url: URL_, message: 'HTTP 500' } as const, /could not be read.*HTTP 500/],
    [{ status: 'ok', url: URL_, env: { ...base, ai: { enabled: false } } } as const, /turned off/],
    [
      { status: 'ok', url: URL_, env: { ...base, ai, minPluginVersion: '9.0.0' } } as const,
      /requires plugin version 9\.0\.0/,
    ],
    [{ status: 'ok', url: URL_, env: base } as const, /no "ai" section/],
  ])('turns AI off for %o', (state, reason) => {
    const c = applyEnv(CONFIG, state as never);
    expect(c.aiEnabled).toBe(false);
    expect(c.endpoint).toBeUndefined();
    expect(c.aiStatus.state).toBe('off');
    expect(c.aiStatus.reason).toMatch(reason);
  });

  it('applies a valid file', () => {
    const env = {
      ...base,
      environment: { label: 'PROD' },
      links: { itsmIncident: 'https://itsm/{id}' },
      ai: {
        ...ai,
        endpoint: 'https://llm.corp.example/v1/',
        message: 'Maintenance',
        apiKeyUnlockUrl: 'https://u',
      },
    } as const;
    const c = applyEnv(CONFIG, { status: 'ok', url: URL_, env: env as never });
    expect(c).toMatchObject({
      aiEnabled: true,
      endpoint: 'https://llm.corp.example/v1',
      chatModel: 'gpt-x',
      apiKeyCheckPath: '/models',
      apiKeyHelpUrl: '/docs/key',
      apiKeyUnlockUrl: 'https://u',
      aiMessage: 'Maintenance',
      environment: { label: 'PROD' },
      links: { itsmIncident: 'https://itsm/{id}' },
      aiStatus: { state: 'on' },
    });
  });

  it('shows the message and environment even when AI is off', () => {
    const env = {
      ...base,
      environment: { label: 'Enclave' },
      ai: { enabled: false, message: 'Hi' },
    };
    const c = applyEnv(CONFIG, { status: 'ok', url: URL_, env: env as never });
    expect(c.aiEnabled).toBe(false);
    expect(c.aiMessage).toBe('Hi');
    expect(c.environment?.label).toBe('Enclave');
  });
});

function fakeFetch(status: number, body: string | Error): typeof fetch {
  return (async (_url: string, init?: RequestInit) => {
    expect(init?.cache).toBe('no-cache');
    if (body instanceof Error) throw body;
    return new Response(body, { status });
  }) as typeof fetch;
}

describe('fetchEnvFile', () => {
  it('loads a valid file', async () => {
    const s = await fetchEnvFile(URL_, fakeFetch(200, JSON.stringify({ ...base, ai })));
    expect(s.status).toBe('ok');
  });
  it('treats 404 as missing', async () => {
    expect((await fetchEnvFile(URL_, fakeFetch(404, ''))).status).toBe('missing');
  });
  it('treats an HTML fallback page as missing, with a hint', async () => {
    const s = await fetchEnvFile(URL_, fakeFetch(200, '<!DOCTYPE html><html>'));
    expect(s).toMatchObject({ status: 'missing', hint: expect.stringMatching(/_env/) });
  });
  it('reports bad JSON and schema errors as invalid', async () => {
    expect((await fetchEnvFile(URL_, fakeFetch(200, '{nope'))).status).toBe('invalid');
    const s = await fetchEnvFile(URL_, fakeFetch(200, '{"schema":"x"}'));
    expect(s).toMatchObject({ status: 'invalid', errors: [expect.stringMatching(/schema/)] });
  });
  it('reports server and network errors', async () => {
    expect(await fetchEnvFile(URL_, fakeFetch(500, ''))).toMatchObject({
      status: 'error',
      message: expect.stringMatching(/500/),
    });
    expect((await fetchEnvFile(URL_, fakeFetch(0, new TypeError('offline')))).status).toBe('error');
  });
});

describe('validate-env CLI', () => {
  it('passes a valid file with a summary', () => {
    const r = validateEnvFileText(JSON.stringify({ ...base, ai }));
    expect(r.ok).toBe(true);
    expect(r.lines[0]).toMatch(/AI on: llm\.corp\.example, model gpt-x/);
  });
  it('warns about secret-looking fields, and fails bad JSON', () => {
    const r = validateEnvFileText(JSON.stringify({ ...base, ai: { ...ai, apiKey: 'sk-1' } }));
    expect(r.ok).toBe(true);
    expect(r.lines.some((l) => /ai\.apiKey looks like a secret/.test(l))).toBe(true);
    expect(validateEnvFileText('{').ok).toBe(false);
  });
  it('finds secret-looking field names at any depth', () => {
    expect(
      secretLookingFields({ a: { client_secret: 1, list: [{ token: 2 }] }, keyword: 3 }),
    ).toEqual(['a.client_secret', 'a.list[0].token']);
  });
});

describe('plugin side', () => {
  const opts = (o: object) =>
    validateOptions({
      validate: (schema, v) => schema.validate(v).value,
      options: o,
    } as never) as PluginOptions;

  it('resolves the env file URL under baseUrl', () => {
    expect(envFileUrl('/kb/', '_env/ai-agent.env.json')).toBe('/kb/_env/ai-agent.env.json');
    expect(envFileUrl('/kb/', '/shared/env.json')).toBe('/shared/env.json');
  });

  it('rejects an env file on another server', () => {
    const v = (envFile: string) =>
      validateOptions({
        validate: (schema, o) => {
          const r = schema.validate(o);
          if (r.error) throw r.error;
          return r.value;
        },
        options: { envFile },
      } as never);
    expect(() => v('https://evil.example/env.json')).toThrow();
    expect(() => v('//evil.example/env.json')).toThrow();
    expect(() => v('env/site.json')).not.toThrow();
  });

  it('makes a dev env file from build-time options, and nothing without them', () => {
    expect(devEnvFile(opts({}))).toBeNull();
    const env = devEnvFile(opts({ endpoint: 'http://localhost:4010/v1', chatModel: 'mock-gpt' }));
    expect(parseEnvFile(env).ok).toBe(true);
    expect(env?.ai).toMatchObject({ endpoint: 'http://localhost:4010/v1', chatModel: 'mock-gpt' });
  });
});
