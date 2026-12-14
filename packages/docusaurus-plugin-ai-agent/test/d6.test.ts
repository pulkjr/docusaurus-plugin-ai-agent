/** Plan D, slice S4: the handover bundle (D6). */
import { describe, expect, it } from 'vitest';
import {
  addEscalation,
  createIncident,
  updateEscalation,
  type Incident,
} from '../src/client/incident.js';
import {
  acceptHandover,
  buildHandoverSummary,
  handoversOf,
  pendingHandover,
  startHandover,
} from '../src/client/handover.js';
import { handoverBundle, reportMarkdown } from '../src/client/incidentReport.js';
import { mergeIncident, parseIncidentExport } from '../src/client/importMerge.js';
import { resolveMilestoneRules } from '../src/client/milestoneRules.js';

const T0 = Date.UTC(2026, 11, 12, 14, 0, 0);
const MIN = 60_000;
const HOUR = 60 * MIN;

const base = (): Incident => ({
  ...createIncident({ title: 'Storage latency' }, 'Ana', T0),
  milestoneRules: resolveMilestoneRules(),
});

const handedOver = () => startHandover(base(), 'Ana', T0 + 2 * HOUR);

describe('D6: summary', () => {
  it('lists unreleased escalations, overdue milestones and roles', () => {
    let inc = base();
    inc = addEscalation(
      inc,
      { kind: 'vendor', to: 'VMware support', reference: 'SR-1' },
      'Ana',
      T0,
    );
    inc = addEscalation(inc, { kind: 'team', to: 'Network' }, 'Ana', T0);
    const net = inc.escalations!.find((e) => e.to === 'Network')!;
    inc = updateEscalation(inc, net.id, { releasedAt: T0 + MIN }, 'Ana', T0 + MIN);
    const s = buildHandoverSummary(inc, T0 + 2 * HOUR);
    expect(s.openEscalations).toHaveLength(1);
    expect(s.openEscalations[0]).toContain('VMware support');
    expect(s.overdueMilestones.length).toBeGreaterThan(0);
    expect(s.overdueMilestones[0]).toMatch(/overdue/);
    expect(s.roles).toEqual({ ic: 'Ana' });
  });

  it('has nothing overdue right after declaring', () => {
    expect(buildHandoverSummary(base(), T0 + MIN).overdueMilestones).toEqual([]);
  });
});

describe('D6: the outgoing side', () => {
  it('logs "Handed over by X" before the bundle is built, so the bundle holds it', () => {
    const { incident, handover } = handedOver();
    const bundle = handoverBundle(incident, handover, 'https://x.test/', T0 + 2 * HOUR);
    const e = bundle.incident.entries.at(-1)!;
    expect(e.text).toBe('Handed over by Ana.');
    expect(e.change).toMatchObject({
      field: 'handover',
      old: 'Ana',
      new: null,
      reason: handover.id,
    });
    expect(e.detail).toContain('Overdue milestones:');
    expect(bundle.schema).toBe('ai-agent.incident/v1');
    expect(bundle.handover.from).toBe('Ana');
  });

  it('parses as an ordinary export and surfaces the handover', () => {
    const { incident, handover } = handedOver();
    const text = JSON.stringify(handoverBundle(incident, handover, 'https://x.test/', T0));
    const parsed = parseIncidentExport(text);
    expect('error' in parsed).toBe(false);
    if ('error' in parsed) return;
    expect(parsed.handover?.id).toBe(handover.id);
    expect(parsed.incident.id).toBe(incident.id);
    // A plain export has none.
    const plain = JSON.stringify({ schema: 'ai-agent.incident/v1', incident });
    const p2 = parseIncidentExport(plain);
    expect('error' in p2 || p2.handover === undefined).toBe(true);
  });

  it('ignores a malformed handover block', () => {
    const { incident } = handedOver();
    const text = JSON.stringify({ schema: 'ai-agent.incident/v1', incident, handover: { id: 3 } });
    const parsed = parseIncidentExport(text);
    expect('error' in parsed).toBe(false);
    if (!('error' in parsed)) expect(parsed.handover).toBeUndefined();
  });
});

describe('D6: accepting', () => {
  it('is pending until accepted, then sets the IC and logs both names', () => {
    const { incident, handover } = handedOver();
    expect(pendingHandover(incident)?.id).toBe(handover.id);
    const accepted = acceptHandover(incident, handover.id, 'Ben', T0 + 3 * HOUR);
    expect(accepted.roles.ic).toBe('Ben');
    expect(accepted.entries.at(-1)!.text).toBe('Ben accepted handover from Ana.');
    expect(pendingHandover(accepted)).toBeUndefined();
    expect(handoversOf(accepted)).toMatchObject([{ from: 'Ana', acceptedBy: [{ name: 'Ben' }] }]);
    expect(reportMarkdown(accepted, T0 + 4 * HOUR)).toContain('accepted by Ben');
  });

  it('is idempotent: the same name twice adds one entry', () => {
    const { incident, handover } = handedOver();
    const once = acceptHandover(incident, handover.id, 'Ben', T0 + 3 * HOUR);
    const twice = acceptHandover(once, handover.id, '  ben ', T0 + 4 * HOUR);
    expect(twice).toBe(once);
    expect(
      twice.entries.filter((e) => e.change?.field === 'handover' && e.change.new === 'Ben'),
    ).toHaveLength(1);
  });

  it('a different name makes a separate entry', () => {
    const { incident, handover } = handedOver();
    const a = acceptHandover(incident, handover.id, 'Ben', T0 + 3 * HOUR);
    const b = acceptHandover(a, handover.id, 'Cy', T0 + 4 * HOUR);
    expect(b.entries.filter((e) => e.change?.field === 'handover' && e.change.new)).toHaveLength(2);
    expect(b.roles.ic).toBe('Cy');
  });

  it('ignores an unknown handover id', () => {
    const { incident } = handedOver();
    expect(acceptHandover(incident, 'nope', 'Ben')).toBe(incident);
  });
});

describe('D6: merging bundles', () => {
  it('moves the IC to the acceptor on the outgoing side, without a conflict', () => {
    const { incident, handover } = handedOver();
    const bundle = JSON.parse(
      JSON.stringify(handoverBundle(incident, handover, 'https://x.test/', T0)),
    ) as { incident: Incident };
    const ben = mergeIncident(undefined, bundle.incident, 'Ben', T0 + 3 * HOUR).incident;
    const accepted = acceptHandover(ben, handover.id, 'Ben', T0 + 3 * HOUR);
    const back = mergeIncident(incident, accepted, 'Ana', T0 + 4 * HOUR);
    expect(back.incident.roles.ic).toBe('Ben');
    expect(back.conflicts.find((c) => c.field === 'roles.ic')).toBeUndefined();
    expect(pendingHandover(back.incident)).toBeUndefined();
    // Merging again changes nothing.
    expect(mergeIncident(back.incident, accepted, 'Ana', T0 + 5 * HOUR).changed).toBe(false);
  });

  it('two browsers accepting under the same name keep one entry', () => {
    const { incident, handover } = handedOver();
    const one = acceptHandover(incident, handover.id, 'Ben', T0 + 3 * HOUR);
    const two = acceptHandover(incident, handover.id, 'Ben', T0 + 3 * HOUR + 5 * MIN);
    const merged = mergeIncident(one, two, 'Ben', T0 + 4 * HOUR).incident;
    expect(
      merged.entries.filter((e) => e.change?.field === 'handover' && e.change.new === 'Ben'),
    ).toHaveLength(1);
    expect(merged.entries.filter((e) => e.change?.field === 'handover')).toHaveLength(2);
  });
});

describe('D6: a stale bundle', () => {
  it('importing the original bundle after accepting logs no conflict and changes nothing', () => {
    const { incident, handover } = handedOver();
    const ben = acceptHandover(incident, handover.id, 'Ben', T0 + 3 * HOUR);
    const again = mergeIncident(ben, incident, 'Ben', T0 + 4 * HOUR);
    expect(again.conflicts).toEqual([]);
    expect(again.changed).toBe(false);
    expect(again.incident.roles.ic).toBe('Ben');
  });
});
