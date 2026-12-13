/**
 * Browser-side milestone alerts: the opt-in desktop notification and the
 * "(!2) " tab title prefix. Kept out of React so the Root watcher and the
 * navbar dropdown share one source of truth.
 */
import type { MilestoneDue } from './milestoneRules.js';
import { siteStorage } from './siteStorage.js';

export const NOTIFY_KEY = 'ai-agent:milestoneNotify';
const FIRED_KEY = 'ai-agent:milestoneFired';
/** Fired on window to open the navbar milestone dropdown (e.g. from a notification click). */
export const OPEN_MILESTONES_EVENT = 'ai-agent:open-milestones';

export type NotifySupport = 'unsupported' | 'denied' | 'default' | 'granted';

export function notifySupport(): NotifySupport {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return Notification.permission;
}

export function notifyEnabled(): boolean {
  try {
    return siteStorage()?.getItem(NOTIFY_KEY) === '1' && notifySupport() === 'granted';
  } catch {
    return false;
  }
}

/** Turn notifications on (asks the browser; call from a click) or off. */
export async function setNotify(on: boolean): Promise<NotifySupport> {
  try {
    if (!on) {
      siteStorage()?.setItem(NOTIFY_KEY, '0');
      return notifySupport();
    }
    let s = notifySupport();
    if (s === 'unsupported' || s === 'denied') return s;
    if (s === 'default') s = await Notification.requestPermission();
    siteStorage()?.setItem(NOTIFY_KEY, s === 'granted' ? '1' : '0');
    return s;
  } catch {
    return notifySupport();
  }
}

/** Keys fired in this page load: the fallback when localStorage is full or blocked. */
const firedHere = new Set<string>();

/**
 * True the first time this occurrence reaches this state in this browser
 * (kept in localStorage so other tabs and reloads don't repeat it). If storage
 * can't be read or written, it is remembered for this page load instead, so
 * the 1 s tick never repeats a notification.
 */
export function firstTime(incidentId: string, d: MilestoneDue, store?: Storage): boolean {
  const key = `${incidentId}:${d.ruleId}:${d.dueAt}:${d.state}`;
  if (firedHere.has(key)) return false;
  firedHere.add(key);
  try {
    const ls = store ?? siteStorage();
    if (!ls) return true;
    const fired: string[] = JSON.parse(ls.getItem(FIRED_KEY) ?? '[]');
    if (fired.includes(key)) return false;
    ls.setItem(FIRED_KEY, JSON.stringify([...fired, key].slice(-200)));
  } catch {
    // Storage full or blocked: firedHere still stops repeats in this tab.
  }
  return true;
}

export function showNotification(title: string, body: string, tag: string) {
  if (!notifyEnabled()) return;
  try {
    const n = new Notification(title, { body, tag });
    n.onclick = () => {
      window.focus();
      window.dispatchEvent(new Event(OPEN_MILESTONES_EVENT));
      n.close();
    };
  } catch {
    // Some browsers only allow notifications from a service worker.
  }
}

const PREFIX = /^\(!\d+\) /;

/** "(!2) Page title" while anything is overdue; the plain title otherwise. */
export function badgeTitle(title: string, overdue: number): string {
  const plain = title.replace(PREFIX, '');
  return overdue > 0 ? `(!${overdue}) ${plain}` : plain;
}
