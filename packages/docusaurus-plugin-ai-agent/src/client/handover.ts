/**
 * Handover (plan D6). The outgoing IC logs "Handed over by X" (a `handover`
 * change entry whose `reason` is the handover id and whose `detail` is the
 * plain-text summary) and downloads the incident export with a `handover`
 * block added. The incoming IC imports it through A5 and accepts; the
 * acceptance is another `handover` change entry, so nothing new is stored on the
 * incident: what is pending is derived from the timeline.
 */
import {
  ROLE_LABEL,
  addEntry,
  escalationName,
  escalationsOf,
  formatDuration,
  hashId,
  newId,
  setRole,
  utcStamp,
  type Incident,
  type Role,
  type TimelineEntry,
} from './incident.js';
import { attention, milestoneRulesOf, scheduleOf } from './milestoneRules.js';

export interface HandoverSummary {
  /** Escalations not yet released (waiting or engaged), one line each. */
  openEscalations: string[];
  /** Milestones whose state is "overdue" at the time of the handover, one line each. */
  overdueMilestones: string[];
  /** Name per role that has one. */
  roles: Partial<Record<Role, string>>;
}

export interface Handover {
  id: string;
  from: string;
  /** ISO time of the handover. */
  at: string;
  summary: HandoverSummary;
}

const ROLES = Object.keys(ROLE_LABEL) as Role[];

export function buildHandoverSummary(inc: Incident, now = Date.now()): HandoverSummary {
  const openEscalations = escalationsOf(inc)
    .filter((e) => !e.releasedAt)
    .map(
      (e) =>
        `${escalationName(e)}: ${e.engagedAt ? 'engaged' : 'waiting'} since ${utcStamp(e.escalatedAt)}`,
    );
  const overdue = attention(scheduleOf(inc, milestoneRulesOf(inc), now)).overdue;
  const overdueMilestones = overdue.map(
    (d) =>
      `${d.label}${d.n > 1 ? ` #${d.n}` : ''}: due ${utcStamp(d.dueAt)}, ${formatDuration(now - d.dueAt)} overdue`,
  );
  const roles: Partial<Record<Role, string>> = {};
  for (const r of ROLES) if (inc.roles[r]) roles[r] = inc.roles[r]!;
  return { openEscalations, overdueMilestones, roles };
}

/** The summary as plain text, for the preview, the clipboard and the timeline entry. */
export function handoverText(from: string, at: string, s: HandoverSummary): string {
  const list = (items: string[]) => (items.length ? items.map((i) => `- ${i}`) : ['- none']);
  return [
    `Handover from ${from} at ${at.replace('T', ' ').slice(0, 16)}Z`,
    '',
    'Open escalations:',
    ...list(s.openEscalations),
    '',
    'Overdue milestones:',
    ...list(s.overdueMilestones),
    '',
    'Roles:',
    ...ROLES.map((r) => `- ${ROLE_LABEL[r]}: ${s.roles[r] ?? 'unassigned'}`),
  ].join('\n');
}

/** Name as compared for idempotency: trimmed, NFKC, case-folded, spaces collapsed. */
export const normaliseName = (n: string) =>
  n.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

/** Logs "Handed over by X" (with the summary as its detail) and returns the handover block. */
export function startHandover(
  inc: Incident,
  from: string,
  now = Date.now(),
): { incident: Incident; handover: Handover } {
  const name = from.trim() || 'Unknown';
  const summary = buildHandoverSummary(inc, now);
  const at = new Date(now).toISOString();
  const handover: Handover = { id: newId(), from: name, at, summary };
  const incident = addEntry(
    inc,
    {
      category: 'triage',
      text: `Handed over by ${name}.`,
      source: 'system',
      detail: handoverText(name, at, summary),
      change: { field: 'handover', old: name, new: null, reason: handover.id },
    },
    name,
    now,
  );
  return { incident, handover };
}

const isHandoverEntry = (e: TimelineEntry) => e.change?.field === 'handover';

/** A handover logged on the timeline that nobody has accepted yet. */
export interface PendingHandover {
  id: string;
  from: string;
  at: number;
  summary: string;
}

/** The latest handover with no acceptance entry, or undefined. Derived from the timeline only. */
export function pendingHandover(inc: Incident): PendingHandover | undefined {
  const accepted = new Set<string>();
  const out: PendingHandover[] = [];
  for (const e of inc.entries) {
    if (!isHandoverEntry(e) || !e.change?.reason) continue;
    if (e.change.new) accepted.add(e.change.reason);
    else
      out.push({
        id: e.change.reason,
        from: String(e.change.old ?? e.actor),
        at: e.at,
        summary: e.detail ?? '',
      });
  }
  return out.filter((p) => !accepted.has(p.id)).sort((a, b) => b.at - a.at)[0];
}

/** The id of the acceptance entry: a hash of the handover id and the normalised incoming name. */
export const acceptanceId = (handoverId: string, incoming: string) =>
  `handover-${hashId(`${handoverId}|${normaliseName(incoming)}`)}`;

/**
 * The incoming IC accepts: becomes incident commander and logs
 * "X accepted handover from Y". Repeating it with the same name is a no-op.
 */
export function acceptHandover(
  inc: Incident,
  handoverId: string,
  incoming: string,
  now = Date.now(),
): Incident {
  const name = incoming.trim();
  const from = inc.entries.find(
    (e) => isHandoverEntry(e) && !e.change?.new && e.change?.reason === handoverId,
  );
  if (!name || !from) return inc;
  const id = acceptanceId(handoverId, name);
  if (inc.entries.some((e) => e.id === id)) return inc;
  const outgoing = String(from.change?.old ?? from.actor);
  const shown = name.length > 80 ? name.slice(0, 79) + '…' : name; // same clip as setRole
  const withRole = setRole(inc, 'ic', name, name, now);
  const out = addEntry(
    withRole,
    {
      category: 'triage',
      text: `${shown} accepted handover from ${outgoing}.`,
      source: 'system',
      change: { field: 'handover', old: outgoing, new: shown, reason: handoverId },
    },
    name,
    // A millisecond later than the role entry, so merged copies keep the same order.
    now + 1,
  );
  const last = out.entries.length - 1;
  return {
    ...out,
    entries: out.entries.map((e, i) => (i === last ? { ...e, id } : e)),
  };
}

/** Every handover on the record, oldest first, with who accepted it (for the AAR). */
export function handoversOf(
  inc: Incident,
): { id: string; from: string; at: number; acceptedBy: { name: string; at: number }[] }[] {
  const list = new Map<
    string,
    { id: string; from: string; at: number; acceptedBy: { name: string; at: number }[] }
  >();
  const entries = [...inc.entries].sort((a, b) => a.at - b.at);
  for (const e of entries) {
    if (!isHandoverEntry(e) || !e.change?.reason || e.change.new) continue;
    list.set(e.change.reason, {
      id: e.change.reason,
      from: String(e.change.old ?? e.actor),
      at: e.at,
      acceptedBy: [],
    });
  }
  for (const e of entries) {
    if (!isHandoverEntry(e) || !e.change?.reason || !e.change.new) continue;
    list.get(e.change.reason)?.acceptedBy.push({ name: String(e.change.new), at: e.at });
  }
  return Array.from(list.values());
}

/** Reads the `handover` block of an export, or undefined when it is missing or malformed. */
export function readHandover(v: unknown): Handover | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const h = v as Record<string, unknown>;
  if (typeof h.id !== 'string' || typeof h.from !== 'string' || typeof h.at !== 'string')
    return undefined;
  const s = (h.summary ?? {}) as Record<string, unknown>;
  const strs = (x: unknown) =>
    Array.isArray(x) ? x.filter((y): y is string => typeof y === 'string') : [];
  const roles: Partial<Record<Role, string>> = {};
  const r = (s.roles ?? {}) as Record<string, unknown>;
  for (const k of ROLES) if (typeof r[k] === 'string') roles[k] = r[k] as string;
  return {
    id: h.id.slice(0, 80),
    from: h.from.slice(0, 80),
    at: h.at.slice(0, 40),
    summary: {
      openEscalations: strs(s.openEscalations),
      overdueMilestones: strs(s.overdueMilestones),
      roles,
    },
  };
}
