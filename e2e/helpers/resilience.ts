import { expect, type Page } from '@playwright/test';

/** A fresh marker nonce, so tests never share the mock's per-message state. */
export const nonce = () => `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/**
 * Opens the full-page chat with a key, on a fake clock (the 20 s / 30 s / 60 s limits
 * would otherwise take real minutes). The fetches to the mock stay real.
 */
export async function openChat(page: Page) {
  await page.clock.install({ time: new Date('2026-12-01T09:00:00Z') });
  await page.addInitScript(() => {
    localStorage.setItem('ai-agent@/:onboardingDismissed', '1');
    localStorage.setItem('ai-agent@/:actor', 'Ana');
    localStorage.setItem('ai-agent@/:apiKey', 'test-key');
  });
  await page.goto('/chat');
  await expect(page.getByLabel('Message the docs agent')).toBeVisible();
}

export async function ask(page: Page, text: string) {
  const box = page.getByLabel('Message the docs agent');
  await box.fill(text);
  await box.press('Enter');
}

/** How many first-round requests the mock has seen for this nonce (a retry counts again). */
export async function firstRoundRequests(page: Page, id: string): Promise<number> {
  const res = await page.request.get('http://localhost:4010/__mock/requests');
  const all = (await res.json()) as { messages: { role: string; content: string }[] }[];
  return all.filter((b) => {
    const last = b.messages.at(-1);
    return last?.role === 'user' && String(last.content).includes(id);
  }).length;
}

/** Waits until the mock holds `n` first-round requests: the client's timers are armed by then. */
export async function waitForRequests(page: Page, id: string, n: number) {
  await expect.poll(() => firstRoundRequests(page, id)).toBe(n);
}

/**
 * Moves the fake clock forward in steps until `check` passes. Used where a timer is only
 * created after a real network reply (a retry delay), so one early jump could miss it.
 */
export async function advanceUntil(page: Page, check: () => Promise<void>, stepMs = 2000) {
  await expect(async () => {
    await page.clock.fastForward(stepMs);
    await check();
  }).toPass({ timeout: 20_000 });
}
