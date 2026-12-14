import React, { useEffect, useMemo, useState } from 'react';
import Link from '@docusaurus/Link';
import { useHistory, useLocation } from '@docusaurus/router';
import { useAiConfig } from '../../client/config.js';
import { incidents, useIncidents } from '../../client/useIncidents.js';
import { parseWorkItemId } from '../../client/worklog.js';
import {
  CATEGORIES,
  CATEGORY_LABEL,
  addEntry,
  editEntry,
  formatClock,
  formatDuration as fmtDur,
  MILESTONES,
  MILESTONE_LABEL,
  parseNote,
  parseUtc,
  ROLE_LABEL,
  SEVERITIES,
  setFields,
  setItsm,
  MAX_ITSM_CHANGES,
  MAX_ITSM_REF,
  setMilestone,
  setRole,
  setSeverity,
  sortedEntries,
  closeChecklist,
  pagesOf,
  statusOf,
  statusText,
  strikeEntry,
  canStrike,
  strikeHistory,
  utcDate,
  utcInput,
  utcStamp,
  utcTime,
  unconfirmedTime,
  type Category,
  type CheckWhere,
  type Incident,
  type Milestone,
  type Role,
  type Severity,
  type TimelineEntry,
} from '../../client/incident.js';
import SecretWarning from '../AiAgent/SecretWarning.js';
import SafeLink from '../AiAgent/SafeLink.js';
import { maskSecrets } from '../../client/redact.js';
import Button from '../AiAgent/Button.js';
import Markdown from '../AiAgent/Markdown.js';
import { askedWhom, reportMarkdown } from '../../client/incidentReport.js';
import IncidentReport from './Report.js';
import Milestones from './Milestones.js';
import { useMilestones, type MilestonesState } from '../../client/useMilestones.js';
import Escalations from './Escalations.js';
import { HandoverBanner, HandoverButton, HandoverPreview } from './Handover.js';
import IncidentTeam, { type TeamRequest } from './Team.js';
import { isClosureKind } from './CloseOut.js';
import Procedures from './Procedures.js';
import { incidentHref, useNow } from './util.js';
import styles from './styles.module.css';

/** A text field that saves when you leave it (or press Enter), not on every keystroke. */
function BlurField({
  label,
  value,
  onCommit,
  placeholder,
  multiline,
  className,
  maxLength,
}: {
  label: string;
  value: string;
  onCommit: (v: string) => void;
  placeholder?: string;
  multiline?: boolean;
  className?: string;
  maxLength?: number;
}) {
  const [v, setV] = useState(value);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setV(value);
  }, [value, focused]);
  const commit = () => {
    setFocused(false);
    if (v !== value) onCommit(v);
  };
  const common = {
    className: `${styles.input} ${className ?? ''}`,
    value: v,
    placeholder,
    maxLength,
    'aria-label': label,
    onFocus: () => setFocused(true),
    onBlur: commit,
  };
  return multiline ? (
    <textarea {...common} rows={3} onChange={(e) => setV(e.target.value)} />
  ) : (
    <input
      {...common}
      onChange={(e) => setV(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
    />
  );
}

/** ITSM cross-references: free text, shown as text (never links), logged when committed. */
function ItsmCard({ inc, actor }: { inc: Incident; actor: string }) {
  const it = inc.itsm ?? {};
  const [add, setAdd] = useState('');
  const changes = it.change ?? [];
  const save = (patch: Parameters<typeof setItsm>[1]) =>
    incidents.update(inc.id, (i) => setItsm(i, patch, actor));
  const addChange = () => {
    if (!add.trim()) return;
    save({ change: [...changes, add] });
    setAdd('');
  };
  return (
    <section className={styles.card} aria-labelledby="inc-itsm">
      <h3 id="inc-itsm">ITSM references</h3>
      <p className={styles.muted}>
        Free text from your ITSM tool, kept with the incident. Changes are logged.
      </p>
      <label className={styles.field}>
        ITSM incident
        <BlurField
          label="ITSM incident"
          value={it.incident ?? ''}
          placeholder="e.g. INC0012345"
          maxLength={MAX_ITSM_REF}
          onCommit={(v) => save({ incident: v })}
        />
      </label>
      <fieldset className={styles.itsmGroup}>
        <legend>Related change?</legend>
        {(['yes', 'no', 'unknown'] as const).map((v) => (
          <label key={v} className={styles.inline}>
            <input
              type="radio"
              name={`itsm-related-${inc.id}`}
              checked={it.changeRelated === v}
              onChange={() => save({ changeRelated: v })}
            />
            {v === 'yes' ? 'Yes' : v === 'no' ? 'No' : 'Unknown'}
          </label>
        ))}
      </fieldset>
      <div className={styles.field} role="group" aria-label="ITSM change references">
        Change references
        {changes.length > 0 && (
          <ul className={styles.itsmList}>
            {changes.map((c) => (
              <li key={c}>
                <span>{c}</span>
                <Button
                  variant="ghost"
                  aria-label={`Remove change reference ${c}`}
                  onClick={() => save({ change: changes.filter((x) => x !== c) })}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
        {changes.length < MAX_ITSM_CHANGES ? (
          <div className={styles.itsmAdd}>
            <input
              className={styles.input}
              value={add}
              maxLength={MAX_ITSM_REF}
              placeholder="e.g. CHG0004567"
              aria-label="Add change reference"
              onChange={(e) => setAdd(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addChange();
                }
              }}
            />
            <Button disabled={!add.trim()} onClick={addChange}>
              Add
            </Button>
          </div>
        ) : (
          <span className={styles.muted}>Up to {MAX_ITSM_CHANGES} references.</span>
        )}
      </div>
      <label className={styles.field}>
        ITSM problem
        <BlurField
          label="ITSM problem"
          value={it.problem ?? ''}
          placeholder="e.g. PRB0001234"
          maxLength={MAX_ITSM_REF}
          onCommit={(v) => save({ problem: v })}
        />
      </label>
    </section>
  );
}

function NoteComposer({ inc, actor }: { inc: Incident; actor: string }) {
  const [category, setCategory] = useState<Category>('note');
  const [text, setText] = useState('');
  const [when, setWhen] = useState('');
  const [output, setOutput] = useState('');
  const [showOutput, setShowOutput] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const closed = Boolean(inc.closedAt);

  const submit = () => {
    const parsed = parseNote(text, category);
    if (!parsed.text && !output.trim()) return;
    const at = when.trim() ? parseUtc(when) : undefined;
    if (when.trim() && at === undefined) {
      setError('Time: use UTC "HH:MM" or "YYYY-MM-DD HH:MM", or leave empty for now.');
      return;
    }
    incidents.update(inc.id, (i) =>
      addEntry(i, { ...parsed, detail: output, at, source: 'human' }, actor),
    );
    setText('');
    setOutput('');
    setWhen('');
    setShowOutput(false);
    setError(null);
  };

  return (
    <form
      className={styles.composer}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      aria-label="Log to the timeline"
    >
      <div className={styles.chips} role="radiogroup" aria-label="Category">
        {CATEGORIES.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={category === c}
            className={styles.chip}
            data-cat={c}
            onClick={() => setCategory(c)}
          >
            {CATEGORY_LABEL[c]}
          </button>
        ))}
      </div>
      <textarea
        className={styles.input}
        rows={2}
        value={text}
        disabled={closed}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            submit();
          }
        }}
        placeholder={
          closed
            ? 'The incident is closed. Reopen it to add to the timeline.'
            : 'What did you see, try, decide or tell people? Enter logs it with the time.'
        }
        aria-label="Timeline note"
      />
      {showOutput && (
        <textarea
          className={`${styles.input} ${styles.mono}`}
          rows={5}
          value={output}
          onChange={(e) => setOutput(e.target.value)}
          placeholder="Paste command output or log lines"
          aria-label="Attached output"
        />
      )}
      <SecretWarning
        text={`${text}\n${output}`}
        where="The timeline is kept in this browser; reports and exports mask it."
        onMask={() => {
          setText(maskSecrets(text));
          setOutput(maskSecrets(output));
        }}
      />
      <div className={styles.composerRow}>
        <label className={styles.inline}>
          Happened at (UTC)
          <input
            className={`${styles.input} ${styles.short}`}
            value={when}
            onChange={(e) => setWhen(e.target.value)}
            placeholder="now"
            disabled={closed}
          />
        </label>
        <Button variant="ghost" onClick={() => setShowOutput((s) => !s)} disabled={closed}>
          {showOutput ? 'Remove output' : 'Attach output'}
        </Button>
        <span className={styles.spacer} />
        <Button
          type="submit"
          variant="primary"
          disabled={closed || (!text.trim() && !output.trim())}
        >
          Log {CATEGORY_LABEL[parseNote(text, category).category].toLowerCase()}
        </Button>
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

function Entry({ e, inc, actor }: { e: TimelineEntry; inc: Incident; actor: string }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(e.text);
  const backfilled = e.recordedAt - e.at > 120_000;
  const who = e.source === 'system' ? (e.change ? `System, by ${e.actor}` : 'System') : e.actor;
  return (
    <li
      id={`entry-${e.id}`}
      tabIndex={-1}
      className={styles.entry}
      data-cat={e.category}
      data-source={e.source}
      data-struck={e.struck ? '' : undefined}
    >
      <time
        className={styles.time}
        dateTime={new Date(e.at).toISOString()}
        title={`Logged ${utcStamp(e.recordedAt)}; your time ${new Date(e.at).toLocaleString()}`}
      >
        {utcStamp(e.at).slice(11)}
        {backfilled && <span title={`Logged later, at ${utcStamp(e.recordedAt)}`}> †</span>}
      </time>
      <div className={styles.entryBody}>
        <div className={styles.entryMeta}>
          <span className={styles.cat} data-cat={e.category}>
            {CATEGORY_LABEL[e.category]}
          </span>
          <span className={styles.muted}>
            {who}
            {e.source === 'agent' ? ` asked ${askedWhom(e)}` : ''}
          </span>
          {e.revisions?.length ? (
            <details className={styles.revisions}>
              <summary>edited</summary>
              <ul>
                {e.revisions.map((r) => (
                  <li key={r.at}>
                    Before {utcStamp(r.at)} ({r.actor}): {r.text}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          {e.struck && (
            <span className={styles.muted}>
              marked wrong by {e.struck.actor} at {utcStamp(e.struck.at).slice(11)}
            </span>
          )}
          {strikeHistory(e).length > 1 ? (
            <details className={styles.revisions}>
              <summary>strike history</summary>
              <ul>
                {strikeHistory(e).map((h) => (
                  <li key={`${h.at}-${h.action}`}>
                    {h.action === 'strike' ? 'Marked wrong' : 'Restored'} {utcStamp(h.at)} (
                    {h.actor}){h.reason ? `: ${h.reason}` : ''}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
        {editing ? (
          <form
            className={styles.editRow}
            onSubmit={(ev) => {
              ev.preventDefault();
              incidents.update(inc.id, (i) => editEntry(i, e.id, draft, actor));
              setEditing(false);
            }}
          >
            <input
              className={styles.input}
              value={draft}
              onChange={(ev) => setDraft(ev.target.value)}
              autoFocus
              aria-label="Edit note"
            />
            <Button type="submit" variant="primary">
              Save
            </Button>
            <Button variant="ghost" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </form>
        ) : (
          <p className={styles.entryText}>
            {e.source === 'agent' ? `“${e.text}”` : e.text}
            {e.link && e.source !== 'agent' && (
              <>
                {' '}
                <SafeLink to={e.link.url}>{e.link.title}</SafeLink>
              </>
            )}
          </p>
        )}
        {e.detail &&
          (e.source === 'agent' ? (
            <details className={styles.detail}>
              <summary>Agent answer</summary>
              <Markdown>{e.detail}</Markdown>
            </details>
          ) : (
            <pre className={styles.output}>{e.detail}</pre>
          ))}
      </div>
      {!inc.closedAt && e.source !== 'system' && canStrike(e) && !editing && (
        <div className={styles.entryActions}>
          {e.source === 'human' && !e.struck && (
            <Button
              variant="ghost"
              onClick={() => {
                setDraft(e.text);
                setEditing(true);
              }}
            >
              Edit
            </Button>
          )}
          <Button
            variant="ghost"
            onClick={() => incidents.update(inc.id, (i) => strikeEntry(i, e.id, actor))}
          >
            {e.struck ? 'Restore' : 'Mark wrong'}
          </Button>
        </div>
      )}
    </li>
  );
}

function Timeline({ inc, actor }: { inc: Incident; actor: string }) {
  const [showAgent, setShowAgent] = useState(true);
  const [showPages, setShowPages] = useState(false);
  const [newestFirst, setNewestFirst] = useState(true);
  const all = useMemo(() => sortedEntries(inc), [inc]);
  const shown = all.filter(
    (e) =>
      (showAgent || e.source !== 'agent') &&
      (showPages || !(e.source === 'system' && /^Opened /.test(e.text))),
  );
  if (newestFirst) shown.reverse();
  let lastDay = '';
  return (
    <section aria-labelledby="inc-tl" className={styles.section}>
      <div className={styles.timelineHead}>
        <h2 id="inc-tl" className={styles.h2}>
          Timeline <span className={styles.muted}>(UTC)</span>
        </h2>
        <label className={styles.inline}>
          <input
            type="checkbox"
            checked={showAgent}
            onChange={(e) => setShowAgent(e.target.checked)}
          />
          Agent questions
        </label>
        <label className={styles.inline}>
          <input
            type="checkbox"
            checked={showPages}
            onChange={(e) => setShowPages(e.target.checked)}
          />
          Pages opened
        </label>
        <Button variant="ghost" onClick={() => setNewestFirst((n) => !n)}>
          {newestFirst ? 'Newest first' : 'Oldest first'}
        </Button>
      </div>
      <ol className={styles.timeline}>
        {shown.map((e) => {
          const day = utcDate(e.at);
          const sep = day !== lastDay;
          lastDay = day;
          return (
            <React.Fragment key={e.id}>
              {sep && (
                <li className={styles.daySep} aria-hidden>
                  {day}
                </li>
              )}
              <Entry e={e} inc={inc} actor={actor} />
            </React.Fragment>
          );
        })}
      </ol>
      {all.some((e) => e.recordedAt - e.at > 120_000) && (
        <p className={styles.muted}>† Logged after the fact; the time shown is when it happened.</p>
      )}
    </section>
  );
}

function MilestoneField({ inc, m, actor }: { inc: Incident; m: Milestone; actor: string }) {
  const value = inc.milestones[m];
  // Impact start and detected stay unconfirmed until someone sets them (plan D1).
  const unconfirmed =
    (m === 'impactStart' || m === 'detected') && !value ? unconfirmedTime(inc, m) : undefined;
  const [v, setV] = useState(value ? utcInput(value) : '');
  const [bad, setBad] = useState(false);
  useEffect(() => setV(value ? utcInput(value) : ''), [value]);
  const commit = () => {
    if (!v.trim()) {
      if (value !== undefined && m !== 'declared')
        incidents.update(inc.id, (i) => setMilestone(i, m, undefined, actor));
      setBad(false);
      return;
    }
    const t = parseUtc(v);
    if (t === undefined || t > Date.now() + 60_000) {
      setBad(true);
      return;
    }
    setBad(false);
    if (t !== value) incidents.update(inc.id, (i) => setMilestone(i, m, t, actor));
  };
  return (
    <>
      <label className={styles.field}>
        {MILESTONE_LABEL[m]}
        {unconfirmed && (
          <span className={styles.muted}>
            Unconfirmed
            {unconfirmed.legacy ? ` (legacy value ${utcStamp(unconfirmed.legacy)})` : ''}
          </span>
        )}
        <input
          className={styles.input}
          value={v}
          placeholder="YYYY-MM-DD HH:MM"
          aria-invalid={bad || undefined}
          disabled={Boolean(inc.closedAt)}
          onChange={(e) => setV(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          }}
        />
        {bad && (
          <span className={styles.error}>
            Use UTC, e.g. {utcInput(Date.now())}; not in the future.
          </span>
        )}
      </label>
      {unconfirmed?.legacy && !inc.closedAt && (
        <Button
          variant="ghost"
          onClick={() =>
            incidents.update(inc.id, (i) => setMilestone(i, m, unconfirmed.legacy, actor))
          }
        >
          Confirm {utcTime(unconfirmed.legacy)}
        </Button>
      )}
    </>
  );
}

/** Compact "next milestone" card above escalations. */
function NextMilestone({ ms, onOpen }: { ms: MilestonesState; onOpen: () => void }) {
  const { attention: att, now } = ms;
  const first = att.overdue[0] ?? att.dueSoon[0] ?? att.next;
  if (!first) return null;
  const overdue = first.state === 'overdue';
  return (
    <section className={styles.card} aria-labelledby="inc-next-ms" data-ms={first.state}>
      <h3 id="inc-next-ms">{overdue ? 'Milestone overdue' : 'Next milestone'}</h3>
      <p className={styles.msSide}>
        <strong>{first.label}</strong>{' '}
        {overdue
          ? `${fmtDur(now - first.dueAt)} overdue`
          : `in ${fmtDur(Math.max(0, first.dueAt - now))}`}
        {ms.pending > 1 && ` (+${ms.pending - 1} more due)`}
      </p>
      <Button variant="link" onClick={onOpen}>
        Open milestones
      </Button>
    </section>
  );
}

function Side({
  inc,
  actor,
  now,
  escalateOpen,
  setEscalateOpen,
  ms,
  onMilestones,
}: {
  inc: Incident;
  actor: string;
  now: number;
  escalateOpen: boolean;
  setEscalateOpen: (open: boolean) => void;
  ms: MilestonesState;
  onMilestones: () => void;
}) {
  const closed = Boolean(inc.closedAt);
  return (
    <aside className={styles.side} aria-label="Incident details">
      {!closed && <NextMilestone ms={ms} onOpen={onMilestones} />}
      <Escalations
        inc={inc}
        actor={actor}
        now={now}
        formOpen={escalateOpen}
        setFormOpen={setEscalateOpen}
      />
      <section className={styles.card} aria-labelledby="inc-roles">
        <h3 id="inc-roles">Roles</h3>
        {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
          <label key={r} className={styles.field}>
            {ROLE_LABEL[r]}
            <BlurField
              label={ROLE_LABEL[r]}
              value={inc.roles[r] ?? ''}
              placeholder="Unassigned"
              onCommit={(v) => incidents.update(inc.id, (i) => setRole(i, r, v, actor))}
            />
          </label>
        ))}
      </section>
      <section className={styles.card} aria-labelledby="inc-impact">
        <h3 id="inc-impact">Scope and impact</h3>
        <label className={styles.field}>
          Affected services, hosts, LUNs
          <BlurField
            label="Affected services, hosts, LUNs"
            value={inc.services}
            multiline
            onCommit={(v) =>
              incidents.update(inc.id, (i) => setFields(i, { services: v }, Date.now(), actor))
            }
          />
        </label>
        <label className={styles.field}>
          Business / customer impact
          <BlurField
            label="Business / customer impact"
            value={inc.impact}
            multiline
            placeholder="Who could not do what, and how many"
            onCommit={(v) =>
              incidents.update(inc.id, (i) => setFields(i, { impact: v }, Date.now(), actor))
            }
          />
        </label>
        <label className={styles.field}>
          Work item
          <BlurField
            label="Work item"
            value={inc.workItemId ? `#${inc.workItemId}` : ''}
            placeholder="ADO #12345 or link"
            onCommit={(v) =>
              incidents.update(inc.id, (i) =>
                setFields(i, { workItemId: parseWorkItemId(v) }, Date.now(), actor),
              )
            }
          />
        </label>
      </section>
      <ItsmCard inc={inc} actor={actor} />
      <section className={styles.card} aria-labelledby="inc-times">
        <h3 id="inc-times">Key times (UTC)</h3>
        <p className={styles.muted}>
          Correct these if the impact began before anyone noticed. Changes are logged.
        </p>
        {MILESTONES.map((m) => (
          <MilestoneField key={m} inc={inc} m={m} actor={actor} />
        ))}
      </section>
      {closed && (
        <p className={styles.muted}>
          {statusText(inc, incidents.list())} {utcStamp(inc.closedAt!)} by {inc.closedBy}.
          {inc.closure?.reason ? ` ${inc.closure.reason}` : ''}
        </p>
      )}
    </aside>
  );
}

/** Commander shortcuts: each asks a team member and switches to the team tab. */
function AskShortcuts({ onAsk }: { onAsk: (persona: string, text: string) => void }) {
  return (
    <>
      <Button
        variant="ghost"
        title="Ask the subject-matter expert for the next checks, given the timeline so far"
        onClick={() =>
          onAsk(
            'sme',
            'What should we check next? Rank the likely causes given the timeline so far, with the read-only check for each.',
          )
        }
      >
        Suggest next checks
      </Button>
      <Button
        variant="ghost"
        title="Ask the comms lead for a status update from the record"
        onClick={() => onAsk('comms', 'Draft a status update for internal stakeholders.')}
      >
        Draft status update
      </Button>
    </>
  );
}

type Tab = 'timeline' | 'milestones' | 'procedures' | 'team' | 'report';

export default function IncidentDetail({ inc }: { inc: Incident }) {
  const { incident, aiEnabled } = useAiConfig();
  const { active, actor, saveFailed, list } = useIncidents();
  const [escalateOpen, setEscalateOpen] = useState(false);
  const [handoverText, setHandoverText] = useState<string>();
  // The tab and team member live in the URL (?tab=team&p=sme), so links can open them.
  const history = useHistory();
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const asked = params.get('tab');
  const tab: Tab =
    asked === 'report' || (!asked && location.hash === '#report')
      ? 'report'
      : asked === 'team' && aiEnabled
        ? 'team'
        : asked === 'milestones'
          ? 'milestones'
          : asked === 'procedures'
            ? 'procedures'
            : 'timeline';
  const personaId = params.get('p');
  const askedKind = params.get('close');
  const closeKind = isClosureKind(askedKind) ? askedKind : 'complete';
  const pageUrl = params.get('page');
  const setTab = (t: Tab, persona?: string, extra?: Record<string, string | null>) => {
    const next = new URLSearchParams(location.search);
    if (t === 'timeline') next.delete('tab');
    else next.set('tab', t);
    if (persona) next.set('p', persona);
    for (const [k, v] of Object.entries(extra ?? {})) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    history.replace({ pathname: location.pathname, search: `?${next.toString()}` });
  };
  /** Close-out checklist "Go to": switch tab and bring the place into view. */
  const goTo = (where: CheckWhere) => {
    const target: Record<CheckWhere, [Tab, string]> = {
      timeline: ['timeline', 'inc-times'],
      'aar-impact': ['timeline', 'inc-impact'],
      itsm: ['timeline', 'inc-itsm'],
      escalations: ['timeline', 'escalations'],
      'aar-draft': ['report', 'aar-draft'],
      'aar-actions': ['report', 'aar-actions'],
      'aar-close': ['report', 'aar-close'],
    };
    const [t, id] = target[where];
    if (t !== tab) setTab(t);
    setTimeout(() => {
      const el = document.getElementById(id);
      el?.scrollIntoView({ block: 'start', behavior: 'smooth' });
      const field = el?.closest('section')?.querySelector<HTMLElement>('textarea, input');
      field?.focus({ preventScroll: true });
    }, 50);
  };
  const checklist = closeChecklist(inc, { kind: closeKind });
  const checkDone = checklist.filter((c) => c.done).length;
  // The team stays mounted once opened, so answers keep streaming on other tabs.
  const [teamSeen, setTeamSeen] = useState(false);
  useEffect(() => {
    if (tab === 'team') setTeamSeen(true);
  }, [tab]);
  const [teamBusy, setTeamBusy] = useState(false);
  const [request, setRequest] = useState<TeamRequest>();
  const askTeam = (persona: string, text: string) => {
    setRequest({ persona, text, nonce: Date.now() });
    setTab('team', persona);
  };
  const now = useNow();
  const ms = useMilestones(inc);
  const showEntry = (id: string) => {
    setTab('timeline');
    setTimeout(() => {
      const el = document.getElementById(`entry-${id}`);
      el?.scrollIntoView({ block: 'center' });
      el?.focus?.();
    }, 0);
  };
  const status = statusOf(inc);
  const impactKnown = inc.milestones.impactStart !== undefined;
  const start = inc.milestones.impactStart ?? inc.milestones.declared ?? inc.createdAt;
  const end = inc.milestones.resolved ?? inc.closedAt;
  const isActive = active?.id === inc.id;
  const who = actor || 'Unknown';
  const set = (fn: (i: Incident) => Incident) => incidents.update(inc.id, fn);
  // Rebuilt when the record changes, not on every clock tick.
  const printable = useMemo(() => reportMarkdown(inc, Date.now(), list), [inc, list]);

  return (
    <>
      <div className={styles.noPrint} data-incident-screen>
        <p className={styles.crumb}>
          <Link to={incident.route}>Incidents</Link> / {inc.ref}
        </p>
        <header className={styles.head} data-status={status}>
          {/* The editable title is the visible heading; this names the page for AT. */}
          <h1 className={styles.visuallyHidden}>
            {inc.ref}: {inc.title}
          </h1>
          <div className={styles.headMain}>
            <BlurField
              label="Incident title"
              value={inc.title}
              className={styles.titleInput}
              onCommit={(v) =>
                v.trim() && set((i) => setFields(i, { title: v.trim().slice(0, 120) }))
              }
            />
            <div className={styles.headMeta}>
              <select
                className={`${styles.input} ${styles.sevSelect}`}
                value={inc.severity}
                aria-label="Severity"
                disabled={Boolean(inc.closedAt)}
                onChange={(e) => set((i) => setSeverity(i, e.target.value as Severity, who))}
              >
                {SEVERITIES.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
              <span className={styles.status} data-status={status}>
                {statusText(inc, list)}
              </span>
              <span
                className={styles.clock}
                title={
                  impactKnown
                    ? `Impact started ${utcStamp(start)}`
                    : `Counting from declared ${utcStamp(start)}; impact start is unconfirmed`
                }
              >
                {formatClock((end ?? now) - start)}
              </span>
              {!impactKnown && <span className={styles.muted}>impact start unconfirmed</span>}
              <span className={styles.muted}>now {utcStamp(now).slice(11)}</span>
            </div>
          </div>
          <div className={styles.headActions}>
            {!inc.closedAt && !inc.milestones.mitigated && (
              <Button
                variant="primary"
                onClick={() => set((i) => setMilestone(i, 'mitigated', Date.now(), who))}
              >
                Mark mitigated now
              </Button>
            )}
            {!inc.closedAt && !inc.milestones.resolved && (
              <Button
                variant={inc.milestones.mitigated ? 'primary' : 'default'}
                onClick={() => {
                  set((i) => {
                    const t = Date.now();
                    const m = i.milestones.mitigated ? i : setMilestone(i, 'mitigated', t, who, t);
                    return setMilestone(m, 'resolved', t, who, t);
                  });
                }}
              >
                Mark resolved now
              </Button>
            )}
            {!inc.closedAt &&
              (isActive ? (
                <Button
                  variant="ghost"
                  onClick={() => incidents.setActive(null)}
                  title="Stop logging pages and steps to this incident. It stays open."
                >
                  Leave incident mode
                </Button>
              ) : (
                <Button
                  variant="ghost"
                  onClick={() => incidents.setActive(inc.id)}
                  title="Log notes, pages and steps to this incident"
                >
                  Enter incident mode
                </Button>
              ))}
            {!inc.closedAt && (
              <Button
                onClick={() => {
                  setTab('timeline');
                  setEscalateOpen(true);
                  setTimeout(
                    () =>
                      document.getElementById('escalations')?.scrollIntoView({ block: 'start' }),
                    0,
                  );
                }}
              >
                Escalate
              </Button>
            )}
            {!inc.closedAt && <HandoverButton inc={inc} actor={actor} onDone={setHandoverText} />}
            {!inc.closedAt && aiEnabled && <AskShortcuts onAsk={askTeam} />}
            {!inc.closedAt && (
              <Button
                variant="ghost"
                title="There was no incident: close it with a reason. The record is kept, left out of the trends."
                onClick={() => {
                  setTab('report', undefined, { close: 'false-positive' });
                  setTimeout(() => {
                    document.getElementById('aar-close')?.scrollIntoView({ block: 'start' });
                    document
                      .getElementById('aar-close')
                      ?.closest('section')
                      ?.querySelector<HTMLElement>('textarea')
                      ?.focus({ preventScroll: true });
                  }, 50);
                }}
              >
                Close as false positive…
              </Button>
            )}
          </div>
        </header>
        {saveFailed && (
          <p className={styles.error} role="alert">
            This browser refused to save the latest change (storage full or disabled). Download the
            report or JSON from the report tab now so nothing is lost.
          </p>
        )}
        {!actor && (
          <p className={styles.callout}>
            Add your name so entries show who wrote them:{' '}
            <BlurField
              label="Your name"
              value=""
              placeholder="Your name"
              onCommit={(v) => incidents.setActor(v)}
            />
          </p>
        )}
        {handoverText !== undefined && (
          <HandoverPreview text={handoverText} onClose={() => setHandoverText(undefined)} />
        )}
        <HandoverBanner inc={inc} actor={actor} />
        {!isActive && !inc.closedAt && active && (
          <p className={styles.callout}>
            Incident mode is on for{' '}
            <Link to={incidentHref(incident.route, active.id)}>{active.ref}</Link>, not this one.
          </p>
        )}
        <div className={styles.tabs} role="tablist" aria-label="Incident views">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'timeline'}
            className={styles.tab}
            onClick={() => setTab('timeline')}
          >
            Timeline
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'milestones'}
            className={styles.tab}
            onClick={() => setTab('milestones')}
            title="Status updates, leadership emails and deadlines owed during the incident"
          >
            Milestones
            {ms.attention.overdue.length > 0 ? (
              <span className={styles.tabBadge} data-tone="danger">
                {ms.attention.overdue.length} overdue
              </span>
            ) : ms.attention.dueSoon.length > 0 ? (
              <span className={styles.tabBadge}>{ms.attention.dueSoon.length} due</span>
            ) : null}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'procedures'}
            className={styles.tab}
            onClick={() => setTab('procedures')}
            title="Runbooks used in this incident, with the notes and output recorded in them"
          >
            Procedures
            {pagesOf(inc).length > 0 && (
              <span className={styles.tabCount}>{pagesOf(inc).length}</span>
            )}
          </button>
          {aiEnabled && (
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'team'}
              className={styles.tab}
              onClick={() => setTab('team')}
              title="The incident coach, a subject-matter expert and the comms lead, all briefed on this incident"
            >
              Ask the team
              {teamBusy && tab !== 'team' && <span className={styles.tabBadge}>answering</span>}
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'report'}
            className={styles.tab}
            onClick={() => setTab('report')}
          >
            After-action report
            {!inc.closedAt && status === 'resolved' && (
              <span
                className={styles.tabBadge}
                title={`Close-out: ${checkDone} of ${checklist.length} done`}
              >
                close-out {checkDone}/{checklist.length}
              </span>
            )}
          </button>
        </div>
        {teamSeen && (
          <div hidden={tab !== 'team'}>
            <IncidentTeam
              inc={inc}
              personaId={personaId}
              onSelect={(p) => setTab('team', p)}
              request={request}
              onBusyChange={setTeamBusy}
            />
          </div>
        )}
        {tab === 'team' ? null : tab === 'milestones' ? (
          <Milestones inc={inc} ms={ms} onShowEntry={showEntry} />
        ) : tab === 'procedures' ? (
          <Procedures
            inc={inc}
            actor={who}
            pageUrl={pageUrl}
            onPage={(url) => setTab('procedures', undefined, { page: url })}
          />
        ) : tab === 'timeline' ? (
          <div className={styles.columns}>
            <div className={styles.mainCol}>
              <NoteComposer inc={inc} actor={who} />
              <Timeline inc={inc} actor={who} />
            </div>
            <Side
              inc={inc}
              actor={who}
              now={now}
              escalateOpen={escalateOpen}
              setEscalateOpen={setEscalateOpen}
              ms={ms}
              onMilestones={() => setTab('milestones')}
            />
          </div>
        ) : (
          <IncidentReport
            inc={inc}
            actor={who}
            all={list}
            closeKind={closeKind}
            onCloseKind={(k) => setTab('report', undefined, { close: k === 'complete' ? null : k })}
            onGoTo={goTo}
          />
        )}
      </div>
      {/* What Print (or Ctrl+P) produces from any tab: the same text as the markdown download. */}
      <article className={styles.printOnly}>
        <Markdown>{printable}</Markdown>
      </article>
    </>
  );
}
