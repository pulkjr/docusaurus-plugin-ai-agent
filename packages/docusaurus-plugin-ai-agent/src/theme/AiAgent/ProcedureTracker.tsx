import React from 'react';
import Link from '@docusaurus/Link';
import { useProcedureRun } from '../../client/useWorklog.js';
import { doneCount } from '../../client/worklog.js';
import { buttonClass } from './Button.js';
import StepChecklist from './StepChecklist.js';
import styles from './styles.module.css';

/**
 * "Step n of m" tracker shown in the chat when the current page is (part of)
 * a procedure. Ticks are the same record as the navbar tracker and work log.
 */
export default function ProcedureTracker({ compact = false }: { compact?: boolean }) {
  const { procedure, stepIndex, run, log } = useProcedureRun();
  if (!procedure?.steps) return null;
  const steps = procedure.steps;
  const prev =
    stepIndex > 1
      ? steps[stepIndex - 2]
      : stepIndex === 1
        ? { url: procedure.url, title: 'Overview' }
        : undefined;
  const next = steps[stepIndex];

  return (
    <details className={styles.tracker} open={!compact}>
      <summary>
        <span className={styles.trackerTitle}>
          {procedure.title}
          {run?.label ? <span className={styles.trackerLabel}>{run.label}</span> : null}
        </span>
        <span className={styles.trackerStep}>
          <span>
            {stepIndex > 0 ? `Step ${stepIndex} of ${steps.length}` : `${steps.length} steps`}
          </span>
          <span className={styles.trackerDone}>
            {run ? doneCount(run) : 0} of {steps.length} done
          </span>
        </span>
      </summary>
      <StepChecklist procedure={procedure} stepIndex={stepIndex} run={run} log={log} slim />
      <div className={styles.trackerNav}>
        {prev?.url ? (
          <Link className={buttonClass('default')} to={prev.url}>
            ← {prev.title}
          </Link>
        ) : (
          <span />
        )}
        {next?.url ? (
          <Link className={buttonClass('primary')} to={next.url}>
            {next.title} →
          </Link>
        ) : null}
      </div>
    </details>
  );
}
