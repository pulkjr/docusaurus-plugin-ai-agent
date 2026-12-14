import React, { useState } from 'react';
import Link from '@docusaurus/Link';
import { useAgent } from '../../client/agentStore.js';
import { useAiConfig } from '../../client/config.js';
import { incidents } from '../../client/useIncidents.js';
import type { Incident } from '../../client/incident.js';
import {
  DUE_STATE_LABEL,
  dueText,
  needsSentText,
  type MilestoneDue,
  type MilestoneRule,
} from '../../client/milestoneRules.js';
import Button from './Button.js';
import styles from './styles.module.css';

/**
 * One milestone that needs doing (navbar dropdown, Milestones tab): what to
 * do, when it is due, and Mark done / Skip… / the rule's shortcut.
 */
export default function MilestoneItem({
  inc,
  due,
  rule,
  now,
  onAction,
}: {
  inc: Incident;
  due: MilestoneDue;
  rule?: MilestoneRule;
  now: number;
  /** Called after an action that should close a popup (navigating, opening the chat). */
  onAction?: () => void;
}) {
  const { skills } = useAiConfig();
  const { aiEnabled, openIncidentChat, setDraft } = useAgent();
  const [skipping, setSkipping] = useState(false);
  const [reason, setReason] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState('');
  const [error, setError] = useState('');
  const skill = rule?.action?.skill
    ? skills.find((s) => s.command === rule.action!.skill)
    : undefined;
  const href = rule?.action?.href;
  const reasonId = `ms-reason-${due.ruleId}-${due.n}`;
  const sentId = `ms-sent-${due.ruleId}-${due.n}`;
  // A comms milestone is done with the text that was sent (plan D2).
  const needsText = rule ? needsSentText(rule) : false;

  const mark = (action: 'done' | 'waived') => {
    if (action === 'waived' && !reason.trim()) {
      setError('Say why it is being skipped.');
      return;
    }
    if (!incidents.actor()) {
      setError('Set your name on the incident first.');
      return;
    }
    if (action === 'done' && needsText && !sent.trim()) {
      setError('Attach the sent text: paste what was posted or emailed.');
      return;
    }
    const ok = incidents.markMilestone(
      inc.id,
      due.ruleId,
      action,
      action === 'waived' ? reason : undefined,
      action === 'done' && needsText ? sent : undefined,
    );
    if (!ok) {
      // Keep the form and the reason so nothing typed is lost.
      setError('Could not record it.');
      return;
    }
    setSkipping(false);
    setSending(false);
    setReason('');
    setSent('');
    setError('');
  };

  return (
    <li className={styles.msItem} data-state={due.state}>
      <div className={styles.msHead}>
        <span className={styles.msBadge} data-state={due.state}>
          {DUE_STATE_LABEL[due.state]}
        </span>
        <span className={styles.msLabel}>{due.label}</span>
      </div>
      <p className={styles.msWhen}>{dueText(due, now)}</p>
      {rule?.description && <p className={styles.msDesc}>{rule.description}</p>}
      {due.note && <p className={styles.msDesc}>{due.note}</p>}
      {sending ? (
        <form
          className={styles.msSkip}
          onSubmit={(e) => {
            e.preventDefault();
            mark('done');
          }}
        >
          <label htmlFor={sentId}>Sent text for {due.label}</label>
          <textarea
            id={sentId}
            className={styles.control}
            value={sent}
            placeholder="Paste what was posted or emailed"
            onChange={(e) => setSent(e.target.value)}
            autoFocus
            rows={4}
            maxLength={4000}
            aria-invalid={error ? true : undefined}
          />
          <Button type="submit" variant="primary">
            Mark done
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              setSending(false);
              setError('');
            }}
          >
            Cancel
          </Button>
        </form>
      ) : skipping ? (
        <form
          className={styles.msSkip}
          onSubmit={(e) => {
            e.preventDefault();
            mark('waived');
          }}
        >
          <label htmlFor={reasonId} className={styles.visuallyHidden}>
            Reason for skipping {due.label}
          </label>
          <input
            id={reasonId}
            className={styles.control}
            value={reason}
            placeholder="Why skip it? e.g. leadership is on the bridge"
            onChange={(e) => setReason(e.target.value)}
            autoFocus
            maxLength={500}
          />
          <Button type="submit" variant="primary">
            Skip
          </Button>
          <Button variant="ghost" onClick={() => setSkipping(false)}>
            Cancel
          </Button>
        </form>
      ) : (
        <div className={styles.msActions}>
          <Button variant="primary" onClick={() => (needsText ? setSending(true) : mark('done'))}>
            Mark done
          </Button>
          <Button onClick={() => setSkipping(true)}>Skip…</Button>
          {skill && aiEnabled && (
            <Button
              variant="ghost"
              onClick={() => {
                // Without a request nothing is queued, so this can't fire today; it keeps
                // the alert in place for callers that pass one.
                if (openIncidentChat(inc.id) === 'queueFull') {
                  setError(
                    'One question is already queued. Remove it or wait for the answer, then try again.',
                  );
                  return;
                }
                setDraft(`/${skill.command} `);
                onAction?.();
              }}
            >
              {rule?.action?.label ?? `/${skill.command}`}
            </Button>
          )}
          {href && (
            <Link className={styles.msLink} to={href} onClick={onAction}>
              {rule?.action?.label ?? 'Open'}
            </Link>
          )}
        </div>
      )}
      {error && (
        <p className={styles.msError} role="alert">
          {error}
        </p>
      )}
    </li>
  );
}
