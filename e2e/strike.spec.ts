import { expect, test } from '@playwright/test';

/* Plan A8: strike, restore and strike again all stay in the record. */

test('strike, restore and strike again all appear in the strike history', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('ai-agent@/:onboardingDismissed', '1');
    localStorage.setItem('ai-agent@/:actor', 'Ana');
  });
  await page.goto('/incident');
  await page.getByLabel('Title').fill('vCenter down');
  await page.getByRole('button', { name: 'Declare and start the timeline' }).click();
  await page.getByLabel('Timeline note').fill('vc02 is down');
  await page.getByRole('button', { name: /^Log / }).click();
  const entry = page.getByRole('listitem').filter({ hasText: 'vc02 is down' });
  for (const action of ['Mark wrong', 'Restore', 'Mark wrong']) {
    await entry.getByRole('button', { name: action }).click();
  }
  await expect(entry).toContainText('marked wrong by Ana');
  await entry.getByText('strike history').click();
  const items = entry.getByRole('listitem').filter({ hasText: /^(Marked wrong|Restored) / });
  await expect(items).toHaveText([
    /^Marked wrong .*\(Ana\)/,
    /^Restored .*\(Ana\)/,
    /^Marked wrong /,
  ]);

  // Survives a reload: it is in the stored record (v2).
  await page.reload();
  await expect(entry).toContainText('marked wrong by Ana');
  const stored = await page.evaluate(
    () => Object.entries(localStorage).find(([k]) => k.startsWith('ai-agent@/:incident:'))?.[1],
  );
  expect(JSON.parse(stored!)).toMatchObject({ v: 4 });
});
