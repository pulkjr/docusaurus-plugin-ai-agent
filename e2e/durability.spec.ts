import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

/* Plan A4: while a SEV1/SEV2 incident is open, a copy is asked for every 30 minutes. */

test('a SEV1 asks for a downloaded copy every 30 minutes', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-01T09:00:00Z') });
  await page.addInitScript(() => {
    localStorage.setItem('ai-agent@/:onboardingDismissed', '1');
    localStorage.setItem('ai-agent@/:actor', 'Ana');
  });
  await page.goto('/incident');
  await page.getByLabel('Title').fill('vCenter down');
  await page.getByLabel('Severity').selectOption('SEV1');
  await page.getByRole('button', { name: 'Declare and start the timeline' }).click();
  await expect(page.getByRole('tab', { name: 'Timeline' })).toBeVisible();
  const reminder = page.getByTestId('export-reminder');
  await expect(reminder).toHaveCount(0);

  await page.clock.fastForward('31:00');
  await expect(reminder).toContainText(/SEV1 INC-.* is open: save a copy/);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    reminder.getByRole('button', { name: 'Download JSON now' }).click(),
  ]);
  const doc = JSON.parse(await readFile((await download.path())!, 'utf8'));
  expect(doc.schema).toBe('ai-agent.incident/v1');
  await expect(reminder).toHaveCount(0);

  // Remind me later: back after another interval, on any page.
  await page.clock.fastForward('31:00');
  await page.goto('/docs/intro');
  await expect(reminder).toBeVisible();
  await reminder.getByRole('button', { name: /Remind me in 30 minutes/ }).click();
  await expect(reminder).toHaveCount(0);
  await page.clock.fastForward('20:00');
  await expect(reminder).toHaveCount(0);
});

test('a SEV3 is not nagged', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-01T09:00:00Z') });
  await page.addInitScript(() => {
    localStorage.setItem('ai-agent@/:onboardingDismissed', '1');
    localStorage.setItem('ai-agent@/:actor', 'Ana');
  });
  await page.goto('/incident');
  await page.getByLabel('Title').fill('Slow search');
  await page.getByLabel('Severity').selectOption('SEV3');
  await page.getByRole('button', { name: 'Declare and start the timeline' }).click();
  await page.clock.fastForward('01:01:00');
  await expect(page.getByTestId('export-reminder')).toHaveCount(0);
});
