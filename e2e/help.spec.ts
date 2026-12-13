import { expect, test, type Page } from '@playwright/test';

const MOCK = 'http://localhost:4010';
const DIALOG = 'Keyboard shortcuts and commands';
const RUNBOOK = '/docs/runbooks/vcenter/restart-vcenter-services';

async function prime(page: Page, path: string) {
  await page.goto(path);
  await page.evaluate(() => {
    localStorage.setItem('ai-agent@/:onboardingDismissed', '1');
    localStorage.setItem('ai-agent@/:actor', 'Ana');
    localStorage.setItem('ai-agent@/:apiKey', 'test-key');
  });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Open docs agent' })).toBeVisible();
}

/** The `?` listener is attached on hydration; retry the press until it lands. */
async function pressHelpKey(page: Page) {
  const dialog = page.getByRole('dialog', { name: DIALOG });
  await expect(async () => {
    await page.keyboard.press('?');
    await expect(dialog).toBeVisible({ timeout: 500 });
  }).toPass();
  return dialog;
}

test.describe('help (plan C4)', () => {
  test('/help lists commands, note prefixes and hotkeys with no LLM request', async ({ page }) => {
    await prime(page, '/docs/intro');
    await page.getByRole('button', { name: 'Open docs agent' }).click();
    const box = page.getByLabel('Message the docs agent');
    await expect(box).toBeVisible();
    // Only what /help itself sends counts (the page may check the key on load).
    const llm: string[] = [];
    page.on('request', (r) => {
      if (r.url().startsWith(MOCK)) llm.push(r.url());
    });
    await box.fill('/help');
    await box.press('Enter');
    const help = page.getByRole('region', { name: 'Commands and shortcuts' });
    await expect(help).toBeVisible();
    for (const c of ['/help', '/incident [title]', '/note <text>', '/output <output>', '/clear'])
      await expect(help.getByText(c, { exact: true })).toBeVisible();
    await expect(help.getByText('d:', { exact: true })).toBeVisible();
    await expect(help.getByText('Ctrl+K or Cmd+K')).toBeVisible();
    await expect(box).toHaveValue('');
    await page.waitForTimeout(300);
    expect(llm).toEqual([]);
    await help.getByRole('button', { name: 'Close help' }).click();
    await expect(help).toHaveCount(0);
  });

  test('? opens the dialog with focus inside; Esc closes it and focus returns', async ({
    page,
  }) => {
    await prime(page, '/docs/intro');
    const dialog = await pressHelpKey(page);
    await expect(dialog.getByRole('heading', { name: DIALOG })).toBeVisible();
    for (const h of ['Commands', 'Note prefixes', 'Hotkeys'])
      await expect(dialog.getByRole('heading', { name: h, exact: true })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused();
    // Tab stays inside the dialog.
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => !!document.activeElement?.closest('dialog'))).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    // Nothing opened it, so focus is back on the body (the page).
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  });

  test('the panel button opens it, Close and Esc return focus to the button', async ({ page }) => {
    await prime(page, '/docs/intro');
    await page.getByRole('button', { name: 'Open docs agent' }).click();
    const opener = page.getByRole('button', { name: DIALOG });
    await opener.click();
    const dialog = page.getByRole('dialog', { name: DIALOG });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
    // Esc closes only the dialog, not the agent panel behind it.
    await opener.click();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
    await expect(page.getByRole('dialog', { name: 'Docs agent' })).toBeVisible();
  });

  test('Esc over the help dialog leaves the tracker panel open and returns focus to the opener', async ({
    page,
  }) => {
    await prime(page, '/docs/intro');
    const opener = page.getByRole('button', { name: /^Tracked work/ });
    await opener.click();
    const tracker = page.getByRole('dialog', { name: /^Tracked work/ });
    await expect(tracker).toBeVisible();
    const dialog = await pressHelpKey(page);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(tracker).toBeVisible();
    await expect(opener).toBeFocused();
    // With the help dialog closed, Esc closes the panel as before.
    await page.keyboard.press('Escape');
    await expect(tracker).toBeHidden();
  });

  test('? typed in the composer is just a character', async ({ page }) => {
    await prime(page, '/docs/intro');
    await page.getByRole('button', { name: 'Open docs agent' }).click();
    const box = page.getByLabel('Message the docs agent');
    await box.click();
    await page.keyboard.type('why?');
    await expect(box).toHaveValue('why?');
    await expect(page.getByRole('dialog', { name: DIALOG })).toBeHidden();
    // And in the search box.
    const search = page.getByRole('combobox', { name: 'Search the docs' });
    await search.click();
    await page.keyboard.type('?');
    await expect(search).toHaveValue('?');
    await expect(page.getByRole('dialog', { name: DIALOG })).toBeHidden();
  });
});

test.describe('note controls (plan C5)', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  async function declare(page: Page) {
    await page.goto('/incident');
    await page.evaluate(() => {
      localStorage.setItem('ai-agent@/:onboardingDismissed', '1');
      localStorage.setItem('ai-agent@/:actor', 'Ana');
    });
    await page.reload();
    await page.getByLabel('Title').fill('vCenter 503');
    await page.getByRole('button', { name: 'Declare and start the timeline' }).click();
    await expect(page.getByRole('tab', { name: 'Timeline' })).toBeVisible();
  }

  test('the first command block is above the fold at 390px; the toggle shows and hides the controls', async ({
    page,
  }) => {
    await declare(page);
    await page.goto(RUNBOOK);
    const toggle = page.getByRole('button', { name: 'Show note controls' });
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByText(/^Notes go to INC-/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Record output' })).toHaveCount(0);
    const top = await page
      .locator('pre')
      .first()
      .evaluate((el) => el.getBoundingClientRect().top);
    expect(top).toBeLessThan(844);

    await toggle.click();
    const hide = page.getByRole('button', { name: 'Show note controls' });
    await expect(hide).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Record output' }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Suggest an improvement' })).toBeVisible();

    // Remembered for this site.
    await page.reload();
    await expect(page.getByRole('button', { name: 'Record output' }).first()).toBeVisible();

    await page.getByRole('button', { name: 'Show note controls' }).click();
    await expect(page.getByRole('button', { name: 'Record output' })).toHaveCount(0);
  });

  test('notes already written stay visible with the controls hidden', async ({ page }) => {
    await declare(page);
    await page.goto(RUNBOOK);
    await page.getByRole('button', { name: 'Show note controls' }).click();
    await page.getByRole('button', { name: 'Record output', exact: true }).first().click();
    await page.getByLabel('Record output', { exact: true }).fill('vpxd stopped');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    const card = page.locator('[data-ai-agent-notes] li').filter({ hasText: 'vpxd stopped' });
    await expect(card).toBeVisible();
    await page.getByRole('button', { name: 'Show note controls' }).click();
    await expect(card).toBeVisible();
    await expect(page.getByRole('button', { name: 'Record output' })).toHaveCount(0);
  });
});
