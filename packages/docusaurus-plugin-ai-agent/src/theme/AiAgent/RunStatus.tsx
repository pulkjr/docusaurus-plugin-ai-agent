import React from 'react';
import { useAgent, useRunClock } from '../../client/agentStore.js';
import { focusComposer } from '../../client/focus.js';
import { formatElapsed } from '../../client/llm/resilience.js';
import Button from './Button.js';
import FallbackHits from './FallbackHits.js';
import styles from './styles.module.css';

/**
 * Status area for a slow or rate-limited answer (plan B4): elapsed time and Cancel after
 * 20 s, or a countdown while the client waits to retry after a 429.
 *
 * The visible counter changes every second and is not a live region. Screen readers hear
 * one polite message when the state starts (the status element is mounted, empty, from the
 * start of the run so the later change is announced).
 */
export default function RunStatus() {
  const { stop, messages } = useAgent();
  const { running, elapsedMs, slow, wait, secondsLeft } = useRunClock();
  const limited = running && wait?.kind === 'rateLimited';
  const answering = Boolean(messages.at(-1)?.role === 'assistant' && messages.at(-1)?.content);

  let announce = '';
  if (limited) announce = 'Rate limited. Retrying automatically. You can cancel.';
  else if (running && slow) announce = 'The LLM is taking a while. You can cancel.';

  return (
    <>
      {running && (
        <div role="status" className={styles.visuallyHidden}>
          {announce}
        </div>
      )}
      {(limited || (running && slow)) && (
        <div className={styles.runStatus} data-testid="run-status">
          <div className={styles.runStatusBody}>
            <span className={styles.runStatusText}>
              {limited
                ? `Rate limited — retrying in ${secondsLeft ?? 0}s`
                : `${answering ? 'Still answering…' : 'Waiting for the LLM…'} ${formatElapsed(elapsedMs)}`}
            </span>
            {!limited && <FallbackHits />}
          </div>
          <Button
            onClick={(e) => {
              stop();
              focusComposer(e.currentTarget);
            }}
          >
            Cancel
          </Button>
        </div>
      )}
    </>
  );
}
