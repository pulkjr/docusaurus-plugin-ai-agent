import { expect, test, type Page } from '@playwright/test';

/*
 * Plan G2 / G3: the "Environment tools" navbar menu and the /services page, both read
 * from the services file (e2e/env/ai-agent.services.json: 3 valid items in 2 groups).
 */

import { bigFile } from './helpers/services';

const URL = '**/_env/ai-agent.services.json';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('ai-agent@/:onboardingDismissed', '1');
    localStorage.setItem('ai-agent@/:actor', 'Ana');
  });
});

const toolsButton = (page: Page) => page.getByRole('button', { name: 'Environment tools' });

test.describe('navbar menu', () => {
  test('lists pinned first, then groups, with safe new-tab links', async ({ page }) => {
    await page.goto('/');
    await toolsButton(page).click();
    const menu = page.getByRole('menu', { name: 'Environment tools' });
    await expect(menu).toBeVisible();
    const groups = menu.getByRole('group');
    await expect(groups).toHaveCount(3);
    await expect(groups.nth(0)).toHaveAccessibleName('Pinned');
    await expect(groups.nth(1)).toHaveAccessibleName('Virtualization');
    await expect(groups.nth(2)).toHaveAccessibleName('Service management');
    const first = groups.nth(0).getByRole('menuitem');
    await expect(first).toContainText('vCenter E2E-01');
    await expect(first).toHaveAttribute('target', '_blank');
    await expect(first).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(first).toHaveAttribute('href', 'https://vcenter-e2e-01.corp.example/ui/');
    await expect(first).toContainText('(opens in new tab)');
    // The deliberately bad item was dropped; no filter box for 3 items.
    await expect(menu.getByRole('menuitem')).toHaveCount(4);
    await expect(page.getByLabel('Filter tools')).toHaveCount(0);
    await expect(menu.getByRole('menuitem').last()).toHaveText('All services →');
  });

  test('arrows move focus; Esc closes and returns focus to the button', async ({ page }) => {
    await page.goto('/');
    const btn = toolsButton(page);
    await btn.focus();
    await page.keyboard.press('ArrowDown');
    const items = page.getByRole('menuitem');
    await expect(items.nth(0)).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(items.nth(1)).toBeFocused();
    await page.keyboard.press('End');
    await expect(items.last()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(items.last()).toBeFocused();
    await page.keyboard.press('Home');
    await expect(items.first()).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(items.first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(btn).toBeFocused();
    await expect(btn).toHaveAttribute('aria-expanded', 'false');
  });

  test('choosing an item with Enter returns focus to the menu button', async ({ page }) => {
    await page.context().route('https://**/*', (r) => r.fulfill({ body: 'ok' }));
    await page.goto('/');
    const btn = toolsButton(page);
    await btn.focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('menuitem').first()).toBeFocused();
    const popup = page.context().waitForEvent('page');
    await page.keyboard.press('Enter');
    await (await popup).close();
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(btn).toBeFocused();
  });

  test('Tab closes the menu', async ({ page }) => {
    await page.goto('/');
    await toolsButton(page).click();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('menu')).toHaveCount(0);
  });

  test('more than 10 tools show a filter that narrows the list', async ({ page }) => {
    await page.route(URL, (r) => r.fulfill({ json: bigFile() }));
    await page.goto('/');
    await toolsButton(page).click();
    const filter = page.getByLabel('Filter tools');
    await expect(filter).toBeFocused();
    await expect(page.getByRole('menuitem')).toHaveCount(14);
    await filter.fill('graf');
    await expect(page.getByRole('menuitem')).toHaveCount(2);
    await filter.fill('nothing-like-this');
    await expect(page.getByText('No tools match.')).toBeVisible();
    await filter.fill('vcenter 07');
    await expect(page.getByRole('menuitem', { name: /vCenter 07/ })).toBeVisible();
    await filter.fill('');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('menuitem').first()).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(filter).toBeFocused();
  });

  test('"All services →" opens /services in the same tab', async ({ page }) => {
    await page.goto('/');
    await toolsButton(page).click();
    await page.getByRole('menuitem', { name: 'All services →' }).click();
    await expect(page).toHaveURL(/\/services$/);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });

  test('the icon is hidden with a missing, empty or invalid file', async ({ page }) => {
    await page.route(URL, (r) => r.fulfill({ status: 404, body: 'Not found' }));
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Open docs agent' })).toBeVisible();
    await expect(toolsButton(page)).toHaveCount(0);

    await page.unroute(URL);
    await page.route(URL, (r) =>
      r.fulfill({ json: { schema: 'ai-agent.services/v1', groups: [] } }),
    );
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Open docs agent' })).toBeVisible();
    await expect(toolsButton(page)).toHaveCount(0);
  });

  test('it shows with AI off', async ({ page }) => {
    await page.route('**/_env/ai-agent.env.json', (r) =>
      r.fulfill({ json: { schema: 'ai-agent.env/v1', ai: { enabled: false } } }),
    );
    await page.goto('/');
    await expect(toolsButton(page)).toBeVisible();
  });
});

test.describe('narrow', () => {
  test.use({ viewport: { width: 360, height: 800 } });

  test('the mobile menu has Environment tools and it leads to /services', async ({ page }) => {
    await page.goto('/');
    await expect(toolsButton(page)).toBeHidden();
    await page.getByRole('button', { name: 'Toggle navigation bar' }).click();
    const menu = page.locator('.navbar-sidebar');
    await menu.getByRole('link', { name: 'Environment tools' }).click();
    await expect(page).toHaveURL(/\/services$/);
    await expect(menu).toBeHidden();
  });
});

test.describe('/services', () => {
  test('shows the label, groups and cards', async ({ page }) => {
    await page.goto('/services');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('E2E environment tools');
    await expect(page.getByTestId('services-env')).toContainText('Environment:');
    await expect(page.getByRole('heading', { level: 2, name: 'Virtualization' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Service management' })).toBeVisible();
    await expect(page.getByTestId('services-shown')).toHaveText('3 of 3 services');
    const link = page.getByRole('link', { name: /vCenter E2E-01/ });
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(link).toContainText('(opens in new tab)');
    await expect(page.getByText('Pinned test vCenter')).toBeVisible();
    await expect(page.getByText('vcenter-e2e-01.corp.example')).toBeVisible();
  });

  test('?q= pre-fills the filter, and the address follows what you type', async ({ page }) => {
    await page.route(URL, (r) => r.fulfill({ json: bigFile() }));
    await page.goto('/services?q=vcenter%2003');
    const box = page.getByLabel('Filter services');
    await expect(box).toHaveValue('vcenter 03');
    await expect(page.getByTestId('services-shown')).toHaveText('1 of 13 services');
    await expect(page.getByRole('link', { name: /vCenter 03/ })).toBeVisible();
    await box.fill('graf');
    await expect(page).toHaveURL(/\/services\?q=graf$/);
    await expect(page.getByTestId('services-shown')).toHaveText('1 of 13 services');
    await box.fill('zzz');
    await expect(page.getByText('No services match.')).toBeVisible();
    await box.fill('');
    await expect(page).toHaveURL(/\/services$/);
  });

  test('a client-side navigation to /services?q= updates the filter', async ({ page }) => {
    await page.route(URL, (r) => r.fulfill({ json: bigFile() }));
    await page.goto('/services');
    await expect(page.getByTestId('services-shown')).toHaveText('13 of 13 services');
    await page.evaluate(() => {
      window.history.pushState({}, '', '/services?q=vcenter%2003');
      window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
    });
    await expect(page.getByLabel('Filter services')).toHaveValue('vcenter 03');
    await expect(page.getByTestId('services-shown')).toHaveText('1 of 13 services');
    // Typing rewrites the address; navigating back to the first query still resets the filter.
    await page.getByLabel('Filter services').fill('graf');
    await expect(page).toHaveURL(/\/services\?q=graf$/);
    await page.evaluate(() => {
      window.history.pushState({}, '', '/services?q=vcenter%2003');
      window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
    });
    await expect(page.getByLabel('Filter services')).toHaveValue('vcenter 03');
  });

  test('tag buttons filter and toggle, and ?tag= pre-selects', async ({ page }) => {
    await page.route(URL, (r) => r.fulfill({ json: bigFile() }));
    await page.goto('/services');
    const odd = page.getByRole('button', { name: 'odd', exact: true });
    await expect(odd).toHaveAttribute('aria-pressed', 'false');
    await odd.click();
    await expect(odd).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('services-shown')).toHaveText('6 of 13 services');
    await expect(page).toHaveURL(/tag=odd/);
    await odd.click();
    await expect(page.getByTestId('services-shown')).toHaveText('13 of 13 services');
    await page.goto('/services?tag=odd');
    await expect(page.getByRole('button', { name: 'odd', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  test('a missing file says so and points to the deployment guide', async ({ page }) => {
    await page.route(URL, (r) => r.fulfill({ status: 404, body: 'Not found' }));
    await page.goto('/services');
    const none = page.getByTestId('services-none');
    await expect(none).toContainText('No services are configured for this environment.');
    await expect(none.getByRole('link', { name: /deployment guide/ })).toHaveAttribute(
      'href',
      /docs\/deployment\.md$/,
    );
  });

  test('an invalid file points to /about', async ({ page }) => {
    await page.route(URL, (r) => r.fulfill({ json: { schema: 'ai-agent.services/v9' } }));
    await page.goto('/services');
    await expect(page.getByTestId('services-bad')).toContainText('invalid');
    await expect(page.getByRole('link', { name: /About page/ })).toHaveAttribute(
      'href',
      /\/about$/,
    );
  });

  for (const width of [360, 768, 960]) {
    test(`no sideways scroll at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.route(URL, (r) => r.fulfill({ json: bigFile() }));
      await page.goto('/services');
      await expect(page.getByTestId('services-shown')).toBeVisible();
      const [scroll, inner] = await page.evaluate(() => [
        document.documentElement.scrollWidth,
        window.innerWidth,
      ]);
      expect(scroll).toBeLessThanOrEqual(inner!);
    });
  }

  test('it works with AI off', async ({ page }) => {
    await page.route('**/_env/ai-agent.env.json', (r) =>
      r.fulfill({ json: { schema: 'ai-agent.env/v1', ai: { enabled: false } } }),
    );
    await page.goto('/services');
    await expect(page.getByTestId('services-shown')).toHaveText('3 of 3 services');
  });
});
