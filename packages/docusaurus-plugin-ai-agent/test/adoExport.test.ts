import { describe, expect, it } from 'vitest';
import {
  ADO_SCHEMA,
  coveredMs,
  dayExport,
  escapeHtml,
  getExportedAt,
  localIso,
  setExportedAt,
  toHours,
} from '../src/client/adoExport.js';
import { createRun, groupByDay, toggleStep, type Run } from '../src/client/worklog.js';

const proc = {
  url: '/docs/procedures/patch-esxi-host/',
  title: 'Patch an ESXi host',
  steps: [
    { title: 'Pre-checks', url: '/docs/p/01' },
    { title: 'Enter maintenance mode', url: '/docs/p/02' },
  ],
};
const at = (h: number, m = 0, day = 12) => new Date(2026, 11, day, h, m).getTime();
const site = 'https://docs.example/ops/';

const tick = (r: Run, ...times: [number, number][]) =>
  times.reduce((run, [step, t]) => toggleStep(run, step, t), r);

function exportOf(runs: Run[], dayIndex = 0) {
  const day = groupByDay(runs)[dayIndex]!;
  return dayExport(day, { siteUrl: site, allRuns: runs, now: at(18) });
}

describe('ADO day export', () => {
  it('merges runs on the same work item into one comment and keeps unassigned runs apart', () => {
    const a = tick(createRun(proc, 'Host A', at(9), 100), [1, at(9, 10)]);
    const b = tick(createRun(proc, 'Host B', at(10), 100), [1, at(10, 5)]);
    const c = tick(createRun(proc, 'Host C', at(11)), [1, at(11, 5)]);
    const out = exportOf([a, b, c]);
    expect(out.schema).toBe(ADO_SCHEMA);
    expect(out.date).toBe('2026-12-12');
    expect(out.workItems).toHaveLength(1);
    expect(out.workItems[0]!.runs.map((r) => r.label)).toEqual(['Host A', 'Host B']);
    expect(out.unassigned.map((r) => r.label)).toEqual(['Host C']);
    expect(out.workItems[0]!.commentKey).toBe('worklog:2026-12-12:100');
    expect(out.workItems[0]!.commentHtml).toContain('worklog:2026-12-12:100');
  });

  it('closes an item only when all its runs are complete and the last finished that day', () => {
    const done = tick(createRun(proc, 'A', at(9), 1), [1, at(9, 5)], [2, at(9, 30)]);
    const open = tick(createRun(proc, 'B', at(9), 2), [1, at(9, 5)]);
    const doneB = tick(createRun(proc, 'C', at(9), 2), [1, at(9, 6)], [2, at(9, 40)]);
    const out = exportOf([done, open, doneB]);
    const byId = Object.fromEntries(out.workItems.map((w) => [w.id, w]));
    expect(byId[1]!.closed).toBe(true);
    expect(byId[2]!.closed).toBe(false);
  });

  it('is not closed on an earlier day when the procedure finished later', () => {
    const r = tick(createRun(proc, 'A', at(9, 0, 11), 5), [1, at(9, 5, 11)], [2, at(9, 0, 12)]);
    const days = groupByDay([r]);
    const today = dayExport(days[0]!, { siteUrl: site, allRuns: [r] });
    const yesterday = dayExport(days[1]!, { siteUrl: site, allRuns: [r] });
    expect(today.workItems[0]!.closed).toBe(true);
    expect(yesterday.workItems[0]!.closed).toBe(false);
    // Each day carries only its own steps.
    expect(yesterday.workItems[0]!.runs[0]!.steps.map((s) => s.step)).toEqual([1]);
    expect(today.workItems[0]!.runs[0]!.steps.map((s) => s.step)).toEqual([2]);
    expect(today.workItems[0]!.runs[0]!.started).toBe(false);
  });

  it('counts overlapping time once and rounds hours up to a quarter', () => {
    expect(
      coveredMs([
        [0, 10],
        [5, 20],
        [30, 40],
      ]),
    ).toBe(30);
    expect(toHours(0)).toBe(0.25);
    expect(toHours(61 * 60_000)).toBe(1.25);
    const a = tick(createRun(proc, 'A', at(9), 7), [1, at(10)]);
    const b = tick(createRun(proc, 'B', at(9, 30), 7), [1, at(10, 30)]);
    expect(exportOf([a, b]).workItems[0]!.hours).toBe(1.5);
  });

  it('escapes user text and makes links absolute', () => {
    const r = tick(createRun(proc, '<b>x</b> & "y"', at(9), 3), [1, at(9, 5)]);
    const w = exportOf([r]).workItems[0]!;
    expect(w.commentHtml).toContain('&lt;b&gt;x&lt;/b&gt; &amp; &quot;y&quot;');
    expect(w.commentHtml).not.toContain('<b>x</b>');
    expect(w.runs[0]!.procedureUrl).toBe('https://docs.example/docs/procedures/patch-esxi-host');
    expect(w.runs[0]!.steps[0]!.url).toBe('https://docs.example/docs/p/01');
    expect(w.commentMarkdown).toContain('\\<b\\>x\\</b\\>');
    expect(w.runs[0]!.nextStep).toEqual({ step: 2, title: 'Enter maintenance mode' });
  });

  it('leaves out runs with nothing ticked that day', () => {
    const r = createRun(proc, 'Only opened', at(9), 9);
    const out = exportOf([r]);
    expect(out.workItems).toEqual([]);
    expect(out.unassigned).toEqual([]);
  });

  it('writes local ISO times with the offset', () => {
    expect(localIso(at(9, 5))).toMatch(/^2026-12-12T09:05:00[+-]\d\d:\d\d$/);
    expect(escapeHtml(`'`)).toBe('&#39;');
  });

  it('remembers when a day was exported', () => {
    const m = new Map<string, string>();
    const store = {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
    } as unknown as Storage;
    expect(getExportedAt(store, '2026-12-12')).toBeUndefined();
    setExportedAt(store, '2026-12-12', 123);
    expect(getExportedAt(store, '2026-12-12')).toBe(123);
    expect(getExportedAt(undefined, '2026-12-12')).toBeUndefined();
  });
});
