import { readFile, writeFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

/*
 * Plan B2 / D6: one build, many environments. The site is served by
 * scripts/serve-build.mjs with _env/ mapped to e2e/env/ (outside the build), like an
 * IIS virtual directory. These tests run the same build/ against no file, an invalid
 * file, AI disabled and a valid file, and edit the file on disk between page loads.
 */

const ENV_URL = '**/_env/ai-agent.env.json';
const ENV_FILE = new URL('./env/ai-agent.env.json', import.meta.url);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('ai-agent@/:onboardingDismissed', '1');
    localStorage.setItem('ai-agent@/:actor', 'Ana');
  });
});

async function serveEnv(page: Page, body: object | null) {
  await page.route(ENV_URL, (r) =>
    body ? r.fulfill({ json: body }) : r.fulfill({ status: 404, body: 'Not found' }),
  );
}

async function expectAiOff(page: Page, reason: RegExp) {
  await page.goto('/about');
  await expect(page.getByTestId('ai-status')).toHaveText('Off');
  await expect(page.getByTestId('ai-off')).toContainText(reason);
  await expect(page.getByRole('button', { name: 'Open docs agent' })).toHaveCount(0);
  // Everything that isn't AI keeps working.
  const search = page.getByRole('combobox', { name: 'Search the docs' });
  await search.fill('vpxd');
  await expect(
    page.getByRole('listbox', { name: 'Search results' }).getByRole('option').first(),
  ).toBeVisible();
  await page.goto('/chat');
  await expect(page.getByTestId('ai-off')).toBeVisible();
  await page.goto('/incident');
  await expect(page.getByLabel('Title')).toBeVisible();
}

test.describe('environment file', () => {
  test('a valid file turns AI on and names the environment', async ({ page }) => {
    await page.goto('/about');
    await expect(page.getByTestId('ai-status')).toHaveText('On');
    await expect(page.getByText('E2E · mock LLM')).toBeVisible();
    await expect(page.getByText('localhost:4010', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open docs agent' })).toBeVisible();
  });

  test('no file: AI off, the rest works', async ({ page }) => {
    await serveEnv(page, null);
    await expectAiOff(page, /No environment file was found/);
  });

  test('an invalid file: AI off, problems listed', async ({ page }) => {
    await serveEnv(page, {
      schema: 'ai-agent.env/v1',
      ai: { endpoint: 'http://llm.corp.example/v1', chatModel: 'x' },
    });
    await expectAiOff(page, /not valid/);
    await page.goto('/about');
    await expect(page.getByTestId('env-errors')).toContainText('ai.endpoint must use https');
  });

  test('ai.enabled false is the kill switch, and ai.message shows to everyone', async ({
    page,
  }) => {
    await serveEnv(page, {
      schema: 'ai-agent.env/v1',
      ai: { enabled: false, message: 'LLM proxy maintenance until 14:00 UTC' },
    });
    await expectAiOff(page, /turned off/);
    await page.goto('/docs/intro');
    await expect(page.getByTestId('env-notice')).toHaveText(/LLM proxy maintenance until 14:00/);
  });

  test('an edit on the server takes effect on the next page load', async ({ page, request }) => {
    const res = await request.get('/_env/ai-agent.env.json');
    expect(res.headers()['cache-control']).toBe('no-cache');
    const original = await readFile(ENV_FILE, 'utf8');
    try {
      await page.goto('/about');
      await expect(page.getByTestId('ai-status')).toHaveText('On');
      const edited = JSON.parse(original);
      edited.ai.enabled = false;
      await writeFile(ENV_FILE, JSON.stringify(edited));
      await page.reload();
      await expect(page.getByTestId('ai-status')).toHaveText('Off');
    } finally {
      await writeFile(ENV_FILE, original);
    }
    await page.reload();
    await expect(page.getByTestId('ai-status')).toHaveText('On');
  });
});
