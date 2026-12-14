import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type Route, type TestInfo } from '@playwright/test';
import { bigFile } from './helpers/services';
import { ask, nonce, openChat, waitForRequests } from './helpers/resilience';

/*
 * Accessibility gate for the plugin's own UI, in light and dark mode.
 * WCAG 2.2 AA rules, failing on ANY impact. Scopes are the plugin's own
 * regions; the host theme's chrome (brand, docs sidebar, breadcrumbs) is the
 * site's responsibility and is left out.
 *
 * Run alone with `npm run test:a11y`; CI runs it as its own step.
 */

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const STEP = '/docs/procedures/patch-esxi-host/prechecks';
/** The plugin's navbar items, without the host's brand and links. */
const NAVBAR = 'nav.navbar';
const NAVBAR_HOST = ['.navbar__brand', '.navbar__items > a.navbar__link', '.navbar__toggle'];

async function audit(
  page: Page,
  info: TestInfo,
  name: string,
  include: string[],
  exclude: string[] = [],
) {
  const builder = new AxeBuilder({ page }).withTags(TAGS);
  for (const s of include) builder.include(s);
  for (const s of exclude) builder.exclude(s);
  const { violations } = await builder.analyze();
  if (violations.length) {
    await info.attach(`axe-${name}.json`, {
      body: JSON.stringify(violations, null, 2),
      contentType: 'application/json',
    });
  }
  expect(
    violations.map(
      (v) => `${v.id} [${v.impact}] ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`,
    ),
    `axe: ${name}`,
  ).toEqual([]);
}

/** Skip onboarding, optionally with a key so the agent is live (mock LLM). */
async function prime(page: Page, path: string, { key = false } = {}) {
  await page.goto(path);
  await page.evaluate((withKey) => {
    localStorage.setItem('ai-agent@/:onboardingDismissed', '1');
    localStorage.setItem('ai-agent@/:actor', 'Ana');
    if (withKey) localStorage.setItem('ai-agent@/:apiKey', 'test-key');
  }, key);
  await page.reload();
}

async function declare(page: Page, title: string) {
  await page.goto('/incident');
  await page.getByLabel('Title').fill(title);
  await page.getByRole('button', { name: 'Declare and start the timeline' }).click();
  await expect(page.getByRole('tab', { name: 'Timeline' })).toBeVisible();
}

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`a11y (${colorScheme})`, { tag: '@a11y' }, () => {
    // Reduced motion: no pulsing fills caught mid-animation.
    test.use({ colorScheme, reducedMotion: 'reduce' });

    test.beforeEach(async ({ page }) => {
      await page.addInitScript(() => {
        // The host follows the OS scheme only until the user toggles; keep it on the OS.
        localStorage.removeItem('theme');
      });
    });

    test('onboarding dialog', async ({ page }, info) => {
      await page.goto('/docs/intro');
      await page.getByRole('combobox', { name: 'Search the docs' }).fill('datastore');
      await page.getByRole('combobox', { name: 'Search the docs' }).press('Control+Enter');
      await expect(page.getByRole('dialog', { name: 'Enable the docs agent' })).toBeVisible();
      await audit(page, info, 'onboarding', ['dialog[open]']);
    });

    test('navbar search, open with results', async ({ page }, info) => {
      await prime(page, '/docs/intro');
      await page.getByRole('combobox', { name: 'Search the docs' }).fill('vcenter');
      await expect(page.getByRole('listbox').first()).toBeVisible();
      await audit(page, info, 'navbar-search', [NAVBAR], NAVBAR_HOST);
    });

    test('search page', async ({ page }, info) => {
      await prime(page, '/search?q=vcenter');
      await audit(page, info, 'search-page', ['main', '.ai-agent-search']);
    });

    test('agent panel with a reply and the chat switcher', async ({ page }, info) => {
      await prime(page, STEP, { key: true });
      await page.getByRole('button', { name: 'Open docs agent' }).click();
      const dialog = '[role="dialog"][aria-label="Docs agent"]';
      const box = page.getByLabel('Message the docs agent');
      await box.fill('what is N+1');
      await box.press('Enter');
      await expect(page.getByText('[Mock LLM]').first()).toBeVisible();
      await audit(page, info, 'panel', [dialog]);
      await box.fill('/');
      await expect(page.getByRole('listbox')).toBeVisible();
      await audit(page, info, 'panel-slash-menu', [dialog]);
      await box.fill('/new Outage');
      await box.press('Enter');
      await page.getByRole('button', { name: /Switch chat/ }).click();
      await audit(page, info, 'chat-switcher', [dialog]);
    });

    test('chat page', async ({ page }, info) => {
      await prime(page, '/chat', { key: true });
      await audit(page, info, 'chat-page', ['main']);
    });

    test('steps panel and work log', async ({ page }, info) => {
      await prime(page, '/docs/procedures/patch-esxi-host/');
      await page.getByRole('button', { name: /^Steps of Patch an ESXi host/ }).click();
      const panel = page.getByRole('dialog', { name: /^Steps of Patch an ESXi host/ });
      await panel.getByLabel('Working on').fill('Prod Boston VMware cluster');
      await panel.getByLabel('Working on').press('Enter');
      await panel.getByLabel('Work item').fill('AB#12345');
      await panel.getByLabel('Work item').press('Enter');
      await panel.getByLabel(/^Step 1 done/).check({ force: true });
      await audit(page, info, 'steps-panel', [NAVBAR], NAVBAR_HOST);

      await page.goto('/worklog');
      await expect(page.getByLabel(/Work item for Prod Boston VMware cluster/)).toBeVisible();
      await audit(page, info, 'worklog', ['main']);
      await page.getByRole('button', { name: /^Delete .* from the work log/ }).click();
      await audit(page, info, 'worklog-confirm-delete', ['main']);
    });

    test('incident list, detail tabs and close dialog', async ({ page }, info) => {
      await prime(page, '/incident');
      await audit(page, info, 'incident-empty', ['main']);
      await declare(page, 'Storage latency');
      await audit(page, info, 'incident-timeline', ['main']);
      for (const tab of [/After-action report/, 'Ask the team', /Milestones/]) {
        await page.getByRole('tab', { name: tab }).click();
        await audit(page, info, `incident-tab-${String(tab)}`, ['main']);
      }
      await page.getByRole('button', { name: /^Incident SEV2/ }).click();
      await expect(page.getByRole('dialog', { name: /milestones/ })).toBeVisible();
      await audit(page, info, 'incident-pill-menu', [NAVBAR], NAVBAR_HOST);
      await page.keyboard.press('Escape');

      await page.getByRole('button', { name: 'Close as false positive…' }).click();
      await audit(page, info, 'incident-close', ['main']);

      // List with an active incident: the filled SEV badge.
      await page.goto('/incident');
      await expect(page.getByRole('link', { name: /Storage latency/ }).first()).toBeVisible();
      await audit(page, info, 'incident-list-active', ['main']);
    });

    test('incident timeline with audit entries, reopened report', async ({ page }, info) => {
      await prime(page, '/incident');
      await declare(page, 'Audit check');
      await page.getByLabel('Timeline note').fill('Wrong note');
      await page.getByRole('button', { name: /^Log / }).click();
      await page
        .getByRole('listitem')
        .filter({ hasText: 'Wrong note' })
        .getByRole('button', { name: 'Mark wrong' })
        .click();
      await page.getByLabel('Severity').selectOption('SEV1');
      const services = page.getByLabel('Affected services, hosts, LUNs');
      await services.fill('esx01');
      await services.blur();
      await expect(
        page.getByRole('listitem').filter({ hasText: 'Affected services changed' }),
      ).toBeVisible();
      await audit(page, info, 'incident-timeline-audit', ['main']);
      await page.getByRole('button', { name: 'Close as false positive…' }).click();
      await page.getByLabel('Why it was a false positive').fill('Sensor fault');
      await page.getByRole('button', { name: 'Close as false positive', exact: true }).click();
      await page.getByRole('button', { name: 'Yes, close it' }).click();
      await page.getByRole('button', { name: 'Reopen' }).click();
      await page.getByRole('tab', { name: 'Timeline' }).click();
      await expect(
        page.getByRole('listitem').filter({ hasText: 'Incident reopened.' }),
      ).toBeVisible();
      await audit(page, info, 'incident-timeline-reopened', ['main']);
      await page.getByRole('tab', { name: /After-action report/ }).click();
      await audit(page, info, 'incident-report-reopened', ['main']);
    });

    test('close checklist with a failing ITSM check', async ({ page }, info) => {
      await prime(page, '/incident');
      await declare(page, 'ITSM close check');
      await page.getByRole('tab', { name: /After-action report/ }).click();
      const row = page
        .getByRole('listitem')
        .filter({ hasText: 'Record the ITSM incident reference' });
      await expect(row).toContainText('To do: ');
      await audit(page, info, 'incident-close-itsm-check', ['main']);
    });

    test('incident ITSM card and the sign-off override state', async ({ page }, info) => {
      await prime(page, '/incident');
      await declare(page, 'ITSM check');
      await page.getByLabel('ITSM incident', { exact: true }).fill('INC0012345');
      await page.getByLabel('ITSM incident', { exact: true }).blur();
      await page.getByRole('radio', { name: 'Yes' }).check();
      await page.getByLabel('Add change reference').fill('CHG0004567');
      await page.getByRole('button', { name: 'Add', exact: true }).click();
      await expect(
        page.getByRole('button', { name: 'Remove change reference CHG0004567' }),
      ).toBeVisible();
      await audit(page, info, 'incident-itsm-card', ['main']);

      await page.getByRole('tab', { name: /After-action report/ }).click();
      const box = page.getByLabel('After-action report analysis (markdown)');
      await box.fill('## Executive summary\nLatency.');
      await box.blur();
      await expect(page.getByText(/You drafted or last edited this review/)).toBeVisible();
      await audit(page, info, 'incident-signoff-override', ['main']);
      await page
        .getByLabel('Reason for signing off this review yourself')
        .fill('Only responder on shift');
      await audit(page, info, 'incident-signoff-override-filled', ['main']);
    });

    test('handover: the summary preview and the incoming banner', async ({ browser }, info) => {
      const mk = async (actor: string) => {
        const page = await (
          await browser.newContext({ colorScheme, reducedMotion: 'reduce' })
        ).newPage();
        await page.addInitScript((name) => {
          localStorage.removeItem('theme');
          localStorage.setItem('ai-agent@/:onboardingDismissed', '1');
          localStorage.setItem('ai-agent@/:actor', name);
        }, actor);
        return page;
      };
      const ana = await mk('Ana');
      await declare(ana, 'Handover check');
      const [file] = await Promise.all([
        ana.waitForEvent('download'),
        ana.getByRole('button', { name: 'Hand over' }).click(),
      ]);
      const json = await readFile((await file.path())!, 'utf8');
      await expect(ana.getByRole('region', { name: 'Handover downloaded' })).toBeVisible();
      await audit(ana, info, 'handover-preview', ['main']);

      const ben = await mk('Ben');
      await ben.goto('/incident');
      await ben.getByTestId('import-file').setInputFiles({
        name: 'h.json',
        mimeType: 'application/json',
        buffer: Buffer.from(json),
      });
      await ben.getByRole('status').filter({ hasText: 'Imported' }).getByRole('link').click();
      await expect(ben.getByRole('region', { name: /Handed over by Ana at/ })).toBeVisible();
      await audit(ben, info, 'handover-banner', ['main']);
    });

    test('import JSON: error and success status', async ({ page }, info) => {
      const pick = (text: string) =>
        page.getByTestId('import-file').setInputFiles({
          name: 'x.json',
          mimeType: 'application/json',
          buffer: Buffer.from(text),
        });
      await prime(page, '/incident');
      await pick('{nope');
      await expect(page.getByRole('status').filter({ hasText: 'not JSON' })).toBeVisible();
      await audit(page, info, 'incident-import-error', ['main']);

      await declare(page, 'Import check');
      await page.getByRole('tab', { name: /After-action report/ }).click();
      const [file] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: 'Download JSON' }).click(),
      ]);
      const json = await readFile((await file.path())!, 'utf8');
      await page.goto('/incident');
      await pick(json);
      await expect(page.getByRole('status').filter({ hasText: 'Nothing new' })).toBeVisible();
      await audit(page, info, 'incident-import-ok', ['main']);

      await page.goto('/worklog');
      await pick('{"schema":"ai-agent.worklog/v1","runs":[]}');
      await expect(page.getByRole('status').filter({ hasText: 'Nothing new' })).toBeVisible();
      await audit(page, info, 'worklog-import', ['main']);
    });

    test('overdue milestone', async ({ page }, info) => {
      await page.clock.install({ time: new Date('2026-12-12T14:00:00Z') });
      await prime(page, '/incident');
      await declare(page, 'Array failover');
      await page.clock.fastForward(2 * 60 * 60_000);
      await expect(page.getByRole('tab', { name: /Milestones/ })).toContainText('overdue');
      await audit(page, info, 'milestone-overdue', ['main', NAVBAR], NAVBAR_HOST);
      await page.getByRole('tab', { name: /Milestones/ }).click();
      await audit(page, info, 'milestone-tab-overdue', ['main']);
    });

    test('unconfirmed times: key times, the report, and a legacy value with its Confirm button', async ({
      page,
    }, info) => {
      await prime(page, '/incident');
      await declare(page, 'Times check');
      await expect(page.getByText('impact start unconfirmed')).toBeVisible();
      await audit(page, info, 'incident-times-unconfirmed', ['main']);
      await page.getByRole('tab', { name: /After-action report/ }).click();
      await expect(page.getByText('unconfirmed').first()).toBeVisible();
      await audit(page, info, 'incident-report-unconfirmed', ['main']);

      // A v3 record: unconfirmed with its legacy value, and the one-step Confirm.
      const v3 = JSON.parse(
        await readFile(
          join(
            import.meta.dirname,
            '..',
            'packages/docusaurus-plugin-ai-agent/test/fixtures/storage/incident.v3.json',
          ),
          'utf8',
        ),
      ) as Record<string, unknown>;
      delete v3.closedAt;
      delete v3.closure;
      await page.evaluate(
        ([k, text]) => localStorage.setItem(k!, text!),
        [`ai-agent@/:incident:${v3.id}`, JSON.stringify(v3)],
      );
      await page.goto(`/incident?id=${v3.id}`);
      await expect(page.getByRole('button', { name: /^Confirm \d\d:\d\dZ/ }).first()).toBeVisible();
      await audit(page, info, 'incident-times-legacy', ['main']);
    });

    test('milestones: the sent-text form with its error, and a backdated completion', async ({
      page,
    }, info) => {
      await page.clock.install({ time: new Date('2026-12-12T14:00:00Z') });
      await prime(page, '/incident');
      await declare(page, 'Array failover');
      await page.clock.fastForward(81 * 60_000);
      await page.getByRole('radio', { name: 'Comms' }).click();
      await page.getByLabel('Timeline note').fill('Posted update to #storage-ops');
      await page.getByLabel('Happened at (UTC)').fill('14:20');
      await page.getByRole('button', { name: 'Log comms' }).click();
      await page.getByRole('tab', { name: /Milestones/ }).click();
      await expect(page.getByText('(backdated)').first()).toBeVisible();
      await page.clock.fastForward(65 * 60_000);
      const item = page
        .getByRole('region', { name: 'Needs doing now' })
        .getByRole('listitem')
        .filter({ hasText: 'Status update' });
      await item.getByRole('button', { name: 'Mark done' }).click();
      await expect(item.getByLabel('Sent text for Status update')).toBeVisible();
      await audit(page, info, 'milestone-sent-text-form', ['main']);
      await item.getByRole('button', { name: 'Mark done' }).click();
      await expect(item.getByRole('alert')).toContainText('Attach the sent text');
      await audit(page, info, 'milestone-sent-text-error', ['main']);
    });

    test('procedure notes and the Procedures tab', async ({ page }, info) => {
      await prime(page, '/incident');
      await declare(page, 'ESXi patch went wrong');
      await page.goto(STEP);
      await page.getByRole('button', { name: /^Incident SEV2/ }).click();
      await page.getByRole('button', { name: /^Add this page to INC-/ }).click();
      await page.keyboard.press('Escape');
      // The add controls are hidden until the page's toggle is on (plan C5).
      await expect(page.getByRole('button', { name: 'Record output', exact: true })).toHaveCount(0);
      await page.getByRole('button', { name: 'Show note controls' }).click();
      await page.getByRole('button', { name: 'Record output', exact: true }).first().click();
      await page.getByLabel('Record output', { exact: true }).fill('esx01 Connected');
      await audit(page, info, 'annotator-editing', ['[data-ai-agent-notes-ui]']);
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(page.locator('[data-ai-agent-notes] li').first()).toBeVisible();
      await audit(page, info, 'annotator-notes', [
        '[data-ai-agent-notes]',
        '[data-ai-agent-notes-ui]',
      ]);

      await page.getByRole('button', { name: /^Incident SEV2/ }).click();
      await page.getByRole('link', { name: 'Procedures' }).click();
      const frame = page.frameLocator('iframe[title^="Procedure:"]');
      await expect(frame.getByText('esx01 Connected')).toBeVisible();
      await audit(page, info, 'procedures-tab', ['main']);
    });

    test('help: the ? dialog and /help in the agent', async ({ page }, info) => {
      await prime(page, '/docs/intro', { key: true });
      await expect(page.getByRole('button', { name: 'Open docs agent' })).toBeVisible();
      await expect(async () => {
        await page.keyboard.press('?');
        await expect(
          page.getByRole('dialog', { name: 'Keyboard shortcuts and commands' }),
        ).toBeVisible({
          timeout: 500,
        });
      }).toPass();
      await audit(page, info, 'help-dialog', ['dialog[open]']);
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Open docs agent' }).click();
      const box = page.getByLabel('Message the docs agent');
      await box.fill('/help');
      await box.press('Enter');
      await expect(page.getByRole('region', { name: 'Commands and shortcuts' })).toBeVisible();
      await audit(page, info, 'help-inline', ['[role="dialog"][aria-label="Docs agent"]']);
    });

    test('runbook page with the note controls hidden and shown', async ({ page }, info) => {
      await prime(page, '/incident');
      await declare(page, 'vCenter 503');
      await page.goto('/docs/runbooks/vcenter/restart-vcenter-services');
      await expect(page.getByRole('button', { name: 'Show note controls' })).toBeVisible();
      await audit(page, info, 'note-controls-hidden', ['[data-ai-agent-notes-ui]']);
      await page.getByRole('button', { name: 'Show note controls' }).click();
      await expect(page.getByRole('button', { name: 'Record output' }).first()).toBeVisible();
      await audit(page, info, 'note-controls-shown', [
        '[data-ai-agent-notes]',
        '[data-ai-agent-notes-ui]',
      ]);
    });

    test('report a problem: the control, the dialog (empty, with an error) and the answer dialog', async ({
      page,
    }, info) => {
      await prime(page, '/docs/runbooks/vcenter/restart-vcenter-services', { key: true });
      const control = page.getByRole('button', { name: 'Report a problem' });
      await expect(control).toBeVisible();
      await audit(page, info, 'report-control', ['[data-ai-agent-report]']);
      await control.click();
      const dialog = page.getByRole('dialog', { name: 'Report a problem' });
      await expect(dialog).toBeVisible();
      await audit(page, info, 'report-dialog', ['dialog[open]']);
      await dialog.getByRole('link', { name: 'Open in mail app' }).click();
      await expect(dialog.getByRole('alert')).toBeVisible();
      await audit(page, info, 'report-dialog-error', ['dialog[open]']);
      await page.keyboard.press('Escape');

      await page.getByRole('button', { name: 'Open docs agent' }).click();
      const box = page.getByLabel('Message the docs agent');
      await box.fill('what is N+1');
      await box.press('Enter');
      await expect(page.getByText('[Mock LLM]').first()).toBeVisible();
      await page.getByRole('button', { name: 'This answer was wrong' }).click();
      await expect(page.getByRole('dialog', { name: 'This answer was wrong' })).toBeVisible();
      await audit(page, info, 'report-answer-dialog', ['dialog[open]']);
    });

    test('report a problem: the secret warning and the copy confirmation', async ({
      page,
    }, info) => {
      await prime(page, '/docs/runbooks/vcenter/restart-vcenter-services');
      await page.getByRole('button', { name: 'Report a problem' }).click();
      const dialog = page.getByRole('dialog', { name: 'Report a problem' });
      await dialog.getByLabel(/What.s wrong/).fill('The command fails');
      await dialog.getByLabel('Output you saw (optional)').fill('password=' + 'hunter' + '2');
      await expect(dialog.getByRole('alert')).toContainText('password');
      await audit(page, info, 'report-dialog-secret-warning', ['dialog[open]']);
      await dialog.getByRole('button', { name: 'Copy report' }).click();
      await expect(dialog.getByText(/Report copied|Could not copy/)).toBeVisible();
      await audit(page, info, 'report-dialog-copy-status', ['dialog[open]']);
    });

    test('owner email: preparing, then the index unavailable', async ({ page }, info) => {
      await page.clock.install({ time: new Date('2026-12-01T09:00:00Z') });
      await prime(page, '/incident');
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
      const held: Route[] = [];
      await page.route('**/ai-agent/index.json', (r) => void held.push(r));
      await page.goto('/incident');
      await page.getByRole('button', { name: /^Incident SEV2/ }).click();
      await page.getByRole('link', { name: 'Procedures' }).click();
      await page.getByRole('button', { name: 'Email the process owner' }).click();
      await expect(
        page.getByRole('status').filter({ hasText: 'Preparing the email' }),
      ).toBeVisible();
      await audit(page, info, 'owner-email-preparing', ['main']);
      await page.clock.fastForward(6000);
      await expect(
        page.getByRole('status').filter({ hasText: 'Docs index unavailable' }),
      ).toBeVisible();
      await audit(page, info, 'owner-email-index-unavailable', ['main']);
      // The index arrives after the text was edited: the refresh button is offered.
      await page.getByRole('textbox', { name: 'Message' }).fill('My own words');
      for (const r of held) await r.continue();
      await expect(page.getByRole('button', { name: 'Refresh draft' })).toBeVisible();
      await audit(page, info, 'owner-email-refresh-draft', ['main']);
    });

    test('services file: about page section, ok with a skipped item, then missing', async ({
      page,
    }, info) => {
      await prime(page, '/about');
      await expect(page.getByTestId('services-status')).toHaveText('OK');
      await expect(page.getByTestId('services-problems')).toBeVisible();
      await audit(page, info, 'about-services-ok', ['main']);

      await page.route('**/_env/ai-agent.services.json', (r) =>
        r.fulfill({ status: 404, body: 'Not found' }),
      );
      await page.reload();
      await expect(page.getByTestId('services-status')).toHaveText('Missing');
      await audit(page, info, 'about-services-missing', ['main']);

      await page.unroute('**/_env/ai-agent.services.json');
      await page.route('**/_env/ai-agent.services.json', (r) =>
        r.fulfill({ json: { schema: 'ai-agent.services/v9', groups: [] } }),
      );
      await page.reload();
      await expect(page.getByTestId('services-status')).toHaveText('Invalid');
      await audit(page, info, 'about-services-invalid', ['main']);
    });

    test('environment tools: the menu (default and with the filter) and /services', async ({
      page,
    }, info) => {
      const URL = '**/_env/ai-agent.services.json';
      await prime(page, '/');
      const button = page.getByRole('button', { name: 'Environment tools' });
      await button.click();
      await expect(page.getByRole('menu', { name: 'Environment tools' })).toBeVisible();
      await audit(page, info, 'env-tools-menu', [NAVBAR], NAVBAR_HOST);
      await page.keyboard.press('Escape');

      await page.route(URL, (r) => r.fulfill({ json: bigFile() }));
      await page.goto('/');
      await page.getByRole('button', { name: 'Environment tools' }).click();
      await expect(page.getByLabel('Filter tools')).toBeVisible();
      await audit(page, info, 'env-tools-menu-filter', [NAVBAR], NAVBAR_HOST);
      await page.getByLabel('Filter tools').fill('zzz');
      await expect(page.getByText('No tools match.')).toBeVisible();
      await audit(page, info, 'env-tools-menu-empty', [NAVBAR], NAVBAR_HOST);

      await page.goto('/services');
      await expect(page.getByTestId('services-shown')).toHaveText('13 of 13 services');
      await audit(page, info, 'services-page-many', ['main']);
      await page.getByLabel('Filter services').fill('zzz');
      await expect(page.getByText('No services match.')).toBeVisible();
      await audit(page, info, 'services-page-no-results', ['main']);

      await page.unroute(URL);
      await page.goto('/services');
      await expect(page.getByTestId('services-shown')).toHaveText('3 of 3 services');
      await audit(page, info, 'services-page-ok', ['main']);

      await page.route(URL, (r) => r.fulfill({ status: 404, body: 'Not found' }));
      await page.goto('/services');
      await expect(page.getByTestId('services-none')).toBeVisible();
      await audit(page, info, 'services-page-missing', ['main']);

      await page.unroute(URL);
      await page.route(URL, (r) => r.fulfill({ json: { schema: 'ai-agent.services/v9' } }));
      await page.goto('/services');
      await expect(page.getByTestId('services-bad')).toBeVisible();
      await audit(page, info, 'services-page-invalid', ['main']);
    });

    test('environment file: about page, AI off and the service notice', async ({ page }, info) => {
      await prime(page, '/about');
      await expect(page.getByTestId('ai-status')).toHaveText('On');
      await audit(page, info, 'about-on', ['main']);

      // An invalid file lists its problems; AI is off.
      await page.route('**/_env/ai-agent.env.json', (r) =>
        r.fulfill({ json: { schema: 'ai-agent.env/v1', ai: { endpoint: 'http://x.corp/v1' } } }),
      );
      await page.reload();
      await expect(page.getByTestId('env-errors')).toBeVisible();
      await audit(page, info, 'about-invalid', ['main']);

      // Kill switch with a notice for everyone.
      await page.unroute('**/_env/ai-agent.env.json');
      await page.route('**/_env/ai-agent.env.json', (r) =>
        r.fulfill({
          json: {
            schema: 'ai-agent.env/v1',
            ai: { enabled: false, message: 'LLM proxy maintenance until 14:00 UTC' },
          },
        }),
      );
      await page.goto('/chat');
      await expect(page.getByTestId('ai-off')).toBeVisible();
      await expect(page.getByTestId('env-notice')).toBeVisible();
      await audit(page, info, 'chat-ai-off', ['main', '[data-testid="env-notice"]']);
    });

    test('secret warning in the incident note and the agent composer', async ({ page }, info) => {
      await prime(page, '/incident');
      await declare(page, 'DB login failures');
      await page.getByLabel('Timeline note').fill('tried password=Hunter2!');
      await expect(page.getByTestId('secret-warning')).toBeVisible();
      await audit(page, info, 'secret-warning-incident', ['main']);
      await prime(page, '/chat', { key: true });
      await page.getByLabel('Message the docs agent').fill('password=Hunter2!');
      await expect(page.getByTestId('secret-warning')).toBeVisible();
      await audit(page, info, 'secret-warning-composer', ['main']);
    });

    test('about page: diagnostics with a last error and the copied confirmation', async ({
      page,
      context,
    }, info) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await page.route('**/v1/chat/completions', (r) =>
        r.fulfill({ status: 500, json: { error: { message: 'upstream failed' } } }),
      );
      await prime(page, '/chat', { key: true });
      const box = page.getByLabel('Message the docs agent');
      await box.fill('what is N+1');
      await box.press('Enter');
      await expect(page.getByText(/upstream failed/).first()).toBeVisible();
      await page.goto('/about');
      await expect(page.getByTestId('diag-error')).toContainText('agent/server');
      await audit(page, info, 'about-diagnostics', ['main']);
      await page.getByRole('button', { name: 'Copy diagnostics' }).click();
      await expect(page.getByTestId('diag-copied')).toHaveText('Diagnostics copied');
      await audit(page, info, 'about-diagnostics-copied', ['main']);
    });

    test('chat: the docs index failed to load', async ({ page }, info) => {
      await page.route('**/ai-agent/index.json', (r) => r.fulfill({ status: 404, body: 'nope' }));
      await prime(page, '/chat', { key: true });
      const box = page.getByLabel('Message the docs agent');
      await box.fill('what is N+1');
      await box.press('Enter');
      await expect(page.getByRole('alert')).toContainText('docs search index');
      await audit(page, info, 'index-load-error', ['main']);
    });

    test('docs updated prompt', async ({ page }, info) => {
      await page.clock.install({ time: new Date('2026-12-01T09:00:00Z') });
      let served = 0;
      await page.route('**/ai-agent/index.json', async (route) => {
        const res = await route.fetch();
        if (served++ === 0) return route.fulfill({ response: res });
        const pointer = await res.json();
        return route.fulfill({
          response: res,
          json: { ...pointer, version: 'a11yupdated01' },
        });
      });
      await prime(page, '/docs/intro');
      // The watcher starts after the first index load: retry until it is armed.
      await expect(async () => {
        await page.clock.fastForward(61_000);
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await expect(page.getByTestId('docs-updated')).toBeVisible({ timeout: 500 });
      }).toPass({ timeout: 15_000 });
      await audit(page, info, 'docs-updated', ['[data-testid="docs-updated"]']);
    });

    test('about page: clear all AI data, confirm with an open incident', async ({ page }, info) => {
      await prime(page, '/incident');
      await declare(page, 'Storage latency');
      await page.goto('/about');
      await page.getByRole('button', { name: 'Clear all AI data…' }).click();
      await expect(page.getByTestId('clear-confirm')).toBeVisible();
      await audit(page, info, 'clear-confirm', ['main']);
      await page.getByRole('button', { name: 'Yes, clear all AI data' }).click();
      await expect(page.getByText(/^Cleared \d+ items?/)).toBeVisible();
      await audit(page, info, 'cleared', ['main']);
    });

    test('timeline entry with strike history', async ({ page }, info) => {
      await prime(page, '/incident');
      await declare(page, 'vCenter down');
      await page.getByLabel('Timeline note').fill('vc02 is down');
      await page.getByRole('button', { name: /^Log / }).click();
      const entry = page.getByRole('listitem').filter({ hasText: 'vc02 is down' });
      for (const action of ['Mark wrong', 'Restore', 'Mark wrong']) {
        await entry.getByRole('button', { name: action }).click();
      }
      await entry.getByText('strike history').click();
      await audit(page, info, 'strike-history', ['main']);
    });

    test('URL hygiene: invalid review link, external link host in an answer', async ({
      page,
    }, info) => {
      await prime(page, '/incident');
      await declare(page, 'Cert expiry');
      await page.getByRole('tab', { name: /After-action report/ }).click();
      await page.getByRole('radio', { name: /Review done elsewhere/ }).check({ force: true });
      await page.getByLabel('Link to the review').fill('javascript:alert(1)');
      await expect(page.getByText('Use an http:// or https:// link.')).toBeVisible();
      await audit(page, info, 'closeout-bad-url', ['main']);
      await prime(page, '/chat', { key: true });
      const box = page.getByLabel('Message the docs agent');
      await box.fill('vendor KB please [links test]');
      await box.press('Enter');
      await expect(page.getByText('(kb.vendor.example)')).toBeVisible();
      await audit(page, info, 'answer-external-link', ['main']);
    });

    test('slow answer with Cancel, and the timeout error', async ({ page }, info) => {
      const id = nonce();
      await openChat(page);
      await ask(page, `[hang first] ${id} what is N+1`);
      await waitForRequests(page, id, 1);
      await page.clock.fastForward('00:22');
      await expect(page.getByTestId('run-status')).toContainText('Waiting for the LLM…');
      await audit(page, info, 'run-slow', ['main']);
      await page.clock.fastForward('00:45');
      await expect(page.getByRole('alert').filter({ hasText: 'stopped responding' })).toBeVisible();
      await audit(page, info, 'run-timeout-banner', ['main']);
    });

    test('slow answer and the timeout error, with the top keyword matches', async ({
      page,
    }, info) => {
      const id = nonce();
      await openChat(page);
      await ask(page, `[hang first] ${id} datastore full`);
      await waitForRequests(page, id, 1);
      await page.clock.fastForward('00:22');
      const status = page.getByTestId('run-status');
      await expect(status).toContainText('Top matches from the docs');
      await expect(status.getByRole('link', { name: /Datastore full/ }).first()).toBeVisible();
      await audit(page, info, 'run-slow-with-hits', ['main']);
      await page.clock.fastForward('00:45');
      const banner = page.getByRole('alert').filter({ hasText: 'stopped responding' });
      await expect(banner).toBeVisible();
      await expect(page.getByRole('region', { name: 'Top matches from the docs' })).toBeVisible();
      await audit(page, info, 'error-banner-with-hits', ['main']);
    });

    test('rate-limit countdown and the queued-question chip', async ({ page }, info) => {
      await openChat(page);
      await ask(page, `[429 test] [retry-after 30] ${nonce()} first question`);
      await expect(page.getByTestId('run-status')).toContainText('Rate limited — retrying in');
      await audit(page, info, 'run-rate-limited', ['main']);
      await ask(page, 'second question');
      await expect(page.getByTestId('queued-question')).toContainText('Queued');
      await ask(page, 'third question');
      await expect(page.getByRole('alert').filter({ hasText: 'already queued' })).toBeVisible();
      await audit(page, info, 'queued-chip', ['main']);
    });

    test('a queued question held after a stopped answer', async ({ page }, info) => {
      const id = nonce();
      await openChat(page);
      await ask(page, `[hang first] ${id} first question`);
      await waitForRequests(page, id, 1);
      await ask(page, 'second question');
      await page.clock.fastForward('00:21');
      await page.getByTestId('run-status').getByRole('button', { name: 'Cancel' }).click();
      await expect(page.getByTestId('queued-question')).toContainText('Not sent');
      await audit(page, info, 'queued-held', ['main']);
    });

    test('SEV1 export reminder', async ({ page }, info) => {
      await page.clock.install({ time: new Date('2026-12-01T09:00:00Z') });
      await prime(page, '/incident');
      await page.getByLabel('Title').fill('vCenter down');
      await page.getByLabel('Severity').selectOption('SEV1');
      await page.getByRole('button', { name: 'Declare and start the timeline' }).click();
      await page.clock.fastForward('31:00');
      await expect(page.getByTestId('export-reminder')).toBeVisible();
      await audit(page, info, 'export-reminder', ['[data-testid="export-reminder"]']);
    });
  });

  // Narrow layouts (plan C2): only the states that change below 997px, at each width.
  for (const width of [360, 768, 960]) {
    test.describe(`a11y at ${width}px (${colorScheme})`, { tag: '@a11y' }, () => {
      test.use({ colorScheme, reducedMotion: 'reduce', viewport: { width, height: 800 } });

      test.beforeEach(async ({ page }) => {
        await page.addInitScript(() => localStorage.removeItem('theme'));
      });

      async function openMenu(page: Page) {
        await page.getByRole('button', { name: 'Toggle navigation bar' }).click();
        const menu = page.locator('.navbar-sidebar');
        await expect(menu).toBeVisible();
        const back = menu.getByRole('button', { name: /Back to main menu/ });
        if (await back.isVisible()) await back.click();
        return menu;
      }

      test('mobile menu with the AI entries', async ({ page }, info) => {
        await prime(page, STEP, { key: true });
        const menu = await openMenu(page);
        await expect(menu.getByRole('button', { name: 'Ask the agent' })).toBeVisible();
        await expect(menu.getByRole('link', { name: 'Environment tools' })).toBeVisible();
        await audit(page, info, 'narrow-menu', ['.navbar-sidebar']);
      });

      test('agent panel with an answer, long code and a wide table', async ({ page }, info) => {
        await prime(page, STEP, { key: true });
        const menu = await openMenu(page);
        await menu.getByRole('button', { name: 'Ask the agent' }).click();
        const box = page.getByLabel('Message the docs agent');
        await box.fill('show me [long code]');
        await box.press('Enter');
        await expect(page.getByText('Long output').first()).toBeVisible();
        await audit(page, info, 'narrow-panel', ['[role="dialog"][aria-label="Docs agent"]']);
      });

      test('active incident: the SEV pill in the bar, its panel and the menu entry', async ({
        page,
      }, info) => {
        await prime(page, '/incident');
        await declare(page, 'Storage latency');
        await page.goto(STEP);
        const pill = page.getByRole('button', { name: /^Incident SEV2/ });
        await expect(pill).toBeVisible();
        await audit(page, info, 'narrow-incident-bar', [NAVBAR], NAVBAR_HOST);
        await pill.click();
        await expect(page.getByRole('dialog', { name: /milestones/ })).toBeVisible();
        await audit(page, info, 'narrow-incident-panel', [NAVBAR], NAVBAR_HOST);
        await page.keyboard.press('Escape');
        const menu = await openMenu(page);
        await expect(menu.getByRole('button', { name: /^Incident SEV2 · / })).toBeVisible();
        await audit(page, info, 'narrow-incident-menu', ['.navbar-sidebar']);
      });

      test('work tracker panel', async ({ page }, info) => {
        await prime(page, STEP);
        const menu = await openMenu(page);
        await menu.getByRole('button', { name: 'Work tracker' }).click();
        await expect(page.getByRole('dialog', { name: /Steps of|Tracked work/ })).toBeVisible();
        await audit(page, info, 'narrow-tracker', [NAVBAR], NAVBAR_HOST);
      });

      test('mobile menu with an overdue milestone entry', async ({ page }, info) => {
        await page.clock.install({ time: new Date('2026-12-12T14:00:00Z') });
        await prime(page, '/incident');
        await declare(page, 'Array failover');
        await page.clock.fastForward(2 * 60 * 60_000);
        await page.goto(STEP);
        const menu = await openMenu(page);
        await expect(
          menu.getByRole('button', { name: /^Incident SEV2 · .*overdue/ }),
        ).toBeVisible();
        await audit(page, info, 'narrow-menu-overdue', ['.navbar-sidebar']);
      });
    });
  }
}
