/**
 * Browser storage scoped to one Docusaurus site, plus the record rules every
 * stored type follows (plan A3).
 *
 * Scoping: two sites served from one origin (e.g. https://docs.example.com/ops/
 * and https://docs.example.com/dev/) share one localStorage. Each site gets its
 * own key space by prefixing keys with its baseUrl:
 *     code uses     ai-agent:run:abc
 *     stored as     ai-agent@/ops/:run:abc
 * The rest of the plugin keeps using plain `ai-agent:` keys through the wrapper
 * from siteStorage(). Keys from before scoping are moved, once, to the first
 * site that loads after the upgrade.
 *
 * Records: every stored record carries `v`, its schema version (missing = 0).
 * Schemas only ever gain fields, so a record from a newer version still loads
 * here, and saving it keeps both its `v` and the fields this version does not
 * know. A record that cannot be read is moved aside to a quarantine key, never
 * deleted.
 */

const ROOT = 'ai-agent';
const PLAIN = `${ROOT}:`;
/** Which site took over the keys from before scoping. Outside every site's key space. */
export const LEGACY_CLAIM_KEY = `${ROOT}@:legacyClaimedBy`;
export const QUARANTINE_PREFIX = `${PLAIN}quarantine:`;

let siteBaseUrl = '/';
const migrated = new Set<string>();

/** Called once at startup by the plugin's client module. */
export function setSiteBaseUrl(baseUrl: string): void {
  let b = baseUrl.trim() || '/';
  if (!b.startsWith('/')) b = '/' + b;
  if (!b.endsWith('/')) b += '/';
  siteBaseUrl = b;
}

export const getSiteBaseUrl = () => siteBaseUrl;

/** Raw-key prefix of a site's key space, e.g. "ai-agent@/ops/:". */
export const sitePrefix = (baseUrl = siteBaseUrl) => `${ROOT}@${baseUrl}:`;

/** "ai-agent:run:abc" → "ai-agent@/ops/:run:abc". Keys outside "ai-agent:" are not scoped. */
export function scopeKey(key: string, baseUrl = siteBaseUrl): string {
  return key.startsWith(PLAIN) ? sitePrefix(baseUrl) + key.slice(PLAIN.length) : key;
}

/** The inverse of scopeKey, or undefined for a key that belongs to another site (or to no site). */
export function unscopeKey(raw: string, baseUrl = siteBaseUrl): string | undefined {
  const p = sitePrefix(baseUrl);
  return raw.startsWith(p) ? PLAIN + raw.slice(p.length) : undefined;
}

/**
 * A Storage that reads and writes one site's key space. key(i) and length see
 * only that site's keys, returned in their plain "ai-agent:" form.
 */
export function scopedStorage(base: Storage, baseUrl = siteBaseUrl): Storage {
  let cache: string[] | undefined;
  const own = (): string[] => {
    if (cache) return cache;
    const out: string[] = [];
    for (let i = 0; i < base.length; i++) {
      const raw = base.key(i);
      const k = raw === null ? undefined : unscopeKey(raw, baseUrl);
      if (k !== undefined) out.push(k);
    }
    cache = out;
    // Callers loop over key(i) < length; one listing serves the whole loop.
    queueMicrotask(() => (cache = undefined));
    return out;
  };
  const dirty = () => (cache = undefined);
  return {
    get length() {
      return own().length;
    },
    key: (i) => own()[i] ?? null,
    getItem: (k) => base.getItem(scopeKey(k, baseUrl)),
    setItem(k, v) {
      dirty();
      base.setItem(scopeKey(k, baseUrl), v);
    },
    removeItem(k) {
      dirty();
      base.removeItem(scopeKey(k, baseUrl));
    },
    clear() {
      for (const k of own().slice()) base.removeItem(scopeKey(k, baseUrl));
      dirty();
    },
  };
}

/**
 * Move keys from before scoping ("ai-agent:…") into this site's key space.
 * The first site to load claims them; other sites on the origin leave them.
 * A key is only removed once its copy is stored, and a scoped key that already
 * exists is never overwritten. Returns how many keys were moved.
 */
export function migrateLegacyKeys(base: Storage, baseUrl = siteBaseUrl): number {
  const claim = base.getItem(LEGACY_CLAIM_KEY);
  if (claim !== null && claim !== baseUrl) return 0;
  const legacy: string[] = [];
  for (let i = 0; i < base.length; i++) {
    const k = base.key(i);
    if (k?.startsWith(PLAIN)) legacy.push(k);
  }
  if (!legacy.length) return 0;
  let moved = 0;
  try {
    base.setItem(LEGACY_CLAIM_KEY, baseUrl);
    for (const k of legacy) {
      const value = base.getItem(k);
      if (value === null) continue;
      const scoped = scopeKey(k, baseUrl);
      if (base.getItem(scoped) === null) base.setItem(scoped, value);
      base.removeItem(k);
      moved++;
    }
  } catch {
    /* quota: what is left moves on a later load */
  }
  return moved;
}

/**
 * This site's localStorage (default) or sessionStorage, or undefined during
 * SSR or when the browser blocks storage.
 */
export function siteStorage(kind: 'local' | 'session' = 'local'): Storage | undefined {
  let base: Storage;
  try {
    if (typeof window === 'undefined') return undefined;
    base = kind === 'local' ? window.localStorage : window.sessionStorage;
    if (!base) return undefined;
  } catch {
    return undefined; // storage disabled by policy
  }
  const id = `${kind}${siteBaseUrl}`;
  if (!migrated.has(id)) {
    migrated.add(id);
    try {
      migrateLegacyKeys(base);
    } catch {
      /* ignore */
    }
  }
  return scopedStorage(base);
}

/**
 * Listen for changes other tabs make to this site's storage. The callback gets
 * the plain key, or null when the other tab cleared storage.
 */
export function onSiteStorage(cb: (key: string | null) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const listener = (e: StorageEvent) => {
    if (e.key === null) return cb(null);
    const k = unscopeKey(e.key);
    if (k !== undefined) cb(k);
  };
  window.addEventListener('storage', listener);
  return () => window.removeEventListener('storage', listener);
}

// ---------- Records ----------

export interface Versioned {
  /** Schema version of the stored record. Missing means 0 (before versions). */
  v?: number;
}

export const versionOf = (r: Versioned): number =>
  typeof r.v === 'number' && Number.isFinite(r.v) ? r.v : 0;

/** The record as it is stored: never lowers `v`, so a newer version's record stays marked as such. */
export function stamp<T extends Versioned>(r: T, current: number): T & { v: number } {
  return { ...r, v: Math.max(versionOf(r), current) };
}

export interface QuarantinedRecord {
  v: 1;
  /** The plain key the record was stored under. */
  key: string;
  /** Why it was set aside, e.g. "not JSON". */
  reason: string;
  at: number;
  /** The stored text, unchanged. */
  raw: string;
}

/**
 * Move an unreadable record aside so the plugin stops tripping over it, keeping
 * every byte. If the browser cannot store the copy, the original stays put.
 */
export function quarantine(
  store: Storage | undefined,
  key: string,
  reason: string,
  now = Date.now(),
): boolean {
  try {
    const raw = store?.getItem(key);
    if (!store || raw === null || raw === undefined) return false;
    const rec: QuarantinedRecord = { v: 1, key, reason, at: now, raw };
    let qKey = `${QUARANTINE_PREFIX}${key.slice(PLAIN.length)}@${now}`;
    for (let n = 1; store.getItem(qKey) !== null; n++) qKey = `${qKey.replace(/#\d+$/, '')}#${n}`;
    store.setItem(qKey, JSON.stringify(rec));
    store.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/** Records set aside as unreadable, oldest first. */
export function listQuarantined(store: Storage | undefined): QuarantinedRecord[] {
  const out: QuarantinedRecord[] = [];
  try {
    for (let i = 0; i < (store?.length ?? 0); i++) {
      const k = store?.key(i);
      if (!k?.startsWith(QUARANTINE_PREFIX)) continue;
      try {
        out.push(JSON.parse(store?.getItem(k) ?? 'null') as QuarantinedRecord);
      } catch {
        /* a quarantine record is ours and always JSON; skip if someone edited it */
      }
    }
  } catch {
    /* ignore */
  }
  return out.filter(Boolean).sort((a, b) => a.at - b.at);
}

/**
 * Read a JSON record. Missing → undefined. Not JSON, or not the right shape →
 * quarantined, then undefined.
 */
export function readRecord<T>(
  store: Storage | undefined,
  key: string,
  isValid: (v: unknown) => v is T,
): T | undefined {
  let raw: string | null;
  try {
    raw = store?.getItem(key) ?? null;
  } catch {
    return undefined;
  }
  if (raw === null) return undefined;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    quarantine(store, key, 'not JSON');
    return undefined;
  }
  if (isValid(v)) return v;
  quarantine(store, key, 'unexpected shape');
  return undefined;
}
