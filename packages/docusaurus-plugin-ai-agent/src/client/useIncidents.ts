import { useMemo, useSyncExternalStore } from 'react';
import { requestPersistentStorage } from './durability.js';
import { useAiConfig } from './config.js';
import {
  ACTIVE_INCIDENT_KEY,
  ACTOR_KEY,
  addEntry,
  closeIncident,
  createIncident,
  pinPage,
  unpinPage,
  type ClosureDraft,
  type PageKind,
  createIncidentStorage,
  INCIDENT_PREFIX,
  markMilestone,
  type Incident,
  type IncidentStorage,
  type NewEntry,
  type Severity,
} from './incident.js';
import {
  milestoneRulesOf,
  needsSentText,
  resolveMilestoneRules,
  type MilestoneRule,
} from './milestoneRules.js';
import type { IncidentOptions } from '../shared/types.js';
import { onSiteStorage, siteStorage } from './siteStorage.js';
import { mergeIncident, type IncidentMerge } from './importMerge.js';

/**
 * One incident store per page load, shared by the navbar clock, the agent
 * panel, the agent itself and the incident page, and kept in step with other
 * tabs via storage events. Non-React code (agent, work log) uses `incidents`.
 */
interface Snapshot {
  list: Incident[];
  activeId: string | null;
  actor: string;
  /** Last save failed (storage full or disabled). */
  saveFailed: boolean;
}

const EMPTY: Snapshot = { list: [], activeId: null, actor: '', saveFailed: false };
let storage: IncidentStorage | undefined;
let snapshot: Snapshot = EMPTY;
const listeners = new Set<() => void>();
/** The site's milestone rules, copied onto each incident when it is declared. */
let siteRules: MilestoneRule[] = [];

function emit(next: Snapshot) {
  snapshot = next;
  for (const l of listeners) l();
}

function reload(s: IncidentStorage) {
  emit({
    list: s.loadAll(),
    activeId: s.getActiveId(),
    actor: s.getActor(),
    saveFailed: snapshot.saveFailed,
  });
}

/** Set up storage once (browser only). Safe to call repeatedly. */
export function initIncidents(opts: Partial<Pick<IncidentOptions, 'milestones'>>): void {
  if (storage || typeof window === 'undefined') return;
  siteRules = resolveMilestoneRules(opts.milestones);
  const s = createIncidentStorage(siteStorage());
  storage = s;
  reload(s);
  onSiteStorage((k) => {
    if (
      k === null ||
      k.startsWith(INCIDENT_PREFIX) ||
      k === ACTIVE_INCIDENT_KEY ||
      k === ACTOR_KEY
    ) {
      reload(s);
    }
  });
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

function put(inc: Incident) {
  const ok = storage?.save(inc) ?? false;
  emit({
    ...snapshot,
    saveFailed: !ok,
    list: [inc, ...snapshot.list.filter((i) => i.id !== inc.id)].sort(
      (a, b) => b.createdAt - a.createdAt,
    ),
  });
}

/** Imperative API, usable outside React. */
export const incidents = {
  get: (id: string) => snapshot.list.find((i) => i.id === id),
  list: () => snapshot.list,
  /** The incident this browser is in incident mode for (open ones only). */
  active(): Incident | undefined {
    const inc = snapshot.activeId ? incidents.get(snapshot.activeId) : undefined;
    return inc && !inc.closedAt ? inc : undefined;
  },
  actor: () => snapshot.actor,
  setActor(name: string) {
    storage?.setActor(name);
    emit({ ...snapshot, actor: name.trim().slice(0, 80) });
  },
  /** Apply a change to the stored incident (re-read first, so other tabs' edits are kept). */
  update(id: string, fn: (inc: Incident) => Incident) {
    const cur = storage?.load(id) ?? incidents.get(id);
    if (!cur) return;
    const next = fn(cur);
    if (next !== cur) put(next);
  },
  /** Add to the active incident's timeline, if there is one. */
  log(entry: NewEntry): boolean {
    const inc = incidents.active();
    if (!inc) return false;
    incidents.update(inc.id, (i) => addEntry(i, entry, snapshot.actor));
    return true;
  },
  declare(init: {
    title: string;
    severity?: Severity;
    symptom?: string;
    services?: string;
    at?: number;
    chatId?: string;
  }): Incident {
    const inc = createIncident(init, snapshot.actor);
    if (init.chatId) inc.chatId = init.chatId;
    inc.milestoneRules = siteRules;
    put(inc);
    incidents.setActive(inc.id);
    void requestPersistentStorage(); // A4: keep this browser's records from eviction
    return inc;
  },
  /** The site's milestone rules (what a new incident gets). */
  siteRules: () => siteRules,
  /**
   * Open incidents from before milestones existed get the site's rules once,
   * so they are reminded from now on (the adoption time is kept, so the time
   * before it is not counted as missed). Closed ones are left without.
   */
  adoptMilestoneRules(id: string, now = Date.now()) {
    incidents.update(id, (i) =>
      i.closedAt || i.milestoneRules
        ? i
        : { ...i, milestoneRules: siteRules, milestoneRulesAdoptedAt: now },
    );
  },
  /** Mark a milestone done or skipped (a skip needs a reason). */
  markMilestone(
    id: string,
    ruleId: string,
    action: 'done' | 'waived',
    reason?: string,
    /** The text that was sent: a comms rule is only done with it (plan D2). */
    sent?: string,
  ): boolean {
    let ok = false;
    incidents.update(id, (i) => {
      const rule = milestoneRulesOf(i).find((r) => r.id === ruleId);
      if (!rule) return i;
      if (action === 'done' && needsSentText(rule) && !sent?.trim()) return i;
      const next = markMilestone(
        i,
        rule,
        {
          action,
          ...(reason ? { reason } : {}),
          ...(action === 'done' && sent?.trim() ? { detail: sent } : {}),
        },
        snapshot.actor,
      );
      ok = next !== i;
      return next;
    });
    return ok;
  },
  /** Close an incident (checklist already met) and leave incident mode if it was the active one. */
  close(id: string, closure: ClosureDraft) {
    const wasActive = incidents.active()?.id === id;
    const dupRef = closure.duplicateOf ? incidents.get(closure.duplicateOf)?.ref : undefined;
    incidents.update(id, (i) => closeIncident(i, snapshot.actor, Date.now(), closure, dupRef));
    if (wasActive) incidents.setActive(null);
  },
  /** Pin a docs page to an incident (the active one when no id is given). */
  pin(
    page: { url: string; title: string; kind: PageKind; commit?: string; lastUpdatedAt?: string },
    id = incidents.active()?.id,
  ): boolean {
    if (!id) return false;
    incidents.update(id, (i) => (i.closedAt ? i : pinPage(i, page, snapshot.actor)));
    return true;
  },
  unpin(url: string, id = incidents.active()?.id) {
    if (id) incidents.update(id, (i) => unpinPage(i, url, snapshot.actor));
  },
  /**
   * Merge an incident from another browser's export (plan A5). Matched by id:
   * new entries are added, conflicts are logged on its timeline, and importing
   * the same file again changes nothing.
   */
  importRecord(imported: Incident, now = Date.now()): IncidentMerge {
    const cur = storage?.load(imported.id) ?? incidents.get(imported.id);
    const r = mergeIncident(cur, imported, snapshot.actor, now);
    if (r.changed) put(r.incident);
    return r;
  },
  /** Add to a given incident's timeline (open ones only). */
  logTo(id: string, entry: NewEntry): boolean {
    const inc = incidents.get(id);
    if (!inc || inc.closedAt) return false;
    incidents.update(id, (i) => addEntry(i, entry, snapshot.actor));
    return true;
  },
  setActive(id: string | null) {
    storage?.setActiveId(id);
    emit({ ...snapshot, activeId: id });
  },
  remove(id: string) {
    storage?.remove(id);
    if (snapshot.activeId === id) storage?.setActiveId(null);
    emit({
      ...snapshot,
      activeId: snapshot.activeId === id ? null : snapshot.activeId,
      list: snapshot.list.filter((i) => i.id !== id),
    });
  },
};

export interface IncidentsState {
  list: Incident[];
  active?: Incident;
  actor: string;
  saveFailed: boolean;
  ready: boolean;
}

export function useIncidents(): IncidentsState {
  const { incident } = useAiConfig();
  const snap = useSyncExternalStore(
    (l) => {
      if (incident.enabled) initIncidents(incident);
      return subscribe(l);
    },
    () => (storage ? snapshot : EMPTY),
    () => EMPTY,
  );
  return useMemo(() => {
    const a = snap.activeId ? snap.list.find((i) => i.id === snap.activeId) : undefined;
    return {
      list: snap.list,
      active: a && !a.closedAt ? a : undefined,
      actor: snap.actor,
      saveFailed: snap.saveFailed,
      ready: Boolean(storage),
    };
  }, [snap]);
}
