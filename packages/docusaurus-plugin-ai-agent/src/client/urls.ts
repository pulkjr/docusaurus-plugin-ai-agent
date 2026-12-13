/**
 * URL hygiene (plan A6). Links typed by users, written by the model or brought
 * in by an import are untrusted. Only http(s) URLs, in-page anchors and paths
 * on this site may become an `href`; only a path on this site may become an
 * iframe `src`.
 */

const SCHEME = /^([a-z][a-z0-9+.-]*):/i;
// Browsers drop tabs and newlines inside URLs ("java\tscript:"), so any control
// character is suspect.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

/**
 * The URL if it is safe to use as a link, else null. Allows `https:`/`http:`
 * URLs, `#anchors`, `/paths` and relative paths; rejects `javascript:`,
 * `data:`, `vbscript:`, `mailto:` and every other scheme, and `//host` or
 * backslash forms that browsers treat as another host.
 */
export function safeHref(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const url = raw.trim();
  if (!url || CONTROL.test(url)) return null;
  if (/^[/\\]{2}/.test(url) || url.startsWith('/\\')) return null;
  const scheme = SCHEME.exec(url)?.[1]?.toLowerCase();
  if (scheme === undefined) return url; // #anchor, /path or relative path
  if (scheme !== 'http' && scheme !== 'https') return null;
  try {
    const u = new URL(url);
    return u.hostname ? url : null;
  } catch {
    return null;
  }
}

/** True for an absolute http(s) URL (e.g. a review link in another tool). */
export function isHttpUrl(raw: string | null | undefined): boolean {
  const url = safeHref(raw);
  return !!url && /^https?:/i.test(url);
}

/**
 * The path if it stays on this site (`/…`, no scheme or host), else null. Use
 * for iframe `src`: a page on another host must never be framed.
 */
export function sameSitePath(raw: string | null | undefined): string | null {
  const url = safeHref(raw);
  if (!url || !url.startsWith('/')) return null;
  return url;
}

/** The host of an absolute http(s) URL, e.g. to show where an external link goes. */
export function hostOf(raw: string): string | null {
  if (!isHttpUrl(raw)) return null;
  try {
    return new URL(raw.trim()).host;
  } catch {
    return null;
  }
}
