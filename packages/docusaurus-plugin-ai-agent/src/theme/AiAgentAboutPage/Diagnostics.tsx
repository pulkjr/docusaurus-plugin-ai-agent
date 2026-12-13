import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { useAiConfig } from '../../client/config.js';
import {
  buildDiagnostics,
  getIndexVersion,
  lastError,
  subscribeDiagnostics,
  type DiagnosticsInput,
} from '../../client/diagnostics.js';
import { loadDocsData } from '../../client/data.js';
import { copyText } from '../../client/outbound.js';
import Button from '../AiAgent/Button.js';
import styles from './styles.module.css';

const SERVER_SNAPSHOT = () => null;

/**
 * "Diagnostics" on /about: build, index and last error, and a button that copies
 * them for a bug report. The API key is never read here; see client/diagnostics.ts.
 */
export default function Diagnostics() {
  const config = useAiConfig();
  const [copied, setCopied] = useState<'idle' | 'done' | 'failed'>('idle');
  const indexVersion = useSyncExternalStore(subscribeDiagnostics, getIndexVersion, SERVER_SNAPSHOT);
  const err = useSyncExternalStore(subscribeDiagnostics, lastError, SERVER_SNAPSHOT);

  // Loads the index pointer if nothing has yet; a failure is recorded as the last error.
  useEffect(() => {
    loadDocsData(config.dataPath).catch(() => undefined);
  }, [config.dataPath]);

  const { aiStatus, environment } = config;
  const statusLabel =
    aiStatus.state === 'on' ? 'On' : aiStatus.state === 'loading' ? 'Checking' : 'Off';
  const envLabel = environment?.label ?? environment?.name ?? 'Not set';

  const copy = async () => {
    const input: DiagnosticsInput = {
      pluginVersion: config.pluginVersion,
      gitSha: config.gitSha,
      builtAt: config.builtAt,
      indexVersion: getIndexVersion(),
      environment: envLabel,
      aiStatus: statusLabel,
      aiReason: aiStatus.reason,
      endpoint: config.endpoint,
      userAgent: navigator.userAgent,
      pageUrl: window.location.href,
      lastError: lastError(),
    };
    try {
      setCopied((await copyText(buildDiagnostics(input))) ? 'done' : 'failed');
    } catch {
      setCopied('failed');
    }
  };

  return (
    <section className={styles.section} aria-labelledby="diagnostics">
      <h2 id="diagnostics" className={styles.h2}>
        Diagnostics
      </h2>
      <p className={styles.muted}>
        Copy these details into a bug report. They hold no API key, and only the host of the
        endpoint.
      </p>
      <dl className={styles.facts} data-testid="diagnostics">
        <dt>Git SHA</dt>
        <dd data-testid="diag-sha">{config.gitSha}</dd>
        <dt>Build time</dt>
        <dd data-testid="diag-built">{config.builtAt}</dd>
        <dt>Index version</dt>
        <dd data-testid="diag-index">{indexVersion ?? 'not loaded'}</dd>
        <dt>Last error</dt>
        <dd data-testid="diag-error">
          {err ? (
            <>
              <code>
                {err.source}/{err.kind}
              </code>{' '}
              {err.message} <span className={styles.muted}>({new Date(err.at).toISOString()})</span>
            </>
          ) : (
            'None'
          )}
        </dd>
      </dl>
      <div className={styles.actions}>
        <Button onClick={() => void copy()}>Copy diagnostics</Button>
      </div>
      {/* Always rendered, so the text is announced when it appears. */}
      <p
        className={copied === 'idle' ? styles.live : copied === 'done' ? styles.done : styles.muted}
        role="status"
        data-testid="diag-copied"
      >
        {copied === 'done' ? 'Diagnostics copied' : copied === 'failed' ? 'Could not copy' : ''}
      </p>
    </section>
  );
}
