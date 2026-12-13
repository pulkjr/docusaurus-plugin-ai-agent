import React, { useEffect, useMemo } from 'react';
import { incidents } from '../../client/useIncidents.js';
import { setEmbedContext } from '../../client/embed.js';
import { pagesOf, visitedPages, type Incident, type PageKind } from '../../client/incident.js';
import { incidentNotes } from '../../client/annotations.js';
import { proceduresUsed } from '../../client/incidentReport.js';
import Button from '../AiAgent/Button.js';
import { ProcedureNotes, notesForProcedure } from './ProceduresUsed.js';
import { sameSitePath } from '../../client/urls.js';
import styles from './styles.module.css';

interface Item {
  url: string;
  title: string;
  kind?: PageKind;
  pinned: boolean;
  visited: boolean;
}

/**
 * The runbooks of this incident: pinned pages (and pages with notes) on the
 * left, the page itself on the right in a frame, with its notes inline so the
 * team can walk through them again in the AAR and refine the process.
 */
export default function Procedures({
  inc,
  pageUrl,
  onPage,
}: {
  inc: Incident;
  actor: string;
  pageUrl: string | null;
  onPage: (url: string) => void;
}) {
  // The framed page reads this to know which incident its notes belong to.
  useEffect(() => {
    setEmbedContext({ incidentId: inc.id });
    return () => setEmbedContext(undefined);
  }, [inc.id]);

  const { kept, visited } = useMemo(() => {
    const items = new Map<string, Item>();
    for (const p of pagesOf(inc)) {
      items.set(p.url, { url: p.url, title: p.title, kind: p.kind, pinned: true, visited: false });
    }
    for (const p of proceduresUsed(inc)) {
      if (!items.has(p.url))
        items.set(p.url, { url: p.url, title: p.title, pinned: false, visited: false });
    }
    const vis = visitedPages(inc)
      .filter((v) => !items.has(v.url))
      .map((v) => ({ url: v.url, title: v.title, kind: v.kind, pinned: false, visited: true }));
    return { kept: Array.from(items.values()), visited: vis };
  }, [inc]);

  const all = [...kept, ...visited];
  const selected = all.find((i) => i.url === pageUrl) ?? kept[0] ?? visited[0];
  const closed = Boolean(inc.closedAt);
  const notesAll = incidentNotes(inc).filter((n) => !n.struck);
  const counts = (url: string) => {
    const ns = notesAll.filter((n) => (n.procedureUrl ?? n.pageUrl) === url || n.pageUrl === url);
    return {
      output: ns.filter((n) => n.kind === 'output').length,
      improvement: ns.filter((n) => n.kind === 'improvement').length,
      note: ns.filter((n) => n.kind === 'note').length,
    };
  };

  const row = (i: Item) => {
    const c = counts(i.url);
    const parts = [
      c.output ? `${c.output} output` : '',
      c.note ? `${c.note} note${c.note > 1 ? 's' : ''}` : '',
      c.improvement ? `${c.improvement} improvement${c.improvement > 1 ? 's' : ''}` : '',
    ].filter(Boolean);
    return (
      <li key={i.url} aria-current={i.url === selected?.url ? 'page' : undefined}>
        <button type="button" className={styles.procItem} onClick={() => onPage(i.url)}>
          <span className={styles.procTitle}>{i.title}</span>
          <span className={styles.muted}>
            {i.kind ?? 'page'}
            {parts.length ? ` · ${parts.join(', ')}` : ''}
          </span>
        </button>
        {!closed &&
          (i.pinned ? (
            <Button
              variant="ghost"
              aria-label={`Unpin ${i.title}`}
              onClick={() => incidents.unpin(i.url, inc.id)}
            >
              Unpin
            </Button>
          ) : (
            <Button
              variant="ghost"
              aria-label={`Pin ${i.title}`}
              onClick={() =>
                incidents.pin({ url: i.url, title: i.title, kind: i.kind ?? 'page' }, inc.id)
              }
            >
              Pin
            </Button>
          ))}
      </li>
    );
  };

  return (
    <div className={styles.procLayout}>
      <nav className={styles.procNav} aria-label="Procedures in this incident">
        <h2 className={styles.h3}>Pinned and noted</h2>
        {kept.length ? (
          <ul className={styles.procList}>{kept.map(row)}</ul>
        ) : (
          <p className={styles.muted}>
            Nothing pinned yet. On any docs page, open the incident pill in the navbar and choose
            “Add this page”.
          </p>
        )}
        {visited.length > 0 && (
          <details className={styles.procVisited} open={!kept.length}>
            <summary>Visited during the incident ({visited.length})</summary>
            <ul className={styles.procList}>{visited.map(row)}</ul>
          </details>
        )}
      </nav>
      <div className={styles.procMain}>
        {selected ? (
          <>
            <div className={styles.procHead}>
              <h2 className={styles.h2}>{selected.title}</h2>
              {sameSitePath(selected.url) && (
                <a href={sameSitePath(selected.url)!} target="_blank" rel="noreferrer">
                  Open in a new tab
                </a>
              )}
            </div>
            <p className={styles.muted}>
              {closed
                ? 'Notes written during the incident are shown in the page.'
                : 'Record output under a command, or add a note or an improvement where it applies: it goes to this incident.'}
            </p>
            {/* Only a page of this site is ever framed (A6). */}
            {sameSitePath(selected.url) ? (
              <iframe
                key={selected.url}
                className={styles.procFrame}
                src={sameSitePath(selected.url)!}
                title={`Procedure: ${selected.title}`}
              />
            ) : (
              <p className={styles.muted}>This procedure is not a page of this site.</p>
            )}
            <ProcedureNotes
              inc={inc}
              url={selected.url}
              title={selected.title}
              notes={notesForProcedure(inc, selected.url, true)}
              showOutputs
            />
          </>
        ) : (
          <p className={styles.muted}>Pin a page to see it here.</p>
        )}
      </div>
    </div>
  );
}
