import React, { useState } from 'react';
import SafeLink from '../AiAgent/SafeLink.js';
import { useDocsData } from '../../client/hooks.js';
import { revisionOf } from '../../client/revision.js';
import { findPage } from '../../client/data.js';
import { incidents } from '../../client/useIncidents.js';
import { addAction, liveActions, utcTime, type Incident } from '../../client/incident.js';
import { proceduresUsed } from '../../client/incidentReport.js';
import { NOTE_KIND_LABEL, incidentNotes, type PageNote } from '../../client/annotations.js';
import Button from '../AiAgent/Button.js';
import OwnerEmail from '../AiAgent/OwnerEmail.js';
import styles from './styles.module.css';

/**
 * Notes of an incident about one procedure (its own page or its steps), not
 * struck. With `orPage`, also the notes written on that very page when it is
 * a step of another procedure (the Procedures tab showing a step page).
 */
export function notesForProcedure(inc: Incident, url: string, orPage = false): PageNote[] {
  return incidentNotes(inc).filter(
    (n) => !n.struck && ((n.procedureUrl ?? n.pageUrl) === url || (orPage && n.pageUrl === url)),
  );
}

/**
 * The notes left in one procedure, with "Make follow-up action" on each
 * improvement and "Email the process owner" for all of them.
 */
export function ProcedureNotes({
  inc,
  url,
  title,
  notes,
  showOutputs,
}: {
  inc: Incident;
  url: string;
  title: string;
  notes: PageNote[];
  showOutputs?: boolean;
}) {
  const { data } = useDocsData();
  const [emailing, setEmailing] = useState(false);
  const closed = Boolean(inc.closedAt);
  const procedurePage = data ? findPage(data, url) : undefined;
  const owners = procedurePage?.owners;
  const shown = notes.filter((n) => showOutputs || n.kind !== 'output');
  const improvements = notes.filter((n) => n.kind === 'improvement');
  const outputs = notes.filter((n) => n.kind === 'output').length;
  const actionFor = (n: PageNote) =>
    `Update procedure “${title}”${n.stepN ? `, step ${n.stepN}` : ''}: ${n.text.replace(/\s+/g, ' ').slice(0, 200)}`;
  return (
    <div className={styles.procNotes}>
      {owners?.length ? <p className={styles.muted}>Owner: {owners.join(', ')}</p> : null}
      {!showOutputs && outputs > 0 && (
        <p className={styles.muted}>
          {outputs} command output{outputs > 1 ? 's' : ''} recorded (in the report appendix).
        </p>
      )}
      {shown.length > 0 ? (
        <ul className={styles.procNoteList}>
          {shown.map((n) => {
            const exists = liveActions(inc).some((a) => a.text === actionFor(n));
            return (
              <li key={n.id} data-kind={n.kind}>
                <span className={styles.procNoteKind}>{NOTE_KIND_LABEL[n.kind]}</span>
                <span className={styles.muted}>
                  {utcTime(n.at)} · {n.by}
                  {n.stepN ? ` · step ${n.stepN}` : ''}
                  {n.sentAt ? ' · sent to owner' : ''}
                </span>
                {n.kind === 'output' ? (
                  <pre className={styles.output}>{n.text}</pre>
                ) : (
                  <p className={styles.procNoteText}>{n.text}</p>
                )}
                {n.kind === 'improvement' && !closed && (
                  <Button
                    variant="ghost"
                    disabled={exists}
                    title="Track it as a follow-up action in the report"
                    onClick={() =>
                      incidents.update(inc.id, (i) =>
                        addAction(i, { text: actionFor(n), link: { url, title } }),
                      )
                    }
                  >
                    {exists ? 'Follow-up action added' : 'Make follow-up action'}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className={styles.muted}>
          No notes yet. Open the page and use “Note” or “Suggest an improvement” where it applies.
        </p>
      )}
      {improvements.length > 0 &&
        (emailing ? (
          <OwnerEmail
            procedureTitle={title}
            procedureUrl={url}
            owners={owners}
            revision={revisionOf(procedurePage)}
            notes={improvements}
            evidence={notes.filter((n) => n.kind === 'output')}
            context={`During incident ${inc.ref} (${inc.title})`}
            onClose={() => setEmailing(false)}
          />
        ) : (
          <Button onClick={() => setEmailing(true)}>Email the process owner</Button>
        ))}
    </div>
  );
}

/** Report tab: the runbooks used, with the improvements to feed back to their owners. */
export default function ProceduresUsed({ inc }: { inc: Incident; actor: string }) {
  const used = proceduresUsed(inc);
  return (
    <section className={styles.section} aria-labelledby="aar-procedures">
      <h2 id="aar-procedures" className={styles.h2}>
        Procedures used
      </h2>
      <p className={styles.muted}>
        Runbooks pinned to the incident or written in. Review the notes here during the AAR, turn
        improvements into follow-up actions, or send them to the procedure&apos;s owner.
      </p>
      {used.length === 0 ? (
        <p className={styles.muted}>
          None yet. Use “Add this page” from the incident pill on any docs page, or the Procedures
          tab.
        </p>
      ) : (
        used.map((p) => (
          <div key={p.url} className={styles.procBlock}>
            <h3 className={styles.h3}>
              <SafeLink to={p.url}>{p.title}</SafeLink>
              {p.pinned && <span className={styles.kindBadge}>pinned</span>}
            </h3>
            <ProcedureNotes
              inc={inc}
              url={p.url}
              title={p.title}
              notes={notesForProcedure(inc, p.url)}
            />
          </div>
        ))
      )}
    </section>
  );
}
