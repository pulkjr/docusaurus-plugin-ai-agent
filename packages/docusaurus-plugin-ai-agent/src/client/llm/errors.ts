import type { KeyLockedMatcher } from '../../shared/types.js';
import { IndexLoadError } from '../indexErrors.js';
import { maskSecrets } from '../redact.js';

export type ApiErrorKind =
  | 'keyLocked'
  | 'invalidKey'
  | 'rateLimited'
  | 'badRequest'
  | 'server'
  | 'network'
  | 'stream'
  /** No first token, or the stream went quiet, within the limits in resilience.ts. */
  | 'timeout'
  | 'aborted'
  /** The docs search index failed to load; not an LLM problem. */
  | 'index';

/** One short, distinct headline per kind, shown before the detail. */
export const API_ERROR_HEADLINE: Record<ApiErrorKind, string> = {
  keyLocked: 'Your API key is locked.',
  invalidKey: 'The API key was rejected.',
  rateLimited: 'Rate limited.',
  badRequest: 'The LLM rejected the request.',
  server: 'The LLM service had an error.',
  network: 'Could not reach the LLM endpoint.',
  stream: 'The reply was cut off.',
  timeout: 'The LLM stopped responding.',
  aborted: 'Stopped.',
  index: 'The docs search index did not load.',
};

export class ApiError extends Error {
  constructor(
    public readonly kind: ApiErrorKind,
    message: string,
    public readonly status?: number,
    public readonly body?: string,
    /** From a 429's Retry-After header, when the endpoint exposes it (CORS). */
    public retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Extract a human-readable message from an OpenAI-style error body. */
export function errorMessageFromBody(body: string): string {
  try {
    const j = JSON.parse(body) as {
      error?: { message?: string; metadata?: { raw?: unknown } } | string;
      message?: string;
      detail?: string;
    };
    if (typeof j.error === 'string') return j.error;
    // Routers (e.g. OpenRouter) put the upstream provider's reason in metadata.raw
    // behind a generic "Provider returned error".
    const raw = j.error?.metadata?.raw;
    const detail = typeof raw === 'string' && raw.trim() ? raw.trim() : undefined;
    const top = j.error?.message ?? j.message ?? j.detail;
    if (detail) return top && !detail.includes(top) ? `${top}: ${detail}` : detail;
    return top ?? body;
  } catch {
    return body;
  }
}

export function classifyHttpError(
  status: number,
  body: string,
  matcher: KeyLockedMatcher,
): ApiError {
  const msg = maskSecrets(errorMessageFromBody(body)).slice(0, 500) || `HTTP ${status}`;
  let locked: boolean;
  try {
    locked =
      matcher.statuses.includes(status) && new RegExp(matcher.messagePattern, 'i').test(body);
  } catch {
    locked = false;
  }
  if (locked) return new ApiError('keyLocked', msg, status, body);
  if (status === 401) return new ApiError('invalidKey', msg, status, body);
  if (status === 403) return new ApiError('invalidKey', msg, status, body);
  if (status === 429) return new ApiError('rateLimited', msg, status, body);
  if (status >= 500) return new ApiError('server', msg, status, body);
  return new ApiError('badRequest', msg, status, body);
}

export function toApiError(err: unknown): ApiError {
  if (err instanceof ApiError) return err;
  if (err instanceof DOMException && err.name === 'AbortError') {
    return new ApiError('aborted', 'Request cancelled');
  }
  if (err instanceof IndexLoadError) return new ApiError('index', err.message, err.status);
  const msg = err instanceof Error ? err.message : String(err);
  return new ApiError(
    'network',
    `Could not reach the LLM endpoint (${maskSecrets(msg)}). Check your network/VPN, and that the endpoint allows CORS from this site.`,
  );
}
