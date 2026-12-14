import React, { useEffect, useState } from 'react';
import Layout from '@theme/Layout';
import Head from '@docusaurus/Head';
import { useHistory } from '@docusaurus/router';
import useBaseUrl from '@docusaurus/useBaseUrl';
import { useAiConfig } from '../../client/config.js';
import { useWorklog, type WorklogApi } from '../../client/useWorklog.js';
import { useDocsData } from '../../client/hooks.js';
import { revisionOf } from '../../client/revision.js';
import { findPage } from '../../client/data.js';
import { NOTE_KIND_LABEL, commandLabel, runNotes } from '../../client/annotations.js';
import { siteStorage } from '../../client/siteStorage.js';
import { copyText, downloadJson } from '../../client/outbound.js';
import OwnerEmail from '../AiAgent/OwnerEmail.js';
import SafeLink from '../AiAgent/SafeLink.js';
import ImportFile, { type ImportOutcome } from '../AiAgent/ImportFile.js';
import { parseWorklogExport, worklogExport } from '../../client/importMerge.js';
import {
  dayExport,
  exportFileName,
  getExportedAt,
  localDate,
  setExportedAt,
} from '../../client/adoExport.js';
import {
  dayName,
  dayText,
  doneCount,
  formatDuration,
  formatSpan,
  formatTime,
  groupByDay,
  isComplete,
  nextStep,
  notesOf,
  startOfDay,
  resumeUrl,
  type Day,
  type DayEntry,
  type Run,
} from '../../client/worklog.js';
import Button, { IconButton } from '../AiAgent/Button.js';
import { CheckIcon, CopyIcon, DownloadIcon, TrashIcon } from '../AiAgent/icons.js';
import WorkItemInput from '../AiAgent/WorkItemInput.js';
import styles from './styles.module.css';

function useNow(ms = 60_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

function Progress({ run }: { run: Run }) {
  const total = run.steps.length || 1;
  return (
    <span className={styles.progress} aria-hidden>
      {run.steps.map((_, i) => (
        <span key={i} data-done={run.done[i + 1] ? '' : undefined} style={{ flex: 1 / total }} />
      ))}
    </span>
  );
}

function InProgress({ runs, onResume }: { runs: Run[]; onResume: (r: Run) => void }) {
  if (!runs.length) return null;
  return (
    <section className={styles.open} aria-labelledby="wl-open">
      <h2 id="wl-open" className={styles.h2}>
        In progress
      </h2>
      <ul className={styles.openList}>
        {runs.map((r) => {
          const n = nextStep(r);
          return (
            <li key={r.id} className={styles.openItem}>
              <div className={styles.openName}>
                <strong>{r.label || 'Unnamed run'}</strong>
                <SafeLink to={r.procedureUrl}>{r.procedureTitle}</SafeLink>
              </div>
              <div className={styles.openState}>
                <Progress run={r} />
                <span>
                  {doneCount(r)} of {r.steps.length} done
                </span>
              </div>
              <Button variant="primary" onClick={() => onResume(r)}>
                {n ? `Resume at step ${n}` : 'Open'}
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function localStore(): Storage | undefined {
  return siteStorage();
}

function Entry({
  entry,
  onDelete,
  log,
}: {
  entry: DayEntry;
  onDelete: (r: Run) => void;
  log: WorklogApi;
}) {
  const { run } = entry;
  const [confirming, setConfirming] = useState(false);
  const complete = isComplete(run);
  const finishedToday =
    complete && run.completedAt !== undefined && entry.steps.some((s) => s.at === run.completedAt);
  return (
    <li className={styles.entry}>
      <div className={styles.entryHead}>
        <time className={styles.time} dateTime={new Date(entry.first).toISOString()}>
          {formatTime(entry.first)}
        </time>
        <div className={styles.entryName}>
          <h3>{run.label || run.procedureTitle}</h3>
          <p>
            {run.label ? <SafeLink to={run.procedureUrl}>{run.procedureTitle}</SafeLink> : null}
            {run.label ? '. ' : ''}
            {entry.started ? 'Started' : 'Continued'}
            {entry.last - entry.first >= 60_000
              ? `, ${formatDuration(entry.last - entry.first)} from first to last step`
              : ''}
            .
          </p>
        </div>
        <div className={styles.entryActions}>
          <WorkItemInput
            compact
            value={run.workItemId}
            describe={run.label || run.procedureTitle}
            onCommit={(input) => log.setWorkItem(run.id, input)}
          />
          {confirming ? (
            <>
              <Button variant="danger" onClick={() => onDelete(run)}>
                Delete run
              </Button>
              <Button variant="ghost" onClick={() => setConfirming(false)}>
                Keep
              </Button>
            </>
          ) : (
            <IconButton
              className={styles.deleteIcon}
              label={`Delete ${run.label || run.procedureTitle} from the work log`}
              onClick={() => setConfirming(true)}
            >
              <TrashIcon size={15} />
            </IconButton>
          )}
        </div>
      </div>
      {entry.steps.length > 0 && (
        <ol className={styles.stepList}>
          {entry.steps.map((s) => (
            <li key={s.step}>
              <time className={styles.time} dateTime={new Date(s.at).toISOString()}>
                {formatTime(s.at)}
              </time>
              <span className={styles.tick} aria-hidden>
                <CheckIcon size={11} />
              </span>
              <span>
                <span className={styles.stepNo}>Step {s.step}.</span>{' '}
                {s.url ? <SafeLink to={s.url}>{s.title}</SafeLink> : s.title}
              </span>
            </li>
          ))}
        </ol>
      )}
      <RunNotes run={run} dayStart={startOfDay(entry.first)} />
      {finishedToday && <p className={styles.finished}>Procedure complete.</p>}
    </li>
  );
}

/** Notes written in the procedure during this run on this day, and emailing improvements. */
function RunNotes({ run, dayStart }: { run: Run; dayStart: number }) {
  const { data } = useDocsData();
  const [emailing, setEmailing] = useState(false);
  const notes = runNotes(run).filter((n) => !n.struck && startOfDay(n.at) === dayStart);
  if (!notes.length) return null;
  const improvements = notes.filter((n) => n.kind === 'improvement');
  return (
    <div className={styles.runNotes}>
      <ul>
        {notes.map((n) => (
          <li key={n.id} data-kind={n.kind}>
            <time className={styles.time} dateTime={new Date(n.at).toISOString()}>
              {formatTime(n.at)}
            </time>{' '}
            <strong>{NOTE_KIND_LABEL[n.kind]}</strong>
            {n.stepN ? ` (step ${n.stepN})` : ''}
            {n.sentAt ? ' · sent to owner' : ''}:{' '}
            {n.kind === 'output' ? (
              <>
                {n.command ? <code>{commandLabel(n.command)}</code> : null}
                <pre>{n.text}</pre>
              </>
            ) : (
              n.text
            )}
          </li>
        ))}
      </ul>
      {improvements.length > 0 &&
        (emailing ? (
          <OwnerEmail
            procedureTitle={run.procedureTitle}
            procedureUrl={run.procedureUrl}
            owners={data ? findPage(data, run.procedureUrl)?.owners : undefined}
            revision={revisionOf(data ? findPage(data, run.procedureUrl) : undefined)}
            notes={improvements}
            evidence={notes.filter((n) => n.kind === 'output')}
            context={`While working “${run.label || run.procedureTitle}”`}
            onClose={() => setEmailing(false)}
          />
        ) : (
          <Button variant="ghost" onClick={() => setEmailing(true)}>
            Email the process owner
          </Button>
        ))}
    </div>
  );
}

function DaySection({
  day,
  now,
  onDelete,
  log,
}: {
  day: Day;
  now: number;
  onDelete: (r: Run) => void;
  log: WorklogApi;
}) {
  const [copied, setCopied] = useState(false);
  const siteUrl = useBaseUrl('/', { absolute: true });
  const { environment } = useAiConfig();
  const date = localDate(day.start);
  const [exportedAt, setExported] = useState<number | undefined>();
  const [withOutput, setWithOutput] = useState(false);
  const hasOutput = day.entries.some((e) =>
    notesOf(e.run).some((n) => n.kind === 'output' && startOfDay(n.at) === day.start),
  );
  useEffect(() => setExported(getExportedAt(localStore(), date)), [date]);
  const worked = day.entries.filter((e) => e.steps.length > 0);
  const unassigned = worked.filter((e) => !e.run.workItemId).length;
  const changed = exportedAt !== undefined && worked.some((e) => e.run.updatedAt > exportedAt);
  const exportAdo = () => {
    const at = Date.now();
    const data = dayExport(day, {
      siteUrl: new URL(siteUrl, window.location.origin).href,
      allRuns: log.runs,
      now: at,
      environmentLabel: environment?.label,
      includeOutput: withOutput,
    });
    downloadJson(exportFileName(date), data);
    setExportedAt(localStore(), date, at);
    setExported(at);
  };
  const first = Math.min(...day.entries.map((e) => e.first));
  const last = Math.max(...day.entries.map((e) => e.last));
  const steps = day.entries.reduce((n, e) => n + e.steps.length, 0);
  const id = `wl-day-${day.start}`;
  const copy = async () => {
    try {
      setCopied(await copyText(dayText(day, now)));
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };
  return (
    <section className={styles.day} aria-labelledby={id}>
      <header className={styles.dayHead}>
        <h2 id={id} className={styles.h2}>
          {dayName(day.start, now)}
        </h2>
        <p className={styles.daySummary}>
          {steps} {steps === 1 ? 'step' : 'steps'} on {day.entries.length}{' '}
          {day.entries.length === 1 ? 'target' : 'targets'}, {formatSpan(first, last)}.
        </p>
        <Button variant="ghost" icon={<CopyIcon />} onClick={copy}>
          {copied ? 'Copied' : 'Copy as text'}
        </Button>
        <Button
          variant="ghost"
          icon={<DownloadIcon />}
          onClick={exportAdo}
          disabled={!worked.length}
          title="Download this day as JSON for updating Azure DevOps work items"
        >
          Export for ADO
        </Button>
        {hasOutput && (
          <label className={styles.exportNote}>
            <input
              type="checkbox"
              checked={withOutput}
              onChange={(e) => setWithOutput(e.target.checked)}
            />{' '}
            Include recorded command output (check it for secrets first)
          </label>
        )}
        {(unassigned > 0 || exportedAt !== undefined) && (
          <p className={styles.exportNote}>
            {unassigned > 0 &&
              `${unassigned} ${unassigned === 1 ? 'run has' : 'runs have'} no work item and ${unassigned === 1 ? 'is' : 'are'} exported under “unassigned”. `}
            {exportedAt !== undefined &&
              `Exported ${formatTime(exportedAt)}${changed ? ', changed since export' : ''}.`}
          </p>
        )}
      </header>
      <ol className={styles.entries}>
        {day.entries.map((e) => (
          <Entry key={e.run.id} entry={e} onDelete={onDelete} log={log} />
        ))}
      </ol>
    </section>
  );
}

function importWorklog(text: string, log: WorklogApi): ImportOutcome {
  const parsed = parseWorklogExport(text);
  if ('error' in parsed) return { ok: false, message: parsed.error };
  const r = log.importRuns(parsed.runs);
  const parts = [
    r.added && `${r.added} new ${r.added === 1 ? 'run' : 'runs'}`,
    r.merged && `${r.merged} merged`,
    r.conflicts &&
      `${r.conflicts} ${r.conflicts === 1 ? 'field' : 'fields'} kept as they were here`,
    parsed.skipped && `${parsed.skipped} incomplete skipped`,
  ].filter(Boolean);
  return {
    ok: true,
    message:
      r.added || r.merged
        ? `Imported: ${parts.join(', ')}.`
        : `Nothing new: this browser already has every run in the file${parts.length ? ` (${parts.join(', ')})` : ''}.`,
  };
}

/** What you worked on, by day, with the time each procedure step was ticked. */
export default function AiAgentWorklogPage() {
  const { worklog, environment } = useAiConfig();
  const log = useWorklog();
  const siteUrl = useBaseUrl('/', { absolute: true });
  const history = useHistory();
  const now = useNow();
  const open = log.runs.filter((r) => !isComplete(r));
  const days = groupByDay(log.runs);

  const resume = (r: Run) => {
    log.select(r.procedureUrl, r.id);
    history.push(resumeUrl(r));
  };

  return (
    <Layout title="Work log" description="Procedure steps you completed, with times">
      <Head>
        <meta name="robots" content="noindex" />
      </Head>
      <main className={styles.page}>
        <header className={styles.pageHead}>
          <h1 className={styles.h1}>Work log</h1>
          <p className={styles.lede}>
            Every procedure step you tick is logged here with the time, so you can see what you did
            and carry on where you stopped. Kept in this browser for {worklog.retentionDays} days
            (longer for runs tied to a work item that have not been exported since they changed).
          </p>
          <div className={styles.toolbar}>
            <Button
              variant="ghost"
              icon={<DownloadIcon />}
              disabled={!log.runs.length}
              title="Every run, to import in another browser"
              onClick={() =>
                downloadJson(
                  `worklog-${localDate(Date.now())}.json`,
                  worklogExport(
                    log.runs,
                    new URL(siteUrl, window.location.origin).href,
                    Date.now(),
                    environment?.label,
                  ),
                )
              }
            >
              Download work log
            </Button>
            <ImportFile
              label="Import work log…"
              title="Add or merge runs from a work log downloaded in another browser"
              onText={(text) => importWorklog(text, log)}
            />
          </div>
        </header>

        <InProgress runs={open} onResume={resume} />

        {days.length ? (
          days.map((d) => (
            <DaySection
              key={d.start}
              day={d}
              now={now}
              onDelete={(r) => log.remove(r.id)}
              log={log}
            />
          ))
        ) : (
          <div className={styles.empty}>
            <p>
              Nothing logged yet. Open a procedure, then use the checklist button next to the agent
              icon to tick off steps as you finish them.
            </p>
          </div>
        )}
      </main>
    </Layout>
  );
}
