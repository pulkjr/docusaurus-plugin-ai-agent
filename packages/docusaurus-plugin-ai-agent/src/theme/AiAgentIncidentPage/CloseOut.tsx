import React, { useEffect, useId, useRef, useState } from 'react';
import { incidents, useIncidents } from '../../client/useIncidents.js';
import {
  CLOSURE_KINDS,
  CLOSURE_LABEL,
  closeChecklist,
  closureOf,
  reopenIncident,
  setMilestone,
  statusText,
  utcStamp,
  type CheckWhere,
  type ClosureDraft,
  type ClosureKind,
  type Incident,
} from '../../client/incident.js';
import Button from '../AiAgent/Button.js';
import { isHttpUrl } from '../../client/urls.js';
import styles from './styles.module.css';

const KIND_HINT: Record<ClosureKind, string> = {
  complete: 'Write and sign off the review here, with tracked follow-up actions.',
  external:
    'The review was held somewhere else (a wiki page, a problem ticket). Link it; the draft and sign-off here are not needed.',
  'false-positive':
    'There was no incident (alert noise, a test, a misread). The record is kept, but left out of the trends.',
  duplicate:
    'Another incident covers this. The record is kept with a link to it, and left out of the trends.',
};

export const isClosureKind = (v: string | null): v is ClosureKind =>
  CLOSURE_KINDS.includes(v as ClosureKind);

/**
 * The last section of the report tab: choose how the incident ends, see every
 * requirement for that (done or not) with a way to get to it, then close.
 */
export default function CloseOut({
  inc,
  actor,
  kind,
  onKind,
  onGoTo,
}: {
  inc: Incident;
  actor: string;
  kind: ClosureKind;
  onKind: (k: ClosureKind) => void;
  onGoTo: (where: CheckWhere) => void;
}) {
  const { list } = useIncidents();
  const [reason, setReason] = useState('');
  const [externalUrl, setExternalUrl] = useState('');
  const [externalRef, setExternalRef] = useState('');
  const [duplicateOf, setDuplicateOf] = useState('');
  const [confirming, setConfirming] = useState(false);
  const checklistId = useId();
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  const dupRef = useRef<HTMLSelectElement>(null);

  useEffect(() => setConfirming(false), [kind]);

  if (inc.closedAt) {
    const c = closureOf(inc);
    return (
      <div className={styles.closeOut}>
        <p>
          <strong>{statusText(inc, list)}</strong> {utcStamp(inc.closedAt)} by {inc.closedBy}.
        </p>
        {c.reason && <p className={styles.muted}>{c.reason}</p>}
        {(c.externalUrl || c.externalRef) && (
          <p>
            Review:{' '}
            {isHttpUrl(c.externalUrl) ? (
              <a href={c.externalUrl} target="_blank" rel="noreferrer noopener">
                {c.externalRef || c.externalUrl}
              </a>
            ) : (
              c.externalRef
            )}
          </p>
        )}
        <Button
          variant="ghost"
          onClick={() => incidents.update(inc.id, (i) => reopenIncident(i, actor))}
        >
          Reopen
        </Button>
      </div>
    );
  }

  const badUrl = externalUrl.trim() !== '' && !isHttpUrl(externalUrl);
  const draft: ClosureDraft = { kind, reason, externalUrl, externalRef, duplicateOf };
  const checklist = closeChecklist(inc, draft);
  const doneCount = checklist.filter((c) => c.done).length;
  const ready = doneCount === checklist.length;
  const others = list.filter((i) => i.id !== inc.id);
  const abandoning = kind === 'false-positive' || kind === 'duplicate';

  const focusField = (where: CheckWhere) => {
    if (where !== 'aar-close') return onGoTo(where);
    (kind === 'false-positive'
      ? reasonRef.current
      : kind === 'duplicate'
        ? dupRef.current
        : urlRef.current
    )?.focus();
  };

  const close = () => {
    if (!ready) return;
    if (abandoning && !confirming) {
      setConfirming(true);
      return;
    }
    incidents.close(inc.id, draft);
  };

  return (
    <div className={styles.closeOut}>
      <fieldset className={styles.closeKinds}>
        <legend>How does this incident end?</legend>
        {CLOSURE_KINDS.map((k) => (
          <label key={k} className={styles.closeKind} data-checked={k === kind || undefined}>
            <input
              type="radio"
              name={`close-kind-${inc.id}`}
              value={k}
              checked={k === kind}
              onChange={() => onKind(k)}
            />
            <span>
              <strong>{CLOSURE_LABEL[k]}</strong>
              <span className={styles.muted}>{KIND_HINT[k]}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {kind === 'external' && (
        <div className={styles.formGrid}>
          <label className={styles.field}>
            Link to the review
            <input
              ref={urlRef}
              className={styles.input}
              type="url"
              value={externalUrl}
              placeholder="https://wiki.example.com/aar/…"
              onChange={(e) => setExternalUrl(e.target.value)}
              aria-invalid={badUrl || undefined}
              aria-describedby={badUrl ? 'closeout-url-error' : undefined}
            />
            {badUrl && (
              <span id="closeout-url-error" className={styles.error}>
                Use an http:// or https:// link.
              </span>
            )}
          </label>
          <label className={styles.field}>
            Or its ticket / document id
            <input
              className={styles.input}
              value={externalRef}
              placeholder="PRB0012345"
              onChange={(e) => setExternalRef(e.target.value)}
            />
          </label>
        </div>
      )}
      {kind === 'duplicate' && (
        <label className={styles.field}>
          Duplicate of
          <select
            ref={dupRef}
            className={styles.input}
            value={duplicateOf}
            onChange={(e) => setDuplicateOf(e.target.value)}
          >
            <option value="">Choose the incident…</option>
            {others.map((i) => (
              <option key={i.id} value={i.id}>
                {i.ref}: {i.title}
                {i.closedAt ? ' (closed)' : ''}
              </option>
            ))}
          </select>
        </label>
      )}
      {(kind === 'false-positive' || kind === 'duplicate' || kind === 'external') && (
        <label className={styles.field}>
          {kind === 'false-positive' ? 'Why it was a false positive' : 'Note (optional)'}
          <textarea
            ref={reasonRef}
            className={styles.input}
            rows={2}
            value={reason}
            placeholder={
              kind === 'false-positive'
                ? 'e.g. Monitoring lost its connection to vCenter; the hosts were fine throughout.'
                : ''
            }
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
      )}

      <h3 className={styles.h3} id={checklistId}>
        To close: {doneCount} of {checklist.length} done
      </h3>
      <ul className={styles.checklist}>
        {checklist.map((c) => (
          <li key={c.id} data-done={c.done || undefined}>
            <span aria-hidden="true" className={styles.checkMark}>
              {c.done ? '✓' : '○'}
            </span>
            <span className={styles.visuallyHidden}>{c.done ? 'Done: ' : 'To do: '}</span>
            <span className={styles.checkLabel}>{c.label}</span>
            {!c.done &&
              (c.id === 'resolved' ? (
                <Button
                  variant="ghost"
                  onClick={() =>
                    incidents.update(inc.id, (i) => {
                      const t = Date.now();
                      const m = i.milestones.mitigated
                        ? i
                        : setMilestone(i, 'mitigated', t, actor, t);
                      return setMilestone(m, 'resolved', t, actor, t);
                    })
                  }
                >
                  Mark resolved now
                </Button>
              ) : (
                <Button variant="ghost" onClick={() => focusField(c.where)}>
                  Go to
                </Button>
              ))}
          </li>
        ))}
      </ul>

      {confirming ? (
        <div className={styles.callout} role="alert">
          <p>
            Close {inc.ref} as {kind === 'duplicate' ? 'a duplicate' : 'a false positive'}? The
            record is kept and can be reopened, but it is left out of the trends.
            {inc.escalations?.some((e) => !e.releasedAt) && ' Open escalations will be released.'}
          </p>
          <div className={styles.composerRow}>
            <Button variant="primary" onClick={close}>
              Yes, close it
            </Button>
            <Button onClick={() => setConfirming(false)}>Cancel</Button>
          </div>
        </div>
      ) : (
        <div className={styles.composerRow}>
          <Button
            variant="primary"
            disabled={!ready}
            aria-describedby={checklistId}
            onClick={close}
          >
            {abandoning ? `Close as ${CLOSURE_LABEL[kind].toLowerCase()}` : 'Close incident'}
          </Button>
          {!ready && (
            <span className={styles.muted}>{checklist.length - doneCount} still to do.</span>
          )}
        </div>
      )}
    </div>
  );
}
