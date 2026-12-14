import { expect, test, type Page } from '@playwright/test';
import { ask, openChat } from './helpers/resilience';

const RUNBOOK = '/docs/runbooks/vcenter/restart-vcenter-services';

async function prime(page: Page, path: string) {
  await page.goto(path);
  await page.evaluate(() => {
    localStorage.setItem('ai-agent@/:onboardingDismissed', '1');
    localStorage.removeItem('ai-agent@/:actor');
  });
  await page.reload();
}

/** The mail link's subject and body, decoded. */
async function mail(page: Page) {
  const href = (await page.getByRole('link', { name: 'Open in mail app' }).getAttribute('href'))!;
  const m = /^mailto:([^?]*)\?subject=([^&]*)&body=(.*)$/.exec(href)!;
  return {
    to: decodeURIComponent(m[1]!),
    subject: decodeURIComponent(m[2]!),
    body: decodeURIComponent(m[3]!),
    href,
  };
}

test.describe('report a problem (plan E2)', () => {
  test('on a runbook heading, with no run or incident: the report has page, anchor, kind, text, masked output, reporter and revision', async ({
    page,
  }) => {
    await prime(page, RUNBOOK);
    await page.getByRole('button', { name: 'Report a problem' }).click();
    const dialog = page.getByRole('dialog', { name: 'Report a problem' });
    await expect(dialog).toBeVisible();
    // No run or incident was started to get here.
    await expect(page.getByText(/^Notes go to/)).toHaveCount(0);

    await dialog.getByLabel('Section').selectOption({ label: 'Restart the vpxd service' });
    await dialog.getByRole('radio', { name: 'Outdated' }).check();
    await dialog.getByLabel(/^What's wrong/).fill('The service is called vmware-vpxd-svc now');
    await dialog.getByLabel('Output you saw').fill('error: unknown service\npassword=hunter2');
    await dialog.getByLabel('Your name').fill('Ben');
    await expect(dialog).toContainText('#restart-the-vpxd-service');

    const m = await mail(page);
    expect(m.to).toBe('docs-team@example.com');
    expect(m.subject).toBe('Docs outdated: Restart vCenter services - Restart the vpxd service');
    expect(m.body).toContain(`Link: http://localhost:3210${RUNBOOK}#restart-the-vpxd-service`);
    expect(m.body).toContain('Section: Restart the vpxd service');
    expect(m.body).toContain('Problem report: Outdated');
    expect(m.body).toContain("What's wrong:\nThe service is called vmware-vpxd-svc now");
    expect(m.body).toContain('error: unknown service');
    expect(m.body).not.toContain('hunter2');
    expect(m.body).toContain('password=****');
    expect(m.body).toContain('Reporter: Ben');
    expect(m.body).toMatch(/Revision: (rev [0-9a-f]{4,}|updated \d{4}-\d{2}-\d{2})/);
    expect(m.body).toContain(
      'Source file: examples/site/docs/runbooks/vcenter/restart-vcenter-services.md'.replace(
        'examples/site/',
        '',
      ),
    );
    expect(m.body).toContain(
      'Edit: https://github.com/pulkjr/docusaurus-plugin-ai-agent/edit/main/',
    );

    // Nothing was stored for this report.
    const keys = await page.evaluate(() => Object.keys(localStorage));
    expect(keys.filter((k) => /report/i.test(k))).toEqual([]);
  });

  test('an empty report is not sent: the error is shown and focus goes to the field', async ({
    page,
  }) => {
    await prime(page, RUNBOOK);
    await page.getByRole('button', { name: 'Report a problem' }).click();
    const dialog = page.getByRole('dialog', { name: 'Report a problem' });
    await dialog.getByRole('link', { name: 'Open in mail app' }).click();
    await expect(dialog.getByRole('alert')).toContainText('Say what is wrong');
    await expect(dialog.getByLabel(/^What's wrong/)).toBeFocused();
    await expect(dialog.getByLabel(/^What's wrong/)).toHaveAttribute('aria-invalid', 'true');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Copy report' }).click();
    await expect(dialog.getByRole('alert')).toBeVisible();
  });

  test('keyboard only: open, fill, send; focus returns to the control; Esc cancels', async ({
    page,
  }) => {
    await prime(page, RUNBOOK);
    const control = page.getByRole('button', { name: 'Report a problem' });
    await control.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Report a problem' });
    await expect(dialog).toBeVisible();
    // The main field has focus; type, then Tab on to the send link.
    await expect(dialog.getByLabel(/^What's wrong/)).toBeFocused();
    await page.keyboard.type('The restart order is wrong');
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('Tab');
      if (
        await dialog
          .getByRole('link', { name: 'Open in mail app' })
          .evaluate((el) => el === document.activeElement)
      )
        break;
    }
    await expect(dialog.getByRole('link', { name: 'Open in mail app' })).toBeFocused();
    // Tab stays inside the dialog.
    for (let i = 0; i < 6; i++) await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement?.closest('dialog'))).toBe(true);
    await dialog.getByRole('link', { name: 'Open in mail app' }).focus();
    await page.keyboard.press('Enter');
    await expect(dialog).toBeHidden();
    await expect(control).toBeFocused();
    await expect(
      page.getByRole('status').filter({ hasText: 'Report opened in your mail app' }),
    ).toBeAttached();

    await page.keyboard.press('Enter');
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(control).toBeFocused();
  });

  test('a heading in the address preselects that section', async ({ page }) => {
    await prime(page, `${RUNBOOK}#verify`);
    await page.getByRole('button', { name: 'Report a problem' }).click();
    await expect(page.getByLabel('Section')).toHaveValue('verify');
  });

  test('a malformed hash does not stop the dialog from opening', async ({ page }) => {
    await prime(page, `${RUNBOOK}#%E0%A4%A`);
    await page.getByRole('button', { name: 'Report a problem' }).click();
    await expect(page.getByRole('dialog', { name: 'Report a problem' })).toBeVisible();
    await expect(page.getByLabel('Section')).toHaveValue('');
  });

  test('"This answer was wrong" pre-fills the question, the answer and its sources', async ({
    page,
  }) => {
    await openChat(page);
    await ask(page, 'what is N+1');
    await expect(page.getByText('[Mock LLM]').first()).toBeVisible();
    const wrong = page.getByRole('button', { name: 'This answer was wrong' });
    await wrong.click();
    const dialog = page.getByRole('dialog', { name: 'This answer was wrong' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('radio', { name: 'Wrong' })).toBeChecked();
    await expect(dialog.getByLabel(/^What's wrong/)).toHaveValue('');
    const ctx = dialog.getByLabel('The answer you got (sent with the report)');
    await expect(ctx).toHaveValue(/The question:\nwhat is N\+1/);
    await expect(ctx).toHaveValue(/The answer:\n\*\*\[Mock LLM\]\*\* Top search hit/);
    await expect(ctx).toHaveValue(/Sources:\n- http:\/\/localhost:3210\/docs\//);
    await expect(ctx).toHaveValue(/Index version: \S+/);

    await dialog.getByLabel(/^What's wrong/).fill('N+1 means one spare host, not two');
    const m = await mail(page);
    expect(m.subject).toMatch(/^Docs wrong: /);
    expect(m.body).toContain('The question:\nwhat is N+1');
    expect(m.body).toContain('Sources:\n- http://localhost:3210/docs/');
    expect(m.body).toContain("What's wrong:\nN+1 means one spare host, not two");
    // The page is the first cited source.
    const source = /Sources:\n- (\S+)/.exec(m.body)![1]!;
    expect(m.body).toContain(`Link: ${source}`);

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(wrong).toBeFocused();
  });
});

test.describe('report a problem at 390px', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('adds nothing above the first command block', async ({ page }) => {
    await prime(page, RUNBOOK);
    const top = await page
      .locator('pre')
      .first()
      .evaluate((el) => el.getBoundingClientRect().top);
    expect(top).toBeLessThan(844);
    const control = page.getByRole('button', { name: 'Report a problem' });
    await expect(control).toHaveCount(1);
    // It is at the end of the article, after the last section.
    const after = await control.evaluate((el) => {
      const last = document.querySelector('.theme-doc-markdown')!.lastElementChild!;
      return Boolean(last.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
    });
    expect(after).toBe(true);
    await control.scrollIntoViewIfNeeded();
    await control.click();
    const dialog = page.getByRole('dialog', { name: 'Report a problem' });
    await expect(dialog).toBeVisible();
    const box = (await dialog.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
  });
});
