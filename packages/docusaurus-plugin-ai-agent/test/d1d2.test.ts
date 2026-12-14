/** Plan D, slice S2: honest metrics (D1) and milestone integrity (D2). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  INCIDENT_VERSION,
  addEntry,
  closeBlockers,
  createIncident,
  markMilestone,
  meanMetrics,
  metrics,
  migrateIncidentV4,
  setMilestone,
  type Incident,
} from '../src/client/incident.js';
import {
  incidentExport,
  incidentRecord,
  metricValue,
  reportMarkdown,
} from '../src/client/incidentReport.js';
import { mergeIncident, parseIncidentExport } from '../src/client/importMerge.js';
import { adherence, resolveMilestoneRules, scheduleOf } from '../src/client/milestoneRules.js';

const T0 = Date.UTC(2026, 11, 12, 14, 0, 0);
const MIN = 60_000;
const fixture = (name: string) =>
  JSON.parse(
    readFileSync(join(import.meta.dirname, 'fixtures', 'storage', name), 'utf8'),
  ) as Incident;

describe('D1: unconfirmed times', () => {
  it('a new record is v4 and leaves detected unset (and impact start unless typed)', () => {
    const a = createIncident({ title: 'X' }, 'Ana', T0);
    expect(INCIDENT_VERSION).toBe(4);
    expect(a.v).toBe(4);
    expect(a.milestones).toEqual({ declared: T0 });
    const b = createIncident({ title: 'X', at: T0 - 5 * MIN }, 'Ana', T0);
    expect(b.milestones).toEqual({ impactStart: T0 - 5 * MIN, declared: T0 });
    expect(b.milestones.detected).toBeUndefined();
  });

  it('metrics report what is unconfirmed, never a 0 or a negative', () => {
    let inc = createIncident({ title: 'X' }, 'Ana', T0);
    inc = setMilestone(inc, 'resolved', T0 + 30 * MIN, 'Ana', T0 + 30 * MIN);
    let m = metrics(inc);
    expect(m.ttd).toBeUndefined();
    expect(m.tta).toBeUndefined();
    expect(m.ttr).toBeUndefined();
    expect(m.unconfirmed).toEqual(['ttd', 'tta', 'ttr']);
    expect(metricValue(m, 'ttr', '—')).toBe('unconfirmed');
    expect(metricValue(m, 'ttc', '—')).toBe('—'); // not mitigated: simply not there
    inc = setMilestone(inc, 'impactStart', T0 - 10 * MIN, 'Ana', T0 + 31 * MIN);
    inc = setMilestone(inc, 'detected', T0 - 4 * MIN, 'Ana', T0 + 32 * MIN);
    m = metrics(inc);
    expect(m).toMatchObject({ ttd: 6 * MIN, tta: 4 * MIN, ttr: 40 * MIN, unconfirmed: [] });
    // Detected before impact started would be negative: left out, not shown as a number.
    const odd = setMilestone(inc, 'detected', T0 - 20 * MIN, 'Ana', T0 + 33 * MIN);
    expect(metrics(odd).ttd).toBeUndefined();
  });

  it('meanMetrics leaves unconfirmed values out and says how many', () => {
    const done = (at?: number, detected?: number) => {
      let i = createIncident({ title: 'X', ...(at ? { at } : {}) }, 'Ana', T0);
      if (detected) i = setMilestone(i, 'detected', detected, 'Ana', T0 + MIN);
      return setMilestone(i, 'resolved', T0 + 60 * MIN, 'Ana', T0 + 60 * MIN);
    };
    const mean = meanMetrics([
      done(T0 - 10 * MIN, T0 - 5 * MIN),
      done(T0 - 30 * MIN, T0 - 10 * MIN),
      done(),
    ]);
    expect(mean.ttd).toBe(12.5 * MIN);
    expect(mean.count.ttd).toBe(2);
    expect(mean.unconfirmed.ttd).toBe(1);
    expect(mean.ttr).toBe(80 * MIN); // (70 + 90) / 2; the third has no impact start
    expect(mean.unconfirmed.ttr).toBe(1);
    expect(meanMetrics([done()]).ttr).toBeUndefined();
  });

  it('the close gate asks for both times for complete and external closures only', () => {
    let inc = createIncident({ title: 'X' }, 'Ana', T0);
    inc = setMilestone(inc, 'resolved', T0 + MIN, 'Ana', T0 + MIN);
    const times = 'Confirm when impact started and when it was detected.';
    expect(closeBlockers(inc, { kind: 'complete' })).toContain(times);
    expect(closeBlockers(inc, { kind: 'external', externalRef: 'P1' })).toEqual([times]);
    expect(closeBlockers(inc, { kind: 'false-positive', reason: 'blip' })).toEqual([]);
    inc = setMilestone(inc, 'impactStart', T0 - MIN, 'Ana', T0 + 2 * MIN);
    expect(closeBlockers(inc, { kind: 'external', externalRef: 'P1' })).toEqual([times]);
    inc = setMilestone(inc, 'detected', T0, 'Ana', T0 + 3 * MIN);
    expect(closeBlockers(inc, { kind: 'external', externalRef: 'P1' })).toEqual([]);
  });

  it('the report and the AI record say "unconfirmed", with the legacy value when there is one', () => {
    const v3 = migrateIncidentV4(fixture('incident.v3.json'));
    const md = reportMarkdown(v3, T0);
    const legacy = new Date(v3.unconfirmedMilestones!.detected!)
      .toISOString()
      .slice(0, 19)
      .replace('T', ' ');
    expect(md).toContain(`| Detected | unconfirmed (legacy: ${legacy}Z) |`);
    expect(md).toContain('| Time to detect (TTD) | unconfirmed |');
    expect(md).not.toMatch(/\| Time to detect \(TTD\) \| 0 s/);
    expect(incidentRecord(v3)).toContain(`Detected: unconfirmed (legacy: ${legacy}Z)`);
    expect(incidentRecord(v3)).toMatch(/Time to detect \(TTD\): unconfirmed/);
    // Declared without a legacy value: plain "unconfirmed".
    const fresh = createIncident({ title: 'X' }, 'Ana', T0);
    expect(reportMarkdown(fresh, T0)).toContain('| Impact started | unconfirmed |');
  });

  it('the export keeps metricsMs numeric and lists the unconfirmed ones beside it', () => {
    const fresh = createIncident({ title: 'X' }, 'Ana', T0);
    const out = incidentExport(setMilestone(fresh, 'resolved', T0, 'Ana', T0), 'https://s/', T0);
    expect(out.metricsMs).not.toHaveProperty('unconfirmed');
    expect(out.metricsUnconfirmed).toEqual(['ttd', 'tta', 'ttr']);
  });

  it('an imported v3 file is migrated before it is merged', () => {
    const v3 = fixture('incident.v3.json');
    const parsed = parseIncidentExport(
      JSON.stringify({ schema: 'ai-agent.incident/v1', incident: v3 }),
    );
    if ('error' in parsed) throw new Error(parsed.error);
    expect(parsed.incident.milestones).toEqual({ declared: v3.milestones.declared });
    expect(parsed.incident.unconfirmedMilestones?.impactStart).toBe(v3.milestones.impactStart);
    const r = mergeIncident(undefined, parsed.incident, 'Ana', T0);
    expect(r.incident.milestones.impactStart).toBeUndefined();
    // Merged into a v3 record in this browser: that one is migrated too, so no default time comes back.
    const merged = mergeIncident(v3, parsed.incident, 'Ana', T0).incident;
    expect(merged.milestones.impactStart).toBeUndefined();
    expect(merged.milestones.detected).toBeUndefined();
  });

  it('migration checks the text setMilestone really writes', () => {
    // Guard against the two drifting apart: the rule looks for these prefixes.
    let inc: Incident = { ...createIncident({ title: 'X' }, 'Ana', T0), v: 3 };
    inc = setMilestone(inc, 'impactStart', T0 - MIN, 'Ana', T0 + MIN);
    inc = setMilestone(inc, 'impactStart', T0 - 2 * MIN, 'Ana', T0 + 2 * MIN);
    inc = setMilestone(inc, 'detected', T0 - MIN, 'Ana', T0 + 3 * MIN);
    const texts = inc.entries.filter((e) => e.source === 'system').map((e) => e.text);
    expect(texts.some((t) => t.startsWith('Impact started at '))).toBe(true);
    expect(texts.some((t) => t.startsWith('Impact started time changed from '))).toBe(true);
    expect(texts.some((t) => t.startsWith('Detected at '))).toBe(true);
    const out = migrateIncidentV4(inc);
    expect(out.milestones).toMatchObject({ impactStart: T0 - 2 * MIN, detected: T0 - MIN });
    expect(out.unconfirmedMilestones).toBeUndefined();
  });
});

describe('D2: milestone integrity', () => {
  const rules = resolveMilestoneRules();
  const status = rules.find((r) => r.id === 'status-update')!;
  const open = () => ({
    ...createIncident({ title: 'X', severity: 'SEV1' }, 'Ana', T0),
    milestoneRules: rules,
  });
  const sched = (inc: Incident, now: number) =>
    scheduleOf(inc, rules, now).filter((d) => d.ruleId === 'status-update');

  it('compliance uses the recorded time: a backdated entry is late and flagged', () => {
    // SEV1: due 30 min after declared. It claims 14:20 but was written at 14:45.
    const inc = addEntry(
      open(),
      { category: 'comms', text: 'Posted update to #ops', at: T0 + 20 * MIN },
      'Ana',
      T0 + 45 * MIN,
    );
    const first = sched(inc, T0 + 50 * MIN)[0]!;
    expect(first.state).toBe('late');
    expect(first.backdated).toBe(true);
    expect(first.doneAt).toBe(T0 + 45 * MIN);
    expect(adherence(rules, sched(inc, T0 + 50 * MIN)).length).toBeGreaterThan(0);
  });

  it('an entry written promptly is not flagged, nor one backfilled by 5 minutes or less', () => {
    const prompt = addEntry(
      open(),
      { category: 'comms', text: 'Posted update' },
      'Ana',
      T0 + 10 * MIN,
    );
    expect(sched(prompt, T0 + 11 * MIN)[0]).toMatchObject({ state: 'done' });
    expect(sched(prompt, T0 + 11 * MIN)[0]!.backdated).toBeUndefined();
    const five = addEntry(
      open(),
      { category: 'comms', text: 'Posted update', at: T0 + 5 * MIN },
      'Ana',
      T0 + 10 * MIN,
    );
    expect(sched(five, T0 + 11 * MIN)[0]!.backdated).toBeUndefined();
    const six = addEntry(
      open(),
      { category: 'comms', text: 'Posted update', at: T0 + 4 * MIN },
      'Ana',
      T0 + 10 * MIN,
    );
    expect(sched(six, T0 + 11 * MIN)[0]!.backdated).toBe(true);
  });

  it('the report flags a backdated completion that was late', () => {
    let inc = addEntry(
      open(),
      { category: 'comms', text: 'Posted update', at: T0 + 20 * MIN },
      'Ana',
      T0 + 45 * MIN,
    );
    inc = setMilestone(inc, 'resolved', T0 + 50 * MIN, 'Ana', T0 + 50 * MIN);
    expect(reportMarkdown(inc, T0 + 60 * MIN)).toMatch(/Late \+\d+ min \(backdated\)/);
  });

  it('"will post soon" does not complete a comms rule; a sent update does', () => {
    for (const text of [
      'Will post an update soon',
      'going to send the status update shortly',
      'Update to follow, posting later',
    ]) {
      const inc = addEntry(open(), { category: 'comms', text }, 'Ana', T0 + 10 * MIN);
      expect(sched(inc, T0 + 11 * MIN)[0]!.state, text).not.toBe('done');
    }
    // Intent plus the sent text attached counts.
    const withText = addEntry(
      open(),
      { category: 'comms', text: 'Will post soon', detail: 'We are investigating.' },
      'Ana',
      T0 + 10 * MIN,
    );
    expect(sched(withText, T0 + 11 * MIN)[0]!.state).toBe('done');
    // A human comms entry is its own text.
    const sent = addEntry(
      open(),
      { category: 'comms', text: 'Posted to #ops: vCenter is down, next update 15:00Z' },
      'Ana',
      T0 + 10 * MIN,
    );
    expect(sched(sent, T0 + 11 * MIN)[0]!.state).toBe('done');
  });

  it('"done" on a comms rule needs the sent text; without it the rule stays open with a reason', () => {
    const bare = markMilestone(open(), status, { action: 'done' }, 'Ana', T0 + 10 * MIN);
    const first = sched(bare, T0 + 40 * MIN)[0]!;
    expect(first.state).toBe('overdue');
    expect(first.note).toMatch(/Attach it/);
    const spaces = markMilestone(
      open(),
      status,
      { action: 'done', detail: '   ' },
      'Ana',
      T0 + 10 * MIN,
    );
    expect(sched(spaces, T0 + 11 * MIN)[0]!.state).not.toBe('done');
    const ok = markMilestone(
      open(),
      status,
      { action: 'done', detail: 'Posted: investigating, next update 15:00Z' },
      'Ana',
      T0 + 10 * MIN,
    );
    expect(ok.entries.at(-1)!.detail).toMatch(/investigating/);
    expect(sched(ok, T0 + 11 * MIN)[0]!.state).toBe('done');
    expect(sched(ok, T0 + 11 * MIN)[0]!.note).toBeUndefined();
  });

  it('a skip still needs only its reason, and a rule that is not about comms needs no text', () => {
    const waived = markMilestone(
      open(),
      status,
      { action: 'waived', reason: 'on the bridge' },
      'Ana',
      T0 + 10 * MIN,
    );
    expect(sched(waived, T0 + 11 * MIN)[0]!.state).toBe('waived');
    const mgmt = rules.find((r) => r.id === 'mgmt-escalation')!;
    const done = markMilestone(open(), mgmt, { action: 'done' }, 'Ana', T0 + 10 * MIN);
    expect(
      scheduleOf(done, rules, T0 + 11 * MIN).find((d) => d.ruleId === 'mgmt-escalation')!.state,
    ).toBe('done');
  });
});

describe('D2 rulings: legacy textless marks and the narrower promise rule', () => {
  const rules = resolveMilestoneRules();
  const status = rules.find((r) => r.id === 'status-update')!;
  const open = () => ({
    ...createIncident({ title: 'X', severity: 'SEV1' }, 'Ana', T0),
    milestoneRules: rules,
  });
  const first = (inc: Incident, now = T0 + 11 * MIN) =>
    scheduleOf(inc, rules, now).find((d) => d.ruleId === 'status-update')!;

  it('a v3 textless comms done mark migrates flagged and still counts; a v4 one does not', () => {
    const v4 = markMilestone(open(), status, { action: 'done' }, 'Ana', T0 + 10 * MIN);
    expect(first(v4).state).not.toBe('done');
    const v3: Incident = { ...v4, v: 3, entries: v4.entries.map((e) => ({ ...e })) };
    const mig = migrateIncidentV4(v3);
    const mark = mig.entries.find((e) => e.milestone)!;
    expect(mark.milestone!.legacyNoText).toBe(true);
    expect(v3.entries.find((e) => e.milestone)!.milestone!.legacyNoText).toBeUndefined();
    const d = first(mig);
    expect(d.state).toBe('done');
    expect(d.legacyNoText).toBe(true);
    expect(reportMarkdown(mig, T0 + 20 * MIN)).toContain(
      'marked done before sent text was required',
    );
    // A mark with text, a skip and a struck mark are not flagged.
    const withText = markMilestone(open(), status, { action: 'done', detail: 'x' }, 'Ana', T0);
    expect(
      migrateIncidentV4({ ...withText, v: 3 }).entries.some((e) => e.milestone?.legacyNoText),
    ).toBe(false);
  });

  it('the flag survives a merge', () => {
    const v4 = markMilestone(open(), status, { action: 'done' }, 'Ana', T0 + 10 * MIN);
    const mig = migrateIncidentV4({ ...v4, v: 3 });
    const r = mergeIncident(mig, mig, 'Ana', T0 + 20 * MIN).incident;
    expect(r.entries.find((e) => e.milestone)!.milestone!.legacyNoText).toBe(true);
    const fresh = mergeIncident(undefined, mig, 'Ana', T0).incident;
    expect(fresh.entries.find((e) => e.milestone)!.milestone!.legacyNoText).toBe(true);
  });

  it('only an entry made wholly of promises is not a sent update', () => {
    const at = (text: string, detail?: string) =>
      first(
        addEntry(
          open(),
          { category: 'comms', text, ...(detail ? { detail } : {}) },
          'Ana',
          T0 + 10 * MIN,
        ),
      ).state;
    expect(at('will post soon')).not.toBe('done');
    expect(at('Going to send shortly.')).not.toBe('done');
    expect(at('DB failover in progress. Will post another update at 14:00.')).toBe('done');
    expect(at('will post soon', 'We are investigating.')).toBe('done');
  });
});
