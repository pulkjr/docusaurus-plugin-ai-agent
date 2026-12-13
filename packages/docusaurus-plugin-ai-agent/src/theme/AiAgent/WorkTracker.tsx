import React, { useEffect, useRef, useState } from 'react';
import Link from '@docusaurus/Link';
import { useHistory } from '@docusaurus/router';
import { useAiConfig } from '../../client/config.js';
import { OPEN_TRACKER_EVENT } from '../../client/navEvents.js';
import { useProcedureRun } from '../../client/useWorklog.js';
import { relativeTime } from '../../client/chats.js';
import { doneCount, isComplete, nextStep, resumeUrl, type Run } from '../../client/worklog.js';
import StepChecklist from './StepChecklist.js';
import { buttonClass, IconButton } from './Button.js';
import { ChecklistIcon, CloseIcon } from './icons.js';
import { isAnotherDialogOpen } from '../../client/focus.js';
import styles from './styles.module.css';

const RING_R = 16;
const RING_C = 2 * Math.PI * RING_R;

/** Progress ring drawn around the navbar button on procedure pages. */
function Ring({ value }: { value: number }) {
  return (
    <svg className={styles.ring} viewBox="0 0 36 36" aria-hidden focusable={false}>
      <circle className={styles.ringTrack} cx="18" cy="18" r={RING_R} />
      <circle
        className={styles.ringValue}
        cx="18"
        cy="18"
        r={RING_R}
        strokeDasharray={RING_C}
        strokeDashoffset={RING_C * (1 - value)}
      />
    </svg>
  );
}

function OpenRuns({ runs, onResume }: { runs: Run[]; onResume: (r: Run) => void }) {
  return (
    <ul className={styles.openRuns}>
      {runs.map((r) => {
        const n = nextStep(r);
        return (
          <li key={r.id}>
            <div className={styles.openRunText}>
              <strong>{r.label || r.procedureTitle}</strong>
              <span className={styles.muted}>
                {r.label ? `${r.procedureTitle}. ` : ''}
                {doneCount(r)} of {r.steps.length} done
                {n ? `, next: ${r.steps[n - 1]?.title}` : ''}. Active {relativeTime(r.updatedAt)}.
              </span>
            </div>
            <button type="button" className={buttonClass('default')} onClick={() => onResume(r)}>
              Resume
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Navbar checklist: tracks procedure steps with times; highlighted on procedure pages. */
export default function WorkTracker() {
  const { worklog } = useAiConfig();
  const { procedure, stepIndex, run, log } = useProcedureRun();
  const history = useHistory();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(OPEN_TRACKER_EVENT, show);
    return () => window.removeEventListener(OPEN_TRACKER_EVENT, show);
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

  const openRuns = log.runs.filter((r) => !isComplete(r) && r.id !== run?.id);
  const total = procedure?.steps?.length ?? 0;
  const done = run ? doneCount(run) : 0;
  const close = () => setOpen(false);
  const resume = (r: Run) => {
    log.select(r.procedureUrl, r.id);
    close();
    history.push(resumeUrl(r));
  };

  const label = procedure
    ? `Steps of ${procedure.title}: ${done} of ${total} done`
    : openRuns.length
      ? `Tracked work: ${openRuns.length} in progress`
      : 'Tracked work';

  return (
    <div className={`navbar__item ${styles.navItem} ${styles.narrowHost}`} ref={wrapRef}>
      <button
        type="button"
        className={styles.trackButton}
        data-procedure={procedure ? '' : undefined}
        aria-label={label}
        title={label}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen(!open)}
      >
        {procedure && <Ring value={total ? done / total : 0} />}
        <ChecklistIcon size={20} />
        {!procedure && openRuns.length > 0 && (
          <span className={`${styles.badgeDot} ${styles.trackDot}`} aria-hidden />
        )}
      </button>

      {open && (
        <div className={`${styles.panel} ${styles.trackPanel}`} role="dialog" aria-label={label}>
          <div className={styles.panelHeader}>
            <ChecklistIcon size={18} className={styles.panelIcon} />
            <span className={styles.trackPanelTitle}>
              {procedure ? procedure.title : 'Tracked work'}
            </span>
            {procedure && (
              <span className={styles.trackCount}>
                {done}/{total}
              </span>
            )}
            <IconButton label="Close" onClick={close}>
              <CloseIcon />
            </IconButton>
          </div>

          <div className={styles.trackBody}>
            {procedure ? (
              <StepChecklist
                procedure={procedure}
                stepIndex={stepIndex}
                run={run}
                log={log}
                onNavigate={close}
              />
            ) : (
              <p className={styles.trackEmpty}>
                {openRuns.length
                  ? 'Pick up where you left off, or open a procedure to track its steps.'
                  : 'Open a procedure to track its steps. Each step you tick is logged with the time.'}
              </p>
            )}

            {openRuns.length > 0 && (
              <section className={styles.trackSection} aria-label="Other work in progress">
                {procedure && <h3 className={styles.trackSectionTitle}>Also in progress</h3>}
                <OpenRuns runs={openRuns.slice(0, 4)} onResume={resume} />
              </section>
            )}
          </div>

          <div className={styles.trackFooter}>
            <Link to={worklog.route} onClick={close}>
              Open work log
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
