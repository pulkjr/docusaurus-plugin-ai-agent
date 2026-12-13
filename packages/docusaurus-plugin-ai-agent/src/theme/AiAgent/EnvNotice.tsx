import React from 'react';
import { useAiConfig } from '../../client/config.js';
import styles from './envNotice.module.css';

/** The environment file's `ai.message`, shown to everyone (e.g. proxy maintenance). */
export default function EnvNotice() {
  const { aiMessage } = useAiConfig();
  if (!aiMessage) return null;
  return (
    <aside className={styles.siteNotice} aria-label="Service notice" data-testid="env-notice">
      <span className={styles.siteNoticeLabel}>Notice:</span> {aiMessage}
    </aside>
  );
}
