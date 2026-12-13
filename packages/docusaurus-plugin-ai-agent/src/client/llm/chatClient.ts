import { ApiError, classifyHttpError, toApiError } from './errors.js';
import { SseParser } from './sse.js';
import {
  abortableSleep,
  DEFAULT_LIMITS,
  describeLimit,
  jitter,
  parseRetryAfter,
  rateLimitDelay,
  type RequestLimits,
  type WaitInfo,
} from './resilience.js';
import { maskDeep, maskSecrets } from '../redact.js';
import type {
  ChatMessage,
  ConnectionConfig,
  ModelInfo,
  ToolCall,
  ToolDefinition,
} from './types.js';

export interface StreamChatArgs {
  conn: ConnectionConfig;
  model: string;
  messages: ChatMessage[];
  tools?: ToolDefinition[];
  toolChoice?: 'auto' | 'none';
  signal?: AbortSignal;
  onText?: (delta: string) => void;
  /** Overrides for the timeouts and retry delays (tests); the defaults are in resilience.ts. */
  limits?: Partial<RequestLimits>;
  /** Called while the client waits before an automatic retry; `null` when the wait is over. */
  onWait?: (wait: WaitInfo | null) => void;
}

export interface AssistantTurn {
  content: string;
  toolCalls: ToolCall[];
  finishReason?: string;
}

interface StreamChunk {
  choices?: {
    delta?: {
      content?: string | null;
      tool_calls?: {
        index: number;
        id?: string;
        type?: 'function';
        function?: { name?: string; arguments?: string };
      }[];
    };
    finish_reason?: string | null;
  }[];
  error?: { message?: string };
}

function headers(conn: ConnectionConfig): HeadersInit {
  return {
    Authorization: `Bearer ${conn.apiKey}`,
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  };
}

async function ensureOk(res: Response, conn: ConnectionConfig): Promise<void> {
  if (res.ok) return;
  const body = await res.text().catch(() => '');
  const err = classifyHttpError(res.status, body, conn.keyLockedMatcher);
  if (res.status === 429) err.retryAfterMs = parseRetryAfter(res.headers.get('retry-after'));
  throw err;
}

/** Assembles streamed tool-call fragments (keyed by index) into full calls. */
export class ToolCallAccumulator {
  private calls: ToolCall[] = [];
  add(
    deltas: NonNullable<
      NonNullable<NonNullable<StreamChunk['choices']>[number]['delta']>['tool_calls']
    >,
  ) {
    for (const d of deltas) {
      const cur = (this.calls[d.index] ??= {
        id: '',
        type: 'function',
        function: { name: '', arguments: '' },
      });
      if (d.id) cur.id = d.id;
      if (d.function?.name) cur.function.name += d.function.name;
      if (d.function?.arguments) cur.function.arguments += d.function.arguments;
    }
  }
  result(): ToolCall[] {
    return this.calls.filter(Boolean).map((c, i) => ({ ...c, id: c.id || `call_${i}` }));
  }
}

/** Masks a JSON document's string values; falls back to plain masking if it isn't JSON. */
function maskJsonText(text: string): string {
  try {
    return JSON.stringify(maskDeep(JSON.parse(text) as unknown));
  } catch {
    return maskSecrets(text);
  }
}

/**
 * Masks secrets in everything sent to the model (plan A1): message text and the
 * arguments of earlier tool calls. Ids and roles are left alone.
 */
export function maskMessages(messages: ChatMessage[]): ChatMessage[] {
  return messages.map((m) => {
    if (m.role === 'assistant') {
      return {
        ...m,
        content: m.content === null ? null : maskSecrets(m.content),
        ...(m.tool_calls
          ? {
              tool_calls: m.tool_calls.map((c) => ({
                ...c,
                function: { ...c.function, arguments: maskJsonText(c.function.arguments) },
              })),
            }
          : {}),
      };
    }
    return { ...m, content: maskSecrets(m.content) };
  });
}

function timeoutError(which: 'first' | 'idle', limits: RequestLimits): ApiError {
  return which === 'first'
    ? new ApiError(
        'timeout',
        `No response within ${describeLimit(limits.firstTokenMs)}. The LLM may be overloaded or the connection may be stalled.`,
      )
    : new ApiError(
        'timeout',
        `No new text for ${describeLimit(limits.idleMs)}, so the reply was stopped. What arrived is kept above.`,
      );
}

/** One request. `progress.started` turns true once any body data has arrived (no retry after that). */
async function attempt(
  args: StreamChatArgs,
  limits: RequestLimits,
  progress: { started: boolean },
): Promise<AssistantTurn> {
  const { conn, model, messages, tools, toolChoice, signal, onText } = args;
  // One controller for this request, tripped by the caller's Stop or by either timer.
  const ctrl = new AbortController();
  const fired: { which: 'first' | 'idle' | null } = { which: null };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const arm = (which: 'first' | 'idle', ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      fired.which = which;
      ctrl.abort();
    }, ms);
  };
  const onUserAbort = () => ctrl.abort();
  if (signal?.aborted) ctrl.abort();
  else signal?.addEventListener('abort', onUserAbort, { once: true });
  arm('first', limits.firstTokenMs);

  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let exhausted = false;
  try {
    const res = await fetch(`${conn.endpoint}/chat/completions`, {
      method: 'POST',
      headers: headers(conn),
      signal: ctrl.signal,
      body: JSON.stringify({
        model,
        messages: maskMessages(messages),
        stream: true,
        ...(tools?.length ? { tools, tool_choice: toolChoice ?? 'auto' } : {}),
      }),
    });
    await ensureOk(res, conn);

    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.includes('text/event-stream') || !res.body) {
      const json = (await res.json()) as {
        choices?: {
          message?: { content?: string | null; tool_calls?: ToolCall[] };
          finish_reason?: string;
        }[];
      };
      progress.started = true;
      const choice = json.choices?.[0];
      const content = choice?.message?.content ?? '';
      if (content) onText?.(content);
      return {
        content,
        toolCalls: choice?.message?.tool_calls ?? [],
        finishReason: choice?.finish_reason,
      };
    }

    reader = res.body.getReader();
    const decoder = new TextDecoder();
    const parser = new SseParser();
    const acc = new ToolCallAccumulator();
    let content = '';
    let finishReason: string | undefined;

    const handle = (data: string): boolean => {
      if (data === '[DONE]') return true;
      let chunk: StreamChunk;
      try {
        chunk = JSON.parse(data) as StreamChunk;
      } catch {
        return false;
      }
      if (chunk.error)
        throw new ApiError(
          'stream',
          maskSecrets(chunk.error.message ?? 'The provider reported an error mid-reply.'),
        );
      const choice = chunk.choices?.[0];
      if (!choice) return false;
      if (choice.delta?.content) {
        content += choice.delta.content;
        onText?.(choice.delta.content);
      }
      if (choice.delta?.tool_calls) acc.add(choice.delta.tool_calls);
      if (choice.finish_reason) finishReason = choice.finish_reason;
      return false;
    };

    let done = false;
    while (!done) {
      const { value, done: streamDone } = await reader.read();
      if (streamDone) {
        exhausted = true;
        break;
      }
      progress.started = true;
      arm('idle', limits.idleMs);
      for (const ev of parser.push(decoder.decode(value, { stream: true }))) {
        if (handle(ev)) {
          done = true;
          break;
        }
      }
    }
    if (!done) for (const ev of parser.end()) handle(ev);
    return { content, toolCalls: acc.result(), finishReason };
  } catch (err) {
    if (fired.which) throw timeoutError(fired.which, limits);
    throw toApiError(err);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onUserAbort);
    // [DONE] or an error mid-stream leaves the connection open: cancel it.
    if (reader && !exhausted) await reader.cancel().catch(() => undefined);
    reader?.releaseLock();
  }
}

/**
 * POST /chat/completions with stream=true; falls back to JSON if the server ignores streaming.
 *
 * Plan B4: no first chunk within `firstTokenMs`, or a gap of more than `idleMs` between
 * chunks, ends the request with a `timeout` error. One automatic retry follows a 5xx, a
 * network error or a 429 (after Retry-After), but only before any data has arrived, so
 * a half-written answer is never repeated. Timeouts and other 4xx errors are not retried.
 */
export async function streamChat(args: StreamChatArgs): Promise<AssistantTurn> {
  const limits: RequestLimits = { ...DEFAULT_LIMITS, ...args.limits };
  let retried = false;
  for (;;) {
    const progress = { started: false };
    try {
      return await attempt(args, limits, progress);
    } catch (err) {
      const e = toApiError(err);
      const retryable =
        !retried &&
        !progress.started &&
        !args.signal?.aborted &&
        (e.kind === 'server' || e.kind === 'network' || e.kind === 'rateLimited');
      if (!retryable) throw e;
      retried = true;
      const rateLimited = e.kind === 'rateLimited';
      const ms = rateLimited
        ? rateLimitDelay(e.retryAfterMs, limits)
        : jitter(limits.retryDelayMs, limits.random);
      args.onWait?.({ kind: rateLimited ? 'rateLimited' : 'retry', until: Date.now() + ms });
      try {
        await abortableSleep(ms, args.signal);
      } catch (sleepErr) {
        throw toApiError(sleepErr);
      } finally {
        args.onWait?.(null);
      }
    }
  }
}

/** Authenticated GET of `path` (e.g. `/key`); throws an ApiError if the key is rejected. */
export async function checkKey(
  conn: ConnectionConfig,
  path: string,
  signal?: AbortSignal,
): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${conn.endpoint}${path}`, { headers: headers(conn), signal });
  } catch (err) {
    throw toApiError(err);
  }
  await ensureOk(res, conn);
}

/** GET /models — validates the key and lists available models. */
export async function listModels(
  conn: ConnectionConfig,
  signal?: AbortSignal,
): Promise<ModelInfo[]> {
  let res: Response;
  try {
    res = await fetch(`${conn.endpoint}/models`, { headers: headers(conn), signal });
  } catch (err) {
    throw toApiError(err);
  }
  await ensureOk(res, conn);
  const json = (await res.json()) as { data?: ModelInfo[] } | ModelInfo[];
  const list = Array.isArray(json) ? json : (json.data ?? []);
  return list.filter((m) => typeof m?.id === 'string').sort((a, b) => a.id.localeCompare(b.id));
}
