import React, { type ReactNode } from 'react';
import OriginalRoot from '@theme-init/Root';
import { AgentProvider } from '../client/agentStore.js';
import ApiKeyModal from './AiAgent/ApiKeyModal.js';
import IncidentWatcher from './AiAgent/IncidentWatcher.js';

export default function Root({ children }: { children: ReactNode }) {
  return (
    <AgentProvider>
      <OriginalRoot>{children}</OriginalRoot>
      <ApiKeyModal />
      <IncidentWatcher />
    </AgentProvider>
  );
}
