// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { maskDeep, maskSecrets } from '../src/client/redact.js';
import { keyStore } from '../src/client/keyStore.js';
import { copyText, downloadJson, downloadText } from '../src/client/outbound.js';
import { mailtoHref } from '../src/client/ownerEmail.js';
import { maskMessages, streamChat } from '../src/client/llm/chatClient.js';
import { classifyHttpError } from '../src/client/llm/errors.js';

const KEY = 'opaqueProxyTok3n';

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('maskSecrets scrubs the key this browser holds', () => {
  it('masks the exact and URL-encoded forms, and is idempotent', () => {
    keyStore.setKey(KEY);
    const out = maskSecrets(`bad token ${KEY}`);
    expect(out).not.toContain(KEY);
    expect(maskSecrets(out)).toBe(out);
    keyStore.setKey('has space&key=1');
    const enc = maskSecrets(`url ?k=${encodeURIComponent('has space&key=1')}`);
    expect(enc).toBe('url ?k=****');
    expect(maskDeep({ a: [`x ${'has space&key=1'}`] })).toEqual({ a: ['x ****'] });
  });

  it('is case-sensitive, skips keys under 8 characters, and stops after forgetKey', () => {
    keyStore.setKey(KEY);
    expect(maskSecrets(KEY.toUpperCase())).toBe(KEY.toUpperCase());
    keyStore.setKey('abc123');
    expect(maskSecrets('the abc123 value')).toBe('the abc123 value');
    keyStore.setKey(KEY);
    keyStore.forgetKey();
    expect(maskSecrets(`still ${KEY}`)).toBe(`still ${KEY}`);
  });
});

describe('key straddling the error truncation point', () => {
  it('leaves no fragment of the key when it sits at offset 490', () => {
    keyStore.setKey(KEY);
    const body = 'x'.repeat(490) + KEY + ' tail';
    const err = classifyHttpError(500, body, { statuses: [423], messagePattern: 'lock' });
    for (let n = 4; n <= KEY.length; n++) expect(err.message).not.toContain(KEY.slice(0, n));
  });

  it('matches percent-escapes in either case', () => {
    keyStore.setKey('has space&key+1');
    expect(maskSecrets('a has%20space%26key%2B1 b')).toBe('a **** b');
    expect(maskSecrets('a has%20space%26key%2b1 b')).toBe('a **** b');
    expect(maskSecrets('a has space&key+1 b')).toBe('a **** b');
  });
});

describe('stream cancellation', () => {
  it('cancels the body after [DONE]', async () => {
    const cancel = vi.fn();
    const enc = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"hi"}}]}\n\ndata: [DONE]\n\n'));
      },
      cancel,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(body, { headers: { 'content-type': 'text/event-stream' } })),
    );
    const turn = await streamChat({
      conn: {
        endpoint: 'https://llm.example/v1',
        apiKey: KEY,
        keyLockedMatcher: { statuses: [423], messagePattern: 'lock' },
      },
      model: 'm',
      messages: [],
    });
    expect(turn.content).toBe('hi');
    expect(cancel).toHaveBeenCalled();
  });
});

describe('outbound paths with an echoed key', () => {
  it('copyText', async () => {
    keyStore.setKey(KEY);
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    await copyText(`err ${KEY}`);
    expect(writeText).toHaveBeenCalledWith('err ****');
  });

  it('downloadText and downloadJson', async () => {
    keyStore.setKey(KEY);
    const blobs: Blob[] = [];
    URL.createObjectURL = ((b: Blob) => (blobs.push(b), 'blob:x')) as typeof URL.createObjectURL;
    URL.revokeObjectURL = () => undefined;
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    downloadText('a.txt', `err ${KEY}`);
    downloadJson('a.json', { m: `err ${KEY}` });
    expect(blobs).toHaveLength(2);
    for (const b of blobs) {
      const text = await b.text();
      expect(text).not.toContain(KEY);
      expect(text).toContain('****');
    }
  });

  it('mailtoHref', () => {
    keyStore.setKey(KEY);
    const href = mailtoHref(['a@b.example'], { subject: `s ${KEY}`, body: `b ${KEY}` });
    expect(href).not.toContain(KEY);
  });

  it('LLM request: content masked, Authorization still carries the real key', async () => {
    keyStore.setKey(KEY);
    expect(maskMessages([{ role: 'user', content: `my key ${KEY}` }])[0]!.content).toBe(
      'my key ****',
    );
    let init: RequestInit | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_u: string, i: RequestInit) => {
        init = i;
        return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), {
          headers: { 'content-type': 'application/json' },
        });
      }),
    );
    await streamChat({
      conn: {
        endpoint: 'https://llm.example/v1',
        apiKey: KEY,
        keyLockedMatcher: { statuses: [423], messagePattern: 'lock' },
      },
      model: 'm',
      messages: [{ role: 'user', content: `my key ${KEY}` }],
    });
    expect((init!.headers as Record<string, string>).Authorization).toBe(`Bearer ${KEY}`);
    expect(String(init!.body)).not.toContain(KEY);
  });
});
