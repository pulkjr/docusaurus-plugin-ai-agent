import { expect, test } from '@playwright/test';

/*
 * Plan G1 / G4: the services file (ai-agent.services/v1) is served from _env/ like
 * the environment file (e2e/env/ai-agent.services.json, which has one deliberately
 * bad item). /about reports its status and the skipped items.
 */

const URL = '**/_env/ai-agent.services.json';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('ai-agent@/:onboardingDismissed', '1');
    localStorage.setItem('ai-agent@/:actor', 'Ana');
  });
});

test.describe('services file', () => {
  test('/about shows the status, the item count and the skipped item', async ({ page }) => {
    await page.goto('/about');
    await expect(page.getByTestId('services-status')).toHaveText('OK');
    await expect(page.getByTestId('services-count')).toHaveText('3');
    const problems = page.getByTestId('services-problems');
    await expect(problems).toContainText('groups[1].items[1].url must be an http(s) URL');
    await expect(problems.getByRole('listitem')).toHaveCount(1);
  });

  test('a missing file is reported as missing, and the rest of the page works', async ({
    page,
  }) => {
    await page.route(URL, (r) => r.fulfill({ status: 404, body: 'Not found' }));
    await page.goto('/about');
    await expect(page.getByTestId('services-status')).toHaveText('Missing');
    await expect(page.getByTestId('services-missing')).toBeVisible();
    await expect(page.getByTestId('services-count')).toHaveCount(0);
    await expect(page.getByTestId('ai-status')).toHaveText('On');
  });

  test('it loads with AI off, and fetches with no-cache', async ({ page }) => {
    await page.route('**/_env/ai-agent.env.json', (r) =>
      r.fulfill({ json: { schema: 'ai-agent.env/v1', ai: { enabled: false } } }),
    );
    const cache: string[] = [];
    page.on('request', (req) => {
      if (req.url().endsWith('/_env/ai-agent.services.json'))
        cache.push(req.headers()['cache-control'] ?? '');
    });
    await page.goto('/about');
    await expect(page.getByTestId('ai-status')).toHaveText('Off');
    await expect(page.getByTestId('services-status')).toHaveText('OK');
    expect(cache.length).toBeGreaterThan(0);
  });

  test('a wrong schema makes the whole file invalid', async ({ page }) => {
    await page.route(URL, (r) => r.fulfill({ json: { schema: 'ai-agent.services/v9' } }));
    await page.goto('/about');
    await expect(page.getByTestId('services-status')).toHaveText('Invalid');
    await expect(page.getByTestId('services-problems')).toContainText('schema must be');
  });

  test('a server that answers with the site HTML counts as missing', async ({ page }) => {
    await page.route(URL, (r) =>
      r.fulfill({ contentType: 'text/html', body: '<!doctype html><html></html>' }),
    );
    await page.goto('/about');
    await expect(page.getByTestId('services-status')).toHaveText('Missing');
  });

  test('the icon shipped under _env/ is served from this server', async ({ request }) => {
    const res = await request.get('/_env/icons/x.svg');
    expect(res.status()).toBe(200);
    expect(await res.text()).toContain('<svg');
  });
});
