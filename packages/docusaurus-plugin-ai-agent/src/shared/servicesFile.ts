/**
 * The services file (`ai-agent.services/v1`, plan G1 / Appendix D).
 *
 * It lists the tools of one environment (vCenters, service manager, monitoring,
 * backup consoles). It sits next to the environment file in `_env/`, outside the
 * build, and is read at page load with or without AI. This module has no
 * dependencies, so the browser and the `validate-env` CLI share it, and it must
 * agree with `schemas/ai-agent.services.v1.json` (a unit test checks both).
 *
 * Unlike the environment file, one bad item does not invalidate the file: the
 * item is dropped and reported as a problem, and the rest still show. Only a
 * wrong `schema` or a non-object root (or a missing `groups` list) makes the
 * whole file invalid. Unknown fields are ignored, so later versions stay additive.
 */

export const SERVICES_SCHEMA = 'ai-agent.services/v1';
/** Default location, relative to the site's baseUrl. */
export const DEFAULT_SERVICES_FILE = '_env/ai-agent.services.json';

/** The built-in icons (G4). They are inline SVG that follows the theme. */
export const SERVICE_ICON_NAMES = [
  'server',
  'cluster',
  'storage',
  'network',
  'database',
  'ticket',
  'monitor',
  'chart',
  'terminal',
  'shield',
  'backup',
  'book',
  'mail',
  'link',
] as const;
export type ServiceIconName = (typeof SERVICE_ICON_NAMES)[number];
/** What an unknown or missing icon shows. */
export const FALLBACK_ICON: ServiceIconName = 'link';
/** Image types an item may use from `_env/`. SVG is safe here: an `<img>` never runs its scripts. */
export const ENV_ICON_EXTENSIONS = ['svg', 'png', 'webp', 'jpg', 'jpeg', 'gif'] as const;

export interface ServiceItem {
  id: string;
  name: string;
  url: string;
  description?: string;
  /** A built-in name or an `_env/…` image path. Absent when missing or rejected. */
  icon?: string;
  tags?: string[];
  pinned?: boolean;
}

export interface ServiceGroup {
  id?: string;
  name: string;
  items: ServiceItem[];
}

export interface ServicesFile {
  schema: typeof SERVICES_SCHEMA;
  title?: string;
  groups: ServiceGroup[];
}

export interface ServicesParseResult {
  ok: boolean;
  /** Present when `ok`: the valid groups and items, in file order. */
  file?: ServicesFile;
  /** Skipped items and rejected icons (with their path), or why the file is invalid. */
  problems: string[];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

const ENV_ICON = new RegExp(`^_env/[^?#\\\\\\s]+\\.(${ENV_ICON_EXTENSIONS.join('|')})$`);
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f]/;
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
/** Query parameters that look like they carry a secret. The file is public. */
const SECRET_TOKENS = new Set([
  'token',
  'accesstoken',
  'secret',
  'password',
  'passwd',
  'pass',
  'pwd',
  'apikey',
  'signature',
  'sig',
  'credential',
  'credentials',
  'session',
  'sessionid',
  'sid',
  'bearer',
  'auth',
  'authorization',
  'jwt',
  'otp',
]);
const SECRET_SUFFIXES = ['token', 'secret', 'password', 'passwd', 'apikey', 'sessionid'];
const SECRET_WHOLE = new Set(['authcode', 'accesskey', 'secretkey', 'privatekey', 'clientkey']);
const KEY_PREFIXES = new Set(['api', 'access', 'secret', 'private', 'client', 'signing', 'auth']);

/**
 * Whether a query parameter or fragment key looks like it carries a secret. The name is split
 * into tokens (on `_ - .` and camelCase), so `sortKey`, `publicKey`, `hotkey`, `oauth_state`
 * and `author` pass, while `accessToken`, `api_key`, `client_secret`, `auth_code` do not.
 * A bare `key` or `code` is flagged; `key` after api/access/secret/private/client too.
 */
export function isSecretParam(name: string): boolean {
  const tokens = name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((t) => t.toLowerCase());
  if (!tokens.length) return false;
  const whole = tokens.join('');
  if (SECRET_WHOLE.has(whole) || SECRET_SUFFIXES.some((x) => whole.endsWith(x))) return true;
  if (tokens.some((t) => SECRET_TOKENS.has(t))) return true;
  if (tokens.length === 1 && (tokens[0] === 'key' || tokens[0] === 'code')) return true;
  for (let i = 1; i < tokens.length; i++) {
    if (tokens[i] === 'key' && KEY_PREFIXES.has(tokens[i - 1]!)) return true;
    if (tokens[i] === 'code' && ['auth', 'authorization', 'oauth'].includes(tokens[i - 1]!))
      return true;
  }
  return false;
}

export type IconClass =
  | { kind: 'builtin'; name: ServiceIconName }
  | { kind: 'env'; path: string }
  | { kind: 'none' }
  | { kind: 'rejected'; reason: string };

/**
 * Sorts an `icon` value: a built-in name, an `_env/…` image path (relative; no
 * `..`, `//`, backslash, scheme, query or fragment; svg, png, webp, jpg, jpeg or
 * gif in lower case), nothing, or rejected with the reason.
 */
export function classifyIcon(icon: unknown): IconClass {
  if (icon === undefined || icon === null || icon === '') return { kind: 'none' };
  if (typeof icon !== 'string') return { kind: 'rejected', reason: 'must be a string' };
  const v = icon.trim();
  if ((SERVICE_ICON_NAMES as readonly string[]).includes(v))
    return { kind: 'builtin', name: v as ServiceIconName };
  if (/^[a-z][a-z0-9+.-]*:/i.test(v) || /^[/\\]{2}/.test(v))
    return { kind: 'rejected', reason: 'must not be a remote URL; use a built-in name or _env/…' };
  if (/^[a-z][a-z0-9-]*$/i.test(v))
    return {
      kind: 'rejected',
      reason: `is not a built-in icon (${SERVICE_ICON_NAMES.join(', ')})`,
    };
  if (
    v.includes('%') ||
    v.includes('..') ||
    v.includes('//') ||
    v.includes('\\') ||
    CONTROL.test(v)
  )
    return { kind: 'rejected', reason: 'must not contain "..", "//", backslashes or % escapes' };
  if (!ENV_ICON.test(v))
    return {
      kind: 'rejected',
      reason: `must be a built-in name or an _env/… image (${ENV_ICON_EXTENSIONS.join(', ')}, lower case, no query)`,
    };
  return { kind: 'env', path: v };
}

/** Why a link cannot be listed, or null: http(s) only, no credentials, no secret-looking parameters. */
export function serviceUrlProblem(v: string): string | null {
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return 'must be an absolute http(s) URL';
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return 'must be an http(s) URL';
  if (!u.hostname) return 'must be an absolute http(s) URL';
  if (u.username || u.password) return 'must not contain credentials';
  for (const name of Array.from(u.searchParams.keys()))
    if (isSecretParam(name)) return `must not carry a secret in the query ("${name}")`;
  if (u.hash.length > 1) {
    const frag = u.hash.slice(1).replace(/^[?]/, '');
    for (const part of frag.split(/[&;]/)) {
      const name = part.split('=')[0] ?? '';
      let dec = name;
      try {
        dec = decodeURIComponent(name);
      } catch {
        /* keep the raw name */
      }
      if (part.includes('=') && isSecretParam(dec))
        return `must not carry a secret in the fragment ("${dec}")`;
    }
  }
  return null;
}

/** Validates a parsed services file. Problems name the JSON path. */
export function parseServicesFile(raw: unknown): ServicesParseResult {
  if (!isObj(raw)) return { ok: false, problems: ['the file must contain a JSON object'] };
  if (raw.schema !== SERVICES_SCHEMA)
    return { ok: false, problems: [`schema must be "${SERVICES_SCHEMA}"`] };
  if (!Array.isArray(raw.groups)) return { ok: false, problems: ['groups must be a list'] };

  const problems: string[] = [];
  const file: ServicesFile = { schema: SERVICES_SCHEMA, groups: [] };
  if (raw.title !== undefined) {
    if (typeof raw.title === 'string' && raw.title.trim() && raw.title.length <= 100)
      file.title = raw.title;
    else problems.push('title must be a non-empty string of at most 100 characters (ignored)');
  }

  const seen = new Set<string>();
  raw.groups.forEach((g: unknown, gi) => {
    const gp = `groups[${gi}]`;
    if (!isObj(g)) return void problems.push(`${gp} must be an object (skipped)`);
    if (typeof g.name !== 'string' || !g.name.trim() || g.name.length > 100)
      return void problems.push(
        `${gp}.name is required: a non-empty string of at most 100 characters (group skipped)`,
      );
    let groupId: string | undefined;
    if (g.id !== undefined) {
      if (typeof g.id === 'string' && ID.test(g.id) && g.id.length <= 100) groupId = g.id;
      else problems.push(`${gp}.id must be letters, digits, ".", "_" and "-" (ignored)`);
    }
    const group: ServiceGroup = { name: g.name, items: [] };
    if (groupId) group.id = groupId;
    if (!Array.isArray(g.items)) {
      problems.push(`${gp}.items must be a list (group skipped)`);
      return;
    }
    g.items.forEach((it: unknown, ii) => {
      const p = `${gp}.items[${ii}]`;
      const item = parseItem(it, p, seen, problems);
      if (item) group.items.push(item);
    });
    if (group.items.length) file.groups.push(group);
  });
  return { ok: true, file, problems };
}

function parseItem(
  it: unknown,
  p: string,
  seen: Set<string>,
  problems: string[],
): ServiceItem | null {
  if (!isObj(it)) {
    problems.push(`${p} must be an object (skipped)`);
    return null;
  }
  const bad: string[] = [];
  const text = (k: string, max: number, required: boolean): string | undefined => {
    const v = it[k];
    if (v === undefined) {
      if (required) bad.push(`${k} is required`);
      return undefined;
    }
    if (typeof v !== 'string' || !v.trim()) bad.push(`${k} must be a non-empty string`);
    else if (v.length > max) bad.push(`${k} must be at most ${max} characters`);
    else return v;
    return undefined;
  };
  const id = text('id', 100, true);
  if (id !== undefined && !ID.test(id))
    bad.push('id may contain letters, digits, ".", "_" and "-" only');
  else if (id !== undefined && seen.has(id)) bad.push(`id "${id}" is used twice`);
  const name = text('name', 200, true);
  const url = text('url', 2000, true);
  if (url !== undefined) {
    const why = serviceUrlProblem(url);
    if (why) bad.push(`url ${why}`);
  }
  const description = text('description', 500, false);
  let tags: string[] | undefined;
  if (it.tags !== undefined) {
    if (
      Array.isArray(it.tags) &&
      it.tags.length <= 20 &&
      it.tags.every((t) => typeof t === 'string' && t.trim() && t.length <= 40)
    )
      tags = it.tags as string[];
    else bad.push('tags must be a list of up to 20 short strings');
  }
  if (it.pinned !== undefined && typeof it.pinned !== 'boolean')
    bad.push('pinned must be true or false');

  if (bad.length || id === undefined || name === undefined || url === undefined) {
    for (const b of bad) problems.push(`${p}.${b} (item skipped)`);
    return null;
  }
  seen.add(id);
  const item: ServiceItem = { id, name, url };
  if (description !== undefined) item.description = description;
  if (tags) item.tags = tags;
  if (it.pinned === true) item.pinned = true;
  // A bad icon does not cost the item its place: it falls back to the generic link icon.
  const icon = classifyIcon(it.icon);
  if (icon.kind === 'rejected') problems.push(`${p}.icon ${icon.reason} (generic icon used)`);
  else if (icon.kind === 'builtin') item.icon = icon.name;
  else if (icon.kind === 'env') item.icon = icon.path;
  return item;
}
