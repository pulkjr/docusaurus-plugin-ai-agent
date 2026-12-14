/**
 * A day of the work log as JSON for updating Azure DevOps work items.
 *
 * The plugin never talks to ADO: this file is downloaded, and the user's own
 * updater (run inside their ADO browser session) posts the comments, adds the
 * hours to Completed Work and closes finished items. Shape is versioned by
 * `schema`; add fields, don't rename them.
 */
import { environmentStamp } from './envConfig.js';
import {
  doneCount,
  isComplete,
  nextStep,
  notesOf,
  startOfDay,
  type Day,
  type DayEntry,
  type Run,
} from './worklog.js';

export const ADO_SCHEMA = 'ai-agent.worklog.ado/v1';
export const EXPORTED_PREFIX = 'ai-agent:adoExported:';
const QUARTER_HOUR = 900_000;

export interface AdoStep {
  step: number;
  title: string;
  url?: string;
  /** ISO time with the local offset. */
  at: string;
}

export interface AdoRun {
  runId: string;
  procedureTitle: string;
  procedureUrl: string;
  label: string;
  /** The run was started this day (else it was carried over). */
  started: boolean;
  /** Every step of the run is done (as of the export). */
  completed: boolean;
  stepsDone: number;
  stepsTotal: number;
  nextStep?: { step: number; title: string };
  /** Steps ticked this day, in time order. */
  steps: AdoStep[];
  first: string;
  last: string;
  /** Notes written in the procedure this day (additive in v1; outputs only when asked for). */
  notes: AdoNote[];
}

export interface AdoNote {
  kind: 'output' | 'note' | 'improvement';
  step?: number;
  /** The note, or the command output (only with includeOutput). */
  text: string;
  command?: string;
  at: string;
  by: string;
}

export interface AdoWorkItem {
  id: number;
  /** Every run logged against this item is complete, and the last one finished this day. */
  closed: boolean;
  /** Time covered by this day's runs (overlaps counted once), rounded up to a quarter hour. */
  hours: number;
  first: string;
  last: string;
  /** Unique per item and day; also printed in the comment so an updater can skip duplicates. */
  commentKey: string;
  commentHtml: string;
  commentMarkdown: string;
  runs: AdoRun[];
}

export interface AdoDayExport {
  schema: typeof ADO_SCHEMA;
  /** Local calendar day, YYYY-MM-DD. */
  date: string;
  timeZone: string;
  generatedAt: string;
  site: string;
  environment?: { label: string };
  workItems: AdoWorkItem[];
  /** Runs with steps this day but no work item: set one on the work log page and export again. */
  unassigned: AdoRun[];
}

export interface DayExportOptions {
  /** Absolute site root (origin + baseUrl), used to make links absolute. */
  siteUrl: string;
  /** Every run in the log, to decide whether a work item is finished. */
  allRuns: Run[];
  now?: number;
  /** The environment's label (runtime env file), stamped on the export. */
  environmentLabel?: string | null;
  /** Put recorded command output in the export (off by default: size, and secrets). */
  includeOutput?: boolean;
}

// ---------- Formatting ----------

const pad = (n: number) => String(n).padStart(2, '0');

export function localDate(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** ISO 8601 in local time with its offset, e.g. 2026-12-12T09:05:00-05:00. */
export function localIso(t: number): string {
  const d = new Date(t);
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const abs = Math.abs(off);
  return (
    `${localDate(t)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}

/** 24-hour HH:MM, the same in every locale so comments read the same for everyone. */
const hhmm = (t: number) => {
  const d = new Date(t);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const span = (a: number, b: number) => (hhmm(a) === hhmm(b) ? hhmm(a) : `${hhmm(a)}–${hhmm(b)}`);

export function escapeHtml(s: string): string {
  return s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
}

const escapeMd = (s: string) => s.replace(/([\\`*_[\]<>#|~])/g, '\\$1');

function absolute(url: string | undefined, siteUrl: string): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url, siteUrl).href;
  } catch {
    return url;
  }
}

/** Total time covered by spans, overlaps counted once. */
export function coveredMs(spans: [number, number][]): number {
  let total = 0;
  let end = -Infinity;
  for (const [a, b] of [...spans].sort((x, y) => x[0] - y[0])) {
    if (b <= end) continue;
    total += b - Math.max(a, end);
    end = b;
  }
  return total;
}

/** Hours rounded up to a quarter; any logged work counts as at least a quarter hour. */
export const toHours = (ms: number) => Math.max(1, Math.ceil(ms / QUARTER_HOUR)) / 4;

// ---------- Building ----------

function toAdoRun(e: DayEntry, siteUrl: string, dayStart: number, includeOutput = false): AdoRun {
  const { run } = e;
  const notes: AdoNote[] = notesOf(run)
    .filter((x) => !x.struck && startOfDay(x.at) === dayStart)
    .filter((x) => includeOutput || x.kind !== 'output')
    .sort((a, b) => a.at - b.at)
    .map((x) => ({
      kind: x.kind,
      ...(x.stepN ? { step: x.stepN } : {}),
      text: x.text,
      ...(x.command ? { command: x.command } : {}),
      at: localIso(x.at),
      by: x.by,
    }));
  const n = nextStep(run);
  const out: AdoRun = {
    runId: run.id,
    procedureTitle: run.procedureTitle,
    procedureUrl: absolute(run.procedureUrl, siteUrl) ?? run.procedureUrl,
    label: run.label,
    started: e.started,
    completed: isComplete(run),
    stepsDone: doneCount(run),
    stepsTotal: run.steps.length,
    steps: e.steps.map((s) => {
      const step: AdoStep = { step: s.step, title: s.title, at: localIso(s.at) };
      const url = absolute(s.url, siteUrl);
      if (url) step.url = url;
      return step;
    }),
    first: localIso(e.first),
    last: localIso(e.last),
    notes,
  };
  if (n) out.nextStep = { step: n, title: run.steps[n - 1]?.title ?? `Step ${n}` };
  return out;
}

function runState(r: AdoRun): string {
  if (r.completed) return 'Procedure complete.';
  const next = r.nextStep ? ` Next: step ${r.nextStep.step}, ${r.nextStep.title}.` : '';
  return `${r.stepsDone} of ${r.stepsTotal} steps done.${next}`;
}

function commentHtml(
  date: string,
  item: Omit<AdoWorkItem, 'commentHtml' | 'commentMarkdown'>,
  entries: DayEntry[],
  runs: AdoRun[],
  tz: string,
): string {
  const first = Math.min(...entries.map((e) => e.first));
  const last = Math.max(...entries.map((e) => e.last));
  const parts = [
    `<p><b>Work log ${date}</b> (${span(first, last)} ${escapeHtml(tz)}, ${item.hours} h)</p>`,
  ];
  runs.forEach((r, i) => {
    const title = `<a href="${escapeHtml(r.procedureUrl)}">${escapeHtml(r.procedureTitle)}</a>`;
    const on = r.label ? ` on ${escapeHtml(r.label)}` : '';
    parts.push(`<p>${title}${on}. ${r.started ? 'Started' : 'Continued'}.</p>`);
    parts.push(
      '<ul>' +
        entries[i]!.steps.map(
          (s) => `<li>${hhmm(s.at)} Step ${s.step}. ${escapeHtml(s.title)}</li>`,
        ).join('') +
        '</ul>',
    );
    const ns = r.notes.filter((x) => x.kind !== 'output');
    if (ns.length) {
      parts.push(
        '<ul>' +
          ns
            .map(
              (x) =>
                `<li>${x.kind === 'improvement' ? 'Improvement' : 'Note'}${x.step ? ` (step ${x.step})` : ''}: ${escapeHtml(x.text)}</li>`,
            )
            .join('') +
          '</ul>',
      );
    }
    parts.push(`<p>${escapeHtml(runState(r))}</p>`);
  });
  parts.push(`<p><small>${escapeHtml(item.commentKey)}</small></p>`);
  return parts.join('');
}

function commentMarkdown(
  date: string,
  item: Omit<AdoWorkItem, 'commentHtml' | 'commentMarkdown'>,
  entries: DayEntry[],
  runs: AdoRun[],
  tz: string,
): string {
  const first = Math.min(...entries.map((e) => e.first));
  const last = Math.max(...entries.map((e) => e.last));
  const lines = [`**Work log ${date}** (${span(first, last)} ${escapeMd(tz)}, ${item.hours} h)`];
  runs.forEach((r, i) => {
    const on = r.label ? ` on ${escapeMd(r.label)}` : '';
    lines.push(
      '',
      `[${escapeMd(r.procedureTitle)}](${r.procedureUrl})${on}. ${r.started ? 'Started' : 'Continued'}.`,
      '',
      ...entries[i]!.steps.map((s) => `- ${hhmm(s.at)} Step ${s.step}. ${escapeMd(s.title)}`),
      ...r.notes
        .filter((x) => x.kind !== 'output')
        .map(
          (x) =>
            `- ${x.kind === 'improvement' ? 'Improvement' : 'Note'}${x.step ? ` (step ${x.step})` : ''}: ${escapeMd(x.text.replace(/\s+/g, ' '))}`,
        ),
      '',
      escapeMd(runState(r)),
    );
  });
  lines.push('', `<sub>${item.commentKey}</sub>`);
  return lines.join('\n');
}

/** Build the ADO export for one day of the work log. */
export function dayExport(day: Day, opts: DayExportOptions): AdoDayExport {
  const now = opts.now ?? Date.now();
  const date = localDate(day.start);
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'local time';
  // A run that was only opened (nothing ticked) that day is not work to report.
  const worked = day.entries.filter((e) => e.steps.length > 0);

  const byItem = new Map<number, DayEntry[]>();
  const unassigned: AdoRun[] = [];
  for (const e of worked) {
    const id = e.run.workItemId;
    if (!id) unassigned.push(toAdoRun(e, opts.siteUrl, day.start, opts.includeOutput));
    else byItem.set(id, [...(byItem.get(id) ?? []), e]);
  }

  const workItems = Array.from(byItem.entries()).map(([id, entries]): AdoWorkItem => {
    const runs = entries.map((e) => toAdoRun(e, opts.siteUrl, day.start, opts.includeOutput));
    const all = opts.allRuns.filter((r) => r.workItemId === id);
    const closed =
      all.every(isComplete) &&
      startOfDay(Math.max(...all.map((r) => r.completedAt ?? 0))) === day.start;
    const first = Math.min(...entries.map((e) => e.first));
    const last = Math.max(...entries.map((e) => e.last));
    const base = {
      id,
      closed,
      hours: toHours(coveredMs(entries.map((e) => [e.first, e.last]))),
      first: localIso(first),
      last: localIso(last),
      commentKey: `worklog:${date}:${id}`,
      runs,
    };
    return {
      ...base,
      commentHtml: commentHtml(date, base, entries, runs, tz),
      commentMarkdown: commentMarkdown(date, base, entries, runs, tz),
    };
  });

  return {
    schema: ADO_SCHEMA,
    date,
    timeZone: tz,
    generatedAt: localIso(now),
    site: opts.siteUrl,
    ...environmentStamp(opts.environmentLabel),
    workItems,
    unassigned,
  };
}

export const exportFileName = (date: string) => `worklog-ado-${date}.json`;

// ---------- "Exported at" marker ----------

export function getExportedAt(store: Storage | undefined, date: string): number | undefined {
  try {
    const v = Number(store?.getItem(EXPORTED_PREFIX + date));
    return Number.isFinite(v) && v > 0 ? v : undefined;
  } catch {
    return undefined;
  }
}

export function setExportedAt(store: Storage | undefined, date: string, at: number): void {
  try {
    store?.setItem(EXPORTED_PREFIX + date, String(at));
  } catch {
    /* quota or disabled storage: the marker is only a hint */
  }
}
