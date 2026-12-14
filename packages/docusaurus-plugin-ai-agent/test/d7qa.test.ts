/** Plan D, QA round: stale handover bundles, sign-off merge, escalation timing, promises, masking. */
import { describe, expect, it } from 'vitest';
import {
  addEntry,
  addEscalation,
  commitReviewDraft,
  createIncident,
  markMilestone,
  migrateIncidentV4,
  setFields,
  setRole,
  signOffReview,
  withdrawSignoff,
  removeAction,
  addAction,
  type Incident,
} from '../src/client/incident.js';
import { acceptHandover, startHandover } from '../src/client/handover.js';
import { mergeIncident } from '../src/client/importMerge.js';
import { resolveMilestoneRules, scheduleOf } from '../src/client/milestoneRules.js';
import { changeSentence } from '../src/client/incidentReport.js';

const T0 = Date.UTC(2026, 11, 12, 14);
const MIN = 60_000;
const H = 60 * MIN;
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const fresh = (): Incident => ({
  ...createIncident({ title: 'x', severity: 'SEV1' }, 'Ana', T0),
  milestoneRules: resolveMilestoneRules(),
});
const merge = (l: Incident | undefined, i: Incident, now: number) =>
  mergeIncident(l, clone(i), 'Ana', now);

describe('M1: the latest IC decision wins', () => {
  const setup = () => {
    let ana = setRole(fresh(), 'ic', 'Ana', 'Ana', T0);
    const s1 = startHandover(ana, 'Ana', T0 + H);
    ana = s1.incident;
    let ben = merge(undefined, ana, T0 + H).incident;
    ben = acceptHandover(ben, s1.handover.id, 'Ben', T0 + 2 * H);
    const benStale = clone(ben);
    ana = merge(ana, ben, T0 + 3 * H).incident;
    return { ana, ben, benStale };
  };

  it('a stale bundle re-imported does not undo a later handback', () => {
    const setupResult = setup();
    let { ana, ben } = setupResult;
    const { benStale } = setupResult;
    expect(ana.roles.ic).toBe('Ben');
    const s2 = startHandover(ben, 'Ben', T0 + 4 * H);
    ben = s2.incident;
    ana = merge(ana, ben, T0 + 5 * H).incident;
    ana = acceptHandover(ana, s2.handover.id, 'Ana', T0 + 6 * H);
    expect(ana.roles.ic).toBe('Ana');
    const r = merge(ana, benStale, T0 + 7 * H);
    expect(r.incident.roles.ic).toBe('Ana');
    expect(r.conflicts).toEqual([]);
    expect(r.changed).toBe(false);
  });

  it('a manual change after an acceptance is not lost', () => {
    const { benStale } = setup();
    let ana = merge(undefined, benStale, T0).incident;
    ana = setRole(ana, 'ic', 'Cara', 'Ana', T0 + 10 * H);
    expect(merge(ana, benStale, T0 + 11 * H).incident.roles.ic).toBe('Cara');
    expect(merge(benStale, ana, T0 + 11 * H).incident.roles.ic).toBe('Cara');
  });

  it('the plain round trip still moves the IC', () => {
    const { ana } = setup();
    expect(ana.roles.ic).toBe('Ben');
  });
});

describe('M2: a sign-off stays with the text it was given on', () => {
  const draft = () => commitReviewDraft(fresh(), 'Draft X', 'Ana', T0 + 1);

  it('does not attach a sign-off to text nobody signed', () => {
    let a = draft();
    let b = clone(a);
    a = signOffReview(a, 'Ben', '', T0 + 2);
    b = commitReviewDraft(b, 'Draft Y edited', 'Ana', T0 + 3);
    const r = merge(b, a, T0 + 4).incident.review;
    expect(r.draft).toBe('Draft Y edited');
    expect(r.reviewedAt).toBeUndefined();
    expect(r.reviewedBy).toBeUndefined();
    expect(r.signoffOverride).toBeUndefined();
  });

  it('keeps the earlier sign-off with its own override when both signed the same text', () => {
    const c = draft();
    const x = signOffReview(clone(c), 'Ana', 'only one on call', T0 + 5);
    const y = signOffReview(clone(c), 'Ana', 'second reason here', T0 + 9);
    const r = merge(y, x, T0 + 10).incident.review;
    expect(r.reviewedAt).toBe(T0 + 5);
    expect(r.signoffOverride?.reason).toBe('only one on call');
  });

  it('never pairs an override with a different signer', () => {
    const c = draft();
    const x = signOffReview(clone(c), 'Ana', 'only one on call', T0 + 5);
    const y = signOffReview(clone(c), 'Cara', '', T0 + 9);
    expect(y.review.signoffOverride).toBeUndefined();
    const r = merge(y, x, T0 + 10).incident.review;
    expect(r.reviewedBy).toBe('Ana');
    expect(r.signoffOverride?.by).toBe('Ana');
    const r2 = merge(x, y, T0 + 10).incident.review;
    expect(r2.reviewedBy).toBe('Ana');
  });

  it('drops a sign-off older than the last edit', () => {
    const a = signOffReview(draft(), 'Ben', '', T0 + 2);
    const edited = { ...a, review: { ...a.review, draft: 'Draft X2', lastEditedAt: T0 + 3 } };
    const r = merge(edited, a, T0 + 4).incident.review;
    expect(r.reviewedAt).toBeUndefined();
  });
});

describe('M3: escalations use the time they were logged', () => {
  const mgmt = (inc: Incident, now: number) =>
    scheduleOf(inc, inc.milestoneRules!, now).filter((d) => d.ruleId === 'mgmt-escalation');

  it('a backdated escalation is late and flagged', () => {
    const inc = addEscalation(
      fresh(),
      { kind: 'management', to: 'VP', at: T0 + 5 * MIN },
      'Ana',
      T0 + 3 * H,
    );
    expect(inc.escalations![0]!.recordedAt).toBe(T0 + 3 * H);
    const d = mgmt(inc, T0 + 4 * H)[0]!;
    expect(d.state).toBe('late');
    expect(d.backdated).toBe(true);
    expect(d.doneAt).toBe(T0 + 3 * H);
  });

  it('a prompt one is on time', () => {
    const inc = addEscalation(
      fresh(),
      { kind: 'management', to: 'VP', at: T0 + 29 * MIN },
      'Ana',
      T0 + 30 * MIN,
    );
    const d = mgmt(inc, T0 + H)[0]!;
    expect(d.state).not.toBe('late');
    expect(d.backdated).toBeUndefined();
  });

  it('an old escalation without recordedAt behaves as before', () => {
    let inc = addEscalation(fresh(), { kind: 'management', to: 'VP' }, 'Ana', T0 + 30 * MIN);
    const { recordedAt: _r, ...old } = inc.escalations![0]!;
    inc = { ...inc, escalations: [{ ...old, escalatedAt: T0 + 10 * MIN }] };
    const d = mgmt(inc, T0 + H)[0]!;
    expect(d.doneAt).toBe(T0 + 10 * MIN);
    expect(d.backdated).toBeUndefined();
  });

  it('the merge keeps the earliest recordedAt', () => {
    const a = addEscalation(fresh(), { kind: 'team', to: 'Net' }, 'Ana', T0 + 10 * MIN);
    const b = clone(a);
    b.escalations![0]!.recordedAt = T0 + 20 * MIN;
    expect(merge(b, a, T0 + H).incident.escalations![0]!.recordedAt).toBe(T0 + 10 * MIN);
    expect(merge(b, a, T0 + H).conflicts).toEqual([]);
  });
});

describe('M4: promises that also report a send', () => {
  const status = (text: string) => {
    const inc = addEntry(
      fresh(),
      { category: 'comms', text, source: 'human' },
      'Ana',
      T0 + 10 * MIN,
    );
    return scheduleOf(inc, inc.milestoneRules!, T0 + 11 * MIN).filter(
      (d) => d.ruleId === 'status-update' && d.doneAt !== undefined,
    ).length;
  };
  it.each([
    'Posted status to Teams, will post again at 15:00',
    'Sent update to leadership, next update in 30 min',
    'Emailed customers - will send another at 14:00',
    'DB failover in progress. Will post another update at 14:00.',
  ])('counts %s', (t) => expect(status(t)).toBeGreaterThan(0));
  it.each(['Will post soon', 'Going to send shortly.'])('does not count %s', (t) =>
    expect(status(t)).toBe(0),
  );
});

describe('m1: mask before clipping', () => {
  // Built from parts so secret scanners don't flag a fake key literal.
  const key = ['sk', 'proj', 'AbCdEfGhIjKlMnOpQrStUv123'].join('-');
  it('brief() leaves no key fragment across the cut', () => {
    const v = 'a'.repeat(100) + ' ' + key + ' tail';
    const inc = setFields(fresh(), { impact: v }, T0 + MIN, 'Ana');
    const text = inc.entries.map((e) => e.text).join('\n');
    expect(text).not.toMatch(/AbCdEf|KlMnOp|sk-proj-(?!\*)/);
  });
  it('changeSentence leaves no key fragment across the cut', () => {
    const inc = setFields(fresh(), { impact: 'z'.repeat(280) + ' ' + key }, T0 + MIN, 'Ana');
    const e = inc.entries.find((x) => x.change)!;
    const s = changeSentence({
      ...e,
      change: { ...e.change!, new: 'z'.repeat(280) + ' ' + key },
    });
    expect(s).not.toMatch(/AbCdEf|KlMnOp|sk-proj-(?!\*)/);
  });
});

describe('m2: struck textless done marks are flagged on migration', () => {
  it('flags a struck done mark', () => {
    let inc = markMilestone(
      fresh(),
      { id: 'status-update', label: 'Status update' },
      { action: 'done' },
      'Ana',
      T0 + MIN,
    );
    inc = {
      ...inc,
      v: 3,
      entries: inc.entries.map((e) => (e.milestone ? { ...e, struck: true } : e)),
    };
    const m = migrateIncidentV4(inc);
    expect(m.entries.find((e) => e.milestone)!.milestone!.legacyNoText).toBe(true);
  });
});

describe('m3: long names', () => {
  it('the acceptance entry and the role agree', () => {
    const { incident, handover } = startHandover(
      setRole(fresh(), 'ic', 'Ana', 'Ana', T0),
      'Ana',
      T0 + H,
    );
    const long = 'B'.repeat(120);
    const out = acceptHandover(incident, handover.id, long, T0 + 2 * H);
    const acc = out.entries.find((e) => e.change?.field === 'handover' && e.change.new)!;
    expect(acc.change!.new).toBe(out.roles.ic);
  });
});

describe('m4: import counts', () => {
  it('does not count removed actions', () => {
    let a = addAction(fresh(), { text: 'one', owner: 'A' }, T0 + MIN);
    a = addAction(a, { text: 'two', owner: 'A' }, T0 + MIN);
    const local = clone(a);
    let imp = clone(a);
    imp = addAction(imp, { text: 'three', owner: 'A' }, T0 + 2 * MIN);
    imp = addAction(imp, { text: 'four', owner: 'A' }, T0 + 2 * MIN);
    imp = removeAction(imp, imp.actions.at(-1)!.id, 'Ana', T0 + 3 * MIN);
    expect(merge(local, imp, T0 + H).added.actions).toBe(1);
  });
});

describe('N1: promises and negations do not count as sent', () => {
  const status = (text: string) => {
    const inc = addEntry(
      fresh(),
      { category: 'comms', text, source: 'human' },
      'Ana',
      T0 + 10 * MIN,
    );
    return scheduleOf(inc, inc.milestoneRules!, T0 + 11 * MIN).filter(
      (d) => d.ruleId === 'status-update' && d.doneAt !== undefined,
    ).length;
  };
  it.each([
    'Status page will be updated at 15:00',
    'Customers will be notified shortly',
    'Leadership to be informed after the bridge',
    'Update not sent yet',
    "Haven't emailed leadership yet, will send soon",
  ])('does not count %s', (t) => expect(status(t)).toBe(0));
  it.each([
    'Posted: no change since the last update',
    'Emailed leadership: still no root cause',
    'Posted update to #outage (no ETA yet)',
    'Updated status page: service not yet restored',
    'Sent update: no customer impact',
    'Notified on-call, no customer impact yet',
    'Posted update; next one will be sent at 15:00',
    'Update posted at 14:02Z',
    'Posted status to Teams, will post again at 15:00',
  ])('counts %s', (t) => expect(status(t)).toBeGreaterThan(0));
});

describe('N2: an entry without recordedAt does not block later decisions', () => {
  it('a later role change still wins', () => {
    let a = setRole(fresh(), 'ic', 'Ana', 'Ana', T0);
    a = {
      ...a,
      entries: a.entries.map((e) =>
        e.change?.field === 'roles.ic'
          ? (({ recordedAt: _r, ...rest }) => rest as unknown as typeof e)(e)
          : e,
      ),
    };
    const b = setRole(clone(a), 'ic', 'Ben', 'Ben', T0 + H);
    expect(merge(clone(a), b, T0 + 2 * H).incident.roles.ic).toBe('Ben');
  });
});

describe('N3: sign-off merge is the same in both directions', () => {
  it('both edited to the same text, one signed', () => {
    let g = commitReviewDraft(fresh(), 'Draft', 'Ana', T0 + 1);
    let h = clone(g);
    g = commitReviewDraft(g, 'Final', 'Ana', T0 + 5);
    g = signOffReview(g, 'Ben', '', T0 + 6);
    h = commitReviewDraft(h, 'Final', 'Cara', T0 + 7);
    const hg = merge(h, g, T0 + 8).incident.review;
    const gh = merge(g, h, T0 + 8).incident.review;
    expect(hg.reviewedBy).toBe('Ben');
    expect(gh.reviewedBy).toBe('Ben');
    expect(hg.reviewedAt).toBe(gh.reviewedAt);
  });
});

describe('N4: a withdrawn sign-off stays withdrawn', () => {
  it('in both directions', () => {
    let e = commitReviewDraft(fresh(), 'Draft', 'Ana', T0 + 1);
    e = signOffReview(e, 'Ben', '', T0 + 2);
    const f = withdrawSignoff(clone(e), 'Ben', T0 + 3);
    expect(f.entries.at(-1)!.change).toMatchObject({ field: 'review.signoff', new: null });
    expect(merge(f, e, T0 + 4).incident.review.reviewedBy).toBeUndefined();
    expect(merge(e, f, T0 + 4).incident.review.reviewedBy).toBeUndefined();
    const again = signOffReview(clone(f), 'Ben', '', T0 + 5);
    expect(merge(e, again, T0 + 6).incident.review.reviewedAt).toBe(T0 + 5);
  });
});
