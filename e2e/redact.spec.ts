import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

/*
 * Plan A1: secrets typed or pasted into the tool are flagged where they are
 * entered, and masked in everything that leaves the browser.
 */

const SECRET = 'P@ssw0rd!Prod';

async function declare(page: Page, title: string) {
  await page.addInitScript(() => {
    localStorage.setItem('ai-agent@/:onboardingDismissed', '1');
    localStorage.setItem('ai-agent@/:actor', 'Ana');
  });
  await page.goto('/incident');
  await page.getByLabel('Title').fill(title);
  await page.getByRole('button', { name: 'Declare and start the timeline' }).click();
  await expect(page.getByRole('tab', { name: 'Timeline' })).toBeVisible();
}

test('the incident note warns about a pasted secret and can mask it', async ({ page }) => {
  await declare(page, 'DB login failures');
  await page.getByRole('button', { name: 'Attach output' }).click();
  await page.getByLabel('Attached output').fill(`mysql -u app -p${SECRET} ops\nERROR 1045`);
  const warning = page.getByTestId('secret-warning');
  await expect(warning).toContainText('password option');
  await warning.getByRole('button', { name: 'Mask it' }).click();
  await expect(page.getByLabel('Attached output')).toHaveValue(
    'mysql -u app -p**** ops\nERROR 1045',
  );
  await expect(warning).toHaveCount(0);
});

test('a secret kept in the timeline is masked in the JSON and Markdown downloads', async ({
  page,
}) => {
  await declare(page, 'DB login failures');
  await page.getByLabel('Timeline note').fill(`tried password=${SECRET}`);
  await page.getByRole('button', { name: /^Log / }).click();
  await expect(page.getByText(`tried password=${SECRET}`)).toBeVisible();
  await page.getByRole('tab', { name: /After-action report/ }).click();
  for (const name of ['Download JSON', 'Download markdown']) {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name }).click(),
    ]);
    const text = await readFile((await download.path())!, 'utf8');
    expect(text, name).toContain('password=****');
    expect(text, name).not.toContain(SECRET);
  }
});

test('the agent composer warns before a secret is sent, and the request is masked', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('ai-agent@/:onboardingDismissed', '1');
    localStorage.setItem('ai-agent@/:apiKey', 'test-key');
  });
  await page.goto('/chat');
  const box = page.getByLabel('Message the docs agent');
  await box.fill(`why does login fail with password=${SECRET}`);
  await expect(page.getByTestId('secret-warning')).toBeVisible();
  const req = page.waitForRequest((r) => r.url().endsWith('/chat/completions'));
  await box.press('Enter');
  const body = (await req).postData() ?? '';
  expect(body).toContain('password=****');
  expect(body).not.toContain(SECRET);
});
