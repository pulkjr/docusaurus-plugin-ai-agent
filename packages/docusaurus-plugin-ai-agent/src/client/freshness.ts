/**
 * Docs freshness: after the first successful index load, the page re-checks
 * `index.json` now and then. This file holds the small store behind the
 * "Docs updated" prompt and the check scheduler; data.ts does the fetching.
 *
 * Nothing here touches `window` or `document` at module load (SSR, workers).
 */

/** At most one check per this long, however often the tab regains focus. */
export const CHECK_THROTTLE_MS = 60_000;
/** Background re-check period while the tab is visible and online. */
export const CHECK_INTERVAL_MS = 10 * 60_000;

export interface FreshnessState {
  /** The prompt is showing (a newer index is loaded and the user has not dismissed it). */
  visible: boolean;
  /** Version of the newest index this page has seen, once it differs from the first. */
  version: string | null;
}

let updatedVersion: string | null = null;
let dismissedVersion: string | null = null;
let snapshot: FreshnessState = { visible: false, version: null };
const listeners = new Set<() => void>();

function publish() {
  snapshot = {
    visible: !!updatedVersion && updatedVersion !== dismissedVersion,
    version: updatedVersion,
  };
  for (const l of Array.from(listeners)) l();
}

/** A newer index is now in use. Shows the prompt unless this version was dismissed. */
export function markUpdated(version: string): void {
  if (updatedVersion === version) return;
  updatedVersion = version;
  publish();
}

/** Hides the prompt until the next version. Kept in memory: a reload starts clean anyway. */
export function dismissFreshness(): void {
  dismissedVersion = updatedVersion;
  publish();
}

export function getFreshness(): FreshnessState {
  return snapshot;
}

export function subscribeFreshness(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let stopWatch: (() => void) | undefined;
let watchKey: string | undefined;

/**
 * Runs `check` on tab focus / becoming visible (throttled to once a minute) and every
 * 10 minutes while the tab is visible and online. Idempotent per `key`; returns a stopper.
 * The first load counts as a check, so a focus right after it does not refetch.
 */
export function startFreshnessWatch(key: string, check: () => Promise<void>): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => undefined;
  if (stopWatch && watchKey === key) return stopWatch;
  stopWatch?.();
  let last = Date.now();
  let running = false;
  const run = (gate: boolean) => {
    if (running) return;
    if (gate && (document.visibilityState !== 'visible' || navigator.onLine === false)) return;
    const now = Date.now();
    if (now - last < CHECK_THROTTLE_MS) return;
    last = now;
    running = true;
    check()
      .catch(() => undefined)
      .finally(() => {
        running = false;
      });
  };
  const onVisibility = () => {
    if (document.visibilityState === 'visible') run(false);
  };
  const onFocus = () => run(false);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('focus', onFocus);
  const timer = setInterval(() => run(true), CHECK_INTERVAL_MS);
  const stop = () => {
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('focus', onFocus);
    clearInterval(timer);
    if (stopWatch === stop) {
      stopWatch = undefined;
      watchKey = undefined;
    }
  };
  stopWatch = stop;
  watchKey = key;
  return stop;
}

/** For tests only. */
export function resetFreshness(): void {
  stopWatch?.();
  updatedVersion = null;
  dismissedVersion = null;
  publish();
}
