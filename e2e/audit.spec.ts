import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

/* Plan D3 + D7: field changes, action removals and reopens are logged with the actor. */

test('audit trail: changes, a removed action and a reopen are logged and reach the AAR', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('ai-agent@/:onboardingDismissed', '1');
    localStorage.setItem('ai-agent@/:actor', 'Ana');
  });
  await page.goto('/incident');
  await page.getByLabel('Title').fill('Datastore latency');
  await page.getByRole('button', { name: 'Declare and start the timeline' }).click();
  await expect(page.getByRole('tab', { name: 'Timeline' })).toBeVisible();

  // A normal entry is struck first: it must reach the appendix.
  await page.getByLabel('Timeline note').fill('Restarted esx09');
  await page.getByRole('button', { name: /^Log / }).click();
  const note = page.getByRole('listitem').filter({ hasText: 'Restarted esx09' });
  await note.getByRole('button', { name: 'Mark wrong' }).click();
  await expect(note).toContainText('marked wrong by Ana');

  // Severity, then services on blur (one entry per commit, not per keystroke).
  await page.getByLabel('Severity').selectOption('SEV1');
  const services = page.getByLabel('Affected services, hosts, LUNs');
  await services.fill('esx0');
  await services.fill('esx01, esx02');
  await expect(
    page.getByRole('listitem').filter({ hasText: 'Affected services changed' }),
  ).toHaveCount(0);
  await services.blur();
  const sevEntry = page
    .getByRole('listitem')
    .filter({ hasText: 'Severity changed from SEV2 to SEV1' });
  const svcEntry = page.getByRole('listitem').filter({ hasText: 'Affected services changed' });
  await expect(sevEntry).toContainText('System, by Ana');
  await expect(svcEntry).toHaveCount(1);
  await expect(svcEntry).toContainText('esx01, esx02');
  // Audit entries have no strike control.
  await expect(sevEntry.getByRole('button')).toHaveCount(0);
  await expect(svcEntry.getByRole('button')).toHaveCount(0);

  // Add and remove an action on the AAR tab.
  await page.getByRole('tab', { name: /After-action report/ }).click();
  await page.getByLabel('New follow-up action').fill('Add latency alert');
  await page.getByRole('button', { name: 'Add action' }).click();
  await expect(page.getByLabel('Remove action: Add latency alert')).toBeVisible();
  await page.getByLabel('Remove action: Add latency alert').click();
  await expect(page.getByLabel('Remove action: Add latency alert')).toHaveCount(0);

  // Close as a false positive, then reopen.
  await page.getByRole('tab', { name: 'Timeline' }).click();
  await page.getByRole('button', { name: 'Close as false positive…' }).click();
  await page.getByLabel('Why it was a false positive').fill('Sensor fault');
  await page.getByRole('button', { name: 'Close as false positive', exact: true }).click();
  await page.getByRole('button', { name: 'Yes, close it' }).click();
  await page.getByRole('button', { name: 'Reopen' }).click();
  await page.getByRole('tab', { name: 'Timeline' }).click();
  const reopened = page.getByRole('listitem').filter({ hasText: 'Incident reopened.' });
  await expect(reopened).toContainText('System, by Ana');

  // The removed action stays removed after a reload.
  await page.reload();
  await page.getByRole('tab', { name: /After-action report/ }).click();
  await expect(page.getByRole('cell', { name: 'Add latency alert' })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Action', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Remove action: Add latency alert')).toHaveCount(0);

  // The AAR: change entries with the actor, the appendix and the previous closure.
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download markdown' }).click(),
  ]);
  const md = await readFile((await file.path())!, 'utf8');
  expect(md).toContain('SEV changed from SEV2 to SEV1 by Ana');
  expect(md).toContain('system (Ana)');
  expect(md).toContain('Follow-up action removed by Ana: “Add latency alert”');
  expect(md).toContain('**Removed actions**');
  expect(md).toContain('## Previous closures');
  expect(md).toContain('False positive: Sensor fault');
  expect(md).toContain('## Appendix: struck entries');
  expect(md).toMatch(/Restarted esx09 \| Struck by Ana at \d{4}-\d\d-\d\d \d\d:\d\d:\d\dZ/);
  expect(md).toMatch(/\| \d\d:\d\d:\d\dZ \| Triage \| system \(Ana\) \| SEV changed/);

  // The printed report carries the same sections.
  await page.emulateMedia({ media: 'print' });
  const printed = page.locator('article');
  await expect(printed.getByRole('heading', { name: 'Previous closures' })).toBeVisible();
  await expect(printed.getByRole('heading', { name: 'Appendix: struck entries' })).toBeVisible();

  // The stored record: tombstone, previous closure and offsets.
  const stored = await page.evaluate(
    () => Object.entries(localStorage).find(([k]) => k.startsWith('ai-agent@/:incident:'))?.[1],
  );
  const rec = JSON.parse(stored!);
  expect(rec.v).toBe(4);
  expect(rec.actions[0]).toMatchObject({ text: 'Add latency alert', removedBy: 'Ana' });
  expect(rec.previousClosures).toHaveLength(1);
  expect(
    rec.entries.every((e: { utcOffsetMinutes?: number }) => typeof e.utcOffsetMinutes === 'number'),
  ).toBe(true);
  const fields = rec.entries
    .filter((e: { change?: unknown }) => e.change)
    .map((e: { change: { field: string } }) => e.change.field);
  expect(fields).toEqual(['severity', 'services', 'action.removed', 'reopen']);
});
