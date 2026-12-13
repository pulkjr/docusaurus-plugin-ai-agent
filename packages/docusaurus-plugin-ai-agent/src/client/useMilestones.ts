import { useEffect, useMemo, useState } from 'react';
import type { Incident } from './incident.js';
import {
  adherence,
  attention,
  milestoneRulesOf,
  scheduleOf,
  type Adherence,
  type Attention,
  type MilestoneDue,
  type MilestoneRule,
} from './milestoneRules.js';

export interface MilestonesState {
  rules: MilestoneRule[];
  schedule: MilestoneDue[];
  attention: Attention;
  adherence: Adherence[];
  /** Overdue + due soon. */
  pending: number;
  now: number;
}

/** The incident's milestone schedule, recomputed every `ms` while it is open. */
export function useMilestones(inc: Incident | undefined, ms = 1000): MilestonesState {
  const [now, setNow] = useState(() => Date.now());
  const live = Boolean(inc && !inc.closedAt);
  useEffect(() => {
    if (!live) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [live, ms]);
  return useMemo(() => {
    const rules = inc ? milestoneRulesOf(inc) : [];
    const schedule = inc ? scheduleOf(inc, rules, now) : [];
    const a = attention(schedule);
    return {
      rules,
      schedule,
      attention: a,
      adherence: adherence(rules, schedule),
      pending: a.overdue.length + a.dueSoon.length,
      now,
    };
  }, [inc, now]);
}
