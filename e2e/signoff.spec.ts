import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

/* Plan D4 and D5: separate sign-off, and ITSM cross-references with the close check. */

async function prime(page: Page, actor: string) {
  await page.addInitScript((name) => {
    if (!localStorage.getItem('ai-agent@/:onboardingDismissed')) {
      localStorage.setItem('ai-agent@/:onboardingDismissed', '1');
      localStorage.setItem('ai-agent@/:actor', name);
    }
  }, actor);
}

async function declare(page: Page, title: string) {
  await page.goto('/incident');
  await page.getByLabel('Title').fill(title);
  await page.getByRole('button', { name: 'Declare and start the timeline' }).click();
  await expect(page.getByRole('tab', { name: 'Timeline' })).toBeVisible();
}

async function draftReview(page: Page, text: string) {
  await page.getByRole('tab', { name: /After-action report/ }).click();
  const box = page.getByLabel('After-action report analysis (markdown)');
  await box.fill(text);
  await box.blur();
  await expect(page.getByText(/Not reviewed yet/)).toBeVisible();
}

async function download(page: Page, button: string): Promise<string> {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: button }).click(),
  ]);
  return readFile((await file.path())!, 'utf8');
}

test('signing off your own draft needs a logged reason; another name does not', async ({
  page,
}) => {
  await prime(page, 'Ana');
  await declare(page, 'Storage latency');
  await draftReview(page, '## Executive summary\nLatency on the SAN.');

  const explanation =
    'You drafted or last edited this review. A separate reviewer is expected; give a reason to sign off yourself. Names are as typed, not verified.';
  await expect(page.getByText(explanation)).toBeVisible();
  const sign = page.getByRole('button', { name: 'I reviewed this, sign off as Ana' });
  await expect(sign).toBeDisabled();
  const reason = page.getByLabel('Reason for signing off this review yourself');
  await reason.fill('too short');
  await expect(page.getByText('9 of at least 10 characters.')).toBeVisible();
  await expect(sign).toBeDisabled();
  await reason.fill('  I am the only responder on shift  ');
  await expect(sign).toBeEnabled();
  await sign.click();
  await expect(page.getByRole('button', { name: 'Withdraw sign-off' })).toBeVisible();
  await expect(page.getByText(/^Reviewed by Ana at/)).toBeVisible();

  // The AAR names drafter, editor, signer and the reason.
  const md = await download(page, 'Download markdown');
  expect(md).toContain('Drafted by Ana; last edited by Ana at');
  expect(md).toContain('signed off by Ana at');
  expect(md).toContain('**Sign-off override:** Ana');
  expect(md).toContain('Reason: I am the only responder on shift');
  // The draft text is not in the audit entries, only a length and hash.
  expect(md).toMatch(
    /Review draft changed by Ana: 0 characters, hash \w+ to \d+ characters, hash \w+/,
  );

  // A different name (the same browser, a new actor) signs the next edit off without a reason.
  await page.evaluate(() => localStorage.setItem('ai-agent@/:actor', 'Ben'));
  await page.reload();
  await page.getByRole('tab', { name: /After-action report/ }).click();
  await page.getByRole('button', { name: 'Withdraw sign-off' }).click();
  await expect(page.getByText(/Not reviewed yet/)).toBeVisible();
  await expect(page.getByText('You drafted or last edited this review.')).toHaveCount(0);
  await expect(page.getByLabel('Reason for signing off this review yourself')).toHaveCount(0);
  await page.getByRole('button', { name: 'I reviewed this, sign off as Ben' }).click();
  await expect(page.getByText(/^Reviewed by Ben at/)).toBeVisible();
  const clean = await download(page, 'Download markdown');
  expect(clean).toContain('signed off by Ben at');
  expect(clean).not.toMatch(/\*\*Sign-off override:\*\* Ben/);
});

test('ITSM card: a full-review close waits for the incident ref, the answer and a change ref', async ({
  page,
}) => {
  await prime(page, 'Ana');
  await declare(page, 'Network partition');
  const at = new Date(Date.now() - 20 * 60_000).toISOString().slice(0, 16).replace('T', ' ');
  for (const label of [/^Impact started/, /^Detected/]) {
    const f = page.getByLabel(label);
    await f.fill(at);
    await f.blur();
    await expect(f).toHaveValue(at);
  }
  const impact = page.getByLabel('Business / customer impact');
  await impact.fill('Branch offices offline');
  await impact.blur();

  await page.getByRole('tab', { name: /After-action report/ }).click();
  const itsm = page.getByRole('listitem').filter({ hasText: 'Record the ITSM incident reference' });
  await expect(itsm).toBeVisible();
  await expect(itsm).toContainText('To do: ');
  await itsm.getByRole('button', { name: 'Go to' }).click();
  await expect(page.getByRole('heading', { name: 'ITSM references' })).toBeVisible();

  await page.getByLabel('ITSM incident', { exact: true }).fill('INC0012345');
  await page.getByLabel('ITSM incident', { exact: true }).blur();
  await page.getByLabel('ITSM problem').fill('PRB0001');
  await page.getByLabel('ITSM problem').blur();
  await page.getByRole('radio', { name: 'Yes' }).check();
  await page.getByLabel('Add change reference').fill('CHG0004567');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Remove change reference CHG0004567' }),
  ).toBeVisible();
  // Refs are text, never links.
  await expect(page.getByRole('link', { name: /CHG0004567|INC0012345/ })).toHaveCount(0);

  await expect(
    page.getByRole('listitem').filter({ hasText: 'ITSM incident changed from' }),
  ).toBeVisible();

  // Satisfied now; removing the only change ref (answer is yes) opens it again.
  const row = () => page.getByRole('listitem').filter({ hasText: 'Record the ITSM incident' });
  await page.getByRole('tab', { name: /After-action report/ }).click();
  await expect(row()).toContainText('Done: ');
  await page.getByRole('tab', { name: 'Timeline' }).click();
  await page.getByRole('button', { name: 'Remove change reference CHG0004567' }).click();
  await page.getByRole('tab', { name: /After-action report/ }).click();
  await expect(row()).toContainText('To do: ');
  await row().getByRole('button', { name: 'Go to' }).click();
  await page.getByLabel('Add change reference').fill('CHG0004567');
  await page.getByLabel('Add change reference').press('Enter');
  await expect(
    page.getByRole('button', { name: 'Remove change reference CHG0004567' }),
  ).toBeVisible();
  await page.getByRole('tab', { name: /After-action report/ }).click();
  await expect(row()).toContainText('Done: ');

  // The JSON export and the AAR carry the refs.
  const json = JSON.parse(await download(page, 'Download JSON'));
  expect(json.incident.itsm).toEqual({
    incident: 'INC0012345',
    problem: 'PRB0001',
    changeRelated: 'yes',
    change: ['CHG0004567'],
  });
  const md = await download(page, 'Download markdown');
  expect(md).toContain('| ITSM incident | INC0012345 |');
  expect(md).toContain('| ITSM change | CHG0004567 |');
  expect(md).toContain('| Related to a change | yes |');
});
