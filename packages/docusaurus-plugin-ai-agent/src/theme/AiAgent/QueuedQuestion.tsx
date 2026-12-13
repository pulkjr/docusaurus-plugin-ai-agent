import React from 'react';
import { useAgent } from '../../client/agentStore.js';
import Button from './Button.js';
import styles from './styles.module.css';

/**
 * The question sent while an answer was running (plan B4). It goes out when that
 * answer finishes. If the answer failed or was stopped it is kept here, never
 * dropped, until the user sends or removes it.
 */
export default function QueuedQuestion() {
  const { queued, removeQueued, sendQueuedNow, running } = useAgent();
  if (!queued) return null;
  const held = queued.held;
  return (
    <div
      className={styles.queued}
      role="status"
      data-testid="queued-question"
      data-held={held ?? undefined}
    >
      <div className={styles.queuedBody}>
        <strong className={styles.queuedLabel}>
          {held
            ? `Not sent — the answer ahead of it ${held === 'stopped' ? 'was stopped' : 'failed'}.`
            : 'Queued — will send when the current answer finishes'}
        </strong>
        <span className={styles.queuedText}>{queued.request.display}</span>
      </div>
      {held && !running && (
        <Button variant="primary" onClick={sendQueuedNow}>
          Send now
        </Button>
      )}
      <Button onClick={removeQueued} aria-label="Remove queued question">
        Remove
      </Button>
    </div>
  );
}
