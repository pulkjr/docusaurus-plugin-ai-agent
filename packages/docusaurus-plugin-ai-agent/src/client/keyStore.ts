/**
 * Browser-side persistence for the user's API key, selected model and
 * onboarding state. The key does NOT expire: it stays until the user clears
 * site data or explicitly chooses "Forget key". Keys are scoped to the site
 * (siteStorage), so two sites on one origin never share a key.
 */
import { onSiteStorage, siteStorage } from './siteStorage.js';

const KEY = 'ai-agent:apiKey';
const MODEL = 'ai-agent:model';
const ONBOARDED = 'ai-agent:onboardingDismissed';
const EVENT = 'ai-agent:storage';

const storage = (): Storage | undefined => siteStorage('local');

function set(name: string, value: string | null) {
  const s = storage();
  if (!s) return;
  if (value === null) s.removeItem(name);
  else s.setItem(name, value);
  window.dispatchEvent(new Event(EVENT));
}

export const keyStore = {
  getKey: (): string | null => storage()?.getItem(KEY) ?? null,
  setKey: (key: string) => set(KEY, key.trim()),
  /** Only call after the user has explicitly confirmed. */
  forgetKey: () => set(KEY, null),
  getModel: (): string | null => storage()?.getItem(MODEL) ?? null,
  setModel: (model: string | null) => set(MODEL, model),
  isOnboardingDismissed: () => storage()?.getItem(ONBOARDED) === '1',
  dismissOnboarding: () => set(ONBOARDED, '1'),
  subscribe(cb: () => void): () => void {
    if (typeof window === 'undefined') return () => {};
    const off = onSiteStorage(() => cb()); // other tabs
    window.addEventListener(EVENT, cb); // this tab
    return () => {
      off();
      window.removeEventListener(EVENT, cb);
    };
  },
};
