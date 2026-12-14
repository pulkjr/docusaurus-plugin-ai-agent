import React, { useEffect, useRef } from 'react';
import { useAgent } from '../../client/agentStore.js';
import Markdown from './Markdown.js';
import ToolActivity from './ToolActivity.js';
import StatusBanner from './StatusBanner.js';
import RunStatus from './RunStatus.js';
import QueuedQuestion from './QueuedQuestion.js';
import ProcedureTracker from './ProcedureTracker.js';
import QuickActions from './QuickActions.js';
import Composer from './Composer.js';
import ResumeBar from './ResumeBar.js';
import IncidentBar from './IncidentBar.js';
import ChatList from './ChatList.js';
import AnswerFeedback from './AnswerFeedback.js';
import Button from './Button.js';
import styles from './styles.module.css';

export default function ChatView({ variant }: { variant: 'panel' | 'page' }) {
  const { messages, apiKey, openKeyModal, running, chats } = useAgent();
  const hasOtherChats = chats.length > 1;
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [messages]);

  return (
    <div className={styles.chat} data-variant={variant} data-ai-agent-chat>
      <IncidentBar />
      <ResumeBar />
      <ProcedureTracker compact={variant === 'panel'} />
      <div className={styles.messages} aria-live="polite" aria-busy={running}>
        {!messages.length && (
          <div className={styles.empty}>
            <p>
              Ask a question about this page, a procedure, or anything in the docs. Answers cite
              their sources. Commands are quoted from the docs only.
            </p>
            {!apiKey && (
              <Button variant="primary" onClick={openKeyModal}>
                Add your API key to enable the agent
              </Button>
            )}
            {hasOtherChats && variant === 'panel' && (
              <section className={styles.recent} aria-label="Continue a recent chat">
                <p className={styles.recentLabel}>Or continue a recent chat:</p>
                <ChatList variant="menu" excludeActive limit={3} />
              </section>
            )}
          </div>
        )}
        {messages.map((m, i) => (
          <div key={m.id} className={styles.message} data-role={m.role}>
            {m.role === 'user' ? (
              <div className={styles.userBubble}>{m.content}</div>
            ) : (
              <>
                <ToolActivity tools={m.tools ?? []} />
                {m.content ? <Markdown>{m.content}</Markdown> : null}
                <AnswerFeedback
                  message={m}
                  question={
                    messages
                      .slice(0, i)
                      .reverse()
                      .find((x) => x.role === 'user')?.content ?? ''
                  }
                />
                {m.pending && !m.content && <div className={styles.typing}>Thinking…</div>}
                {m.error && m.error.kind === 'aborted' && (
                  <div className={styles.muted}>Stopped.</div>
                )}
              </>
            )}
          </div>
        ))}
        <div ref={endRef} />
      </div>
      <RunStatus />
      <StatusBanner />
      <QueuedQuestion />
      <QuickActions />
      <Composer autoFocus />
    </div>
  );
}
