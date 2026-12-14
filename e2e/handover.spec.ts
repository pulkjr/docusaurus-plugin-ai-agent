import { readFile } from 'node:fs/promises';
import { expect, test, type Browser, type Page } from '@playwright/test';

/*
 * Plan D6: hand an incident over to another browser (two contexts, each with its
 * own storage), accept it there, and bring the acceptance back.
 */

async function browserAs(browser: Browser, actor: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.addInitScript((name) => {
    localStorage.setItem('ai-agent@/:onboardingDismissed', '1');
    localStorage.setItem('ai-agent@/:actor', name);
  }, actor);
  return page;
}

async function downloadText(page: Page, button: RegExp | string): Promise<string> {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: button }).click(),
  ]);
  return readFile((await file.path())!, 'utf8');
}

async function importFile(page: Page, text: string) {
  await page.getByTestId('import-file').setInputFiles({
    name: 'handover.json',
    mimeType: 'application/json',
    buffer: Buffer.from(text),
  });
}

test('a handover goes to another browser, is accepted once, and comes back', async ({
  browser,
}) => {
  // Ana: declare, let the status update go overdue, hand over.
  const ana = await browserAs(browser, 'Ana');
  await ana.clock.install({ time: new Date('2026-12-12T14:00:00Z') });
  await ana.goto('/incident');
  await ana.getByLabel('Title').fill('Array failover');
  await ana.getByRole('button', { name: 'Declare and start the timeline' }).click();
  await expect(ana.getByRole('tab', { name: 'Timeline' })).toBeVisible();
  await ana.clock.fastForward(2 * 60 * 60_000);
  await expect(ana.getByRole('tab', { name: /Milestones/ })).toContainText('overdue');

  const bundleText = await downloadText(ana, 'Hand over');
  const bundle = JSON.parse(bundleText) as {
    schema: string;
    handover: {
      id: string;
      from: string;
      summary: { overdueMilestones: string[]; roles: Record<string, string> };
    };
    incident: { entries: { text: string }[] };
  };
  expect(bundle.schema).toBe('ai-agent.incident/v1');
  expect(bundle.handover.from).toBe('Ana');
  expect(bundle.handover.summary.overdueMilestones.length).toBeGreaterThan(0);
  expect(bundle.handover.summary.roles.ic).toBe('Ana');
  expect(bundle.incident.entries.map((e) => e.text)).toContain('Handed over by Ana.');

  // The summary is shown for pasting, and the outgoing IC is not offered Accept.
  const preview = ana.getByRole('region', { name: 'Handover downloaded' });
  await expect(preview).toContainText('Overdue milestones:');
  await expect(ana.getByRole('button', { name: 'Accept' })).toHaveCount(0);
  await ana
    .context()
    .grantPermissions(['clipboard-read', 'clipboard-write'])
    .catch(() => {});
  await preview.getByRole('button', { name: 'Copy summary' }).click();

  // Ben imports it and sees the banner.
  const ben = await browserAs(browser, 'Ben');
  await ben.goto('/incident');
  await importFile(ben, bundleText);
  const status = ben.getByRole('status').filter({ hasText: 'Imported' });
  await expect(status).toBeVisible({ timeout: 15_000 });
  await expect(status).toContainText('handover from Ana', { timeout: 15_000 });
  await status.getByRole('link').click();
  const banner = ben.getByRole('region', { name: /Handed over by Ana at/ });
  await expect(banner).toContainText('Overdue milestones:');
  await banner.getByRole('button', { name: 'Accept' }).click();
  await expect(banner).toHaveCount(0);
  await expect(
    ben.locator('ol').filter({ hasText: 'Ben accepted handover from Ana.' }),
  ).toBeVisible();
  await expect(ben.getByLabel('Incident commander')).toHaveValue('Ben');

  // Importing the same file again shows no banner and adds no entry.
  await ben.goto('/incident');
  await importFile(ben, bundleText);
  await expect(ben.getByRole('status').filter({ hasText: 'Nothing new' })).toBeVisible();
  await ben.getByRole('status').filter({ hasText: 'Nothing new' }).getByRole('link').click();
  await expect(ben.getByRole('region', { name: /Handed over by Ana at/ })).toHaveCount(0);
  await expect(ben.getByText('Ben accepted handover from Ana.')).toHaveCount(1);

  // Ben exports; Ana imports it: the acceptance and the new IC arrive without a conflict.
  await ben.getByRole('tab', { name: /After-action report/ }).click();
  const fromBen = await downloadText(ben, 'Download JSON');
  await ana.goto('/incident');
  await importFile(ana, fromBen);
  const merged = ana.getByRole('status').filter({ hasText: 'Merged into' });
  await expect(merged).toBeVisible();
  await expect(merged).not.toContainText('difference');
  await merged.getByRole('link').click();
  await expect(ana.getByText('Ben accepted handover from Ana.')).toHaveCount(1);
  await expect(ana.getByLabel('Incident commander')).toHaveValue('Ben');
  await expect(ana.getByRole('region', { name: /Handed over by Ana at/ })).toHaveCount(0);
});
