import { usePluginData } from '@docusaurus/useGlobalData';
import { PLUGIN_NAME, type ClientConfig } from '../shared/types.js';

export function useAiConfig(): ClientConfig {
  return usePluginData(PLUGIN_NAME) as ClientConfig;
}
