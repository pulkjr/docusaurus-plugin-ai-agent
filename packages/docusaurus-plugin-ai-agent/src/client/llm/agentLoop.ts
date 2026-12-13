import type { AgentToolName } from '../../shared/types.js';
import { streamChat } from './chatClient.js';
import type { RequestLimits, WaitInfo } from './resilience.js';
import type { ToolImpl } from './tools.js';
import type { ChatMessage, ConnectionConfig, ToolDefinition } from './types.js';

export type AgentEvent =
  | { type: 'text'; delta: string }
  | { type: 'tool_start'; id: string; name: string; args: Record<string, unknown> }
  | { type: 'tool_end'; id: string; name: string; ok: boolean }
  | { type: 'message'; message: ChatMessage }
  /** The client is waiting before an automatic retry (or has stopped waiting: `null`). */
  | { type: 'wait'; wait: WaitInfo | null };

export interface RunAgentArgs {
  conn: ConnectionConfig;
  model: string;
  messages: ChatMessage[];
  tools: ToolDefinition[];
  impls: Partial<Record<AgentToolName, ToolImpl>>;
  maxToolRounds: number;
  signal?: AbortSignal;
  /** Timeout / retry overrides, for tests. */
  limits?: Partial<RequestLimits>;
  onEvent: (e: AgentEvent) => void;
}

function parseArgs(raw: string): Record<string, unknown> {
  if (!raw.trim()) return {};
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return { __invalid: raw };
  }
}

/**
 * Tool-calling loop: call the model; while it requests tools, run them
 * locally (in the browser) and feed results back. After `maxToolRounds`
 * the model is forced to answer without tools.
 * Returns the messages appended during this run.
 */
export async function runAgent(args: RunAgentArgs): Promise<ChatMessage[]> {
  const { conn, model, tools, impls, maxToolRounds, signal, limits, onEvent } = args;
  const history = [...args.messages];
  const added: ChatMessage[] = [];
  const push = (m: ChatMessage) => {
    history.push(m);
    added.push(m);
    onEvent({ type: 'message', message: m });
  };

  for (let round = 0; ; round++) {
    const allowTools = tools.length > 0 && round < maxToolRounds;
    const turn = await streamChat({
      conn,
      model,
      messages: history,
      tools: allowTools ? tools : undefined,
      signal,
      limits,
      onWait: (wait) => onEvent({ type: 'wait', wait }),
      onText: (delta) => onEvent({ type: 'text', delta }),
    });

    const toolCalls = allowTools ? turn.toolCalls : [];
    push({
      role: 'assistant',
      content: turn.content || null,
      ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
    });
    if (!toolCalls.length) return added;

    for (const call of toolCalls) {
      signal?.throwIfAborted();
      const name = call.function.name as AgentToolName;
      const callArgs = parseArgs(call.function.arguments);
      onEvent({ type: 'tool_start', id: call.id, name, args: callArgs });
      let result: string;
      let ok: boolean;
      const impl = impls[name];
      if (!impl) {
        ok = false;
        result = `Error: tool "${call.function.name}" is not available.`;
      } else if ('__invalid' in callArgs) {
        ok = false;
        result = 'Error: arguments were not valid JSON.';
      } else {
        try {
          result = await impl(callArgs);
          ok = !result.startsWith('Error:');
        } catch (err) {
          ok = false;
          result = `Error: ${err instanceof Error ? err.message : String(err)}`;
        }
      }
      onEvent({ type: 'tool_end', id: call.id, name, ok });
      push({ role: 'tool', tool_call_id: call.id, content: result });
    }
  }
}
