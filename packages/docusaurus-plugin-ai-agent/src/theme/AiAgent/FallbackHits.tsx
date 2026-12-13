import React from 'react';
import { useAgent, useRunClock } from '../../client/agentStore.js';
import { showFallbackHits } from '../../client/fallbackHits.js';
import SafeLink from './SafeLink.js';
import styles from './styles.module.css';

/**
 * "Top matches from the docs": the keyword hits already in memory for the last question,
 * shown with the error banner or the slow state so an outage never leaves the user empty
 * handed (plan C1, D4). No network. A user Cancel shows no error, so no hits.
 */
export default function FallbackHits({ standalone = false }: { standalone?: boolean }) {
  const { fallbackHits, lastError } = useAgent();
  const { running, slow } = useRunClock();
  if (!showFallbackHits({ failed: Boolean(lastError), running, slow, count: fallbackHits.length }))
    return null;
  return (
    <section
      className={`${styles.fallbackHits} ${standalone ? styles.fallbackHitsStandalone : ''}`}
      aria-label="Top matches from the docs"
    >
      <p className={styles.fallbackHitsTitle}>Top matches from the docs</p>
      <ul className={styles.fallbackHitsList}>
        {fallbackHits.map((h) => (
          <li key={h.url}>
            <SafeLink to={h.url}>{h.title}</SafeLink>
            {h.snippet && <span className={styles.fallbackHitSnippet}>{h.snippet}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}
