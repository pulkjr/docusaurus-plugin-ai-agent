/** Plan D, slice S0: the v4 schema (types only, version still 3), the v<4 migration, merge rules and export stamps. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MAX_CHANGE_VALUE,
  addEntry,
  clipChange,
  createIncident,
  migrateIncidentV4,
  setMilestone,
  strikeEntry,
  type Incident,
} from '../src/client/incident.js';
import { incidentExport } from '../src/client/incidentReport.js';
import {
  mergeIncident,
  parseIncidentExport,
  parseWorklogExport,
  worklogExport,
} from '../src/client/importMerge.js';
import { dayExport } from '../src/client/adoExport.js';
import { environmentStamp } from '../src/client/envConfig.js';
import { siteBackup } from '../src/client/siteStorage.js';
import { createRun, groupByDay, toggleStep } from '../src/client/worklog.js';

const T0 = Date.UTC(2026, 11, 1, 9, 0);
const MIN = 60_000;
const fixture = (name: string) =>
  JSON.parse(
    readFileSync(join(import.meta.dirname, 'fixtures', 'storage', name), 'utf8'),
  ) as Incident;

describe('clipChange', () => {
  it('clips old and new to 2,000 characters and leaves short values alone', () => {
    const long = 'x'.repeat(5000);
    const c = clipChange({ field: 'impact', old: long, new: 'short', reason: 'r' });
    expect((c.old as string).length).toBe(MAX_CHANGE_VALUE);
    expect(c.old).toMatch(/…$/);
    expect(c.new).toBe('short');
    expect(c.reason).toBe('r');
  });
  it('keeps numbers and null, and does not add missing keys', () => {
    expect(clipChange({ field: 'workItemId', old: null, new: 42 })).toEqual({
      field: 'workItemId',
      old: null,
      new: 42,
    });
    expect(clipChange({ field: 'reopen' })).toEqual({ field: 'reopen' });
  });
});

describe('migrateIncidentV4', () => {
  // A record as v3 wrote it: impact start and detected defaulted to the declared-at time.
  const v3 = (): Incident => ({
    ...createIncident({ title: 'T', at: T0 - 10 * MIN }, 'Ana', T0),
    v: 3,
    milestones: { impactStart: T0 - 10 * MIN, detected: T0 - 10 * MIN, declared: T0 },
  });

  it('moves the default impact start and detected time to unconfirmed, keeping declared', () => {
    const inc = { ...v3(), v: 3 };
    const out = migrateIncidentV4(inc);
    expect(out.milestones).toEqual({ declared: T0 });
    expect(out.unconfirmedMilestones).toEqual({
      impactStart: T0 - 10 * MIN,
      detected: T0 - 10 * MIN,
    });
    expect(inc.milestones.impactStart).toBe(T0 - 10 * MIN); // the input is not changed
  });

  it('keeps a time confirmed by an unstruck setMilestone entry', () => {
    let inc = { ...v3(), v: 3 };
    inc = setMilestone(inc, 'impactStart', T0 - 20 * MIN, 'Ana', T0 + MIN);
    const out = migrateIncidentV4(inc);
    expect(out.milestones.impactStart).toBe(T0 - 20 * MIN);
    expect(out.milestones.detected).toBeUndefined();
    expect(out.unconfirmedMilestones).toEqual({ detected: T0 - 10 * MIN });
  });

  it('treats a struck setMilestone entry as unconfirmed', () => {
    let inc = { ...v3(), v: 3 };
    inc = setMilestone(inc, 'detected', T0 - 5 * MIN, 'Ana', T0 + MIN);
    const id = inc.entries.find((e) => e.text.startsWith('Detected'))!.id;
    inc = strikeEntry(inc, id, 'Bo', T0 + 2 * MIN);
    const out = migrateIncidentV4(inc);
    expect(out.milestones.detected).toBeUndefined();
    expect(out.unconfirmedMilestones?.detected).toBe(T0 - 5 * MIN);
  });

  it('treats 0 as unset and nothing is stored for it', () => {
    const inc = { ...v3(), v: 3, milestones: { impactStart: 0, detected: 0, declared: T0 } };
    const out = migrateIncidentV4(inc);
    expect(out.milestones).toEqual({ declared: T0 });
    expect(out.unconfirmedMilestones).toBeUndefined();
  });

  it('does not touch v4 records, nor lose any entry', () => {
    const v4 = { ...fixture('incident.v3-extended.json'), v: 4 };
    expect(migrateIncidentV4(v4)).toBe(v4);
    const old = fixture('incident.v3.json');
    const out = migrateIncidentV4(old);
    expect(out.entries).toEqual(old.entries);
    expect(out.unconfirmedMilestones).toEqual({
      impactStart: old.milestones.impactStart,
      detected: old.milestones.detected,
    });
  });
});

describe('merge rules for v4 fields', () => {
  const NOW = T0 + 60 * MIN;
  const local = (): Incident => ({
    ...createIncident({ title: 'T', at: T0 }, 'Ana', T0),
    id: 'inc-1',
    v: 4,
  });
  const merge = (l: Incident, i: Incident) => mergeIncident(l, i, 'Ana', NOW);
  const act = (extra = {}) => ({
    id: 'a1',
    text: 'Fix',
    owner: 'Bo',
    priority: 'P2' as const,
    done: false,
    createdAt: T0,
    ...extra,
  });
  const closure = (id: string) => ({
    id,
    kind: 'external' as const,
    externalRef: 'W-1',
    closedAt: T0 + MIN,
    closedBy: 'Ana',
    reopenedAt: T0 + 2 * MIN,
    reopenedBy: 'Bo',
  });

  it('unions previousClosures by id', () => {
    const l = { ...local(), previousClosures: [closure('c1')] };
    const i = { ...local(), previousClosures: [closure('c1'), closure('c2')] };
    const r = merge(l, i);
    expect(r.incident.previousClosures?.map((c) => c.id)).toEqual(['c1', 'c2']);
    expect(r.conflicts).toEqual([]);
  });

  it('removed wins for actions, keeping the earliest removal', () => {
    const l = { ...local(), actions: [act()] };
    const i = { ...local(), actions: [act({ removedAt: T0 + 5 * MIN, removedBy: 'Bo' })] };
    const r = merge(l, i);
    expect(r.incident.actions[0]).toMatchObject({ removedAt: T0 + 5 * MIN, removedBy: 'Bo' });
    const l2 = { ...local(), actions: [act({ removedAt: T0 + 9 * MIN, removedBy: 'Cy' })] };
    const r2 = merge(l2, i);
    expect(r2.incident.actions[0]).toMatchObject({ removedAt: T0 + 5 * MIN, removedBy: 'Bo' });
    expect(r2.conflicts).toEqual([]);
  });

  it('unions itsm.change (existing first, deduped) and fills other itsm fields', () => {
    const l = { ...local(), itsm: { incident: 'INC1', change: ['CHG1', 'CHG2'] } };
    const i = {
      ...local(),
      itsm: {
        incident: 'INC1',
        change: ['CHG2', 'CHG3'],
        problem: 'PRB1',
        changeRelated: 'yes' as const,
      },
    };
    const r = merge(l, i);
    expect(r.incident.itsm).toEqual({
      incident: 'INC1',
      change: ['CHG1', 'CHG2', 'CHG3'],
      problem: 'PRB1',
      changeRelated: 'yes',
    });
    expect(r.conflicts).toEqual([]);
  });

  it('keeps this browser’s itsm value and logs a conflict when both differ', () => {
    const l = { ...local(), itsm: { incident: 'INC1' } };
    const i = { ...local(), itsm: { incident: 'INC2' } };
    const r = merge(l, i);
    expect(r.incident.itsm?.incident).toBe('INC1');
    expect(r.conflicts.map((c) => c.field)).toEqual(['itsm.incident']);
  });

  it('merges unconfirmedMilestones per key', () => {
    const l = { ...local(), unconfirmedMilestones: { impactStart: T0 } };
    const i = { ...local(), unconfirmedMilestones: { impactStart: T0 + 1, detected: T0 + 2 } };
    const r = merge(l, i);
    expect(r.incident.unconfirmedMilestones).toEqual({ impactStart: T0, detected: T0 + 2 });
    expect(r.conflicts.map((c) => c.field)).toEqual(['unconfirmedMilestones.impactStart']);
  });

  it('fills review authorship fields and keeps the earliest signoffOverride', () => {
    const o1 = { reason: 'Only one on call', by: 'Ana', at: T0 + 9 * MIN };
    const o2 = { reason: 'Alone on shift', by: 'Bo', at: T0 + 3 * MIN };
    const l = {
      ...local(),
      review: {
        draft: '',
        draftedBy: 'Ana',
        reviewedAt: o1.at,
        reviewedBy: 'Ana',
        signoffOverride: o1,
      },
    };
    const i = {
      ...local(),
      review: {
        draft: '',
        draftedBy: 'Ana',
        lastEditedBy: 'Bo',
        lastEditedAt: T0,
        reviewedAt: o2.at,
        reviewedBy: 'Bo',
        signoffOverride: o2,
      },
    };
    const r = merge(l, i);
    expect(r.incident.review).toMatchObject({
      draftedBy: 'Ana',
      lastEditedBy: 'Bo',
      lastEditedAt: T0,
      reviewedBy: 'Bo',
      signoffOverride: o2,
    });
    expect(r.conflicts).toEqual([]);
    // Missing on one side: the other is kept.
    const only = merge({ ...local(), review: { draft: '' } }, i);
    expect(only.incident.review.signoffOverride).toEqual(o2);
  });

  it('carries change and utcOffsetMinutes on entries merged by id', () => {
    const l = local();
    const e = {
      ...addEntry(
        local(),
        { category: 'triage', text: 'Severity changed from SEV2 to SEV1.', source: 'system' },
        'Ana',
        T0 + MIN,
      ).entries.at(-1)!,
      change: { field: 'severity' as const, old: 'SEV2', new: 'SEV1' },
      utcOffsetMinutes: -300,
    };
    const r = merge(l, { ...local(), entries: [...local().entries, e] });
    expect(r.incident.entries.find((x) => x.id === e.id)).toMatchObject({
      change: e.change,
      utcOffsetMinutes: -300,
    });
  });

  it('re-importing the same v4 export is a no-op', () => {
    const v4 = { ...fixture('incident.v3-extended.json'), v: 4 };
    const parsed = parseIncidentExport(JSON.stringify(incidentExport(v4, 'https://s/', T0)));
    if ('error' in parsed) throw new Error(parsed.error);
    const r = merge(v4, parsed.incident);
    expect(r.changed).toBe(false);
    expect(r.conflicts).toEqual([]);
    expect(r.incident).toBe(v4);
  });

  it('importing an older v3 export into the v4 record of the same incident is no conflict', () => {
    const v3 = fixture('incident.v3.json');
    const v4: Incident = {
      ...migrateIncidentV4(v3),
      v: 4,
      itsm: { incident: 'INC1', change: ['CHG1'] },
      previousClosures: [closure('c1')],
      review: { ...v3.review, draftedBy: 'Ana' },
      actions: v3.actions.map((a) => ({ ...a, removedAt: T0, removedBy: 'Bo' })),
    };
    const r = merge(v4, v3);
    expect(r.conflicts).toEqual([]);
    expect(r.changed).toBe(false);
  });

  it('importing a v4 export into a v3 record fills the new fields without conflicts', () => {
    const v3 = fixture('incident.v3.json');
    const v4 = { ...fixture('incident.v3-extended.json'), id: v3.id };
    const r = merge(v3, v4);
    expect(r.incident.itsm?.change).toEqual(['CHG0012345', 'CHG0012346']);
    expect(r.incident.previousClosures).toHaveLength(1);
    expect(r.incident.v).toBe(4); // the local record was migrated before the merge
  });
});

describe('export environment stamp', () => {
  const inc = fixture('incident.v3-extended.json');

  it('environmentStamp gives nothing for an unknown label', () => {
    expect(environmentStamp(undefined)).toEqual({});
    expect(environmentStamp(null)).toEqual({});
    expect(environmentStamp('  ')).toEqual({});
    expect(environmentStamp('Production')).toEqual({ environment: { label: 'Production' } });
  });

  it('the incident export carries it, and omits it when unknown', () => {
    expect(incidentExport(inc, 'https://s/', T0, 'Production').environment).toEqual({
      label: 'Production',
    });
    expect('environment' in incidentExport(inc, 'https://s/', T0)).toBe(false);
  });

  it('parseIncidentExport accepts v1 exports with and without environment', () => {
    for (const label of ['Production', undefined]) {
      const text = JSON.stringify(incidentExport(inc, 'https://s/', T0, label));
      expect(text.includes('"environment"')).toBe(label !== undefined);
      const r = parseIncidentExport(text);
      expect('incident' in r && r.incident.id).toBe(inc.id);
      expect(JSON.parse(text).schema).toBe('ai-agent.incident/v1');
    }
  });

  it('the worklog export carries it and still imports', () => {
    const run = createRun(
      { url: '/p/', title: 'P', steps: [{ title: 'S', url: '/p/1' }] },
      'H',
      T0,
    );
    const out = worklogExport([run], 'https://s/', T0, 'Test');
    expect(out.environment).toEqual({ label: 'Test' });
    expect(out.schema).toBe('ai-agent.worklog/v1');
    const r = parseWorklogExport(JSON.stringify(out));
    expect('runs' in r && r.runs).toHaveLength(1);
    expect('environment' in worklogExport([run], 'https://s/', T0)).toBe(false);
  });

  it('the ADO day export carries it', () => {
    const run = toggleStep(
      createRun({ url: '/p/', title: 'P', steps: [{ title: 'S', url: '/p/1' }] }, 'H', T0, 7),
      1,
      T0 + MIN,
    );
    const day = groupByDay([run])[0]!;
    const out = dayExport(day, {
      siteUrl: 'https://s/',
      allRuns: [run],
      now: T0,
      environmentLabel: 'Production',
    });
    expect(out.environment).toEqual({ label: 'Production' });
    expect(
      'environment' in dayExport(day, { siteUrl: 'https://s/', allRuns: [run], now: T0 }),
    ).toBe(false);
  });

  it('the backup export carries it', () => {
    const b = siteBackup(undefined, undefined, 'https://s/', '/', T0, 'Production');
    expect(b.environment).toEqual({ label: 'Production' });
    expect('environment' in siteBackup(undefined, undefined, 'https://s/', '/', T0)).toBe(false);
  });
});
