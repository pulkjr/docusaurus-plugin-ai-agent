import { expect, test } from '@playwright/test';

/*
 * Plan B3: /about shows the build, the index version and the last error, and
 * "Copy diagnostics" puts the same facts on the clipboard. The API key is
 * never on the page or in the copy, even when an error message echoes it.
 */

const KEY = 'opaqueProxyTok3nE2E';

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

test('about: build facts, last error, and a copy without the API key', async ({ page }) => {
  await page.addInitScript((key) => {
    localStorage.setItem('ai-agent@/:onboardingDismissed', '1');
    localStorage.setItem('ai-agent@/:actor', 'Ana');
    localStorage.setItem('ai-agent@/:apiKey', key);
  }, KEY);
  // A provider that echoes the key back in its error, as some proxies do.
  await page.route('**/v1/chat/completions', (r) =>
    r.fulfill({
      status: 500,
      json: { error: { message: `upstream failed for key ${KEY}` } },
    }),
  );

  await page.goto('/chat');
  const box = page.getByLabel('Message the docs agent');
  await box.fill('what is N+1');
  await box.press('Enter');
  await expect(page.getByText(/upstream failed/).first()).toBeVisible();

  await page.goto('/about');
  await expect(page.getByTestId('diag-sha')).toHaveText(/^[0-9a-f]{7,12}$|^unknown$/);
  await expect(page.getByTestId('diag-built')).toHaveText(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/);
  await expect(page.getByTestId('diag-index')).not.toHaveText('not loaded');
  await expect(page.getByTestId('diag-error')).toContainText('agent/server');
  await expect(page.getByTestId('diag-error')).toContainText('upstream failed');
  await expect(page.getByText('localhost:4010', { exact: true })).toBeVisible();
  await expect(page.locator('main')).not.toContainText('/v1');

  await page.getByRole('button', { name: 'Copy diagnostics' }).click();
  await expect(page.getByTestId('diag-copied')).toHaveText('Diagnostics copied');
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  expect(clip).toContain('Git SHA:');
  expect(clip).toContain('Build time:');
  expect(clip).toMatch(/Index version: \S+/);
  expect(clip).not.toContain('Index version: not loaded');
  expect(clip).toContain('Endpoint host: localhost:4010');
  expect(clip).toContain('Last error: [agent/server]');
  expect(clip).toContain('upstream failed for key ****');
  expect(clip).not.toContain(KEY);
  expect(clip).not.toContain('opaqueProxyTok3nE2E');

  const text = await page.locator('body').innerText();
  expect(text).not.toContain(KEY);
  expect(text).not.toContain('opaqueProxyTok3nE2E');
  expect(await page.content()).not.toContain('opaqueProxyTok3nE2E');
});

test('an index that fails to load says so, and does not blame the LLM endpoint', async ({
  page,
}) => {
  await page.addInitScript((key) => {
    localStorage.setItem('ai-agent@/:onboardingDismissed', '1');
    localStorage.setItem('ai-agent@/:actor', 'Ana');
    localStorage.setItem('ai-agent@/:apiKey', key);
  }, KEY);
  await page.route('**/ai-agent/index.json', (r) => r.fulfill({ status: 404, body: 'nope' }));

  await page.goto('/chat');
  const box = page.getByLabel('Message the docs agent');
  await box.fill('what is N+1');
  await box.press('Enter');
  const banner = page.getByRole('alert');
  await expect(banner).toContainText('docs search index');
  await expect(banner).toContainText('HTTP 404');
  await expect(banner).not.toContainText(/CORS|LLM|endpoint/);

  await page.goto('/about');
  await expect(page.getByTestId('diag-error')).toContainText('index/index-missing');
});
