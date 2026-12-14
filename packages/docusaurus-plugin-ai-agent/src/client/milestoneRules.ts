/**
 * Incident milestones: what the team owes while an incident is open, such as a
 * status update every hour, a leadership email every 4 h, or an escalation to
 * management if it isn't mitigated within 2 h.
 *
 * Rules come from the site config (built-ins + `incident.milestones`) and are
 * copied onto the incident when it is declared, so a rebuild mid-incident does
 * not change what was owed. The schedule is computed here from the incident's
 * own record (never by the model): a rule is met by a "Mark done"/"Skip" entry,
 * or by a timeline entry or escalation that matches its `satisfiedBy`.
 *
 * Pure functions, `now` passed in: no React, easy to test.
 */
import type { MilestoneRuleOption, PerSeverity, DurationText } from '../shared/types.js';
import {
  SEVERITIES,
  isBackfilled,
  escalationsOf,
  formatDuration,
  sortedEntries,
  utcTime,
  type Incident,
  type Severity,
} from './incident.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const MAX_OCCURRENCES = 500;

export type SevMs = Record<Severity, number | null>;

export interface MilestoneRule {
  id: string;
  label: string;
  description: string;
  kind: 'recurring' | 'once';
  /** Recurring period per severity (ms); null = not required at that severity. */
  every: SevMs;
  /** `once`: deadline after the anchor. `recurring`: first one due (null = use `every`). */
  after: SevMs;
  mode: 'sliding' | 'fixed';
  anchor: 'declared' | 'impactStart' | 'detected';
  until: 'mitigated' | 'resolved';
  warnBefore: number;
  satisfiedBy: { categories: string[]; escalationKinds: string[]; match?: string };
  action?: { skill?: string; href?: string; label?: string };
}

export type DueState =
  'done' | 'late' | 'missed' | 'waived' | 'due-soon' | 'overdue' | 'upcoming' | 'not-needed';

export interface MilestoneDue {
  ruleId: string;
  label: string;
  /** 1, 2, 3… per rule. */
  n: number;
  dueAt: number;
  state: DueState;
  /** When it was met (done/late/waived). */
  doneAt?: number;
  /** Timeline entry that met it. */
  entryId?: string;
  /** Escalation that met it. */
  escalationId?: string;
  by?: string;
  /** Skip reason or done note. */
  reason?: string;
  /** Met by an entry recorded more than 5 minutes after the time it claims (D2). Timing uses the recorded time. */
  backdated?: boolean;
  /** Met by a "done" mark made before sent text was required (v3 data). */
  legacyNoText?: boolean;
  /** Not met, but a "done" mark without the sent text was ignored: attach the text. */
  note?: string;
}

// ---------- Durations and rules ----------

/** '1h30m' → ms. Undefined for anything else. */
export function parseDur(s: DurationText | undefined | null): number | undefined {
  if (!s) return undefined;
  const m = /^(?:(\d+)h)?(?:(\d+)m)?$/.exec(s.trim());
  if (!m || (!m[1] && !m[2])) return undefined;
  const ms = Number(m[1] ?? 0) * HOUR + Number(m[2] ?? 0) * MIN;
  return ms > 0 ? ms : undefined;
}

const allSev = (v: number | null): SevMs => ({ SEV1: v, SEV2: v, SEV3: v, SEV4: v });
const sev = (a: number | null, b: number | null, c: number | null, d: number | null): SevMs => ({
  SEV1: a,
  SEV2: b,
  SEV3: c,
  SEV4: d,
});

function perSev(base: SevMs, v: PerSeverity<DurationText> | undefined): SevMs {
  if (v === undefined) return base;
  if (typeof v === 'string') return allSev(parseDur(v) ?? null);
  const out = { ...base };
  for (const s of SEVERITIES) {
    if (!(s in v)) continue;
    const x = v[s];
    out[s] = x === null || x === undefined ? null : (parseDur(x) ?? null);
  }
  return out;
}

export const BUILTIN_MILESTONE_RULES: readonly MilestoneRule[] = [
  {
    id: 'status-update',
    label: 'Status update',
    description: 'Post a status update to the people affected: impact, progress, next update time.',
    kind: 'recurring',
    every: sev(30 * MIN, HOUR, 4 * HOUR, 4 * HOUR),
    after: allSev(null),
    mode: 'sliding',
    anchor: 'declared',
    until: 'resolved',
    warnBefore: 10 * MIN,
    satisfiedBy: { categories: ['comms'], escalationKinds: [] },
    action: { skill: 'status-update', label: 'Draft it' },
  },
  {
    id: 'leadership-update',
    label: 'Leadership update',
    description: 'Email leadership: business impact, what is being done, when they will hear next.',
    kind: 'recurring',
    every: sev(2 * HOUR, 4 * HOUR, null, null),
    after: allSev(null),
    mode: 'sliding',
    anchor: 'declared',
    until: 'resolved',
    warnBefore: 15 * MIN,
    // A comms note that mentions leadership, not any note that does
    // ("waiting on leadership approval" is not an update sent).
    satisfiedBy: {
      categories: ['comms'],
      escalationKinds: ['management'],
      match: '\\b(leadership|executives?)\\b',
    },
  },
  {
    id: 'mgmt-escalation',
    label: 'Escalate to management',
    description: 'Not mitigated yet: escalate to management and log it with Escalate.',
    kind: 'once',
    every: allSev(null),
    after: sev(HOUR, 2 * HOUR, null, null),
    mode: 'sliding',
    anchor: 'declared',
    until: 'mitigated',
    warnBefore: 15 * MIN,
    satisfiedBy: { categories: [], escalationKinds: ['management'] },
  },
];

/** Built-ins with the site's changes applied, then the site's own rules. */
export function resolveMilestoneRules(
  options: readonly MilestoneRuleOption[] = [],
): MilestoneRule[] {
  const byId = new Map(options.map((o) => [o.id, o]));
  const merge = (base: MilestoneRule, o?: MilestoneRuleOption): MilestoneRule => {
    if (!o) return base;
    const r: MilestoneRule = {
      ...base,
      ...(o.label ? { label: o.label } : {}),
      ...(o.description ? { description: o.description } : {}),
      ...(o.kind ? { kind: o.kind } : {}),
      ...(o.mode ? { mode: o.mode } : {}),
      ...(o.anchor ? { anchor: o.anchor } : {}),
      ...(o.until ? { until: o.until } : {}),
      every: perSev(base.every, o.every),
      after: perSev(base.after, o.after),
      warnBefore: parseDur(o.warnBefore) ?? base.warnBefore,
    };
    if (o.satisfiedBy) {
      r.satisfiedBy = {
        categories: o.satisfiedBy.categories ?? base.satisfiedBy.categories,
        escalationKinds: o.satisfiedBy.escalationKinds ?? base.satisfiedBy.escalationKinds,
        ...('match' in o.satisfiedBy
          ? o.satisfiedBy.match
            ? { match: o.satisfiedBy.match }
            : {}
          : base.satisfiedBy.match
            ? { match: base.satisfiedBy.match }
            : {}),
      };
    }
    if (o.action) r.action = { ...o.action };
    return r;
  };
  const out = BUILTIN_MILESTONE_RULES.filter((r) => byId.get(r.id)?.enabled !== false).map((r) =>
    merge(r, byId.get(r.id)),
  );
  for (const o of options) {
    if (o.enabled === false || BUILTIN_MILESTONE_RULES.some((r) => r.id === o.id)) continue;
    if (!o.label) continue;
    out.push(
      merge(
        {
          id: o.id,
          label: o.label,
          description: '',
          kind: 'recurring',
          every: allSev(null),
          after: allSev(null),
          mode: 'sliding',
          anchor: 'declared',
          until: 'resolved',
          warnBefore: 10 * MIN,
          satisfiedBy: { categories: [], escalationKinds: [] },
        },
        o,
      ),
    );
  }
  return out;
}

/**
 * Rules copied onto the incident when it was declared. Open incidents from
 * before milestones existed get the site's rules copied on when next seen
 * (IncidentWatcher); closed ones had none, so none are reported.
 */
export const milestoneRulesOf = (inc: Incident): MilestoneRule[] => inc.milestoneRules ?? [];

/** Shorthand: the incident's own schedule. */
export const incidentSchedule = (inc: Incident, now = Date.now()): MilestoneDue[] =>
  scheduleOf(inc, milestoneRulesOf(inc), now);

/** True when the rule asks for anything at some severity. */
const everRequired = (r: MilestoneRule) =>
  SEVERITIES.some((s) => (r.kind === 'once' ? r.after[s] : r.every[s]) != null);

/** Does this rule apply at this severity? */
export const appliesAt = (r: MilestoneRule, s: Severity) =>
  (r.kind === 'once' ? r.after[s] : r.every[s]) != null;

// ---------- Severity over time ----------

const SEV_CHANGE = /^Severity changed from (SEV[1-4]) to (SEV[1-4])\./;

interface SevChange {
  at: number;
  from: Severity;
  to: Severity;
}

function severityChanges(inc: Incident): SevChange[] {
  const out: SevChange[] = [];
  for (const e of sortedEntries(inc)) {
    if (e.source !== 'system' || e.struck) continue;
    const m = SEV_CHANGE.exec(e.text);
    if (m) out.push({ at: e.at, from: m[1] as Severity, to: m[2] as Severity });
  }
  return out;
}

// ---------- Schedule ----------

interface Completion {
  legacyNoText?: boolean;
  /** When it was recorded (`recordedAt`), not the time the entry claims. */
  at: number;
  backdated?: boolean;
  waived: boolean;
  entryId?: string;
  escalationId?: string;
  by?: string;
  reason?: string;
}

/** Rules that ask for a status text to be sent (a comms note counts): "done" needs that text. */
export const needsSentText = (rule: Pick<MilestoneRule, 'satisfiedBy'>): boolean =>
  rule.satisfiedBy.categories.includes('comms');

/** A note about a send that has not happened ("will post soon", "going to email leadership"). */
const PROMISE =
  /\b(?:will|won'?t|going to|about to|gonna|to be|plan(?:s|ning)? to|need(?:s)? to|should|shall)\s+(?:\w+\s+){0,3}?(?:post(?:ed)?|send|sent|email(?:ed)?|publish(?:ed)?|update|share|notify|announce)\b|\b(?:post|send|email|update)(?:ing)?\s+(?:\w+\s+){0,2}?(?:soon|shortly|later|in \d+)\b|\bwill follow\b/i;

/** "will be updated", "to be notified", "going to be posted": a send in the future passive. */
const FUTURE_PASSIVE =
  /\b(?:will|to be|going to)\s+(?:\w+\s+){0,3}?(?:posted|sent|emailed|published|notified|shared|updated|informed|messaged|paged|broadcast)\b/i;

/** Negation or a future marker: a clause with one of these did not send anything. */
const NOT_NOW = /\b(?:not|no|yet|will|to be|going to|shortly|soon)\b|n't/i;

/** A past-tense send verb: something was sent, whatever else the note promises. */
const SENT =
  /\b(?:posted|sent|emailed|published|notified|shared|updated|informed|messaged|paged|broadcast)\b/i;

/** The words just before the first send verb: "Update not sent", "haven't emailed", "will be updated". */
const lead = (c: string): string | undefined => {
  const m = SENT.exec(c);
  if (!m) return undefined;
  return c.slice(0, m.index).trim().split(/\s+/).slice(-3).join(' ');
};

/** Something was sent (a clause with a past-tense send verb, not negated or future before it). */
const hasSentClause = (t: string): boolean =>
  t.split(/[.!?;:()\n,]+|\s[-\u2013]\s|\sand\s/i).some((c) => {
    const before = lead(c);
    return before !== undefined && !NOT_NOW.test(before) && !PROMISE.test(c);
  });

/** Nothing was sent: every sentence only says something is coming (or was not sent). */
const onlyPromises = (t: string): boolean => {
  if (hasSentClause(t)) return false;
  const parts = t
    .split(/[.!?;\n]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  return (
    parts.length > 0 &&
    parts.every((x) => PROMISE.test(x) || FUTURE_PASSIVE.test(x) || lead(x) !== undefined)
  );
};

const recordedOf = (e: { at: number; recordedAt?: number }) => e.recordedAt ?? e.at;

function completionsFor(
  inc: Incident,
  rule: MilestoneRule,
): { comps: Completion[]; textless: boolean } {
  let re: RegExp | undefined;
  try {
    re = rule.satisfiedBy.match ? new RegExp(rule.satisfiedBy.match, 'i') : undefined;
  } catch {
    re = undefined;
  }
  const out: Completion[] = [];
  const text = needsSentText(rule);
  let textless = false;
  for (const e of inc.entries) {
    if (e.struck) continue;
    const base = {
      at: recordedOf(e),
      ...(isBackfilled({ at: e.at, recordedAt: recordedOf(e) }) ? { backdated: true } : {}),
    };
    if (e.milestone) {
      if (e.milestone.ruleId !== rule.id) continue;
      // "Done" on a comms rule counts only with the text that was sent.
      const legacy = e.milestone.legacyNoText === true;
      if (e.milestone.action === 'done' && text && !e.detail?.trim() && !legacy) {
        textless = true;
        continue;
      }
      out.push({
        ...base,
        ...(legacy && e.milestone.action === 'done' && text && !e.detail?.trim()
          ? { legacyNoText: true }
          : {}),
        waived: e.milestone.action === 'waived',
        entryId: e.id,
        by: e.actor,
        ...(e.milestone.reason ? { reason: e.milestone.reason } : {}),
      });
      continue;
    }
    // Only what a responder wrote counts: the plugin's own entries and agent
    // answers (e.g. a drafted update) are not a sent update. With both
    // categories and a match, the entry needs both.
    // Notes written inside a procedure (output, improvement ideas) are not updates either.
    if (e.source !== 'human' || e.annotation) continue;
    const cats = rule.satisfiedBy.categories;
    if (!cats.length && !re) continue;
    if ((!cats.length || cats.includes(e.category)) && (!re || re.test(e.text))) {
      // A human comms entry is its own sent text, unless it only says one is coming.
      if (text && !e.detail?.trim() && onlyPromises(e.text)) continue;
      out.push({ ...base, waived: false, entryId: e.id, by: e.actor });
    }
  }
  for (const x of escalationsOf(inc)) {
    if (rule.satisfiedBy.escalationKinds.includes(x.kind)) {
      // The time it was logged, not the time typed (older ones have none: as before).
      const rec = x.recordedAt ?? x.escalatedAt;
      out.push({
        at: rec,
        ...(isBackfilled({ at: x.escalatedAt, recordedAt: rec }) ? { backdated: true } : {}),
        waived: false,
        escalationId: x.id,
        by: x.by,
      });
    }
  }
  return { comps: out.sort((a, b) => a.at - b.at), textless };
}

interface Ctx {
  anchor: number;
  /** Rules adopted mid-incident: nothing before this is owed late. */
  adoptedAt?: number;
  /** End of the period the rule covers: closed, `until` reached, or now. */
  horizon: number;
  /** Still running: occurrences can be due-soon/overdue/upcoming. */
  open: boolean;
  untilAt?: number;
  now: number;
  changes: SevChange[];
  sevAt: (t: number) => Severity;
  comps: Completion[];
}

const warnFor = (rule: MilestoneRule, period: number) => Math.min(rule.warnBefore, period / 2);

function liveState(rule: MilestoneRule, due: number, period: number, now: number): DueState {
  if (now > due) return 'overdue';
  if (now >= due - warnFor(rule, period)) return 'due-soon';
  return 'upcoming';
}

function met(c: Completion, due: number): Partial<MilestoneDue> & { state: DueState } {
  return {
    state: c.waived ? 'waived' : c.at <= due ? 'done' : 'late',
    doneAt: c.at,
    ...(c.backdated ? { backdated: true } : {}),
    ...(c.legacyNoText ? { legacyNoText: true } : {}),
    ...(c.entryId ? { entryId: c.entryId } : {}),
    ...(c.escalationId ? { escalationId: c.escalationId } : {}),
    ...(c.by ? { by: c.by } : {}),
    ...(c.reason ? { reason: c.reason } : {}),
  };
}

function recurring(rule: MilestoneRule, ctx: Ctx): Omit<MilestoneDue, 'ruleId' | 'label' | 'n'>[] {
  const out: Omit<MilestoneDue, 'ruleId' | 'label' | 'n'>[] = [];
  const { comps } = ctx;
  let ci = 0;
  let start = ctx.anchor;
  let first = true;
  let prevDue = -Infinity;

  for (let guard = 0; guard < MAX_OCCURRENCES && out.length < MAX_OCCURRENCES; guard++) {
    const s0 = ctx.sevAt(start);
    let per = rule.every[s0];
    if (per == null) {
      // Not required at this severity: wait for a change to one where it is.
      const next = ctx.changes.find((c) => c.at > start && rule.every[c.to] != null);
      if (!next || next.at >= ctx.horizon) break;
      start = next.at;
      first = true;
      continue;
    }
    let due: number;
    if (rule.mode === 'fixed' && !first) due = prevDue + per;
    else due = start + (first ? (rule.after[s0] ?? per) : per);

    // A severity change inside the window changes the period (sliding only;
    // fixed slots are a contract and keep their clock).
    let stopAt: number | undefined;
    for (const c of ctx.changes) {
      if (c.at <= start || c.at >= due) continue;
      const p = rule.every[c.to];
      if (p == null) {
        stopAt = c.at;
        break;
      }
      if (rule.mode === 'sliding') {
        per = p;
        due = Math.max(start + p, c.at + warnFor(rule, p));
      }
    }

    // Completions before this window don't count for it.
    while (ci < comps.length && comps[ci]!.at < start) ci++;
    const limit = Math.min(stopAt ?? Infinity, ctx.horizon);
    const c = comps[ci];

    if (rule.mode === 'fixed') {
      const nextDue = due + per;
      if (c && c.at <= limit && c.at <= nextDue) {
        out.push({ dueAt: due, ...met(c, due) });
        ci++;
      } else if (stopAt !== undefined && stopAt <= due) {
        // Severity dropped before it was due: no longer owed.
        start = stopAt;
        first = true;
        continue;
      } else if (ctx.horizon >= nextDue || (!ctx.open && ctx.horizon > due)) {
        out.push({ dueAt: due, state: 'missed' });
      } else if (ctx.open) {
        out.push({ dueAt: due, state: liveState(rule, due, per, ctx.now) });
        break;
      } else break;
      if (stopAt !== undefined) {
        start = stopAt;
        first = true;
        continue;
      }
      prevDue = due;
      start = due;
      first = false;
      if (!ctx.open && due >= ctx.horizon) break;
      continue;
    }

    // Sliding: the next one is due a period after the last.
    if (c && c.at <= limit) {
      while (c.at > due + per && out.length < MAX_OCCURRENCES) {
        out.push({ dueAt: due, state: 'missed' });
        due += per;
      }
      out.push({ dueAt: due, ...met(c, due) });
      ci++;
      start = c.at;
      first = false;
      continue;
    }
    if (stopAt !== undefined) {
      while (stopAt > due + per && out.length < MAX_OCCURRENCES) {
        out.push({ dueAt: due, state: 'missed' });
        due += per;
      }
      if (stopAt > due) out.push({ dueAt: due, state: 'missed' });
      start = stopAt;
      first = true;
      continue;
    }
    const end = ctx.open ? ctx.now : ctx.horizon;
    while (end > due + per && out.length < MAX_OCCURRENCES) {
      out.push({ dueAt: due, state: 'missed' });
      due += per;
    }
    if (ctx.open) out.push({ dueAt: due, state: liveState(rule, due, per, ctx.now) });
    else if (ctx.horizon > due) out.push({ dueAt: due, state: 'missed' });
    break;
  }
  return out;
}

function once(rule: MilestoneRule, ctx: Ctx): Omit<MilestoneDue, 'ruleId' | 'label' | 'n'>[] {
  // Spans of severity from the anchor on; the deadline is the earliest one any
  // severity in force imposed (raising SEV1 mid-way brings it forward, and
  // lowering it afterwards doesn't erase a deadline already passed).
  const end = ctx.open ? ctx.now : ctx.horizon;
  const spans: { sev: Severity; start: number; end: number }[] = [];
  let cur = ctx.sevAt(ctx.anchor);
  let from = ctx.anchor;
  for (const c of ctx.changes) {
    if (c.at <= ctx.anchor) continue;
    if (c.at >= end) break;
    spans.push({ sev: cur, start: from, end: c.at });
    cur = c.to;
    from = c.at;
  }
  spans.push({ sev: cur, start: from, end: Infinity });
  let due: number | undefined;
  for (const sp of spans) {
    const a = rule.after[sp.sev];
    if (a == null) continue;
    const d = Math.max(ctx.anchor + a, sp.start);
    if (d < sp.end && (due === undefined || d < due)) due = d;
  }
  if (due === undefined) return [];
  // Adopted after the deadline: still owed, but due soon from adoption rather
  // than missed before anyone was told.
  if (ctx.adoptedAt !== undefined) {
    const a = rule.after[ctx.sevAt(ctx.adoptedAt)] ?? HOUR;
    due = Math.max(due, ctx.adoptedAt + warnFor(rule, a));
  }
  // Met any time before it stopped being owed (an escalation logged before
  // the incident was declared counts too).
  const c = ctx.comps.find((x) => x.at <= ctx.horizon);
  if (c) return [{ dueAt: due, ...met(c, due) }];
  if (ctx.untilAt !== undefined && ctx.untilAt <= due) return [{ dueAt: due, state: 'not-needed' }];
  if (!ctx.open) return [{ dueAt: due, state: ctx.horizon > due ? 'missed' : 'not-needed' }];
  return [
    { dueAt: due, state: liveState(rule, due, rule.after[ctx.sevAt(ctx.now)] ?? HOUR, ctx.now) },
  ];
}

/** Every occurrence of every rule, due time order. */
export function scheduleOf(
  inc: Incident,
  rules: readonly MilestoneRule[],
  now = Date.now(),
): MilestoneDue[] {
  const changes = severityChanges(inc);
  const initial = changes[0]?.from ?? inc.severity;
  const sevAt = (t: number): Severity => {
    let s = initial;
    for (const c of changes) if (c.at <= t) s = c.to;
    return s;
  };
  const m = inc.milestones;
  const t = inc.closedAt ?? now;
  const out: MilestoneDue[] = [];
  for (const rule of rules) {
    if (!everRequired(rule)) continue;
    const ruleAnchor = m[rule.anchor] ?? m.declared ?? inc.createdAt;
    const adoptedAt = inc.milestoneRulesAdoptedAt;
    // Recurring ones count from adoption; once-deadlines keep the real anchor
    // (and are clamped in once()).
    const anchor =
      rule.kind === 'recurring' && adoptedAt !== undefined
        ? Math.max(ruleAnchor, adoptedAt)
        : ruleAnchor;
    const untilAt = rule.until === 'mitigated' ? (m.mitigated ?? m.resolved) : m.resolved;
    const horizon = Math.min(t, untilAt ?? Infinity);
    const { comps, textless } = completionsFor(inc, rule);
    const ctx: Ctx = {
      anchor,
      ...(adoptedAt !== undefined ? { adoptedAt } : {}),
      horizon,
      open: !inc.closedAt && untilAt === undefined,
      ...(untilAt !== undefined ? { untilAt } : {}),
      now,
      changes,
      sevAt,
      comps,
    };
    const occ = rule.kind === 'once' ? once(rule, ctx) : recurring(rule, ctx);
    occ.forEach((o, i) =>
      out.push({
        ruleId: rule.id,
        label: rule.label,
        n: i + 1,
        ...o,
        ...(textless && !o.doneAt && o.state !== 'not-needed'
          ? { note: 'Marked done without the sent text. Attach it to count.' }
          : {}),
      }),
    );
  }
  return out.sort((a, b) => a.dueAt - b.dueAt || a.label.localeCompare(b.label));
}

export interface Attention {
  overdue: MilestoneDue[];
  dueSoon: MilestoneDue[];
  /** The next one not yet due (due-soon or upcoming). */
  next?: MilestoneDue;
  /** Upcoming per rule. */
  upcoming: MilestoneDue[];
}

export function attention(schedule: readonly MilestoneDue[]): Attention {
  const overdue = schedule.filter((d) => d.state === 'overdue');
  const dueSoon = schedule.filter((d) => d.state === 'due-soon');
  const upcoming = schedule.filter((d) => d.state === 'upcoming');
  const next = [...dueSoon, ...upcoming].sort((a, b) => a.dueAt - b.dueAt)[0];
  return { overdue, dueSoon, upcoming, ...(next ? { next } : {}) };
}

export interface Adherence {
  rule: MilestoneRule;
  /** Owed so far (met, late, missed, skipped, or overdue now). */
  owed: number;
  onTime: number;
  late: number;
  missed: number;
  waived: number;
  overdue: number;
}

export function adherence(
  rules: readonly MilestoneRule[],
  schedule: readonly MilestoneDue[],
): Adherence[] {
  return rules.filter(everRequired).map((rule) => {
    const mine = schedule.filter((d) => d.ruleId === rule.id);
    const n = (s: DueState) => mine.filter((d) => d.state === s).length;
    const a = {
      rule,
      onTime: n('done'),
      late: n('late'),
      missed: n('missed'),
      waived: n('waived'),
      overdue: n('overdue'),
    };
    return { ...a, owed: a.onTime + a.late + a.missed + a.waived + a.overdue };
  });
}

// ---------- Text ----------

export const DUE_STATE_LABEL: Record<DueState, string> = {
  done: 'On time',
  late: 'Late',
  missed: 'Missed',
  waived: 'Skipped',
  'due-soon': 'Due soon',
  overdue: 'Overdue',
  upcoming: 'Upcoming',
  'not-needed': 'Not needed',
};

/** "every 30 min" / "1 h after declared" at this severity, or "not required at SEV3". */
export function cadenceText(rule: MilestoneRule, s: Severity): string {
  if (rule.kind === 'once') {
    const a = rule.after[s];
    if (a == null) return `not required at ${s}`;
    const anchor = rule.anchor === 'impactStart' ? 'impact started' : rule.anchor;
    return `within ${formatDuration(a)} of ${anchor}, unless ${rule.until} first`;
  }
  const e = rule.every[s];
  if (e == null) return `not required at ${s}`;
  return rule.mode === 'fixed'
    ? `every ${formatDuration(e)} on the clock from ${rule.anchor}`
    : `every ${formatDuration(e)} after the last one`;
}

/** What counts as done, in words. */
export function satisfiedText(rule: MilestoneRule): string {
  const parts: string[] = [];
  const cats = rule.satisfiedBy.categories;
  const match = rule.satisfiedBy.match;
  if (cats.length && match) parts.push(`a ${cats.join(' or ')} note matching /${match}/`);
  else if (cats.length) parts.push(`a ${cats.join(' or ')} note`);
  else if (match) parts.push(`a note matching /${match}/`);
  const kinds = rule.satisfiedBy.escalationKinds;
  if (kinds.length) parts.push(`a ${kinds.join(' or ')} escalation`);
  parts.push('Mark done');
  return parts.join(', or ');
}

/** "Milestone rules adopted at 16:00Z, 2 h after declared; earlier time not counted." */
export function adoptionText(inc: Incident): string | undefined {
  const at = inc.milestoneRulesAdoptedAt;
  if (at === undefined) return undefined;
  const declared = inc.milestones.declared ?? inc.createdAt;
  return `Milestone rules adopted at ${utcTime(at)}, ${formatDuration(Math.max(0, at - declared))} after declared; earlier time not counted.`;
}

/** "due 14:30Z, in 12 min" / "12 min overdue (due 14:30Z)". */
export function dueText(d: MilestoneDue, now: number): string {
  if (d.state === 'overdue')
    return `${formatDuration(now - d.dueAt)} overdue (due ${utcTime(d.dueAt)})`;
  if (d.state === 'due-soon' || d.state === 'upcoming')
    return `due ${utcTime(d.dueAt)}, in ${formatDuration(Math.max(0, d.dueAt - now))}`;
  if (d.state === 'late' && d.doneAt !== undefined)
    return `due ${utcTime(d.dueAt)}, done ${formatDuration(d.doneAt - d.dueAt)} late`;
  return `due ${utcTime(d.dueAt)}`;
}

/** One line for the agent prompt: what is overdue and what is next. */
export function milestoneContextLine(schedule: readonly MilestoneDue[], now: number): string {
  const a = attention(schedule);
  const parts = [
    ...a.overdue.map((d) => `${d.label} overdue by ${formatDuration(now - d.dueAt)}`),
    ...a.dueSoon.map((d) => `${d.label} due ${utcTime(d.dueAt)}`),
  ];
  const nextUp = a.upcoming
    .slice(0, 2)
    .map((d) => `next ${d.label.toLowerCase()} ${utcTime(d.dueAt)}`);
  return [...parts, ...nextUp].join('; ');
}

/** 'escalation' / 'escalate' / 'escalated' → 'escalat'. */
const stem = (w: string) => w.replace(/(ions?|ing|ed|es|e|s)$/, '');

/** Does a typed word name this label word? */
function wordMatches(typed: string, name: string, shortOk: boolean): boolean {
  if (!typed) return false;
  if (typed === name) return true;
  const st = stem(typed);
  if (st.length >= 3 && st === stem(name)) return true;
  return shortOk && name.startsWith(typed);
}

/**
 * `/done status update posted to #ops` → the rule whose label (or id) the
 * leading words name, and the rest as a note. The first word may be shortened
 * ("lead") or another form of the word ("escalation" for "Escalate"); later
 * words must be whole (or another form), except the last word typed, so a note
 * such as "up next 15:00" keeps its first word.
 */
export function findRule(
  rules: readonly MilestoneRule[],
  input: string,
): { rule: MilestoneRule; rest: string } | undefined {
  const words = input.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return undefined;
  const typed = words.map((w) => w.toLowerCase().replace(/[:,.;]+$/, ''));
  let best: { rule: MilestoneRule; k: number } | undefined;
  for (const rule of rules) {
    for (const names of [rule.label.toLowerCase().split(/[\s-]+/), rule.id.split('-')]) {
      let k = 0;
      while (
        k < typed.length &&
        k < names.length &&
        wordMatches(typed[k]!, names[k]!, k === 0 || k === typed.length - 1)
      )
        k++;
      if (k && (!best || k > best.k)) best = { rule, k };
    }
    if (typed[0] === rule.id && (!best || best.k < 1)) best = { rule, k: 1 };
  }
  if (!best) return undefined;
  return { rule: best.rule, rest: words.slice(best.k).join(' ') };
}
