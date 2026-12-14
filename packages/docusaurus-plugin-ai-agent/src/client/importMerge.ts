/**
 * Import an incident or work log exported from another browser, merging it
 * with what this browser already has (plan A5).
 *
 * Records are matched by id. Merging follows four rules:
 *  - Lists (timeline entries, actions, escalations, pinned pages, run notes)
 *    are joined by id. Nothing is dropped.
 *  - A single-value field that is empty on one side takes the other side's value.
 *  - A field both sides set differently keeps this browser's value. For an
 *    incident the imported value goes on the timeline as a system entry, so
 *    nothing is lost and the people involved can see it.
 *  - An entry edited on both sides keeps the later edit as its text and every
 *    other version in its revisions.
 *
 * Importing the same file twice changes nothing: a conflict entry's id comes
 * from the imported value, so it is written once. Two browsers that import
 * each other's exports end up with the same timeline.
 */
import { maskSecrets } from './redact.js';
import { isHttpUrl, safeHref, sameSitePath } from './urls.js';
import {
  byTime,
  hashId,
  escalationsOf,
  isIncident,
  migrateIncidentV4,
  liveActions,
  MILESTONE_LABEL,
  pagesOf,
  strikeHistory,
  ROLE_LABEL,
  utcStamp,
  type Incident,
  type Milestone,
  type Review,
  type Role,
  type TimelineEntry,
} from './incident.js';
import { isRun, type Run } from './worklog.js';
import { versionOf } from './siteStorage.js';
import { environmentStamp } from './envConfig.js';
import { readHandover, type Handover } from './handover.js';

export const INCIDENT_SCHEMA = 'ai-agent.incident/v1';
export const WORKLOG_SCHEMA = 'ai-agent.worklog/v1';
/** Larger files are refused: an export is well under this. */
export const MAX_IMPORT_BYTES = 5_000_000;

// ---------- Helpers ----------

type Obj = Record<string, unknown>;

/** JSON with keys sorted, for comparing values. */
export function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Obj;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v) ?? 'undefined';
}

/** Strings from both lists, existing first, no repeats. */
function unionStrings(a: string[] = [], b: string[] = []): string[] {
  return Array.from(new Set([...a, ...b]));
}

const same = (a: unknown, b: unknown) => stable(a) === stable(b);
const isEmpty = (v: unknown) => v === undefined || v === null || v === '';

export { hashId };

export interface FieldConflict {
  /** Path of the field, e.g. "title", "roles.ic", "actions.<id>.owner". */
  field: string;
  /** For people, e.g. "Incident commander". */
  label: string;
  local: unknown;
  imported: unknown;
}

/** Merge one field into `out`: fill when empty here, else record a conflict. */
function mergeField(
  out: Obj,
  key: string,
  local: unknown,
  imported: unknown,
  conflicts: FieldConflict[],
  field: string,
  label: string,
) {
  if (isEmpty(imported) || same(local, imported)) return;
  if (isEmpty(local)) out[key] = imported;
  else conflicts.push({ field, label, local, imported });
}

/** Join two lists by key; items on both sides go through `both`. New items are appended. */
function joinBy<T>(
  local: T[],
  imported: T[],
  key: (t: T) => string,
  both: (l: T, i: T) => T,
): { list: T[]; added: number } {
  const mine = new Map(local.map((t) => [key(t), t]));
  const theirs = new Map(imported.map((t) => [key(t), t]));
  const list = local.map((t) => {
    const i = theirs.get(key(t));
    return i === undefined ? t : both(t, i);
  });
  let added = 0;
  for (const t of imported) {
    if (!mine.has(key(t))) {
      list.push(t);
      mine.set(key(t), t);
      added++;
    }
  }
  return { list, added };
}

/** Fill-or-conflict on every field of two objects of the same kind. */
function mergeRecord<T extends object>(
  local: T,
  imported: T,
  conflicts: FieldConflict[],
  path: string,
  label: (key: string) => string,
  skip: readonly string[] = [],
): T {
  const out: Obj = { ...(local as Obj) };
  const l = local as Obj;
  const i = imported as Obj;
  for (const k of Array.from(new Set([...Object.keys(l), ...Object.keys(i)]))) {
    if (skip.includes(k)) continue;
    mergeField(out, k, l[k], i[k], conflicts, `${path}${k}`, label(k));
  }
  return out as T;
}

// ---------- Incidents ----------

const lastEdit = (e: TimelineEntry) =>
  Math.max(e.recordedAt, ...(e.revisions ?? []).map((r) => r.at));

/** One entry edited in two places: later text wins, every version is kept. */
export function mergeEntry(local: TimelineEntry, imported: TimelineEntry): TimelineEntry {
  if (same(local, imported)) return local;
  const [winner, loser] =
    lastEdit(imported) > lastEdit(local) ? [imported, local] : [local, imported];
  const revisions = joinBy(
    local.revisions ?? [],
    imported.revisions ?? [],
    (r) => stable(r),
    (r) => r,
  ).list;
  if (loser.text !== winner.text && !revisions.some((r) => r.text === loser.text)) {
    revisions.push({
      at: lastEdit(loser),
      actor: loser.revisions?.at(-1)?.actor ?? loser.actor,
      text: loser.text,
    });
  }
  revisions.sort((a, b) => a.at - b.at || (a.text < b.text ? -1 : a.text > b.text ? 1 : 0));
  const merged: TimelineEntry = { ...loser, ...winner };
  if (revisions.length) merged.revisions = revisions;
  // Strikes and restores from both sides; the latest one decides (A8).
  const strikes = joinBy(strikeHistory(local), strikeHistory(imported), stable, (x) => x).list;
  if (strikes.length) {
    strikes.sort((a, b) => a.at - b.at || (a.action < b.action ? -1 : a.action > b.action ? 1 : 0));
    merged.strikes = strikes;
    const last = strikes.at(-1)!;
    if (last.action === 'strike') {
      const { action: _a, ...mark } = last;
      merged.struck = mark;
    } else delete merged.struck;
  }
  const sentAt = winner.annotation?.sentAt ?? loser.annotation?.sentAt;
  if (merged.annotation && sentAt !== undefined)
    merged.annotation = { ...merged.annotation, sentAt };
  return same(merged, local) ? local : merged;
}

const REVIEW_LABEL: Record<string, string> = {
  draft: 'After-action review draft',
  draftedAt: 'Review drafted at',
  draftModel: 'Review draft model',
  reviewedAt: 'Review signed off at',
  reviewedBy: 'Review signed off by',
  noActionsReason: 'Reason for no follow-up actions',
  draftedBy: 'Review drafted by',
  lastEditedBy: 'Review last edited by',
  lastEditedAt: 'Review last edited at',
};
const FIELD_LABEL: Record<string, string> = {
  ref: 'Reference',
  title: 'Title',
  severity: 'Severity',
  services: 'Affected services',
  impact: 'Impact',
  workItemId: 'Work item',
  closedAt: 'Closed at',
  'unconfirmedMilestones.impactStart': 'Unconfirmed impact start',
  'unconfirmedMilestones.detected': 'Unconfirmed detected time',
  'itsm.incident': 'ITSM incident',
  'itsm.problem': 'ITSM problem',
  'itsm.changeRelated': 'Related to a change',
  closedBy: 'Closed by',
  closure: 'How it was closed',
  milestoneRules: 'Milestone rules',
  milestoneRulesAdoptedAt: 'Milestone rules adopted at',
};
const TIME_FIELDS =
  /(^|\.)(closedAt|draftedAt|reviewedAt|milestones\.\w+|escalatedAt|engagedAt|releasedAt)$|At$/;

function show(field: string, v: unknown): string {
  if (typeof v === 'number' && TIME_FIELDS.test(field)) return utcStamp(v);
  if (typeof v === 'string') return `“${v.length > 120 ? v.slice(0, 119) + '…' : v}”`;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return 'a different value (shown below)';
}

function conflictEntry(incId: string, c: FieldConflict, actor: string, now: number): TimelineEntry {
  const long =
    (typeof c.imported === 'string' && c.imported.length > 120) ||
    (typeof c.imported === 'object' && c.imported !== null);
  return {
    id: `import-${hashId(`${incId}|${c.field}|${stable(c.imported)}`)}`,
    at: now,
    recordedAt: now,
    actor: actor || 'Unknown',
    category: 'note',
    source: 'system',
    text:
      `Imported copy differs on ${c.label}: kept ${show(c.field, c.local)}, ` +
      `the imported copy has ${show(c.field, c.imported)}.`,
    ...(long
      ? {
          detail: typeof c.imported === 'string' ? c.imported : JSON.stringify(c.imported, null, 2),
        }
      : {}),
  };
}

export interface IncidentMerge {
  incident: Incident;
  /** False when this browser already had everything in the file. */
  changed: boolean;
  /** The incident was not in this browser before. */
  isNew: boolean;
  added: { entries: number; actions: number; escalations: number; pages: number };
  /** Fields both sides set differently (logged on the timeline, this browser's value kept). */
  conflicts: FieldConflict[];
}

/** Fields handled on their own, not by the generic fill-or-conflict pass. */
const INCIDENT_SPECIAL = [
  'id',
  'v',
  'entries',
  'actions',
  'escalations',
  'pages',
  'roles',
  'milestones',
  'unconfirmedMilestones',
  'previousClosures',
  'itsm',
  'review',
  'specialist',
  'chatId',
  'createdAt',
  'updatedAt',
] as const;

/**
 * Exports are masked (plan A1), so a file coming back to the browser that made it
 * has `password=****` where this browser has the real text. Put the local text
 * back wherever the imported value is exactly the masked local value, so a round
 * trip is a no-op instead of a conflict. Arrays are matched by `id` when they
 * have one, else by position.
 */
export function restoreMasked<T>(imported: T, local: unknown): T {
  if (typeof imported === 'string') {
    return (
      typeof local === 'string' && local !== imported && maskSecrets(local) === imported
        ? local
        : imported
    ) as T;
  }
  if (Array.isArray(imported)) {
    if (!Array.isArray(local)) return imported;
    const byId = new Map<unknown, unknown>();
    for (const l of local as unknown[]) {
      if (l && typeof l === 'object' && 'id' in l) byId.set((l as { id: unknown }).id, l);
    }
    return imported.map((v: unknown, i) => {
      const id = v && typeof v === 'object' && 'id' in v ? (v as { id: unknown }).id : undefined;
      return restoreMasked(v, id !== undefined ? byId.get(id) : (local as unknown[])[i]);
    }) as T;
  }
  if (imported && typeof imported === 'object') {
    if (!local || typeof local !== 'object') return imported;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(imported)) {
      out[k] = restoreMasked(v, (local as Record<string, unknown>)[k]);
    }
    return out as T;
  }
  return imported;
}

const laterDecision = (a: TimelineEntry, b: TimelineEntry): boolean => {
  const ta = a.recordedAt ?? a.at ?? 0;
  const tb = b.recordedAt ?? b.at ?? 0;
  return ta !== tb ? ta > tb : a.id > b.id;
};

export function mergeIncident(
  local: Incident | undefined,
  imported: Incident,
  actor: string,
  now = Date.now(),
): IncidentMerge {
  // A v3 file or record is migrated before it is merged (plan D1), so its default times stay unconfirmed.
  imported = migrateIncidentV4(imported);
  if (local) local = migrateIncidentV4(local);
  if (local) imported = restoreMasked(imported, local);
  if (!local) {
    const { chatId: _chat, ...rest } = imported; // the chat stays in the other browser
    return {
      incident: rest,
      changed: true,
      isNew: true,
      added: {
        entries: imported.entries.length,
        actions: liveActions(imported).length,
        escalations: escalationsOf(imported).length,
        pages: pagesOf(imported).length,
      },
      conflicts: [],
    };
  }
  if (local.id !== imported.id) throw new Error('mergeIncident: ids differ');
  const conflicts: FieldConflict[] = [];
  const out = mergeRecord(
    local,
    imported,
    conflicts,
    '',
    (k) => FIELD_LABEL[k] ?? k,
    INCIDENT_SPECIAL,
  );
  out.roles = mergeRecord(
    local.roles,
    imported.roles ?? {},
    conflicts,
    'roles.',
    (k) => ROLE_LABEL[k as Role] ?? k,
  );
  // The latest IC decision on the merged timeline decides the commander (plan D6): a role change
  // or an accepted handover. A stale file imported again therefore cannot undo a later handback,
  // and a manual change after an acceptance is not lost. Without a decision (or when both copies
  // already agree) the plain field merge above stands, conflict included.
  const ic = imported.roles?.ic;
  const localIc = local.roles.ic;
  if (ic && localIc && ic !== localIc) {
    const seen = new Set<string>();
    let latest: TimelineEntry | undefined;
    for (const e of [...local.entries, ...(imported.entries ?? [])]) {
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      const c = e.change;
      if (!c || !c.new) continue;
      if (c.field !== 'roles.ic' && c.field !== 'handover') continue;
      if (!latest || laterDecision(e, latest)) latest = e;
    }
    const decided = latest?.change?.new;
    if (typeof decided === 'string' && decided) {
      out.roles = { ...out.roles, ic: decided };
      const at = conflicts.findIndex((c) => c.field === 'roles.ic');
      if (at >= 0) conflicts.splice(at, 1);
    }
  }
  out.milestones = mergeRecord(
    local.milestones,
    imported.milestones ?? {},
    conflicts,
    'milestones.',
    (k) => MILESTONE_LABEL[k as Milestone] ?? k,
  );
  const unconfirmed = mergeRecord(
    local.unconfirmedMilestones ?? {},
    imported.unconfirmedMilestones ?? {},
    conflicts,
    'unconfirmedMilestones.',
    (k) => `Unconfirmed ${k}`,
  );
  if (Object.keys(unconfirmed).length) out.unconfirmedMilestones = unconfirmed;
  const closures = joinBy(
    local.previousClosures ?? [],
    imported.previousClosures ?? [],
    (c) => c.id,
    (l) => l,
  );
  if (closures.list.length) out.previousClosures = closures.list;
  if (local.itsm || imported.itsm) {
    const itsm = mergeRecord(
      local.itsm ?? {},
      imported.itsm ?? {},
      conflicts,
      'itsm.',
      (k) => `ITSM ${k}`,
      ['change'],
    );
    const change = unionStrings(local.itsm?.change, imported.itsm?.change);
    if (change.length) itsm.change = change;
    out.itsm = itsm;
  }
  out.review = mergeRecord(
    local.review,
    imported.review ?? { draft: '' },
    conflicts,
    'review.',
    (k) => REVIEW_LABEL[k] ?? k,
    ['reviewedAt', 'reviewedBy', 'signoffOverride'],
  );
  // A sign-off is one unit (time, signer, override) and belongs to the text it was given on: it
  // comes from a side whose draft won, never from the other side, and never predates an edit.
  {
    const lr = local.review;
    const ir = imported.review ?? { draft: '' };
    const winners =
      lr.draft === ir.draft ? [lr, ir] : isEmpty(lr.draft) ? [ir] : isEmpty(ir.draft) ? [lr] : [lr];
    // A withdrawal on the merged timeline ends every sign-off given before it.
    let withdrawnAt = -Infinity;
    for (const e of [...local.entries, ...(imported.entries ?? [])]) {
      if (e.change?.field !== 'review.signoff' || e.change.new) continue;
      withdrawnAt = Math.max(withdrawnAt, e.recordedAt ?? e.at ?? 0);
    }
    // A sign-off holds for the text it was given on; it is stale only when that side edited the
    // text after signing (an edit to the same text keeps it). Each side is judged on its own, so
    // both import directions agree.
    const signed = winners.filter(
      (r) =>
        r.reviewedAt !== undefined &&
        r.reviewedAt > withdrawnAt &&
        !(r.lastEditedAt !== undefined && r.reviewedAt < r.lastEditedAt),
    );
    const pick = signed.reduce<Review | undefined>(
      (a, b) => (!a || b.reviewedAt! < a.reviewedAt! ? b : a),
      undefined,
    );
    delete out.review.reviewedAt;
    delete out.review.reviewedBy;
    delete out.review.signoffOverride;
    if (pick) {
      out.review.reviewedAt = pick.reviewedAt;
      if (pick.reviewedBy !== undefined) out.review.reviewedBy = pick.reviewedBy;
      if (pick.signoffOverride) out.review.signoffOverride = pick.signoffOverride;
    }
  }
  // The briefing is regenerated freely: the later one wins, no conflict.
  if (imported.specialist && (!local.specialist || imported.specialist.at > local.specialist.at)) {
    out.specialist = imported.specialist;
  }
  out.createdAt = Math.min(local.createdAt, imported.createdAt);
  if (versionOf(imported) > versionOf(local)) out.v = imported.v;

  const localActionIds = new Set(local.actions.map((a) => a.id));
  const actions = joinBy(
    local.actions,
    imported.actions ?? [],
    (a) => a.id,
    (l, i) => {
      // Done is one-way: done anywhere is done.
      const m = mergeRecord(
        l,
        i,
        conflicts,
        `actions.${l.id}.`,
        (k) => `action “${l.text}” (${k})`,
        ['id', 'done', 'createdAt', 'removedAt', 'removedBy'],
      );
      // Removed wins: the earliest removal and who made it. The action stays as a tombstone.
      const gone = [l, i].filter((a) => a.removedAt !== undefined);
      if (gone.length) {
        const first = gone.reduce((a, b) => (b.removedAt! < a.removedAt! ? b : a));
        m.removedAt = first.removedAt;
        if (first.removedBy !== undefined) m.removedBy = first.removedBy;
      }
      return { ...m, done: l.done || i.done };
    },
  );
  out.actions = actions.list;

  const escalations = joinBy(
    escalationsOf(local),
    escalationsOf(imported),
    (e) => e.id,
    (l, i) => {
      const m = mergeRecord(
        l,
        i,
        conflicts,
        `escalations.${l.id}.`,
        (k) => `escalation to ${l.to} (${k})`,
        ['id', 'recordedAt'],
      );
      // When it was first logged: the earliest copy.
      const rec = [l.recordedAt, i.recordedAt].filter((t): t is number => t !== undefined);
      if (rec.length) m.recordedAt = Math.min(...rec);
      return m;
    },
  );
  if (escalations.list.length) out.escalations = escalations.list;

  const pages = joinBy(
    pagesOf(local),
    pagesOf(imported),
    (p) => p.url,
    (l) => l,
  );
  if (pages.list.length) out.pages = pages.list;

  const entries = joinBy(local.entries, imported.entries ?? [], (e) => e.id, mergeEntry);
  const ids = new Set(entries.list.map((e) => e.id));
  for (const c of conflicts) {
    const e = conflictEntry(local.id, c, actor, now);
    if (!ids.has(e.id)) {
      entries.list.push(e);
      ids.add(e.id);
    }
  }
  out.entries = entries.list.sort(byTime);

  const changed = !same({ ...out, updatedAt: 0 }, { ...local, updatedAt: 0 });
  return {
    incident: changed ? { ...out, updatedAt: Math.max(now, local.updatedAt) } : local,
    changed,
    isNew: false,
    added: {
      entries: entries.added,
      actions: liveActions(imported).filter((a) => !localActionIds.has(a.id)).length,
      escalations: escalations.added,
      pages: pages.added,
    },
    conflicts,
  };
}

/** Read an `ai-agent.incident/v1` file. */
export function parseIncidentExport(
  text: string,
): { incident: Incident; handover?: Handover } | { error: string } {
  if (text.length > MAX_IMPORT_BYTES) return { error: 'The file is too large to be an export.' };
  let doc: { schema?: unknown; incident?: unknown; handover?: unknown };
  try {
    doc = JSON.parse(text) as typeof doc;
  } catch {
    return { error: 'The file is not JSON.' };
  }
  if (doc?.schema !== INCIDENT_SCHEMA) {
    return {
      error:
        typeof doc?.schema === 'string' && doc.schema.startsWith('ai-agent.incident/')
          ? `The file is ${doc.schema}, which this version cannot read.`
          : `The file is not an incident export (${INCIDENT_SCHEMA}).`,
    };
  }
  if (!isIncident(doc.incident)) return { error: 'The incident in the file is incomplete.' };
  const handover = readHandover(doc.handover);
  return {
    incident: migrateIncidentV4(sanitizeIncidentUrls(doc.incident)),
    ...(handover ? { handover } : {}),
  };
}

const safeLink = <T extends { link?: { url: string; title: string } }>(x: T): T => {
  if (!x.link || safeHref(x.link.url)) return x;
  const { link: _unsafe, ...rest } = x;
  return rest as T;
};

/**
 * Drops links an imported file could use against whoever opens it (A6):
 * `javascript:`/`data:` or other-host forms in entry and action links, pinned
 * pages that are not paths on this site, and a review link that is not http(s).
 * Rendering checks again; this keeps them out of the stored record.
 */
export function sanitizeIncidentUrls(inc: Incident): Incident {
  const out: Incident = { ...inc, entries: inc.entries.map(safeLink) };
  if (inc.actions) out.actions = inc.actions.map(safeLink);
  if (inc.pages) out.pages = inc.pages.filter((p) => sameSitePath(p.url));
  if (inc.closure?.externalUrl !== undefined && !isHttpUrl(inc.closure.externalUrl)) {
    const { externalUrl: _unsafe, ...closure } = inc.closure;
    out.closure = closure;
  }
  return out;
}

// ---------- Work log ----------

/** Every run, for moving a work log to another browser. Additive schema. */
export function worklogExport(
  runs: Run[],
  siteUrl: string,
  now = Date.now(),
  environmentLabel?: string | null,
) {
  return {
    schema: WORKLOG_SCHEMA,
    exportedAt: new Date(now).toISOString(),
    site: siteUrl,
    ...environmentStamp(environmentLabel),
    runs,
  };
}

export interface RunMerge {
  run: Run;
  changed: boolean;
  isNew: boolean;
  addedNotes: number;
  /** Fields both sides set differently (this browser's value kept). */
  conflicts: FieldConflict[];
}

export function mergeRun(local: Run | undefined, imported: Run): RunMerge {
  if (local) imported = restoreMasked(imported, local);
  if (!local) {
    return {
      run: imported,
      changed: true,
      isNew: true,
      addedNotes: imported.notes?.length ?? 0,
      conflicts: [],
    };
  }
  const conflicts: FieldConflict[] = [];
  const out = mergeRecord(local, imported, conflicts, '', (k) => k, [
    'id',
    'v',
    'done',
    'notes',
    'steps',
    'startedAt',
    'updatedAt',
  ]);
  // A step ticked in either browser is done; the earlier tick is when.
  const done: Record<number, number> = { ...local.done };
  for (const [k, t] of Object.entries(imported.done ?? {})) {
    const n = Number(k);
    done[n] = done[n] === undefined ? t : Math.min(done[n], t);
  }
  out.done = done;
  const notes = joinBy(
    local.notes ?? [],
    imported.notes ?? [],
    (n) => n.id,
    (l, i) => mergeRecord(l, i, [], '', (k) => k),
  );
  if (notes.list.length) out.notes = notes.list;
  out.startedAt = Math.min(local.startedAt, imported.startedAt);
  if (versionOf(imported) > versionOf(local)) out.v = imported.v;
  const changed = !same({ ...out, updatedAt: 0 }, { ...local, updatedAt: 0 });
  return {
    run: changed ? { ...out, updatedAt: Math.max(local.updatedAt, imported.updatedAt) } : local,
    changed,
    isNew: false,
    addedNotes: notes.added,
    conflicts,
  };
}

/** Read an `ai-agent.worklog/v1` file. Runs that are incomplete are skipped and counted. */
export function parseWorklogExport(
  text: string,
): { runs: Run[]; skipped: number } | { error: string } {
  if (text.length > MAX_IMPORT_BYTES) return { error: 'The file is too large to be an export.' };
  let doc: { schema?: unknown; runs?: unknown };
  try {
    doc = JSON.parse(text) as typeof doc;
  } catch {
    return { error: 'The file is not JSON.' };
  }
  if (doc?.schema !== WORKLOG_SCHEMA) {
    return {
      error:
        doc?.schema === 'ai-agent.worklog.ado/v1'
          ? 'That is a day export for Azure DevOps. Import a work log download (Download work log) instead.'
          : `The file is not a work log export (${WORKLOG_SCHEMA}).`,
    };
  }
  if (!Array.isArray(doc.runs)) return { error: 'The file has no runs.' };
  const runs = doc.runs.filter(isRun);
  return { runs, skipped: doc.runs.length - runs.length };
}
