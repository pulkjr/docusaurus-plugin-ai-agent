import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

/* Plan A2 / D3: Clear all AI data (this site only, backup first) and key re-validation. */

const MOCK = 'http://localhost:4010';

test('Clear all AI data: offers a backup, warns about an open incident, leaves no key', async ({
  page,
}) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('ai-agent@/:onboardingDismissed', '1');
    localStorage.setItem('ai-agent@/:actor', 'Ana');
    localStorage.setItem('ai-agent@/:apiKey', 'test-key');
    // Another site on the same origin keeps its data.
    localStorage.setItem('ai-agent@/other/:apiKey', 'other-key');
  });
  await page.goto('/incident');
  await page.getByLabel('Title').fill('Storage latency');
  await page.getByRole('button', { name: 'Declare and start the timeline' }).click();
  await expect(page.getByRole('tab', { name: 'Timeline' })).toBeVisible();

  await page.goto('/about');
  await page.getByRole('button', { name: 'Clear all AI data…' }).click();
  const confirm = page.getByTestId('clear-confirm');
  await expect(confirm.getByRole('alert')).toContainText(/Incident INC-.* is still open/);

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    confirm.getByRole('button', { name: 'Download a backup' }).click(),
  ]);
  const backup = JSON.parse(await readFile((await download.path())!, 'utf8'));
  expect(backup.schema).toBe('ai-agent.backup/v1');
  expect(JSON.stringify(backup)).toContain('Storage latency');
  expect(JSON.stringify(backup)).not.toContain('test-key');
  await expect(confirm).toContainText('You downloaded a backup.');

  await confirm.getByRole('button', { name: 'Yes, clear all AI data' }).click();
  await expect(page.getByRole('status').filter({ hasText: /^Cleared \d+ items?/ })).toBeVisible();
  const keys = await page.evaluate(() => Object.keys(localStorage));
  expect(keys.filter((k) => k.startsWith('ai-agent@/:') || k.startsWith('ai-agent:'))).toEqual([]);
  expect(keys).toContain('ai-agent@/other/:apiKey');
});

test('a key locked since the last visit shows on load, and Retry checks it again', async ({
  page,
}) => {
  const key = `locked-${Date.now()}`;
  await page.addInitScript((k) => {
    localStorage.setItem('ai-agent@/:onboardingDismissed', '1');
    localStorage.setItem('ai-agent@/:apiKey', k);
  }, key);
  await page.goto('/chat');
  const banner = page.getByRole('alert').filter({ hasText: 'Your API key is locked' });
  await expect(banner).toBeVisible();
  // Never deleted by the check.
  expect(await page.evaluate(() => localStorage.getItem('ai-agent@/:apiKey'))).toBe(key);

  await page.request.post(`${MOCK}/__mock/unlock?key=${key}`);
  await banner.getByRole('button', { name: 'Retry' }).click();
  await expect(banner).toBeHidden();
});
