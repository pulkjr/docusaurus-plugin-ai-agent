// Copies non-TS assets (CSS modules, etc.) from src/ to lib/ after tsc.
import { cpSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { dirname, extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = fileURLToPath(new URL('../src', import.meta.url));
const out = fileURLToPath(new URL('../lib', import.meta.url));
const ASSET_EXT = new Set(['.css', '.svg', '.json']);

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (ASSET_EXT.has(extname(p))) {
      const dest = join(out, relative(src, p));
      mkdirSync(dirname(dest), { recursive: true });
      cpSync(p, dest);
    }
  }
}
walk(src);
