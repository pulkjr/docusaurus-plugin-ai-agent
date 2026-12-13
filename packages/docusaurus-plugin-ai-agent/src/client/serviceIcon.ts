/**
 * Which icon a service shows (plan G4). Pure, so it is unit tested and shared
 * by the navbar dropdown and the services page.
 *
 * - A built-in name gives the inline SVG of that name.
 * - `_env/<path>.svg|png|webp|jpg|jpeg|gif` gives an image on this server, at
 *   `<baseUrl>_env/…`, so it works air-gapped and under CSP `img-src 'self'`.
 * - Anything else (remote or data: URLs, unknown names, a missing icon) gives
 *   the generic `link` icon. The parser reports the rejected values.
 */
import { classifyIcon, FALLBACK_ICON, type ServiceIconName } from '../shared/servicesFile.js';
import { sameSitePath } from './urls.js';

export type ResolvedServiceIcon =
  { kind: 'builtin'; name: ServiceIconName } | { kind: 'env'; src: string };

export function resolveServiceIcon(icon: unknown, baseUrl = '/'): ResolvedServiceIcon {
  const c = classifyIcon(icon);
  if (c.kind === 'builtin') return { kind: 'builtin', name: c.name };
  if (c.kind === 'env') {
    const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    const src = sameSitePath(base + c.path);
    if (src) return { kind: 'env', src };
  }
  return { kind: 'builtin', name: FALLBACK_ICON };
}
