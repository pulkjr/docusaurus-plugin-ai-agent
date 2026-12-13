#!/usr/bin/env node
/**
 * `npx docusaurus-plugin-ai-agent validate-env <file...>`: checks environment
 * files (`ai-agent.env/v1`) and services files (`ai-agent.services/v1`, told apart
 * by their `schema` field) before they are put on a server. Exit code 1 if any
 * file has a problem, including a single skipped item in a services file.
 */
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { aiOffReason, ENV_SCHEMA, parseEnvFile, type EnvFile } from './shared/envFile.js';
import { parseServicesFile, SERVICES_SCHEMA } from './shared/servicesFile.js';

const VERSION = (
  JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    version: string;
  }
).version;

const SECRET_KEY = /(^|_)(api[-_]?key|secret|token|password|passwd|bearer|authorization)$/i;

/** Field paths whose names look like secrets. The file is public to every site user. */
export function secretLookingFields(value: unknown, path = ''): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => secretLookingFields(v, `${path}[${i}]`));
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([k, v]) => {
    const p = path ? `${path}.${k}` : k;
    return [...(SECRET_KEY.test(k) ? [p] : []), ...secretLookingFields(v, p)];
  });
}

function summary(env: EnvFile): string {
  const name = env.environment?.label ?? env.environment?.name ?? 'unnamed environment';
  const off = aiOffReason(env, VERSION);
  const ai = off
    ? `AI off (${off})`
    : `AI on: ${new URL(env.ai!.endpoint!).host}, model ${env.ai!.chatModel}`;
  return `${name}; ${ai}`;
}

/** Validates one file. Returns the lines to print and whether it passed. */
export function validateEnvFileText(text: string): { ok: boolean; lines: string[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    return { ok: false, lines: [`not valid JSON: ${(err as Error).message}`] };
  }
  if (
    typeof raw === 'object' &&
    raw !== null &&
    (raw as { schema?: unknown }).schema === SERVICES_SCHEMA
  )
    return validateServicesFile(raw);
  const res = parseEnvFile(raw);
  const warnings = secretLookingFields(raw).map(
    (p) => `warning: ${p} looks like a secret. Anyone who can open the site can read this file.`,
  );
  if (!res.ok) return { ok: false, lines: [...res.errors, ...warnings] };
  return { ok: true, lines: [summary(res.env), ...warnings] };
}

function validateServicesFile(raw: unknown): { ok: boolean; lines: string[] } {
  const res = parseServicesFile(raw);
  const warnings = secretLookingFields(raw).map(
    (p) => `warning: ${p} looks like a secret. Anyone who can open the site can read this file.`,
  );
  if (!res.ok || !res.file) return { ok: false, lines: [...res.problems, ...warnings] };
  const count = res.file.groups.reduce((n, g) => n + g.items.length, 0);
  const pinned = res.file.groups.reduce((n, g) => n + g.items.filter((i) => i.pinned).length, 0);
  const summary = `${count} service${count === 1 ? '' : 's'} in ${res.file.groups.length} group${res.file.groups.length === 1 ? '' : 's'}, ${pinned} pinned`;
  // The site would still show the valid items, but the file should be fixed before it is deployed.
  return {
    ok: res.problems.length === 0,
    lines: [summary, ...res.problems.map((p) => `problem: ${p}`), ...warnings],
  };
}

function usage(): never {
  console.error(
    `Usage: docusaurus-plugin-ai-agent validate-env <file...>\n\n` +
      `Checks ${ENV_SCHEMA} environment files and ${SERVICES_SCHEMA} services files\n` +
      `(told apart by their "schema" field). Exits 1 on any problem. Plugin version ${VERSION}.`,
  );
  process.exit(2);
}

function main(argv: string[]) {
  const [cmd, ...files] = argv;
  if (cmd !== 'validate-env' || !files.length) usage();
  let failed = false;
  for (const file of files) {
    let text: string;
    try {
      text = readFileSync(file, 'utf8');
    } catch (err) {
      console.error(`✗ ${file}: ${(err as Error).message}`);
      failed = true;
      continue;
    }
    const { ok, lines } = validateEnvFileText(text);
    failed ||= !ok;
    const out = [`${ok ? '✓' : '✗'} ${file}`, ...lines.map((l) => `  ${l}`)].join('\n');
    if (ok) console.log(out);
    else console.error(out);
  }
  process.exit(failed ? 1 : 0);
}

// Run only as a program, not when imported by tests.
// npm runs bins through a symlink, so compare real paths.
const invokedAs = process.argv[1] ? realpathSync(process.argv[1]) : '';
if (invokedAs === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
