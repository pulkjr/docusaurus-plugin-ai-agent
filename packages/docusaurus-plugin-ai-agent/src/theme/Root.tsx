import React, { type ReactNode } from 'react';
import OriginalRoot from '@theme-init/Root';
import { AgentProvider } from '../client/agentStore.js';
import ApiKeyModal from './AiAgent/ApiKeyModal.js';
import HelpDialog from './AiAgent/HelpDialog.js';
import ReportDialog from './AiAgent/ReportDialog.js';
import ReportProblem from './AiAgent/ReportProblem.js';
import IncidentWatcher from './AiAgent/IncidentWatcher.js';
import EnvNotice from './AiAgent/EnvNotice.js';
import { QueueAnnouncer } from './AiAgent/QueuedQuestion.js';
import DocsUpdatedNotice from './AiAgent/DocsUpdatedNotice.js';

export default function Root({ children }: { children: ReactNode }) {
  return (
    <AgentProvider>
      <EnvNotice />
      <DocsUpdatedNotice />
      <QueueAnnouncer />
      <OriginalRoot>{children}</OriginalRoot>
      <ApiKeyModal />
      <HelpDialog />
      <ReportDialog />
      <ReportProblem />
      <IncidentWatcher />
    </AgentProvider>
  );
}
