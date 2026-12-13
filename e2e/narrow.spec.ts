import { expect, test, type Page } from '@playwright/test';

/*
 * Narrow layouts (plan C2): below 997px Docusaurus collapses the navbar into a menu.
 * The agent, the SEV pill with its milestone state and the work tracker stay reachable,
 * and no page scrolls sideways.
 */

const RUNBOOK = '/docs/runbooks/vcenter/restart-vcenter-services';
const WIDTHS = [360, 768, 960];

async function prime(page: Page, path: string) {
  await page.goto(path);
  await page.evaluate(() => {
    localStorage.setItem('ai-agent@/:onboardingDismissed', '1');
    localStorage.setItem('ai-agent@/:actor', 'Ana');
    localStorage.setItem('ai-agent@/:apiKey', 'test-key');
  });
  await page.reload();
}

async function openMenu(page: Page) {
  await page.getByRole('button', { name: 'Toggle navigation bar' }).click();
  const menu = page.locator('.navbar-sidebar');
  await expect(menu).toBeVisible();
  // On a docs page Docusaurus opens the docs sidebar first; the entries are in the main menu.
  const back = menu.getByRole('button', { name: /Back to main menu/ });
  if (await back.isVisible()) await back.click();
  return menu;
}

async function declare(page: Page, title: string) {
  await page.goto('/incident');
  await page.getByLabel('Title').fill(title);
  await page.getByRole('button', { name: 'Declare and start the timeline' }).click();
  await expect(page.getByRole('tab', { name: 'Timeline' })).toBeVisible();
}

async function noSidewaysScroll(page: Page, what: string) {
  const [scroll, inner] = await page.evaluate(() => [
    document.documentElement.scrollWidth,
    window.innerWidth,
  ]);
  expect(scroll, `${what}: scrollWidth ${scroll} > innerWidth ${inner}`).toBeLessThanOrEqual(
    inner!,
  );
}

for (const width of WIDTHS) {
  test.describe(`narrow ${width}px`, () => {
    test.use({ viewport: { width, height: 800 }, reducedMotion: 'reduce' });

    test('the agent opens from the menu and answers', async ({ page }) => {
      await prime(page, RUNBOOK);
      const menu = await openMenu(page);
      await menu.getByRole('button', { name: 'Ask the agent' }).click();
      await expect(page.locator('.navbar-sidebar')).toBeHidden();
      const panel = page.getByRole('dialog', { name: 'Docs agent' });
      await expect(panel).toBeVisible();
      const box = page.getByLabel('Message the docs agent');
      await box.fill('what is N+1');
      await box.press('Enter');
      await expect(panel.getByText('[Mock LLM]').first()).toBeVisible();
      const r = await panel.boundingBox();
      expect(r!.x).toBeGreaterThanOrEqual(0);
      expect(r!.x + r!.width).toBeLessThanOrEqual(width);
      await noSidewaysScroll(page, 'agent panel');
    });

    test('the SEV pill with its milestone state opens the tracker', async ({ page }) => {
      await prime(page, '/incident');
      await declare(page, 'Storage latency');
      await page.goto(RUNBOOK);
      // In the bar itself, even though the navbar is collapsed.
      const pill = page.getByRole('button', { name: /^Incident SEV2/ });
      await expect(pill).toBeVisible();
      const r = await pill.boundingBox();
      expect(r!.x + r!.width).toBeLessThanOrEqual(width);
      await noSidewaysScroll(page, 'navbar with an incident');
      await pill.click();
      await expect(page.getByRole('dialog', { name: /milestones/ })).toBeVisible();
      await noSidewaysScroll(page, 'incident panel');
      await page.keyboard.press('Escape');

      // And in the menu, with the milestone state in words.
      const menu = await openMenu(page);
      const entry = menu.getByRole('button', { name: /^Incident SEV2 · / });
      await expect(entry).toContainText(/due in|overdue|next:/);
      await entry.click();
      await expect(page.getByRole('dialog', { name: /milestones/ })).toBeVisible();
    });

    test('the work tracker is reachable', async ({ page }) => {
      await prime(page, RUNBOOK);
      const menu = await openMenu(page);
      await menu.getByRole('button', { name: 'Work tracker' }).click();
      await expect(page.getByRole('dialog', { name: /Tracked work|Steps of/ })).toBeVisible();
      await noSidewaysScroll(page, 'work tracker');
    });

    test('no page scrolls sideways', async ({ page }) => {
      await prime(page, '/');
      for (const path of [
        '/',
        RUNBOOK,
        '/docs/procedures/patch-esxi-host/prechecks',
        '/chat',
        '/incident',
        '/worklog',
        '/about',
        '/search?q=vcenter',
      ]) {
        await page.goto(path);
        await expect(page.locator('main').first()).toBeVisible();
        await noSidewaysScroll(page, path);
      }

      await declare(page, 'Overflow check');
      await noSidewaysScroll(page, 'an open incident');
      for (const tab of [/After-action report/, 'Ask the team', /Milestones/]) {
        await page.getByRole('tab', { name: tab }).click();
        await noSidewaysScroll(page, `incident tab ${String(tab)}`);
      }

      // Long code, a long URL and a wide table scroll inside their own box.
      await page.goto('/chat');
      const box = page.getByLabel('Message the docs agent');
      await box.fill('show me [long code]');
      await box.press('Enter');
      await expect(page.getByText('Long output').first()).toBeVisible();
      await noSidewaysScroll(page, 'chat page with long code');

      await page.goto(RUNBOOK);
      const menu = await openMenu(page);
      await menu.getByRole('button', { name: 'Ask the agent' }).click();
      await expect(page.getByText('Long output').first()).toBeVisible();
      await noSidewaysScroll(page, 'agent panel with long code');
    });

    test('dialogs, notices and banners fit', async ({ page }) => {
      await prime(page, '/docs/intro');
      // The agent panel's help and key dialogs.
      const menu = await openMenu(page);
      await menu.getByRole('button', { name: 'Ask the agent' }).click();
      await page.getByRole('button', { name: 'Keyboard shortcuts and commands' }).click();
      const help = page.getByRole('dialog', { name: 'Keyboard shortcuts and commands' });
      await expect(help).toBeVisible();
      const h = await help.boundingBox();
      expect(h!.x).toBeGreaterThanOrEqual(0);
      expect(h!.x + h!.width).toBeLessThanOrEqual(width);
      await noSidewaysScroll(page, 'help dialog');
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'API key' }).click();
      const key = page.getByRole('dialog', { name: /API key/ }).last();
      await expect(key).toBeVisible();
      const k = await key.boundingBox();
      expect(k!.x).toBeGreaterThanOrEqual(0);
      expect(k!.x + k!.width).toBeLessThanOrEqual(width);
      await noSidewaysScroll(page, 'API key dialog');
      await page.keyboard.press('Escape');

      // An upstream failure shows the status banner.
      await page.route('**/v1/chat/completions', (r) =>
        r.fulfill({ status: 500, json: { error: { message: 'upstream failed' } } }),
      );
      await page.goto('/chat');
      const box = page.getByLabel('Message the docs agent');
      await box.fill('what is N+1');
      await box.press('Enter');
      await expect(page.getByText(/upstream failed/).first()).toBeVisible();
      await noSidewaysScroll(page, 'error banner');

      // AI off with a notice for everyone.
      await page.unroute('**/v1/chat/completions');
      await page.route('**/_env/ai-agent.env.json', (r) =>
        r.fulfill({
          json: {
            schema: 'ai-agent.env/v1',
            ai: { enabled: false, message: 'LLM proxy maintenance until 14:00 UTC' },
          },
        }),
      );
      await page.goto('/chat');
      await expect(page.getByTestId('env-notice')).toBeVisible();
      await noSidewaysScroll(page, 'env notice');
    });
  });
}
