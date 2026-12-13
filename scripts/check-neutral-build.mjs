#!/usr/bin/env node
// Plan B1: a production build is environment-neutral. It carries no LLM endpoint, mock
// model or environment file, so the same build/ folder works with any server's
// _env/ai-agent.env.json. Usage: node scripts/check-neutral-build.mjs [build dir]
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const dir = path.resolve(process.argv[2] ?? 'examples/site/build');
const FORBIDDEN = [
  /localhost:\d+/,
  /\/\/localhost\b/,
  /127\.0\.0\.1:\d+/,
  /\bmock-gpt\b/,
  /llm-proxy\.example\.com/,
];
const TEXT = new Set(['.html', '.js', '.json', '.css', '.txt', '.xml', '.map']);

const problems = [];
function walk(d) {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    const rel = path.relative(dir, p);
    if (e.isDirectory()) {
      if (e.name === '_env')
        problems.push(`${rel}/: an environment folder must not ship in the build`);
      walk(p);
    } else if (/(^|\.)env\.json$|ai-agent\.services\.json$/.test(e.name)) {
      problems.push(`${rel}: an environment file must not ship in the build`);
    } else if (TEXT.has(path.extname(e.name))) {
      const text = readFileSync(p, 'utf8');
      for (const re of FORBIDDEN) {
        const m = text.match(re);
        if (m) problems.push(`${rel}: contains "${m[0]}"`);
      }
    }
  }
}
walk(dir);
if (problems.length) {
  console.error(`✗ ${path.relative(process.cwd(), dir)} is not environment-neutral:`);
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
console.log(`✓ ${path.relative(process.cwd(), dir)} is environment-neutral`);
