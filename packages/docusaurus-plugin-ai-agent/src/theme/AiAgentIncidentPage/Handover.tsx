import React, { useState } from 'react';
import useBaseUrl from '@docusaurus/useBaseUrl';
import { useAiConfig } from '../../client/config.js';
import {
  acceptHandover,
  normaliseName,
  pendingHandover,
  startHandover,
} from '../../client/handover.js';
import { handoverBundle, handoverFileName } from '../../client/incidentReport.js';
import { utcStamp, type Incident } from '../../client/incident.js';
import { copyText, downloadJson } from '../../client/outbound.js';
import { maskSecrets } from '../../client/redact.js';
import { incidents } from '../../client/useIncidents.js';
import Button from '../AiAgent/Button.js';
import { DownloadIcon } from '../AiAgent/icons.js';
import styles from './styles.module.css';

/** "Hand over": logs "Handed over by X", then downloads the incident with the handover block. */
export function HandoverButton({
  inc,
  actor,
  onDone,
}: {
  inc: Incident;
  actor: string;
  onDone: (summary: string) => void;
}) {
  const { environment } = useAiConfig();
  const siteUrl = useBaseUrl('/', { absolute: true });
  return (
    <Button
      icon={<DownloadIcon />}
      disabled={!actor}
      title={
        actor
          ? 'Log the handover and download the incident with a summary for the incoming commander'
          : 'Add your name first: the handover is logged under it'
      }
      onClick={() => {
        const now = Date.now();
        let bundle: ReturnType<typeof handoverBundle> | undefined;
        // Logged first, so the downloaded file already holds the entry.
        incidents.update(inc.id, (i) => {
          const r = startHandover(i, actor, now);
          bundle = handoverBundle(
            r.incident,
            r.handover,
            new URL(siteUrl, window.location.origin).href,
            now,
            environment?.label,
          );
          return r.incident;
        });
        if (!bundle) return;
        downloadJson(handoverFileName(inc, now), bundle);
        const text = bundle.incident.entries.at(-1)?.detail ?? '';
        onDone(text);
      }}
    >
      Hand over
    </Button>
  );
}

/** The summary just exported, as plain text to paste into chat or the ITSM ticket. */
export function HandoverPreview({ text, onClose }: { text: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <section className={styles.card} aria-labelledby="handover-preview">
      <h3 id="handover-preview">Handover downloaded</h3>
      <p className={styles.muted}>
        Send the file to the incoming commander. They import it on the incidents page and accept.
      </p>
      <pre className={styles.output}>{maskSecrets(text)}</pre>
      <div className={styles.headActions}>
        <Button
          onClick={() =>
            void copyText(text).then((ok) => {
              if (!ok) return;
              setCopied(true);
              setTimeout(() => setCopied(false), 1600);
            })
          }
        >
          {copied ? 'Copied' : 'Copy summary'}
        </Button>
        <Button variant="ghost" onClick={onClose}>
          Dismiss
        </Button>
      </div>
    </section>
  );
}

/** On an incident with a handover nobody accepted yet: who handed over, the summary, and Accept. */
export function HandoverBanner({ inc, actor }: { inc: Incident; actor: string }) {
  const pending = pendingHandover(inc);
  const [name, setName] = useState(actor);
  // The person who handed over is not offered Accept on their own handover.
  if (!pending || inc.closedAt || normaliseName(actor) === normaliseName(pending.from)) return null;
  const incoming = (name || actor).trim();
  return (
    <section className={styles.card} aria-labelledby="handover-banner" data-handover-banner>
      <h3 id="handover-banner">
        Handed over by {pending.from} at {utcStamp(pending.at).slice(11)}
      </h3>
      <p className={styles.muted}>Accept as incoming incident commander?</p>
      {pending.summary && <pre className={styles.output}>{pending.summary}</pre>}
      <div className={styles.headActions}>
        <input
          className={styles.input}
          aria-label="Your name, as the incoming commander"
          placeholder="Your name"
          maxLength={80}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Button
          variant="primary"
          disabled={!incoming}
          onClick={() => {
            incidents.setActor(incoming);
            incidents.update(inc.id, (i) => acceptHandover(i, pending.id, incoming));
          }}
        >
          Accept
        </Button>
      </div>
    </section>
  );
}
