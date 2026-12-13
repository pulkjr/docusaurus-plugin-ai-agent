import React from 'react';
import { useAgent } from '../../client/agentStore.js';
import { useAiConfig } from '../../client/config.js';
import { API_ERROR_HEADLINE } from '../../client/llm/errors.js';
import Button from './Button.js';
import FallbackHits from './FallbackHits.js';
import styles from './styles.module.css';

/** Non-blocking banner for the last request's error. Never deletes the stored key. */
export default function StatusBanner() {
  const { lastError, retry, openKeyModal, running, fallbackHits } = useAgent();
  const hasHits = fallbackHits.length > 0;
  const { apiKeyUnlockUrl } = useAiConfig();
  if (!lastError || running) return null;

  let body: React.ReactNode;
  switch (lastError.kind) {
    case 'keyLocked':
      body = (
        <>
          <strong>Your API key is locked.</strong> Unlock it on the API proxy
          {apiKeyUnlockUrl ? (
            <>
              {' '}
              (
              <a href={apiKeyUnlockUrl} target="_blank" rel="noopener noreferrer">
                open unlock page ↗
              </a>
              )
            </>
          ) : null}
          , then retry. Your saved key is kept.
        </>
      );
      break;
    case 'invalidKey':
      body = (
        <>
          <strong>The API key was rejected.</strong> {lastError.message}{' '}
          <Button variant="link" onClick={openKeyModal}>
            Replace key
          </Button>
        </>
      );
      break;
    case 'rateLimited':
      body = (
        <>
          <strong>Rate limited.</strong> Wait a moment, then retry, or pick another model on the
          chat page.
        </>
      );
      break;
    case 'network':
    case 'index':
      // These messages already say what to check.
      body = <>{lastError.message}</>;
      break;
    default:
      body = (
        <>
          <strong>{API_ERROR_HEADLINE[lastError.kind]}</strong> {lastError.message}
        </>
      );
  }

  // The alert holds the headline only; the hits list is a sibling so a screen reader
  // does not read up to five titles and snippets.
  return (
    <>
      <div className={styles.banner} role="alert" data-kind={lastError.kind}>
        <div className={styles.bannerText}>
          {body}
          {hasHits && (
            <span className={styles.visuallyHidden}>
              {' '}
              Top matches from the docs are listed below.
            </span>
          )}
        </div>
        <Button variant="primary" onClick={retry}>
          Retry
        </Button>
      </div>
      <FallbackHits standalone />
    </>
  );
}
