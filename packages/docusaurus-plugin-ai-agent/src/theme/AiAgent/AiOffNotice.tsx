import React from 'react';
import Link from '@docusaurus/Link';
import { useAiConfig } from '../../client/config.js';
import styles from './envNotice.module.css';

/**
 * Shown where the agent would be when AI is off in this environment (no or an
 * invalid environment file, `ai.enabled: false`, an old build). Says why, and
 * that search, the work log and incidents still work.
 */
export default function AiOffNotice({ showAboutLink = true }: { showAboutLink?: boolean }) {
  const config = useAiConfig();
  const { aiStatus } = config;
  if (aiStatus.state === 'on') return null;
  if (aiStatus.state === 'loading') {
    return (
      <p className={styles.offNotice} role="status">
        Checking this environment's settings…
      </p>
    );
  }
  return (
    <div className={styles.offNotice} role="status" data-testid="ai-off">
      <p className={styles.offTitle}>The docs agent is off in this environment.</p>
      {aiStatus.reason && <p className={styles.offText}>{aiStatus.reason}</p>}
      <p className={styles.offText}>
        Search, the <Link to={config.worklog.route}>work log</Link> and{' '}
        <Link to={config.incident.route}>incidents</Link> still work.
        {showAboutLink && (
          <>
            {' '}
            <Link to={config.aboutRoute}>See the environment status</Link>.
          </>
        )}
      </p>
    </div>
  );
}
