import { expect, test, type Page, type Route } from '@playwright/test';

const STEP = '/docs/procedures/patch-esxi-host/prechecks';

async function setup(page: Page, path = '/incident') {
  await page.goto(path);
  await page.evaluate(() => {
    localStorage.setItem('ai-agent@/:onboardingDismissed', '1');
    localStorage.setItem('ai-agent@/:actor', 'Ana');
  });
  await page.reload();
  const skip = page.getByRole('button', { name: 'Continue without AI' });
  if (await skip.isVisible().catch(() => false)) await skip.click();
}

async function declare(page: Page, title: string) {
  await page.goto('/incident');
  await page.getByLabel('Title').fill(title);
  await page.getByRole('button', { name: 'Declare and start the timeline' }).click();
  await expect(page.getByRole('tab', { name: 'Timeline' })).toBeVisible();
}

/** Confirm when impact started and when it was detected (a new incident leaves both unconfirmed). */
async function confirmTimes(page: Page) {
  await page.getByRole('tab', { name: 'Timeline' }).click();
  const at = new Date(Date.now() - 20 * 60_000).toISOString().slice(0, 16).replace('T', ' ');
  for (const label of [/^Impact started/, /^Detected/]) {
    const field = page.getByLabel(label);
    await field.fill(at);
    await field.blur();
    await expect(field).toHaveValue(at);
  }
}

test.describe('closing an incident', () => {
  test('false positive: closed with a reason from the header, kept, left out of trends', async ({
    page,
  }) => {
    await setup(page);
    await declare(page, 'Disk alert on esx01');
    await page.getByRole('button', { name: 'Close as false positive…' }).click();
    await expect(page.getByRole('radio', { name: /False positive/ })).toBeChecked();
    const close = page.getByRole('button', { name: 'Close as false positive', exact: true });
    await expect(close).toBeDisabled();
    await expect(page.getByText('To close: 0 of 1 done')).toBeVisible();
    await page.getByLabel('Why it was a false positive').fill('Sensor fault, disks were fine');
    await expect(page.getByText('To close: 1 of 1 done')).toBeVisible();
    await close.click();
    await page.getByRole('button', { name: 'Yes, close it' }).click();
    await expect(page.getByText('Closed (false positive)').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Reopen' })).toBeVisible();

    await page.goto('/incident');
    const closed = page.locator('section', {
      has: page.getByRole('heading', { name: 'Closed', exact: true }),
    });
    await expect(closed.getByText('False positive', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: /Averages over/ })).toHaveCount(0);
  });

  test('review held elsewhere: resolved + link is enough, no draft or sign-off', async ({
    page,
  }) => {
    await setup(page);
    await declare(page, 'Storage latency');
    await page.getByRole('tab', { name: /After-action report/ }).click();
    await page.getByRole('radio', { name: /Review done elsewhere/ }).check();
    await expect(page.getByText('To close: 0 of 3 done')).toBeVisible();
    await expect(page.getByText('Confirm when impact started')).toBeVisible();
    await confirmTimes(page);
    await page.getByRole('tab', { name: /After-action report/ }).click();
    await expect(page.getByText('To close: 1 of 3 done')).toBeVisible();
    await page
      .locator('section', { has: page.locator('#aar-close') })
      .getByRole('button', { name: 'Mark resolved now' })
      .click();
    await page.getByLabel('Link to the review').fill('https://wiki.example.com/aar/42');
    await expect(page.getByText('To close: 3 of 3 done')).toBeVisible();
    await page.getByRole('button', { name: 'Close incident' }).click();
    await expect(page.getByText('Closed (review held elsewhere)').first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'https://wiki.example.com/aar/42' })).toBeVisible();
  });

  test('full review: the checklist shows every requirement with a way to get to it', async ({
    page,
  }) => {
    await setup(page);
    await declare(page, 'vCenter down');
    await page.getByRole('tab', { name: /After-action report/ }).click();
    await expect(page.getByText('To close: 2 of 8 done')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Close incident' })).toBeDisabled();
    // "Go to" for the impact switches to the timeline tab's impact field.
    const impactRow = page.getByRole('listitem').filter({ hasText: 'Describe the business' });
    await impactRow.getByRole('button', { name: 'Go to' }).click();
    await expect(page.getByRole('tab', { name: 'Timeline' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.getByLabel('Business / customer impact')).toBeVisible();
  });
});

test.describe('procedures in an incident', () => {
  test('pin a step, record output and an improvement inline, review it in the Procedures tab and AAR', async ({
    page,
  }) => {
    await setup(page);
    await declare(page, 'ESXi patch went wrong');

    await page.goto(STEP);
    // Pin from the navbar incident pill.
    await page.getByRole('button', { name: /^Incident SEV2/ }).click();
    await page.getByRole('button', { name: /^Add this page to INC-/ }).click();
    await expect(page.getByRole('button', { name: /Added to INC-/ })).toBeVisible();
    await page.keyboard.press('Escape');

    // Output under the code block, with the secret warning.
    await expect(page.getByText(/^Notes go to INC-/)).toBeVisible();
    // The add controls are hidden until the page's toggle is on (plan C5).
    await expect(page.getByRole('button', { name: 'Record output', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Show note controls' }).click();
    await page.getByRole('button', { name: 'Record output', exact: true }).first().click();
    const out = page.getByLabel('Record output', { exact: true });
    await out.fill('Name ConnectionState\nesx01 Connected\npassword=hunter2');
    await expect(page.getByRole('alert')).toContainText('password');
    await page.getByRole('button', { name: 'Mask it' }).click();
    await expect(out).toHaveValue(/password=\*\*\*\*/);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    const card = page.locator('[data-ai-agent-notes] li').filter({ hasText: 'esx01 Connected' });
    await expect(card).toBeVisible();
    await expect(card).not.toContainText('hunter2');

    // A page-level improvement.
    await page.getByRole('button', { name: 'Suggest an improvement' }).click();
    await page
      .getByPlaceholder('What should change in this procedure, and why?')
      .fill('Say what N+1 means for a 3-host cluster');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Say what N+1 means for a 3-host cluster')).toBeVisible();

    // Still there after a reload, under the same block.
    await page.reload();
    await expect(card).toBeVisible();

    // Procedures tab: the page in a frame without the site chrome, with its notes.
    await page.getByRole('button', { name: /^Incident SEV2/ }).click();
    await page.getByRole('link', { name: 'Procedures' }).click();
    await expect(page.getByRole('tab', { name: /Procedures/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(
      page.getByRole('navigation', { name: 'Procedures in this incident' }),
    ).toContainText('Pre-checks');
    const frame = page.frameLocator('iframe[title^="Procedure:"]');
    await expect(frame.getByText('esx01 Connected')).toBeVisible();
    await expect(frame.locator('.navbar')).toBeHidden();

    await page.getByRole('button', { name: 'Make follow-up action' }).click();
    await expect(page.getByRole('button', { name: 'Follow-up action added' })).toBeDisabled();

    // Email the owner (inherited from the procedure's front matter).
    await page.getByRole('button', { name: 'Email the process owner' }).click();
    await expect(page.getByRole('textbox', { name: 'To', exact: true })).toHaveValue(
      'vmware-team@example.com',
    );
    const mail = page.getByRole('link', { name: 'Open in mail app' });
    await expect(mail).toHaveAttribute('href', /^mailto:vmware-team%40example\.com\?subject=/);
    await page.getByRole('button', { name: 'Mark as sent' }).click();
    await expect(page.getByText(/sent to owner/).first()).toBeVisible();

    // The AAR lists them, and the output is in its appendix.
    await page.getByRole('tab', { name: /After-action report/ }).click();
    await expect(page.getByRole('heading', { name: 'Procedures used' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Action', exact: true })).toHaveValue(
      /Update procedure “Pre-checks”/,
    );
  });

  test('owner email for an included step names the source file, step link, reporter and masked output', async ({
    page,
  }) => {
    const COPY = '/docs/procedures/patch-esxi-host/enter-maintenance-mode';
    await setup(page);
    await declare(page, 'Host will not enter maintenance');
    await page.goto(COPY);
    await page.getByRole('button', { name: /^Incident SEV2/ }).click();
    await page.getByRole('button', { name: /^Add this page to INC-/ }).click();
    await expect(page.getByRole('button', { name: /Added to INC-/ })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Show note controls' }).click();
    await page.getByRole('button', { name: 'Record output', exact: true }).first().click();
    await page
      .getByLabel('Record output', { exact: true })
      .fill('Task failed: evacuation blocked\npassword=hunter2');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(
      page.locator('[data-ai-agent-notes] li').filter({ hasText: 'evacuation blocked' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Suggest an improvement' }).click();
    await page
      .getByPlaceholder('What should change in this procedure, and why?')
      .fill('Say what to do when DRS cannot evacuate');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Say what to do when DRS cannot evacuate')).toBeVisible();

    await page.getByRole('button', { name: /^Incident SEV2/ }).click();
    await page.getByRole('link', { name: 'Procedures' }).click();
    await page.getByRole('button', { name: 'Email the process owner' }).click();
    const body = page.getByRole('textbox', { name: 'Message' });
    await expect(body).toHaveValue(/Source file:/);
    const text = await body.inputValue();
    expect(text).toContain('Task failed: evacuation blocked');
    expect(text).not.toContain('hunter2');
    // The included original is named, not the generated copy.
    expect(text).toContain('Source file: docs/shared/enter-maintenance-mode.md');
    expect(text).not.toContain('docs/procedures/patch-esxi-host/enter-maintenance-mode.md');
    expect(text).toContain(`Step link: http://localhost:3210${COPY}`);
    expect(text).toContain('Reporter: Ana');
    const href = (await page.getByRole('link', { name: 'Open in mail app' }).getAttribute('href'))!;
    const decoded = decodeURIComponent(href);
    expect(decoded).toContain('Task failed: evacuation blocked');
    expect(decoded).not.toContain('hunter2');
  });

  test('owner email: a docs index that never loads is waited for, then the draft goes without it', async ({
    page,
  }) => {
    await page.clock.install({ time: new Date('2026-12-01T09:00:00Z') });
    await setup(page);
    await declare(page, 'Index stalls');
    await page.goto(STEP);
    await page.getByRole('button', { name: /^Incident SEV2/ }).click();
    await page.getByRole('button', { name: /^Add this page to INC-/ }).click();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Show note controls' }).click();
    await page.getByRole('button', { name: 'Suggest an improvement' }).click();
    await page
      .getByPlaceholder('What should change in this procedure, and why?')
      .fill('Name the cluster');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Name the cluster')).toBeVisible();

    // From here the index request hangs.
    await page.route('**/ai-agent/index.json', () => undefined);
    await page.goto('/incident');
    await page.getByRole('button', { name: /^Incident SEV2/ }).click();
    await page.getByRole('link', { name: 'Procedures' }).click();
    await page.getByRole('button', { name: 'Email the process owner' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Preparing the email' })).toBeVisible();
    await page.clock.fastForward(6000);
    await expect(
      page.getByRole('status').filter({ hasText: 'Docs index unavailable' }),
    ).toBeVisible();
    const body = await page.getByRole('textbox', { name: 'Message' }).inputValue();
    expect(body).toContain('Name the cluster');
    expect(body).not.toContain('Source file:');
    expect(body).not.toContain('Step link:');
  });

  for (const edited of [false, true])
    test(`owner email: an index that arrives after the wait ${edited ? 'offers a refresh when the text was edited' : 're-drafts an unedited email'}`, async ({
      page,
    }) => {
      await page.clock.install({ time: new Date('2026-12-01T09:00:00Z') });
      await setup(page);
      await declare(page, 'Index stalls');
      await page.goto(STEP);
      await page.getByRole('button', { name: /^Incident SEV2/ }).click();
      await page.getByRole('button', { name: /^Add this page to INC-/ }).click();
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Show note controls' }).click();
      await page.getByRole('button', { name: 'Suggest an improvement' }).click();
      await page
        .getByPlaceholder('What should change in this procedure, and why?')
        .fill('Name the cluster');
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(page.getByText('Name the cluster')).toBeVisible();

      // From here the index request hangs.
      const held: Route[] = [];
      await page.route('**/ai-agent/index.json', (r) => void held.push(r));
      await page.goto('/incident');
      await page.getByRole('button', { name: /^Incident SEV2/ }).click();
      await page.getByRole('link', { name: 'Procedures' }).click();
      await page.getByRole('button', { name: 'Email the process owner' }).click();
      await expect(
        page.getByRole('status').filter({ hasText: 'Preparing the email' }),
      ).toBeVisible();
      await page.clock.fastForward(6000);
      await expect(
        page.getByRole('status').filter({ hasText: 'Docs index unavailable' }),
      ).toBeVisible();
      const message = page.getByRole('textbox', { name: 'Message' });
      expect(await message.inputValue()).not.toContain('Source file:');
      await expect.poll(() => held.length).toBeGreaterThan(0);
      if (edited) await message.fill('My own words');
      if (edited) await expect(message).toHaveValue('My own words');
      for (const r of held) await r.continue();
      if (edited) {
        await page.getByRole('button', { name: 'Refresh draft' }).click();
      }
      await expect(message).toHaveValue(/Source file:/);
      await expect(page.getByText('Docs index unavailable')).toHaveCount(0);
    });

  test('without an incident, notes go to the work log run and its ADO export', async ({ page }) => {
    await setup(page, STEP);
    await expect(page.getByText('Notes go to the work log')).toBeVisible();
    await page.getByRole('button', { name: 'Show note controls' }).click();
    await page.getByRole('button', { name: 'Suggest an improvement' }).click();
    await page
      .getByPlaceholder('What should change in this procedure, and why?')
      .fill('Add the vSAN health check');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Add the vSAN health check')).toBeVisible();

    await page.getByRole('button', { name: /^Steps of Patch an ESXi host/ }).click();
    const panel = page.getByRole('dialog', { name: /^Steps of Patch an ESXi host/ });
    await panel.getByLabel(/^Step 1 done/).check({ force: true });

    await page.goto('/worklog');
    await expect(page.getByText('Add the vSAN health check')).toBeVisible();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export for ADO' }).click(),
    ]);
    const data = JSON.parse(
      Buffer.concat(await (await download.createReadStream()).toArray()).toString('utf8'),
    );
    expect(data.unassigned[0].notes).toEqual([
      expect.objectContaining({ kind: 'improvement', text: 'Add the vSAN health check', step: 1 }),
    ]);
  });
});
