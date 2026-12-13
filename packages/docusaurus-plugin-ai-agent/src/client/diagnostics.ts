/**
 * Diagnostics for /about (plan B3): the last error and the loaded index version,
 * plus the text behind "Copy diagnostics".
 *
 * Nothing here reads the API key store. Error text is masked (redact.ts) before
 * it is kept, and the whole report is masked again before it is built.
 */
import { maskSecrets } from './redact.js';
import { siteStorage } from './siteStorage.js';

export type ErrorSource = 'agent' | 'index' | 'env' | 'search' | 'other';

export interface RecordedError {
  source: ErrorSource;
  /** Short class of the error, e.g. "server", "network", "invalidKey". */
  kind: string;
  /** Masked, one line, at most MAX_MESSAGE characters. */
  message: string;
  /** Epoch milliseconds. */
  at: number;
}

const MAX_MESSAGE = 300;
/** sessionStorage only: it lasts as long as the tab, so it needs no schema `v` (plan A3). */
const STORAGE_KEY = 'ai-agent:lastError';

let last: RecordedError | null | undefined;
let indexVersion: string | null = null;
const listeners = new Set<() => void>();

const notify = () => {
  for (const l of Array.from(listeners)) l();
};

function isRecorded(v: unknown): v is RecordedError {
  const r = v as RecordedError | null;
  return (
    !!r &&
    typeof r.source === 'string' &&
    typeof r.kind === 'string' &&
    typeof r.message === 'string' &&
    typeof r.at === 'number'
  );
}

function readStored(): RecordedError | null {
  try {
    const raw = siteStorage('session')?.getItem(STORAGE_KEY);
    const v: unknown = raw ? JSON.parse(raw) : null;
    return isRecorded(v) ? v : null;
  } catch {
    return null;
  }
}

/** Keeps what went wrong, masked. Never throws. */
export function recordError(
  source: ErrorSource,
  err: unknown,
  kind?: string,
  now = Date.now(),
): void {
  const raw = err instanceof Error ? err.message : String(err);
  const errKind = kind ?? (err as { kind?: unknown } | null)?.kind;
  last = {
    source,
    kind: maskSecrets(typeof errKind === 'string' ? errKind : 'error').slice(0, 40),
    message: maskSecrets(raw.replace(/\s+/g, ' ').trim()).slice(0, MAX_MESSAGE),
    at: now,
  };
  try {
    siteStorage('session')?.setItem(STORAGE_KEY, JSON.stringify(last));
  } catch {
    /* storage blocked or full: the in-memory copy still serves this page */
  }
  notify();
}

/** The most recent error, from this page or earlier in this tab. */
export function lastError(): RecordedError | null {
  if (last === undefined) last = readStored();
  return last;
}

export function setIndexVersion(version: string): void {
  if (indexVersion === version) return;
  indexVersion = version;
  notify();
}

/** The version of the search index that loaded, or null if it has not (yet). */
export function getIndexVersion(): string | null {
  return indexVersion;
}

export function subscribeDiagnostics(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** For tests only. */
export function resetDiagnostics(): void {
  last = undefined;
  indexVersion = null;
}

// ---------- The report ----------

export interface DiagnosticsInput {
  pluginVersion: string;
  gitSha: string;
  builtAt: string;
  indexVersion: string | null;
  environment: string;
  aiStatus: string;
  aiReason?: string;
  /** Any URL of the endpoint; only its host is kept. */
  endpoint?: string;
  userAgent: string;
  /** The page's URL; its query and hash are dropped. */
  pageUrl: string;
  lastError: RecordedError | null;
}

/** `host` of a URL, or "none" when there is none. Never the path, query or credentials. */
export function hostOnly(url?: string): string {
  try {
    return url ? new URL(url).host || 'none' : 'none';
  } catch {
    return 'none';
  }
}

function pageWithoutQuery(url: string): string {
  try {
    const u = new URL(url);
    return u.origin + u.pathname;
  } catch {
    return 'unknown';
  }
}

/** Plain text for a bug report. Pure; masked as a whole before it is returned. */
export function buildDiagnostics(i: DiagnosticsInput): string {
  const err = i.lastError;
  const lines = [
    'Docs agent diagnostics',
    `Plugin version: ${i.pluginVersion}`,
    `Git SHA: ${i.gitSha}`,
    `Build time: ${i.builtAt}`,
    `Index version: ${i.indexVersion ?? 'not loaded'}`,
    `Environment: ${i.environment}`,
    `AI: ${i.aiStatus}${i.aiReason ? ` (${i.aiReason})` : ''}`,
    `Endpoint host: ${hostOnly(i.endpoint)}`,
    `User agent: ${i.userAgent}`,
    `Page: ${pageWithoutQuery(i.pageUrl)}`,
    err
      ? `Last error: [${err.source}/${err.kind}] ${err.message} (${new Date(err.at).toISOString()})`
      : 'Last error: none',
  ];
  return maskSecrets(lines.join('\n'));
}
