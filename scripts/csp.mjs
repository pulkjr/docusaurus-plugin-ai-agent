#!/usr/bin/env node
// Plan A7: the Content-Security-Policy for a built site, tested by e2e (serve-build --csp).
//
// Docusaurus puts a few inline scripts in every page (the colour-mode script, and the
// "wrong baseUrl" banner on the home page). They are allowed by their SHA-256 hash, so
// no 'unsafe-inline' is needed for scripts. The hashes change with the Docusaurus version
// and config, so recompute them on each upgrade:
//
//   node scripts/csp.mjs examples/site/build [path/to/ai-agent.env.json]
//
// prints the header value. connect-src gets the env file's ai.endpoint origin, so the
// policy matches each server's environment file.
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Types a browser executes; anything else (e.g. application/ld+json) is data, not script. */
const JS_TYPES = new Set(['', 'text/javascript', 'application/javascript', 'module']);

function htmlFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    return d.isDirectory() ? htmlFiles(p) : d.name.endsWith('.html') ? [p] : [];
  });
}

/** 'sha256-…' for every distinct inline executable script in the build. */
export function inlineScriptHashes(buildDir) {
  const hashes = new Set();
  for (const file of htmlFiles(buildDir)) {
    const html = readFileSync(file, 'utf8');
    for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      const attrs = m[1];
      if (/\bsrc\s*=/i.test(attrs)) continue;
      const type = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs)?.[1]?.toLowerCase() ?? '';
      if (!JS_TYPES.has(type)) continue;
      hashes.add(`'sha256-${createHash('sha256').update(m[2], 'utf8').digest('base64')}'`);
    }
  }
  return Array.from(hashes).sort();
}

/** The origin of the env file's ai.endpoint, or null. */
export function endpointOrigin(envFile) {
  try {
    const env = JSON.parse(readFileSync(envFile, 'utf8'));
    return env?.ai?.endpoint ? new URL(env.ai.endpoint).origin : null;
  } catch {
    return null;
  }
}

/** The policy, as a header value. */
export function csp({ hashes, connect = [] }) {
  return [
    "default-src 'self'",
    `script-src 'self' ${hashes.join(' ')}`.trim(),
    // React and Docusaurus set style attributes; no inline <style> elements are needed.
    "style-src 'self'",
    "style-src-attr 'unsafe-inline'",
    // Infima and the theme use data: SVGs in CSS.
    "img-src 'self' data:",
    "font-src 'self' data:",
    `connect-src ${["'self'", ...connect].join(' ')}`,
    "worker-src 'self'",
    // The incident Procedures tab frames pages of this site, and nothing else.
    "frame-src 'self'",
    "frame-ancestors 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const [buildDir = 'examples/site/build', envFile] = process.argv.slice(2);
  const origin = envFile ? endpointOrigin(envFile) : null;
  console.log(csp({ hashes: inlineScriptHashes(buildDir), connect: origin ? [origin] : [] }));
}
