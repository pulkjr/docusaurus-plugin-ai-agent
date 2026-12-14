import React, { useEffect, useState } from 'react';
import useBaseUrl from '@docusaurus/useBaseUrl';
import { useAiConfig } from '../../client/config.js';
import { useIncidents } from '../../client/useIncidents.js';
import { downloadJson } from '../../client/outbound.js';
import {
  clearSiteData,
  getSiteBaseUrl,
  rawStorage,
  siteBackup,
  siteOwnedKeys,
} from '../../client/siteStorage.js';
import { checkPersistence, type Persistence } from '../../client/durability.js';
import Button from '../AiAgent/Button.js';
import styles from './styles.module.css';

const CLEARED_PARAM = 'cleared';

function countKeys(): number {
  const local = rawStorage('local');
  const session = rawStorage('session');
  return (local ? siteOwnedKeys(local).length : 0) + (session ? siteOwnedKeys(session).length : 0);
}

/**
 * "Data in this browser": what this site keeps here, a backup, and Clear all AI
 * data (D3). Only this site's keys are cleared; other sites on the origin keep
 * theirs. Clearing asks to confirm inline, and says so when an incident is open.
 */
export default function SiteData() {
  const { aboutRoute, environment } = useAiConfig();
  const { list } = useIncidents();
  const siteUrl = useBaseUrl('/', { absolute: true });
  const [count, setCount] = useState<number | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [backedUp, setBackedUp] = useState(false);
  const [cleared, setCleared] = useState<number | null>(null);
  const [persist, setPersist] = useState<Persistence>('unknown');
  const open = list.filter((i) => !i.closedAt);

  useEffect(() => {
    setCount(countKeys());
    void checkPersistence().then(setPersist);
    const n = new URLSearchParams(window.location.search).get(CLEARED_PARAM);
    if (n !== null) setCleared(Number(n) || 0);
  }, []);

  const backup = () => {
    downloadJson(
      `ai-agent-backup-${new Date().toISOString().slice(0, 10)}.json`,
      siteBackup(
        rawStorage('local'),
        rawStorage('session'),
        new URL(siteUrl, window.location.origin).href,
        getSiteBaseUrl(),
        Date.now(),
        environment?.label,
      ),
    );
    setBackedUp(true);
  };

  const clearAll = () => {
    let n = 0;
    for (const kind of ['local', 'session'] as const) {
      const s = rawStorage(kind);
      if (s) n += clearSiteData(s);
    }
    // Reload so no in-memory copy writes the data back.
    window.location.replace(`${aboutRoute}?${CLEARED_PARAM}=${n}`);
  };

  return (
    <section className={styles.section} aria-labelledby="site-data">
      <h2 id="site-data" className={styles.h2}>
        Data in this browser
      </h2>
      {cleared !== null && (
        <p className={styles.done} role="status">
          Cleared {cleared} item{cleared === 1 ? '' : 's'} from this browser.
        </p>
      )}
      <p className={styles.muted}>
        Incidents, work log runs, chats, notes and your API key are kept only in this browser, for
        this site. {count !== null && <>This site has {count} stored items here. </>}
        Other sites on this server keep their own.
      </p>
      <p className={styles.muted} data-testid="persistence">
        {persist === 'persistent'
          ? 'The browser keeps this storage even when the disk is low.'
          : persist === 'best-effort'
            ? 'The browser may clear this storage when the disk is low. Declaring an incident asks it to keep it; download copies of anything important.'
            : persist === 'unsupported'
              ? 'This browser can’t promise to keep this storage. Download copies of anything important.'
              : null}
      </p>
      <div className={styles.actions}>
        <Button onClick={backup}>Download a backup</Button>
        {!confirming && (
          <Button variant="danger" onClick={() => setConfirming(true)}>
            Clear all AI data…
          </Button>
        )}
      </div>
      {confirming && (
        <div
          className={styles.confirm}
          role="group"
          aria-labelledby="clear-title"
          data-testid="clear-confirm"
        >
          <p id="clear-title" className={styles.confirmTitle}>
            Clear everything this site keeps in this browser?
          </p>
          {open.length > 0 && (
            <p className={styles.warn} role="alert">
              {open.length === 1
                ? `Incident ${open[0]!.ref} is still open.`
                : `${open.length} incidents are still open.`}{' '}
              Its timeline exists only here. Export it, or hand it over, before clearing.
            </p>
          )}
          <p className={styles.muted}>
            This removes incidents, work log runs, chats, notes and your API key. It can't be
            undone.
            {backedUp
              ? ' You downloaded a backup.'
              : ' Download a backup first if you may need any of it.'}{' '}
            Secrets in the backup are masked, and the API key is left out.
          </p>
          <div className={styles.actions}>
            {!backedUp && <Button onClick={backup}>Download a backup</Button>}
            <Button variant="danger" onClick={clearAll}>
              Yes, clear all AI data
            </Button>
            <Button variant="ghost" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
