// Minimal OpenAI-compatible mock for local development and e2e tests.
// Keys: "bad" → 401; keys starting with "locked" start locked (423) until
// POST /__mock/unlock?key=<key> is called. Anything else is accepted.
// Every chat request body is kept for tests: GET /__mock/requests.
// Failure modes (plan B4): put a marker in the user message. Include a unique nonce in
// the message so parallel tests never share state; a retry re-sends the same message,
// which is how the mock knows it has already failed once.
//   [429 test]      429 with Retry-After once (1 s, or `[retry-after N]`), then success
//   [429 always]    always 429
//   [503 test]      503 once, then success      [503 always]  always 503
//   [hang first]    200 + headers, then never a first chunk
//   [hang mid]      a few chunks, then silence
//   [buffered sse]  the whole stream in one write, then events split mid-line across writes
// Usage: node mock-llm/server.mjs   (PORT=4010 by default)
import { createServer } from 'node:http';

const PORT = Number(process.env.PORT ?? 4010);
const MODELS = ['mock-gpt', 'mock-gpt-mini'];
const unlocked = new Set();
const requests = [];
// Messages whose one-shot failure (429 test / 503 test) has been served.
const failedOnce = new Set();

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  // Without this a browser hides Retry-After from a cross-origin page.
  'Access-Control-Expose-Headers': 'Retry-After',
};

function send(res, status, body) {
  res.writeHead(status, { ...cors, 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function auth(req, res) {
  const key = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
  if (!key || key === 'bad') {
    send(res, 401, { error: { message: 'Invalid API key', type: 'invalid_request_error' } });
    return false;
  }
  if (key.startsWith('locked') && !unlocked.has(key)) {
    send(res, 423, { error: { message: 'API key is locked. Unlock it in the proxy portal.' } });
    return false;
  }
  return true;
}

async function readJson(req) {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  return JSON.parse(raw || '{}');
}

const SSE_BASE = {
  id: 'chatcmpl-mock',
  object: 'chat.completion.chunk',
  created: 0,
  model: 'mock-gpt',
};
const SSE_HEAD = { ...cors, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' };
const frame = (c) => `data: ${JSON.stringify({ ...SSE_BASE, choices: [c] })}\n\n`;

function sse(res, chunks) {
  res.writeHead(200, SSE_HEAD);
  for (const c of chunks) res.write(frame(c));
  res.write('data: [DONE]\n\n');
  res.end();
}

/** Text as streamed word chunks, ending with a stop. */
function textChunks(text) {
  return [
    ...text.split(/(?<= )/).map((w, i) => ({
      index: 0,
      delta: i === 0 ? { role: 'assistant', content: w } : { content: w },
    })),
    { index: 0, delta: {}, finish_reason: 'stop' },
  ];
}

const MODE = /\[(429 test|429 always|503 test|503 always|hang first|hang mid|buffered sse)\]/;

/** Handles the B4 failure modes. Returns true when it answered (or is deliberately hanging). */
function failureMode(body, res) {
  const messages = body.messages ?? [];
  if (messages.at(-1)?.role !== 'user') return false;
  const content = String(messages.at(-1).content ?? '');
  const mode = MODE.exec(content)?.[1];
  if (!mode) return false;
  const once = mode.endsWith(' test');
  if (mode.startsWith('429') || mode.startsWith('503')) {
    if (once && failedOnce.has(content)) return false;
    failedOnce.add(content);
    if (mode.startsWith('503')) {
      send(res, 503, { error: { message: 'Mock service unavailable' } });
    } else {
      const after = /\[retry-after (\d+)\]/.exec(content)?.[1] ?? '1';
      res.writeHead(429, { ...cors, 'Content-Type': 'application/json', 'Retry-After': after });
      res.end(JSON.stringify({ error: { message: 'Mock rate limit reached' } }));
    }
    return true;
  }
  if (mode === 'hang first') {
    res.writeHead(200, SSE_HEAD);
    res.flushHeaders();
    return true; // never writes a chunk
  }
  if (mode === 'hang mid') {
    res.writeHead(200, SSE_HEAD);
    for (const c of textChunks('**[Mock LLM]** Partial answer before the stall ').slice(0, -1)) {
      res.write(frame(c));
    }
    return true; // then silence
  }
  // buffered sse: many events in one write, then events cut mid-line (and mid-character).
  const chunks = textChunks('**[Mock LLM]** Buffered answer arrived intact — across split frames.');
  const frames = chunks.map(frame);
  const head = frames.slice(0, 4).join('');
  const tail = Buffer.from(frames.slice(4).join('') + 'data: [DONE]\n\n');
  const cut = tail.indexOf('—') + 1; // inside the three bytes of the em dash
  res.writeHead(200, SSE_HEAD);
  res.write(head);
  setTimeout(() => {
    res.write(tail.subarray(0, cut));
    setTimeout(() => {
      res.write(tail.subarray(cut, cut + 40));
      setTimeout(() => {
        res.write(tail.subarray(cut + 40));
        res.end();
      }, 20);
    }, 20);
  }, 20);
  return true;
}

function reply(body) {
  const messages = body.messages ?? [];
  const last = messages.at(-1);
  const lastUser = [...messages].reverse().find((m) => m.role === 'user');
  if (last?.role === 'user' && body.tools?.some((t) => t.function.name === 'search_docs')) {
    const args = JSON.stringify({ query: String(lastUser?.content ?? '').slice(0, 80) });
    // Stream the tool call in two fragments to exercise delta assembly.
    return [
      {
        index: 0,
        delta: {
          role: 'assistant',
          tool_calls: [
            {
              index: 0,
              id: 'call_1',
              type: 'function',
              function: { name: 'search_docs', arguments: '' },
            },
          ],
        },
      },
      {
        index: 0,
        delta: { tool_calls: [{ index: 0, function: { arguments: args.slice(0, 5) } }] },
      },
      { index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: args.slice(5) } }] } },
      { index: 0, delta: {}, finish_reason: 'tool_calls' },
    ];
  }
  // Canned replies, clearly labelled: the mock does no reasoning, it only quotes the
  // top keyword hit for the user's literal words. Use `npm run start:live` for real answers.
  let text = '**[Mock LLM]** I could not find this in the docs.';
  // After-action report drafting (incident page): a fixed, clearly labelled skeleton.
  if (String(messages[0]?.content ?? '').includes('after-action reports')) {
    text = [
      '## Executive summary',
      '[Mock LLM] TBD: summarise the incident from the timeline.',
      '## Business and customer impact',
      'TBD: confirm who was affected and for how long.',
      '## Root cause',
      '1. Why? TBD',
      '## Contributing factors',
      '- TBD',
      '## What went well',
      '- The incident was declared and logged as it happened.',
      '## Where we had friction',
      '- TBD',
      '## Suggested follow-up actions',
      '- Review the runbooks used during this incident [P2]',
      '## Open questions',
      '- TBD',
    ].join('\n\n');
  }
  // Incident team room: briefing the subject-matter expert, and the comms lead.
  const system = String(messages[0]?.content ?? '');
  if (system.includes('You set up a subject-matter expert')) {
    text = [
      'Name: Mock storage SME',
      'Focus: [Mock LLM] Storage paths and datastores behind this incident.',
      'Brief:',
      'You are a [Mock LLM] storage specialist. Check paths, datastores and array health first.',
    ].join('\n');
  } else if (system.includes('You are the communications lead')) {
    text = [
      '**[Mock LLM] Status update**',
      '',
      '- Subject: TBD',
      '- Current status: under investigation',
      '- Next update: TBD',
    ].join('\n');
  }
  if (last?.role === 'tool') {
    try {
      const hits = JSON.parse(last.content);
      if (Array.isArray(hits) && hits[0]) {
        text = `**[Mock LLM]** Top search hit: [${hits[0].page}](${hits[0].url}).\n\n> ${String(hits[0].excerpt).slice(0, 120)}`;
      }
    } catch {
      /* not JSON */
    }
  }
  // e2e (plan A6): an answer with links the client must make safe.
  if (String(lastUser?.content ?? '').includes('[links test]')) {
    text =
      '**[Mock LLM]** See [the vendor KB](https://kb.vendor.example/article/42), ' +
      '[click me](javascript:alert(1)) and [this](data:text/html,hi).';
  }
  // e2e (plan C2): a long unbroken code line and a wide table, for the narrow-layout checks.
  if (String(lastUser?.content ?? '').includes('[long code]')) {
    text =
      '**[Mock LLM]** Long output:\n\n```\n' +
      'kubectl get pods --namespace=production --selector=app=storage-controller --output=jsonpath={.items[*].metadata.name}'.repeat(
        2,
      ) +
      '\n```\n\nhttps://example.com/' +
      'a-very-long-path-segment-'.repeat(8) +
      '\n\n| Column one | Column two | Column three | Column four | Column five |\n| --- | --- | --- | --- | --- |\n| alpha-alpha-alpha | beta-beta-beta | gamma-gamma-gamma | delta-delta-delta | epsilon-epsilon |';
  }
  return textChunks(text);
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors);
    return res.end();
  }
  if (url.pathname === '/health') return send(res, 200, { ok: true });
  if (url.pathname === '/__mock/unlock') {
    unlocked.add(url.searchParams.get('key'));
    return send(res, 200, { ok: true });
  }
  if (url.pathname === '/__mock/requests') return send(res, 200, requests);
  if (!auth(req, res)) return;
  if (req.method === 'GET' && url.pathname === '/v1/models') {
    return send(res, 200, {
      object: 'list',
      data: MODELS.map((id) => ({ id, object: 'model', owned_by: 'mock' })),
    });
  }
  if (req.method === 'POST' && url.pathname === '/v1/chat/completions') {
    const body = await readJson(req);
    requests.push(body);
    if (failureMode(body, res)) return;
    return sse(res, reply(body));
  }
  if (req.method === 'POST' && url.pathname === '/v1/embeddings') {
    const body = await readJson(req);
    const inputs = Array.isArray(body.input) ? body.input : [body.input];
    return send(res, 200, {
      data: inputs.map((_, i) => ({
        index: i,
        embedding: Array.from({ length: 8 }, (_, j) => Math.sin(i + j)),
      })),
    });
  }
  send(res, 404, { error: { message: 'not found' } });
});

server.listen(PORT, () => console.log(`mock LLM listening on http://localhost:${PORT}/v1`));
