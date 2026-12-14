/** Plan D, slice S3: separate sign-off (D4) and ITSM cross-references (D5). */
import { describe, expect, it } from 'vitest';
import {
  MIN_OVERRIDE_REASON,
  closeBlockers,
  closeChecklist,
  commitReviewDraft,
  createIncident,
  isUnknownName,
  normName,
  setItsm,
  setMilestone,
  signOffReview,
  signoffNeedsOverride,
  withdrawSignoff,
  type Incident,
} from '../src/client/incident.js';
import { incidentExport, reportMarkdown } from '../src/client/incidentReport.js';
import { mergeIncident } from '../src/client/importMerge.js';

const T0 = Date.UTC(2026, 11, 12, 14, 0, 0);
const MIN = 60_000;
const REASON = 'Only person on shift';

const drafted = (by = 'Ana', text = '## Summary\nStorage latency, root cause TBD.'): Incident =>
  commitReviewDraft(createIncident({ title: 'X' }, by, T0), text, by, T0 + MIN);

describe('D4: name normalisation', () => {
  it('trims, folds case and collapses spaces', () => {
    expect(normName('  Ana   LOPEZ ')).toBe('ana lopez');
    expect(normName('ana lopez')).toBe(normName('Ana Lopez'));
    expect(normName(undefined)).toBe('');
  });
  it('treats empty, "unknown" and "(not set)" as unknown', () => {
    for (const n of ['', '  ', 'Unknown', '(not set)', undefined])
      expect(isUnknownName(n)).toBe(true);
    expect(isUnknownName('Ben')).toBe(false);
  });
});

describe('D4: recording the drafter and editor', () => {
  it('the first write sets draftedBy and lastEdited; a later edit moves only the editor', () => {
    let inc = drafted('Ana');
    expect(inc.review.draftedBy).toBe('Ana');
    expect(inc.review.lastEditedBy).toBe('Ana');
    expect(inc.review.lastEditedAt).toBe(T0 + MIN);
    inc = commitReviewDraft(inc, 'Edited text', 'Ben', T0 + 2 * MIN);
    expect(inc.review.draftedBy).toBe('Ana');
    expect(inc.review.lastEditedBy).toBe('Ben');
    expect(inc.review.lastEditedAt).toBe(T0 + 2 * MIN);
  });
  it('a new AI draft makes the person who generated it the drafter', () => {
    let inc = drafted('Ana');
    inc = commitReviewDraft(inc, '  AI text  ', 'Ben', T0 + 2 * MIN, 'some-model');
    expect(inc.review.draftedBy).toBe('Ben');
    expect(inc.review.draftModel).toBe('some-model');
    expect(inc.review.draft).toBe('AI text');
  });
  it('an unchanged text logs nothing; an edit clears the sign-off', () => {
    let inc = drafted('Ana');
    expect(commitReviewDraft(inc, inc.review.draft, 'Ana', T0 + 5 * MIN)).toBe(inc);
    inc = signOffReview(inc, 'Ben', '', T0 + 3 * MIN);
    expect(inc.review.reviewedBy).toBe('Ben');
    inc = commitReviewDraft(inc, 'changed', 'Ana', T0 + 4 * MIN);
    expect(inc.review.reviewedAt).toBeUndefined();
    expect(inc.review.signoffOverride).toBeUndefined();
  });
  it('review.draft entries store {len, sha}, never the text', () => {
    const text = 'Root cause: the HBA firmware. Not for logs.';
    const inc = drafted('Ana', text);
    const e = inc.entries.find((x) => x.change?.field === 'review.draft')!;
    expect(e.change!.old).toEqual({ len: 0, sha: expect.any(String) });
    expect(e.change!.new).toEqual({ len: text.length, sha: expect.any(String) });
    expect(JSON.stringify(e)).not.toContain('HBA firmware');
    expect(e.actor).toBe('Ana');
    expect(e.source).toBe('system');
    // Same text, same hash; different text, different hash.
    const again = drafted('Ben', text).entries.find((x) => x.change?.field === 'review.draft')!;
    expect((again.change!.new as { sha: string }).sha).toBe((e.change!.new as { sha: string }).sha);
    const other = drafted('Ana', text + '!').entries.find(
      (x) => x.change?.field === 'review.draft',
    )!;
    expect((other.change!.new as { sha: string }).sha).not.toBe(
      (e.change!.new as { sha: string }).sha,
    );
  });
});

describe('D4: sign-off separation', () => {
  it('a different name needs no reason and logs review.signoff without one', () => {
    let inc = drafted('Ana');
    inc = commitReviewDraft(inc, 'edit', 'Cy', T0 + 2 * MIN);
    expect(signoffNeedsOverride(inc.review, 'Ben')).toBe(false);
    inc = signOffReview(inc, 'Ben', '', T0 + 3 * MIN);
    expect(inc.review.reviewedBy).toBe('Ben');
    expect(inc.review.signoffOverride).toBeUndefined();
    const e = inc.entries.filter((x) => x.change?.field === 'review.signoff').at(-1)!;
    expect(e.change).toEqual({ field: 'review.signoff', old: null, new: 'Ben' });
    expect(e.actor).toBe('Ben');
  });
  it('the drafter or the last editor needs a reason of at least 10 characters', () => {
    let inc = drafted('Ana');
    inc = commitReviewDraft(inc, 'edit', 'Cy', T0 + 2 * MIN);
    for (const name of ['Ana', ' ana ', 'ANA', 'Cy']) {
      expect(signoffNeedsOverride(inc.review, name)).toBe(true);
      expect(signOffReview(inc, name, '', T0 + 3 * MIN)).toBe(inc);
      expect(signOffReview(inc, name, '   too short   ', T0 + 3 * MIN)).toBe(inc);
    }
    expect('too short'.length).toBeLessThan(MIN_OVERRIDE_REASON);
    const signed = signOffReview(inc, 'ana', `  ${REASON}  `, T0 + 3 * MIN);
    expect(signed.review.reviewedBy).toBe('ana');
    expect(signed.review.signoffOverride).toEqual({ reason: REASON, by: 'ana', at: T0 + 3 * MIN });
    const e = signed.entries.filter((x) => x.change?.field === 'review.signoff').at(-1)!;
    expect(e.change).toEqual({ field: 'review.signoff', old: null, new: 'ana', reason: REASON });
  });
  it('an unknown signer, drafter or editor needs a reason too', () => {
    const inc = drafted('Ana');
    expect(signoffNeedsOverride(inc.review, '')).toBe(true);
    expect(signoffNeedsOverride(inc.review, '(not set)')).toBe(true);
    const legacy = { ...inc.review, draftedBy: undefined };
    expect(signoffNeedsOverride(legacy, 'Ben')).toBe(true);
    expect(signoffNeedsOverride({ ...inc.review, lastEditedBy: 'Unknown' }, 'Ben')).toBe(true);
    expect(signoffNeedsOverride({ ...inc.review, lastEditedBy: undefined }, 'Ben')).toBe(false);
  });
  it('withdrawing clears the override and logs it; the earlier entry stays', () => {
    let inc = signOffReview(drafted('Ana'), 'Ana', REASON, T0 + 3 * MIN);
    inc = withdrawSignoff(inc, 'Ana', T0 + 4 * MIN);
    expect(inc.review.reviewedAt).toBeUndefined();
    expect(inc.review.signoffOverride).toBeUndefined();
    expect(inc.entries.filter((x) => x.change?.field === 'review.signoff')).toHaveLength(2);
  });
  it('the AAR shows who drafted, edited and signed, and the override reason', () => {
    const inc = signOffReview(drafted('Ana'), 'Ana', REASON, T0 + 3 * MIN);
    const md = reportMarkdown(inc, T0 + 10 * MIN);
    expect(md).toContain('Drafted by Ana; last edited by Ana at 2026-12-12 14:01');
    expect(md).toContain('signed off by Ana at 2026-12-12 14:03');
    expect(md).toContain('Names are as typed, not verified.');
    expect(md).toContain(`**Sign-off override:** Ana signed off a review they drafted`);
    expect(md).toContain(`Reason: ${REASON}`);
    expect(md).toContain('Override reason: “Only person on shift”');
    const clean = reportMarkdown(signOffReview(drafted('Ana'), 'Ben', '', T0 + 3 * MIN), T0);
    expect(clean).toContain('signed off by Ben at');
    expect(clean).not.toContain('Sign-off override');
    expect(clean).not.toContain('Override reason');
  });
});

describe('D5: ITSM references', () => {
  const base = () => createIncident({ title: 'X' }, 'Ana', T0);
  it('trims, caps and logs each changed part as an itsm.* entry with the actor', () => {
    let inc = setItsm(base(), { incident: '  INC0012345 ', problem: 'PRB1' }, 'Ana', T0 + MIN);
    inc = setItsm(
      inc,
      { change: [' CHG1 ', 'CHG1', '', 'CHG2'], changeRelated: 'yes' },
      'Ben',
      T0 + 2 * MIN,
    );
    expect(inc.itsm).toEqual({
      incident: 'INC0012345',
      problem: 'PRB1',
      change: ['CHG1', 'CHG2'],
      changeRelated: 'yes',
    });
    const fields = inc.entries.flatMap((e) => (e.change ? [e.change.field] : []));
    expect(fields).toEqual(['itsm.incident', 'itsm.problem', 'itsm.change', 'itsm.changeRelated']);
    const ch = inc.entries.find((e) => e.change?.field === 'itsm.change')!;
    expect(ch.actor).toBe('Ben');
    expect(ch.change).toMatchObject({ old: '', new: 'CHG1, CHG2' });
    // No change, no entry.
    expect(setItsm(inc, { incident: 'INC0012345', change: ['CHG1', 'CHG2'] }, 'Ana')).toBe(inc);
  });
  it('caps lengths and the number of change references', () => {
    const many = Array.from({ length: 30 }, (_, i) => `CHG${i}`);
    const inc = setItsm(base(), { incident: 'x'.repeat(500), change: many }, 'Ana', T0);
    expect(inc.itsm!.incident!.length).toBeLessThanOrEqual(200);
    expect(inc.itsm!.change).toHaveLength(20);
  });
  it('removing a value clears it and is logged', () => {
    let inc = setItsm(base(), { incident: 'INC1', changeRelated: 'no' }, 'Ana', T0);
    inc = setItsm(inc, { incident: '', changeRelated: undefined }, 'Ana', T0 + MIN);
    expect(inc.itsm).toEqual({});
    expect(inc.entries.filter((e) => e.change?.field === 'itsm.incident')).toHaveLength(2);
  });

  const ready = (): Incident => {
    let inc = base();
    inc = setMilestone(inc, 'impactStart', T0 - MIN, 'Ana', T0);
    inc = setMilestone(inc, 'detected', T0, 'Ana', T0);
    return setMilestone(inc, 'resolved', T0 + MIN, 'Ana', T0 + MIN);
  };
  const itsmDone = (i: Incident) =>
    closeChecklist(i, { kind: 'complete' }).find((c) => c.id === 'itsm')!.done;
  it('a complete close needs the incident ref and the answer, and a change ref when yes', () => {
    let inc = ready();
    expect(itsmDone(inc)).toBe(false);
    inc = setItsm(inc, { incident: 'INC1' }, 'Ana', T0);
    expect(itsmDone(inc)).toBe(false); // no answer
    inc = setItsm(inc, { changeRelated: 'yes' }, 'Ana', T0);
    expect(itsmDone(inc)).toBe(false); // yes without a change ref
    inc = setItsm(inc, { change: ['CHG1'] }, 'Ana', T0);
    expect(itsmDone(inc)).toBe(true);
    expect(itsmDone(setItsm(inc, { changeRelated: 'no', change: [] }, 'Ana', T0))).toBe(true);
    expect(itsmDone(setItsm(inc, { changeRelated: 'unknown' }, 'Ana', T0))).toBe(true);
    expect(itsmDone(setItsm(inc, { incident: '' }, 'Ana', T0))).toBe(false);
    expect(closeChecklist(inc, { kind: 'complete' }).find((c) => c.id === 'itsm')!.where).toBe(
      'itsm',
    );
  });
  it('external, false-positive and duplicate closures do not ask for it', () => {
    const inc = ready();
    for (const closure of [
      { kind: 'external', externalRef: 'P1' },
      { kind: 'false-positive', reason: 'blip' },
      { kind: 'duplicate', duplicateOf: 'other' },
    ] as const) {
      expect(closeChecklist(inc, closure).map((c) => c.id)).not.toContain('itsm');
    }
    expect(closeBlockers(inc, { kind: 'external', externalRef: 'P1' })).toEqual([]);
  });
  it('the AAR and the export carry the refs, as text', () => {
    const inc = setItsm(
      base(),
      {
        incident: 'INC1 https://itsm.example.com/x',
        change: ['CHG1', 'CHG2'],
        problem: 'PRB1',
        changeRelated: 'yes',
      },
      'Ana',
      T0,
    );
    const md = reportMarkdown(inc, T0);
    expect(md).toContain('| ITSM incident | INC1 https://itsm.example.com/x |');
    expect(md).toContain('| ITSM change | CHG1; CHG2 |');
    expect(md).toContain('| ITSM problem | PRB1 |');
    expect(md).toContain('| Related to a change | yes |');
    expect(md).toContain('ITSM incident changed from (none) to');
    const out = incidentExport(inc, 'https://docs.example.com', T0);
    expect(out.incident.itsm).toEqual(inc.itsm);
    expect(reportMarkdown(base(), T0)).not.toContain('ITSM');
  });
  it('merging unions the change references', () => {
    const l = setItsm(base(), { change: ['CHG1'] }, 'Ana', T0);
    const i = { ...l, itsm: { change: ['CHG2', 'CHG1'] } };
    expect(mergeIncident(l, i, 'Ana', T0 + MIN).incident.itsm?.change).toEqual(['CHG1', 'CHG2']);
  });
});
