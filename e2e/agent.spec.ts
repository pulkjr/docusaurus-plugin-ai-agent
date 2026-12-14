import { expect, test, type Page } from '@playwright/test';

const MOCK = 'http://localhost:4010';

/** Onboarding is on demand (plan C3): open the key dialog from the empty agent panel. */
async function saveKey(page: Page, key: string) {
  const empty = page.getByRole('button', { name: 'Add your API key to enable the agent' });
  if (!(await page.getByRole('dialog', { name: 'Enable the docs agent' }).isVisible())) {
    await page.getByRole('button', { name: 'Open docs agent' }).click();
    await empty.click();
  }
  const dialog = page.getByRole('dialog', { name: /API key|Enable the docs agent/ });
  await dialog.getByLabel('API key').fill(key);
  await dialog.getByRole('button', { name: 'Save key' }).click();
}

test.describe('search (no API key)', () => {
  test('navbar search returns keyword results and links to the full search page', async ({
    page,
  }) => {
    await page.goto('/');
    const input = page.getByRole('combobox', { name: 'Search the docs' });
    // Wait for hydration (the hotkey listener is attached then).
    await expect(page.getByRole('button', { name: 'Open docs agent' })).toBeVisible();
    await expect(async () => {
      await page.keyboard.press('Control+k');
      await expect(input).toBeFocused({ timeout: 500 });
    }).toPass();
    await input.fill('vpxd');
    const list = page.getByRole('listbox', { name: 'Search results' });
    await expect(list.getByRole('option', { name: /Restart vCenter services/ })).toBeVisible();
    await expect(list.getByRole('option', { name: /Ask the agent/ })).toBeVisible();
    await input.press('Shift+Enter');
    await expect(page).toHaveURL(/\/search\?q=vpxd/);
    await expect(
      page.getByRole('link', { name: 'Restart vCenter services' }).first(),
    ).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'found' })).toContainText('found');
  });

  test('Enter opens the top result when no key is saved', async ({ page }) => {
    await page.goto('/');
    const input = page.getByRole('combobox', { name: 'Search the docs' });
    await input.fill('datastore full');
    await expect(page.getByRole('option', { name: /Datastore full/ })).toBeVisible();
    await input.press('Enter');
    await expect(page).toHaveURL(/\/docs\/runbooks\/storage\/datastore-full/);
  });

  test('search fills the navbar width', async ({ page }) => {
    await page.goto('/');
    const box = await page.locator('.ai-agent-search').boundingBox();
    const nav = await page.locator('nav.navbar').boundingBox();
    expect(box!.width).toBeGreaterThan(nav!.width * 0.4);
  });
});

test.describe('onboarding and key handling', () => {
  test('ask the agent: tool call, grounded answer with citation', async ({ page }) => {
    await page.goto('/docs/runbooks/vcenter/restart-vcenter-services');
    await saveKey(page, 'test-key');
    await expect(page.getByRole('dialog', { name: 'Enable the docs agent' })).toBeHidden();
    // Key persists across reloads (no expiry).
    await page.reload();
    await expect(page.getByRole('dialog')).toBeHidden();

    await page.getByRole('button', { name: 'Open docs agent' }).click();
    const panel = page.getByRole('dialog', { name: 'Docs agent' });
    await panel.getByLabel('Message the docs agent').fill('how do I restart vpxd');
    await panel.getByLabel('Message the docs agent').press('Enter');
    await expect(panel.getByLabel('Agent activity')).toContainText('Searching docs');
    await expect(panel.getByRole('link', { name: /Restart vCenter services/ })).toBeVisible();

    const reqs = await (await page.request.get(`${MOCK}/__mock/requests`)).json();
    const system = reqs.at(-1).messages[0].content as string;
    expect(system).toContain('URL: /docs/runbooks/vcenter/restart-vcenter-services');
  });

  test('locked key: banner, key kept, retry after unlock uses the same key', async ({ page }) => {
    const key = `locked-${Date.now()}`;
    await page.goto('/');
    await saveKey(page, key);
    await expect(page.getByText(/currently locked/)).toBeVisible();
    await page
      .getByRole('dialog', { name: /Manage your API key/ })
      .getByRole('button', { name: 'Close' })
      .click();

    // saveKey left the agent panel open.
    const panel = page.getByRole('dialog', { name: 'Docs agent' });
    await panel.getByLabel('Message the docs agent').fill('datastore full');
    await panel.getByLabel('Message the docs agent').press('Enter');
    const banner = panel.getByRole('alert');
    await expect(banner).toContainText('Your API key is locked');
    expect(await page.evaluate(() => localStorage.getItem('ai-agent@/:apiKey'))).toBe(key);

    await page.request.post(`${MOCK}/__mock/unlock?key=${key}`);
    await banner.getByRole('button', { name: 'Retry' }).click();
    await expect(panel.getByRole('link', { name: /Datastore full/ })).toBeVisible();
    await expect(panel.getByRole('alert')).toBeHidden();
  });
});

test.describe('chat page, skills and procedures', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => localStorage.setItem('ai-agent@/:apiKey', 'test-key'));
  });

  test('model picker lists /models and the chosen model is used', async ({ page }) => {
    await page.goto('/chat');
    const select = page.getByLabel('Model');
    await expect(select.locator('option')).toHaveCount(2);
    await select.selectOption('mock-gpt-mini');
    await page.getByLabel('Message the docs agent').fill('maintenance mode');
    const reqPromise = page.waitForRequest((r) => r.url().endsWith('/chat/completions'));
    await page.getByLabel('Message the docs agent').press('Enter');
    expect((await reqPromise).postDataJSON().model).toBe('mock-gpt-mini');
  });

  test('slash menu lists skills; quick actions depend on context', async ({ page }) => {
    await page.goto('/docs/procedures/patch-esxi-host/enter-maintenance-mode');
    await page.getByRole('button', { name: 'Open docs agent' }).click();
    const panel = page.getByRole('dialog', { name: 'Docs agent' });
    await panel.getByLabel('Message the docs agent').fill('/');
    const menu = panel.getByRole('listbox', { name: 'Skills' });
    await expect(menu).toContainText('/triage <symptom>');
    await expect(menu).toContainText('/rollback');
    await expect(panel.getByRole('group', { name: 'Quick actions' })).toContainText(
      'Walk me through this procedure',
    );

    // Procedure tracker knows the step position (copied shared step = step 2 of 4).
    await expect(panel.getByText('Step 2 of 4')).toBeVisible();

    await panel.getByLabel('Message the docs agent').fill('/triage vcenter is down');
    const reqPromise = page.waitForRequest((r) => r.url().endsWith('/chat/completions'));
    await panel.getByLabel('Message the docs agent').press('Enter');
    const body = (await reqPromise).postDataJSON();
    expect(body.messages[0].content).toContain('Symptom reported: "vcenter is down"');
  });

  test('/clear resets the conversation without calling the LLM', async ({ page }) => {
    await page.goto('/chat');
    const box = page.getByLabel('Message the docs agent');
    await box.fill('maintenance mode');
    await box.press('Enter');
    await expect(page.getByText('[Mock LLM]').first()).toBeVisible();

    let calls = 0;
    page.on('request', (r) => {
      if (r.url().endsWith('/chat/completions')) calls++;
    });
    await box.fill('/cl');
    await expect(page.getByRole('listbox', { name: 'Skills' })).toContainText('/clear');
    await box.fill('/clear');
    await box.press('Enter');
    await expect(page.getByText(/Ask a question about this page/)).toBeVisible();
    await expect(page.getByText('[Mock LLM]')).toHaveCount(0);
    await expect(box).toHaveValue('');
    expect(calls).toBe(0);
  });

  test('/next opens the next step page and asks about that step', async ({ page }) => {
    await page.goto('/docs/procedures/patch-esxi-host/prechecks');
    await page.getByRole('button', { name: 'Open docs agent' }).click();
    const panel = page.getByRole('dialog', { name: 'Docs agent' });
    await expect(panel.getByText('Step 1 of 4')).toBeVisible();

    const reqPromise = page.waitForRequest((r) => r.url().endsWith('/chat/completions'));
    await panel.getByLabel('Message the docs agent').fill('/next');
    await panel.getByLabel('Message the docs agent').press('Enter');
    await expect(page).toHaveURL(/\/patch-esxi-host\/enter-maintenance-mode$/);
    const system = (await reqPromise).postDataJSON().messages[0].content as string;
    expect(system).toContain('URL: /docs/procedures/patch-esxi-host/enter-maintenance-mode');
    expect(system).toContain('finished step 1');
    expect(system).toContain('opened step 2 of 4');
    // The panel stays open on the new page, showing the new position.
    await expect(panel.getByText('Step 2 of 4')).toBeVisible();
  });

  test('a /next queued behind a running answer still opens the next step', async ({ page }) => {
    // Hold the first answer so a run is active while /next is queued.
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let calls = 0;
    await page.route('**/chat/completions', async (route) => {
      if (calls++ === 0) await gate;
      await route.continue();
    });
    await page.goto('/docs/procedures/patch-esxi-host/prechecks');
    await page.getByRole('button', { name: 'Open docs agent' }).click();
    const panel = page.getByRole('dialog', { name: 'Docs agent' });
    const box = panel.getByLabel('Message the docs agent');
    await box.fill('what is N+1');
    await box.press('Enter');
    await expect.poll(() => calls).toBe(1);
    await box.fill('/next');
    await box.press('Enter');
    await expect(panel.getByTestId('queued-question')).toContainText('/next');
    await expect(page).toHaveURL(/\/patch-esxi-host\/prechecks$/);

    release();
    await expect(page).toHaveURL(/\/patch-esxi-host\/enter-maintenance-mode$/);
    await expect(panel.getByText('Step 2 of 4')).toBeVisible();
    await expect.poll(() => calls).toBeGreaterThanOrEqual(2);
  });

  test('a queued /next does not move a user who has since gone to another page', async ({
    page,
  }) => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let calls = 0;
    await page.route('**/chat/completions', async (route) => {
      if (calls++ === 0) await gate;
      await route.continue();
    });
    await page.goto('/docs/procedures/patch-esxi-host/prechecks');
    await page.getByRole('button', { name: 'Open docs agent' }).click();
    const panel = page.getByRole('dialog', { name: 'Docs agent' });
    const box = panel.getByLabel('Message the docs agent');
    await box.fill('what is N+1');
    await box.press('Enter');
    await expect.poll(() => calls).toBe(1);
    await box.fill('/next');
    await box.press('Enter');
    await expect(panel.getByTestId('queued-question')).toBeVisible();

    // Client-side navigation to another page while the answer is still running.
    await page.locator('a[href$="/docs/intro"]').first().dispatchEvent('click');
    await expect(page).toHaveURL(/\/docs\/intro$/);
    release();
    await expect.poll(() => calls).toBeGreaterThanOrEqual(2);
    await expect(panel.getByTestId('queued-question')).toHaveCount(0);
    await expect(page).toHaveURL(/\/docs\/intro$/);
  });
});

test.describe('multiple chats', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => localStorage.setItem('ai-agent@/:apiKey', 'test-key'));
  });

  test('switch to an outage chat and back to the procedure step', async ({ page }) => {
    // Working through a procedure…
    await page.goto('/docs/procedures/patch-esxi-host/enter-maintenance-mode');
    await page.getByRole('button', { name: 'Open docs agent' }).click();
    const panel = page.getByRole('dialog', { name: 'Docs agent' });
    const box = panel.getByLabel('Message the docs agent');
    await box.fill('how long does maintenance mode take');
    await box.press('Enter');
    await expect(panel.getByText('[Mock LLM]').first()).toBeVisible();

    // …pulled into an outage: new named chat, different page.
    await box.fill('/new Outage: vCenter down');
    await box.press('Enter');
    await expect(
      panel.getByRole('button', { name: /Current chat: Outage: vCenter down/ }),
    ).toBeVisible();
    await page.goto('/docs/runbooks/vcenter/restart-vcenter-services');
    await page.getByRole('button', { name: 'Open docs agent' }).click();
    await box.fill('vpxd will not start');
    await box.press('Enter');
    await expect(panel.getByText('[Mock LLM]').first()).toBeVisible();

    // Chats survive a reload; the tab keeps its active chat.
    await page.reload();
    await page.getByRole('button', { name: 'Open docs agent' }).click();
    await expect(
      panel.getByRole('button', { name: /Current chat: Outage: vCenter down/ }),
    ).toBeVisible();

    // Switch back: the procedure chat remembers the step and offers to return.
    await panel.getByRole('button', { name: /Switch chat/ }).click();
    const list = panel.getByRole('group', { name: 'Your chats' });
    await expect(list.getByRole('button', { name: /Outage: vCenter down/ })).toBeVisible();
    await list
      .getByRole('button', {
        name: /how long does maintenance mode take.*Step 2 of 4 in Patch an ESXi host/,
      })
      .click();
    const resume = panel.getByRole('note', { name: 'Where this chat left off' });
    await expect(resume).toContainText('You were on step 2 of 4 in Patch an ESXi host');
    await resume.getByRole('link', { name: 'Go to step 2' }).click();
    await expect(page).toHaveURL(/\/patch-esxi-host\/enter-maintenance-mode$/);
    await expect(resume).toBeHidden();
    await expect(
      panel.locator('[data-role="user"]').getByText('how long does maintenance mode take'),
    ).toBeVisible();
  });

  test('chat page: rename and delete chats; asks keep the chat place as context', async ({
    page,
  }) => {
    await page.goto('/docs/procedures/patch-esxi-host/prechecks');
    await page.getByRole('button', { name: 'Open docs agent' }).click();
    const box = page.getByLabel('Message the docs agent');
    await box.fill('what is N+1');
    await box.press('Enter');
    await expect(page.getByText('[Mock LLM]').first()).toBeVisible();

    await page.goto('/chat');
    const sidebar = page.getByRole('complementary', { name: 'Your chats' });
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('what is N+1');
    await expect(page.getByRole('note', { name: 'Where this chat left off' })).toContainText(
      'step 1 of 4',
    );

    // Asking from /chat still uses the procedure step as context.
    const reqPromise = page.waitForRequest((r) => r.url().endsWith('/chat/completions'));
    await box.fill('and after that?');
    await box.press('Enter');
    const system = (await reqPromise).postDataJSON().messages[0].content as string;
    expect(system).toContain('URL: /docs/procedures/patch-esxi-host/prechecks');

    await sidebar.getByRole('button', { name: 'Rename “what is N+1”' }).click();
    await sidebar.getByLabel('Chat name').fill('ESXi patching, host 7');
    await sidebar.getByLabel('Chat name').press('Enter');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('ESXi patching, host 7');

    await sidebar.getByRole('button', { name: 'Delete “ESXi patching, host 7”' }).click();
    await sidebar.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('New chat');
    expect(
      await page.evaluate(() =>
        Object.keys(localStorage).filter((k) => k.startsWith('ai-agent@/:chat:')),
      ),
    ).toEqual([]);
  });
});

test.describe('work log', () => {
  test('ties a run to a work item and exports the day for ADO', async ({ page }) => {
    await page.goto('/docs/procedures/patch-esxi-host/');
    await page.getByRole('button', { name: /^Steps of Patch an ESXi host/ }).click();
    const panel = page.getByRole('dialog', { name: /^Steps of Patch an ESXi host/ });
    await panel.getByLabel('Working on').fill('Prod Boston VMware cluster');
    await panel.getByLabel('Working on').press('Enter');
    const item = panel.getByLabel('Work item');
    await item.fill('not an id');
    await item.press('Enter');
    await expect(panel.getByRole('alert')).toHaveText('Not a work item ID.');
    await item.fill('AB#12345');
    await item.press('Enter');
    await expect(item).toHaveValue('#12345');
    await panel.getByLabel(/^Step 1 done/).check({ force: true });

    await page.goto('/worklog');
    await expect(page.getByLabel(/Work item for Prod Boston VMware cluster/)).toHaveValue('#12345');
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export for ADO' }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^worklog-ado-\d{4}-\d{2}-\d{2}\.json$/);
    const data = JSON.parse(
      Buffer.concat(await (await download.createReadStream()).toArray()).toString('utf8'),
    );
    expect(data.schema).toBe('ai-agent.worklog.ado/v1');
    expect(data.workItems).toHaveLength(1);
    expect(data.workItems[0].id).toBe(12345);
    expect(data.workItems[0].closed).toBe(false);
    expect(data.workItems[0].runs[0].label).toBe('Prod Boston VMware cluster');
    expect(data.workItems[0].commentHtml).toContain('Step 1.');
    expect(data.unassigned).toEqual([]);
    await expect(page.getByText(/^Exported \d/)).toBeVisible();
  });
});

test.describe('incident mode', () => {
  test('triage → declare → timeline → after-action report → close', async ({ page }) => {
    await page.goto('/docs/runbooks/vcenter/restart-vcenter-services');
    await page.evaluate(() => {
      localStorage.setItem('ai-agent@/:apiKey', 'test-key');
      localStorage.setItem('ai-agent@/:actor', 'Ana');
    });
    await page.reload();

    // Triage in the agent panel, then accept the offer to declare an incident.
    await page.getByRole('button', { name: 'Open docs agent' }).click();
    const panel = page.getByRole('dialog', { name: 'Docs agent' });
    const box = panel.getByLabel('Message the docs agent');
    await box.fill('/triage vcenter is down');
    await box.press('Enter');
    await expect(panel.getByText('[Mock LLM]').first()).toBeVisible();
    await panel.getByRole('button', { name: 'Declare incident' }).click();

    // Incident mode: navbar clock, note box in the chat, /note command.
    const clock = page.getByRole('button', {
      name: /^Incident SEV2 [\d:]+ ?, Active: vcenter is down/,
    });
    await expect(clock).toBeVisible();
    await panel.getByLabel('Log a note to the incident timeline').fill('t: vpxd stopped on vc01');
    await panel.getByRole('button', { name: 'Log', exact: true }).click();
    await expect(panel.getByRole('status').filter({ hasText: 'Logged as' })).toContainText(
      'Logged as Triage',
    );
    await box.fill('/note m: restarted vpxd');
    await box.press('Enter');
    await expect(panel).toContainText('Logged to the incident timeline as Mitigation');

    await box.fill('/escalate vendor VMware support');
    await box.press('Enter');
    await expect(panel).toContainText('Escalation to VMware support (vendor support) logged');
    await expect(panel.getByRole('region', { name: 'Incident' })).toContainText(
      'Waiting on VMware support',
    );

    // A follow-up question in the linked chat sees the incident and is kept in the record.
    await box.fill('what next');
    await box.press('Enter');
    await expect(panel.getByText('[Mock LLM]').nth(1)).toBeVisible();
    const reqs = await (await page.request.get(`${MOCK}/__mock/requests`)).json();
    const last = reqs.at(-1) ?? reqs[reqs.length - 1];
    expect(last.messages[0].content).toContain('INCIDENT MODE');
    expect(last.messages[0].content).toContain('vpxd stopped on vc01');

    // Opening a runbook is logged once.
    await page.goto('/docs/runbooks/storage/datastore-full');
    await clock.click();
    await page.getByRole('link', { name: 'Open incident' }).click();
    await expect(page.getByRole('heading', { name: /Timeline/ })).toBeVisible();
    const timeline = page.locator('ol').filter({ hasText: 'vpxd stopped on vc01' });
    await expect(timeline).toContainText('restarted vpxd');
    await expect(timeline).toContainText('what next');
    await page.getByLabel('Pages opened').check();
    await expect(timeline).toContainText('Opened page: Datastore full');

    // Escalations: vendor case from the chat gets its case number, is engaged and released;
    // a second one to the next tier is logged from the header button.
    const esc = page.getByRole('region', { name: /Escalations/ });
    await expect(esc).toContainText('VMware support');
    await esc.getByLabel('Reference for VMware support').fill('2412-0099');
    await esc.getByLabel('Reference for VMware support').press('Enter');
    await esc.getByRole('button', { name: 'Engaged now' }).click();
    await expect(esc).toContainText('Engaged');
    await page.getByRole('button', { name: 'Escalate', exact: true }).click();
    const form = page.getByRole('form', { name: 'Escalate' });
    await form.getByLabel('To').selectOption('tier');
    await form.getByLabel('Who').fill('Storage tier 3');
    await form.getByLabel('Why / what was asked').fill('Datastore latency spikes');
    await form.getByRole('button', { name: 'Log escalation' }).click();
    await expect(esc).toContainText('2 open');
    await expect(timeline).toContainText('Escalated to Storage tier 3 (next support tier)');
    await expect(timeline).toContainText('reference 2412-0099 recorded');
    for (const who of ['Storage tier 3', 'VMware support']) {
      const item = esc.getByRole('listitem').filter({ hasText: who });
      await item.getByRole('button', { name: 'Release…' }).click();
      await item.getByLabel(`Outcome of escalation to ${who}`).fill('No longer needed');
      await item.getByRole('button', { name: 'Release', exact: true }).click();
    }
    await expect(esc).not.toContainText('open)');

    // Backfilled note with attached output.
    await page.getByRole('radio', { name: 'Detection' }).click();
    await page.getByLabel('Timeline note').fill('Alert fired');
    await page.getByLabel('Happened at (UTC)').fill('00:00');
    await page.getByRole('button', { name: 'Attach output' }).click();
    await page.getByLabel('Attached output').fill('ALERT vc01 health red');
    await page.getByRole('button', { name: 'Log detection' }).click();
    await expect(timeline).toContainText('ALERT vc01 health red');

    await page.getByRole('button', { name: 'Mark resolved now' }).click();
    await expect(page.getByText('Resolved, review pending').first()).toBeVisible();
    const impact = page.getByRole('textbox', { name: 'Business / customer impact' });
    await impact.fill('Admins could not manage VMs in Boston');
    await impact.blur();
    // A declared incident leaves impact start and detected unconfirmed; closing needs both (plan D1).
    const when = new Date(Date.now() - 20 * 60_000).toISOString().slice(0, 16).replace('T', ' ');
    for (const label of [/^Impact started/, /^Detected/]) {
      const field = page.getByLabel(label);
      await field.fill(when);
      await field.blur();
    }

    // A full-review close also needs the ITSM incident reference and the change answer (plan D5).
    await page.getByLabel('ITSM incident', { exact: true }).fill('INC0099001');
    await page.getByLabel('ITSM incident', { exact: true }).blur();
    await page.getByRole('radio', { name: 'No', exact: true }).check();

    // After-action report: AI draft, suggested actions, sign-off, close.
    const screen = page.locator('[data-incident-screen]');
    await page.getByRole('tab', { name: /After-action report/ }).click();
    await expect(screen.getByText('Time to resolve (TTR)')).toBeVisible();
    await page.getByRole('button', { name: 'Draft with AI' }).click();
    await expect(screen.getByText('TBD: summarise the incident')).toBeVisible();
    const draftReq = (await (await page.request.get(`${MOCK}/__mock/requests`)).json()).at(-1);
    expect(draftReq.messages[1].content).toContain('vpxd stopped on vc01');
    expect(draftReq.tools).toBeUndefined();

    await page.getByRole('button', { name: 'Add them as tracked actions' }).click();
    await page.getByLabel('Owner').fill('Bo');
    await page.getByLabel('Owner').blur();
    await page.getByLabel('Due date').fill('2027-01-15');
    // Ana generated the draft, so signing it off herself needs a reason (plan D4).
    await page
      .getByLabel('Reason for signing off this review yourself')
      .fill('Sole responder tonight');
    await page.getByRole('button', { name: /sign off as Ana/ }).click();
    await expect(screen.getByText(/Reviewed by Ana/)).toBeVisible();

    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download markdown' }).click();
    const md = await (await (await download).createReadStream()).toArray();
    const text = Buffer.concat(md).toString('utf8');
    expect(text).toContain('# After-action report: vcenter is down');
    expect(text).toContain('Admins could not manage VMs in Boston');
    expect(text).toContain('Review the runbooks used during this incident');
    expect(text).toMatch(
      /\| \d\d:\d\d:\d\dZ † recorded [\d: -]+Z \| Detection \| Ana \| Alert fired \|/,
    );
    expect(text).toContain('## Escalations');
    expect(text).toMatch(/\| VMware support \| Vendor support \| 2412-0099 \|/);

    await page.getByRole('button', { name: 'Close incident' }).click();
    await expect(
      page.locator('[data-incident-screen]').getByText(/^Closed .* by Ana\.$/),
    ).toBeVisible();
    await expect(clock).toBeHidden();

    // Print shows only the report.
    await page.emulateMedia({ media: 'print' });
    await expect(
      page.locator('article').getByRole('heading', { name: /After-action report/ }),
    ).toBeVisible();
    await expect(page.getByRole('tab', { name: /Timeline/ })).toBeHidden();
  });

  test('team tab: coach, briefed SME and comms lead answer from the incident', async ({ page }) => {
    await page.goto('/incident');
    await page.evaluate(() => {
      localStorage.setItem('ai-agent@/:apiKey', 'test-key');
      localStorage.setItem('ai-agent@/:actor', 'Ana');
    });
    await page.reload();
    await page.getByLabel('Title').fill('Datastore offline');
    await page.getByRole('button', { name: 'Declare and start the timeline' }).click();
    await expect(page.getByRole('tab', { name: 'Timeline' })).toBeVisible();

    // "Ask the team" is a tab of the incident page; the SME gets briefed when it opens.
    await page.getByRole('tab', { name: 'Ask the team' }).click();
    await expect(page).toHaveURL(/tab=team/);
    const team = page.getByRole('navigation', { name: 'Incident team' });
    await expect(team.getByRole('button', { name: /Incident coach/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(team.getByRole('button', { name: /Mock storage SME/ })).toBeVisible();
    await page.getByRole('button', { name: 'What is missing from our timeline?' }).click();
    const convo = page.getByRole('list', { name: 'Conversation with Incident coach' });
    await expect(convo).toContainText('Top search hit');
    const reqs = await (await page.request.get(`${MOCK}/__mock/requests`)).json();
    const sys = reqs.at(-1).messages[0].content as string;
    expect(sys).toContain('incident coach');
    expect(sys).toContain('Datastore offline');
    expect(sys).toContain('Mock storage SME');

    // The SME carries its brief; /note in its box logs to the timeline.
    await team.getByRole('button', { name: /Mock storage SME/ }).click();
    await expect(page).toHaveURL(/p=sme/);
    await expect(page.getByRole('heading', { name: 'Mock storage SME' })).toBeVisible();
    await page.getByText(/Specialist brief/).click();
    await expect(page.getByRole('textbox', { name: 'Brief', exact: true })).toHaveValue(
      /storage specialist/,
    );
    await page.getByLabel('Ask the Mock storage SME').fill('/note t: paths dead on esx01');
    await page.getByLabel('Ask the Mock storage SME').press('Enter');
    await expect(
      page.getByRole('status').filter({ hasText: 'Logged to the timeline' }),
    ).toContainText('Logged to the timeline as Triage');

    // The header shortcut asks the comms lead and switches to its conversation.
    await page.getByRole('button', { name: 'Draft status update' }).click();
    await expect(page.getByRole('list', { name: 'Conversation with Comms lead' })).toContainText(
      'Status update',
    );

    // The timeline tab still shows everything, and the team keeps its place on return.
    await page.getByRole('tab', { name: 'Timeline' }).click();
    const timeline = page.locator('ol').filter({ hasText: 'paths dead on esx01' });
    await expect(timeline).toContainText('asked the Incident coach');
    await expect(timeline).toContainText('asked the Comms lead');
    await page.getByRole('tab', { name: 'Ask the team' }).click();
    await expect(page.getByRole('heading', { name: 'Comms lead' })).toBeVisible();
  });

  test('milestones: the pill flashes when due, the dropdown and tab track them', async ({
    page,
  }) => {
    await page.clock.install({ time: new Date('2026-12-12T14:00:00Z') });
    await page.goto('/incident');
    await page.evaluate(() => localStorage.setItem('ai-agent@/:actor', 'Ana'));
    await page.reload();
    await page.getByLabel('Title').fill('Array failover');
    await page.getByRole('button', { name: 'Declare and start the timeline' }).click();
    await expect(page.getByRole('tab', { name: 'Timeline' })).toBeVisible();

    // SEV2: status update every hour; due soon 10 min before.
    const pill = page.getByRole('button', {
      name: /^Incident SEV2 [\d:]+ ?, Active: Array failover/,
    });
    await expect(pill).not.toHaveAttribute('data-attention');
    await page.clock.fastForward('51:00');
    await expect(pill).toHaveAttribute('data-attention', 'due');
    await pill.click();
    const menu = page.getByRole('dialog', { name: /milestones/ });
    const item = menu.getByRole('listitem').filter({ hasText: 'Status update' });
    await expect(item).toContainText('Due soon');
    // A comms milestone is done with the text that was sent (plan D2).
    await item.getByRole('button', { name: 'Mark done' }).click();
    await item.getByRole('button', { name: 'Mark done' }).click();
    await expect(item.getByRole('alert')).toContainText('Attach the sent text');
    await item
      .getByLabel('Sent text for Status update')
      .fill('Posted: array failover, next update 15:00Z');
    await item.getByRole('button', { name: 'Mark done' }).click();
    await expect(menu).toContainText('No milestones due right now.');
    await expect(pill).not.toHaveAttribute('data-attention');
    await page.keyboard.press('Escape');

    // Next one is an hour after that; let it go overdue (management escalation is due too).
    await page.clock.fastForward(65 * 60_000);
    await expect(pill).toHaveAttribute('data-attention', 'overdue');
    await expect.poll(() => page.title()).toMatch(/^\(!1\) /);
    await expect(page.getByRole('tab', { name: /Milestones/ })).toContainText('1 overdue');

    // A comms note on the timeline counts as the update (late).
    await page.getByRole('radio', { name: 'Comms' }).click();
    await page.getByLabel('Timeline note').fill('Posted update to #storage-ops');
    await page.getByRole('button', { name: 'Log comms' }).click();
    await expect.poll(() => page.title()).not.toMatch(/^\(!/);

    await page.getByRole('tab', { name: /Milestones/ }).click();
    await expect(page).toHaveURL(/tab=milestones/);
    const history = page.getByRole('region', { name: 'History' });
    await expect(history.getByRole('row').filter({ hasText: 'Status update #1' })).toContainText(
      'On time',
    );
    await expect(history.getByRole('row').filter({ hasText: 'Status update #2' })).toContainText(
      /Late \+\d+ min/,
    );
    // Skip the management escalation with a reason.
    const now = page.getByRole('region', { name: 'Needs doing now' });
    const esc = now.getByRole('listitem').filter({ hasText: 'Escalate to management' });
    await esc.getByRole('button', { name: 'Skip…' }).click();
    await esc.getByLabel(/Reason for skipping/).fill('Director already on the bridge');
    await esc.getByRole('button', { name: 'Skip', exact: true }).click();
    await expect(history).toContainText('Skipped: Director already on the bridge');
  });
});
