// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { keyStore } from '../src/client/keyStore.js';

describe('keyStore', () => {
  it('persists the key with no expiry until explicitly forgotten', () => {
    const cb = vi.fn();
    const unsub = keyStore.subscribe(cb);
    keyStore.setKey('  sk-abc  ');
    expect(keyStore.getKey()).toBe('sk-abc');
    expect(localStorage.getItem('ai-agent@/:apiKey')).toBe('sk-abc');
    expect(localStorage.getItem('ai-agent:apiKey')).toBeNull();
    vi.setSystemTime(Date.now() + 1000 * 60 * 60 * 24 * 30); // 30 days later
    expect(keyStore.getKey()).toBe('sk-abc');
    vi.useRealTimers();
    keyStore.forgetKey();
    expect(keyStore.getKey()).toBeNull();
    expect(cb).toHaveBeenCalledTimes(2);
    unsub();
  });

  it('stores model and onboarding state', () => {
    keyStore.setModel('gpt-x');
    expect(keyStore.getModel()).toBe('gpt-x');
    keyStore.setModel(null);
    expect(keyStore.getModel()).toBeNull();
    expect(keyStore.isOnboardingDismissed()).toBe(false);
    keyStore.dismissOnboarding();
    expect(keyStore.isOnboardingDismissed()).toBe(true);
  });
});
