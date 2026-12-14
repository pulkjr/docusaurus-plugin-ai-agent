/** Plan D3, slice S1: every field change, action removal and reopen is a system entry with `change`. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_CHANGE_VALUE,
  addAction,
  addEntry,
  canStrike,
  closeBlockers,
  closeIncident,
  createIncident,
  liveActions,
  removeAction,
  reopenIncident,
  setFields,
  setRole,
  setSeverity,
  strikeEntry,
  updateAction,
  type Incident,
  type TimelineEntry,
} from '../src/client/incident.js';
import { incidentRecord, reportMarkdown } from '../src/client/incidentReport.js';
import { mergeIncident } from '../src/client/importMerge.js';
import { resolveMilestoneRules, scheduleOf } from '../src/client/milestoneRules.js';

const T0 = Date.UTC(2026, 11, 12, 14, 0, 0);
const MIN = 60_000;

const fresh = (): Incident =>
  createIncident({ title: 'Storage outage', severity: 'SEV2', services: 'san01' }, 'Ana', T0);
const last = (inc: Incident): TimelineEntry => inc.entries.at(-1)!;
const changes = (inc: Incident) => inc.entries.filter((e) => e.change);

afterEach(() => vi.restoreAllMocks());

describe('utcOffsetMinutes', () => {
  it('is minutes east of UTC: the negation of getTimezoneOffset', () => {
    vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(300); // UTC-5
    expect(
      last(addEntry(fresh(), { category: 'note', text: 'x' }, 'Ana', T0)).utcOffsetMinutes,
    ).toBe(-300);
    vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(-120); // UTC+2
    expect(
      last(addEntry(fresh(), { category: 'note', text: 'x' }, 'Ana', T0)).utcOffsetMinutes,
    ).toBe(120);
  });

  it('is 0, not -0, in UTC, and is on every kind of new entry', () => {
    vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(0);
    const inc = setSeverity(fresh(), 'SEV1', 'Ana', T0 + MIN);
    for (const e of inc.entries) expect(Object.is(e.utcOffsetMinutes, 0)).toBe(true);
  });
});

describe('field changes are logged on commit', () => {
  it('services', () => {
    const inc = setFields(fresh(), { services: 'san01, san02' }, T0 + MIN, 'Bo');
    expect(last(inc)).toMatchObject({
      source: 'system',
      actor: 'Bo',
      change: { field: 'services', old: 'san01', new: 'san01, san02' },
    });
    expect(last(inc).text).toContain('Affected services changed');
    expect(typeof last(inc).utcOffsetMinutes).toBe('number');
  });

  it('impact', () => {
    const inc = setFields(fresh(), { impact: 'No VM can start' }, T0 + MIN, 'Bo');
    expect(last(inc).change).toEqual({ field: 'impact', old: '', new: 'No VM can start' });
  });

  it('workItemId, including clearing it', () => {
    let inc = setFields(fresh(), { workItemId: 4711 }, T0 + MIN, 'Bo');
    expect(last(inc).change).toEqual({ field: 'workItemId', old: null, new: 4711 });
    inc = setFields(inc, { workItemId: undefined }, T0 + 2 * MIN, 'Bo');
    expect(last(inc).change).toEqual({ field: 'workItemId', old: 4711, new: null });
  });

  it('writes nothing for an unchanged value, a title, a chat id, or no actor', () => {
    const inc = fresh();
    const n = inc.entries.length;
    expect(setFields(inc, { services: 'san01' }, T0 + MIN, 'Bo').entries).toHaveLength(n);
    expect(setFields(inc, { title: 'New', chatId: 'c1' }, T0 + MIN, 'Bo').entries).toHaveLength(n);
    expect(setFields(inc, { services: 'other' }, T0 + MIN).entries).toHaveLength(n);
  });

  it('one commit of several fields logs one entry each', () => {
    const inc = setFields(fresh(), { services: 'a', impact: 'b', workItemId: 1 }, T0 + MIN, 'Bo');
    expect(changes(inc).map((e) => e.change!.field)).toEqual(['services', 'impact', 'workItemId']);
  });

  it('severity keeps its text and adds change to the same entry', () => {
    const before = fresh();
    const inc = setSeverity(before, 'SEV1', 'Bo', T0 + MIN);
    expect(inc.entries).toHaveLength(before.entries.length + 1);
    expect(last(inc).text).toBe('Severity changed from SEV2 to SEV1.');
    expect(last(inc).change).toEqual({ field: 'severity', old: 'SEV2', new: 'SEV1' });
  });

  it('severity changes still drive the milestone schedule', () => {
    const rules = resolveMilestoneRules();
    const su = rules.filter((r) => r.id === 'status-update');
    const low = setSeverity(
      createIncident({ title: 't', severity: 'SEV1' }, 'Ana', T0),
      'SEV3',
      'Ana',
      T0 + 10 * MIN,
    );
    const due = scheduleOf(low, su, T0 + 11 * MIN).filter((d) => d.ruleId === 'status-update');
    expect(due[0]!.dueAt).toBe(T0 + 4 * 60 * MIN); // the SEV3 cadence: the entry text still parses
  });

  it('roles', () => {
    let inc = setRole(fresh(), 'ic', 'Ana', 'Ana', T0 + MIN);
    inc = setRole(inc, 'ic', 'Bo', 'Ana', T0 + 2 * MIN);
    expect(last(inc).change).toEqual({ field: 'roles.ic', old: 'Ana', new: 'Bo' });
    inc = setRole(inc, 'tech', 'Cy', 'Ana', T0 + 3 * MIN);
    expect(last(inc).change).toEqual({ field: 'roles.tech', old: null, new: 'Cy' });
    inc = setRole(inc, 'tech', '', 'Ana', T0 + 4 * MIN);
    expect(last(inc).change).toEqual({ field: 'roles.tech', old: 'Cy', new: null });
  });

  it('clips old and new to 2,000 characters', () => {
    const inc = setFields(fresh(), { impact: 'y'.repeat(5000) }, T0 + MIN, 'Bo');
    expect((last(inc).change!.new as string).length).toBe(MAX_CHANGE_VALUE);
    expect(last(inc).text.length).toBeLessThan(400);
  });
});

describe('action removal is a tombstone', () => {
  const withAction = () =>
    addAction(fresh(), { text: 'Add vpxd alert', owner: 'Bo', due: '2027-01-01' }, T0 + MIN);

  it('keeps the action, marks who and when, and logs the text', () => {
    const inc = withAction();
    const id = inc.actions[0]!.id;
    const out = removeAction(inc, id, 'Cy', T0 + 5 * MIN);
    expect(out.actions).toHaveLength(1);
    expect(out.actions[0]).toMatchObject({ removedAt: T0 + 5 * MIN, removedBy: 'Cy' });
    expect(last(out)).toMatchObject({
      actor: 'Cy',
      source: 'system',
      change: { field: 'action.removed', old: 'Add vpxd alert', new: null },
    });
    expect(liveActions(out)).toEqual([]);
  });

  it('is a no-op for an unknown or already removed action, and the tombstone is read-only', () => {
    const inc = withAction();
    const id = inc.actions[0]!.id;
    expect(removeAction(inc, 'nope', 'Cy', T0)).toBe(inc);
    const out = removeAction(inc, id, 'Cy', T0 + MIN);
    expect(removeAction(out, id, 'Di', T0 + 2 * MIN)).toBe(out);
    expect(updateAction(out, id, { owner: 'Zed' }, T0 + 3 * MIN).actions[0]!.owner).toBe('Bo');
  });

  it('is skipped by the close checklist, the report and the record', () => {
    let inc = withAction();
    inc = setFields(inc, { impact: 'x' }, T0, undefined);
    inc = removeAction(inc, inc.actions[0]!.id, 'Cy', T0 + MIN);
    expect(closeBlockers(inc).join()).toContain('Add at least one follow-up action');
    expect(closeBlockers(inc).join()).not.toContain('owner and a due date (');
    const md = reportMarkdown(inc, T0 + 10 * MIN);
    expect(md).not.toContain('| ☐ | Add vpxd alert');
    expect(md).toContain('**Removed actions**');
    expect(md).toContain('| Add vpxd alert | Cy |');
    expect(incidentRecord(inc)).not.toContain('Follow-up actions already recorded');
  });

  it('does not count a removed unowned action against "owned"', () => {
    let inc = addAction(fresh(), { text: 'no owner' }, T0 + MIN);
    expect(closeBlockers(inc).join()).toContain('(1 missing)');
    inc = removeAction(inc, inc.actions[0]!.id, 'Cy', T0 + 2 * MIN);
    expect(closeBlockers(inc).join()).not.toContain('missing');
  });
});

describe('reopen keeps the closure', () => {
  const closed = () =>
    closeIncident(fresh(), 'Ana', T0 + 30 * MIN, { kind: 'false-positive', reason: 'Test alert' });

  it('pushes the closure with a stable id and logs the reopen', () => {
    const out = reopenIncident(closed(), 'Bo', T0 + 60 * MIN);
    expect(out.closedAt).toBeUndefined();
    expect(out.closure).toBeUndefined();
    expect(out.previousClosures).toHaveLength(1);
    expect(out.previousClosures![0]).toMatchObject({
      kind: 'false-positive',
      reason: 'Test alert',
      closedAt: T0 + 30 * MIN,
      closedBy: 'Ana',
      reopenedAt: T0 + 60 * MIN,
      reopenedBy: 'Bo',
    });
    expect(last(out).text).toBe('Incident reopened.');
    expect(last(out).change).toEqual({ field: 'reopen', old: 'false-positive', new: 'open' });
    // The same closure reopened in another browser gets the same id.
    expect(reopenIncident(closed(), 'Cy', T0 + 90 * MIN).previousClosures![0]!.id).toBe(
      out.previousClosures![0]!.id,
    );
  });

  it('keeps every closure over several reopens', () => {
    let inc = reopenIncident(closed(), 'Bo', T0 + 60 * MIN);
    inc = closeIncident(inc, 'Ana', T0 + 90 * MIN, { kind: 'false-positive', reason: 'Again' });
    inc = reopenIncident(inc, 'Bo', T0 + 120 * MIN);
    expect(inc.previousClosures!.map((p) => p.closedAt)).toEqual([T0 + 30 * MIN, T0 + 90 * MIN]);
    expect(new Set(inc.previousClosures!.map((p) => p.id)).size).toBe(2);
  });
});

describe('change entries cannot be struck', () => {
  it('refuses to strike or restore them and says so', () => {
    const inc = setSeverity(fresh(), 'SEV1', 'Bo', T0 + MIN);
    const e = last(inc);
    expect(canStrike(e)).toBe(false);
    expect(strikeEntry(inc, e.id, 'Cy', T0 + 2 * MIN, 'oops')).toBe(inc);
    const human = addEntry(inc, { category: 'note', text: 'hi' }, 'Ana', T0 + 3 * MIN);
    expect(canStrike(last(human))).toBe(true);
    expect(
      strikeEntry(human, last(human).id, 'Cy', T0 + 4 * MIN).entries.at(-1)!.struck,
    ).toBeTruthy();
  });
});

describe('merging audit entries and tombstones', () => {
  it("unions two browsers' change entries by id and lets the removal win", () => {
    const base = addAction(fresh(), { text: 'Fix it', owner: 'Bo', due: '2027-01-01' }, T0 + MIN);
    const id = base.actions[0]!.id;
    const a = setSeverity(removeAction(base, id, 'Ana', T0 + 5 * MIN), 'SEV1', 'Ana', T0 + 6 * MIN);
    const b = setFields(
      updateAction(base, id, { owner: 'Cy' }, T0 + 4 * MIN),
      { impact: 'Down' },
      T0 + 7 * MIN,
      'Bo',
    );
    const ab = mergeIncident(a, b, 'Ana', T0 + 10 * MIN).incident;
    const fields = changes(ab)
      .map((e) => e.change!.field)
      .sort();
    expect(fields).toEqual(['action.removed', 'impact', 'severity']);
    expect(ab.actions[0]).toMatchObject({ removedAt: T0 + 5 * MIN, removedBy: 'Ana' });
    // The other direction converges, and merging again changes nothing.
    const ba = mergeIncident(b, a, 'Bo', T0 + 10 * MIN).incident;
    expect(
      changes(ba)
        .map((e) => e.change!.field)
        .sort(),
    ).toEqual(fields);
    expect(ba.actions[0]!.removedAt).toBe(T0 + 5 * MIN);
    expect(mergeIncident(ab, a, 'Ana', T0 + 11 * MIN).changed).toBe(false);
  });

  it('keeps a previous closure once when both sides reopened it', () => {
    const closed = closeIncident(fresh(), 'Ana', T0 + 30 * MIN, {
      kind: 'false-positive',
      reason: 'r',
    });
    const a = reopenIncident(closed, 'Ana', T0 + 40 * MIN);
    const b = reopenIncident(closed, 'Bo', T0 + 41 * MIN);
    expect(mergeIncident(a, b, 'Ana', T0 + 50 * MIN).incident.previousClosures).toHaveLength(1);
  });
});
