import React, { useSyncExternalStore } from 'react';
import { dismissFreshness, getFreshness, subscribeFreshness } from '../../client/freshness.js';
import { focusMain } from '../../client/focus.js';
import Button from './Button.js';
import styles from './envNotice.module.css';

const SERVER: ReturnType<typeof getFreshness> = { visible: false, version: null };

/**
 * "Docs updated — Reload": shown site-wide, under the environment notice, once a newer docs
 * index has been loaded in the background. Search already uses it; reloading refreshes the
 * pages themselves. Dismissing hides it until the next version.
 */
export default function DocsUpdatedNotice() {
  const { visible } = useSyncExternalStore(subscribeFreshness, getFreshness, () => SERVER);
  // The status region stays mounted (empty) so the text written into it is announced.
  return (
    <>
      <div role="status" className={styles.visuallyHidden}>
        {visible ? 'Docs updated. Reload the page to see the changes.' : ''}
      </div>
      {visible && (
        <div className={styles.updateNotice} data-testid="docs-updated">
          <span>Docs updated.</span>
          <Button variant="primary" onClick={() => window.location.reload()}>
            Reload
          </Button>
          <Button
            onClick={() => {
              dismissFreshness();
              focusMain();
            }}
          >
            Dismiss
          </Button>
        </div>
      )}
    </>
  );
}
