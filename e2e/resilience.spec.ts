import { expect, test, type Page } from '@playwright/test';
import {
  advanceUntil,
  ask,
  firstRoundRequests,
  nonce,
  openChat,
  waitForRequests,
} from './helpers/resilience';

/*
 * Plan B4: timeouts, one retry, Retry-After, the slow state with Cancel, and the
 * one-deep question queue. The mock LLM supplies the failure modes (see its header);
 * the page runs on a fake clock so the 20/30/60 second limits cost no real time.
 */

const ANSWER = /\[Mock LLM\]/;
const alert = (page: Page, text: string | RegExp) =>
  page.getByRole('alert').filter({ hasText: text });

test('503 once: retried once, then the answer', async ({ page }) => {
  const id = nonce();
  await openChat(page);
  await ask(page, `[503 test] ${id} what is N+1`);
  await advanceUntil(page, async () => {
    await expect(page.getByText(ANSWER).first()).toBeVisible({ timeout: 500 });
  });
  expect(await firstRoundRequests(page, id)).toBe(2);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('503 always: an error after exactly one retry', async ({ page }) => {
  const id = nonce();
  await openChat(page);
  await ask(page, `[503 always] ${id} what is N+1`);
  await advanceUntil(page, async () => {
    await expect(alert(page, 'The LLM service had an error.')).toBeVisible({ timeout: 500 });
  });
  await expect(alert(page, 'Mock service unavailable')).toBeVisible();
  await page.clock.fastForward('02:00');
  expect(await firstRoundRequests(page, id)).toBe(2);
});

test('429: counts down the Retry-After, then retries and answers', async ({ page }) => {
  const id = nonce();
  await openChat(page);
  await ask(page, `[429 test] [retry-after 30] ${id} what is N+1`);
  const status = page.getByTestId('run-status');
  // The server's 30 s is honoured, not the 2-5 s default.
  await expect(status).toContainText(/Rate limited — retrying in (30|29|28)s/);
  await expect(status.getByRole('button', { name: 'Cancel' })).toBeVisible();
  expect(await firstRoundRequests(page, id)).toBe(1);
  await page.clock.fastForward('00:31');
  await expect(page.getByText(ANSWER).first()).toBeVisible();
  await expect(status).toHaveCount(0);
  expect(await firstRoundRequests(page, id)).toBe(2);
});

test('429 always: the rate-limit error after one retry', async ({ page }) => {
  const id = nonce();
  await openChat(page);
  await ask(page, `[429 always] ${id} what is N+1`);
  await expect(page.getByTestId('run-status')).toContainText('Rate limited — retrying in');
  await advanceUntil(
    page,
    async () => {
      await expect(alert(page, 'Rate limited.')).toBeVisible({ timeout: 500 });
    },
    1500,
  );
  expect(await firstRoundRequests(page, id)).toBe(2);
});

test('hung before the first chunk: times out after 60 s, no retry', async ({ page }) => {
  const id = nonce();
  await openChat(page);
  await ask(page, `[hang first] ${id} what is N+1`);
  await waitForRequests(page, id, 1);
  await page.clock.fastForward('00:59');
  await expect(alert(page, 'The LLM stopped responding.')).toHaveCount(0);
  await page.clock.fastForward('00:02');
  const banner = alert(page, 'The LLM stopped responding.');
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('No response within 60 seconds');
  await page.clock.fastForward('02:00');
  expect(await firstRoundRequests(page, id)).toBe(1);
});

test('hung mid-stream: times out after 30 s of silence and keeps the partial text', async ({
  page,
}) => {
  const id = nonce();
  await openChat(page);
  await ask(page, `[hang mid] ${id} what is N+1`);
  await expect(page.getByText(/Partial answer before the stall/)).toBeVisible();
  await page.clock.fastForward('00:29');
  await expect(alert(page, 'The LLM stopped responding.')).toHaveCount(0);
  await page.clock.fastForward('00:02');
  const banner = alert(page, 'The LLM stopped responding.');
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('No new text for 30 seconds');
  await expect(page.getByText(/Partial answer before the stall/)).toBeVisible();
  expect(await firstRoundRequests(page, id)).toBe(1);
});

test('buffered and split SSE events render the full answer', async ({ page }) => {
  await openChat(page);
  await ask(page, `[buffered sse] ${nonce()} what is N+1`);
  await expect(
    page.getByText('Buffered answer arrived intact — across split frames.'),
  ).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('slow answer: elapsed time and Cancel after 20 s, and Cancel stops it', async ({ page }) => {
  const id = nonce();
  await openChat(page);
  await ask(page, `[hang first] ${id} what is N+1`);
  await waitForRequests(page, id, 1);
  const status = page.getByTestId('run-status');
  await page.clock.fastForward('00:15');
  await expect(status).toHaveCount(0);
  await page.clock.fastForward('00:07');
  await expect(status).toContainText(/Waiting for the LLM… 0:2\d/);
  // One polite announcement for the transition; the counter itself is not a live region.
  await expect(page.getByRole('status').filter({ hasText: 'taking a while' })).toHaveCount(1);
  await expect(status.locator('[aria-live]')).toHaveCount(0);
  await status.getByRole('button', { name: 'Cancel' }).click();
  // The status area unmounts itself: focus moves to the composer, not <body>.
  await expect(page.getByLabel('Message the docs agent')).toBeFocused();
  await expect(page.getByText('Stopped.')).toBeVisible();
  await expect(status).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('a question sent mid-run is queued, a second is refused, and the first is sent after', async ({
  page,
}) => {
  const a = nonce();
  const b = nonce();
  const c = nonce();
  await openChat(page);
  await ask(page, `[429 test] [retry-after 30] ${a} first question`);
  await expect(page.getByTestId('run-status')).toContainText('Rate limited');

  await ask(page, `${b} second question`);
  const chip = page.getByTestId('queued-question');
  await expect(chip).toContainText('Queued — will send when the current answer finishes');
  // The announcement goes into an always-mounted status region, not the chip itself.
  await expect(page.getByTestId('queued-announce')).toContainText('Queued — will send');
  await expect(chip.locator('[role="status"]')).toHaveCount(0);
  await expect(chip).toContainText(b);
  const box = page.getByLabel('Message the docs agent');
  await expect(box).toHaveValue('');

  // A third while one is queued: an inline error, and the text stays in the composer.
  await ask(page, `${c} third question`);
  await expect(alert(page, 'One question is already queued')).toBeVisible();
  await expect(box).toHaveValue(`${c} third question`);

  // Removing the queued question frees the slot.
  await chip.getByRole('button', { name: 'Remove queued question' }).click();
  await expect(chip).toHaveCount(0);
  await expect(box).toBeFocused();
  await box.press('Enter');
  await expect(chip).toContainText(c);
  await expect(alert(page, 'One question is already queued')).toHaveCount(0);

  // The running answer finishes; the queued one is sent without another keypress.
  await page.clock.fastForward('00:31');
  await expect(page.getByText(`${c} third question`).first()).toBeVisible();
  await expect(page.getByText(ANSWER).first()).toBeVisible();
  await expect.poll(() => firstRoundRequests(page, c)).toBe(1);
  await expect(chip).toHaveCount(0);
  expect(await firstRoundRequests(page, b)).toBe(0);
});

test('a queued question is kept, not dropped, when the answer ahead of it is stopped', async ({
  page,
}) => {
  const a = nonce();
  const b = nonce();
  await openChat(page);
  await ask(page, `[hang first] ${a} first question`);
  await waitForRequests(page, a, 1);
  await ask(page, `${b} second question`);
  const chip = page.getByTestId('queued-question');
  await expect(chip).toContainText('Queued');
  await page.clock.fastForward('00:21');
  await page.getByTestId('run-status').getByRole('button', { name: 'Cancel' }).click();
  await expect(chip).toContainText('Not sent — the answer ahead of it was stopped.');
  expect(await firstRoundRequests(page, b)).toBe(0);
  await chip.getByRole('button', { name: 'Send now' }).click();
  await expect(page.getByLabel('Message the docs agent')).toBeFocused();
  await expect(page.getByText(ANSWER).first()).toBeVisible();
  await expect(chip).toHaveCount(0);
  expect(await firstRoundRequests(page, b)).toBe(1);
});
