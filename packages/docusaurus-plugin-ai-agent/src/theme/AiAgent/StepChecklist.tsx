import React, { useEffect, useId, useState } from 'react';
import Link from '@docusaurus/Link';
import {
  doneCount,
  formatDuration,
  formatTime,
  isComplete,
  MAX_LABEL,
  parseWorkItemId,
  runName,
  type Run,
} from '../../client/worklog.js';
import type { WorklogApi } from '../../client/useWorklog.js';
import type { DocPage } from '../../shared/types.js';
import Button, { buttonClass } from './Button.js';
import { CheckIcon } from './icons.js';
import WorkItemInput from './WorkItemInput.js';
import styles from './styles.module.css';

interface Props {
  procedure: DocPage;
  /** 1-based step on screen, 0 on the overview. */
  stepIndex: number;
  run?: Run;
  log: WorklogApi;
  /** Called when a link inside is followed (e.g. to close a dropdown). */
  onNavigate?: () => void;
  /** Hide the name field and run picker (the chat panel shows a slimmer list). */
  slim?: boolean;
}

/** Name field for the run: saved on blur / Enter; starts a run if there is none yet. */
function RunLabel({ procedure, run, log }: { procedure: DocPage; run?: Run; log: WorklogApi }) {
  const id = useId();
  const [value, setValue] = useState(run?.label ?? '');
  useEffect(() => setValue(run?.label ?? ''), [run?.id, run?.label]);
  const commit = () => {
    const v = value.trim();
    if (run) log.rename(run.id, v);
    else if (v) log.start(procedure, v);
  };
  return (
    <div className={styles.runLabel}>
      <label htmlFor={id}>Working on</label>
      <input
        id={id}
        className={styles.runLabelInput}
        value={value}
        maxLength={MAX_LABEL}
        placeholder="e.g. Prod Boston VMware cluster"
        autoComplete="off"
        onChange={(e) => setValue(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          // Blurring saves; saving here too would start two runs.
          if (e.key === 'Enter') {
            e.preventDefault();
            (e.target as HTMLInputElement).blur();
          } else if (e.key === 'Escape') {
            setValue(run?.label ?? '');
          }
        }}
      />
    </div>
  );
}

export default function StepChecklist({ procedure, stepIndex, run, log, onNavigate, slim }: Props) {
  const steps = procedure.steps ?? [];
  const others = log.runsOf(procedure.url);
  const complete = run ? isComplete(run) : false;
  const last = run ? Math.max(run.startedAt, ...Object.values(run.done)) : 0;

  return (
    <div className={styles.checklist}>
      {!slim && (
        <>
          {others.length > 1 && run && (
            <label className={styles.runPicker}>
              <span className={styles.visuallyHidden}>Switch run</span>
              <select
                className={styles.control}
                value={run.id}
                onChange={(e) => log.select(procedure.url, e.target.value)}
              >
                {others.map((r) => (
                  <option key={r.id} value={r.id}>
                    {(r.label || 'Unnamed run') +
                      (isComplete(r) ? ', done' : `, ${doneCount(r)} of ${r.steps.length}`)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className={styles.runFields}>
            <RunLabel procedure={procedure} run={run} log={log} />
            <WorkItemInput
              value={run?.workItemId}
              onCommit={(input) => {
                if (run) return log.setWorkItem(run.id, input);
                if (!input.trim()) return true;
                const id = parseWorkItemId(input);
                if (id) log.start(procedure, '', id);
                return id !== undefined;
              }}
            />
          </div>
        </>
      )}

      <ol className={styles.steps} aria-label={`Steps of ${procedure.title}`}>
        {steps.map((s, i) => {
          const n = i + 1;
          const at = run?.done[n];
          const here = n === stepIndex;
          return (
            <li
              key={n}
              className={styles.step}
              data-done={at ? '' : undefined}
              aria-current={here ? 'step' : undefined}
            >
              <label className={styles.stepCheck}>
                <input
                  type="checkbox"
                  checked={Boolean(at)}
                  onChange={() => log.toggle(procedure, n, run?.id)}
                  aria-label={`Step ${n} done: ${s.title}`}
                />
                <span className={styles.stepBox} aria-hidden>
                  {at ? <CheckIcon size={12} /> : n}
                </span>
              </label>
              <span className={styles.stepTitle}>
                {s.url && !here ? (
                  <Link to={s.url} onClick={onNavigate}>
                    {s.title}
                  </Link>
                ) : (
                  <span>{s.title}</span>
                )}
                {here && <span className={styles.stepHere}>You’re here</span>}
              </span>
              {at ? (
                <time className={styles.stepTime} dateTime={new Date(at).toISOString()}>
                  {formatTime(at)}
                </time>
              ) : null}
            </li>
          );
        })}
      </ol>

      {!slim && (
        <p className={styles.runMeta}>
          {!run
            ? 'Tick a step to start tracking. Times are saved in this browser.'
            : complete
              ? `Done at ${formatTime(run.completedAt ?? last)}, ${formatDuration(last - run.startedAt)} in all.`
              : `Started ${formatTime(run.startedAt)}. ${doneCount(run)} of ${steps.length} done.`}
        </p>
      )}
      {!slim && complete && run && (
        <button
          type="button"
          className={buttonClass('default', styles.runNew)}
          onClick={() => log.start(procedure)}
        >
          Start another run of this procedure
        </button>
      )}
      {!slim && !complete && run && (
        <Button
          variant="link"
          onClick={() => log.start(procedure)}
          title={`Keep ${runName(run)} and track a second target separately`}
        >
          Track another target
        </Button>
      )}
    </div>
  );
}
