#!/usr/bin/env node
// Serves a built Docusaurus site the way production web servers are set up (plan D6,
// Appendix B/C): `<base>_env/` is mapped to a folder OUTSIDE the build (an IIS virtual
// directory / Apache Alias), read on every request, with `no-cache`. e2e uses it so one
// build can be tested against different environment files.
//
// Usage: node scripts/serve-build.mjs --dir examples/site/build [--env-dir e2e/env]
//        [--base /] [--port 3210]
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { csp, endpointOrigin, inlineScriptHashes } from './csp.mjs';

const { values: args } = parseArgs({
  options: {
    dir: { type: 'string', default: 'examples/site/build' },
    'env-dir': { type: 'string' },
    base: { type: 'string', default: '/' },
    port: { type: 'string', default: '3210' },
    // Enforce the plan A7 Content-Security-Policy on every page (see scripts/csp.mjs).
    csp: { type: 'boolean', default: false },
  },
});

if (args.port === '3000') {
  console.error('Port 3000 is reserved for the dev server; pick another --port.');
  process.exit(2);
}

const root = path.resolve(args.dir);
const envDir = args['env-dir'] ? path.resolve(args['env-dir']) : null;
const base = args.base.endsWith('/') ? args.base : args.base + '/';
const scriptHashes = args.csp ? inlineScriptHashes(root) : [];

/** The policy for this request: connect-src follows the env file as it is now. */
function policy() {
  const origin = envDir ? endpointOrigin(path.join(envDir, 'ai-agent.env.json')) : null;
  return csp({ hashes: scriptHashes, connect: origin ? [origin] : [] });
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
};

/** Resolves `rel` inside `dir`, or null if it escapes it. */
function inside(dir, rel) {
  const p = path.resolve(dir, '.' + path.posix.normalize('/' + rel));
  return p === dir || p.startsWith(dir + path.sep) ? p : null;
}

async function fileAt(p) {
  try {
    const s = await stat(p);
    if (s.isFile()) return p;
    if (s.isDirectory()) return fileAt(path.join(p, 'index.html'));
  } catch {
    /* not found */
  }
  return null;
}

function cacheControl(rel, fromEnv) {
  if (fromEnv || rel.endsWith('.html') || /(^|\/)ai-agent\/index\.json$/.test(rel)) {
    return 'no-cache';
  }
  if (rel.startsWith('assets/') || /\.[0-9a-f]{8,}\.(js|css|json)$/.test(rel)) {
    return 'public, max-age=31536000, immutable';
  }
  return 'no-cache';
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://x');
    let pathname = decodeURIComponent(url.pathname);
    if (!pathname.startsWith(base)) {
      if (pathname + '/' === base) pathname = base;
      else {
        res.writeHead(404).end('Not found');
        return;
      }
    }
    const rel = pathname.slice(base.length);
    let file = null;
    let fromEnv = false;
    if (rel.startsWith('_env/')) {
      fromEnv = true;
      const p = envDir && inside(envDir, rel.slice('_env/'.length));
      file = p ? await fileAt(p) : null;
    } else {
      const p = inside(root, rel);
      file = p && ((await fileAt(p)) ?? (await fileAt(p + '.html')));
    }
    let status = 200;
    if (!file) {
      status = 404;
      file = fromEnv ? null : await fileAt(path.join(root, '404.html'));
    }
    const headers = {
      'Cache-Control': cacheControl(
        file ? path.relative(fromEnv ? envDir : root, file) : rel,
        fromEnv,
      ),
      'X-Content-Type-Options': 'nosniff',
    };
    if (!file) {
      res.writeHead(404, { ...headers, 'Content-Type': 'text/plain' }).end('Not found');
      return;
    }
    const body = await readFile(file);
    res
      .writeHead(status, {
        ...headers,
        ...(args.csp && path.extname(file) === '.html'
          ? { 'Content-Security-Policy': policy() }
          : {}),
        'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream',
      })
      .end(req.method === 'HEAD' ? undefined : body);
  } catch (err) {
    res.writeHead(500).end(String(err));
  }
});

server.listen(Number(args.port), () => {
  console.log(
    `Serving ${path.relative(process.cwd(), root) || '.'} at http://localhost:${args.port}${base}` +
      (envDir ? ` (_env/ -> ${path.relative(process.cwd(), envDir)})` : ' (no _env/ folder)') +
      (args.csp ? `, CSP enforced (${scriptHashes.length} inline script hashes)` : ''),
  );
});
