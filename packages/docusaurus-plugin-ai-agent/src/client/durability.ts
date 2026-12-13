/**
 * Durability (plan A4). Records live only in this browser, so:
 * - ask the browser to keep this site's storage (`navigator.storage.persist()`)
 *   when the first incident or run is created, so it is not evicted under
 *   storage pressure;
 * - while a SEV1/SEV2 incident is open, remind the team to download a copy
 *   every N minutes, so a lost laptop doesn't lose the record.
 */
import type { Incident } from './incident.js';
import { siteStorage } from './siteStorage.js';

export type Persistence = 'persistent' | 'best-effort' | 'unsupported' | 'unknown';

let persistence: Persistence = 'unknown';
let asked = false;

/** Current persistence, without asking for it. */
export async function checkPersistence(nav: Navigator | undefined = globalThis.navigator) {
  const storage = nav?.storage;
  if (!storage?.persisted) return (persistence = 'unsupported');
  try {
    persistence = (await storage.persisted()) ? 'persistent' : 'best-effort';
  } catch {
    persistence = 'unsupported';
  }
  return persistence;
}

/**
 * Asks once per page load for persistent storage. Browsers may grant it
 * silently (Chrome, for sites in use) or not at all; never throws.
 */
export async function requestPersistentStorage(
  nav: Navigator | undefined = globalThis.navigator,
): Promise<Persistence> {
  if (asked) return persistence;
  asked = true;
  const storage = nav?.storage;
  if (!storage?.persist) return (persistence = 'unsupported');
  try {
    if (await storage.persisted?.()) return (persistence = 'persistent');
    persistence = (await storage.persist()) ? 'persistent' : 'best-effort';
  } catch {
    persistence = 'unsupported';
  }
  return persistence;
}

export const getPersistence = () => persistence;

/** For tests only. */
export function resetDurability() {
  persistence = 'unknown';
  asked = false;
}

// ---------- Export reminder ----------

const EXPORTED = 'ai-agent:incidentExportedAt:';
const SNOOZED = 'ai-agent:incidentReminderSnoozedAt:';

function readTime(key: string): number | undefined {
  const v = Number(siteStorage()?.getItem(key));
  return Number.isFinite(v) && v > 0 ? v : undefined;
}
function writeTime(key: string, at: number) {
  try {
    siteStorage()?.setItem(key, String(at));
  } catch {
    /* quota: the reminder simply comes back */
  }
}

/** Record that the incident's JSON was downloaded (from the report or the reminder). */
export const markIncidentExported = (id: string, now = Date.now()) => writeTime(EXPORTED + id, now);
/** "Remind me later": the next reminder is one interval from now. */
export const snoozeExportReminder = (id: string, now = Date.now()) => writeTime(SNOOZED + id, now);
export const lastIncidentExport = (id: string) => readTime(EXPORTED + id);

/** Severities that get the reminder. */
export const REMINDED_SEVERITIES = new Set(['SEV1', 'SEV2']);

/**
 * When the next export reminder is due for an incident, or null if it gets
 * none (closed, SEV3/4, or reminders off). Counted from the latest of: the
 * declaration, the last download, the last "remind me later".
 */
export function nextExportReminder(
  inc: Pick<Incident, 'severity' | 'closedAt' | 'createdAt'>,
  everyMinutes: number,
  times: { exportedAt?: number; snoozedAt?: number } = {},
): number | null {
  if (everyMinutes <= 0 || inc.closedAt || !REMINDED_SEVERITIES.has(inc.severity)) return null;
  const from = Math.max(inc.createdAt, times.exportedAt ?? 0, times.snoozedAt ?? 0);
  return from + everyMinutes * 60_000;
}

/** Same, reading the stored download and snooze times. */
export function nextExportReminderFor(
  inc: Pick<Incident, 'id' | 'severity' | 'closedAt' | 'createdAt'>,
  everyMinutes: number,
): number | null {
  return nextExportReminder(inc, everyMinutes, {
    exportedAt: readTime(EXPORTED + inc.id),
    snoozedAt: readTime(SNOOZED + inc.id),
  });
}
