/**
 * Secret redaction (plan A1). One `maskSecrets()` runs wherever text leaves the
 * browser: every LLM request, the after-action report (print, Markdown, copy),
 * JSON and ADO exports, email drafts and mailto links. Records in this browser
 * keep what was typed; only what goes out is masked.
 *
 * Each pattern keeps enough context to read ("password=****", "Bearer ****") and
 * replaces only the secret. Masked text never matches again, so masking twice
 * changes nothing.
 */

import { keyStore } from './keyStore.js';

interface SecretPattern {
  label: string;
  re: RegExp;
  mask: (match: string, ...groups: string[]) => string;
}

const STARS = '****';
/** The value after a separator; never `****` itself, so masking is idempotent. */
const VALUE = String.raw`(?!\*{3,})`;

/**
 * `password=x` / `token: x` mask any value. After a plain space the value must
 * look like a secret (6+ characters with a digit or symbol), so prose such as
 * "reset the password in the UI" or "Token expired" is left alone.
 */
function keyed(words: string): RegExp {
  return new RegExp(
    String.raw`\b(${words})\b(?:(\s*[:=]\s*)${VALUE}(\S+)|(\s+)${VALUE}(?=\S*[\d!@#$%^&*_+=~])(\S{6,}))`,
    'gi',
  );
}
const keyedMask = (_m: string, k: string, sepA?: string, _a?: string, sepB?: string) =>
  `${k}${sepA ?? sepB ?? ''}${STARS}`;

const SECRET_PATTERNS: SecretPattern[] = [
  {
    label: 'private key',
    re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
    mask: () => '-----PRIVATE KEY REMOVED-----',
  },
  {
    label: 'JWT',
    re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
    mask: () => `eyJ${STARS}`,
  },
  {
    label: 'API key',
    re: /\b(sk-(?:proj-|ant-)?)[A-Za-z0-9_-]{16,}/g,
    mask: (_m, prefix) => `${prefix}${STARS}`,
  },
  {
    label: 'GitHub token',
    re: /\b(gh[pousr]_|github_pat_)[A-Za-z0-9_]{20,}/g,
    mask: (_m, prefix) => `${prefix}${STARS}`,
  },
  { label: 'AWS access key', re: /\bAKIA[0-9A-Z]{16}\b/g, mask: () => `AKIA${STARS}` },
  {
    label: 'SAS signature',
    re: new RegExp(String.raw`([?&;]sig=)${VALUE}[A-Za-z0-9%+/=_-]{8,}`, 'gi'),
    mask: (_m, k) => `${k}${STARS}`,
  },
  {
    label: 'password in URL',
    re: /\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)(?!\*{3,})[^\s@/]+(@)/gi,
    mask: (_m, before, at) => `${before}${STARS}${at}`,
  },
  {
    label: 'authorization header',
    re: new RegExp(
      String.raw`\b(Authorization\s*:\s*(?:(?:Basic|Bearer|Token|Digest|Negotiate)\s+)?)${VALUE}(?!(?:Basic|Bearer|Token|Digest|Negotiate)\s)[^\s"',;]+`,
      'gi',
    ),
    mask: (_m, k) => `${k}${STARS}`,
  },
  {
    label: 'connection string secret',
    re: new RegExp(
      // Only inside `key=value;key=value` strings; `password=x` alone is the generic rule.
      String.raw`(?<=;\s*)((?:Password|Pwd|AccountKey|SharedAccessKey|SharedAccessSignature)\s*=\s*)${VALUE}[^;"'\s]+`,
      'gi',
    ),
    mask: (_m, k) => `${k}${STARS}`,
  },
  {
    label: 'password option',
    re: new RegExp(
      String.raw`(\b(?:mysql|mysqldump|mysqladmin|mariadb|mariadb-dump)\b[^\n]*?\s-p)${VALUE}([^\s-]\S*)`,
      'g',
    ),
    mask: (_m, k) => `${k}${STARS}`,
  },
  {
    label: 'bearer token',
    re: /\b(Bearer\s+)(?!\*{3,})[A-Za-z0-9._~+/-]{12,}=*/g,
    mask: (_m, k) => `${k}${STARS}`,
  },
  {
    label: 'password',
    re: keyed(String.raw`pass(?:word|wd)?|pwd`),
    mask: keyedMask,
  },
  {
    label: 'token or key',
    re: keyed(String.raw`token|secret|api[_-]?key|access[_-]?key|client[_-]?secret`),
    mask: keyedMask,
  },
];

/** Kinds of secret that seem to be in the text (empty when none). */
export function findSecrets(text: string): string[] {
  const out = new Set<string>();
  for (const { label, re } of SECRET_PATTERNS) {
    re.lastIndex = 0;
    if (re.test(text)) out.add(label);
  }
  return Array.from(out);
}

/** Shorter keys would mask ordinary words, so they are left to the shape patterns. */
const MIN_KNOWN_LENGTH = 8;

/** Matches the encoded key; %XX escapes may be upper or lower case, the rest is exact. */
function encodedKeyRe(encoded: string): RegExp {
  const src = encoded
    .split(/(%[0-9A-Fa-f]{2})/)
    .map((part) =>
      /^%[0-9A-Fa-f]{2}$/.test(part)
        ? `%(?:${part.slice(1).toUpperCase()}|${part.slice(1).toLowerCase()})`
        : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    )
    .join('');
  return new RegExp(src, 'g');
}

/**
 * The key this browser holds, read when masking so a rotated key is picked up at
 * once. Its exact text and its URL-encoded form become ****, whatever they look
 * like (a proxy's opaque token matches no pattern below).
 */
function maskKnownKey(text: string): string {
  const key = ((): string | null => {
    try {
      return keyStore.getKey()?.trim() ?? null;
    } catch {
      return null;
    }
  })();
  if (!key || key.length < MIN_KNOWN_LENGTH) return text;
  let s = text.split(key).join(STARS);
  const encoded = encodeURIComponent(key);
  if (encoded !== key) s = s.replace(encodedKeyRe(encoded), STARS);
  return s;
}

/** Replace what findSecrets finds with ****, keeping the label ("password=****"). */
export function maskSecrets(text: string): string {
  let s = maskKnownKey(text);
  for (const { re, mask } of SECRET_PATTERNS) {
    re.lastIndex = 0;
    s = s.replace(re, mask as (m: string, ...g: string[]) => string);
  }
  return s;
}

/**
 * Masks every string in a JSON-like value (object keys are kept). Use this for
 * exports instead of masking serialized JSON, where a pattern could swallow a
 * closing quote.
 */
export function maskDeep<T>(value: T): T {
  if (typeof value === 'string') return maskSecrets(value) as T;
  if (Array.isArray(value)) return value.map((v) => maskDeep(v)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = maskDeep(v);
    return out as T;
  }
  return value;
}
