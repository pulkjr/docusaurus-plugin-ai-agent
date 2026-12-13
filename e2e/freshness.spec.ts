import { spawn, type ChildProcess } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

/*
 * Plan B5: docs freshness. Each test serves its own COPY of the built site on a free port
 * (never 3000 or 3210), so the index can be rewritten on disk mid-session without touching
 * the build the other specs use.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let tmp: string;
let build: string;
let server: ChildProcess;
let base: string;

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer().listen(0, () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });

const dataFile = (name: string) => path.join(build, 'ai-agent', name);
const readJson = (name: string) => JSON.parse(readFileSync(dataFile(name), 'utf8'));

test.beforeAll(async () => {
  tmp = mkdtempSync(path.join(tmpdir(), 'freshness-e2e-'));
  build = path.join(tmp, 'build');
  cpSync(path.join(root, 'examples/site/build'), build, { recursive: true });
  const port = await freePort();
  base = `http://localhost:${port}`;
  server = spawn(
    process.execPath,
    [
      path.join(root, 'scripts/serve-build.mjs'),
      '--dir',
      build,
      '--env-dir',
      path.join(root, 'e2e/env'),
      '--csp',
      '--port',
      String(port),
    ],
    { stdio: 'ignore' },
  );
  for (let i = 0; i < 100; i++) {
    try {
      await fetch(`${base}/`);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  throw new Error('freshness server did not start');
});

test.afterAll(() => {
  server?.kill();
  rmSync(tmp, { recursive: true, force: true });
});

/** Writes a new manifest + chunks set that adds a page mentioning `marker`, and points index.json at it. */
function publishSet(marker: string, version: string) {
  const pointer = readJson('index.json');
  const manifest = readJson(pointer.manifest);
  const chunks = readJson(pointer.chunks);
  const id = Math.max(...manifest.pages.map((p: { id: number }) => p.id)) + 1;
  manifest.version = version;
  manifest.pages.push({
    id,
    url: `/docs/${marker}`,
    title: `Marker page ${marker}`,
    tags: [],
    headings: [],
    boost: 1,
  });
  chunks.version = version;
  chunks.chunks.push({
    id: Math.max(...chunks.chunks.map((c: { id: number }) => c.id)) + 1,
    pageId: id,
    anchor: '',
    heading: `Marker page ${marker}`,
    text: `This page was added while you were reading: ${marker}.`,
  });
  const manifestName = `manifest.${version}a.json`;
  const chunksName = `chunks.${version}b.json`;
  writeFileSync(dataFile(manifestName), JSON.stringify(manifest));
  writeFileSync(dataFile(chunksName), JSON.stringify(chunks));
  writeFileSync(
    dataFile('index.json'),
    JSON.stringify({
      version,
      generatedAt: new Date().toISOString(),
      manifest: manifestName,
      chunks: chunksName,
    }),
  );
  return { old: pointer as { manifest: string; chunks: string } };
}

async function open(page: Page) {
  await page.clock.install({ time: new Date('2026-12-01T09:00:00Z') });
  await page.addInitScript(() => {
    localStorage.setItem('ai-agent@/:onboardingDismissed', '1');
    localStorage.setItem('ai-agent@/:actor', 'Ana');
  });
  // Another test may have moved the pointer already; this one starts from whatever is live.
  const loaded = page.waitForResponse((r) => /ai-agent\/chunks\.[0-9a-z]+\.json/.test(r.url()));
  await page.goto(`${base}/docs/intro`);
  await loaded;
}

const fireFocus = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')));

test('a rebuild mid-session shows the prompt, search uses the new docs, old files still served', async ({
  page,
}) => {
  await open(page);
  const notice = page.getByTestId('docs-updated');
  await expect(notice).toHaveCount(0);

  const marker = `zq${Date.now().toString(36)}`;
  const { old } = publishSet(marker, `fresh${Date.now().toString(36)}`);

  await expect(async () => {
    await page.clock.fastForward(61_000);
    await fireFocus(page);
    await expect(notice).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 15_000 });
  // Announced through an always-mounted polite status region, not the notice itself.
  await expect(page.getByRole('status').filter({ hasText: 'Docs updated. Reload' })).toHaveCount(1);
  await expect(notice).toContainText('Docs updated');

  const search = page.getByRole('combobox', { name: 'Search the docs' });
  await expect(async () => {
    await search.fill('');
    await search.fill(marker);
    await expect(page.getByRole('listbox').first()).toContainText(`Marker page ${marker}`, {
      timeout: 1000,
    });
  }).toPass({ timeout: 15_000 });

  for (const f of [old.manifest, old.chunks]) {
    expect((await page.request.get(`${base}/ai-agent/${f}`)).status()).toBe(200);
  }

  // Dismissal lasts until the next version.
  await notice.getByRole('button', { name: 'Dismiss' }).click();
  await expect(notice).toHaveCount(0);
  // The notice unmounted itself: focus moved to the main landmark, not <body>.
  await expect(page.locator('main')).toBeFocused();
  await page.clock.fastForward(61_000);
  await fireFocus(page);
  await expect(notice).toHaveCount(0);

  // Reload uses location.reload(): the new set is now the page's own.
  publishSet(`${marker}x`, `fresh${Date.now().toString(36)}x`);
  await page.clock.fastForward(61_000);
  await fireFocus(page);
  await expect(notice).toBeVisible();
  await Promise.all([
    page.waitForEvent('load'),
    notice.getByRole('button', { name: 'Reload' }).click(),
  ]);
  await expect(page.getByTestId('docs-updated')).toHaveCount(0);
});

test('a stale pointer naming files that are gone is re-read once: data loads, prompt, no error', async ({
  page,
}) => {
  const live = readJson('index.json');
  let served = 0;
  await page.route('**/ai-agent/index.json', async (route) => {
    if (served++ === 0) {
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          version: 'stale0000000',
          manifest: 'manifest.000000000000.json',
          chunks: 'chunks.000000000000.json',
        }),
      });
    } else await route.continue();
  });
  await page.clock.install({ time: new Date('2026-12-01T09:00:00Z') });
  await page.addInitScript(() => localStorage.setItem('ai-agent@/:onboardingDismissed', '1'));
  const loaded = page.waitForResponse((r) => r.url().includes(`ai-agent/${live.chunks}`));
  await page.goto(`${base}/docs/intro`);
  await loaded;
  await expect(page.getByTestId('docs-updated')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  const search = page.getByRole('combobox', { name: 'Search the docs' });
  await expect(async () => {
    await search.fill('');
    await search.fill('vcenter');
    await page.clock.fastForward(1000); // the box debounces on the fake clock
    await expect(page.getByRole('listbox').first()).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
});
