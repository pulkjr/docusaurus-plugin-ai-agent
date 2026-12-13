/**
 * Loads the environment file (`ai-agent.env/v1`) once per page load.
 *
 * The file is fetched with `no-cache`, so an edit on the server takes effect on
 * the next page load. Until it has loaded, and whenever it is missing, invalid
 * or unreachable, AI stays off and everything else works.
 */
import { recordError } from './diagnostics.js';
import { parseEnvFile, type EnvFile } from '../shared/envFile.js';

export type EnvState =
  | { status: 'loading' }
  | { status: 'missing'; url: string; hint?: string }
  | { status: 'invalid'; url: string; errors: string[] }
  | { status: 'error'; url: string; message: string }
  | { status: 'ok'; url: string; env: EnvFile };

const LOAD_TIMEOUT_MS = 10_000;

let state: EnvState = { status: 'loading' };
let loadingUrl: string | null = null;
const listeners = new Set<() => void>();

function set(next: EnvState) {
  state = next;
  if (next.status === 'missing')
    recordError('env', `No environment file at ${next.url}`, 'missing');
  else if (next.status === 'invalid')
    recordError('env', `Invalid environment file: ${next.errors.join('; ')}`, 'invalid');
  else if (next.status === 'error') recordError('env', next.message, 'load');
  for (const l of Array.from(listeners)) l();
}

/** Fetches and validates the file. Never throws. */
export async function fetchEnvFile(
  url: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Exclude<EnvState, { status: 'loading' }>> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), LOAD_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, {
      cache: 'no-cache',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      signal: ctrl.signal,
    });
    if (res.status === 404 || res.status === 410) return { status: 'missing', url };
    if (!res.ok)
      return { status: 'error', url, message: `The server answered HTTP ${res.status}.` };
    const text = await res.text();
    // A server with a catch-all rewrite answers a missing file with the site's HTML.
    if (/^\s*</.test(text)) {
      return {
        status: 'missing',
        url,
        hint: 'The server returned a web page instead of JSON. Check that the _env folder is mapped.',
      };
    }
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch (err) {
      return { status: 'invalid', url, errors: [`not valid JSON: ${(err as Error).message}`] };
    }
    const parsed = parseEnvFile(raw);
    return parsed.ok
      ? { status: 'ok', url, env: parsed.env }
      : { status: 'invalid', url, errors: parsed.errors };
  } catch (err) {
    const message = ctrl.signal.aborted
      ? `No answer within ${LOAD_TIMEOUT_MS / 1000}s.`
      : `Could not load it: ${(err as Error).message}`;
    return { status: 'error', url, message };
  } finally {
    clearTimeout(timer);
  }
}

/** Starts loading `url` unless it is already loading or loaded. */
export function ensureEnvLoaded(url: string): void {
  if (loadingUrl === url) return;
  loadingUrl = url;
  void fetchEnvFile(url).then((next) => {
    if (loadingUrl === url) set(next);
  });
}

export function getEnvState(): EnvState {
  return state;
}

export function subscribeEnv(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** For tests only. */
export function resetEnvStore(): void {
  state = { status: 'loading' };
  loadingUrl = null;
}
