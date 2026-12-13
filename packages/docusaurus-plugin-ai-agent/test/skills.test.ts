import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BUILTIN_SKILLS_DIR,
  loadSkills,
  parseSkill,
  SkillValidationError,
} from '../src/node/skills.js';
import {
  availableSkills,
  parseSlashCommand,
  renderSkill,
  tokenize,
} from '../src/client/skills/render.js';

const skillMd = (fm: string, body = 'Do {{args.x}} on {{page.title}}') =>
  `---\n${fm}\n---\n${body}\n`;
const valid =
  'name: X\ndescription: d\ncommand: do-x\ncontext: page\nargs:\n  - name: x\n    required: true';

describe('parseSkill', () => {
  it('parses a valid skill with defaults', () => {
    const { skill, problems } = parseSkill('x.md', skillMd(valid), 'site');
    expect(problems).toEqual([]);
    expect(skill).toMatchObject({
      command: 'do-x',
      context: 'page',
      tools: ['search_docs', 'get_doc', 'get_procedure'],
      showAsQuickAction: false,
      source: 'site',
    });
  });

  it.each([
    ['unknown tool', valid + '\ntools: [rm_rf]', undefined, /tools/],
    ['bad command', valid.replace('do-x', 'Do X'), undefined, /command/],
    ['unknown placeholder', valid, 'Hi {{secret.key}}', /unknown placeholder \{\{secret.key\}\}/],
    ['undeclared arg', valid, 'Hi {{args.nope}}', /undeclared argument/],
    [
      'page placeholder w/o context',
      valid.replace('context: page', 'context: none'),
      'Hi {{page.title}}',
      /context is "none"/,
    ],
    ['empty body', valid, '   ', /empty/],
    ['unknown key', valid + '\nfoo: bar', undefined, /not allowed/],
    ['navigate outside a procedure', valid + '\nnavigate: next', undefined, /navigate requires/],
    ['reserved command', valid.replace('do-x', 'clear'), undefined, /reserved/],
    ['bad navigate value', valid + '\nnavigate: sideways', undefined, /navigate/],
  ])('rejects %s', (_label, fm, body, re) => {
    const { skill, problems } = parseSkill('x.md', skillMd(fm, body), 'site');
    expect(skill).toBeUndefined();
    expect(problems.join('\n')).toMatch(re);
  });
});

describe('loadSkills', () => {
  const site = () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'skills-'));
    mkdirSync(path.join(dir, 'ai-skills'));
    return dir;
  };

  it('loads builtins and lets site skills override by command', async () => {
    const dir = site();
    writeFileSync(
      path.join(dir, 'ai-skills/explain.md'),
      skillMd('name: Mine\ndescription: d\ncommand: explain', 'custom'),
    );
    const skills = await loadSkills(dir, { dir: 'ai-skills', disableBuiltins: ['triage'] });
    const cmds = skills.map((s) => s.command).sort();
    expect(cmds).toEqual(['explain', 'next', 'status-update', 'walk']);
    expect(skills.find((s) => s.command === 'explain')!.source).toBe('site');
  });

  it('builtins ship valid', async () => {
    const skills = await loadSkills(
      site(),
      { dir: 'missing', disableBuiltins: false },
      BUILTIN_SKILLS_DIR,
    );
    expect(skills.length).toBeGreaterThanOrEqual(4);
  });

  it('reports duplicate commands and all problems together', async () => {
    const dir = site();
    writeFileSync(
      path.join(dir, 'ai-skills/a.md'),
      skillMd('name: A\ndescription: d\ncommand: dup', 'x'),
    );
    writeFileSync(
      path.join(dir, 'ai-skills/b.md'),
      skillMd('name: B\ndescription: d\ncommand: dup', 'x'),
    );
    writeFileSync(path.join(dir, 'ai-skills/c.md'), skillMd('name: C\ncommand: c', 'x'));
    const err = await loadSkills(dir, { dir: 'ai-skills', disableBuiltins: true }).catch((e) => e);
    expect(err).toBeInstanceOf(SkillValidationError);
    expect((err as SkillValidationError).problems.join('\n')).toMatch(
      /already defined[\s\S]*description/,
    );
  });
});

describe('runtime skill helpers', () => {
  const { skill } = parseSkill(
    'x.md',
    skillMd(
      'name: T\ndescription: d\ncommand: triage\ncontext: page\nargs:\n  - name: host\n    required: true\n  - name: symptom\n',
      'Host {{args.host}} symptom {{args.symptom}} sel {{selection}} p {{page.title}}',
    ),
    'site',
  );

  it('tokenizes quoted args', () => {
    expect(tokenize('a "b c" d\\"e')).toEqual(['a', 'b c', 'd\\"e']);
  });

  it('parses positional, key=value and remainder args', () => {
    expect(parseSlashCommand('/triage esx01 vm is down', [skill!])).toMatchObject({
      args: { host: 'esx01', symptom: 'vm is down' },
      missing: [],
    });
    expect(parseSlashCommand('/triage symptom=slow host=esx02', [skill!])!.args).toEqual({
      host: 'esx02',
      symptom: 'slow',
    });
    expect(parseSlashCommand('/triage', [skill!])!.missing).toEqual(['host']);
    expect(parseSlashCommand('/unknown x', [skill!])).toBeNull();
    expect(parseSlashCommand('not a command', [skill!])).toBeNull();
  });

  it('renders placeholders as plain text', () => {
    expect(renderSkill(skill!, { args: { host: '{{page.title}}' }, selection: 'sel' })).toBe(
      'Host {{page.title}} symptom (not provided) sel sel p (not provided)',
    );
  });

  it('filters skills by context', () => {
    const s = (context: 'page' | 'procedure' | 'none') => ({ ...skill!, context });
    expect(
      availableSkills([s('none'), s('page'), s('procedure')], {
        hasPage: true,
        hasProcedure: false,
      }),
    ).toHaveLength(2);
  });
});
