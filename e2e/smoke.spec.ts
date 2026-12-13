import { expect, test, type Page } from '@playwright/test';

// @smoke: the minimum a consuming site must get from the packed plugin. It runs in the
// normal e2e suite against the example site, and on its own (`--grep @smoke`, with
// E2E_BASE_URL) against fresh Docusaurus sites in the packed-tarball consumer test
// (scripts/consumer-test.mjs). Keep it independent of example-site-only content: the
// consumer fixture only has a "Restart vCenter services" page that mentions vpxd.
// Paths are relative so they work under any baseUrl (the consumer site uses /kb/).

function collectPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  return errors;
}

async function dismissOnboardingIfShown(page: Page) {
  const skip = page.getByRole('button', { name: 'Continue without AI' });
  // Sites with no AI configured may never show the dialog.
  await skip.click({ timeout: 2_000 }).catch(() => undefined);
}

test.describe('smoke @smoke', () => {
  test('navbar search and the /search page find a runbook', async ({ page }) => {
    const errors = collectPageErrors(page);
    await page.goto('./');
    await dismissOnboardingIfShown(page);
    const input = page.getByRole('combobox', { name: 'Search the docs' });
    await input.fill('vpxd');
    const list = page.getByRole('listbox', { name: 'Search results' });
    await expect(list.getByRole('option', { name: /Restart vCenter services/ })).toBeVisible();
    await input.press('Shift+Enter');
    await expect(page).toHaveURL(/\/search\?q=vpxd/);
    await expect(
      page.getByRole('link', { name: 'Restart vCenter services' }).first(),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('storage is scoped to the site baseUrl', async ({ page, baseURL }) => {
    const base = new URL(baseURL ?? 'http://localhost/').pathname.replace(/\/?$/, '/');
    // A key from before scoping is moved into this site's key space on first use.
    await page.addInitScript(() => {
      if (!localStorage.getItem('ai-agent@:legacyClaimedBy')) {
        localStorage.setItem('ai-agent:actor', 'Smoke');
      }
    });
    await page.goto('worklog');
    await expect
      .poll(() => page.evaluate((b) => localStorage.getItem(`ai-agent@${b}:actor`), base))
      .toBe('Smoke');
    const keys = await page.evaluate(() => Object.keys(localStorage));
    expect(keys.filter((k) => k.startsWith('ai-agent:'))).toEqual([]);
    expect(
      keys.filter((k) => k.startsWith('ai-agent@/') && !k.startsWith(`ai-agent@${base}:`)),
    ).toEqual([]);
  });

  for (const path of ['worklog', 'incident']) {
    test(`/${path} renders without errors`, async ({ page }) => {
      const errors = collectPageErrors(page);
      const response = await page.goto(path);
      expect(response?.ok()).toBe(true);
      await dismissOnboardingIfShown(page);
      await expect(page.locator('main')).toBeVisible();
      expect(errors).toEqual([]);
    });
  }
});
