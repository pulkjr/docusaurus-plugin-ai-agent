/**
 * Browser-side persistence for the user's API key, selected model and
 * onboarding state. The key does NOT expire: it stays until the user clears
 * site data or explicitly chooses "Forget key".
 */
const KEY = 'ai-agent:apiKey';
const MODEL = 'ai-agent:model';
const ONBOARDED = 'ai-agent:onboardingDismissed';
const EVENT = 'ai-agent:storage';

function storage(): Storage | undefined {
  try {
    return typeof window !== 'undefined' ? window.localStorage : undefined;
  } catch {
    return undefined; // e.g. storage disabled by policy
  }
}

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
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key.startsWith('ai-agent:')) cb();
    };
    window.addEventListener('storage', onStorage); // other tabs
    window.addEventListener(EVENT, cb); // this tab
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(EVENT, cb);
    };
  },
};
