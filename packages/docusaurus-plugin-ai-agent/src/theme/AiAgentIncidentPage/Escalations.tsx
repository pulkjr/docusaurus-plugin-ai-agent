import React, { useEffect, useRef, useState } from 'react';
import { incidents } from '../../client/useIncidents.js';
import {
  addEscalation,
  ESCALATION_KINDS,
  ESCALATION_KIND_LABEL,
  escalationsOf,
  escalationState,
  formatDuration,
  parseUtc,
  updateEscalation,
  utcStamp,
  type Escalation,
  type EscalationKind,
  type Incident,
} from '../../client/incident.js';
import Button from '../AiAgent/Button.js';
import styles from './styles.module.css';

const STATE_LABEL = { waiting: 'Waiting', engaged: 'Engaged', released: 'Released' } as const;

function EscalateForm({
  inc,
  actor,
  onDone,
}: {
  inc: Incident;
  actor: string;
  onDone: () => void;
}) {
  const [kind, setKind] = useState<EscalationKind>('vendor');
  const [to, setTo] = useState('');
  const [reference, setReference] = useState('');
  const [contact, setContact] = useState('');
  const [priority, setPriority] = useState('');
  const [reason, setReason] = useState('');
  const [when, setWhen] = useState('');
  const [error, setError] = useState<string | null>(null);
  const first = useRef<HTMLSelectElement>(null);
  useEffect(() => first.current?.focus(), []);

  const submit = () => {
    if (!to.trim()) {
      setError('Who did you escalate to?');
      return;
    }
    const at = when.trim() ? parseUtc(when) : undefined;
    if (when.trim() && at === undefined) {
      setError('Time: use UTC "HH:MM" or "YYYY-MM-DD HH:MM", or leave empty for now.');
      return;
    }
    incidents.update(inc.id, (i) =>
      addEscalation(i, { kind, to, reference, contact, priority, reason, at }, actor),
    );
    onDone();
  };

  return (
    <form
      className={styles.escForm}
      aria-label="Escalate"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <label className={styles.field}>
        To
        <select
          ref={first}
          className={styles.input}
          value={kind}
          onChange={(e) => setKind(e.target.value as EscalationKind)}
        >
          {ESCALATION_KINDS.map((k) => (
            <option key={k} value={k}>
              {ESCALATION_KIND_LABEL[k]}
            </option>
          ))}
        </select>
      </label>
      <label className={styles.field}>
        Who
        <input
          className={styles.input}
          value={to}
          onChange={(e) => setTo(e.target.value)}
          placeholder={
            kind === 'vendor'
              ? 'VMware support'
              : kind === 'tier'
                ? 'Storage tier 3'
                : kind === 'team'
                  ? 'Network on-call'
                  : 'Name or group'
          }
        />
      </label>
      <label className={styles.field}>
        {kind === 'vendor' ? 'Case number' : 'Ticket / page reference'}
        <input
          className={styles.input}
          value={reference}
          onChange={(e) => setReference(e.target.value)}
          placeholder="Optional, can be added later"
        />
      </label>
      <div className={styles.escPair}>
        <label className={styles.field}>
          Contact
          <input
            className={styles.input}
            value={contact}
            onChange={(e) => setContact(e.target.value)}
            placeholder="Person, phone, channel"
          />
        </label>
        <label className={styles.field}>
          {kind === 'vendor' ? 'Severity filed' : 'Priority'}
          <input
            className={styles.input}
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
            placeholder="e.g. S1"
          />
        </label>
      </div>
      <label className={styles.field}>
        Why / what was asked
        <textarea
          className={styles.input}
          rows={2}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="vpxd keeps crashing after restart; need core dump analysis"
        />
      </label>
      <label className={styles.field}>
        Escalated at (UTC)
        <input
          className={styles.input}
          value={when}
          onChange={(e) => setWhen(e.target.value)}
          placeholder="now"
        />
      </label>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <div className={styles.composerRow}>
        <Button type="submit" variant="primary">
          Log escalation
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function EscalationItem({
  inc,
  e,
  actor,
  now,
}: {
  inc: Incident;
  e: Escalation;
  actor: string;
  now: number;
}) {
  const [reference, setReference] = useState(e.reference ?? '');
  const [releasing, setReleasing] = useState(false);
  const [outcome, setOutcome] = useState('');
  useEffect(() => setReference(e.reference ?? ''), [e.reference]);
  const closed = Boolean(inc.closedAt);
  const st = escalationState(e);
  const set = (patch: Parameters<typeof updateEscalation>[2]) =>
    incidents.update(inc.id, (i) => updateEscalation(i, e.id, patch, actor));

  return (
    <li className={styles.escItem} data-state={st}>
      <div className={styles.escHead}>
        <strong>{e.to}</strong>
        <span className={styles.escState} data-state={st}>
          {STATE_LABEL[st]}
        </span>
      </div>
      <p className={styles.muted}>
        {ESCALATION_KIND_LABEL[e.kind]}
        {e.priority ? `, ${e.priority}` : ''} · by {e.by} at {utcStamp(e.escalatedAt).slice(11)}
        {st === 'waiting' && ` · waiting ${formatDuration(Math.max(0, now - e.escalatedAt))}`}
        {e.engagedAt && ` · engaged after ${formatDuration(e.engagedAt - e.escalatedAt)}`}
        {e.contact && (
          <>
            <br />
            Contact: {e.contact}
          </>
        )}
        {e.outcome && (
          <>
            <br />
            Outcome: {e.outcome}
          </>
        )}
      </p>
      {e.reason && <p className={styles.escReason}>{e.reason}</p>}
      <input
        className={styles.input}
        value={reference}
        disabled={closed}
        placeholder={e.kind === 'vendor' ? 'Case number' : 'Ticket / reference'}
        aria-label={`Reference for ${e.to}`}
        onChange={(ev) => setReference(ev.target.value)}
        onBlur={() => reference.trim() !== (e.reference ?? '') && set({ reference })}
        onKeyDown={(ev) => {
          if (ev.key === 'Enter') (ev.target as HTMLInputElement).blur();
        }}
      />
      {!closed &&
        (releasing ? (
          <form
            className={styles.composerRow}
            onSubmit={(ev) => {
              ev.preventDefault();
              set({ releasedAt: Date.now(), outcome });
              setReleasing(false);
            }}
          >
            <input
              className={styles.input}
              value={outcome}
              onChange={(ev) => setOutcome(ev.target.value)}
              placeholder="Outcome, e.g. vendor supplied hotfix"
              aria-label={`Outcome of escalation to ${e.to}`}
              autoFocus
            />
            <Button type="submit" variant="primary">
              Release
            </Button>
            <Button variant="ghost" onClick={() => setReleasing(false)}>
              Cancel
            </Button>
          </form>
        ) : (
          <div className={styles.composerRow}>
            {st === 'waiting' && (
              <Button onClick={() => set({ engagedAt: Date.now() })}>Engaged now</Button>
            )}
            {st !== 'released' ? (
              <Button variant="ghost" onClick={() => setReleasing(true)}>
                Release…
              </Button>
            ) : (
              <Button
                variant="ghost"
                onClick={() => set({ releasedAt: undefined, outcome: undefined })}
              >
                Reopen
              </Button>
            )}
          </div>
        ))}
    </li>
  );
}

/** Escalations card: who was pulled in, case numbers, how long they took to engage. */
export default function Escalations({
  inc,
  actor,
  now,
  formOpen,
  setFormOpen,
}: {
  inc: Incident;
  actor: string;
  now: number;
  formOpen: boolean;
  setFormOpen: (open: boolean) => void;
}) {
  const list = escalationsOf(inc);
  const open = list.filter((e) => !e.releasedAt).length;
  return (
    <section className={styles.card} aria-labelledby="inc-esc" id="escalations">
      <div className={styles.escHead}>
        <h3 id="inc-esc">Escalations{open ? ` (${open} open)` : ''}</h3>
        {!formOpen && !inc.closedAt && (
          <Button variant="ghost" onClick={() => setFormOpen(true)}>
            Escalate…
          </Button>
        )}
      </div>
      {formOpen && <EscalateForm inc={inc} actor={actor} onDone={() => setFormOpen(false)} />}
      {list.length ? (
        <ul className={styles.escList}>
          {[...list].reverse().map((e) => (
            <EscalationItem key={e.id} inc={inc} e={e} actor={actor} now={now} />
          ))}
        </ul>
      ) : (
        !formOpen && (
          <p className={styles.muted}>
            None yet. Log every hand-off to a vendor, the next tier or another team, with its case
            number, so the report shows who was engaged and how long it took.
          </p>
        )
      )}
    </section>
  );
}
