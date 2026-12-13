import { describe, expect, it } from 'vitest';
import {
  createRun,
  createRunStorage,
  currentRunFor,
  dayText,
  formatDuration,
  groupByDay,
  isComplete,
  nextStep,
  parseWorkItemId,
  resumeUrl,
  RUN_PREFIX,
  toggleStep,
} from '../src/client/worklog.js';

class MemoryStorage implements Storage {
  private m = new Map<string, string>();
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

const proc = {
  url: '/docs/procedures/patch-esxi-host/',
  title: 'Patch an ESXi host',
  steps: [
    { title: 'Pre-checks', url: '/docs/p/01' },
    { title: 'Enter maintenance mode', url: '/docs/p/02' },
    { title: 'Apply the patch', url: '/docs/p/03' },
  ],
};
const at = (h: number, m = 0, day = 12) => new Date(2026, 11, day, h, m).getTime();

describe('runs', () => {
  it('normalises the procedure url and trims the label', () => {
    const r = createRun(proc, '  Prod Boston VMware cluster  ', at(9));
    expect(r.procedureUrl).toBe('/docs/procedures/patch-esxi-host');
    expect(r.label).toBe('Prod Boston VMware cluster');
    expect(r.steps).toHaveLength(3);
  });

  it('records the time a step is ticked and clears it on untick', () => {
    let r = createRun(proc, '', at(9));
    r = toggleStep(r, 1, at(9, 14));
    expect(r.done[1]).toBe(at(9, 14));
    expect(nextStep(r)).toBe(2);
    expect(resumeUrl(r)).toBe('/docs/p/02');
    r = toggleStep(r, 1, at(9, 20));
    expect(r.done[1]).toBeUndefined();
  });

  it('completes when every step is done, and reopens on untick', () => {
    let r = createRun(proc, '', at(9));
    r = toggleStep(r, 1, at(9, 10));
    r = toggleStep(r, 3, at(9, 40));
    r = toggleStep(r, 2, at(9, 30));
    expect(isComplete(r)).toBe(true);
    expect(r.completedAt).toBe(at(9, 40));
    expect(resumeUrl(r)).toBe(r.procedureUrl);
    r = toggleStep(r, 3, at(10));
    expect(isComplete(r)).toBe(false);
    expect(r.completedAt).toBeUndefined();
  });

  it('picks the chosen run, else the latest open run of that procedure', () => {
    const done = { ...createRun(proc, 'Denver'), done: { 1: 1, 2: 2, 3: 3 } };
    const open = createRun(proc, 'Boston');
    const other = createRun({ ...proc, url: '/docs/other' }, 'x');
    const runs = [done, open, other];
    expect(currentRunFor(runs, proc.url, null)?.id).toBe(open.id);
    expect(currentRunFor(runs, proc.url, done.id)?.id).toBe(done.id);
    expect(currentRunFor(runs, proc.url, 'gone')?.id).toBe(open.id);
  });
});

describe('work items', () => {
  it('reads an ID from a number, #ID, AB#ID or a work item link', () => {
    expect(parseWorkItemId('12345')).toBe(12345);
    expect(parseWorkItemId(' #12345 ')).toBe(12345);
    expect(parseWorkItemId('AB#12345')).toBe(12345);
    expect(parseWorkItemId('https://ado.example/org/proj/_workitems/edit/12345/')).toBe(12345);
    expect(parseWorkItemId('https://ado.example/org/proj/_boards/board?workitem=678')).toBe(678);
    expect(parseWorkItemId('')).toBeUndefined();
    expect(parseWorkItemId('0')).toBeUndefined();
    expect(parseWorkItemId('12a')).toBeUndefined();
    expect(parseWorkItemId('Prod Boston')).toBeUndefined();
  });

  it('starts a run with a work item, and without one by default', () => {
    expect(createRun(proc, 'X', at(9), 42).workItemId).toBe(42);
    expect('workItemId' in createRun(proc, 'X', at(9))).toBe(false);
  });
});

describe('days', () => {
  it('splits a run across the days its steps were done', () => {
    let r = createRun(proc, 'Prod Boston VMware cluster', at(16, 0, 11));
    r = toggleStep(r, 1, at(16, 30, 11));
    r = toggleStep(r, 2, at(9, 5, 12));
    const days = groupByDay([r]);
    expect(days.map((d) => new Date(d.start).getDate())).toEqual([12, 11]);
    expect(days[0]!.entries[0]!.started).toBe(false);
    expect(days[0]!.entries[0]!.steps.map((s) => s.step)).toEqual([2]);
    expect(days[1]!.entries[0]!.started).toBe(true);
    expect(days[1]!.entries[0]!.steps.map((s) => s.title)).toEqual(['Pre-checks']);
  });

  it('orders entries in a day by when work began', () => {
    const a = toggleStep(createRun(proc, 'B', at(11)), 1, at(11, 5));
    const b = toggleStep(createRun(proc, 'A', at(8)), 1, at(8, 5));
    const [day] = groupByDay([a, b]);
    expect(day!.entries.map((e) => e.run.label)).toEqual(['A', 'B']);
  });

  it('writes a plain-text day summary with the label and next step', () => {
    const r = toggleStep(createRun(proc, 'Prod Boston VMware cluster', at(9)), 1, at(9, 14));
    const text = dayText(groupByDay([r])[0]!, at(12));
    expect(text.split('\n')[0]).toBe('Today');
    expect(text).toContain('Prod Boston VMware cluster: Patch an ESXi host');
    expect(text).toContain('1. Pre-checks');
    expect(text).toContain('1 of 3 steps done, next: Enter maintenance mode');
  });

  it('formats durations', () => {
    expect(formatDuration(20_000)).toBe('under a minute');
    expect(formatDuration(41 * 60_000)).toBe('41 min');
    expect(formatDuration(120 * 60_000)).toBe('2 h');
    expect(formatDuration(95 * 60_000)).toBe('1 h 35 min');
  });
});

describe('storage', () => {
  it('saves runs and the current pick, and drops runs past retention', () => {
    const ls = new MemoryStorage();
    const now = at(12);
    const s = createRunStorage(ls, { retentionDays: 30 }, () => now);
    const fresh = createRun(proc, 'fresh', now);
    const old = createRun(proc, 'old', now - 31 * 86_400_000);
    s.save(fresh);
    s.save(old);
    ls.setItem(RUN_PREFIX + 'junk', '{not json');
    s.setCurrent('/docs/procedures/patch-esxi-host/', fresh.id);

    expect(s.loadAll().map((r) => r.label)).toEqual(['fresh']);
    expect(ls.getItem(RUN_PREFIX + old.id)).toBeNull();
    expect(ls.getItem(RUN_PREFIX + 'junk')).toBeNull();
    expect(s.getCurrent('/docs/procedures/patch-esxi-host')).toBe(fresh.id);
  });

  it('keeps working when storage is unavailable', () => {
    const s = createRunStorage(undefined, { retentionDays: 30 });
    s.save(createRun(proc));
    expect(s.loadAll()).toEqual([]);
    expect(s.getCurrent(proc.url)).toBeNull();
  });
});
