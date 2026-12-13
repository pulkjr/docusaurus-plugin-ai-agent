// Runs scripts/smoke.sh against scripts/serve-build.mjs serving a tiny fixture build on a
// free port (never 3000/3210), with a stub proxy on another free port.
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as netServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const smoke = path.join(root, 'scripts/smoke.sh');
const hasCurl = await new Promise<boolean>((r) => execFile('curl', ['--version'], (e) => r(!e)));

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = netServer().listen(0, () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
}

function run(args: string[], env: Record<string, string> = {}) {
  return new Promise<{ code: number; out: string }>((resolve) => {
    execFile('sh', [smoke, ...args], { env: { ...process.env, ...env } }, (err, stdout, stderr) =>
      resolve({
        code: err ? ((err as { code?: number }).code ?? 1) : 0,
        out: stdout + stderr,
      }),
    );
  });
}

describe.runIf(hasCurl)('scripts/smoke.sh', () => {
  const tmp = mkdtempSync(path.join(tmpdir(), 'smoke-test-'));
  let site: ChildProcess;
  let proxy: Server;
  let url: string;
  let emptyEnvUrl: string;
  let site2: ChildProcess;
  const stopSite = [] as ChildProcess[];

  async function serve(dir: string, envDir: string | null): Promise<string> {
    const port = await freePort();
    const p = spawn(
      process.execPath,
      [
        path.join(root, 'scripts/serve-build.mjs'),
        '--dir',
        dir,
        ...(envDir ? ['--env-dir', envDir] : []),
        '--port',
        String(port),
      ],
      { stdio: 'ignore' },
    );
    stopSite.push(p);
    for (let i = 0; i < 100; i++) {
      try {
        await fetch(`http://localhost:${port}/`);
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 50));
      }
    }
    return `http://localhost:${port}/`;
  }

  beforeAll(async () => {
    const build = path.join(tmp, 'build');
    mkdirSync(path.join(build, 'ai-agent'), { recursive: true });
    writeFileSync(path.join(build, 'index.html'), '<html></html>');
    writeFileSync(
      path.join(build, 'ai-agent/index.json'),
      JSON.stringify({
        version: 'v',
        manifest: 'manifest.aaaaaaaaaaaa.json',
        chunks: 'chunks.bbbbbbbbbbbb.json',
      }),
    );
    writeFileSync(path.join(build, 'ai-agent/manifest.aaaaaaaaaaaa.json'), '{}');
    writeFileSync(path.join(build, 'ai-agent/chunks.bbbbbbbbbbbb.json'), '{}');

    const proxyPort = await freePort();
    proxy = createServer((req, res) => {
      const h = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'authorization, content-type',
      };
      if (req.method === 'OPTIONS') return void res.writeHead(204, h).end();
      if (req.url === '/v1/models') return void res.writeHead(200, h).end('{"data":[]}');
      res.writeHead(404, h).end();
    });
    await new Promise<void>((r) => proxy.listen(proxyPort, r));

    const envDir = path.join(tmp, 'env');
    mkdirSync(envDir);
    writeFileSync(
      path.join(envDir, 'ai-agent.env.json'),
      JSON.stringify({
        schema: 'ai-agent.env/v1',
        environment: { name: 'test', label: 'Test' },
        ai: { enabled: true, endpoint: `http://localhost:${proxyPort}/v1`, chatModel: 'm' },
      }),
    );
    url = await serve(build, envDir);
    // Same build, empty env dir: the environment file is missing.
    const emptyEnv = path.join(tmp, 'empty-env');
    mkdirSync(emptyEnv);
    emptyEnvUrl = await serve(build, emptyEnv);
    site = stopSite[0]!;
    site2 = stopSite[1]!;
  });

  afterAll(async () => {
    for (const p of stopSite) p.kill();
    await new Promise((r) => proxy?.close(r));
    rmSync(tmp, { recursive: true, force: true });
    void site;
    void site2;
  });

  const cli = path.join(root, 'packages/docusaurus-plugin-ai-agent/lib/cli.js');

  async function healthy(validator: string) {
    const { code, out } = await run([url], { AI_AGENT_SMOKE_VALIDATOR: validator });
    expect(out).not.toMatch(/^FAIL/m);
    expect(out).toMatch(/PASS {2}index\.json/);
    expect(out).toMatch(/PASS {2}hashed file manifest\.aaaaaaaaaaaa\.json/);
    expect(out).toMatch(/PASS {2}CORS preflight/);
    expect(out).toMatch(/PASS {2}GET \/models/);
    expect(code).toBe(0);
    return out;
  }

  it.skipIf(!existsSync(cli))('passes every check, validating with validate-env', async () => {
    expect(await healthy(cli)).toMatch(/PASS {2}environment file validates/);
  });

  it('passes every check with the JSON fallback validator', async () => {
    expect(await healthy('none')).toMatch(/full validation skipped/);
  });

  it('skips the proxy checks with --air-gapped', async () => {
    const { code, out } = await run(['--air-gapped', url]);
    expect(out).toMatch(/SKIP {2}proxy checks/);
    expect(out).not.toMatch(/CORS preflight/);
    expect(code).toBe(0);
  });

  it('fails when the environment file is missing', async () => {
    const { code, out } = await run([emptyEnvUrl]);
    expect(out).toMatch(/FAIL {2}environment file: HTTP 404/);
    expect(code).toBe(1);
  });

  it('honours --env-path (a wrong path fails the environment check)', async () => {
    const { code, out } = await run(['--env-path', '/nope/x.json', url]);
    expect(out).toMatch(/FAIL {2}environment file: HTTP 404/);
    expect(code).toBe(1);
  });
});
