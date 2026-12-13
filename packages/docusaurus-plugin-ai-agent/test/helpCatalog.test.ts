import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CLIENT_COMMANDS, type Skill } from '../src/shared/types.js';
import { CATEGORIES } from '../src/client/incident.js';
import {
  HOTKEYS,
  buildHelpCatalog,
  clientCommandAvailable,
  isEditable,
  isHelpKey,
} from '../src/client/helpCatalog.js';

const SRC = join(import.meta.dirname, '..', 'src');
const read = (f: string) => readFileSync(join(SRC, f), 'utf8');

const skill = (command: string, extra: Partial<Skill> = {}): Skill => ({
  command,
  name: command,
  description: `does ${command}`,
  args: [{ name: 'x', required: true }],
  context: 'none',
  tools: [],
  showAsQuickAction: false,
  instructions: '',
  source: 'site',
  ...extra,
});

const ALL = { incident: true, worklog: true, searchHotkeys: true };

describe('help catalog', () => {
  it('lists every registered browser command, so help cannot drift from the registry', () => {
    const cat = buildHelpCatalog({ ...ALL, skills: [] });
    expect(cat.commands.map((c) => c.command).sort()).toEqual(Object.keys(CLIENT_COMMANDS).sort());
    expect(cat.commands.map((c) => c.command)).toContain('help');
  });

  it('every registered command has a handler in the composer', () => {
    const composer = read('theme/AiAgent/Composer.tsx');
    for (const c of Object.keys(CLIENT_COMMANDS)) expect(composer).toContain(`'${c}'`);
  });

  it('lists the site skills with their usage', () => {
    const cat = buildHelpCatalog({
      ...ALL,
      skills: [skill('next-step', { args: [] }), skill('why')],
    });
    const byName = Object.fromEntries(cat.commands.map((c) => [c.command, c]));
    expect(byName['next-step']).toMatchObject({ usage: '/next-step', kind: 'skill' });
    expect(byName['why']?.usage).toBe('/why <x>');
  });

  it('leaves out incident commands when incident mode is off, like the composer', () => {
    const cat = buildHelpCatalog({
      incident: false,
      worklog: false,
      searchHotkeys: true,
      skills: [],
    });
    const names = cat.commands.map((c) => c.command);
    expect(names).toEqual(expect.arrayContaining(['help', 'new', 'rename', 'clear']));
    for (const c of ['incident', 'note', 'escalate', 'done', 'skip', 'pin', 'output'])
      expect(names).not.toContain(c);
    expect(cat.prefixes).toEqual([]);
    expect(clientCommandAvailable('output', { incident: false, worklog: true })).toBe(true);
  });

  it('lists a prefix for every note category, in the form parseNote reads', () => {
    const cat = buildHelpCatalog({ ...ALL, skills: [] });
    expect(cat.prefixes).toHaveLength(CATEGORIES.length);
    expect(cat.prefixes.map((p) => p.prefix)).toEqual(['d:', 't:', 'm:', 'e:', 'c:', 'r:', 'n:']);
  });

  it('drops the search hotkeys when the site turns them off', () => {
    const on = buildHelpCatalog({ ...ALL, skills: [] }).hotkeys.map((h) => h.keys);
    const off = buildHelpCatalog({ ...ALL, searchHotkeys: false, skills: [] }).hotkeys.map(
      (h) => h.keys,
    );
    expect(on).toContain('/');
    expect(off).not.toContain('/');
    expect(off).toContain('?');
  });

  it('every hotkey is still handled where the catalog says it is', () => {
    for (const h of HOTKEYS) expect(read(h.source), h.keys).toContain(h.needle);
  });
});

describe('the ? key guard', () => {
  const el = (tagName: string, extra: Record<string, unknown> = {}) =>
    ({
      tagName,
      isContentEditable: false,
      getAttribute: () => null,
      ...extra,
    }) as unknown as EventTarget;
  const press = (target: EventTarget | null, extra: object = {}) =>
    isHelpKey({ key: '?', target, ...extra });

  it('opens on a bare ? over the page', () => {
    expect(press(el('BODY'))).toBe(true);
    expect(press(el('BUTTON'))).toBe(true);
  });

  it('ignores editable targets', () => {
    for (const t of ['INPUT', 'TEXTAREA', 'SELECT']) expect(press(el(t))).toBe(false);
    expect(press(el('DIV', { isContentEditable: true }))).toBe(false);
    expect(press(el('DIV', { getAttribute: () => 'true' }))).toBe(false);
    expect(isEditable(el('DIV', { getAttribute: () => 'false' }))).toBe(false);
  });

  it('ignores other keys, modified keys, handled events and IME composition', () => {
    expect(isHelpKey({ key: '/', target: el('BODY') })).toBe(false);
    expect(press(el('BODY'), { ctrlKey: true })).toBe(false);
    expect(press(el('BODY'), { metaKey: true })).toBe(false);
    expect(press(el('BODY'), { altKey: true })).toBe(false);
    expect(press(el('BODY'), { defaultPrevented: true })).toBe(false);
    expect(press(el('BODY'), { isComposing: true })).toBe(false);
  });

  it('treats a missing target as not editable', () => {
    expect(press(null)).toBe(true);
  });
});
