import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { usePluginData } from '@docusaurus/useGlobalData';
import { PLUGIN_NAME, type ClientConfig } from '../shared/types.js';
import { ensureEnvLoaded, getEnvState, subscribeEnv, type EnvState } from './envStore.js';
import { applyEnv, type AiConfig } from './envConfig.js';

export type { AiConfig, AiStatus } from './envConfig.js';

const LOADING: EnvState = { status: 'loading' };

/** The plugin's config, with the runtime environment file applied (D6). */
export function useAiConfig(): AiConfig {
  const base = usePluginData(PLUGIN_NAME) as ClientConfig;
  const subscribe = useCallback(
    (listener: () => void) => {
      ensureEnvLoaded(base.envFileUrl);
      return subscribeEnv(listener);
    },
    [base.envFileUrl],
  );
  const env = useSyncExternalStore(subscribe, getEnvState, () => LOADING);
  return useMemo(() => applyEnv(base, env), [base, env]);
}
