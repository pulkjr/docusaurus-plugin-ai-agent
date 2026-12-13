import React from 'react';
import { useAgent } from '../../client/agentStore.js';
import { focusComposer } from '../../client/focus.js';
import Button from './Button.js';
import styles from './styles.module.css';

/**
 * The question sent while an answer was running (plan B4). It goes out when that
 * answer finishes. If the answer failed or was stopped it is kept here, never
 * dropped, until the user sends or removes it.
 */
function queuedLabel(held: 'stopped' | 'failed' | null | undefined): string {
  return held
    ? `Not sent — the answer ahead of it ${held === 'stopped' ? 'was stopped' : 'failed'}.`
    : 'Queued — will send when the current answer finishes';
}

export default function QueuedQuestion() {
  const { queued, removeQueued, sendQueuedNow, running } = useAgent();
  const held = queued?.held;
  return queued ? (
    <div className={styles.queued} data-testid="queued-question" data-held={held ?? undefined}>
      <div className={styles.queuedBody}>
        <strong className={styles.queuedLabel}>{queuedLabel(held)}</strong>
        <span className={styles.queuedText}>{queued.request.display}</span>
      </div>
      {held && !running && (
        <Button
          variant="primary"
          onClick={(e) => {
            sendQueuedNow();
            focusComposer(e.currentTarget);
          }}
        >
          Send now
        </Button>
      )}
      <Button
        onClick={(e) => {
          removeQueued();
          focusComposer(e.currentTarget);
        }}
        aria-label="Remove queued question"
      >
        Remove
      </Button>
    </div>
  ) : null;
}

/** Rendered once, in Root: an always-mounted empty polite region that announces the queue. */
export function QueueAnnouncer() {
  const { queued } = useAgent();
  return (
    <div role="status" className={styles.visuallyHidden} data-testid="queued-announce">
      {queued ? queuedLabel(queued.held) : ''}
    </div>
  );
}
