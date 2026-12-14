import React, { useEffect, useRef, useState } from 'react';
import Link from '@docusaurus/Link';
import { useAiConfig } from '../../client/config.js';
import { useIncidents } from '../../client/useIncidents.js';
import { useMilestones } from '../../client/useMilestones.js';
import { formatClock, formatDuration, statusOf, STATUS_LABEL } from '../../client/incident.js';
import {
  notifyEnabled,
  notifySupport,
  OPEN_MILESTONES_EVENT,
  setNotify,
  type NotifySupport,
} from '../../client/milestoneAlerts.js';
import { IconButton } from './Button.js';
import { CloseIcon } from './icons.js';
import MilestoneItem from './MilestoneItem.js';
import PinPage from './PinPage.js';
import { isAnotherDialogOpen } from '../../client/focus.js';
import styles from './styles.module.css';

/**
 * Navbar pill shown while an incident is open: severity + time since impact
 * started. Flashes when a milestone (status update, leadership email…) is due
 * or overdue; opens a dropdown with what needs doing.
 */
export default function IncidentClock() {
  const { incident } = useAiConfig();
  const { active } = useIncidents();
  const ms = useMilestones(active);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(OPEN_MILESTONES_EVENT, show);
    return () => window.removeEventListener(OPEN_MILESTONES_EVENT, show);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isAnotherDialogOpen()) setOpen(false);
    };
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [open]);

  if (!incident.enabled || !active) return null;
  const { attention: att, now, rules } = ms;
  const status = statusOf(active);
  // Without a confirmed impact start the clock counts from declared (plan D1).
  const start = active.milestones.impactStart ?? active.milestones.declared ?? active.createdAt;
  const end = active.milestones.resolved;
  const attentionState = att.overdue.length ? 'overdue' : att.dueSoon.length ? 'due' : undefined;
  const pending = ms.pending;
  const close = () => setOpen(false);
  const href = `${incident.route}?id=${encodeURIComponent(active.id)}`;
  const due = [...att.overdue, ...att.dueSoon];
  const ruleOf = (id: string) => rules.find((r) => r.id === id);

  const need = att.overdue.length
    ? `${att.overdue.length} milestone${att.overdue.length > 1 ? 's' : ''} overdue`
    : att.dueSoon.length
      ? `${att.dueSoon.length} milestone${att.dueSoon.length > 1 ? 's' : ''} due soon`
      : '';

  return (
    <div className={`navbar__item ${styles.navItem} ${styles.pillHost}`} ref={wrapRef}>
      <button
        type="button"
        className={styles.incidentPill}
        data-status={status}
        data-attention={attentionState}
        title={`${active.ref}: ${active.title}. ${STATUS_LABEL[status]}.${need ? ` ${need}.` : ''}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen(!open)}
      >
        {/* Name = the visible text plus context, so speech users can say what they see. */}
        <span className={styles.visuallyHidden}>Incident </span>
        <span className={styles.incidentDot} aria-hidden />
        <span className={styles.incidentSev}>{active.severity}</span>{' '}
        <span className={styles.incidentTime}>{formatClock((end ?? now) - start)}</span>
        <span className={styles.visuallyHidden}>
          , {STATUS_LABEL[status]}: {active.title}.{need ? ` ${need}.` : ''}
        </span>
        {pending > 0 && (
          <span className={styles.incidentCount} aria-hidden>
            {pending}
          </span>
        )}
      </button>
      <span className={styles.visuallyHidden} aria-live="polite">
        {need}
      </span>

      {open && (
        <div
          className={`${styles.panel} ${styles.trackPanel}`}
          role="dialog"
          aria-label={`Incident ${active.ref} milestones`}
        >
          <div className={styles.panelHeader}>
            <span className={styles.trackPanelTitle}>
              {active.severity} · {active.ref}
            </span>
            <span className={styles.trackCount}>{formatClock((end ?? now) - start)}</span>
            <IconButton label="Close" onClick={close}>
              <CloseIcon />
            </IconButton>
          </div>

          <div className={styles.trackBody}>
            <p className={styles.msTitle}>{active.title}</p>
            <PinPage inc={active} />
            {due.length > 0 ? (
              <section className={styles.trackSection} aria-label="Needs doing now">
                <h3 className={styles.trackSectionTitle}>Needs doing now</h3>
                <ul className={styles.msList}>
                  {due.map((d) => (
                    <MilestoneItem
                      key={`${d.ruleId}:${d.n}`}
                      inc={active}
                      due={d}
                      rule={ruleOf(d.ruleId)}
                      now={now}
                      onAction={close}
                    />
                  ))}
                </ul>
              </section>
            ) : (
              <p className={styles.trackEmpty}>
                {rules.length
                  ? 'No milestones due right now.'
                  : 'No milestones set for this incident.'}
              </p>
            )}
            {att.upcoming.length > 0 && (
              <section className={styles.trackSection} aria-label="Up next">
                <h3 className={styles.trackSectionTitle}>Up next</h3>
                <ul className={styles.msNext}>
                  {att.upcoming.map((d) => (
                    <li key={`${d.ruleId}:${d.n}`}>
                      <span>{d.label}</span>
                      <span className={styles.muted}>in {formatDuration(d.dueAt - now)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {rules.length > 0 && <NotifyToggle />}
          </div>

          <div className={`${styles.trackFooter} ${styles.msFooter}`}>
            <Link to={`${href}&tab=milestones`} onClick={close}>
              All milestones
            </Link>
            <Link to={`${href}&tab=procedures`} onClick={close}>
              Procedures
            </Link>
            <Link to={href} onClick={close}>
              Open incident
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

const SUPPORT_TEXT: Record<NotifySupport, string> = {
  unsupported: 'This browser cannot show notifications.',
  denied: 'Notifications are blocked for this site in the browser settings.',
  default: '',
  granted: '',
};

/** Opt-in desktop notifications when a milestone is due (asked from this click only). */
function NotifyToggle() {
  const [on, setOn] = useState(() => notifyEnabled());
  const [support, setSupport] = useState<NotifySupport>(() => notifySupport());
  const id = 'ai-agent-ms-notify';
  return (
    <section className={styles.trackSection}>
      <div className={styles.msNotify}>
        <input
          id={id}
          type="checkbox"
          checked={on}
          disabled={support === 'unsupported' || support === 'denied'}
          onChange={async (e) => {
            const s = await setNotify(e.target.checked);
            setSupport(s);
            setOn(e.target.checked && s === 'granted');
          }}
        />
        <label htmlFor={id}>Notify me in this browser when a milestone is due</label>
      </div>
      {SUPPORT_TEXT[support] && <p className={styles.muted}>{SUPPORT_TEXT[support]}</p>}
    </section>
  );
}
