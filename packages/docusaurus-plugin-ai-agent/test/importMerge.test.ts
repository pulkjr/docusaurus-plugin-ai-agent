import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  addAction,
  addEntry,
  createIncident,
  editEntry,
  setFields,
  setRole,
  sortedEntries,
  strikeEntry,
  updateAction,
  type Incident,
  migrateIncidentV4,
} from '../src/client/incident.js';
import { incidentExport } from '../src/client/incidentReport.js';
import {
  mergeEntry,
  mergeIncident,
  mergeRun,
  parseIncidentExport,
  parseWorklogExport,
  stable,
  worklogExport,
} from '../src/client/importMerge.js';
import { createRun, toggleStep, type Run } from '../src/client/worklog.js';
import { addRunNote } from '../src/client/annotations.js';

const T0 = Date.UTC(2026, 11, 1, 9, 0);
const MIN = 60_000;
const fixture = (name: string) =>
  readFileSync(join(import.meta.dirname, 'fixtures', 'storage', name), 'utf8');

/** What another browser gets: the export file, read back. */
function viaFile(inc: Incident): Incident {
  const r = parseIncidentExport(JSON.stringify(incidentExport(inc, 'https://docs.example/', T0)));
  if ('error' in r) throw new Error(r.error);
  return r.incident;
}

function importInto(local: Incident | undefined, from: Incident, actor: string, now: number) {
  return mergeIncident(local, viaFile(from), actor, now);
}

function base(): Incident {
  let inc = createIncident(
    { title: 'vCenter down', severity: 'SEV1', at: T0 - 10 * MIN },
    'Ana',
    T0,
  );
  inc = addEntry(inc, { category: 'triage', text: 'vpxd stopped on vc01' }, 'Ana', T0 + MIN);
  return setFields(inc, { chatId: 'chat-in-browser-a' }, T0 + MIN);
}

describe('incident import', () => {
  it('adds an incident this browser does not have, as it was (without the chat link)', () => {
    const a = base();
    const r = importInto(undefined, a, 'Bo', T0 + 5 * MIN);
    expect(r).toMatchObject({ isNew: true, changed: true, conflicts: [] });
    expect(r.added.entries).toBe(a.entries.length);
    const { chatId: _chat, ...rest } = a;
    expect(r.incident).toEqual(rest);
    expect(sortedEntries(r.incident)).toEqual(sortedEntries(a));
  });

  it('is a no-op when imported again', () => {
    const a = base();
    const b = importInto(undefined, a, 'Bo', T0 + 5 * MIN).incident;
    const again = importInto(b, a, 'Bo', T0 + 6 * MIN);
    expect(again.changed).toBe(false);
    expect(again.incident).toBe(b);
  });

  it('merges by entry id, logs conflicts once, and converges after a round trip', () => {
    // Browser A works the incident, hands a copy to browser B, and both keep going.
    let a = base();
    let b = importInto(undefined, a, 'Bo', T0 + 2 * MIN).incident;

    a = addEntry(a, { category: 'mitigation', text: 'Restarted vpxd' }, 'Ana', T0 + 3 * MIN);
    a = setFields(a, { title: 'vCenter vpxd crash loop', impact: '' }, T0 + 3 * MIN);
    a = setRole(a, 'comms', 'Cy', 'Ana', T0 + 3 * MIN);
    b = addEntry(b, { category: 'comms', text: 'Posted status page update' }, 'Bo', T0 + 4 * MIN);
    b = setFields(b, { title: 'vCenter outage', impact: 'Nobody can open vSphere' }, T0 + 4 * MIN);
    b = setRole(b, 'comms', 'Dee', 'Bo', T0 + 4 * MIN);

    // A imports B's copy.
    const ra = importInto(a, b, 'Ana', T0 + 10 * MIN);
    expect(ra.changed).toBe(true);
    expect(ra.added.entries).toBeGreaterThanOrEqual(1);
    expect(ra.incident.title).toBe('vCenter vpxd crash loop'); // this browser's value kept
    expect(ra.incident.impact).toBe('Nobody can open vSphere'); // empty here: filled
    expect(ra.incident.roles.comms).toBe('Cy');
    expect(ra.conflicts.map((c) => c.field).sort()).toEqual(['roles.comms', 'title']);
    const logged = ra.incident.entries.filter((e) => e.id.startsWith('import-'));
    expect(logged.map((e) => e.text)).toEqual(
      expect.arrayContaining([
        'Imported copy differs on Title: kept “vCenter vpxd crash loop”, the imported copy has “vCenter outage”.',
        'Imported copy differs on Communications lead: kept “Cy”, the imported copy has “Dee”.',
      ]),
    );
    a = ra.incident;
    expect(importInto(a, b, 'Ana', T0 + 11 * MIN).changed).toBe(false);

    // B imports A's merged copy, then A imports B's: nothing left to change.
    b = importInto(b, a, 'Bo', T0 + 12 * MIN).incident;
    const back = importInto(a, b, 'Ana', T0 + 13 * MIN);
    a = back.incident;
    b = importInto(b, a, 'Bo', T0 + 14 * MIN).incident;
    expect(importInto(a, b, 'Ana', T0 + 15 * MIN).changed).toBe(false);
    expect(importInto(b, a, 'Bo', T0 + 15 * MIN).changed).toBe(false);
    expect(sortedEntries(a)).toEqual(sortedEntries(b));
    // Each side keeps its own value for the fields in conflict; both are on the timeline.
    expect(a.title).toBe('vCenter vpxd crash loop');
    expect(b.title).toBe('vCenter outage');
  });

  it('keeps every version of an entry edited in both browsers, latest edit as the text', () => {
    const a0 = base();
    const id = a0.entries.at(-1)!.id;
    const a = editEntry(a0, id, 'vpxd stopped on vc01 (OOM)', 'Ana', T0 + 5 * MIN);
    const b = editEntry(a0, id, 'vpxd crashed on vc01', 'Bo', T0 + 6 * MIN);
    const m = mergeEntry(a.entries.at(-1)!, b.entries.at(-1)!);
    expect(m.text).toBe('vpxd crashed on vc01');
    // Both browsers' edits are kept as events; nothing anyone wrote is lost.
    expect(m.revisions?.map((r) => [r.actor, r.text])).toEqual([
      ['Ana', 'vpxd stopped on vc01'],
      ['Ana', 'vpxd stopped on vc01 (OOM)'],
      ['Bo', 'vpxd stopped on vc01'],
    ]);
    expect(mergeEntry(m, b.entries.at(-1)!)).toBe(m);
    expect(stable(mergeEntry(b.entries.at(-1)!, a.entries.at(-1)!))).toBe(stable(m));
  });

  it('treats a done action as done and fills fields only one side has', () => {
    let a = addAction(base(), { text: 'Add vpxd memory alert', owner: '' }, T0 + MIN);
    const actionId = a.actions[0]!.id;
    let b = importInto(undefined, a, 'Bo', T0 + 2 * MIN).incident;
    b = updateAction(b, actionId, { done: true, owner: 'Bo', due: '2026-12-20' }, T0 + 3 * MIN);
    a = importInto(a, b, 'Ana', T0 + 4 * MIN).incident;
    expect(a.actions[0]).toMatchObject({ done: true, owner: 'Bo', due: '2026-12-20' });
  });

  it('keeps fields from a newer version', () => {
    const a = base();
    const newer = { ...a, v: 7, futureField: { x: 1 } } as Incident;
    const m = mergeIncident(a, newer, 'Ana', T0 + 9 * MIN);
    expect(m.incident).toMatchObject({ v: 7, futureField: { x: 1 } });
    expect(m.conflicts).toEqual([]);
  });

  it('refuses files that are not incident exports, with a reason', () => {
    expect(parseIncidentExport('{nope')).toEqual({ error: 'The file is not JSON.' });
    expect(parseIncidentExport('{"schema":"ai-agent.worklog/v1"}')).toEqual({
      error: 'The file is not an incident export (ai-agent.incident/v1).',
    });
    expect(parseIncidentExport('{"schema":"ai-agent.incident/v2"}')).toEqual({
      error: 'The file is ai-agent.incident/v2, which this version cannot read.',
    });
    expect(parseIncidentExport('{"schema":"ai-agent.incident/v1","incident":{"id":"x"}}')).toEqual({
      error: 'The incident in the file is incomplete.',
    });
    const v0 = JSON.parse(fixture('incident.v0.json')) as Incident;
    const ok = parseIncidentExport(
      JSON.stringify({ schema: 'ai-agent.incident/v1', incident: v0 }),
    );
    expect(ok).toEqual({ incident: migrateIncidentV4(v0) });
  });
});

describe('work log import', () => {
  const proc = {
    url: '/restart',
    title: 'Restart vCenter services',
    steps: [
      { title: 'Check', url: '/restart/check' },
      { title: 'Restart', url: '/restart/do' },
      { title: 'Verify', url: '/restart/verify' },
    ],
  };
  const note = (text: string, by: string) => ({
    kind: 'note' as const,
    text,
    pageUrl: '/restart/check',
    pageTitle: 'Check',
    anchor: {},
    by,
  });

  function file(runs: Run[]): Run[] {
    const r = parseWorklogExport(JSON.stringify(worklogExport(runs, 'https://docs.example/', T0)));
    if ('error' in r) throw new Error(r.error);
    return r.runs;
  }

  it('adds new runs, joins ticks and notes, and re-import is a no-op', () => {
    let a = toggleStep(createRun(proc, 'vc01', T0), 1, T0 + MIN);
    let b = file([a])[0]!;
    a = addRunNote(toggleStep(a, 2, T0 + 3 * MIN), note('took 4 minutes', 'Ana'), T0 + 4 * MIN);
    b = addRunNote(toggleStep(b, 3, T0 + 5 * MIN), note('verified in vSphere', 'Bo'), T0 + 5 * MIN);
    b = { ...b, label: 'vc01 and vc02' };

    expect(mergeRun(undefined, b)).toMatchObject({ isNew: true, changed: true });
    const m = mergeRun(a, file([b])[0]!);
    expect(m.changed).toBe(true);
    expect(Object.keys(m.run.done).map(Number).sort()).toEqual([1, 2, 3]);
    expect(m.run.notes?.map((n) => n.text).sort()).toEqual([
      'took 4 minutes',
      'verified in vSphere',
    ]);
    expect(m.addedNotes).toBe(1);
    expect(m.run.label).toBe('vc01'); // this browser's value kept
    expect(m.conflicts).toEqual([
      { field: 'label', label: 'label', local: 'vc01', imported: 'vc01 and vc02' },
    ]);
    expect(mergeRun(m.run, file([b])[0]!).changed).toBe(false);
  });

  it('refuses the ADO day export with a pointer to the right file, and skips incomplete runs', () => {
    expect(parseWorklogExport('{"schema":"ai-agent.worklog.ado/v1"}')).toEqual({
      error:
        'That is a day export for Azure DevOps. Import a work log download (Download work log) instead.',
    });
    const v0 = JSON.parse(fixture('run.v0.json')) as Run;
    expect(
      parseWorklogExport(
        JSON.stringify({ schema: 'ai-agent.worklog/v1', runs: [v0, { id: 'x' }] }),
      ),
    ).toEqual({ runs: [v0], skipped: 1 });
  });
});

describe('strike history across browsers (A8)', () => {
  it('a restore in one browser and a re-strike in the other both survive', () => {
    let base = createIncident({ title: 'X' }, 'Ana', T0);
    base = addEntry(base, { category: 'note', text: 'vc02 down' }, 'Ana', T0 + MIN);
    const id = base.entries.at(-1)!.id;
    base = strikeEntry(base, id, 'Ana', T0 + 2 * MIN);
    const a = strikeEntry(base, id, 'Ana', T0 + 3 * MIN); // restored here
    const b = strikeEntry(strikeEntry(base, id, 'Bo', T0 + 4 * MIN), id, 'Bo', T0 + 5 * MIN);
    const merged = mergeIncident(a, b, 'Ana', T0 + 6 * MIN).incident;
    const e = merged.entries.find((x) => x.id === id)!;
    expect(e.strikes?.map((s) => [s.actor, s.action])).toEqual([
      ['Ana', 'strike'],
      ['Ana', 'restore'],
      ['Bo', 'restore'],
      ['Bo', 'strike'],
    ]);
    expect(e.struck).toMatchObject({ actor: 'Bo', at: T0 + 5 * MIN });
    // Merging the other way gives the same entry.
    const back = mergeIncident(b, a, 'Bo', T0 + 6 * MIN).incident.entries.find((x) => x.id === id)!;
    expect(back.strikes).toEqual(e.strikes);
    expect(back.struck).toEqual(e.struck);
  });

  it('an un-strike now propagates', () => {
    let base = createIncident({ title: 'X' }, 'Ana', T0);
    base = addEntry(base, { category: 'note', text: 'n' }, 'Ana', T0 + MIN);
    const id = base.entries.at(-1)!.id;
    base = strikeEntry(base, id, 'Ana', T0 + 2 * MIN);
    const restored = strikeEntry(base, id, 'Bo', T0 + 3 * MIN);
    const merged = mergeIncident(base, restored, 'Ana', T0 + 4 * MIN).incident;
    expect(merged.entries.find((x) => x.id === id)!.struck).toBeUndefined();
  });
});
