import { describe, expect, it } from 'vitest';
import { addEntry, createIncident, setSpecialist, strikeEntry } from '../src/client/incident.js';
import { reportMarkdown } from '../src/client/incidentReport.js';
import {
  buildPersonaPrompt,
  initials,
  parseSpecialist,
  personaThread,
  resolvePersonas,
  specialistMessages,
  threadMessages,
  withSpecialist,
} from '../src/client/personas.js';

const T0 = Date.UTC(2026, 11, 12, 14, 0);
const base = () =>
  createIncident({ title: 'Datastore offline', services: 'esx01, LUN 12' }, 'Ana', T0);

describe('incident team personas', () => {
  it('has the coach, the SME and the comms lead by default', () => {
    const team = resolvePersonas();
    expect(team.map((p) => p.id)).toEqual(['coach', 'sme', 'comms']);
    expect(team.find((p) => p.id === 'comms')!.tools).toEqual([]);
    expect(team.find((p) => p.id === 'coach')!.prompt).toMatch(/escalat/i);
  });

  it('applies site changes, removals and additions', () => {
    const team = resolvePersonas([
      { id: 'coach', name: 'Major incident manager', starters: ['Who is on call?'] },
      { id: 'comms', enabled: false },
      { id: 'dba', name: 'DBA', prompt: 'You are the database administrator.', tools: [] },
      { id: 'broken', name: 'No prompt' },
    ]);
    expect(team.map((p) => p.id)).toEqual(['coach', 'sme', 'dba']);
    expect(team[0]!.name).toBe('Major incident manager');
    expect(team[0]!.starters).toEqual(['Who is on call?']);
    expect(team[0]!.prompt).toMatch(/incident coach/);
    expect(team[2]).toMatchObject({ name: 'DBA', tools: [], category: 'triage' });
  });

  it('gives the SME the incident specialist name and brief', () => {
    const sme = resolvePersonas().find((p) => p.id === 'sme')!;
    expect(withSpecialist(sme, base())).toBe(sme);
    const inc = setSpecialist(
      base(),
      {
        name: 'vSphere storage SME',
        focus: 'Paths to LUN 12',
        brief: 'You know VMFS.',
        by: 'Ana',
        source: 'model',
      },
      T0,
    );
    const p = withSpecialist(sme, inc);
    expect(p.name).toBe('vSphere storage SME');
    expect(p.intro).toBe('Paths to LUN 12');
    expect(p.prompt).toContain('You know VMFS.');
    expect(setSpecialist(inc, undefined).specialist).toBeUndefined();
  });

  it('builds a prompt grounded in the incident, naming the rest of the team', () => {
    const team = resolvePersonas();
    const inc = addEntry(
      base(),
      { category: 'triage', text: 'Paths dead on esx01' },
      'Ana',
      T0 + 60_000,
    );
    const coach = buildPersonaPrompt({
      siteTitle: 'Ops',
      persona: team[0]!,
      team,
      incident: inc,
      now: T0 + 120_000,
    });
    expect(coach).toContain(inc.ref);
    expect(coach).toContain('Paths dead on esx01');
    expect(coach).toContain('- Comms lead');
    expect(coach).not.toContain('- Incident coach');
    expect(coach).toContain('search_docs');
    const comms = buildPersonaPrompt({
      siteTitle: 'Ops',
      persona: team[2]!,
      team,
      incident: inc,
      extra: 'Be brief.',
    });
    expect(comms).not.toContain('search_docs');
    expect(comms).toContain('Be brief.');
  });

  it('reads each persona conversation back from the timeline', () => {
    let inc = base();
    const ask = (id: string, name: string, q: string, a: string, at: number) =>
      (inc = addEntry(
        inc,
        { category: 'triage', source: 'agent', text: q, detail: a, at, persona: { id, name } },
        'Ana',
        at,
      ));
    ask('sme', 'Storage SME', 'What next?', 'Check paths.', T0 + 1000);
    ask('coach', 'Incident coach', 'Escalate?', 'Yes, vendor.', T0 + 2000);
    ask('sme', 'Storage SME', 'And then?', 'Rescan.', T0 + 3000);
    inc = addEntry(
      inc,
      { category: 'triage', source: 'agent', text: 'panel question' },
      'Ana',
      T0 + 4000,
    );
    const thread = personaThread(inc, 'sme');
    expect(thread.map((e) => e.text)).toEqual(['What next?', 'And then?']);
    expect(threadMessages(thread, 1)).toEqual([
      { role: 'user', content: 'And then?' },
      { role: 'assistant', content: 'Rescan.' },
    ]);
    inc = strikeEntry(inc, thread[0]!.id, 'Ana');
    expect(personaThread(inc, 'sme')).toHaveLength(1);
    const md = reportMarkdown(inc, T0 + 5000);
    expect(md).toContain('Asked the Incident coach: “Escalate?”');
    expect(md).toContain('Asked the docs agent: “panel question”');
  });
});

describe('briefing the subject-matter expert', () => {
  it('sends the incident as data', () => {
    const [sys, user] = specialistMessages(base(), T0);
    expect(sys!.content).toMatch(/Name:/);
    expect(user!.content).toContain('esx01, LUN 12');
  });

  it('parses the reply, tolerating markdown', () => {
    expect(
      parseSpecialist(
        '**Name:** "vSphere storage SME"\n**Focus:** Paths and datastores.\n**Brief:**\nYou are an expert in VMFS.\nMore.',
      ),
    ).toEqual({
      name: 'vSphere storage SME',
      focus: 'Paths and datastores.',
      brief: 'You are an expert in VMFS.\nMore.',
    });
    expect(parseSpecialist('I think you need a storage person.')).toBeUndefined();
    expect(parseSpecialist('Name: X\nBrief:   ')).toBeUndefined();
  });

  it('makes short badges', () => {
    expect(initials('Incident coach')).toBe('IC');
    expect(initials('vSphere storage SME')).toBe('SME');
    expect(initials('Comms lead')).toBe('CL');
  });
});
