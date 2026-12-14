import React, { useState } from 'react';
import Link from '@docusaurus/Link';
import { useAgent } from '../../client/agentStore.js';
import { useAiConfig } from '../../client/config.js';
import { incidents, useIncidents } from '../../client/useIncidents.js';
import {
  CATEGORY_LABEL,
  escalationsOf,
  formatDuration,
  parseNote,
  setFields,
  statusOf,
  STATUS_LABEL,
} from '../../client/incident.js';
import PinPage from './PinPage.js';
import Button from './Button.js';
import { teamHref } from '../AiAgentIncidentPage/util.js';
import { useMilestones } from '../../client/useMilestones.js';
import { needsSentText } from '../../client/milestoneRules.js';
import styles from './styles.module.css';

/** "/triage vcenter is down" → "vcenter is down" */
const stripCommand = (s: string) => s.replace(/^\/\S+\s*/, '').trim();

/**
 * Top of the chat. In incident mode: which incident this chat feeds, and a
 * one-line note box (Enter logs it with the time). Otherwise, after a triage,
 * an offer to declare an incident so the timeline starts now, not afterwards.
 */
export default function IncidentBar() {
  const { incident, skills } = useAiConfig();
  const { activeChat } = useAgent();
  const { active, actor, saveFailed } = useIncidents();
  const [note, setNote] = useState('');
  const [name, setName] = useState('');
  const [logged, setLogged] = useState<string | null>(null);
  const ms = useMilestones(incident.enabled ? active : undefined);
  if (!incident.enabled) return null;
  const pageUrl = (id: string) => `${incident.route}?id=${encodeURIComponent(id)}`;

  if (!active) {
    const triageNames = new Set(skills.filter((s) => s.command === 'triage').map((s) => s.name));
    const triage = activeChat.messages.find(
      (m) => m.role === 'user' && m.skill && triageNames.has(m.skill),
    );
    if (!triage) return null;
    const symptom = stripCommand(triage.content);
    return (
      <div className={styles.incidentBar} data-mode="offer" role="note">
        <span className={styles.incidentBarText}>
          Working an outage? Declare an incident to keep a timestamped timeline and get an
          after-action report.
        </span>
        <Button
          variant="primary"
          onClick={() =>
            incidents.declare({
              title: symptom || activeChat.title,
              symptom: symptom || undefined,
              chatId: activeChat.id,
            })
          }
        >
          Declare incident
        </Button>
      </div>
    );
  }

  const linked = active.chatId === activeChat.id;
  const waiting = escalationsOf(active).filter((e) => !e.engagedAt && !e.releasedAt);
  const status = statusOf(active);
  const submit = () => {
    const parsed = parseNote(note);
    if (!parsed.text) return;
    incidents.log({ ...parsed, source: 'human' });
    setLogged(`Logged as ${CATEGORY_LABEL[parsed.category]}.`);
    setNote('');
    setTimeout(() => setLogged(null), 2000);
  };

  return (
    <div
      className={styles.incidentBar}
      data-mode={linked ? 'linked' : 'other'}
      role="region"
      aria-label="Incident"
    >
      <div className={styles.incidentBarHead}>
        <span className={styles.incidentDot} aria-hidden />
        <span className={styles.incidentBarText}>
          <strong>
            {active.severity} {active.ref}
          </strong>{' '}
          {active.title}. {STATUS_LABEL[status]}.
          {waiting.length > 0 && (
            <>
              {' '}
              Waiting on {waiting.map((e) => e.to).join(', ')} for{' '}
              {formatDuration(Date.now() - Math.min(...waiting.map((e) => e.escalatedAt)))}.
            </>
          )}
        </span>
        <Link to={pageUrl(active.id)} className={styles.incidentBarLink}>
          Timeline
        </Link>
        <Link
          to={teamHref(incident.route, active.id)}
          className={styles.incidentBarLink}
          title="Ask the incident coach, a subject-matter expert or the comms lead"
        >
          Team
        </Link>
        <Link
          to={`${pageUrl(active.id)}&tab=procedures`}
          className={styles.incidentBarLink}
          title="Runbooks used in this incident, with notes and output"
        >
          Procedures
        </Link>
      </div>
      <PinPage inc={active} compact className={styles.incidentBarRow} />
      <MilestoneLine
        incidentId={active.id}
        ms={ms}
        milestonesHref={`${pageUrl(active.id)}&tab=milestones`}
      />
      {!linked ? (
        <div className={styles.incidentBarRow}>
          <span className={styles.muted}>This chat is not part of the incident record.</span>
          <Button
            onClick={() =>
              incidents.update(active.id, (i) => setFields(i, { chatId: activeChat.id }))
            }
          >
            Use this chat for the incident
          </Button>
        </div>
      ) : !actor ? (
        <form
          className={styles.incidentBarRow}
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) incidents.setActor(name);
          }}
        >
          <input
            className={styles.control}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Your name, for the timeline"
            aria-label="Your name, for the timeline"
          />
          <Button type="submit" disabled={!name.trim()}>
            Save
          </Button>
        </form>
      ) : (
        <form
          className={styles.incidentBarRow}
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <input
            className={styles.control}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Log a note, e.g. m: restarted vpxd on vc01"
            aria-label="Log a note to the incident timeline"
            title="Start with d:, t:, m:, c: or r: for detection, triage, mitigation, comms or resolution"
          />
          <Button type="submit" disabled={!note.trim()}>
            Log
          </Button>
        </form>
      )}
      {(logged || saveFailed) && (
        <p className={saveFailed ? styles.errorText : styles.muted} role="status">
          {saveFailed
            ? 'This browser refused to save the incident (storage full?). Download it from the incident page.'
            : logged}
        </p>
      )}
    </div>
  );
}

/** "Next: Status update in 12 min" or, in red, "Overdue: Status update (12 min) · Mark done". */
function MilestoneLine({
  incidentId,
  ms,
  milestonesHref,
}: {
  incidentId: string;
  ms: ReturnType<typeof useMilestones>;
  milestonesHref: string;
}) {
  const { attention: att, now } = ms;
  const [failed, setFailed] = useState(false);
  const d = att.overdue[0] ?? att.dueSoon[0] ?? att.next;
  if (!d) return null;
  // A comms milestone is done with the text that was sent, which is entered on the Milestones tab.
  const rule = ms.rules.find((r) => r.id === d.ruleId);
  const needsText = rule ? needsSentText(rule) : false;
  const more = ms.pending > 1 ? ` (+${ms.pending - 1} more)` : '';
  const text =
    d.state === 'overdue'
      ? `Overdue: ${d.label} (${formatDuration(now - d.dueAt)})${more}`
      : d.state === 'due-soon'
        ? `Due soon: ${d.label} in ${formatDuration(Math.max(0, d.dueAt - now))}${more}`
        : `Next: ${d.label} in ${formatDuration(Math.max(0, d.dueAt - now))}`;
  return (
    <div className={styles.incidentBarDue} data-state={d.state}>
      <span>{text}</span>
      {d.state !== 'upcoming' && !needsText && (
        <Button
          variant="ghost"
          onClick={() => setFailed(!incidents.markMilestone(incidentId, d.ruleId, 'done'))}
          disabled={!incidents.actor()}
          title={incidents.actor() ? undefined : 'Set your name first'}
        >
          Mark done
        </Button>
      )}
      <Link to={milestonesHref} className={styles.incidentBarLink}>
        Milestones
      </Link>
      {failed && (
        <span className={styles.errorText} role="alert">
          Could not record it.
        </span>
      )}
    </div>
  );
}
