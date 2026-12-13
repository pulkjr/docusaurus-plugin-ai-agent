/** Minimal OpenAI Chat Completions wire types (only what we use). */
export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export type ChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface ConnectionConfig {
  endpoint: string;
  apiKey: string;
  keyLockedMatcher: { statuses: number[]; messagePattern: string };
}

export interface ModelInfo {
  id: string;
  owned_by?: string;
}
