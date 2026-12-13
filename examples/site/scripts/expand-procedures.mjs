// Demo of the "procedure" convention: for every doc with `type: procedure`, copy each
// `include::[title](path.md)` target that lives OUTSIDE the procedure's folder into it,
// so a single-source file becomes a step page inside the procedure after build.
// Copies are git-ignored via a generated .gitignore in each procedure folder.
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

const DOCS = resolve(import.meta.dirname, '../docs');
const INCLUDE = /^\s*include::\[([^\]]*)\]\(([^)\s]+)\)\s*$/gm;

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (/\.mdx?$/.test(name)) yield p;
  }
}

for (const file of walk(DOCS)) {
  const src = readFileSync(file, 'utf8');
  if (!/^type:\s*procedure\s*$/m.test(src.split(/^---$/m)[1] ?? '')) continue;
  const dir = dirname(file);
  const copied = [];
  let position = 0;
  for (const m of src.matchAll(INCLUDE)) {
    position += 1;
    const target = resolve(dir, m[2]);
    if (dirname(target) === dir || !existsSync(target)) continue;
    const dest = join(dir, basename(target));
    const body = readFileSync(target, 'utf8').replace(
      /^---\n/,
      `---\n# GENERATED from ${m[2]} by scripts/expand-procedures.mjs. Do not edit.\nsidebar_position: ${position + 1}\n`,
    );
    writeFileSync(dest, body);
    copied.push(basename(target));
  }
  if (copied.length) {
    writeFileSync(join(dir, '.gitignore'), `# generated step copies\n${copied.join('\n')}\n`);
    console.log(`[expand-procedures] ${file.slice(DOCS.length)} → ${copied.join(', ')}`);
  }
}
