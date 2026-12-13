import { expect, test, type Page } from '@playwright/test';

/*
 * Plan A7: the whole e2e suite runs with the documented Content-Security-Policy
 * enforced (scripts/serve-build.mjs --csp, policy in scripts/csp.mjs). This spec
 * walks every surface the plugin adds and fails on any violation.
 */

function watchViolations(page: Page): string[] {
  const seen: string[] = [];
  page.on('console', (m) => {
    if (/Content Security Policy|Content-Security-Policy/i.test(m.text())) seen.push(m.text());
  });
  return seen;
}

async function reported(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __csp: string[] }).__csp ?? []);
}

test('every plugin surface works under the enforced CSP', async ({ page, request }) => {
  // The header is really there, not just in the docs.
  const res = await request.get('/');
  expect(res.headers()['content-security-policy']).toMatch(/script-src 'self' 'sha256-/);
  expect(res.headers()['content-security-policy']).toContain("frame-ancestors 'self'");

  const console = watchViolations(page);
  await page.addInitScript(() => {
    const w = window as unknown as { __csp: string[] };
    w.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) =>
      w.__csp.push(`${e.violatedDirective} ${e.blockedURI} ${e.sourceFile}:${e.lineNumber}`),
    );
    localStorage.setItem('ai-agent@/:onboardingDismissed', '1');
    localStorage.setItem('ai-agent@/:actor', 'Ana');
    localStorage.setItem('ai-agent@/:apiKey', 'test-key');
  });
  const violations: string[] = [];
  const visit = async (step: () => Promise<void>) => {
    await step();
    violations.push(...(await reported(page)));
  };

  await visit(async () => {
    await page.goto('/');
    const search = page.getByRole('combobox', { name: 'Search the docs' });
    await search.fill('vcenter');
    await expect(page.getByRole('listbox', { name: 'Search results' })).toBeVisible();
  });
  await visit(async () => {
    await page.goto('/search?q=vcenter');
    await expect(page.getByRole('link', { name: /vCenter/ }).first()).toBeVisible();
  });
  await visit(async () => {
    await page.goto('/docs/procedures/patch-esxi-host/prechecks');
    await page.getByRole('button', { name: 'Open docs agent' }).click();
    const box = page.getByLabel('Message the docs agent');
    await box.fill('what is N+1');
    await box.press('Enter');
    await expect(page.getByText('[Mock LLM]').first()).toBeVisible();
  });
  await visit(async () => {
    await page.goto('/chat');
    await expect(page.getByLabel('Message the docs agent')).toBeVisible();
  });
  await visit(async () => {
    await page.goto('/incident');
    await page.getByLabel('Title').fill('CSP walk');
    await page.getByRole('button', { name: 'Declare and start the timeline' }).click();
    await page.getByRole('tab', { name: /After-action report/ }).click();
    await page.getByRole('tab', { name: /Procedures/ }).click();
  });
  await visit(async () => {
    // The Procedures tab frames a page of this site.
    await page.goto('/docs/procedures/patch-esxi-host/prechecks');
    await page.getByRole('button', { name: /^Incident SEV2/ }).click();
    await page.getByRole('button', { name: /^Add this page to INC-/ }).click();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /^Incident SEV2/ }).click();
    await page.getByRole('link', { name: 'Procedures' }).click();
    await expect(
      page.frameLocator('iframe[title^="Procedure:"]').getByRole('heading').first(),
    ).toBeVisible();
  });
  await visit(async () => {
    await page.goto('/worklog');
    await page.goto('/about');
    await expect(page.getByTestId('ai-status')).toHaveText('On');
  });

  expect(violations).toEqual([]);
  expect(console).toEqual([]);
});
