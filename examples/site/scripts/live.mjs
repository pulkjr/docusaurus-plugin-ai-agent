// Run the example site against a real OpenAI-compatible endpoint instead of the mock.
// Reads examples/site/.env.local (copy .env.example), then runs `docusaurus <cmd>`.
// Usage: node scripts/live.mjs start|build
// The plain `start`/`build` scripts keep using the mock so e2e tests stay offline.
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const siteDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const envFile = path.join(siteDir, '.env.local');
const cmd = process.argv[2];

if (!['start', 'build'].includes(cmd)) {
  console.error('Usage: node scripts/live.mjs start|build');
  process.exit(2);
}
if (!existsSync(envFile)) {
  console.error('Missing examples/site/.env.local. Copy .env.example to .env.local and edit it.');
  process.exit(1);
}
process.loadEnvFile(envFile);
for (const name of ['AI_AGENT_ENDPOINT', 'AI_AGENT_MODEL']) {
  if (!process.env[name]) {
    console.error(`${name} is not set in .env.local`);
    process.exit(1);
  }
}
console.log(`Live LLM: ${process.env.AI_AGENT_ENDPOINT} (model ${process.env.AI_AGENT_MODEL})`);

const run = (bin, args) => {
  const r = spawnSync(process.execPath, [bin, ...args], { cwd: siteDir, stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
run(path.join(siteDir, 'scripts/expand-procedures.mjs'), []);
const require = createRequire(import.meta.url);
run(require.resolve('@docusaurus/core/bin/docusaurus.mjs'), [cmd]);
