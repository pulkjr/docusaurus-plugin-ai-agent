import React from 'react';
import Layout from '@theme/Layout';
import Head from '@docusaurus/Head';
import { useAgent } from '../../client/agentStore.js';
import { useAiConfig } from '../../client/config.js';
import AiOffNotice from '../AiAgent/AiOffNotice.js';
import ChatView from '../AiAgent/ChatView.js';
import ChatList from '../AiAgent/ChatList.js';
import ModelSelect from '../AiAgent/ModelSelect.js';
import Button, { IconButton } from '../AiAgent/Button.js';
import { HelpIcon, KeyIcon, PlusIcon } from '../AiAgent/icons.js';
import styles from './styles.module.css';

/**
 * Full-page chat: your chats on the left, the active one on the right.
 * Shares chats with the navbar panel.
 */
export default function AiAgentChatPage() {
  const { newChat, openKeyModal, openHelp, activeChat, chats } = useAgent();
  const { aiEnabled } = useAiConfig();
  if (!aiEnabled) {
    return (
      <Layout title="Docs agent" description="Ask the documentation agent">
        <Head>
          <meta name="robots" content="noindex" />
        </Head>
        <main className={styles.offPage}>
          <h1>Docs agent</h1>
          <AiOffNotice />
        </main>
      </Layout>
    );
  }
  return (
    <Layout title="Docs agent" description="Ask the documentation agent">
      <Head>
        <meta name="robots" content="noindex" />
      </Head>
      <main className={styles.page}>
        <aside className={styles.sidebar} aria-label="Your chats">
          <div className={styles.sidebarHead}>
            <h2 className={styles.sidebarTitle}>Chats</h2>
            <Button icon={<PlusIcon size={14} />} onClick={() => newChat()}>
              New chat
            </Button>
          </div>
          <ChatList variant="manage" />
          {chats.length < 2 && (
            <p className={styles.sidebarHint}>
              Pulled into something else? Start a new chat. This one keeps your place and is here
              when you come back.
            </p>
          )}
        </aside>
        <section className={styles.main}>
          <header className={styles.header}>
            <h1 className={styles.title} title={activeChat.title}>
              {activeChat.title}
            </h1>
            <ModelSelect />
            <Button icon={<KeyIcon size={14} />} onClick={openKeyModal}>
              API key
            </Button>
            <IconButton label="Keyboard shortcuts and commands" onClick={openHelp}>
              <HelpIcon />
            </IconButton>
          </header>
          <div className={styles.chat}>
            <ChatView variant="page" />
          </div>
        </section>
      </main>
    </Layout>
  );
}
