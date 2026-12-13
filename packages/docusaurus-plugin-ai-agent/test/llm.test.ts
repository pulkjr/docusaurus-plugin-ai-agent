import { afterEach, describe, expect, it, vi } from 'vitest';
import { SseParser } from '../src/client/llm/sse.js';
import { listModels, streamChat, ToolCallAccumulator } from '../src/client/llm/chatClient.js';
import { runAgent, type AgentEvent } from '../src/client/llm/agentLoop.js';
import { classifyHttpError, errorMessageFromBody, toApiError } from '../src/client/llm/errors.js';
import { TOOL_DEFINITIONS } from '../src/client/llm/tools.js';
import { DEFAULT_OPTIONS } from '../src/options.js';

const matcher = DEFAULT_OPTIONS.keyLockedMatcher;
const conn = { endpoint: 'https://llm.test/v1', apiKey: 'k-123', keyLockedMatcher: matcher };

function sseResponse(events: unknown[], splitEvery = 7): Response {
  const text = events
    .map((e) => `data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`)
    .join('');
  const bytes = new TextEncoder().encode(text);
  const stream = new ReadableStream({
    start(c) {
      for (let i = 0; i < bytes.length; i += splitEvery) c.enqueue(bytes.slice(i, i + splitEvery));
      c.close();
    },
  });
  return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
}

const delta = (d: object, finish?: string) => ({
  choices: [{ index: 0, delta: d, finish_reason: finish ?? null }],
});

afterEach(() => vi.unstubAllGlobals());

describe('SseParser', () => {
  it('handles split frames, CRLF and multi-line data', () => {
    const p = new SseParser();
    expect(p.push('data: {"a"')).toEqual([]);
    expect(p.push(':1}\r\n\r\ndata: x\ndata: y\n\n: comment\n\n')).toEqual(['{"a":1}', 'x\ny']);
    expect(p.push('data: tail')).toEqual([]);
    expect(p.end()).toEqual(['tail']);
  });
});

describe('ToolCallAccumulator', () => {
  it('assembles fragmented tool calls by index', () => {
    const acc = new ToolCallAccumulator();
    acc.add([{ index: 0, id: 'c1', function: { name: 'search_', arguments: '{"q' } }]);
    acc.add([{ index: 1, function: { name: 'get_doc', arguments: '{}' } }]);
    acc.add([{ index: 0, function: { name: 'docs', arguments: '":1}' } }]);
    expect(acc.result()).toEqual([
      { id: 'c1', type: 'function', function: { name: 'search_docs', arguments: '{"q":1}' } },
      { id: 'call_1', type: 'function', function: { name: 'get_doc', arguments: '{}' } },
    ]);
  });
});

describe('streamChat', () => {
  it('streams text and sends auth + tools', async () => {
    const fetchMock = vi.fn(async () =>
      sseResponse([
        delta({ role: 'assistant', content: 'Hel' }),
        delta({ content: 'lo' }),
        delta({}, 'stop'),
        '[DONE]',
      ]),
    );
    vi.stubGlobal('fetch', fetchMock);
    const chunks: string[] = [];
    const turn = await streamChat({
      conn,
      model: 'm',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [TOOL_DEFINITIONS.search_docs],
      onText: (t) => chunks.push(t),
    });
    expect(turn).toEqual({ content: 'Hello', toolCalls: [], finishReason: 'stop' });
    expect(chunks.join('')).toBe('Hello');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://llm.test/v1/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer k-123');
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({ model: 'm', stream: true, tool_choice: 'auto' });
    expect(body.tools).toHaveLength(1);
  });

  it('falls back to a JSON (non-streaming) response', async () => {
    vi.stubGlobal('fetch', async () =>
      Response.json({
        choices: [{ message: { content: 'plain', tool_calls: [] }, finish_reason: 'stop' }],
      }),
    );
    expect((await streamChat({ conn, model: 'm', messages: [] })).content).toBe('plain');
  });

  it('classifies a locked key and keeps the message', async () => {
    vi.stubGlobal('fetch', async () =>
      Response.json({ error: { message: 'API key is locked' } }, { status: 423 }),
    );
    await expect(streamChat({ conn, model: 'm', messages: [] })).rejects.toMatchObject({
      kind: 'keyLocked',
      message: 'API key is locked',
      status: 423,
    });
  });

  it('maps network failures to a CORS/network hint', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(streamChat({ conn, model: 'm', messages: [] })).rejects.toMatchObject({
      kind: 'network',
    });
  });
});

describe('classifyHttpError', () => {
  it.each([
    [423, '{"error":{"message":"key locked"}}', 'keyLocked'],
    [403, '{"error":"Key is LOCKED until unlocked"}', 'keyLocked'],
    [401, '{"error":{"message":"invalid api key"}}', 'invalidKey'],
    [403, 'forbidden', 'invalidKey'],
    [429, '', 'rateLimited'],
    [502, 'bad gateway', 'server'],
    [400, '{"message":"bad model"}', 'badRequest'],
  ])('%i %s → %s', (status, body, kind) => {
    expect(classifyHttpError(status, body, matcher).kind).toBe(kind);
  });

  it('respects custom matchers', () => {
    expect(
      classifyHttpError(401, 'suspended', { statuses: [401], messagePattern: 'suspend' }).kind,
    ).toBe('keyLocked');
  });

  it('maps AbortError', () => {
    expect(toApiError(new DOMException('x', 'AbortError')).kind).toBe('aborted');
  });
});

describe('listModels', () => {
  it('returns sorted ids from {data: []}', async () => {
    vi.stubGlobal('fetch', async () =>
      Response.json({ data: [{ id: 'b' }, { id: 'a' }, { nope: 1 }] }),
    );
    expect((await listModels(conn)).map((m) => m.id)).toEqual(['a', 'b']);
  });
});

describe('runAgent', () => {
  it('runs tools locally and feeds results back until the model answers', async () => {
    const responses = [
      sseResponse([
        delta({
          tool_calls: [
            {
              index: 0,
              id: 'c1',
              type: 'function',
              function: { name: 'search_docs', arguments: '{"query":' },
            },
          ],
        }),
        delta({ tool_calls: [{ index: 0, function: { arguments: '"vpxd"}' } }] }, 'tool_calls'),
        '[DONE]',
      ]),
      sseResponse([delta({ content: 'Answer [x](/docs/x)' }, 'stop'), '[DONE]']),
    ];
    const bodies: { messages: { role: string; content: string }[] }[] = [];
    vi.stubGlobal('fetch', async (_u: string, init: RequestInit) => {
      bodies.push(JSON.parse(init.body as string));
      return responses.shift()!;
    });
    const search = vi.fn(async () => 'RESULTS');
    const events: AgentEvent[] = [];
    const added = await runAgent({
      conn,
      model: 'm',
      messages: [{ role: 'user', content: 'restart vpxd?' }],
      tools: [TOOL_DEFINITIONS.search_docs],
      impls: { search_docs: search },
      maxToolRounds: 3,
      onEvent: (e) => events.push(e),
    });
    expect(search).toHaveBeenCalledWith({ query: 'vpxd' });
    expect(added.map((m) => m.role)).toEqual(['assistant', 'tool', 'assistant']);
    expect(bodies[1]!.messages.at(-1)).toMatchObject({ role: 'tool', content: 'RESULTS' });
    expect(
      events.filter((e) => e.type === 'tool_start' || e.type === 'tool_end').map((e) => e.type),
    ).toEqual(['tool_start', 'tool_end']);
  });

  it('reports unknown tools / bad JSON as tool errors and stops offering tools after maxToolRounds', async () => {
    const toolTurn = () =>
      sseResponse([
        delta(
          {
            tool_calls: [
              { index: 0, id: 'c', type: 'function', function: { name: 'rm', arguments: '{' } },
            ],
          },
          'tool_calls',
        ),
        '[DONE]',
      ]);
    const bodies: { tools?: unknown[]; messages: { role: string; content: string }[] }[] = [];
    const responses = [toolTurn(), sseResponse([delta({ content: 'done' }, 'stop')])];
    vi.stubGlobal('fetch', async (_u: string, init: RequestInit) => {
      bodies.push(JSON.parse(init.body as string));
      return responses.shift()!;
    });
    const added = await runAgent({
      conn,
      model: 'm',
      messages: [],
      tools: [TOOL_DEFINITIONS.get_doc],
      impls: {},
      maxToolRounds: 1,
      onEvent: () => {},
    });
    expect(added[1]).toMatchObject({
      role: 'tool',
      content: expect.stringMatching(/not available/),
    });
    expect(bodies[0]!.tools).toBeDefined();
    expect(bodies[1]!.tools).toBeUndefined();
  });
});

describe('errorMessageFromBody', () => {
  it('surfaces the upstream reason behind a router error', () => {
    const body = JSON.stringify({
      error: {
        message: 'Provider returned error',
        code: 429,
        metadata: { raw: 'model-x:free is temporarily rate-limited upstream.' },
      },
    });
    expect(errorMessageFromBody(body)).toBe(
      'Provider returned error: model-x:free is temporarily rate-limited upstream.',
    );
    expect(errorMessageFromBody('{"error":{"message":"Invalid key"}}')).toBe('Invalid key');
  });
});
