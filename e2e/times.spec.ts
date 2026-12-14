import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/* Plan D1 and D2: unconfirmed times, the close gate, the v3 migration, backdated milestones and sent text. */

const KEY = (id: string) => `ai-agent@/:incident:${id}`;

async function prime(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('ai-agent@/:onboardingDismissed', '1');
    localStorage.setItem('ai-agent@/:actor', 'Ana');
  });
}

async function declare(page: Page, title: string) {
  await page.goto('/incident');
  await page.getByLabel('Title').fill(title);
  await page.getByRole('button', { name: 'Declare and start the timeline' }).click();
  await expect(page.getByRole('tab', { name: 'Timeline' })).toBeVisible();
}

const utcMinutesAgo = (m: number) =>
  new Date(Date.now() - m * 60_000).toISOString().slice(0, 16).replace('T', ' ');

test('a new incident leaves detected unconfirmed until it is confirmed, and the close gate waits', async ({
  page,
}) => {
  await prime(page);
  await declare(page, 'Storage latency');

  // Timeline: both key times say so, and the clock counts from declared.
  await expect(page.getByLabel(/^Detected/)).toHaveValue('');
  await expect(page.getByText('Unconfirmed').first()).toBeVisible();
  await expect(page.getByText('impact start unconfirmed')).toBeVisible();

  // The report says "unconfirmed", never 0.
  await page.getByRole('tab', { name: /After-action report/ }).click();
  const ttd = page.locator('dl').locator('div').filter({ hasText: 'Time to detect (TTD)' });
  await expect(ttd).toContainText('unconfirmed');

  // Closing for real is blocked until both times are confirmed.
  await page.getByRole('radio', { name: /Review done elsewhere/ }).check();
  await page.getByLabel('Link to the review').fill('https://wiki.example.com/aar/1');
  await page
    .locator('section', { has: page.locator('#aar-close') })
    .getByRole('button', { name: 'Mark resolved now' })
    .click();
  const times = page.getByRole('listitem').filter({ hasText: 'Confirm when impact started' });
  await expect(times).toBeVisible();
  await expect(page.getByRole('button', { name: 'Close incident' })).toBeDisabled();

  await times.getByRole('button', { name: 'Go to' }).click();
  const at = utcMinutesAgo(30);
  const impact = page.getByLabel(/^Impact started/);
  await impact.fill(at);
  await impact.blur();
  await expect(page.getByLabel(/^Impact started/)).toHaveValue(at);
  await expect(page.getByRole('button', { name: 'Close incident' })).toHaveCount(0);

  const detected = page.getByLabel(/^Detected/);
  await detected.fill(utcMinutesAgo(20));
  await detected.blur();
  await expect(page.getByText('impact start unconfirmed')).toHaveCount(0);
  await page.getByRole('tab', { name: /After-action report/ }).click();
  await expect(
    page.locator('dl').locator('div').filter({ hasText: 'Time to detect (TTD)' }),
  ).toContainText('10 min');
  await expect(
    page.getByRole('listitem').filter({ hasText: 'Confirm when impact started' }),
  ).toContainText('Confirm when impact started');
  await page.getByRole('radio', { name: /Review done elsewhere/ }).check();
  await page.getByLabel('Link to the review').fill('https://wiki.example.com/aar/1');
  await expect(page.getByText('To close: 3 of 3 done')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Close incident' })).toBeEnabled();
});

test('a v3 record loads migrated: unconfirmed, with its legacy value, confirmed in one step', async ({
  page,
}) => {
  const raw = readFileSync(
    join(
      import.meta.dirname,
      '..',
      'packages/docusaurus-plugin-ai-agent/test/fixtures/storage/incident.v3.json',
    ),
    'utf8',
  );
  const v3 = JSON.parse(raw) as { id: string; closedAt?: number; closure?: unknown };
  // Open it, so the controls are live.
  const open = { ...v3 };
  delete open.closedAt;
  delete open.closure;
  await prime(page);
  await page.addInitScript(
    ([key, text]) => {
      if (!localStorage.getItem(key!)) localStorage.setItem(key!, text!);
    },
    [KEY(v3.id), JSON.stringify(open)],
  );
  await page.goto(`/incident?id=${v3.id}`);
  await expect(page.getByText('impact start unconfirmed')).toBeVisible();
  await expect(page.getByText(/Unconfirmed \(legacy value \d{4}-\d\d-\d\d /).first()).toBeVisible();

  // Not stored as v4 until something saves it; nothing is deleted.
  const before = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)!), KEY(v3.id));
  expect(before.v).toBe(3);

  // One step: "Confirm HH:MMZ" sets the legacy value as the confirmed time.
  await page
    .getByRole('button', { name: /^Confirm \d\d:\d\dZ/ })
    .first()
    .click();
  await expect
    .poll(async () => {
      const rec = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)!), KEY(v3.id));
      return [rec.v, (rec.milestones.impactStart ?? rec.milestones.detected) ? 'set' : 'unset'];
    })
    .toEqual([4, 'set']);
  const after = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)!), KEY(v3.id));
  expect(after.unconfirmedMilestones).toBeDefined(); // the legacy values are kept
  expect(after.entries.length).toBeGreaterThan(open.entries?.length ?? 0);
});

test('a milestone filled from a backdated note is flagged, and "done" needs the sent text', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-12-12T14:00:00Z') });
  await prime(page);
  await declare(page, 'Array failover');
  await page.clock.fastForward(81 * 60_000);

  // A comms note that happened "at 14:20" but is written at 15:21 (due 15:00) is late, and says it was backdated.
  await page.getByRole('radio', { name: 'Comms' }).click();
  await page.getByLabel('Timeline note').fill('Posted update to #storage-ops');
  await page.getByLabel('Happened at (UTC)').fill('14:20');
  await page.getByRole('button', { name: 'Log comms' }).click();
  await page.getByRole('tab', { name: /Milestones/ }).click();
  const history = page.getByRole('region', { name: 'History' });
  await expect(history.getByRole('row').filter({ hasText: 'Status update #1' })).toContainText(
    /Late \+\d+ min \(backdated\)/,
  );

  // The next one is owed; "Mark done" asks for the text, and an empty one is refused.
  await page.clock.fastForward(65 * 60_000);
  const now = page.getByRole('region', { name: 'Needs doing now' });
  const item = now.getByRole('listitem').filter({ hasText: 'Status update' });
  await item.getByRole('button', { name: 'Mark done' }).click();
  await item.getByRole('button', { name: 'Mark done' }).click();
  await expect(item.getByRole('alert')).toContainText('Attach the sent text');
  await expect(item).not.toContainText('On time');
  await item
    .getByLabel('Sent text for Status update')
    .fill('Posted: failover done, next update 17:00Z');
  await item.getByRole('button', { name: 'Mark done' }).click();
  await expect(history.getByRole('row').filter({ hasText: 'Status update #2' })).toBeVisible();
});
