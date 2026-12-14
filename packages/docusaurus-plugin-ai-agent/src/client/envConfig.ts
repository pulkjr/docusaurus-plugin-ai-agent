/** Applies the environment file to the build-time config. Pure, so it is unit-tested. */
import type { ClientConfig } from '../shared/types.js';
import { aiOffReason, type EnvCmdbItem, type EnvFile, type EnvLinks } from '../shared/envFile.js';
import type { EnvState } from './envStore.js';

export interface AiStatus {
  /** `loading` until the environment file has been read (and during SSR). */
  state: 'loading' | 'on' | 'off';
  /** Why AI is off, in words for /about and the chat page. */
  reason?: string;
  /** Validation errors when the file is invalid. */
  errors?: string[];
}

/** Build-time config with the environment file applied. */
export interface AiConfig extends ClientConfig {
  aiStatus: AiStatus;
  envState: EnvState;
  /** Site-wide notice from `ai.message`, e.g. proxy maintenance. */
  aiMessage?: string;
  environment?: EnvFile['environment'];
  links?: EnvLinks;
  cmdb?: { items: EnvCmdbItem[]; url?: string };
}

/**
 * The `environment` stamp added to every export (additive, no schema change):
 * `{ environment: { label } }`, or nothing when the label is unknown. The label
 * comes from the runtime environment file, never the build.
 */
export function environmentStamp(label?: string | null): { environment?: { label: string } } {
  const l = label?.trim();
  return l ? { environment: { label: l } } : {};
}

/** Applies an environment file state to the build-time config. Pure, for tests. */
export function applyEnv(base: ClientConfig, env: EnvState): AiConfig {
  const off = (reason?: string, errors?: string[]): AiConfig => ({
    ...base,
    aiEnabled: false,
    endpoint: undefined,
    aiStatus: { state: env.status === 'loading' ? 'loading' : 'off', reason, errors },
    envState: env,
  });
  switch (env.status) {
    case 'loading':
      return off();
    case 'missing':
      return off(
        `No environment file was found at ${env.url}, so AI is off.${env.hint ? ' ' + env.hint : ''}`,
      );
    case 'invalid':
      return off(`The environment file at ${env.url} is not valid, so AI is off.`, env.errors);
    case 'error':
      return off(
        `The environment file at ${env.url} could not be read, so AI is off. ${env.message}`,
      );
  }
  const file = env.env;
  const ai = file.ai;
  const shared = {
    environment: file.environment,
    links: file.links,
    cmdb: file.cmdb ? { items: file.cmdb.items ?? [], url: file.cmdb.url ?? undefined } : undefined,
    aiMessage: ai?.message ?? undefined,
  };
  const reason = aiOffReason(file, base.pluginVersion);
  if (reason || !ai?.endpoint || !ai.chatModel) {
    return { ...off(reason ?? 'AI is not configured in the environment file.'), ...shared };
  }
  return {
    ...base,
    ...shared,
    aiEnabled: true,
    endpoint: ai.endpoint.replace(/\/+$/, ''),
    chatModel: ai.chatModel,
    embeddingModel: ai.embeddingModel ?? base.embeddingModel,
    modelAllowlist: ai.modelAllowlist ?? base.modelAllowlist,
    apiKeyCheckPath: ai.apiKeyCheckPath ?? base.apiKeyCheckPath,
    apiKeyHelpUrl: ai.apiKeyHelpUrl ?? base.apiKeyHelpUrl,
    apiKeyUnlockUrl: ai.apiKeyUnlockUrl ?? base.apiKeyUnlockUrl,
    aiStatus: { state: 'on' },
    envState: env,
  };
}
