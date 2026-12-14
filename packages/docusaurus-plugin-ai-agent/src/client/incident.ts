/**
 * Incident mode: one record per outage, kept while you work it and turned
 * into an after-action report (AAR) when it is over.
 *
 * Two streams go into one timeline, all times stored as epoch ms and shown in UTC:
 *  - human notes: what you saw, tried, decided and told people, by category;
 *  - system entries: written by the plugin (declared, severity/role/milestone
 *    changes, runbooks opened, procedure steps ticked, questions put to the agent).
 *
 * Entries are never deleted. Edits keep the earlier text; "strike" marks an
 * entry as wrong but keeps it, so the timeline stays an honest record.
 *
 * Storage (always localStorage, scoped to the site by siteStorage, never
 * deleted automatically, open or closed: a closed incident is the record):
 *   ai-agent:incident:<id>     one incident, so two tabs never overwrite each other
 *   ai-agent:activeIncident    the incident this browser is in "incident mode" for
 * An incident that cannot be read is quarantined, never deleted.
 * Pure functions + a thin Storage wrapper: no React, easy to test.
 */
import { isHttpUrl } from './urls.js';
import { maskSecrets } from './redact.js';
import { revisionOf } from './revision.js';
import type { DocRevision } from '../shared/types.js';
import type { MilestoneRule } from './milestoneRules.js';
import { readRecord, stamp, versionOf, type Versioned } from './siteStorage.js';

/** Stored schema version of an incident. Bump it, and add a fixture, when a field is added. */
/** 2: entries gain `strikes` (strike/restore history, plan A8). 3: agent entries gain `citedUrls`/`indexVersion`; pages and notes gain `revision` (plan E1). */
/**
 * v4 (plan D): unconfirmed times, audit entries, kept closures. A version bump
 * always lands with its load migration (`migrateIncidentV4`, run on every read).
 */
export const INCIDENT_VERSION = 4;

export type Severity = 'SEV1' | 'SEV2' | 'SEV3' | 'SEV4';
export const SEVERITIES: readonly Severity[] = ['SEV1', 'SEV2', 'SEV3', 'SEV4'];

export type Category =
  'detection' | 'triage' | 'mitigation' | 'escalation' | 'comms' | 'resolution' | 'note';
export const CATEGORIES: readonly Category[] = [
  'detection',
  'triage',
  'mitigation',
  'escalation',
  'comms',
  'resolution',
  'note',
];
export const CATEGORY_LABEL: Record<Category, string> = {
  detection: 'Detection',
  triage: 'Triage',
  mitigation: 'Mitigation',
  escalation: 'Escalation',
  comms: 'Comms',
  resolution: 'Resolution',
  note: 'Note',
};

/** human = typed by a responder; system = written by the plugin; agent = a question to the docs agent and its answer. */
export type EntrySource = 'human' | 'system' | 'agent';

export interface TimelineEntry {
  id: string;
  /** When it happened (may be earlier than recordedAt for backfilled notes). */
  at: number;
  /** When it was written down. */
  recordedAt: number;
  actor: string;
  category: Category;
  source: EntrySource;
  text: string;
  /** Pasted command output / logs, or the agent's answer. Shown as a block. */
  detail?: string;
  /** Page this entry is about (runbook opened, step ticked, answer source). */
  link?: { url: string; title: string };
  /** Earlier versions, oldest first. */
  revisions?: { at: number; actor: string; text: string }[];
  /** Marked wrong. Kept in the record, left out of the report. */
  struck?: { at: number; actor: string; reason?: string };
  /**
   * Every strike and restore, oldest first (v2). `struck` is the current state.
   * Entries struck before v2 have only `struck`; see `strikeHistory()`.
   */
  strikes?: StrikeEvent[];
  /** Team room persona that answered (agent entries only). */
  persona?: { id: string; name: string };
  /** Agent entries (v3): doc URLs the answer linked to or its tools read, and the index it used. */
  citedUrls?: string[];
  indexVersion?: string;
  /** Marks an incident milestone (rule) done or skipped. Strike the entry to undo. */
  milestone?: MilestoneMark;
  /** A note or command output pinned to a place in a procedure page (see annotations.ts). */
  annotation?: EntryAnnotation;
  /** Audit trail (v4): the field this entry records a change to, with old and new values. */
  change?: EntryChange;
  /**
   * Minutes east of UTC where the entry was written (v4): UTC+2 is 120, UTC-5 is -300.
   * This is the negation of `Date.getTimezoneOffset()`, which counts minutes west.
   */
  utcOffsetMinutes?: number;
}

/** Fields an audit entry may record a change to (v4). */
export type ChangeField =
  | 'services'
  | 'impact'
  | 'workItemId'
  | 'severity'
  | 'roles.ic'
  | `roles.${string}`
  | 'action.removed'
  | 'reopen'
  | 'review.draft'
  | 'review.signoff'
  | `itsm.${string}`
  | 'handover';

/** A review draft is logged as its length and a short hash, never its text (v4). */
export interface TextDigest {
  len: number;
  sha: string;
}

export type ChangeValue = string | number | null | TextDigest;

export interface EntryChange {
  field: ChangeField;
  old?: ChangeValue;
  new?: ChangeValue;
  reason?: string;
}

/** Longest old or new value kept on a change entry. */
export const MAX_CHANGE_VALUE = 2000;

/** The change with `old` and `new` clipped to MAX_CHANGE_VALUE characters. */
export function clipChange(c: EntryChange): EntryChange {
  const cut = (v: ChangeValue | undefined) =>
    typeof v === 'string' && v.length > MAX_CHANGE_VALUE
      ? v.slice(0, MAX_CHANGE_VALUE - 1) + '…'
      : v;
  const out: EntryChange = { ...c };
  if ('old' in c) out.old = cut(c.old);
  if ('new' in c) out.new = cut(c.new);
  return out;
}

/** Where in a docs page a timeline entry was written (inline procedure notes). */
export interface EntryAnnotation {
  kind: 'output' | 'note' | 'improvement';
  pageUrl: string;
  pageTitle: string;
  /** Text of the code block the output belongs to. */
  command?: string;
  anchor: { headingId?: string; blockIndex?: number; blockHash?: string };
  /** Step number within its procedure, and the procedure. */
  stepN?: number;
  procedureUrl?: string;
  procedureTitle?: string;
  /** Improvement sent to the process owner. */
  sentAt?: number;
  /** The doc revision the note was written against (v3). */
  revision?: DocRevision;
}

export interface MilestoneMark {
  ruleId: string;
  action: 'done' | 'waived';
  reason?: string;
  /** Set by the v4 migration on a "done" mark made before the sent text was required (it still counts, flagged). */
  legacyNoText?: boolean;
}

export type Milestone = 'impactStart' | 'detected' | 'declared' | 'mitigated' | 'resolved';
export const MILESTONES: readonly Milestone[] = [
  'impactStart',
  'detected',
  'declared',
  'mitigated',
  'resolved',
];
export const MILESTONE_LABEL: Record<Milestone, string> = {
  impactStart: 'Impact started',
  detected: 'Detected',
  declared: 'Declared (acknowledged)',
  mitigated: 'Mitigated (contained)',
  resolved: 'Resolved',
};
const MILESTONE_CATEGORY: Record<Milestone, Category> = {
  impactStart: 'detection',
  detected: 'detection',
  declared: 'triage',
  mitigated: 'mitigation',
  resolved: 'resolution',
};

export type Role = 'ic' | 'tech' | 'comms';
export const ROLE_LABEL: Record<Role, string> = {
  ic: 'Incident commander',
  tech: 'Technical lead',
  comms: 'Communications lead',
};

export type Priority = 'P1' | 'P2' | 'P3';

export interface ActionItem {
  id: string;
  text: string;
  owner: string;
  /** YYYY-MM-DD */
  due?: string;
  priority: Priority;
  done: boolean;
  /** Azure DevOps work item tracking it, if any. */
  workItemId?: number;
  /** Page it is about, e.g. the procedure to update. */
  link?: { url: string; title: string };
  createdAt: number;
  /** Removed (v4): a tombstone, so a merge cannot bring it back. Hidden from the UI once the UI reads it. */
  removedAt?: number;
  removedBy?: string;
}

export interface Review {
  /** The narrative part of the AAR, markdown. Written by the AI, edited by people. */
  draft: string;
  draftedAt?: number;
  draftModel?: string;
  /** A person read the draft and signed it off. */
  reviewedAt?: number;
  reviewedBy?: string;
  /** Why the incident needs no follow-up actions (instead of adding some). */
  noActionsReason?: string;
  /** Who wrote the draft and who last edited it (v4), for the sign-off check. */
  draftedBy?: string;
  lastEditedBy?: string;
  lastEditedAt?: number;
  /** The signer is the drafter or last editor: why that is fine (v4). */
  signoffOverride?: { reason: string; by: string; at: number };
}

export type EscalationKind = 'vendor' | 'tier' | 'team' | 'management' | 'other';
export const ESCALATION_KINDS: readonly EscalationKind[] = [
  'vendor',
  'tier',
  'team',
  'management',
  'other',
];
export const ESCALATION_KIND_LABEL: Record<EscalationKind, string> = {
  vendor: 'Vendor support',
  tier: 'Next support tier',
  team: 'Another team',
  management: 'Management',
  other: 'Other',
};

/** A hand-off for help: to a vendor, the next tier, another team, or up the chain. */
export interface Escalation {
  id: string;
  kind: EscalationKind;
  /** Who, e.g. "VMware support", "Storage tier 3", "Network on-call". */
  to: string;
  /** Vendor case / ticket / page number. */
  reference?: string;
  /** Person or channel reached, e.g. "J. Smith, +1 555…", "#storage-oncall". */
  contact?: string;
  /** Why it was escalated, what was asked for. */
  reason: string;
  /** Vendor severity / priority as filed, e.g. "S1", "P2". */
  priority?: string;
  by: string;
  escalatedAt: number;
  /** When it was logged (escalatedAt may be typed earlier). Older escalations have none. */
  recordedAt?: number;
  /** They picked it up and started working it. */
  engagedAt?: number;
  /** Escalation ended (handed back, resolved, or no longer needed). */
  releasedAt?: number;
  outcome?: string;
}

export interface Incident extends Versioned {
  id: string;
  /** Human-friendly reference, e.g. INC-20261212-1432. */
  ref: string;
  title: string;
  severity: Severity;
  /** Affected services, hosts, LUNs, sites… free text. */
  services: string;
  /** Who/what is affected and how, in plain words. */
  impact: string;
  roles: Partial<Record<Role, string>>;
  milestones: Partial<Record<Milestone, number>>;
  /** Times nobody confirmed (v4): the old defaults, kept but not counted. */
  unconfirmedMilestones?: { impactStart?: number; detected?: number };
  entries: TimelineEntry[];
  actions: ActionItem[];
  /** Missing in records from before escalations existed; use escalationsOf(). */
  escalations?: Escalation[];
  review: Review;
  /** The agent chat used for this incident. */
  chatId?: string;
  /** Subject-matter expert set up for this incident in the team room. */
  specialist?: Specialist;
  /** Milestone rules in force when it was declared (missing in older records; use milestoneRulesOf()). */
  milestoneRules?: MilestoneRule[];
  /**
   * Set when an open incident from before milestones existed got the site's
   * rules: recurring milestones count from here, not from declared.
   */
  milestoneRulesAdoptedAt?: number;
  workItemId?: number;
  /** Docs pages pinned to this incident (missing in older records; use pagesOf()). */
  pages?: IncidentPage[];
  createdAt: number;
  updatedAt: number;
  closedAt?: number;
  closedBy?: string;
  /** How it was closed (missing in older records; use closureOf()). */
  closure?: Closure;
  /** Closures replaced by a reopen, oldest first (v4). */
  previousClosures?: PreviousClosure[];
  /** Cross-references to the ITSM tool (v4). */
  itsm?: Itsm;
}

export interface Itsm {
  incident?: string;
  change?: string[];
  problem?: string;
  changeRelated?: 'yes' | 'no' | 'unknown';
}

/** A closure kept when the incident was reopened (v4). */
export interface PreviousClosure extends Closure {
  id: string;
  closedAt: number;
  closedBy: string;
  reopenedAt: number;
  reopenedBy: string;
}

/**
 * How an incident was closed:
 *  - complete: the review was done here (draft, sign-off, actions);
 *  - external: the review was held elsewhere (a wiki page, a problem ticket);
 *  - false-positive: there was no incident;
 *  - duplicate: another incident covers it.
 * False positives and duplicates are kept but left out of the trends.
 */
export type ClosureKind = 'complete' | 'external' | 'false-positive' | 'duplicate';
export const CLOSURE_KINDS: readonly ClosureKind[] = [
  'complete',
  'external',
  'false-positive',
  'duplicate',
];
export const CLOSURE_LABEL: Record<ClosureKind, string> = {
  complete: 'Full review here',
  external: 'Review done elsewhere',
  'false-positive': 'False positive',
  duplicate: 'Duplicate',
};

export interface Closure {
  kind: ClosureKind;
  /** Why it was a false positive (or any note on the closure). */
  reason?: string;
  /** Link to the review held elsewhere. */
  externalUrl?: string;
  /** Ticket / document id of the review held elsewhere. */
  externalRef?: string;
  /** Incident id this one duplicates. */
  duplicateOf?: string;
}

/** A docs page pinned to the incident (runbook used), for the Procedures tab and the AAR. */
export interface IncidentPage {
  url: string;
  title: string;
  kind: PageKind;
  pinnedAt: number;
  pinnedBy: string;
  /** The doc revision when it was pinned (v3). */
  revision?: DocRevision;
}
export type PageKind = 'procedure' | 'procedure step' | 'page';

/** Team room subject-matter expert, briefed by the model from the incident (editable). */
export interface Specialist {
  name: string;
  focus: string;
  brief: string;
  at: number;
  by: string;
  /** 'model' when drafted by the LLM, else the person who last edited it. */
  source: 'model' | 'human';
}

export const MAX_BRIEF = 2000;

export function setSpecialist(
  inc: Incident,
  s: Omit<Specialist, 'at'> | undefined,
  now = Date.now(),
): Incident {
  if (!s) {
    const { specialist: _, ...rest } = inc;
    return { ...rest, updatedAt: now };
  }
  return {
    ...inc,
    specialist: {
      name: clip(s.name.trim(), 60) || 'Subject-matter expert',
      focus: clip(s.focus.trim(), 300),
      brief: clip(s.brief.trim(), MAX_BRIEF),
      by: s.by.trim() || 'Unknown',
      source: s.source,
      at: now,
    },
    updatedAt: now,
  };
}

export type Status = 'active' | 'mitigated' | 'resolved' | 'closed';
export const STATUS_LABEL: Record<Status, string> = {
  active: 'Active',
  mitigated: 'Mitigated',
  resolved: 'Resolved, review pending',
  closed: 'Closed',
};

export const INCIDENT_PREFIX = 'ai-agent:incident:';
export const ACTIVE_INCIDENT_KEY = 'ai-agent:activeIncident';
export const ACTOR_KEY = 'ai-agent:actor';
export const MAX_TEXT = 4000;
export const MAX_DETAIL = 20_000;
/** Agent answers kept in the timeline (the chat itself is trimmed and expires). */
export const MAX_AGENT_ANSWER = 6000;
const DAY = 86_400_000;

let seq = 0;
export const newId = () =>
  `${Date.now().toString(36)}-${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

// ---------- Time ----------

const pad = (n: number) => String(n).padStart(2, '0');

/** 2026-12-12 14:32:05Z */
export function utcStamp(t: number): string {
  const d = new Date(t);
  return (
    `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ` +
    `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}Z`
  );
}

/** 14:32:05Z */
export const utcClock = (t: number) => utcStamp(t).slice(11);
/** An entry written more than this long after it happened counts as backfilled (D2 and D7). */
export const BACKDATE_MS = 5 * 60_000;

/** Backfilled: written more than BACKDATE_MS after it happened. */
export const isBackfilled = (e: { at: number; recordedAt: number }) =>
  e.recordedAt - e.at > BACKDATE_MS;
/** 14:32Z */
export const utcTime = (t: number) => utcStamp(t).slice(11, 16) + 'Z';
/** 2026-12-12 */
export const utcDate = (t: number) => utcStamp(t).slice(0, 10);
/** 2026-12-12 14:32 (for UTC input fields) */
export const utcInput = (t: number) => utcStamp(t).slice(0, 16);

/**
 * Parse a UTC time typed by a responder: "2026-12-12 14:32", "2026-12-12T14:32:05Z",
 * or just "14:32" (taken as the most recent such time at or before `now`).
 */
export function parseUtc(input: string, now = Date.now()): number | undefined {
  const s = input.trim().replace(/z$/i, '');
  const full = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (full) {
    const [, y, mo, d, h, mi, se] = full.map((v) => (v === undefined ? undefined : Number(v)));
    const t = Date.UTC(y!, mo! - 1, d!, h!, mi!, se ?? 0);
    const back = new Date(t);
    // Reject impossible dates (Date.UTC rolls 31 Feb into March).
    if (back.getUTCMonth() !== mo! - 1 || back.getUTCDate() !== d! || h! > 23 || mi! > 59) {
      return undefined;
    }
    return t;
  }
  const time = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (time) {
    const [, h, mi, se] = time.map((v) => (v === undefined ? undefined : Number(v)));
    if (h! > 23 || mi! > 59 || (se ?? 0) > 59) return undefined;
    const d = new Date(now);
    let t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h!, mi!, se ?? 0);
    if (t > now + 60_000) t -= DAY;
    return t;
  }
  return undefined;
}

/** 1 h 05 min, 12 min, 40 s */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  if (h < 48) return rest ? `${h} h ${pad(rest)} min` : `${h} h`;
  const d = Math.floor(h / 24);
  return `${d} d ${h % 24} h`;
}

/** 01:02:03 elapsed clock for the navbar. */
export function formatClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  return `${h >= 100 ? h : pad(h)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

export function makeRef(t: number): string {
  const s = utcStamp(t);
  return `INC-${s.slice(0, 10).replace(/-/g, '')}-${s.slice(11, 13)}${s.slice(14, 16)}`;
}

// ---------- Derived state ----------

export const closureOf = (inc: Incident): Closure => inc.closure ?? { kind: 'complete' };

/** False positives and duplicates are kept but not counted in the mean times. */
export const countsInTrends = (inc: Incident): boolean => {
  const k = closureOf(inc).kind;
  return k === 'complete' || k === 'external';
};

/** "Closed (false positive)", "Resolved, review pending"… */
export function statusText(inc: Incident, all: Incident[] = []): string {
  const st = statusOf(inc);
  if (st !== 'closed') return STATUS_LABEL[st];
  const c = closureOf(inc);
  if (c.kind === 'false-positive') return 'Closed (false positive)';
  if (c.kind === 'external') return 'Closed (review held elsewhere)';
  if (c.kind === 'duplicate') {
    const other = all.find((i) => i.id === c.duplicateOf);
    return `Closed (duplicate${other ? ` of ${other.ref}` : ''})`;
  }
  return STATUS_LABEL.closed;
}

export function statusOf(inc: Incident): Status {
  if (inc.closedAt) return 'closed';
  if (inc.milestones.resolved) return 'resolved';
  if (inc.milestones.mitigated) return 'mitigated';
  return 'active';
}

/** Timeline in time order; ties keep the order they were written in. */
/** Timeline order: when it happened, then when it was written, then id (so merged copies agree). */
export const byTime = (a: TimelineEntry, b: TimelineEntry): number =>
  a.at - b.at || a.recordedAt - b.recordedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export function sortedEntries(inc: Incident): TimelineEntry[] {
  return [...inc.entries].sort(byTime);
}

export interface Metrics {
  /** Impact start → detected. */
  ttd?: number;
  /** Detected → declared/acknowledged. */
  tta?: number;
  /** Impact start → mitigated. */
  ttc?: number;
  /** Impact start → resolved. */
  ttr?: number;
}

/** The metrics, plus the ones that cannot be worked out because a time is unconfirmed. */
export type MetricsResult = Metrics & { unconfirmed: (keyof Metrics)[] };

export function metrics(inc: Incident): MetricsResult {
  const m = inc.milestones;
  const diff = (a?: number, b?: number) =>
    a !== undefined && b !== undefined && b >= a ? b - a : undefined;
  const unconfirmed: (keyof Metrics)[] = [];
  // An unset impact start or detected time is unconfirmed, never a default.
  if (m.impactStart === undefined || m.detected === undefined) unconfirmed.push('ttd');
  if (m.detected === undefined) unconfirmed.push('tta');
  if (m.impactStart === undefined) {
    if (m.mitigated !== undefined) unconfirmed.push('ttc');
    if (m.resolved !== undefined) unconfirmed.push('ttr');
  }
  return {
    ttd: diff(m.impactStart, m.detected),
    tta: diff(m.detected, m.declared),
    ttc: diff(m.impactStart, m.mitigated),
    ttr: diff(m.impactStart, m.resolved),
    unconfirmed,
  };
}

/** Is this time unset (so unconfirmed)? `legacy` is the old default kept in `unconfirmedMilestones`. */
export function unconfirmedTime(
  inc: Incident,
  k: 'impactStart' | 'detected',
): { unconfirmed: boolean; legacy?: number } {
  if (inc.milestones[k]) return { unconfirmed: false };
  const legacy = inc.unconfirmedMilestones?.[k];
  return { unconfirmed: true, ...(legacy ? { legacy } : {}) };
}

/** "unconfirmed" or "unconfirmed (legacy: 2026-12-01 09:00:00Z)" for an unset time. */
export function unconfirmedText(inc: Incident, k: 'impactStart' | 'detected'): string {
  const { legacy } = unconfirmedTime(inc, k);
  return legacy ? `unconfirmed (legacy: ${utcStamp(legacy)})` : 'unconfirmed';
}

export const METRIC_LABEL: Record<keyof Metrics, string> = {
  ttd: 'Time to detect (TTD)',
  tta: 'Time to acknowledge (TTA)',
  ttc: 'Time to contain / mitigate (TTC)',
  ttr: 'Time to resolve (TTR)',
};

/** Means across incidents (MTTD, MTTA, MTTC, MTTR), counting only those with the value. */
export function meanMetrics(incidents: Incident[]): Metrics & {
  count: Record<keyof Metrics, number>;
  /** Incidents left out of each mean because a time they depend on is unconfirmed. */
  unconfirmed: Record<keyof Metrics, number>;
} {
  const keys: (keyof Metrics)[] = ['ttd', 'tta', 'ttc', 'ttr'];
  const out: ReturnType<typeof meanMetrics> = {
    count: { ttd: 0, tta: 0, ttc: 0, ttr: 0 },
    unconfirmed: { ttd: 0, tta: 0, ttc: 0, ttr: 0 },
  };
  const all = incidents.map(metrics);
  for (const k of keys) {
    const vals = all.map((m) => m[k]).filter((v): v is number => v !== undefined);
    out.count[k] = vals.length;
    out.unconfirmed[k] = all.filter((m) => m.unconfirmed.includes(k)).length;
    if (vals.length) out[k] = vals.reduce((a, b) => a + b, 0) / vals.length;
  }
  return out;
}

/** Where in the incident page a close-out requirement is met. */
export type CheckWhere =
  'timeline' | 'aar-impact' | 'aar-draft' | 'aar-actions' | 'escalations' | 'aar-close' | 'itsm';

export interface CheckItem {
  id: string;
  label: string;
  done: boolean;
  where: CheckWhere;
}

/** Closure details being filled in (not yet stored). */
export type ClosureDraft = Partial<Closure> & { kind: ClosureKind };

/**
 * Everything closing needs for this kind of closure, met or not, in the order
 * to do it. `closure` carries the reason / link / duplicate typed so far.
 */
export function closeChecklist(
  inc: Incident,
  closure: ClosureDraft = { kind: 'complete' },
): CheckItem[] {
  const out: CheckItem[] = [];
  const add = (id: string, label: string, done: boolean, where: CheckWhere) =>
    out.push({ id, label, done, where });
  const resolved = () => {
    add('resolved', 'Mark the incident resolved.', Boolean(inc.milestones.resolved), 'timeline');
    add(
      'times',
      'Confirm when impact started and when it was detected.',
      Boolean(inc.milestones.impactStart && inc.milestones.detected),
      'timeline',
    );
  };
  switch (closure.kind) {
    case 'false-positive':
      add(
        'reason',
        'Say why it was a false positive.',
        Boolean(closure.reason?.trim()),
        'aar-close',
      );
      return out;
    case 'duplicate':
      add(
        'duplicate',
        'Choose the incident this one duplicates.',
        Boolean(closure.duplicateOf && closure.duplicateOf !== inc.id),
        'aar-close',
      );
      return out;
    case 'external':
      resolved();
      add(
        'external',
        'Link the review held elsewhere (an http(s) URL or a ticket id).',
        isHttpUrl(closure.externalUrl) || Boolean(closure.externalRef?.trim()),
        'aar-close',
      );
      return out;
    case 'complete': {
      resolved();
      add(
        'impact',
        'Describe the business / customer impact.',
        Boolean(inc.impact.trim()),
        'aar-impact',
      );
      const it = inc.itsm;
      add(
        'itsm',
        'Record the ITSM incident reference and whether a change was involved (with its reference when it was).',
        Boolean(
          it?.incident?.trim() &&
          it.changeRelated &&
          (it.changeRelated !== 'yes' || it.change?.some((c) => c.trim())),
        ),
        'itsm',
      );
      const drafted = Boolean(inc.review.draft.trim());
      add('draft', 'Write the review (or draft it with AI).', drafted, 'aar-draft');
      add(
        'signoff',
        'Have a person review and sign off the draft.',
        drafted && Boolean(inc.review.reviewedAt),
        'aar-draft',
      );
      add(
        'actions',
        'Add at least one follow-up action, or record why none is needed.',
        Boolean(liveActions(inc).length || inc.review.noActionsReason?.trim()),
        'aar-actions',
      );
      const unowned = liveActions(inc).filter((a) => !a.owner.trim() || !a.due).length;
      add(
        'owned',
        `Give every follow-up action an owner and a due date${unowned ? ` (${unowned} missing)` : ''}.`,
        !unowned,
        'aar-actions',
      );
      const open = escalationsOf(inc).filter((e) => !e.releasedAt).length;
      add(
        'escalations',
        open
          ? `Release ${open === 1 ? 'the open escalation' : `the ${open} open escalations`} (vendor cases / tickets) or record their outcome.`
          : 'Release open escalations (vendor cases / tickets) or record their outcome.',
        !open,
        'escalations',
      );
      return out;
    }
  }
}

/** What still stands between this incident and closing it this way. */
export function closeBlockers(
  inc: Incident,
  closure: ClosureDraft = { kind: 'complete' },
): string[] {
  return closeChecklist(inc, closure)
    .filter((c) => !c.done)
    .map((c) => c.label);
}

// ---------- Changes (each returns a new Incident) ----------

export interface NewEntry {
  category: Category;
  text: string;
  source?: EntrySource;
  detail?: string;
  link?: { url: string; title: string };
  /** When it happened; defaults to now. */
  at?: number;
  persona?: { id: string; name: string };
  milestone?: MilestoneMark;
  annotation?: EntryAnnotation;
  /** Audit trail: the field this entry records a change to (clipped to MAX_CHANGE_VALUE). */
  change?: EntryChange;
}

/** Minutes east of UTC at `t` in this browser (0 - x so a zero offset is never -0). */
export const utcOffsetAt = (t: number): number => 0 - new Date(t).getTimezoneOffset();

export function addEntry(inc: Incident, e: NewEntry, actor: string, now = Date.now()): Incident {
  const text = clip(e.text.trim(), MAX_TEXT);
  const detail = e.detail?.trim() ? clip(e.detail.replace(/\s+$/, ''), MAX_DETAIL) : undefined;
  if (!text && !detail) return inc;
  const entry: TimelineEntry = {
    id: newId(),
    at: e.at !== undefined && e.at <= now + 60_000 ? e.at : now,
    recordedAt: now,
    actor: actor.trim() || 'Unknown',
    category: e.category,
    source: e.source ?? 'human',
    text: text || '(output attached)',
    utcOffsetMinutes: utcOffsetAt(now),
  };
  if (detail) entry.detail = detail;
  if (e.link) entry.link = e.link;
  if (e.persona) entry.persona = e.persona;
  if (e.milestone) entry.milestone = e.milestone;
  if (e.annotation) entry.annotation = e.annotation;
  if (e.change) entry.change = clipChange(e.change);
  return { ...inc, entries: [...inc.entries, entry], updatedAt: now };
}

const sys = (
  inc: Incident,
  category: Category,
  text: string,
  actor: string,
  now: number,
  change?: EntryChange,
) => addEntry(inc, { category, text, source: 'system', ...(change ? { change } : {}) }, actor, now);

/** Short, stable hash (cyrb53) for deterministic ids. */
export function hashId(s: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** The digest logged for review text: its length and a short hash. */
export const textDigest = (s: string): TextDigest => ({ len: s.length, sha: hashId(s) });

/** A name compared for sign-off separation: trimmed, case-folded, spaces collapsed. */
export const normName = (s: string | undefined): string =>
  (s ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

/** An empty name, or the placeholders "unknown" and "(not set)", proves nothing about who someone is. */
export const isUnknownName = (s: string | undefined): boolean => {
  const n = normName(s);
  return !n || n === 'unknown' || n === '(not set)';
};

/** Least characters a reason to sign off one's own review needs, after trimming. */
export const MIN_OVERRIDE_REASON = 10;

/**
 * Does signing off need an override reason? Yes when the signer is the drafter or
 * the last editor (names as typed, not verified identity), and also when the
 * signer, the drafter or the last editor is unknown: nobody can show the review
 * was separated if a name is missing.
 */
export function signoffNeedsOverride(review: Review, signer: string): boolean {
  if (isUnknownName(signer) || isUnknownName(review.draftedBy)) return true;
  const me = normName(signer);
  if (me === normName(review.draftedBy)) return true;
  if (review.lastEditedBy !== undefined) {
    if (isUnknownName(review.lastEditedBy)) return true;
    if (me === normName(review.lastEditedBy)) return true;
  }
  return false;
}

/** A value shown inside an audit entry's sentence: one line, short, "(none)" when empty. */
const brief = (v: string | number | null | undefined, n = 120): string => {
  const t = maskSecrets(String(v ?? ''))
    .replace(/\s+/g, ' ')
    .trim();
  return t ? `“${clip(t, n)}”` : '(none)';
};

export function createIncident(
  init: { title: string; severity?: Severity; symptom?: string; services?: string; at?: number },
  actor: string,
  now = Date.now(),
): Incident {
  const severity = init.severity ?? 'SEV2';
  const start = init.at !== undefined && init.at <= now ? init.at : now;
  let inc: Incident = {
    v: INCIDENT_VERSION,
    id: newId(),
    ref: makeRef(now),
    title: clip(init.title.trim() || 'Untitled incident', 120),
    severity,
    services: init.services?.trim() ?? '',
    impact: '',
    roles: actor.trim() ? { ic: actor.trim() } : {},
    // Only what the declarer typed counts as known; detected stays unconfirmed (v4).
    milestones: {
      ...(init.at !== undefined ? { impactStart: start } : {}),
      declared: now,
    },
    entries: [],
    actions: [],
    escalations: [],
    review: { draft: '' },
    createdAt: now,
    updatedAt: now,
  };
  inc = sys(
    inc,
    'triage',
    `Incident declared (${severity})${actor.trim() ? `, ${actor.trim()} is incident commander` : ''}.`,
    actor,
    now,
  );
  if (init.symptom?.trim()) {
    inc = addEntry(inc, { category: 'detection', text: init.symptom, at: start }, actor, now);
  }
  return inc;
}

export function editEntry(
  inc: Incident,
  id: string,
  text: string,
  actor: string,
  now = Date.now(),
): Incident {
  const t = clip(text.trim(), MAX_TEXT);
  return {
    ...inc,
    updatedAt: now,
    entries: inc.entries.map((e) =>
      e.id === id && e.source !== 'system' && t && t !== e.text
        ? {
            ...e,
            text: t,
            revisions: [
              ...(e.revisions ?? []),
              { at: now, actor: actor || 'Unknown', text: e.text },
            ],
          }
        : e,
    ),
  };
}

export interface StrikeEvent {
  at: number;
  actor: string;
  action: 'strike' | 'restore';
  reason?: string;
}

/**
 * An entry's strike history. An entry struck before v2 has `struck` but no
 * `strikes`; its one strike is the history then.
 */
export function strikeHistory(e: Pick<TimelineEntry, 'struck' | 'strikes'>): StrikeEvent[] {
  if (e.strikes?.length) return e.strikes;
  return e.struck ? [{ ...e.struck, action: 'strike' }] : [];
}

/** Audit entries (those with `change`) are part of the record and can't be struck. */
export const canStrike = (e: Pick<TimelineEntry, 'change'>): boolean => !e.change;

/**
 * Mark an entry wrong (or undo that). It stays in the record, and so does every
 * strike and restore (A8). An audit entry (`change`) is refused: nothing changes.
 */
export function strikeEntry(
  inc: Incident,
  id: string,
  actor: string,
  now = Date.now(),
  reason?: string,
): Incident {
  const target = inc.entries.find((e) => e.id === id);
  if (!target || !canStrike(target)) return inc;
  return {
    ...inc,
    updatedAt: now,
    entries: inc.entries.map((e) => {
      if (e.id !== id) return e;
      const who = actor || 'Unknown';
      const history = strikeHistory(e);
      if (e.struck) {
        const { struck: _drop, ...rest } = e;
        return { ...rest, strikes: [...history, { at: now, actor: who, action: 'restore' }] };
      }
      const mark = { at: now, actor: who, ...(reason ? { reason } : {}) };
      return {
        ...e,
        struck: mark,
        strikes: [...history, { ...mark, action: 'strike' }],
      };
    }),
  };
}

/**
 * Migrate a record from before v4 (plan D1): `impactStart` and `detected` count
 * as confirmed only when an unstruck `setMilestone` system entry exists for them.
 * Otherwise the value moves to `unconfirmedMilestones`. A value of 0 counts as
 * unset. Nothing is deleted; `declared` stays. Pure; v4 records come back as is.
 */
export function migrateIncidentV4(inc: Incident): Incident {
  if (versionOf(inc) >= 4) return inc;
  const confirmed = (m: 'impactStart' | 'detected') => {
    const label = MILESTONE_LABEL[m];
    return inc.entries.some(
      (e) =>
        e.source === 'system' &&
        !e.struck &&
        (e.text.startsWith(`${label} at `) || e.text.startsWith(`${label} time changed from `)),
    );
  };
  const milestones = { ...inc.milestones };
  const unconfirmed = { ...inc.unconfirmedMilestones };
  for (const m of ['impactStart', 'detected'] as const) {
    const t = milestones[m];
    if (t === undefined) continue;
    if (!t) delete milestones[m];
    else if (!confirmed(m)) {
      unconfirmed[m] = t;
      delete milestones[m];
    }
  }
  // "Done" marks from before the sent text was required keep counting, flagged (no rule lookup:
  // rules can change, and the flag only matters where a rule needs sent text).
  const entries = inc.entries.map((e) =>
    e.milestone?.action === 'done' && !e.detail?.trim() && !e.milestone.legacyNoText
      ? { ...e, milestone: { ...e.milestone, legacyNoText: true } }
      : e,
  );
  const out: Incident = { ...inc, entries, milestones, v: 4 };
  if (Object.keys(unconfirmed).length) out.unconfirmedMilestones = unconfirmed;
  return out;
}

export function setMilestone(
  inc: Incident,
  m: Milestone,
  at: number | undefined,
  actor: string,
  now = Date.now(),
): Incident {
  if (inc.milestones[m] === at) return inc;
  const milestones = { ...inc.milestones };
  if (at === undefined) delete milestones[m];
  else milestones[m] = at;
  const label = MILESTONE_LABEL[m];
  const text =
    at === undefined
      ? `${label} time cleared.`
      : inc.milestones[m] === undefined
        ? `${label} at ${utcStamp(at)}.`
        : `${label} time changed from ${utcStamp(inc.milestones[m]!)} to ${utcStamp(at)}.`;
  // A "mitigated/resolved now" entry sits at that time; a correction sits at now.
  const entryAt = at !== undefined && inc.milestones[m] === undefined ? at : now;
  return addEntry(
    { ...inc, milestones, updatedAt: now },
    { category: MILESTONE_CATEGORY[m], text, source: 'system', at: entryAt },
    actor,
    now,
  );
}

export function setSeverity(inc: Incident, s: Severity, actor: string, now = Date.now()): Incident {
  if (inc.severity === s) return inc;
  return sys(
    { ...inc, severity: s },
    'triage',
    `Severity changed from ${inc.severity} to ${s}.`,
    actor,
    now,
    { field: 'severity', old: inc.severity, new: s },
  );
}

export function setRole(
  inc: Incident,
  role: Role,
  name: string,
  actor: string,
  now = Date.now(),
): Incident {
  const n = clip(name.trim(), 80);
  if ((inc.roles[role] ?? '') === n) return inc;
  const roles = { ...inc.roles };
  if (n) roles[role] = n;
  else delete roles[role];
  return sys(
    { ...inc, roles },
    'triage',
    n ? `${ROLE_LABEL[role]}: ${n}.` : `${ROLE_LABEL[role]} unassigned.`,
    actor,
    now,
    { field: `roles.${role}`, old: inc.roles[role] ?? null, new: n || null },
  );
}

/**
 * Title, services, impact, work item: plain fields, set per commit (blur or
 * Save), never per keystroke. With an `actor`, a change to services, impact or
 * the work item is also logged as an audit entry (old and new values); without
 * one (internal callers such as chatId) nothing is logged.
 */
export function setFields(
  inc: Incident,
  f: Partial<Pick<Incident, 'title' | 'services' | 'impact' | 'workItemId' | 'chatId'>>,
  now = Date.now(),
  actor?: string,
): Incident {
  let out: Incident = { ...inc, ...f, updatedAt: now };
  if (actor === undefined) return out;
  const log = (text: string, change: EntryChange) => {
    out = sys(out, 'triage', text, actor, now, change);
  };
  if ('services' in f && (f.services ?? '') !== inc.services) {
    log(`Affected services changed from ${brief(inc.services)} to ${brief(f.services)}.`, {
      field: 'services',
      old: inc.services,
      new: f.services ?? '',
    });
  }
  if ('impact' in f && (f.impact ?? '') !== inc.impact) {
    log(`Business impact changed from ${brief(inc.impact)} to ${brief(f.impact)}.`, {
      field: 'impact',
      old: inc.impact,
      new: f.impact ?? '',
    });
  }
  if ('workItemId' in f && f.workItemId !== inc.workItemId) {
    const show = (n?: number) => (n ? `#${n}` : '(none)');
    log(`Work item changed from ${show(inc.workItemId)} to ${show(f.workItemId)}.`, {
      field: 'workItemId',
      old: inc.workItemId ?? null,
      new: f.workItemId ?? null,
    });
  }
  return out;
}

export function addAction(
  inc: Incident,
  a: Partial<Omit<ActionItem, 'id' | 'createdAt'>> & { text: string },
  now = Date.now(),
): Incident {
  const text = clip(a.text.trim(), 500);
  if (!text) return inc;
  const item: ActionItem = {
    id: newId(),
    text,
    owner: a.owner?.trim() ?? '',
    priority: a.priority ?? 'P2',
    done: a.done ?? false,
    createdAt: now,
  };
  if (a.due) item.due = a.due;
  if (a.workItemId) item.workItemId = a.workItemId;
  if (a.link) item.link = a.link;
  return { ...inc, actions: [...inc.actions, item], updatedAt: now };
}

export function updateAction(
  inc: Incident,
  id: string,
  patch: Partial<Omit<ActionItem, 'id' | 'createdAt'>>,
  now = Date.now(),
): Incident {
  return {
    ...inc,
    updatedAt: now,
    actions: inc.actions.map((a) => {
      if (a.id !== id || a.removedAt !== undefined) return a;
      const next = { ...a, ...patch };
      if (!next.due) delete next.due;
      if (!next.workItemId) delete next.workItemId;
      return next;
    }),
  };
}

/** The actions still in force: those without a tombstone. */
export const liveActions = (inc: Pick<Incident, 'actions'>): ActionItem[] =>
  inc.actions.filter((a) => a.removedAt === undefined);

/**
 * Remove an action. Nothing is deleted: the action keeps its place with
 * `removedAt` and `removedBy` (a tombstone, so a merge cannot bring it back),
 * and the removal is logged with the action's text as the old value. Readers
 * use `liveActions()`. Removing a removed or unknown action changes nothing.
 */
export function removeAction(
  inc: Incident,
  id: string,
  actor = 'Unknown',
  now = Date.now(),
): Incident {
  const a = inc.actions.find((x) => x.id === id);
  if (!a || a.removedAt !== undefined) return inc;
  const who = actor.trim() || 'Unknown';
  return sys(
    {
      ...inc,
      actions: inc.actions.map((x) => (x.id === id ? { ...x, removedAt: now, removedBy: who } : x)),
      updatedAt: now,
    },
    'note',
    `Follow-up action removed: ${brief(a.text)}.`,
    who,
    now,
    { field: 'action.removed', old: a.text, new: null },
  );
}

export function setReview(inc: Incident, patch: Partial<Review>, now = Date.now()): Incident {
  const review = { ...inc.review, ...patch };
  // Any change to the text needs a fresh sign-off.
  if (patch.draft !== undefined && patch.draft !== inc.review.draft && !('reviewedAt' in patch)) {
    delete review.reviewedAt;
    delete review.reviewedBy;
    delete review.signoffOverride;
  }
  return { ...inc, review, updatedAt: now };
}

/**
 * A committed change to the review text (blur or Save, never per keystroke; or a
 * finished AI draft with `model`). Records who drafted it (the first writer, or
 * whoever generated a new AI draft) and who last edited it, clears any sign-off,
 * and logs `review.draft` with the old and new length and hash, not the text.
 * Changing nothing logs nothing.
 */
export function commitReviewDraft(
  inc: Incident,
  text: string,
  actor: string,
  now = Date.now(),
  model?: string,
): Incident {
  const next = model ? text.trim() : text;
  if (next === inc.review.draft) return inc;
  const who = actor.trim() || 'Unknown';
  const fresh = Boolean(model) || !inc.review.draft.trim() || !inc.review.draftedBy;
  const patch: Partial<Review> = {
    draft: next,
    lastEditedBy: who,
    lastEditedAt: now,
    ...(fresh ? { draftedBy: who } : {}),
    ...(model ? { draftedAt: now, draftModel: model } : {}),
  };
  const out = setReview(inc, patch, now);
  const verb = fresh ? (model ? 'drafted with AI' : 'written') : 'edited';
  return sys(
    out,
    'note',
    `Review draft ${verb} by ${who} (${next.length} characters, hash ${hashId(next)}).`,
    who,
    now,
    { field: 'review.draft', old: textDigest(inc.review.draft), new: textDigest(next) },
  );
}

/**
 * Sign the review off as `signer`. Needs `reason` (at least MIN_OVERRIDE_REASON
 * characters) when `signoffNeedsOverride`; without it nothing changes. The
 * override is stored on the review and logged with the reason as `review.signoff`.
 */
export function signOffReview(
  inc: Incident,
  signer: string,
  reason = '',
  now = Date.now(),
): Incident {
  const who = signer.trim() || 'Unknown';
  if (!inc.review.draft.trim()) return inc;
  const need = signoffNeedsOverride(inc.review, signer);
  const why = clip(reason.trim(), 500);
  if (need && why.length < MIN_OVERRIDE_REASON) return inc;
  const review: Review = { ...inc.review, reviewedAt: now, reviewedBy: who };
  delete review.signoffOverride;
  if (need) review.signoffOverride = { reason: why, by: who, at: now };
  return sys(
    { ...inc, review, updatedAt: now },
    'note',
    need
      ? `Review signed off by ${who}, who drafted or last edited it, or whose name is not known. Reason: ${brief(why, 200)}.`
      : `Review signed off by ${who}.`,
    who,
    now,
    { field: 'review.signoff', old: null, new: who, ...(need ? { reason: why } : {}) },
  );
}

/** Withdraw the sign-off; the override (if any) goes with it, the log entry stays. */
export function withdrawSignoff(inc: Incident, actor: string, now = Date.now()): Incident {
  if (!inc.review.reviewedAt) return inc;
  const who = actor.trim() || 'Unknown';
  const review: Review = { ...inc.review };
  delete review.reviewedAt;
  delete review.reviewedBy;
  delete review.signoffOverride;
  return sys(
    { ...inc, review, updatedAt: now },
    'note',
    `Review sign-off by ${inc.review.reviewedBy ?? 'unknown'} withdrawn by ${who}.`,
    who,
    now,
    { field: 'review.signoff', old: inc.review.reviewedBy ?? null, new: null },
  );
}

/** Longest ITSM reference, and most change references. */
export const MAX_ITSM_REF = 200;
export const MAX_ITSM_CHANGES = 20;

const itsmRef = (s: string | undefined) =>
  clip((s ?? '').replace(/\s+/g, ' ').trim(), MAX_ITSM_REF);

/** Change references: trimmed, empties and repeats dropped, capped. */
export function cleanChangeRefs(list: readonly string[] | undefined): string[] {
  const seen = new Set<string>();
  for (const r of list ?? []) {
    const c = itsmRef(r);
    if (c) seen.add(c);
  }
  return Array.from(seen).slice(0, MAX_ITSM_CHANGES);
}

/**
 * ITSM references, set per commit (blur, add, remove). Free text, trimmed and
 * capped; never turned into a link. Each changed part is logged as `itsm.incident`,
 * `itsm.change`, `itsm.problem` or `itsm.changeRelated` with the actor.
 */
export function setItsm(
  inc: Incident,
  patch: Partial<Itsm>,
  actor: string,
  now = Date.now(),
): Incident {
  const cur = inc.itsm ?? {};
  const next: Itsm = { ...cur };
  const who = actor.trim() || 'Unknown';
  let out: Incident = inc;
  const log = (part: string, label: string, o: string, n: string) => {
    out = sys(out, 'triage', `${label} changed from ${brief(o)} to ${brief(n)}.`, who, now, {
      field: `itsm.${part}`,
      old: o,
      new: n,
    });
  };
  for (const [key, label] of [
    ['incident', 'ITSM incident'],
    ['problem', 'ITSM problem'],
  ] as const) {
    if (!(key in patch)) continue;
    const v = itsmRef(patch[key]);
    if (v === (cur[key] ?? '')) continue;
    if (v) next[key] = v;
    else delete next[key];
    log(key, label, cur[key] ?? '', v);
  }
  if ('change' in patch) {
    const v = cleanChangeRefs(patch.change);
    const was = cur.change ?? [];
    if (v.join('\n') !== was.join('\n')) {
      if (v.length) next.change = v;
      else delete next.change;
      log('change', 'ITSM change references', was.join(', '), v.join(', '));
    }
  }
  if ('changeRelated' in patch) {
    const v = patch.changeRelated;
    const ok = v === 'yes' || v === 'no' || v === 'unknown' ? v : undefined;
    if (ok !== cur.changeRelated) {
      if (ok) next.changeRelated = ok;
      else delete next.changeRelated;
      log('changeRelated', 'Related to a change', cur.changeRelated ?? '', ok ?? '');
    }
  }
  if (out === inc) return inc;
  return { ...out, itsm: next, updatedAt: now };
}

/** Keep only the closure fields that apply to its kind, trimmed. */
function cleanClosure(c: ClosureDraft): Closure {
  const out: Closure = { kind: c.kind };
  const reason = c.reason?.trim();
  if (reason) out.reason = clip(reason, 2000);
  if (c.kind === 'external') {
    // http(s) only (A6): the link is rendered for everyone who opens the record.
    if (isHttpUrl(c.externalUrl)) out.externalUrl = clip(c.externalUrl!.trim(), 500);
    if (c.externalRef?.trim()) out.externalRef = clip(c.externalRef.trim(), 120);
  }
  if (c.kind === 'duplicate' && c.duplicateOf) out.duplicateOf = c.duplicateOf;
  return out;
}

const CLOSURE_ESCALATION_OUTCOME: Record<ClosureKind, string> = {
  complete: '',
  external: 'Released when the incident was closed (review held elsewhere).',
  'false-positive': 'Released when the incident was closed as a false positive.',
  duplicate: 'Released when the incident was closed as a duplicate.',
};

/**
 * Close the incident. Callers check closeChecklist() first; this only records it.
 * Closing other than with a full review releases any open escalations, so a
 * false positive never sits behind a vendor case.
 */
export function closeIncident(
  inc: Incident,
  actor: string,
  now = Date.now(),
  closure: ClosureDraft = { kind: 'complete' },
  dupRef?: string,
): Incident {
  if (inc.closedAt) return inc;
  const c = cleanClosure(closure);
  let out: Incident = inc;
  if (c.kind !== 'complete') {
    for (const e of escalationsOf(inc).filter((x) => !x.releasedAt)) {
      out = updateEscalation(
        out,
        e.id,
        { releasedAt: now, outcome: e.outcome || CLOSURE_ESCALATION_OUTCOME[c.kind] },
        actor,
        now,
      );
    }
  }
  const external = [c.externalRef, c.externalUrl].filter(Boolean).join(', ');
  const text =
    c.kind === 'false-positive'
      ? `Incident closed as a false positive: ${c.reason ?? ''}`
      : c.kind === 'duplicate'
        ? `Incident closed as a duplicate${dupRef ? ` of ${dupRef}` : ''}.${c.reason ? ` ${c.reason}` : ''}`
        : c.kind === 'external'
          ? `Incident closed; after-action review held elsewhere: ${external}.`
          : 'Incident closed; after-action report complete.';
  return sys(
    { ...out, closedAt: now, closedBy: actor || 'Unknown', closure: c },
    'resolution',
    text,
    actor,
    now,
  );
}

/**
 * A stable id for a closure (not random), so two browsers that both reopen the
 * same closure keep one copy when they merge by id.
 */
function closureId(closedAt: number, closedBy: string, kind: ClosureKind): string {
  let h = 5381;
  for (const ch of `${closedBy}|${kind}`) h = ((h << 5) + h + ch.charCodeAt(0)) >>> 0;
  return `closure-${closedAt.toString(36)}-${h.toString(36)}`;
}

export function reopenIncident(inc: Incident, actor: string, now = Date.now()): Incident {
  if (!inc.closedAt) return inc;
  const { closedAt: _a, closedBy: _b, closure: _c, ...rest } = inc;
  const closure = closureOf(inc);
  const who = actor.trim() || 'Unknown';
  const kept: PreviousClosure = {
    id: closureId(inc.closedAt, inc.closedBy ?? '', closure.kind),
    ...closure,
    closedAt: inc.closedAt,
    closedBy: inc.closedBy ?? 'Unknown',
    reopenedAt: now,
    reopenedBy: who,
  };
  const previous = (inc.previousClosures ?? []).filter((p) => p.id !== kept.id);
  return sys(
    { ...rest, previousClosures: [...previous, kept] },
    'triage',
    'Incident reopened.',
    actor,
    now,
    { field: 'reopen', old: closure.kind, new: 'open' },
  );
}

// ---------- Milestones (rules the team owes; schedule in milestoneRules.ts) ----------

/**
 * Mark a milestone done or skipped. Written as a timeline entry so it is part
 * of the record; strike the entry to undo it.
 */
export function markMilestone(
  inc: Incident,
  rule: { id: string; label: string },
  mark: { action: 'done' | 'waived'; reason?: string; at?: number; detail?: string },
  actor: string,
  now = Date.now(),
): Incident {
  const reason = mark.reason?.trim() ? clip(mark.reason.trim(), 500) : undefined;
  if (mark.action === 'waived' && !reason) return inc;
  const text =
    mark.action === 'done'
      ? `Milestone done: ${rule.label}${reason ? ` (${reason})` : ''}.`
      : `Milestone skipped: ${rule.label}, ${reason}.`;
  return addEntry(
    inc,
    {
      category: mark.action === 'done' ? 'comms' : 'note',
      text,
      at: mark.at,
      ...(mark.action === 'done' && mark.detail?.trim() ? { detail: mark.detail } : {}),
      milestone: { ruleId: rule.id, action: mark.action, ...(reason ? { reason } : {}) },
    },
    actor,
    now,
  );
}

// ---------- Escalations ----------

export const escalationsOf = (inc: Incident): Escalation[] => inc.escalations ?? [];

export function escalationName(e: Pick<Escalation, 'kind' | 'to' | 'reference'>): string {
  const kind = e.kind === 'other' ? '' : ` (${ESCALATION_KIND_LABEL[e.kind].toLowerCase()})`;
  return `${e.to}${kind}${e.reference ? `, ref ${e.reference}` : ''}`;
}

export type EscalationState = 'waiting' | 'engaged' | 'released';
export const escalationState = (e: Escalation): EscalationState =>
  e.releasedAt ? 'released' : e.engagedAt ? 'engaged' : 'waiting';

export function addEscalation(
  inc: Incident,
  e: {
    kind: EscalationKind;
    to: string;
    reason?: string;
    reference?: string;
    contact?: string;
    priority?: string;
    at?: number;
  },
  actor: string,
  now = Date.now(),
): Incident {
  const to = clip(e.to.trim(), 120);
  if (!to) return inc;
  const at = e.at !== undefined && e.at <= now + 60_000 ? e.at : now;
  const esc: Escalation = {
    id: newId(),
    kind: e.kind,
    to,
    reason: clip(e.reason?.trim() ?? '', 1000),
    by: actor.trim() || 'Unknown',
    escalatedAt: at,
    recordedAt: now,
  };
  if (e.reference?.trim()) esc.reference = clip(e.reference.trim(), 80);
  if (e.contact?.trim()) esc.contact = clip(e.contact.trim(), 200);
  if (e.priority?.trim()) esc.priority = clip(e.priority.trim(), 20);
  const details = [
    esc.priority ? `filed as ${esc.priority}` : '',
    esc.contact ? `contact ${esc.contact}` : '',
  ].filter(Boolean);
  return addEntry(
    { ...inc, escalations: [...escalationsOf(inc), esc], updatedAt: now },
    {
      category: 'escalation',
      source: 'system',
      at,
      text:
        `Escalated to ${escalationName(esc)}${details.length ? ` (${details.join(', ')})` : ''}.` +
        (esc.reason ? ` Reason: ${esc.reason}` : ''),
    },
    actor,
    now,
  );
}

type EscalationPatch = Partial<
  Pick<Escalation, 'reference' | 'contact' | 'priority' | 'engagedAt' | 'releasedAt' | 'outcome'>
>;

/** Update an escalation; engaged/released/reference changes are logged to the timeline. */
export function updateEscalation(
  inc: Incident,
  id: string,
  patch: EscalationPatch,
  actor: string,
  now = Date.now(),
): Incident {
  const cur = escalationsOf(inc).find((e) => e.id === id);
  if (!cur) return inc;
  const next: Escalation = { ...cur };
  for (const [k, v] of Object.entries(patch) as [keyof EscalationPatch, unknown][]) {
    if (v === undefined || v === '') delete next[k];
    else (next as unknown as Record<string, unknown>)[k] = typeof v === 'string' ? v.trim() : v;
  }
  let out: Incident = {
    ...inc,
    escalations: escalationsOf(inc).map((e) => (e.id === id ? next : e)),
    updatedAt: now,
  };
  const log = (text: string, at = now) =>
    (out = addEntry(out, { category: 'escalation', source: 'system', text, at }, actor, now));
  const name = escalationName(next);
  if (next.reference !== cur.reference && next.reference) {
    log(`${next.to}: reference ${next.reference} recorded.`);
  }
  if (next.engagedAt !== cur.engagedAt) {
    log(
      next.engagedAt
        ? `${name} engaged, ${formatDuration(next.engagedAt - next.escalatedAt)} after escalation.`
        : `${name}: engaged time cleared.`,
      next.engagedAt && !cur.engagedAt ? next.engagedAt : now,
    );
  }
  if (next.releasedAt !== cur.releasedAt) {
    log(
      next.releasedAt
        ? `Escalation to ${name} released.${next.outcome ? ` Outcome: ${next.outcome}` : ''}`
        : `Escalation to ${name} reopened.`,
      next.releasedAt && !cur.releasedAt ? next.releasedAt : now,
    );
  }
  return out;
}

/** Wait between escalating and being engaged, per escalation that was engaged. */
export function engageTimes(inc: Incident): { escalation: Escalation; wait: number }[] {
  return escalationsOf(inc)
    .filter((e) => e.engagedAt !== undefined)
    .map((e) => ({ escalation: e, wait: e.engagedAt! - e.escalatedAt }));
}

/**
 * "/escalate vendor VMware support case 12345" → kind + who. The first word
 * may name the kind (vendor, tier, team, mgmt/management); otherwise "other".
 */
export function parseEscalate(input: string): { kind: EscalationKind; to: string } {
  const m = /^\s*(vendor|tier|team|mgmt|management|other)\b[\s:]*([\s\S]*)$/i.exec(input);
  if (!m) return { kind: 'other', to: input.trim() };
  const w = m[1]!.toLowerCase();
  const rest = m[2]!.trim();
  // "Tier 3 storage": the word is part of the name.
  const to = w === 'tier' && /^\d/.test(rest) ? `${m[1]} ${rest}` : rest;
  return { kind: (w === 'mgmt' ? 'management' : w) as EscalationKind, to };
}

/** Has this page already been logged as opened in this incident? */
export const loggedPage = (inc: Incident, url: string) =>
  inc.entries.some((e) => e.source === 'system' && e.link?.url === url && /^Opened /.test(e.text));

// ---------- Pages (runbooks used) ----------

export const pagesOf = (inc: Incident): IncidentPage[] => inc.pages ?? [];

export const isPinned = (inc: Incident, url: string) => pagesOf(inc).some((p) => p.url === url);

/** "Opened procedure: X." → kind */
const OPENED = /^Opened (procedure step|procedure|page): /;

/** Pages opened during the incident (from the timeline), first visit first, without the pinned ones. */
export function visitedPages(
  inc: Incident,
): { url: string; title: string; kind: PageKind; at: number }[] {
  const seen = new Set(pagesOf(inc).map((p) => p.url));
  const out: { url: string; title: string; kind: PageKind; at: number }[] = [];
  for (const e of sortedEntries(inc)) {
    const m = OPENED.exec(e.text);
    if (e.source !== 'system' || !e.link || !m || seen.has(e.link.url)) continue;
    seen.add(e.link.url);
    out.push({ url: e.link.url, title: e.link.title, kind: m[1] as PageKind, at: e.at });
  }
  return out;
}

export function pinPage(
  inc: Incident,
  page: { url: string; title: string; kind: PageKind; commit?: string; lastUpdatedAt?: string },
  actor: string,
  now = Date.now(),
): Incident {
  if (isPinned(inc, page.url)) return inc;
  const p: IncidentPage = {
    url: page.url,
    title: clip(page.title.trim() || page.url, 200),
    kind: page.kind,
    pinnedAt: now,
    pinnedBy: actor.trim() || 'Unknown',
    ...(revisionOf(page) ? { revision: revisionOf(page) } : {}),
  };
  return addEntry(
    { ...inc, pages: [...pagesOf(inc), p], updatedAt: now },
    {
      category: 'triage',
      source: 'system',
      text: `Added ${page.kind} to the incident: ${p.title}.`,
      link: { url: p.url, title: p.title },
    },
    actor,
    now,
  );
}

export function unpinPage(inc: Incident, url: string, actor: string, now = Date.now()): Incident {
  const p = pagesOf(inc).find((x) => x.url === url);
  if (!p) return inc;
  return addEntry(
    { ...inc, pages: pagesOf(inc).filter((x) => x.url !== url), updatedAt: now },
    {
      category: 'triage',
      source: 'system',
      text: `Removed ${p.kind} from the incident: ${p.title}.`,
      link: { url: p.url, title: p.title },
    },
    actor,
    now,
  );
}

// ---------- Storage ----------

export interface IncidentStorage {
  loadAll(): Incident[];
  load(id: string): Incident | undefined;
  /** False when the browser refused to store it (quota, private mode). */
  save(inc: Incident): boolean;
  remove(id: string): void;
  getActiveId(): string | null;
  setActiveId(id: string | null): void;
  getActor(): string;
  setActor(name: string): void;
}

export function isIncident(v: unknown): v is Incident {
  const i = v as Incident;
  return (
    !!i &&
    typeof i.id === 'string' &&
    typeof i.title === 'string' &&
    Array.isArray(i.entries) &&
    Array.isArray(i.actions) &&
    typeof i.milestones === 'object' &&
    typeof i.review === 'object'
  );
}

export function createIncidentStorage(store: Storage | undefined): IncidentStorage {
  const get = (k: string) => {
    try {
      return store?.getItem(k) ?? null;
    } catch {
      return null;
    }
  };
  const set = (k: string, v: string | null): boolean => {
    try {
      if (v === null) store?.removeItem(k);
      else store?.setItem(k, v);
      return Boolean(store);
    } catch {
      return false;
    }
  };
  // Every read goes through the v4 migration (plan D1); `stamp` writes v4 on the next save.
  const read = (k: string): Incident | undefined => {
    const inc = readRecord(store, k, isIncident);
    return inc ? migrateIncidentV4(inc) : undefined;
  };
  const keys = () => {
    const out: string[] = [];
    try {
      for (let i = 0; i < (store?.length ?? 0); i++) {
        const k = store?.key(i);
        if (k?.startsWith(INCIDENT_PREFIX)) out.push(k);
      }
    } catch {
      /* ignore */
    }
    return out;
  };

  return {
    loadAll() {
      const out: Incident[] = [];
      for (const k of keys()) {
        const inc = read(k);
        if (inc) out.push(inc); // an unreadable one was quarantined, not deleted
      }
      return out.sort((a, b) => b.createdAt - a.createdAt);
    },
    load: (id) => read(INCIDENT_PREFIX + id),
    save: (inc) => set(INCIDENT_PREFIX + inc.id, JSON.stringify(stamp(inc, INCIDENT_VERSION))),
    remove: (id) => void set(INCIDENT_PREFIX + id, null),
    getActiveId: () => get(ACTIVE_INCIDENT_KEY),
    setActiveId: (id) => void set(ACTIVE_INCIDENT_KEY, id),
    getActor: () => get(ACTOR_KEY) ?? '',
    setActor: (name) => void set(ACTOR_KEY, name.trim().slice(0, 80) || null),
  };
}

/**
 * Quick-note syntax: an optional category prefix, e.g. "mitigation: restarted vpxd",
 * "[comms] posted update", "m: …". Without one the note is a plain "note".
 */
export function parseNote(
  input: string,
  fallback: Category = 'note',
): { category: Category; text: string } {
  const m = /^\s*(?:\[([a-z]+)\]|([a-z]+)\s*:)\s*([\s\S]*)$/i.exec(input);
  const word = (m?.[1] ?? m?.[2] ?? '').toLowerCase();
  // One letter (d/t/m/c/r/n are all distinct) or three or more letters of a category.
  const cat =
    word.length === 1 || word.length >= 3 ? CATEGORIES.find((c) => c.startsWith(word)) : undefined;
  if (m && cat) return { category: cat, text: (m[3] ?? '').trim() };
  return { category: fallback, text: input.trim() };
}
