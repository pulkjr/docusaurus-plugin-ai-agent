import { describe, expect, it } from 'vitest';
import { listQuarantined } from '../src/client/siteStorage.js';
import {
  addAction,
  addEscalation,
  engageTimes,
  escalationsOf,
  parseEscalate,
  updateEscalation,
  addEntry,
  closeBlockers,
  closeIncident,
  createIncident,
  createIncidentStorage,
  editEntry,
  formatClock,
  formatDuration,
  loggedPage,
  makeRef,
  meanMetrics,
  metrics,
  parseNote,
  parseUtc,
  reopenIncident,
  setMilestone,
  setReview,
  setItsm,
  setRole,
  setSeverity,
  sortedEntries,
  statusOf,
  strikeEntry,
  strikeHistory,
  updateAction,
  utcStamp,
  INCIDENT_PREFIX,
  type Incident,
} from '../src/client/incident.js';
import {
  draftMessages,
  escalationLine,
  incidentContext,
  reportEntries,
  reportMarkdown,
  suggestedActions,
} from '../src/client/incidentReport.js';

const T0 = Date.UTC(2026, 11, 12, 14, 0, 0); // 2026-12-12 14:00:00Z
const MIN = 60_000;

class MemStorage implements Storage {
  m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  clear() {
    this.m.clear();
  }
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  key(i: number) {
    return [...this.m.keys()][i] ?? null;
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
}

function sample(): Incident {
  let inc = createIncident(
    { title: 'vCenter down', severity: 'SEV1', symptom: 'vSphere client 503', at: T0 - 10 * MIN },
    'Ana',
    T0,
  );
  inc = setMilestone(inc, 'detected', T0 - 10 * MIN, 'Ana', T0);
  inc = addEntry(inc, { category: 'triage', text: 'vpxd stopped on vc01' }, 'Ana', T0 + 5 * MIN);
  inc = addEntry(
    inc,
    { category: 'mitigation', text: 'Restarted vpxd', detail: 'service-control --start vpxd\nOK' },
    'Ana',
    T0 + 9 * MIN,
  );
  inc = setMilestone(inc, 'mitigated', T0 + 10 * MIN, 'Ana', T0 + 10 * MIN);
  inc = setMilestone(inc, 'resolved', T0 + 40 * MIN, 'Ana', T0 + 40 * MIN);
  return inc;
}

describe('time helpers', () => {
  it('formats UTC and refs', () => {
    expect(utcStamp(T0)).toBe('2026-12-12 14:00:00Z');
    expect(makeRef(T0 + 32 * MIN)).toBe('INC-20261212-1432');
    expect(formatClock(3_725_000)).toBe('01:02:05');
    expect(formatDuration(65 * MIN)).toBe('1 h 05 min');
    expect(formatDuration(40_000)).toBe('40 s');
  });

  it('parses UTC input, including bare times as the latest past one', () => {
    expect(parseUtc('2026-12-12 13:05')).toBe(T0 - 55 * MIN);
    expect(parseUtc('2026-12-12T13:05:00Z')).toBe(T0 - 55 * MIN);
    expect(parseUtc('13:05', T0)).toBe(T0 - 55 * MIN);
    // 23:50 "now" at 14:00 means yesterday
    expect(parseUtc('23:50', T0)).toBe(Date.UTC(2026, 11, 11, 23, 50));
    expect(parseUtc('2026-02-31 10:00')).toBeUndefined();
    expect(parseUtc('25:00')).toBeUndefined();
    expect(parseUtc('soon')).toBeUndefined();
  });

  it('reads a category prefix on quick notes', () => {
    expect(parseNote('m: restarted vpxd')).toEqual({
      category: 'mitigation',
      text: 'restarted vpxd',
    });
    expect(parseNote('[comms] posted update')).toEqual({
      category: 'comms',
      text: 'posted update',
    });
    expect(parseNote('Resolution: all green')).toEqual({
      category: 'resolution',
      text: 'all green',
    });
    // Not a category: the whole text is the note.
    expect(parseNote('host: esx01 is down')).toEqual({
      category: 'note',
      text: 'host: esx01 is down',
    });
    expect(parseNote('re: thing', 'triage')).toEqual({ category: 'triage', text: 're: thing' });
  });
});

describe('incident record', () => {
  it('declares with milestones, IC and a detection entry at impact start', () => {
    const inc = createIncident({ title: 'X', symptom: 'alert', at: T0 - 5 * MIN }, 'Ana', T0);
    expect(inc.severity).toBe('SEV2');
    expect(inc.roles.ic).toBe('Ana');
    // Only what the declarer typed is known; detected stays unconfirmed (plan D1).
    expect(inc.milestones).toEqual({ impactStart: T0 - 5 * MIN, declared: T0 });
    expect(createIncident({ title: 'Y' }, 'Ana', T0).milestones).toEqual({ declared: T0 });
    const [first, second] = sortedEntries(inc);
    expect(first).toMatchObject({
      category: 'detection',
      text: 'alert',
      at: T0 - 5 * MIN,
      recordedAt: T0,
    });
    expect(second).toMatchObject({ source: 'system', category: 'triage' });
    expect(statusOf(inc)).toBe('active');
  });

  it('never accepts entries in the future and keeps attached output', () => {
    let inc = createIncident({ title: 'X' }, 'Ana', T0);
    inc = addEntry(inc, { category: 'note', text: 'later', at: T0 + 60 * MIN }, 'Ana', T0);
    expect(inc.entries.at(-1)!.at).toBe(T0);
    inc = addEntry(inc, { category: 'triage', text: '', detail: 'df -h\n/ 99%' }, 'Ana', T0);
    expect(inc.entries.at(-1)).toMatchObject({ text: '(output attached)', detail: 'df -h\n/ 99%' });
    expect(addEntry(inc, { category: 'note', text: '  ' }, 'Ana', T0)).toBe(inc);
  });

  it('keeps every strike and restore (A8)', () => {
    let inc = createIncident({ title: 'X' }, 'Ana', T0);
    inc = addEntry(inc, { category: 'note', text: 'vc02 down' }, 'Ana', T0 + MIN);
    const id = inc.entries.at(-1)!.id;
    const entry = () => inc.entries.find((e) => e.id === id)!;
    inc = strikeEntry(inc, id, 'Bo', T0 + 2 * MIN, 'wrong vCenter');
    inc = strikeEntry(inc, id, 'Cy', T0 + 3 * MIN);
    inc = strikeEntry(inc, id, 'Bo', T0 + 4 * MIN, 'really wrong');
    expect(entry().strikes).toEqual([
      { at: T0 + 2 * MIN, actor: 'Bo', action: 'strike', reason: 'wrong vCenter' },
      { at: T0 + 3 * MIN, actor: 'Cy', action: 'restore' },
      { at: T0 + 4 * MIN, actor: 'Bo', action: 'strike', reason: 'really wrong' },
    ]);
    expect(entry().struck).toEqual({ at: T0 + 4 * MIN, actor: 'Bo', reason: 'really wrong' });
  });

  it('seeds the history of an entry struck before v2', () => {
    const legacy = { struck: { at: 5, actor: 'Bo' } };
    expect(strikeHistory(legacy)).toEqual([{ at: 5, actor: 'Bo', action: 'strike' }]);
    let inc = createIncident({ title: 'X' }, 'Ana', T0);
    inc = addEntry(inc, { category: 'note', text: 'n' }, 'Ana', T0 + MIN);
    const id = inc.entries.at(-1)!.id;
    inc = {
      ...inc,
      entries: inc.entries.map((e) =>
        e.id === id ? { ...e, struck: { at: T0 + 2 * MIN, actor: 'Bo' } } : e,
      ),
    };
    inc = strikeEntry(inc, id, 'Cy', T0 + 3 * MIN);
    expect(inc.entries.find((e) => e.id === id)!.strikes).toEqual([
      { at: T0 + 2 * MIN, actor: 'Bo', action: 'strike' },
      { at: T0 + 3 * MIN, actor: 'Cy', action: 'restore' },
    ]);
  });

  it('keeps edit history and strikes instead of deleting', () => {
    let inc = createIncident({ title: 'X' }, 'Ana', T0);
    inc = addEntry(inc, { category: 'note', text: 'vc02 down' }, 'Ana', T0 + MIN);
    const id = inc.entries.at(-1)!.id;
    inc = editEntry(inc, id, 'vc01 down', 'Bo', T0 + 2 * MIN);
    expect(inc.entries.at(-1)).toMatchObject({
      text: 'vc01 down',
      revisions: [{ at: T0 + 2 * MIN, actor: 'Bo', text: 'vc02 down' }],
    });
    inc = strikeEntry(inc, id, 'Bo', T0 + 3 * MIN);
    expect(inc.entries.find((e) => e.id === id)!.struck).toMatchObject({ actor: 'Bo' });
    expect(reportEntries(inc).some((e) => e.id === id)).toBe(false);
    inc = strikeEntry(inc, id, 'Bo', T0 + 4 * MIN);
    expect(inc.entries.find((e) => e.id === id)!.struck).toBeUndefined();
    // System entries cannot be edited.
    const sysId = inc.entries.find((e) => e.source === 'system')!.id;
    expect(
      editEntry(inc, sysId, 'tampered', 'Bo').entries.find((e) => e.id === sysId)!.text,
    ).not.toBe('tampered');
  });

  it('logs severity, role and milestone changes', () => {
    let inc = createIncident({ title: 'X', at: T0 - 5 * MIN }, 'Ana', T0);
    inc = setSeverity(inc, 'SEV1', 'Ana', T0 + MIN);
    inc = setRole(inc, 'comms', 'Cy', 'Ana', T0 + MIN);
    inc = setMilestone(inc, 'impactStart', T0 - 20 * MIN, 'Ana', T0 + 2 * MIN);
    const texts = inc.entries.map((e) => e.text);
    expect(texts).toContain('Severity changed from SEV2 to SEV1.');
    expect(texts).toContain('Communications lead: Cy.');
    expect(texts.some((t) => t.startsWith('Impact started time changed from'))).toBe(true);
    expect(setSeverity(inc, 'SEV1', 'Ana')).toBe(inc);
  });

  it('computes TTD/TTA/TTC/TTR from milestones', () => {
    const inc = sample();
    expect(metrics(inc)).toEqual({
      ttd: 0,
      tta: 10 * MIN,
      ttc: 20 * MIN,
      ttr: 50 * MIN,
      unconfirmed: [],
    });
    expect(statusOf(inc)).toBe('resolved');
    const other = setMilestone(sample(), 'resolved', T0 + 70 * MIN, 'Ana', T0 + 70 * MIN);
    expect(meanMetrics([inc, other]).ttr).toBe(65 * MIN);
  });

  it('blocks closing until the review and actions are done', () => {
    let inc = sample();
    expect(closeBlockers(inc)).toEqual([
      'Describe the business / customer impact.',
      'Record the ITSM incident reference and whether a change was involved (with its reference when it was).',
      'Write the review (or draft it with AI).',
      'Have a person review and sign off the draft.',
      'Add at least one follow-up action, or record why none is needed.',
    ]);
    inc = { ...inc, impact: 'Admins could not manage VMs' };
    inc = setReview(inc, { draft: '## Executive summary\nx' });
    inc = addAction(inc, { text: 'Alert on vpxd' });
    expect(closeBlockers(inc)).toEqual([
      'Record the ITSM incident reference and whether a change was involved (with its reference when it was).',
      'Have a person review and sign off the draft.',
      'Give every follow-up action an owner and a due date (1 missing).',
    ]);
    inc = setReview(inc, { reviewedAt: T0, reviewedBy: 'Ana' });
    inc = setItsm(inc, { incident: 'INC1', changeRelated: 'no' }, 'Ana', T0);
    inc = updateAction(inc, inc.actions[0]!.id, { owner: 'Bo', due: '2027-01-15' });
    expect(closeBlockers(inc)).toEqual([]);
    // Editing the text afterwards needs a new sign-off.
    expect(setReview(inc, { draft: 'changed' }).review.reviewedAt).toBeUndefined();
    const closed = closeIncident(inc, 'Ana', T0 + 2 * 86_400_000);
    expect(statusOf(closed)).toBe('closed');
    expect(statusOf(reopenIncident(closed, 'Ana'))).toBe('resolved');
  });

  it('knows which pages were already logged as opened', () => {
    let inc = createIncident({ title: 'X' }, 'Ana', T0);
    inc = addEntry(
      inc,
      {
        category: 'triage',
        source: 'system',
        text: 'Opened page: A.',
        link: { url: '/a', title: 'A' },
      },
      'Ana',
      T0,
    );
    expect(loggedPage(inc, '/a')).toBe(true);
    expect(loggedPage(inc, '/b')).toBe(false);
  });
});

describe('incident storage', () => {
  it('never deletes an incident, open or closed, and quarantines unreadable ones', () => {
    const ls = new MemStorage();
    const s = createIncidentStorage(ls);
    const open = sample();
    const closed = closeIncident(sample(), 'Ana', T0);
    expect(s.save(open)).toBe(true);
    s.save(closed);
    ls.setItem(INCIDENT_PREFIX + 'junk', '{not json');
    const all = s.loadAll();
    expect(all.map((i) => i.id).sort()).toEqual([open.id, closed.id].sort());
    // Unreadable records are moved aside, never destroyed.
    expect(ls.getItem(INCIDENT_PREFIX + 'junk')).toBeNull();
    expect(listQuarantined(ls)).toMatchObject([
      { key: INCIDENT_PREFIX + 'junk', reason: 'not JSON', raw: '{not json' },
    ]);
    s.setActiveId(open.id);
    expect(s.getActiveId()).toBe(open.id);
    s.setActor('  Ana  ');
    expect(s.getActor()).toBe('Ana');
  });

  it('reports a failed save', () => {
    const ls = new MemStorage();
    ls.setItem = () => {
      throw new Error('QuotaExceededError');
    };
    expect(createIncidentStorage(ls).save(sample())).toBe(false);
    expect(createIncidentStorage(undefined).save(sample())).toBe(false);
  });
});

describe('incident report', () => {
  it('builds markdown with metrics, timeline and draft marker', () => {
    let inc = sample();
    inc = setReview(inc, { draft: '## Executive summary\nvpxd crashed.\n\n## Root cause\nTBD' });
    inc = addAction(inc, {
      text: 'Alert | on vpxd',
      owner: 'Bo',
      due: '2027-01-15',
      priority: 'P1',
    });
    const md = reportMarkdown(inc, T0 + 50 * MIN);
    expect(md).toContain('# After-action report: vCenter down');
    expect(md).toContain('> **Draft.**');
    expect(md).toContain('| Time to resolve (TTR) | 50 min |');
    expect(md).toContain('### Executive summary'); // demoted under the report
    expect(md).toContain('| ☐ | Alert \\| on vpxd | Bo | 2027-01-15 | P1 | — |');
    expect(md).toContain('| 14:05:00Z | Triage | Ana | vpxd stopped on vc01 |');
    expect(md).toContain(
      '| 13:50:00Z † recorded 14:00:00Z | Detection | Ana | vSphere client 503 |',
    );
    // Detection entry was backfilled to the impact start (10 min before it was written).
    expect(md).toContain('† Logged after the fact');
    const reviewed = reportMarkdown(setReview(inc, { reviewedAt: T0, reviewedBy: 'Ana' }), T0);
    expect(reviewed).toContain('Reviewed by Ana');
    expect(reviewed).not.toContain('**Draft.**');
  });

  it('gives the agent a bounded context, newest entries kept', () => {
    let inc = sample();
    for (let i = 0; i < 200; i++) {
      inc = addEntry(
        inc,
        { category: 'note', text: `note ${i} ${'x'.repeat(40)}` },
        'Ana',
        T0 + i * 1000,
      );
    }
    const ctx = incidentContext(inc, 2000, T0 + 60 * MIN);
    expect(ctx.length).toBeLessThan(2300);
    expect(ctx).toContain('Severity: SEV1');
    expect(ctx).toContain('earlier entries left out');
    expect(ctx).toContain('Restarted vpxd'); // latest by time
  });

  it('drafting prompt carries the record and the rules', () => {
    const [sys, user] = draftMessages(sample(), 'Escalate to on-call');
    expect(sys!.content).toContain('blameless');
    expect(sys!.content).toContain('## Root cause');
    expect(sys!.content).toContain('Escalate to on-call');
    expect(user!.content).toContain('<incident-record>');
    expect(user!.content).toContain('service-control --start vpxd');
    expect(user!.content).toContain('Time to resolve (TTR): 50 min');
  });

  it('reads suggested follow-up actions from a draft', () => {
    const draft = [
      '## What went well',
      '- fast restart',
      '## Suggested follow-up actions',
      '- **Add vpxd alert** at 85% memory [P1]',
      '1. Update the vCenter restart runbook [p2].',
      '- Review on-call rota',
      '## Open questions',
      '- why?',
    ].join('\n');
    expect(suggestedActions(draft)).toEqual([
      { text: 'Add vpxd alert at 85% memory', priority: 'P1' },
      { text: 'Update the vCenter restart runbook', priority: 'P2' },
      { text: 'Review on-call rota', priority: 'P2' },
    ]);
    expect(suggestedActions('## Suggested follow-up actions\n- Last one [P3]')).toEqual([
      { text: 'Last one', priority: 'P3' },
    ]);
    expect(suggestedActions('no sections')).toEqual([]);
  });
});

describe('escalations', () => {
  const withVendor = () =>
    addEscalation(
      sample(),
      {
        kind: 'vendor',
        to: 'VMware support',
        reason: 'vpxd crash loop',
        priority: 'S1',
        contact: 'J. Smith',
        at: T0 + 12 * MIN,
      },
      'Ana',
      T0 + 15 * MIN,
    );

  it('records the escalation and logs it at the time it happened', () => {
    const inc = withVendor();
    const [e] = escalationsOf(inc);
    expect(e).toMatchObject({
      kind: 'vendor',
      to: 'VMware support',
      by: 'Ana',
      escalatedAt: T0 + 12 * MIN,
    });
    expect(inc.entries.at(-1)).toMatchObject({
      category: 'escalation',
      source: 'system',
      at: T0 + 12 * MIN,
      text: 'Escalated to VMware support (vendor support) (filed as S1, contact J. Smith). Reason: vpxd crash loop',
    });
    expect(addEscalation(inc, { kind: 'tier', to: '  ' }, 'Ana')).toBe(inc);
  });

  it('logs case number, engagement with wait time, and release with outcome', () => {
    let inc = withVendor();
    const id = escalationsOf(inc)[0]!.id;
    inc = updateEscalation(inc, id, { reference: ' 2412-0099 ' }, 'Ana', T0 + 16 * MIN);
    inc = updateEscalation(inc, id, { engagedAt: T0 + 32 * MIN }, 'Ana', T0 + 33 * MIN);
    inc = updateEscalation(
      inc,
      id,
      { releasedAt: T0 + 50 * MIN, outcome: 'hotfix applied' },
      'Ana',
      T0 + 50 * MIN,
    );
    const texts = inc.entries.filter((e) => e.category === 'escalation').map((e) => e.text);
    expect(texts).toEqual([
      expect.stringContaining('Escalated to VMware support'),
      'VMware support: reference 2412-0099 recorded.',
      'VMware support (vendor support), ref 2412-0099 engaged, 20 min after escalation.',
      'Escalation to VMware support (vendor support), ref 2412-0099 released. Outcome: hotfix applied',
    ]);
    expect(inc.entries.find((e) => e.text.includes('engaged'))!.at).toBe(T0 + 32 * MIN);
    expect(engageTimes(inc)[0]!.wait).toBe(20 * MIN);
    // Reopening clears the release.
    const reopened = updateEscalation(
      inc,
      id,
      { releasedAt: undefined, outcome: undefined },
      'Ana',
    );
    expect(escalationsOf(reopened)[0]!.releasedAt).toBeUndefined();
    expect(reopened.entries.at(-1)!.text).toContain('reopened');
  });

  it('blocks closing while an escalation is open', () => {
    let inc = withVendor();
    expect(closeBlockers(inc)).toContain(
      'Release the open escalation (vendor cases / tickets) or record their outcome.',
    );
    inc = updateEscalation(inc, escalationsOf(inc)[0]!.id, { releasedAt: T0 + 50 * MIN }, 'Ana');
    expect(closeBlockers(inc).some((b) => b.includes('escalation'))).toBe(false);
  });

  it('appears in the report, the agent context and the AI record', () => {
    let inc = withVendor();
    const id = escalationsOf(inc)[0]!.id;
    inc = updateEscalation(
      inc,
      id,
      { reference: '2412-0099', engagedAt: T0 + 32 * MIN },
      'Ana',
      T0 + 33 * MIN,
    );
    const md = reportMarkdown(inc, T0 + 60 * MIN);
    expect(md).toContain('## Escalations');
    expect(md).toContain(
      '| VMware support | Vendor support | 2412-0099 | J. Smith | 2026-12-12 14:12:00Z | 14:32Z (+20 min) | open | Ana | vpxd crash loop |',
    );
    expect(reportMarkdown(sample(), T0)).toContain('## Escalations\n\n_None._');
    expect(incidentContext(inc, 4000, T0 + 60 * MIN)).toContain(
      'escalated to VMware support (vendor support), ref 2412-0099, contact J. Smith: engaged 2026-12-12 14:32:00Z, still working',
    );
    const waiting = withVendor();
    expect(escalationLine(escalationsOf(waiting)[0]!, T0 + 42 * MIN)).toContain(
      'waiting for them for 30 min',
    );
    expect(draftMessages(inc)[1]!.content).toContain('Reason: vpxd crash loop');
  });

  it('works on records saved before escalations existed', () => {
    const { escalations: _e, ...old } = sample();
    expect(escalationsOf(old)).toEqual([]);
    expect(reportMarkdown(old, T0)).toContain('_None._');
    expect(escalationsOf(addEscalation(old, { kind: 'tier', to: 'Tier 3' }, 'Ana'))).toHaveLength(
      1,
    );
  });

  it('parses /escalate arguments', () => {
    expect(parseEscalate('vendor VMware support case 123')).toEqual({
      kind: 'vendor',
      to: 'VMware support case 123',
    });
    expect(parseEscalate('mgmt: duty manager')).toEqual({ kind: 'management', to: 'duty manager' });
    expect(parseEscalate('Tier 3 storage')).toEqual({ kind: 'tier', to: 'Tier 3 storage' });
    expect(parseEscalate('tier Storage L3')).toEqual({ kind: 'tier', to: 'Storage L3' });
    expect(parseEscalate('Network on-call')).toEqual({ kind: 'other', to: 'Network on-call' });
    expect(parseNoteCat('e: called vendor')).toBe('escalation');
  });
});

function parseNoteCat(s: string) {
  return parseNote(s).category;
}
