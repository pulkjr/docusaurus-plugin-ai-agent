import { expect, test, type Page } from '@playwright/test';
import { nonce, waitForRequests } from './helpers/resilience';

/*
 * Plan C1 / D4 and C3: search survives an LLM outage (Enter still asks the agent; on
 * failure the banner lists the top keyword hits it already holds), and the API key
 * modal opens on the first AI use, not on the first visit.
 */

const CHAT_URL = '**/chat/completions';
const ENV_URL = '**/_env/ai-agent.env.json';
const HITS = 'Top matches from the docs';
const RUNBOOK = /\/docs\/runbooks\/storage\/datastore-full/;

async function seed(page: Page, { key = true } = {}) {
  await page.addInitScript((withKey) => {
    localStorage.setItem('ai-agent@/:actor', 'Ana');
    if (withKey) localStorage.setItem('ai-agent@/:apiKey', 'test-key');
  }, key);
}

async function enterInSearch(page: Page, query: string) {
  const input = page.getByRole('combobox', { name: 'Search the docs' });
  await input.fill(query);
  await expect(
    page.getByRole('listbox', { name: 'Search results' }).getByRole('option', {
      name: /Datastore full/,
    }),
  ).toBeVisible();
  await input.press('Enter');
}

const panel = (page: Page) => page.getByRole('dialog', { name: 'Docs agent' });

test.describe('keyword fallback during an outage (C1)', () => {
  test('proxy refused: the top runbook is one click away within 2 s', async ({ page }) => {
    await seed(page);
    await page.route(CHAT_URL, (r) => r.abort('connectionrefused'));
    await page.goto('/docs/intro');
    await enterInSearch(page, 'datastore full');
    const banner = panel(page).getByRole('alert');
    // The hits list is a sibling of the alert: the alert only announces the headline.
    const hits = panel(page).getByRole('region', { name: HITS });
    await expect(hits.getByRole('link', { name: /Datastore full/ }).first()).toBeVisible({
      timeout: 2000,
    });
    await expect(banner).toContainText('listed below');
    await expect(banner.getByRole('link')).toHaveCount(0);
    await hits
      .getByRole('link', { name: /Datastore full/ })
      .first()
      .click();
    await expect(page).toHaveURL(RUNBOOK);
  });

  test('typed in the composer (no search seed): a local keyword search fills the hits', async ({
    page,
  }) => {
    await seed(page);
    await page.route(CHAT_URL, (r) => r.abort('connectionrefused'));
    await page.goto('/chat');
    const box = page.getByLabel('Message the docs agent');
    await box.fill('datastore full');
    await box.press('Enter');
    await expect(page.getByRole('alert').filter({ hasText: HITS })).toBeVisible();
    const hits = page.getByRole('region', { name: HITS });
    await expect(hits.getByRole('link', { name: /Datastore full/ }).first()).toBeVisible({
      timeout: 2000,
    });
  });

  test('locked key: the hits show next to the unlock message', async ({ page }) => {
    await seed(page);
    await page.route(CHAT_URL, (r) =>
      r.fulfill({ status: 423, json: { error: { message: 'API key is locked' } } }),
    );
    await page.goto('/docs/intro');
    await enterInSearch(page, 'datastore full');
    const banner = panel(page).getByRole('alert').filter({ hasText: 'Your API key is locked' });
    const hits = panel(page).getByRole('region', { name: HITS });
    await expect(hits.getByRole('link', { name: /Datastore full/ }).first()).toBeVisible({
      timeout: 2000,
    });
    await expect(banner).toContainText(HITS);
  });

  test('slow (20 s): the hits appear with the waiting message and Cancel', async ({ page }) => {
    const id = nonce();
    await page.clock.install({ time: new Date('2026-12-01T09:00:00Z') });
    await seed(page);
    await page.goto('/docs/intro');
    const input = page.getByRole('combobox', { name: 'Search the docs' });
    await input.fill(`datastore full [hang first] ${id}`);
    await expect(page.getByRole('option', { name: /Datastore full/ }).first()).toBeVisible();
    await input.press('Enter');
    await waitForRequests(page, id, 1);
    const status = page.getByTestId('run-status');
    await page.clock.fastForward('00:15');
    await expect(status).toHaveCount(0);
    await page.clock.fastForward('00:07');
    await expect(status).toContainText('Waiting for the LLM…');
    await expect(status).toContainText(HITS, { timeout: 2000 });
    await expect(status.getByRole('link', { name: /Datastore full/ }).first()).toBeVisible({
      timeout: 2000,
    });
    // Cancel is a choice, not a failure: no banner, no hits left behind.
    await status.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(page.getByText(HITS)).toHaveCount(0);
  });

  test('AI off: Enter in the search bar opens the top result', async ({ page }) => {
    await seed(page, { key: false });
    await page.route(ENV_URL, (r) =>
      r.fulfill({
        json: {
          schema: 'ai-agent.env/v1',
          environment: { name: 'e2e', label: 'E2E · AI off' },
          ai: { enabled: false },
        },
      }),
    );
    await page.goto('/docs/intro');
    await enterInSearch(page, 'datastore full');
    await expect(page).toHaveURL(RUNBOOK);
  });

  test('AI off, no results: Enter keeps the dropdown open', async ({ page }) => {
    await seed(page, { key: false });
    await page.route(ENV_URL, (r) =>
      r.fulfill({
        json: {
          schema: 'ai-agent.env/v1',
          environment: { name: 'e2e' },
          ai: { enabled: false },
        },
      }),
    );
    await page.goto('/docs/intro');
    const input = page.getByRole('combobox', { name: 'Search the docs' });
    await input.fill('zzqxjnotaword');
    await expect(page.getByText('No keyword matches.')).toBeVisible();
    await input.press('Enter');
    await expect(page.getByText('No keyword matches.')).toBeVisible();
    await expect(page).toHaveURL(/\/docs\/intro/);
  });
});

test.describe('onboarding on demand (C3)', () => {
  test('a first visit to a runbook shows no modal; the first AI use opens it and the question proceeds', async ({
    page,
  }) => {
    await seed(page, { key: false });
    await page.goto('/docs/runbooks/storage/datastore-full');
    await expect(page.getByRole('heading', { name: /Datastore full/ }).first()).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // Ctrl+Enter asks the agent from the search bar.
    const input = page.getByRole('combobox', { name: 'Search the docs' });
    await input.fill('how do I free datastore space');
    await input.press('Control+Enter');
    const modal = page.getByRole('dialog', { name: 'Enable the docs agent' });
    await expect(modal).toBeVisible();
    await modal.getByLabel('API key').fill('test-key');
    await modal.getByRole('button', { name: 'Save key' }).click();
    await expect(modal).toBeHidden();
    await expect(panel(page).getByText('[Mock LLM]').first()).toBeVisible();
    await expect(panel(page).locator('[data-role="user"]')).toContainText(
      'how do I free datastore space',
    );
  });

  test('closing the modal keeps the question in the composer', async ({ page }) => {
    await seed(page, { key: false });
    await page.goto('/chat');
    const box = page.getByLabel('Message the docs agent');
    await box.fill('what is N+1');
    await box.press('Enter');
    const modal = page.getByRole('dialog', { name: 'Enable the docs agent' });
    await expect(modal).toBeVisible();
    await modal.getByRole('button', { name: 'Continue without AI' }).click();
    await expect(modal).toBeHidden();
    await expect(box).toHaveValue('what is N+1');
  });

  test('saving the key sends the waiting question without dropping an older failed exchange', async ({
    page,
  }) => {
    await seed(page);
    await page.route(CHAT_URL, (r) => r.abort('connectionrefused'));
    await page.goto('/chat');
    const box = page.getByLabel('Message the docs agent');
    await box.fill('first question');
    await box.press('Enter');
    await expect(page.getByRole('alert').filter({ hasText: /./ }).first()).toBeVisible();
    // Remove the key, then ask again: the key modal opens and the question waits.
    await page.evaluate(() => localStorage.removeItem('ai-agent@/:apiKey'));
    await page.unroute(CHAT_URL);
    await box.fill('second question');
    await box.press('Enter');
    const modal = page.getByRole('dialog', { name: 'Enable the docs agent' });
    await expect(modal).toBeVisible();
    await modal.getByLabel('API key').fill('test-key');
    await modal.getByRole('button', { name: 'Save key' }).click();
    await expect(modal).toBeHidden();
    const users = page.locator('[data-role="user"]');
    await expect(users).toHaveCount(2);
    await expect(users.nth(0)).toContainText('first question');
    await expect(users.nth(1)).toContainText('second question');
    await expect(page.getByText('[Mock LLM]').first()).toBeVisible();
  });

  test('non-AI pages never show it on load', async ({ page }) => {
    await seed(page, { key: false });
    for (const path of ['/search?q=vpxd', '/incident', '/about', '/worklog']) {
      await page.goto(path);
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
  });
});
