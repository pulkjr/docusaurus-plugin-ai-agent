/**
 * Work log: which procedure steps you completed, when, and on what.
 *
 * A "run" is one pass through a procedure for one target, e.g. "Patch an ESXi
 * host" on "Prod Boston VMware cluster". Ticking a step records the time, so
 * the work log page can show what you did today and where to pick up again.
 *
 * Storage layout (always localStorage: a time record must outlive the tab):
 *   ai-agent:run:<id>             one run, so two tabs never overwrite each other
 *   ai-agent:currentRun:<procUrl> the run the tracker shows for that procedure
 * (scoped to the site by siteStorage). Runs older than retentionDays are
 * removed, except a change-tagged run that changed after it was last exported.
 * A run that cannot be read is quarantined, never deleted.
 * Pure functions + a small external store; React binds in via useSyncExternalStore.
 */
import { normalizePath } from './data.js';
import type { ProcedureStep, WorklogOptions } from '../shared/types.js';
import type { RunNote } from './annotations.js';
import { readRecord, stamp, type Versioned } from './siteStorage.js';

/** Stored schema version of a run. Bump it, and add a fixture, when a field is added. */
export const RUN_VERSION = 1;

export interface Run extends Versioned {
  id: string;
  procedureUrl: string;
  procedureTitle: string;
  /** What the run is about, e.g. "Prod Boston VMware cluster". May be empty. */
  label: string;
  /** Azure DevOps work item this run is logged against, if any. */
  workItemId?: number;
  /** Steps as they were when the run started, so old entries still render. */
  steps: ProcedureStep[];
  /** 1-based step number -> time it was marked done. */
  done: Record<number, number>;
  startedAt: number;
  updatedAt: number;
  completedAt?: number;
  /** Notes, command output and improvement ideas written in the procedure (use notesOf()). */
  notes?: RunNote[];
}

export const notesOf = (r: Run): RunNote[] => r.notes ?? [];

export const RUN_PREFIX = 'ai-agent:run:';
export const CURRENT_PREFIX = 'ai-agent:currentRun:';
const DAY = 86_400_000;
export const MAX_LABEL = 80;

let seq = 0;
const newRunId = () =>
  `${Date.now().toString(36)}-${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// ---------- Pure helpers ----------

export function createRun(
  procedure: { url: string; title: string; steps: ProcedureStep[] },
  label = '',
  now = Date.now(),
  workItemId?: number,
): Run {
  const run: Run = {
    id: newRunId(),
    procedureUrl: normalizePath(procedure.url),
    procedureTitle: procedure.title,
    label: label.trim().slice(0, MAX_LABEL),
    steps: procedure.steps.map((s) => ({ title: s.title, url: s.url })),
    done: {},
    startedAt: now,
    updatedAt: now,
  };
  if (workItemId) run.workItemId = workItemId;
  return run;
}

/**
 * Work item ID from what someone typed or pasted: `12345`, `#12345`,
 * `AB#12345`, or an ADO link (`.../_workitems/edit/12345`, `...?workitem=12345`).
 */
export function parseWorkItemId(input: string): number | undefined {
  const s = input.trim();
  const m =
    /^(?:AB)?#?(\d{1,10})$/i.exec(s) ??
    /\/_workitems\/(?:edit\/)?(\d{1,10})(?:[/?#]|$)/i.exec(s) ??
    /[?&]workitem=(\d{1,10})(?:&|#|$)/i.exec(s);
  const n = m ? Number(m[1]) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

export const doneCount = (r: Run) => Object.keys(r.done).length;
export const isComplete = (r: Run) => r.steps.length > 0 && doneCount(r) >= r.steps.length;

/** Mark a step done (now) or not done. Completion follows the last tick. */
export function toggleStep(run: Run, step: number, now = Date.now()): Run {
  const done = { ...run.done };
  if (done[step]) delete done[step];
  else done[step] = now;
  const next: Run = { ...run, done, updatedAt: now };
  if (isComplete(next)) next.completedAt = Math.max(...Object.values(done));
  else delete next.completedAt;
  return next;
}

/** First step not yet done (1-based), or undefined when the run is complete. */
export function nextStep(run: Run): number | undefined {
  for (let i = 1; i <= run.steps.length; i++) if (!run.done[i]) return i;
  return undefined;
}

/** Page to open to carry on with a run: its first open step, else the overview. */
export function resumeUrl(run: Run): string {
  const n = nextStep(run);
  return (n && run.steps[n - 1]?.url) || run.procedureUrl;
}

/** Display name: the label if there is one, else the procedure. */
export const runName = (r: Run) => r.label || r.procedureTitle;

export function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export interface DayEntry {
  run: Run;
  /** Steps completed this day, in time order. */
  steps: { step: number; title: string; url?: string; at: number }[];
  /** True when the run was started this day. */
  started: boolean;
  first: number;
  last: number;
}

export interface Day {
  start: number;
  entries: DayEntry[];
}

/** Group runs into days (newest first) by when their steps were done. */
export function groupByDay(runs: Run[]): Day[] {
  const days = new Map<number, Map<string, DayEntry>>();
  const entryFor = (day: number, run: Run, at: number) => {
    let m = days.get(day);
    if (!m) days.set(day, (m = new Map()));
    let e = m.get(run.id);
    if (!e) {
      e = { run, steps: [], started: false, first: at, last: at };
      m.set(run.id, e);
    }
    e.first = Math.min(e.first, at);
    e.last = Math.max(e.last, at);
    return e;
  };
  for (const run of runs) {
    entryFor(startOfDay(run.startedAt), run, run.startedAt).started = true;
    for (const [k, at] of Object.entries(run.done)) {
      const step = Number(k);
      const s = run.steps[step - 1];
      entryFor(startOfDay(at), run, at).steps.push({
        step,
        title: s?.title ?? `Step ${step}`,
        url: s?.url,
        at,
      });
    }
  }
  return Array.from(days.entries())
    .sort((a, b) => b[0] - a[0])
    .map(([start, m]) => ({
      start,
      entries: Array.from(m.values())
        .map((e) => ({ ...e, steps: e.steps.sort((a, b) => a.at - b.at) }))
        .sort((a, b) => a.first - b.first),
    }));
}

export function formatTime(t: number): string {
  return new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

/** "09:02 to 11:40", or one time when both fall in the same minute. */
export function formatSpan(from: number, to: number, sep = ' to '): string {
  const a = formatTime(from);
  const b = formatTime(to);
  return a === b ? a : `${a}${sep}${b}`;
}

export function formatDuration(ms: number): string {
  const min = Math.round(ms / 60_000);
  if (min < 1) return 'under a minute';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export function dayName(start: number, now = Date.now()): string {
  const today = startOfDay(now);
  if (start === today) return 'Today';
  if (start === startOfDay(today - DAY / 2)) return 'Yesterday';
  return new Date(start).toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
}

/** Plain-text summary of a day, for pasting into a timesheet or ticket. */
export function dayText(day: Day, now = Date.now()): string {
  const lines = [dayName(day.start, now)];
  for (const e of day.entries) {
    const span = formatSpan(e.first, e.last, '–');
    const title = e.run.label ? `${e.run.label}: ${e.run.procedureTitle}` : e.run.procedureTitle;
    lines.push('', `${span}  ${title}`);
    for (const s of e.steps) lines.push(`  ${formatTime(s.at)}  ${s.step}. ${s.title}`);
    const n = nextStep(e.run);
    lines.push(
      n
        ? `  ${doneCount(e.run)} of ${e.run.steps.length} steps done, next: ${e.run.steps[n - 1]?.title ?? n}`
        : `  Completed`,
    );
  }
  return lines.join('\n');
}

// ---------- Storage ----------

export interface RunStorage {
  loadAll(): Run[];
  load(id: string): Run | undefined;
  save(run: Run): void;
  remove(id: string): void;
  getCurrent(procUrl: string): string | null;
  setCurrent(procUrl: string, id: string | null): void;
}

/** Tied to a work item or change ticket: a record someone may need later. */
export const isChangeTagged = (r: Run): boolean =>
  r.workItemId !== undefined || (r as { change?: unknown }).change !== undefined;

export function isRun(v: unknown): v is Run {
  const r = v as Run;
  return (
    !!r &&
    typeof r.id === 'string' &&
    typeof r.procedureUrl === 'string' &&
    Array.isArray(r.steps) &&
    typeof r.done === 'object' &&
    r.done !== null
  );
}

export function createRunStorage(
  store: Storage | undefined,
  opts: Pick<WorklogOptions, 'retentionDays'> & {
    /** True when the run was exported after its last change (default: never). */
    isExported?: (run: Run) => boolean;
  },
  now = () => Date.now(),
): RunStorage {
  const read = (key: string): Run | undefined => readRecord(store, key, isRun);
  const expired = (r: Run, cutoff: number) =>
    r.updatedAt < cutoff && !(isChangeTagged(r) && !(opts.isExported?.(r) ?? false));
  const set = (key: string, value: string | null) => {
    try {
      if (value === null) store?.removeItem(key);
      else store?.setItem(key, value);
    } catch {
      /* quota or disabled storage: the tracker keeps working for this page view */
    }
  };
  const keys = () => {
    const out: string[] = [];
    try {
      for (let i = 0; i < (store?.length ?? 0); i++) {
        const k = store?.key(i);
        if (k) out.push(k);
      }
    } catch {
      /* ignore */
    }
    return out;
  };

  return {
    loadAll() {
      const cutoff = now() - opts.retentionDays * DAY;
      const runs: Run[] = [];
      for (const k of keys()) {
        if (!k.startsWith(RUN_PREFIX)) continue;
        const r = read(k);
        if (!r) continue; // quarantined
        if (expired(r, cutoff)) set(k, null);
        else runs.push(r);
      }
      return runs.sort((a, b) => b.updatedAt - a.updatedAt);
    },
    load: (id) => read(RUN_PREFIX + id),
    save: (run) => set(RUN_PREFIX + run.id, JSON.stringify(stamp(run, RUN_VERSION))),
    remove: (id) => set(RUN_PREFIX + id, null),
    getCurrent(procUrl) {
      try {
        return store?.getItem(CURRENT_PREFIX + normalizePath(procUrl)) ?? null;
      } catch {
        return null;
      }
    },
    setCurrent: (procUrl, id) => set(CURRENT_PREFIX + normalizePath(procUrl), id),
  };
}

/** The run the tracker shows for a procedure: the chosen one, else the latest open one. */
export function currentRunFor(
  runs: Run[],
  procUrl: string,
  chosenId: string | null,
): Run | undefined {
  const url = normalizePath(procUrl);
  const mine = runs.filter((r) => r.procedureUrl === url);
  const chosen = chosenId ? mine.find((r) => r.id === chosenId) : undefined;
  return chosen ?? mine.find((r) => !isComplete(r));
}
