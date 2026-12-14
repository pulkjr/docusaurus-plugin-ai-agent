import React, { useEffect, useRef } from 'react';
import Link from '@docusaurus/Link';
import { useLocation } from '@docusaurus/router';
import { useAgent } from '../../client/agentStore.js';
import { useAiConfig } from '../../client/config.js';
import ChatView from './ChatView.js';
import ChatSwitcher from './ChatSwitcher.js';
import WorkTracker from './WorkTracker.js';
import IncidentClock from './IncidentClock.js';
import EnvToolsMenu from './EnvToolsMenu.js';
import MobileMenuItems from './MobileMenuItems.js';
import { IconButton } from './Button.js';
import { AgentIcon, CloseIcon, ExpandIcon, HelpIcon, KeyIcon, PlusIcon } from './icons.js';
import styles from './styles.module.css';

/**
 * Navbar item `type: 'custom-aiAgent'`: the step tracker (when `worklog` is on)
 * followed by the agent icon button + dropdown chat panel.
 */
export default function AiAgentNavbarItem({ mobile }: { mobile?: boolean; position?: string }) {
  const { worklog } = useAiConfig();
  if (mobile) return <MobileMenuItems />;
  return (
    <>
      <IncidentClock />
      {worklog.enabled && <WorkTracker />}
      <EnvToolsMenu />
      <AgentItem />
    </>
  );
}

function AgentItem() {
  const config = useAiConfig();
  const {
    panelOpen,
    setPanelOpen,
    newChat,
    openKeyModal,
    keyModalOpen,
    apiKey,
    helpOpen,
    openHelp,
  } = useAgent();
  const wrapRef = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();
  const onChatPage = pathname === config.chatPageRoute;

  useEffect(() => {
    if (!panelOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !keyModalOpen && !helpOpen) setPanelOpen(false);
    };
    const onClick = (e: MouseEvent) => {
      const t = e.target as Node;
      if (keyModalOpen || wrapRef.current?.contains(t)) return;
      if ((t as Element).closest?.('dialog')) return;
      setPanelOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClick);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onClick);
    };
  }, [panelOpen, keyModalOpen, helpOpen, setPanelOpen]);

  useEffect(() => {
    if (onChatPage) setPanelOpen(false);
  }, [onChatPage, setPanelOpen]);

  if (!config.aiEnabled) return null;

  return (
    <div className={`navbar__item ${styles.navItem} ${styles.narrowHost}`} ref={wrapRef}>
      <button
        type="button"
        className={styles.agentButton}
        aria-label="Open docs agent"
        aria-expanded={panelOpen}
        aria-haspopup="dialog"
        title="Docs agent"
        onClick={() => setPanelOpen(!panelOpen)}
      >
        <AgentIcon size={22} />
        {!apiKey && <span className={styles.badgeDot} aria-hidden />}
      </button>
      {panelOpen && (
        <div className={styles.panel} role="dialog" aria-label="Docs agent">
          <div className={styles.panelHeader}>
            <AgentIcon size={18} className={styles.panelIcon} />
            <ChatSwitcher onNavigate={() => setPanelOpen(false)} />
            <IconButton label="New chat" onClick={() => newChat()}>
              <PlusIcon />
            </IconButton>
            <IconButton label="API key" onClick={openKeyModal}>
              <KeyIcon />
            </IconButton>
            <IconButton label="Keyboard shortcuts and commands" onClick={openHelp}>
              <HelpIcon />
            </IconButton>
            <Link
              className={styles.iconButton}
              to={config.chatPageRoute}
              aria-label="Open in full page"
              title="Open in full page"
              onClick={() => setPanelOpen(false)}
            >
              <ExpandIcon />
            </Link>
            <IconButton label="Close" onClick={() => setPanelOpen(false)}>
              <CloseIcon />
            </IconButton>
          </div>
          <ChatView variant="panel" />
        </div>
      )}
    </div>
  );
}
