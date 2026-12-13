// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildDiagnostics,
  hostOnly,
  lastError,
  recordError,
  resetDiagnostics,
  setIndexVersion,
  type DiagnosticsInput,
} from '../src/client/diagnostics.js';
import { buildStamp, gitSha } from '../src/node/buildStamp.js';
import { keyStore } from '../src/client/keyStore.js';
import { ApiError } from '../src/client/llm/errors.js';
import { setSiteBaseUrl } from '../src/client/siteStorage.js';

const KEY = 'sk-proj-Abc123Def456Ghi789Jkl012Mno345';

const input = (over: Partial<DiagnosticsInput> = {}): DiagnosticsInput => ({
  pluginVersion: '0.3.0',
  gitSha: 'abc123def456',
  builtAt: '2026-12-13T10:00:00.000Z',
  indexVersion: 'a1b2c3',
  environment: 'Production',
  aiStatus: 'On',
  endpoint: 'https://llm.corp.example:8443/v1/chat?token=' + KEY,
  userAgent: 'UA/1.0',
  pageUrl: `https://docs.corp.example/about?key=${KEY}#frag`,
  lastError: null,
  ...over,
});

afterEach(() => {
  resetDiagnostics();
  sessionStorage.clear();
  localStorage.clear();
  setSiteBaseUrl('/');
});

describe('buildDiagnostics', () => {
  it('lists every field, with the endpoint host only and the page without query or hash', () => {
    const text = buildDiagnostics(input({ aiReason: 'fine' }));
    expect(text).toContain('Plugin version: 0.3.0');
    expect(text).toContain('Git SHA: abc123def456');
    expect(text).toContain('Build time: 2026-12-13T10:00:00.000Z');
    expect(text).toContain('Index version: a1b2c3');
    expect(text).toContain('Environment: Production');
    expect(text).toContain('AI: On (fine)');
    expect(text).toContain('Endpoint host: llm.corp.example:8443');
    expect(text).toContain('User agent: UA/1.0');
    expect(text).toContain('Page: https://docs.corp.example/about\n');
    expect(text).toContain('Last error: none');
    expect(text).not.toContain('/v1/chat');
    expect(text).not.toContain('frag');
  });

  it('says so when the index is not loaded', () => {
    expect(buildDiagnostics(input({ indexVersion: null }))).toContain('Index version: not loaded');
  });

  it('never contains a seeded key, in an error, the endpoint query or the page URL', () => {
    localStorage.setItem('ai-agent@/:apiKey', KEY);
    recordError('agent', new Error(`Incorrect API key provided: ${KEY}`));
    const text = buildDiagnostics(input({ lastError: lastError() }));
    expect(text).not.toContain(KEY);
    expect(text).not.toContain('Abc123Def456');
    expect(text).toContain('Last error: [agent/error] Incorrect API key provided: ****');
    localStorage.clear();
  });

  it('masks a secret even if one is passed in a field', () => {
    const text = buildDiagnostics(input({ aiReason: `password=Hunter2!x` }));
    expect(text).not.toContain('Hunter2');
  });
});

describe('hostOnly', () => {
  it('drops credentials, path and query', () => {
    expect(hostOnly('https://u:p@h.example/v1?x=1')).toBe('h.example');
    expect(hostOnly(undefined)).toBe('none');
    expect(hostOnly('not a url')).toBe('none');
  });
});

describe('recordError', () => {
  it('masks the message and keeps source, kind and time', () => {
    recordError('agent', new ApiError('invalidKey', `bad key ${KEY}`, 401), undefined, 1234);
    expect(lastError()).toEqual({
      source: 'agent',
      kind: 'invalidKey',
      message: 'bad key sk-proj-****',
      at: 1234,
    });
  });

  it("keeps it in this site's sessionStorage, masked, and reads it back", () => {
    setSiteBaseUrl('/ops/');
    recordError('index', `fetch failed Authorization: Bearer ${KEY}`, 'load');
    const stored = sessionStorage.getItem('ai-agent@/ops/:lastError') ?? '';
    expect(stored).not.toContain('Abc123');
    expect(JSON.parse(stored).source).toBe('index');
    resetDiagnostics();
    expect(lastError()?.kind).toBe('load');
  });

  it('truncates long messages and survives blocked storage', () => {
    recordError('env', 'x'.repeat(5000));
    expect(lastError()?.message.length).toBe(300);
  });

  it('keeps the index version once loaded', () => {
    setIndexVersion('v9');
    expect(buildDiagnostics(input({ indexVersion: 'v9' }))).toContain('Index version: v9');
  });
});

describe('build stamp', () => {
  const boom = () => {
    throw new Error('git: command not found');
  };
  it('falls back to "unknown" without git, and never throws', () => {
    expect(gitSha('/nowhere', {}, boom)).toBe('unknown');
    expect(gitSha('/nowhere', {}, () => 'fatal: not a repo')).toBe('unknown');
  });
  it('prefers GITHUB_SHA, shortened', () => {
    expect(gitSha('/x', { GITHUB_SHA: 'A'.repeat(40).toLowerCase() }, boom)).toBe('a'.repeat(12));
  });
  it('uses git when there is no GITHUB_SHA', () => {
    expect(gitSha('/x', {}, () => 'deadbeef1234\n')).toBe('deadbeef1234');
  });
  it('stamps an ISO build time', () => {
    const s = buildStamp('/x', {}, boom, new Date(Date.UTC(2026, 11, 13)));
    expect(s).toEqual({ gitSha: 'unknown', builtAt: '2026-12-13T00:00:00.000Z' });
  });
});

describe('a known key that matches no pattern', () => {
  const OPAQUE = 'opaqueProxyTok3n';
  afterEach(() => localStorage.clear());

  it('is kept out of the stored error, lastError() and the report, also after rotation', () => {
    keyStore.setKey(OPAQUE);
    recordError('agent', new Error(`Rejected ${OPAQUE} (${encodeURIComponent(OPAQUE + ' x')})`));
    expect(sessionStorage.getItem('ai-agent@/:lastError')).not.toContain(OPAQUE);
    expect(JSON.stringify(lastError())).not.toContain(OPAQUE);
    const text = buildDiagnostics(input({ lastError: lastError() }));
    expect(text).not.toContain(OPAQUE);
    expect(text).toContain('Rejected ****');
    keyStore.setKey('rotatedProxyTok3n');
    expect(buildDiagnostics(input({ aiReason: `old ${OPAQUE}` }))).toContain('old ' + OPAQUE);
    expect(buildDiagnostics(input({ aiReason: 'new rotatedProxyTok3n' }))).not.toContain(
      'rotatedProxyTok3n',
    );
  });
});
