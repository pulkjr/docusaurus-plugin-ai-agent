import { useCallback, useSyncExternalStore } from 'react';
import { usePluginData } from '@docusaurus/useGlobalData';
import { PLUGIN_NAME, type ClientConfig } from '../shared/types.js';
import {
  ensureServicesLoaded,
  getServicesState,
  subscribeServices,
  type ServicesState,
} from './servicesStore.js';

export type { ServicesState } from './servicesStore.js';

const LOADING: ServicesState = { status: 'loading' };

/**
 * The environment's services (plan G1). Works with AI on or off. SSR renders
 * `loading`; the file is fetched on the client, once per page load.
 */
export function useServices(): ServicesState {
  const base = usePluginData(PLUGIN_NAME) as ClientConfig;
  const subscribe = useCallback(
    (listener: () => void) => {
      ensureServicesLoaded(base.servicesFileUrl);
      return subscribeServices(listener);
    },
    [base.servicesFileUrl],
  );
  return useSyncExternalStore(subscribe, getServicesState, () => LOADING);
}
