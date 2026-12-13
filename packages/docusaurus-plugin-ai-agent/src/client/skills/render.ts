import type { Skill } from '../../shared/types.js';

export interface SkillVars {
  args: Record<string, string>;
  page?: { title: string; url: string; section?: string };
  procedure?: {
    title: string;
    url: string;
    currentStep: number;
    totalSteps: number;
    /** Step the user was on when the skill was invoked (differs after `navigate`). */
    fromStep?: number;
  };
  selection?: string;
  input?: string;
}

/** Replace {{placeholders}} with values. Pure string substitution: no code runs. */
export function renderSkill(skill: Skill, vars: SkillVars): string {
  const lookup: Record<string, string | undefined> = {
    'page.title': vars.page?.title,
    'page.url': vars.page?.url,
    'page.section': vars.page?.section,
    'procedure.title': vars.procedure?.title,
    'procedure.url': vars.procedure?.url,
    'procedure.currentStep': vars.procedure ? String(vars.procedure.currentStep) : undefined,
    'procedure.totalSteps': vars.procedure ? String(vars.procedure.totalSteps) : undefined,
    'procedure.fromStep': vars.procedure
      ? String(vars.procedure.fromStep ?? vars.procedure.currentStep)
      : undefined,
    selection: vars.selection,
    input: vars.input,
  };
  return skill.instructions.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, key: string) => {
    const v = key.startsWith('args.') ? vars.args[key.slice(5)] : lookup[key];
    return v ?? '(not provided)';
  });
}

/** Split an argument string, honouring "double quoted" values. */
export function tokenize(input: string): string[] {
  const out: string[] = [];
  const re = /"((?:\\.|[^"\\])*)"|(\S+)/g;
  for (const m of input.matchAll(re))
    out.push(m[1] !== undefined ? m[1].replace(/\\"/g, '"') : (m[2] ?? ''));
  return out;
}

export interface ParsedSlash {
  skill: Skill;
  args: Record<string, string>;
  rest: string;
  missing: string[];
}

/**
 * Parse "/command arg1 arg2…". Supports `name=value` pairs and positional
 * values; the last declared argument receives any remaining text.
 */
export function parseSlashCommand(input: string, skills: Skill[]): ParsedSlash | null {
  const m = /^\/([a-z0-9][a-z0-9-]*)(?:\s+([\s\S]*))?$/.exec(input.trim());
  if (!m) return null;
  const skill = skills.find((s) => s.command === m[1]);
  if (!skill) return null;
  const rest = (m[2] ?? '').trim();
  const args: Record<string, string> = {};
  const positional: string[] = [];
  for (const tok of tokenize(rest)) {
    const kv = /^([a-zA-Z_]\w*)=([\s\S]*)$/.exec(tok);
    if (kv && skill.args.some((a) => a.name === kv[1])) args[kv[1] ?? ''] = kv[2] ?? '';
    else positional.push(tok);
  }
  const unfilled = skill.args.filter((a) => !(a.name in args));
  unfilled.forEach((a, i) => {
    if (!positional.length) return;
    const isLast = i === unfilled.length - 1;
    args[a.name] = isLast ? positional.splice(0).join(' ') : (positional.shift() ?? '');
  });
  const missing = skill.args.filter((a) => a.required && !args[a.name]).map((a) => a.name);
  return { skill, args, rest, missing };
}

/** Skills usable in the given context. */
export function availableSkills(
  skills: Skill[],
  ctx: { hasPage: boolean; hasProcedure: boolean },
): Skill[] {
  return skills.filter(
    (s) =>
      s.context === 'none' ||
      (s.context === 'page' && ctx.hasPage) ||
      (s.context === 'procedure' && ctx.hasProcedure),
  );
}
