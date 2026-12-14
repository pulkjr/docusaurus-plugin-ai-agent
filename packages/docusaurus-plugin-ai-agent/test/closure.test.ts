import { describe, expect, it } from 'vitest';
import {
  addAction,
  addEntry,
  addEscalation,
  closeBlockers,
  closeChecklist,
  closeIncident,
  closureOf,
  countsInTrends,
  createIncident,
  escalationsOf,
  isPinned,
  pinPage,
  reopenIncident,
  setMilestone,
  statusText,
  unpinPage,
  visitedPages,
  type Incident,
} from '../src/client/incident.js';
import { incidentRecord, proceduresUsed, reportMarkdown } from '../src/client/incidentReport.js';
import { incidentSchedule, resolveMilestoneRules } from '../src/client/milestoneRules.js';

const T0 = Date.UTC(2026, 11, 12, 14, 0, 0);
const MIN = 60_000;

const fresh = (): Incident =>
  createIncident({ title: 'Disk alert on esx01', severity: 'SEV3' }, 'Ana', T0);

describe('close-out checklist', () => {
  it('lists every requirement for a full review, met or not', () => {
    const ids = closeChecklist(fresh()).map((c) => [c.id, c.done]);
    expect(ids).toEqual([
      ['resolved', false],
      ['times', false],
      ['impact', false],
      ['itsm', false],
      ['draft', false],
      ['signoff', false],
      ['actions', false],
      ['owned', true],
      ['escalations', true],
    ]);
  });

  it('a false positive only needs a reason, whatever the state', () => {
    const inc = fresh();
    expect(closeBlockers(inc, { kind: 'false-positive' })).toEqual([
      'Say why it was a false positive.',
    ]);
    expect(closeBlockers(inc, { kind: 'false-positive', reason: '  ' })).toHaveLength(1);
    expect(closeBlockers(inc, { kind: 'false-positive', reason: 'Monitoring blip' })).toEqual([]);
  });

  it('a duplicate needs another incident', () => {
    const inc = fresh();
    expect(closeBlockers(inc, { kind: 'duplicate', duplicateOf: inc.id })).toHaveLength(1);
    expect(closeBlockers(inc, { kind: 'duplicate', duplicateOf: 'other' })).toEqual([]);
  });

  it('an external review needs resolved and a link or id, not the draft or sign-off', () => {
    let inc = fresh();
    expect(closeBlockers(inc, { kind: 'external' })).toEqual([
      'Mark the incident resolved.',
      'Confirm when impact started and when it was detected.',
      'Link the review held elsewhere (an http(s) URL or a ticket id).',
    ]);
    inc = setMilestone(inc, 'resolved', T0 + 30 * MIN, 'Ana', T0 + 30 * MIN);
    // Resolved is not enough: both times must be confirmed (plan D1).
    expect(closeBlockers(inc, { kind: 'external', externalRef: 'PRB001' })).toEqual([
      'Confirm when impact started and when it was detected.',
    ]);
    inc = setMilestone(inc, 'impactStart', T0 - 5 * MIN, 'Ana', T0 + 31 * MIN);
    expect(closeBlockers(inc, { kind: 'external', externalRef: 'PRB001' })).toHaveLength(1);
    inc = setMilestone(inc, 'detected', T0 - 2 * MIN, 'Ana', T0 + 32 * MIN);
    expect(closeBlockers(inc, { kind: 'external', externalRef: 'PRB001' })).toEqual([]);
    expect(closeBlockers(inc, { kind: 'external', externalUrl: 'https://wiki/aar' })).toEqual([]);
  });
});

describe('closing', () => {
  it('a false positive keeps the record, releases escalations and leaves the trends', () => {
    let inc = addEscalation(fresh(), { kind: 'vendor', to: 'Dell support' }, 'Ana', T0 + MIN);
    inc = closeIncident(inc, 'Ana', T0 + 5 * MIN, {
      kind: 'false-positive',
      reason: 'Sensor fault',
      externalUrl: 'ignored',
    });
    expect(inc.closure).toEqual({ kind: 'false-positive', reason: 'Sensor fault' });
    expect(escalationsOf(inc)[0]!.releasedAt).toBe(T0 + 5 * MIN);
    expect(escalationsOf(inc)[0]!.outcome).toMatch(/false positive/);
    expect(countsInTrends(inc)).toBe(false);
    expect(statusText(inc)).toBe('Closed (false positive)');
    expect(inc.entries.at(-1)!.text).toBe('Incident closed as a false positive: Sensor fault');
    const md = reportMarkdown(inc, T0 + 6 * MIN);
    expect(md).toContain('**Closed as a false positive** by Ana');
    expect(md).not.toContain('## Analysis');
    expect(md).not.toContain('## Milestones');
    expect(md).toContain('## Timeline (UTC)');
  });

  it('a full review closes as before; reopen clears the closure', () => {
    const inc = closeIncident(fresh(), 'Ana', T0 + 5 * MIN);
    expect(closureOf(inc).kind).toBe('complete');
    expect(countsInTrends(inc)).toBe(true);
    const re = reopenIncident(inc, 'Ana', T0 + 6 * MIN);
    expect(re.closure).toBeUndefined();
    expect(re.closedAt).toBeUndefined();
  });

  it('old closed records count as a full review', () => {
    const old = { ...fresh(), closedAt: T0, closedBy: 'Ana' };
    expect(closureOf(old)).toEqual({ kind: 'complete' });
    expect(countsInTrends(old)).toBe(true);
  });

  it('duplicates name the other incident', () => {
    const a = fresh();
    const b = closeIncident(
      fresh(),
      'Bo',
      T0 + MIN,
      { kind: 'duplicate', duplicateOf: a.id },
      a.ref,
    );
    expect(statusText(b, [a, b])).toBe(`Closed (duplicate of ${a.ref})`);
    expect(b.entries.at(-1)!.text).toContain(`duplicate of ${a.ref}`);
    expect(reportMarkdown(b, T0 + 2 * MIN, [a, b])).toContain(
      `**Closed as a duplicate** of ${a.ref}`,
    );
  });

  it('an external review links it and skips the analysis placeholder', () => {
    let inc = setMilestone(fresh(), 'resolved', T0 + 30 * MIN, 'Ana', T0 + 30 * MIN);
    inc = closeIncident(inc, 'Ana', T0 + 40 * MIN, {
      kind: 'external',
      externalUrl: 'https://wiki.example.com/aar/1',
      externalRef: 'PRB001',
    });
    const md = reportMarkdown(inc, T0 + 41 * MIN);
    expect(md).toContain(
      'After-action review held elsewhere:** [PRB001](https://wiki.example.com/aar/1)',
    );
    expect(md).not.toContain('## Analysis');
    expect(countsInTrends(inc)).toBe(true);
  });
});

describe('pinned pages', () => {
  it('pins once, unpins, and logs both as system entries', () => {
    let inc = fresh();
    const page = { url: '/docs/vc/restart', title: 'Restart vCenter', kind: 'procedure' as const };
    inc = pinPage(inc, page, 'Ana', T0 + MIN);
    expect(pinPage(inc, page, 'Ana', T0 + 2 * MIN)).toBe(inc);
    expect(isPinned(inc, page.url)).toBe(true);
    expect(inc.entries.at(-1)).toMatchObject({
      source: 'system',
      text: 'Added procedure to the incident: Restart vCenter.',
    });
    inc = unpinPage(inc, page.url, 'Ana', T0 + 3 * MIN);
    expect(isPinned(inc, page.url)).toBe(false);
  });

  it('lists visited pages from the timeline, without pinned ones', () => {
    let inc = fresh();
    const open = (url: string, title: string, kind: string, at: number) =>
      (inc = addEntry(
        inc,
        {
          category: 'triage',
          source: 'system',
          text: `Opened ${kind}: ${title}.`,
          link: { url, title },
        },
        'Ana',
        at,
      ));
    open('/a', 'A', 'procedure', T0 + MIN);
    open('/b', 'B', 'procedure step', T0 + 2 * MIN);
    open('/a', 'A', 'procedure', T0 + 3 * MIN);
    inc = pinPage(inc, { url: '/b', title: 'B', kind: 'procedure step' }, 'Ana', T0 + 4 * MIN);
    expect(visitedPages(inc)).toEqual([{ url: '/a', title: 'A', kind: 'procedure', at: T0 + MIN }]);
  });
});

describe('notes in procedures', () => {
  const withNotes = () => {
    let inc = pinPage(
      fresh(),
      { url: '/docs/vc', title: 'vCenter down', kind: 'procedure' },
      'Ana',
      T0,
    );
    inc = addEntry(
      inc,
      {
        category: 'triage',
        text: 'Output of `service-control --status` at step 2 (Check services).',
        detail: 'vmware-vpxd: STOPPED',
        annotation: {
          kind: 'output',
          pageUrl: '/docs/vc/check',
          pageTitle: 'Check services',
          command: 'service-control --status',
          anchor: { blockIndex: 0, blockHash: 'x' },
          stepN: 2,
          procedureUrl: '/docs/vc',
          procedureTitle: 'vCenter down',
        },
      },
      'Ana',
      T0 + MIN,
    );
    inc = addEntry(
      inc,
      {
        category: 'note',
        text: 'Say which services must be running',
        annotation: {
          kind: 'improvement',
          pageUrl: '/docs/vc/check',
          pageTitle: 'Check services',
          anchor: { headingId: 'check' },
          stepN: 2,
          procedureUrl: '/docs/vc',
          procedureTitle: 'vCenter down',
        },
      },
      'Ana',
      T0 + 2 * MIN,
    );
    return inc;
  };

  it('groups notes under their procedure, and the report lists them with an output appendix', () => {
    const inc = withNotes();
    const used = proceduresUsed(inc);
    expect(used).toHaveLength(1);
    expect(used[0]!.pinned).toBe(true);
    expect(used[0]!.notes).toHaveLength(2);
    const md = reportMarkdown(inc, T0 + 3 * MIN);
    expect(md).toContain('## Procedures used');
    expect(md).toContain(
      '| step 2 (Check services) | Improvement | Say which services must be running |',
    );
    expect(md).toContain('## Appendix: recorded output');
    expect(md).toContain('vmware-vpxd: STOPPED');
    expect(incidentRecord(inc)).toContain(
      'step 2 (Check services) improvement: Say which services',
    );
  });

  it('notes never count as a milestone update', () => {
    let inc = withNotes();
    inc = { ...inc, milestoneRules: resolveMilestoneRules(undefined) };
    // A comms-category note written inside a procedure is not a status update.
    inc = addEntry(
      inc,
      {
        category: 'comms',
        text: 'posted update',
        annotation: { kind: 'note', pageUrl: '/x', pageTitle: 'X', anchor: {} },
      },
      'Ana',
      T0 + 5 * MIN,
    );
    const sched = incidentSchedule(inc, T0 + 6 * MIN);
    expect(sched.some((d) => d.doneAt === T0 + 5 * MIN)).toBe(false);
  });

  it('a fenced output cannot break out of its block', () => {
    let inc = fresh();
    inc = addEntry(
      inc,
      {
        category: 'triage',
        text: 'Output',
        detail: 'a\n```\nb',
        annotation: { kind: 'output', pageUrl: '/x', pageTitle: 'X', anchor: {} },
      },
      'Ana',
      T0 + MIN,
    );
    expect(reportMarkdown(inc, T0 + 2 * MIN)).toContain('````text\na\n```\nb\n````');
  });
});

describe('actions with links', () => {
  it('keeps the page an action is about', () => {
    const inc = addAction(fresh(), { text: 'Update X', link: { url: '/x', title: 'X' } });
    expect(inc.actions[0]!.link).toEqual({ url: '/x', title: 'X' });
  });
});
