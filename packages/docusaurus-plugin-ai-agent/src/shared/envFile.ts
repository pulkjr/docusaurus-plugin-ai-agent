/**
 * The environment file (`ai-agent.env/v1`, plan D6 / Appendix C).
 *
 * One build is deployed to every environment. What differs per environment (the
 * LLM endpoint, unlock URL, ITSM links, CI list, AI on/off) lives in a JSON file
 * on the web server, outside source control, fetched at page load. This module
 * validates it. It has no dependencies, so the browser and the `validate-env`
 * CLI share it, and it must agree with `schemas/ai-agent.env.v1.json` (a unit
 * test checks both against the same fixtures).
 *
 * Unknown fields are ignored everywhere, so later versions stay additive.
 */

export const ENV_SCHEMA = 'ai-agent.env/v1';
/** Default location, relative to the site's baseUrl. */
export const DEFAULT_ENV_FILE = '_env/ai-agent.env.json';

export interface EnvLinks {
  itsmIncident?: string;
  itsmChange?: string;
  itsmProblem?: string;
  adoWorkItem?: string;
  docIssue?: string;
}

export interface EnvCmdbItem {
  id: string;
  name: string;
  type?: string;
  service?: string;
}

export interface EnvFile {
  schema: typeof ENV_SCHEMA;
  environment?: { name?: string; label?: string; airGapped?: boolean };
  ai?: {
    enabled?: boolean;
    endpoint?: string;
    chatModel?: string;
    modelAllowlist?: string[];
    embeddingModel?: string;
    apiKeyCheckPath?: string;
    apiKeyHelpUrl?: string;
    apiKeyUnlockUrl?: string;
    message?: string | null;
  };
  links?: EnvLinks;
  cmdb?: { items?: EnvCmdbItem[]; url?: string | null };
  minPluginVersion?: string;
}

export type EnvParseResult = { ok: true; env: EnvFile } | { ok: false; errors: string[] };

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

function parseUrl(v: string): URL | null {
  try {
    return new URL(v);
  } catch {
    return null;
  }
}

/** `https:` anywhere, `http:` only for localhost; no credentials, query or fragment. */
export function endpointProblem(v: string): string | null {
  const u = parseUrl(v);
  if (!u) return 'is not an absolute URL';
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && LOCAL_HOSTS.has(u.hostname)))
    return 'must use https (http is allowed for localhost only)';
  if (u.username || u.password) return 'must not contain credentials';
  if (u.search || u.hash) return 'must not contain a query or fragment';
  return null;
}

/** A site path (`/docs/…`) or an http(s) URL. Never javascript:, data: or `//host`. */
function isPathOrHttpUrl(v: string): boolean {
  if (v.startsWith('/')) return !v.startsWith('//') && !v.startsWith('/\\');
  const u = parseUrl(v);
  return !!u && (u.protocol === 'https:' || u.protocol === 'http:');
}

/** A path on the same server: absolute (`/…`) or relative, never a scheme or `//host`. */
function isServerPath(v: string): boolean {
  return !/^[a-z][a-z0-9+.-]*:/i.test(v) && !/^[/\\]{2}/.test(v);
}

/** An http(s) URL template; `{id}`-style placeholders are allowed anywhere. */
function isHttpTemplate(v: string, allowMailto = false): boolean {
  const u = parseUrl(v.replace(/\{[a-zA-Z]+\}/g, 'x'));
  if (!u) return false;
  return (
    u.protocol === 'https:' || u.protocol === 'http:' || (allowMailto && u.protocol === 'mailto:')
  );
}

const VERSION = /^\d+\.\d+\.\d+$/;

/** Compares x.y.z versions, ignoring any pre-release or build suffix. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) =>
    v
      .split(/[-+]/)[0]!
      .split('.')
      .map((n) => Number(n) || 0);
  const pa = parts(a);
  const pb = parts(b);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

/** Validates a parsed environment file. Errors name the JSON path. */
export function parseEnvFile(raw: unknown): EnvParseResult {
  const errors: string[] = [];
  const err = (path: string, msg: string) => errors.push(`${path} ${msg}`);
  const str = (o: Obj, k: string, path: string, max = 500): string | undefined => {
    const v = o[k];
    if (v === undefined) return undefined;
    if (typeof v !== 'string' || !v.trim()) err(`${path}.${k}`, 'must be a non-empty string');
    else if (v.length > max) err(`${path}.${k}`, `must be at most ${max} characters`);
    else return v;
    return undefined;
  };
  const bool = (o: Obj, k: string, path: string) => {
    if (o[k] !== undefined && typeof o[k] !== 'boolean')
      err(`${path}.${k}`, 'must be true or false');
  };
  const section = (o: Obj, k: string): Obj | undefined => {
    const v = o[k];
    if (v === undefined) return undefined;
    if (!isObj(v)) {
      err(k, 'must be an object');
      return undefined;
    }
    return v;
  };

  if (!isObj(raw)) return { ok: false, errors: ['the file must contain a JSON object'] };
  if (raw.schema !== ENV_SCHEMA) {
    return { ok: false, errors: [`schema must be "${ENV_SCHEMA}"`] };
  }

  const environment = section(raw, 'environment');
  if (environment) {
    const name = str(environment, 'name', 'environment', 60);
    if (name !== undefined && !/^[a-z0-9][a-z0-9._-]*$/i.test(name))
      err('environment.name', 'may contain letters, digits, ".", "_" and "-" only');
    str(environment, 'label', 'environment', 60);
    bool(environment, 'airGapped', 'environment');
  }

  const ai = section(raw, 'ai');
  if (ai) {
    bool(ai, 'enabled', 'ai');
    const endpoint = str(ai, 'endpoint', 'ai');
    if (endpoint !== undefined) {
      const problem = endpointProblem(endpoint);
      if (problem) err('ai.endpoint', problem);
    }
    const chatModel = str(ai, 'chatModel', 'ai', 200);
    if (ai.enabled !== false) {
      if (ai.endpoint === undefined) err('ai.endpoint', 'is required unless ai.enabled is false');
      if (ai.chatModel === undefined) err('ai.chatModel', 'is required unless ai.enabled is false');
    }
    if (ai.modelAllowlist !== undefined) {
      const list = ai.modelAllowlist;
      if (!Array.isArray(list) || list.some((m) => typeof m !== 'string' || !m.trim()))
        err('ai.modelAllowlist', 'must be a list of model ids');
      else if (chatModel && list.length && !list.includes(chatModel))
        err('ai.modelAllowlist', `must include ai.chatModel ("${chatModel}")`);
    }
    str(ai, 'embeddingModel', 'ai', 200);
    const checkPath = str(ai, 'apiKeyCheckPath', 'ai', 200);
    if (checkPath !== undefined && !/^\/[^\s?#]*$/.test(checkPath))
      err('ai.apiKeyCheckPath', 'must be a path such as /models');
    for (const k of ['apiKeyHelpUrl', 'apiKeyUnlockUrl']) {
      const v = str(ai, k, 'ai', 2000);
      if (v !== undefined && !isPathOrHttpUrl(v))
        err(`ai.${k}`, 'must be a site path (/…) or an http(s) URL');
    }
    if (ai.message !== undefined && ai.message !== null) str(ai, 'message', 'ai', 500);
  }

  const links = section(raw, 'links');
  if (links) {
    for (const k of ['itsmIncident', 'itsmChange', 'itsmProblem', 'adoWorkItem', 'docIssue']) {
      const v = str(links, k, 'links', 2000);
      if (v !== undefined && !isHttpTemplate(v, k === 'docIssue'))
        err(
          `links.${k}`,
          k === 'docIssue' ? 'must be an http(s) or mailto: URL' : 'must be an http(s) URL',
        );
    }
  }

  const cmdb = section(raw, 'cmdb');
  if (cmdb) {
    if (cmdb.items !== undefined) {
      if (!Array.isArray(cmdb.items)) err('cmdb.items', 'must be a list');
      else
        cmdb.items.forEach((item: unknown, i) => {
          const path = `cmdb.items[${i}]`;
          if (!isObj(item)) return err(path, 'must be an object');
          if (item.id === undefined) err(`${path}.id`, 'is required');
          if (item.name === undefined) err(`${path}.name`, 'is required');
          str(item, 'id', path, 100);
          str(item, 'name', path, 200);
          str(item, 'type', path, 100);
          str(item, 'service', path, 200);
        });
    }
    if (cmdb.url !== undefined && cmdb.url !== null) {
      const v = str(cmdb, 'url', 'cmdb', 2000);
      if (v !== undefined && !isServerPath(v)) err('cmdb.url', 'must be a path on this server');
    }
  }

  if (raw.minPluginVersion !== undefined) {
    if (typeof raw.minPluginVersion !== 'string' || !VERSION.test(raw.minPluginVersion))
      err('minPluginVersion', 'must be a version such as 0.1.0');
  }

  return errors.length ? { ok: false, errors } : { ok: true, env: raw as unknown as EnvFile };
}

/** Why AI is off for a valid file, or null when it is on. */
export function aiOffReason(env: EnvFile, pluginVersion: string): string | null {
  if (!env.ai) return 'The environment file has no "ai" section, so AI is off.';
  if (env.ai.enabled === false) return 'AI is turned off in the environment file.';
  if (env.minPluginVersion && compareVersions(pluginVersion, env.minPluginVersion) < 0)
    return `The environment requires plugin version ${env.minPluginVersion} or newer; this site runs ${pluginVersion}.`;
  return null;
}
