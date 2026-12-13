import { readFile } from 'node:fs/promises';
import { expect, test, type Browser, type Page } from '@playwright/test';

/*
 * Plan A5: carry an incident and a work log to another browser and back.
 * Two browser contexts stand in for two people's browsers.
 */

async function browserAs(browser: Browser, actor: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.addInitScript((name) => {
    localStorage.setItem('ai-agent@/:onboardingDismissed', '1');
    localStorage.setItem('ai-agent@/:actor', name);
  }, actor);
  return page;
}

/** Click a download button and return the file's text. */
async function downloadText(page: Page, button: RegExp | string): Promise<string> {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: button }).click(),
  ]);
  return readFile((await file.path())!, 'utf8');
}

async function importFile(page: Page, name: string, text: string) {
  await page
    .getByTestId('import-file')
    .setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(text) });
}

async function note(page: Page, text: string) {
  const box = page.getByLabel('Timeline note');
  await box.fill(text);
  await box.press('Enter');
  await expect(page.locator('ol').filter({ hasText: text })).toBeVisible();
}

async function exportIncident(page: Page): Promise<string> {
  await page.getByRole('tab', { name: /After-action report/ }).click();
  const text = await downloadText(page, 'Download JSON');
  await page.getByRole('tab', { name: 'Timeline' }).click();
  return text;
}

test('an incident goes to another browser and back, merging by entry', async ({ browser }) => {
  const ana = await browserAs(browser, 'Ana');
  await ana.goto('/incident');
  await ana.getByLabel('Title').fill('Array failover');
  await ana.getByRole('button', { name: 'Declare and start the timeline' }).click();
  await note(ana, 'Controller A rebooted');
  const first = await exportIncident(ana);

  // Bo imports it: a new incident, as it was.
  const bo = await browserAs(browser, 'Bo');
  await bo.goto('/incident');
  await importFile(bo, 'inc.json', first);
  const status = bo.getByRole('status').filter({ hasText: 'Imported' });
  await expect(status).toContainText('Array failover');
  await status.getByRole('link').click();
  await expect(bo.locator('ol').filter({ hasText: 'Controller A rebooted' })).toBeVisible();

  // Both carry on; Bo sends his copy back.
  await note(bo, 'Paths restored on esx01');
  await note(ana, 'Opened vendor case');
  const fromBo = await exportIncident(bo);
  await ana.goto('/incident');
  await importFile(ana, 'inc.json', fromBo);
  await expect(ana.getByRole('status').filter({ hasText: 'Merged into' })).toContainText(
    '1 new entry',
  );
  await importFile(ana, 'inc.json', fromBo);
  await expect(ana.getByRole('status').filter({ hasText: 'Nothing new' })).toBeVisible();

  // Bo takes Ana's merged copy: now both timelines are the same.
  await ana
    .getByRole('link', { name: /Array failover/ })
    .first()
    .click();
  const merged = await exportIncident(ana);
  await bo.goto('/incident');
  await importFile(bo, 'inc.json', merged);
  await expect(bo.getByRole('status').filter({ hasText: 'Merged into' })).toBeVisible();
  const timeline = async (page: Page) => {
    await page.goto('/incident');
    await page
      .getByRole('link', { name: /Array failover/ })
      .first()
      .click();
    const json = JSON.parse(await exportIncident(page)) as {
      incident: { entries: { id: string; text: string }[] };
    };
    await page.goto('/incident');
    return json.incident.entries.map((e) => `${e.id} ${e.text}`).sort();
  };
  expect(await timeline(bo)).toEqual(await timeline(ana));
});

test('a work log goes to another browser; wrong files are refused', async ({ browser }) => {
  const ana = await browserAs(browser, 'Ana');
  await ana.goto('/docs/procedures/patch-esxi-host/');
  await ana.getByRole('button', { name: /^Steps of Patch an ESXi host/ }).click();
  const panel = ana.getByRole('dialog', { name: /^Steps of Patch an ESXi host/ });
  await panel.getByLabel('Working on').fill('esx07');
  await panel.getByLabel('Working on').press('Enter');
  await panel.getByLabel(/^Step 1 done/).check({ force: true });
  await ana.goto('/worklog');
  const file = await downloadText(ana, 'Download work log');

  const bo = await browserAs(browser, 'Bo');
  await bo.goto('/worklog');
  await expect(bo.getByRole('button', { name: 'Download work log' })).toBeDisabled();
  await importFile(bo, 'ado.json', '{"schema":"ai-agent.worklog.ado/v1"}');
  await expect(
    bo.getByRole('status').filter({ hasText: 'day export for Azure DevOps' }),
  ).toBeVisible();
  await importFile(bo, 'worklog.json', file);
  await expect(bo.getByRole('status').filter({ hasText: 'Imported: 1 new run' })).toBeVisible();
  await expect(bo.getByText('esx07').first()).toBeVisible();
  await importFile(bo, 'worklog.json', file);
  await expect(bo.getByRole('status').filter({ hasText: 'Nothing new' })).toBeVisible();
});
