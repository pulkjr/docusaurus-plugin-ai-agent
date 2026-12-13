/**
 * Loads the services file (`ai-agent.services/v1`) once per page load (plan G1).
 *
 * Fetched with `no-cache` like the environment file, so an edit on the server
 * shows on the next page load. It works with AI on or off. Only this same-server
 * file is fetched; the links inside it are never requested.
 */
import { recordError } from './diagnostics.js';
import { parseServicesFile, type ServicesFile } from '../shared/servicesFile.js';

export type ServicesState =
  | { status: 'loading' }
  | { status: 'missing'; url: string; hint?: string }
  | { status: 'invalid'; url: string; errors: string[] }
  | { status: 'error'; url: string; message: string }
  | { status: 'ok'; url: string; file: ServicesFile; problems: string[]; itemCount: number };

const LOAD_TIMEOUT_MS = 10_000;

let state: ServicesState = { status: 'loading' };
let loadingUrl: string | null = null;
const listeners = new Set<() => void>();

function set(next: ServicesState) {
  state = next;
  if (next.status === 'invalid')
    recordError('env', `Invalid services file: ${next.errors.join('; ')}`, 'services-invalid');
  else if (next.status === 'error') recordError('env', next.message, 'services-load');
  for (const l of Array.from(listeners)) l();
}

/** Fetches and validates the file. Never throws. */
export async function fetchServicesFile(
  url: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Exclude<ServicesState, { status: 'loading' }>> {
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
    const parsed = parseServicesFile(raw);
    if (!parsed.ok || !parsed.file) return { status: 'invalid', url, errors: parsed.problems };
    const itemCount = parsed.file.groups.reduce((n, g) => n + g.items.length, 0);
    return { status: 'ok', url, file: parsed.file, problems: parsed.problems, itemCount };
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
export function ensureServicesLoaded(url: string): void {
  if (loadingUrl === url) return;
  loadingUrl = url;
  void fetchServicesFile(url).then((next) => {
    if (loadingUrl === url) set(next);
  });
}

export function getServicesState(): ServicesState {
  return state;
}

export function subscribeServices(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** For tests only. */
export function resetServicesStore(): void {
  state = { status: 'loading' };
  loadingUrl = null;
}
