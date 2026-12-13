import React from 'react';
import SafeLink from './SafeLink.js';
import { useLocation } from '@docusaurus/router';
import { useAgent } from '../../client/agentStore.js';
import { samePage } from '../../client/chats.js';
import { buttonClass } from './Button.js';
import { BookmarkIcon } from './icons.js';
import styles from './styles.module.css';

/**
 * Shown when the active chat was working somewhere else, e.g. after switching
 * back from an outage chat to a half-done procedure: one click returns there.
 */
export default function ResumeBar() {
  const { activeChat } = useAgent();
  const { pathname } = useLocation();
  const place = activeChat.place;
  if (!place || !activeChat.messages.length || samePage(place.url, pathname)) return null;
  const proc = place.procedure;

  return (
    <div className={styles.resume} role="note" aria-label="Where this chat left off">
      <BookmarkIcon size={14} className={styles.resumeIcon} />
      <span className={styles.resumeText}>
        {proc && proc.step > 0 ? (
          <>
            You were on step {proc.step} of {proc.total} in <strong>{proc.title}</strong>.
          </>
        ) : (
          <>
            You last asked about <strong>{proc?.title ?? place.title}</strong>.
          </>
        )}
      </span>
      <SafeLink className={buttonClass('default')} to={place.url}>
        {proc && proc.step > 0 ? `Go to step ${proc.step}` : 'Open page'}
      </SafeLink>
    </div>
  );
}
