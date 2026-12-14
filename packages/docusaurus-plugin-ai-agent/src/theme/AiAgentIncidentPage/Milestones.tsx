import React from 'react';
import { formatDuration, utcStamp, utcTime, type Incident } from '../../client/incident.js';
import {
  DUE_STATE_LABEL,
  adoptionText,
  appliesAt,
  cadenceText,
  satisfiedText,
  type MilestoneDue,
} from '../../client/milestoneRules.js';
import type { MilestonesState } from '../../client/useMilestones.js';
import MilestoneItem from '../AiAgent/MilestoneItem.js';
import Button from '../AiAgent/Button.js';
import styles from './styles.module.css';

function result(d: MilestoneDue): string {
  const flag =
    (d.backdated ? ' (backdated)' : '') +
    (d.legacyNoText ? ' (marked done before sent text was required)' : '');
  if (d.state === 'late' && d.doneAt !== undefined)
    return `Late +${formatDuration(d.doneAt - d.dueAt)}${flag}`;
  if (d.state === 'waived') return `Skipped${d.reason ? `: ${d.reason}` : ''}${flag}`;
  return `${DUE_STATE_LABEL[d.state]}${flag}${d.note ? `. ${d.note}` : ''}`;
}

/**
 * Milestones tab: what is due now, what's next, and everything owed so far
 * with how it went. All computed from the timeline (see milestoneRules.ts).
 */
export default function Milestones({
  inc,
  ms,
  onShowEntry,
}: {
  inc: Incident;
  ms: MilestonesState;
  onShowEntry: (entryId: string) => void;
}) {
  const { rules, schedule, attention: att, adherence, now } = ms;
  const closed = Boolean(inc.closedAt);
  const due = [...att.overdue, ...att.dueSoon];
  const history = schedule.filter(
    (d) => d.state !== 'upcoming' && d.state !== 'due-soon' && d.state !== 'overdue',
  );
  const ruleOf = (id: string) => rules.find((r) => r.id === id);

  if (!rules.length) {
    return (
      <div className={styles.msPage}>
        <p className={styles.muted}>
          {closed
            ? 'This incident was declared before milestones were set up, so none were tracked.'
            : 'No milestones are set for this site. Add `incident.milestones` to the plugin options.'}
        </p>
      </div>
    );
  }

  const adopted = adoptionText(inc);
  return (
    <div className={styles.msPage}>
      {adopted && <p className={styles.muted}>{adopted}</p>}
      {!closed && (
        <section className={styles.card} aria-labelledby="ms-now">
          <h3 id="ms-now">Needs doing now</h3>
          {due.length ? (
            <ul className={styles.msCards}>
              {due.map((d) => (
                <MilestoneItem
                  key={`${d.ruleId}:${d.n}`}
                  inc={inc}
                  due={d}
                  rule={ruleOf(d.ruleId)}
                  now={now}
                />
              ))}
            </ul>
          ) : (
            <p className={styles.muted}>Nothing due right now.</p>
          )}
        </section>
      )}

      <section className={styles.card} aria-labelledby="ms-next">
        <h3 id="ms-next">{closed ? 'Rules for this incident' : 'Up next'}</h3>
        <table className={styles.actions}>
          <thead>
            <tr>
              <th scope="col">Milestone</th>
              <th scope="col">At {inc.severity}</th>
              {!closed && <th scope="col">Next due</th>}
              <th scope="col">Counts as done</th>
            </tr>
          </thead>
          <tbody>
            {rules.map((r) => {
              const next = schedule.find(
                (d) =>
                  d.ruleId === r.id &&
                  (d.state === 'upcoming' || d.state === 'due-soon' || d.state === 'overdue'),
              );
              return (
                <tr key={r.id}>
                  <td>
                    <strong>{r.label}</strong>
                    {r.description && <div className={styles.muted}>{r.description}</div>}
                  </td>
                  <td>{cadenceText(r, inc.severity)}</td>
                  {!closed && (
                    <td className={styles.msNum}>
                      {next
                        ? `${utcTime(next.dueAt)} (${
                            next.state === 'overdue'
                              ? `${formatDuration(now - next.dueAt)} overdue`
                              : `in ${formatDuration(next.dueAt - now)}`
                          })`
                        : appliesAt(r, inc.severity)
                          ? 'Not owed now'
                          : '—'}
                    </td>
                  )}
                  <td className={styles.muted}>{satisfiedText(r)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      {adherence.length > 0 && (
        <section className={styles.card} aria-labelledby="ms-adherence">
          <h3 id="ms-adherence">How it went</h3>
          <table className={styles.actions}>
            <thead>
              <tr>
                <th scope="col">Milestone</th>
                <th scope="col">Owed</th>
                <th scope="col">On time</th>
                <th scope="col">Late</th>
                <th scope="col">Missed</th>
                {!closed && <th scope="col">Overdue</th>}
                <th scope="col">Skipped</th>
              </tr>
            </thead>
            <tbody>
              {adherence.map((a) => (
                <tr key={a.rule.id}>
                  <td>{a.rule.label}</td>
                  <td className={styles.msNum}>{a.owed}</td>
                  <td className={styles.msNum}>{a.onTime}</td>
                  <td className={styles.msNum}>{a.late}</td>
                  <td className={styles.msNum}>{a.missed}</td>
                  {!closed && <td className={styles.msNum}>{a.overdue}</td>}
                  <td className={styles.msNum}>{a.waived}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section className={styles.card} aria-labelledby="ms-history">
        <h3 id="ms-history">History</h3>
        {history.length ? (
          <table className={styles.actions}>
            <thead>
              <tr>
                <th scope="col">Milestone</th>
                <th scope="col">Due (UTC)</th>
                <th scope="col">Recorded (UTC)</th>
                <th scope="col">By</th>
                <th scope="col">Result</th>
              </tr>
            </thead>
            <tbody>
              {history.map((d) => (
                <tr key={`${d.ruleId}:${d.n}`} data-state={d.state}>
                  <td>
                    {d.label} #{d.n}
                  </td>
                  <td className={styles.msNum}>{utcStamp(d.dueAt).slice(5, 16)}</td>
                  <td className={styles.msNum}>
                    {d.doneAt !== undefined ? (
                      d.entryId ? (
                        <Button
                          variant="link"
                          onClick={() => onShowEntry(d.entryId!)}
                          title="Show it on the timeline"
                        >
                          {utcStamp(d.doneAt).slice(5, 16)}
                        </Button>
                      ) : (
                        utcStamp(d.doneAt).slice(5, 16)
                      )
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>{d.by ?? '—'}</td>
                  <td>
                    <span className={styles.msResult} data-state={d.state}>
                      {result(d)}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className={styles.muted}>Nothing owed yet.</p>
        )}
      </section>
    </div>
  );
}
