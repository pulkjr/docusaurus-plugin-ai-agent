import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

/* Plan A6: links from the model, users and imports are made safe. */

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('ai-agent@/:onboardingDismissed', '1');
    localStorage.setItem('ai-agent@/:actor', 'Ana');
    localStorage.setItem('ai-agent@/:apiKey', 'test-key');
  });
});

test('agent answers: external links name their host; javascript: and data: are not links', async ({
  page,
}) => {
  await page.goto('/chat');
  const box = page.getByLabel('Message the docs agent');
  await box.fill('vendor KB please [links test]');
  await box.press('Enter');
  const kb = page.getByRole('link', { name: /the vendor KB/ });
  await expect(kb).toContainText('(kb.vendor.example)');
  await expect(kb).toHaveAttribute('target', '_blank');
  await expect(page.getByText('click me')).toBeVisible();
  await expect(page.getByRole('link', { name: 'click me' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'this' })).toHaveCount(0);
  expect(await page.locator('a[href^="javascript:" i], a[href^="data:" i]').count()).toBe(0);
});

test('an imported incident cannot plant a javascript: link or frame another site', async ({
  page,
  browser,
}) => {
  // A real export from one browser, tampered with, imported into another.
  await page.goto('/incident');
  await page.getByLabel('Title').fill('Imported with bad links');
  await page.getByRole('button', { name: 'Declare and start the timeline' }).click();
  await page.getByLabel('Timeline note').fill('see runbook');
  await page.getByRole('button', { name: /^Log / }).click();
  await page.getByRole('tab', { name: /After-action report/ }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download JSON' }).click(),
  ]);
  const doc = JSON.parse(await readFile((await download.path())!, 'utf8'));
  const entry = doc.incident.entries.find((e: { text: string }) => e.text === 'see runbook');
  entry.link = { url: 'javascript:alert(document.domain)', title: 'the runbook' };
  doc.incident.pages = [
    { url: 'https://evil.example/', title: 'Evil page', kind: 'runbook', at: entry.at, by: 'M' },
  ];

  const other = await browser.newContext();
  const b = await other.newPage();
  await b.addInitScript(() => {
    localStorage.setItem('ai-agent@/:onboardingDismissed', '1');
    localStorage.setItem('ai-agent@/:actor', 'Bo');
  });
  await b.goto('/incident');
  await b.getByTestId('import-file').setInputFiles({
    name: 'tampered.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(doc)),
  });
  await b
    .getByRole('link', { name: /Imported with bad links/ })
    .first()
    .click();
  await expect(b.getByText('see runbook').first()).toBeVisible();
  await expect(b.getByRole('link', { name: 'the runbook' })).toHaveCount(0);
  expect(await b.locator('a[href^="javascript:" i]').count()).toBe(0);
  await b.getByRole('tab', { name: /Procedures/ }).click();
  await expect(b.getByText('Evil page')).toHaveCount(0);
  expect(await b.locator('iframe[src*="evil.example"]').count()).toBe(0);
  await other.close();
});

test('the review link held elsewhere must be http(s)', async ({ page }) => {
  await page.goto('/incident');
  await page.getByLabel('Title').fill('Cert expiry');
  await page.getByRole('button', { name: 'Declare and start the timeline' }).click();
  await page.getByRole('tab', { name: /After-action report/ }).click();
  await page.getByRole('radio', { name: /Review done elsewhere/ }).check({ force: true });
  const url = page.getByLabel('Link to the review');
  await url.fill('javascript:alert(1)');
  await expect(url).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText('Use an http:// or https:// link.')).toBeVisible();
  await url.fill('https://wiki.corp.example/aar/7');
  await expect(page.getByText('Use an http:// or https:// link.')).toHaveCount(0);
});
