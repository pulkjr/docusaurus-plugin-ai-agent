import { describe, expect, it } from 'vitest';
import {
  addEntry,
  addEscalation,
  closeIncident,
  createIncident,
  markMilestone,
  setMilestone,
  setSeverity,
  strikeEntry,
  type Incident,
} from '../src/client/incident.js';
import {
  adherence,
  attention,
  cadenceText,
  findRule,
  milestoneContextLine,
  milestoneRulesOf,
  parseDur,
  resolveMilestoneRules,
  scheduleOf,
  type MilestoneDue,
  type MilestoneRule,
} from '../src/client/milestoneRules.js';
import { reportMarkdown } from '../src/client/incidentReport.js';

const T0 = Date.UTC(2026, 11, 12, 14, 0, 0);
const MIN = 60_000;
const H = 60 * MIN;

const rules = resolveMilestoneRules();
const rule = (id: string, r = rules) => r.find((x) => x.id === id)!;
const of = (s: MilestoneDue[], id: string) => s.filter((d) => d.ruleId === id);
const states = (s: MilestoneDue[], id: string) => of(s, id).map((d) => d.state);

function declare(severity: 'SEV1' | 'SEV2' | 'SEV3' = 'SEV1'): Incident {
  return createIncident({ title: 'Storage outage', severity }, 'Ana', T0);
}
const comms = (inc: Incident, at: number, text = 'Posted update to #ops') =>
  addEntry(inc, { category: 'comms', text }, 'Ana', at);

describe('durations and rules', () => {
  it('parses durations', () => {
    expect(parseDur('30m')).toBe(30 * MIN);
    expect(parseDur('1h')).toBe(H);
    expect(parseDur('1h30m')).toBe(90 * MIN);
    expect(parseDur('0m')).toBeUndefined();
    expect(parseDur('5')).toBeUndefined();
    expect(parseDur('')).toBeUndefined();
  });

  it('ships built-ins and merges site changes by id', () => {
    expect(rules.map((r) => r.id)).toEqual([
      'status-update',
      'leadership-update',
      'mgmt-escalation',
    ]);
    const r = resolveMilestoneRules([
      { id: 'status-update', every: { SEV3: '2h', SEV4: null }, label: 'Status page' },
      { id: 'leadership-update', enabled: false },
      {
        id: 'bridge-roll',
        label: 'Bridge roll call',
        every: '45m',
        satisfiedBy: { match: 'roll call' },
      },
      { id: 'no-label' },
    ]);
    expect(r.map((x) => x.id)).toEqual(['status-update', 'mgmt-escalation', 'bridge-roll']);
    const s = rule('status-update', r);
    expect(s.label).toBe('Status page');
    expect(s.every).toEqual({ SEV1: 30 * MIN, SEV2: H, SEV3: 2 * H, SEV4: null });
    expect(s.satisfiedBy.categories).toEqual(['comms']);
    const b = rule('bridge-roll', r);
    expect(b.every.SEV2).toBe(45 * MIN);
    expect(b.satisfiedBy).toEqual({ categories: [], escalationKinds: [], match: 'roll call' });
  });

  it('uses the rules copied onto the incident (none on older records)', () => {
    const inc = declare();
    expect(milestoneRulesOf(inc)).toEqual([]);
    const mine: MilestoneRule[] = [rule('status-update')];
    expect(milestoneRulesOf({ ...inc, milestoneRules: mine })).toBe(mine);
  });

  it('describes cadence', () => {
    expect(cadenceText(rule('status-update'), 'SEV1')).toBe('every 30 min after the last one');
    expect(cadenceText(rule('leadership-update'), 'SEV3')).toBe('not required at SEV3');
    expect(cadenceText(rule('mgmt-escalation'), 'SEV2')).toMatch(/within 2 h of declared/);
  });
});

describe('sliding recurring', () => {
  const su = [rule('status-update')];

  it('is upcoming, then due soon, then overdue', () => {
    const inc = declare();
    expect(states(scheduleOf(inc, su, T0 + 5 * MIN), 'status-update')).toEqual(['upcoming']);
    expect(states(scheduleOf(inc, su, T0 + 21 * MIN), 'status-update')).toEqual(['due-soon']);
    const s = scheduleOf(inc, su, T0 + 31 * MIN);
    expect(states(s, 'status-update')).toEqual(['overdue']);
    expect(s[0]!.dueAt).toBe(T0 + 30 * MIN);
  });

  it('restarts the clock at each update', () => {
    let inc = comms(declare(), T0 + 20 * MIN);
    const s = scheduleOf(inc, su, T0 + 25 * MIN);
    expect(states(s, 'status-update')).toEqual(['done', 'upcoming']);
    expect(s[1]!.dueAt).toBe(T0 + 50 * MIN);
    inc = comms(inc, T0 + 60 * MIN);
    const s2 = scheduleOf(inc, su, T0 + 61 * MIN);
    expect(states(s2, 'status-update')).toEqual(['done', 'late', 'upcoming']);
    expect(s2[1]!.doneAt).toBe(T0 + 60 * MIN);
  });

  it('counts whole missed periods', () => {
    const inc = declare();
    // Due 14:30; nothing by 15:45 → 14:30 and 15:00 missed, 15:30 overdue.
    expect(states(scheduleOf(inc, su, T0 + 105 * MIN), 'status-update')).toEqual([
      'missed',
      'missed',
      'overdue',
    ]);
  });

  it('only counts what a responder wrote', () => {
    let inc = declare();
    inc = addEntry(inc, { category: 'comms', text: 'Draft', source: 'agent' }, 'Ana', T0 + 5 * MIN);
    expect(states(scheduleOf(inc, su, T0 + 6 * MIN), 'status-update')).toEqual(['upcoming']);
    expect(of(scheduleOf(inc, su, T0 + 6 * MIN), 'status-update')[0]!.dueAt).toBe(T0 + 30 * MIN);
  });

  it('a struck update no longer counts', () => {
    let inc = comms(declare(), T0 + 10 * MIN);
    const id = inc.entries.at(-1)!.id;
    expect(states(scheduleOf(inc, su, T0 + 31 * MIN), 'status-update')).toEqual([
      'done',
      'due-soon',
    ]);
    inc = strikeEntry(inc, id, 'Ana', 'wrong channel', T0 + 31 * MIN);
    expect(states(scheduleOf(inc, su, T0 + 31 * MIN), 'status-update')).toEqual(['overdue']);
  });

  it('Mark done and Skip count, and a mark for another rule does not', () => {
    let inc = declare();
    inc = markMilestone(
      inc,
      rule('leadership-update'),
      { action: 'done', detail: 'Sent to leadership.' },
      'Ana',
      T0 + 5 * MIN,
    );
    expect(states(scheduleOf(inc, su, T0 + 6 * MIN), 'status-update')).toEqual(['upcoming']);
    inc = markMilestone(
      inc,
      rule('status-update'),
      { action: 'waived', reason: 'no change' },
      'Ana',
      T0 + 25 * MIN,
    );
    const s = of(scheduleOf(inc, su, T0 + 26 * MIN), 'status-update');
    expect(s.map((d) => d.state)).toEqual(['waived', 'upcoming']);
    expect(s[0]!.reason).toBe('no change');
    expect(inc.entries.at(-1)!.milestone).toEqual({
      ruleId: 'status-update',
      action: 'waived',
      reason: 'no change',
    });
  });

  it('a skip needs a reason', () => {
    const inc = declare();
    expect(markMilestone(inc, rule('status-update'), { action: 'waived' }, 'Ana', T0)).toBe(inc);
  });

  it('follows severity changes', () => {
    let inc = declare('SEV2'); // every 1 h
    inc = setSeverity(inc, 'SEV1', 'Ana', T0 + 10 * MIN); // every 30 min from the last
    expect(of(scheduleOf(inc, su, T0 + 11 * MIN), 'status-update')[0]!.dueAt).toBe(T0 + 30 * MIN);
    // Lowered: the longer period applies.
    let low = declare('SEV1');
    low = setSeverity(low, 'SEV3', 'Ana', T0 + 10 * MIN);
    expect(of(scheduleOf(low, su, T0 + 11 * MIN), 'status-update')[0]!.dueAt).toBe(T0 + 4 * H);
  });

  it('stops when resolved, and freezes when closed', () => {
    let inc = declare();
    inc = setMilestone(inc, 'resolved', T0 + 45 * MIN, 'Ana', T0 + 45 * MIN);
    expect(states(scheduleOf(inc, su, T0 + 5 * H), 'status-update')).toEqual(['missed']);
    inc = closeIncident(inc, 'Ana', T0 + 50 * MIN);
    expect(scheduleOf(inc, su, T0 + 50 * H)).toEqual(scheduleOf(inc, su, T0 + 5 * H));
  });
});

describe('fixed recurring slots', () => {
  const fixed = resolveMilestoneRules([
    { id: 'status-update', mode: 'fixed' },
    { id: 'leadership-update', enabled: false },
    { id: 'mgmt-escalation', enabled: false },
  ]);

  it('the next slot is due on the clock', () => {
    const inc = comms(declare(), T0 + 5 * MIN);
    const s = scheduleOf(inc, fixed, T0 + 31 * MIN);
    expect(s.map((d) => [d.state, d.dueAt - T0])).toEqual([
      ['done', 30 * MIN],
      ['upcoming', 60 * MIN],
    ]);
  });

  it('a late update fills its slot late; an empty slot is missed after the next', () => {
    let inc = comms(declare(), T0 + 40 * MIN);
    expect(states(scheduleOf(inc, fixed, T0 + 41 * MIN), 'status-update')).toEqual([
      'late',
      'upcoming',
    ]);
    inc = declare();
    expect(states(scheduleOf(inc, fixed, T0 + 61 * MIN), 'status-update')).toEqual([
      'missed',
      'overdue',
    ]);
  });
});

describe('one-off deadlines', () => {
  const esc = [rule('mgmt-escalation')];

  it('is met by a management escalation', () => {
    let inc = declare();
    expect(states(scheduleOf(inc, esc, T0 + 50 * MIN), 'mgmt-escalation')).toEqual(['due-soon']);
    inc = addEscalation(inc, { kind: 'management', to: 'Ops director' }, 'Ana', T0 + 70 * MIN);
    const s = scheduleOf(inc, esc, T0 + 71 * MIN);
    expect(s.map((d) => [d.state, d.doneAt])).toEqual([['late', T0 + 70 * MIN]]);
    expect(s[0]!.escalationId).toBe(inc.escalations![0]!.id);
  });

  it('is not needed when mitigated first', () => {
    let inc = declare();
    inc = setMilestone(inc, 'mitigated', T0 + 40 * MIN, 'Ana', T0 + 40 * MIN);
    expect(states(scheduleOf(inc, esc, T0 + 3 * H), 'mgmt-escalation')).toEqual(['not-needed']);
  });

  it('is missed when mitigated after the deadline without one', () => {
    let inc = declare();
    inc = setMilestone(inc, 'mitigated', T0 + 90 * MIN, 'Ana', T0 + 90 * MIN);
    expect(states(scheduleOf(inc, esc, T0 + 3 * H), 'mgmt-escalation')).toEqual(['missed']);
  });

  it('is not required at SEV3, and raising severity brings it in', () => {
    let inc = declare('SEV3');
    expect(scheduleOf(inc, esc, T0 + 5 * H)).toEqual([]);
    inc = setSeverity(inc, 'SEV1', 'Ana', T0 + 2 * H);
    const s = scheduleOf(inc, esc, T0 + 2 * H + MIN);
    expect(s.map((d) => [d.state, d.dueAt])).toEqual([['overdue', T0 + 2 * H]]);
  });
});

describe('leadership update', () => {
  const lead = [rule('leadership-update')];

  it('is met by a comms note that mentions leadership', () => {
    let inc = declare();
    inc = comms(inc, T0 + H, 'Emailed leadership summary');
    expect(states(scheduleOf(inc, lead, T0 + H), 'leadership-update')).toEqual([
      'done',
      'upcoming',
    ]);
  });

  it('is not met by any other note that mentions leadership, or by a comms note that does not', () => {
    let inc = declare();
    inc = addEntry(
      inc,
      { category: 'note', text: 'waiting on leadership approval to fail over' },
      'Ana',
      T0 + H,
    );
    inc = comms(inc, T0 + H + MIN, 'Posted update to #ops');
    expect(states(scheduleOf(inc, lead, T0 + H + 2 * MIN), 'leadership-update')).toEqual([
      'upcoming',
    ]);
  });

  it('a site can remove the built-in match with null', () => {
    const r = resolveMilestoneRules([{ id: 'leadership-update', satisfiedBy: { match: null } }]);
    expect(rule('leadership-update', r).satisfiedBy.match).toBeUndefined();
  });
});

describe('rules adopted mid-incident', () => {
  const adopt = (inc: Incident, at: number): Incident => ({
    ...inc,
    milestoneRules: rules,
    milestoneRulesAdoptedAt: at,
  });

  it('counts recurring milestones from adoption, not from declared', () => {
    const inc = adopt(declare(), T0 + 6 * H);
    const s = scheduleOf(inc, rules, T0 + 6 * H);
    expect(states(s, 'status-update')).toEqual(['upcoming']);
    expect(of(s, 'status-update')[0]!.dueAt).toBe(T0 + 6 * H + 30 * MIN);
    expect(attention(s).overdue).toEqual([]);
  });

  it('a once deadline already past is due soon, not missed', () => {
    const inc = adopt(declare(), T0 + 6 * H);
    const s = scheduleOf(inc, rules, T0 + 6 * H);
    expect(states(s, 'mgmt-escalation')).toEqual(['due-soon']);
    expect(of(s, 'mgmt-escalation')[0]!.dueAt).toBe(T0 + 6 * H + 15 * MIN);
  });

  it('says so in the report', () => {
    const inc = adopt(declare(), T0 + 2 * H);
    expect(reportMarkdown(inc, T0 + 2 * H)).toMatch(
      /Milestone rules adopted at 16:00Z, 2 h after declared; earlier time not counted/,
    );
  });
});

describe('attention, adherence, text', () => {
  it('summarises the schedule', () => {
    let inc = declare();
    inc = addEscalation(inc, { kind: 'management', to: 'Director' }, 'Ana', T0 + 10 * MIN);
    const now = T0 + 35 * MIN;
    const s = scheduleOf(inc, rules, now);
    const a = attention(s);
    expect(a.overdue.map((d) => d.ruleId)).toEqual(['status-update']);
    expect(a.next?.ruleId).toBe('leadership-update');
    const ad = adherence(rules, s);
    expect(ad.find((x) => x.rule.id === 'mgmt-escalation')).toMatchObject({ owed: 1, onTime: 1 });
    expect(ad.find((x) => x.rule.id === 'status-update')).toMatchObject({ owed: 1, overdue: 1 });
    expect(milestoneContextLine(s, now)).toMatch(
      /^Status update overdue by 5 min; next leadership update 16:10Z/,
    );
  });

  it('finds a rule from /done words', () => {
    expect(findRule(rules, 'status update posted to #ops')).toMatchObject({
      rule: { id: 'status-update' },
      rest: 'posted to #ops',
    });
    expect(findRule(rules, 'lead VP on bridge')?.rule.id).toBe('leadership-update');
    expect(findRule(rules, 'mgmt-escalation')?.rule.id).toBe('mgmt-escalation');
    expect(findRule(rules, 'escalate')?.rule.id).toBe('mgmt-escalation');
    expect(findRule(rules, 'nothing here')).toBeUndefined();
  });

  it('ignores bare punctuation after /done', () => {
    expect(findRule(rules, ':')).toBeUndefined();
    expect(findRule(rules, ', posted')).toBeUndefined();
  });

  it('keeps the first word of the note, and knows other forms of a word', () => {
    expect(findRule(rules, 'status up next 15:00')).toMatchObject({
      rule: { id: 'status-update' },
      rest: 'up next 15:00',
    });
    expect(findRule(rules, 'status up')).toMatchObject({ rule: { id: 'status-update' }, rest: '' });
    expect(findRule(rules, 'escalation called VP')).toMatchObject({
      rule: { id: 'mgmt-escalation' },
      rest: 'called VP',
    });
  });

  it('puts milestones in the after-action report', () => {
    let inc = declare();
    inc = { ...inc, milestoneRules: rules };
    inc = markMilestone(
      inc,
      rule('status-update'),
      { action: 'done', detail: 'Posted to #ops.' },
      'Ana',
      T0 + 20 * MIN,
    );
    inc = setMilestone(inc, 'resolved', T0 + 90 * MIN, 'Ana', T0 + 90 * MIN);
    const md = reportMarkdown(inc, T0 + 2 * H);
    expect(md).toMatch(/## Milestones/);
    expect(md).toMatch(/\| Status update \|/);
    expect(md).toMatch(/Missed/);
  });

  it("calls an open incident's overdue milestone Overdue, not Missed", () => {
    let inc = declare();
    inc = { ...inc, milestoneRules: [rule('status-update')] };
    const md = reportMarkdown(inc, T0 + 35 * MIN);
    expect(md).toMatch(
      /\| Milestone \| Owed \| On time \| Late \| Missed \| Overdue \| Skipped \|/,
    );
    expect(md).toMatch(/\| Status update \| 1 \| 0 \| 0 \| 0 \| 1 \| 0 \|/);
    expect(md).toMatch(/\| Status update #1 \| [^|]+ \| Overdue \|/);
  });
});

describe('incident.milestones option', () => {
  const run = async (milestones: unknown[]) => {
    const { validateOptions } = await import('../src/options.js');
    const { normalizePluginOptions } = await import('@docusaurus/utils-validation');
    return validateOptions({
      validate: normalizePluginOptions as never,
      options: { incident: { milestones } } as never,
    });
  };

  it('accepts built-in overrides and custom rules, defaulting to none', async () => {
    expect((await run([])).incident.milestones).toEqual([]);
    const o = await run([
      { id: 'status-update', every: { SEV1: '15m', SEV4: null } },
      {
        id: 'bridge',
        label: 'Bridge roll call',
        every: '1h30m',
        mode: 'fixed',
        satisfiedBy: { match: 'roll call' },
        action: { href: 'https://wiki/bridge' },
      },
    ]);
    expect(o.incident.milestones).toHaveLength(2);
  });

  it('rejects bad durations, missing labels and bad regexes', async () => {
    await expect(run([{ id: 'status-update', every: '1 hour' }])).rejects.toThrow();
    await expect(run([{ id: 'status-update', every: '0m' }])).rejects.toThrow();
    for (const zero of ['00m', '0h00m', '000m', '0h']) {
      await expect(run([{ id: 'status-update', every: zero }])).rejects.toThrow();
    }
    expect((await run([{ id: 'status-update', every: '10m' }])).incident.milestones).toHaveLength(
      1,
    );
    await expect(run([{ id: 'custom', every: '1h' }])).rejects.toThrow(/label/);
    await expect(run([{ id: 'status-update', satisfiedBy: { match: '(' } }])).rejects.toThrow(
      /regex/,
    );
  });

  it('accepts match: null to remove a built-in match', async () => {
    const o = await run([{ id: 'leadership-update', satisfiedBy: { match: null } }]);
    expect(o.incident.milestones[0]!.satisfiedBy!.match).toBeNull();
  });
});
