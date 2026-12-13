import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import matter from 'gray-matter';
import { Joi } from '@docusaurus/utils-validation';
import { AGENT_TOOL_NAMES, type Skill, type SkillArg, CLIENT_COMMANDS } from '../shared/types.js';

/** Placeholders a skill body may reference (besides {{args.<declared>}}). */
export const STATIC_PLACEHOLDERS = [
  'page.title',
  'page.url',
  'page.section',
  'procedure.title',
  'procedure.url',
  'procedure.currentStep',
  'procedure.fromStep',
  'procedure.totalSteps',
  'selection',
  'input',
] as const;

const PLACEHOLDER_RE = /\{\{\s*([\w.]+)\s*\}\}/g;

const frontMatterSchema = Joi.object({
  name: Joi.string().required(),
  description: Joi.string().required(),
  command: Joi.string()
    .pattern(/^[a-z0-9][a-z0-9-]*$/, 'kebab-case')
    .invalid(...Object.keys(CLIENT_COMMANDS))
    .messages({ 'any.invalid': '"command" /{#value} is reserved for a built-in command' })
    .required(),
  args: Joi.array()
    .items(
      Joi.object({
        name: Joi.string()
          .pattern(/^[a-zA-Z_][\w]*$/)
          .required(),
        description: Joi.string().allow(''),
        required: Joi.boolean().default(false),
      }),
    )
    .default([]),
  context: Joi.string().valid('page', 'procedure', 'none').default('none'),
  tools: Joi.array()
    .items(Joi.string().valid(...AGENT_TOOL_NAMES))
    .unique()
    .default([...AGENT_TOOL_NAMES]),
  model: Joi.string(),
  icon: Joi.string().max(8),
  showAsQuickAction: Joi.boolean().default(false),
  navigate: Joi.string().valid('next', 'previous'),
}).unknown(false);

export class SkillValidationError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Invalid AI agent skills:\n  - ${problems.join('\n  - ')}`);
    this.name = 'SkillValidationError';
  }
}

export const BUILTIN_SKILLS_DIR = fileURLToPath(new URL('../../skills', import.meta.url));

async function listMarkdown(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries
      .filter((e) => e.isFile() && /\.mdx?$/.test(e.name))
      .map((e) => path.join(dir, e.name))
      .sort();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
}

/** Parse and validate one skill file. Returns problems instead of throwing. */
export function parseSkill(
  file: string,
  raw: string,
  source: Skill['source'],
): { skill?: Skill; problems: string[] } {
  const rel = path.basename(file);
  let parsed: matter.GrayMatterFile<string>;
  try {
    parsed = matter(raw);
  } catch (err) {
    return { problems: [`${rel}: cannot parse front matter (${String(err)})`] };
  }
  const { value, error } = frontMatterSchema.validate(parsed.data, { abortEarly: false });
  if (error) return { problems: error.details.map((d) => `${rel}: ${d.message}`) };

  const instructions = parsed.content.trim();
  const problems: string[] = [];
  if (!instructions) problems.push(`${rel}: skill body (instructions) is empty`);

  const args = value.args as SkillArg[];
  const argNames = new Set(args.map((a) => a.name));
  if (argNames.size !== args.length) problems.push(`${rel}: duplicate argument names`);
  for (const m of instructions.matchAll(PLACEHOLDER_RE)) {
    const key = m[1] ?? '';
    if (key.startsWith('args.')) {
      if (!argNames.has(key.slice(5))) {
        problems.push(`${rel}: placeholder {{${key}}} references an undeclared argument`);
      }
    } else if (!(STATIC_PLACEHOLDERS as readonly string[]).includes(key)) {
      problems.push(
        `${rel}: unknown placeholder {{${key}}} (allowed: ${STATIC_PLACEHOLDERS.join(', ')}, args.<name>)`,
      );
    }
  }
  if (value.context === 'none' && /\{\{\s*(page|procedure)\./.test(instructions)) {
    problems.push(`${rel}: uses page/procedure placeholders but context is "none"`);
  }
  if (value.navigate && value.context !== 'procedure') {
    problems.push(`${rel}: navigate requires context "procedure"`);
  }
  if (problems.length) return { problems };

  return {
    problems: [],
    skill: {
      command: value.command,
      name: value.name,
      description: value.description,
      args,
      context: value.context,
      tools: value.tools,
      model: value.model,
      icon: value.icon,
      showAsQuickAction: value.showAsQuickAction,
      ...(value.navigate ? { navigate: value.navigate as 'next' | 'previous' } : {}),
      instructions,
      source,
    },
  };
}

async function loadDir(dir: string, source: Skill['source']) {
  const skills: Skill[] = [];
  const problems: string[] = [];
  const seen = new Map<string, string>();
  for (const file of await listMarkdown(dir)) {
    const res = parseSkill(file, await readFile(file, 'utf8'), source);
    problems.push(...res.problems);
    if (!res.skill) continue;
    const prev = seen.get(res.skill.command);
    if (prev) {
      problems.push(
        `${path.basename(file)}: command "/${res.skill.command}" already defined in ${prev}`,
      );
      continue;
    }
    seen.set(res.skill.command, path.basename(file));
    skills.push(res.skill);
  }
  return { skills, problems };
}

/**
 * Load built-in skills shipped with the plugin plus the site's skills.
 * Site skills override built-ins with the same command. Throws
 * SkillValidationError listing every problem found.
 */
export async function loadSkills(
  siteDir: string,
  opts: { dir: string; disableBuiltins: boolean | string[] },
  builtinDir: string = BUILTIN_SKILLS_DIR,
): Promise<Skill[]> {
  const builtin =
    opts.disableBuiltins === true
      ? { skills: [], problems: [] }
      : await loadDir(builtinDir, 'builtin');
  const site = await loadDir(path.resolve(siteDir, opts.dir), 'site');
  const problems = [...builtin.problems, ...site.problems];
  if (problems.length) throw new SkillValidationError(problems);

  const disabled = new Set(Array.isArray(opts.disableBuiltins) ? opts.disableBuiltins : []);
  const merged = new Map<string, Skill>();
  for (const s of builtin.skills) if (!disabled.has(s.command)) merged.set(s.command, s);
  for (const s of site.skills) merged.set(s.command, s);
  return [...merged.values()];
}
