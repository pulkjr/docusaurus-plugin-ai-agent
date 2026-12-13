import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from '@docusaurus/router';
import { useAiConfig } from '../../client/config.js';
import { siteStorage } from '../../client/siteStorage.js';
import { useCurrentPage } from '../../client/hooks.js';
import { incidents, useIncidents } from '../../client/useIncidents.js';
import { useWorklog } from '../../client/useWorklog.js';
import { embedContext, inFrame } from '../../client/embed.js';
import { editEntry, strikeEntry } from '../../client/incident.js';
import { saveProcessNote } from '../../client/saveNote.js';
import {
  NOTE_KIND_LABEL,
  blockHash,
  commandLabel,
  findSecrets,
  incidentNotes,
  maskSecrets,
  mergeNotes,
  place,
  runNotes,
  type Anchor,
  type NoteKind,
  type PageNote,
  type PageShape,
} from '../../client/annotations.js';
import Button from './Button.js';
import styles from './annotator.module.css';

/**
 * "1" when this site's note controls (Record output / Note / Improve) are shown.
 * Off by default: the annotator only runs while an incident or a run is open,
 * and the controls under every block and heading would push the commands down.
 * A plain on/off preference, no schema. (The older `ai-agent:showNotes` key hid
 * the notes themselves; it is no longer read.)
 */
const SHOW_KEY = 'ai-agent:noteControls';
const SLOT_ATTR = 'data-ai-agent-notes';

interface Scan {
  root: HTMLElement;
  shape: PageShape;
  /** Code text per block, same order as shape.blocks. */
  code: string[];
  /** Where each slot lives: block-i, heading-<id>, page, orphan. */
  slots: Map<string, HTMLElement>;
}

/** Read the doc's code blocks and headings, and put an empty slot after each. */
function scanPage(): Scan | undefined {
  const root =
    document.querySelector<HTMLElement>('.theme-doc-markdown') ??
    document.querySelector<HTMLElement>('article .markdown');
  if (!root) return undefined;
  for (const el of root.querySelectorAll(`[${SLOT_ATTR}]`)) el.remove();
  const slots = new Map<string, HTMLElement>();
  const slot = (key: string, kind: string) => {
    const el = document.createElement('div');
    el.setAttribute(SLOT_ATTR, key);
    el.dataset.slotKind = kind;
    slots.set(key, el);
    return el;
  };
  const blocks: PageShape['blocks'] = [];
  const headings: string[] = [];
  const code: string[] = [];
  let heading: string | undefined;
  for (const el of root.querySelectorAll<HTMLElement>('h2[id], h3[id], pre')) {
    if (el.tagName === 'PRE') {
      if (el.closest(`[${SLOT_ATTR}]`)) continue;
      const text = (el.querySelector('code') ?? el).textContent ?? '';
      const holder = el.closest<HTMLElement>('.theme-code-block') ?? el;
      const i = blocks.length;
      blocks.push({ hash: blockHash(text), ...(heading ? { headingId: heading } : {}) });
      code.push(text.replace(/\n$/, ''));
      holder.after(slot(`block-${i}`, 'block'));
    } else {
      heading = el.id;
      headings.push(el.id);
      el.after(slot(`heading-${el.id}`, 'heading'));
    }
  }
  root.prepend(slot('page', 'page'));
  root.append(slot('orphan', 'orphan'));
  return { root, shape: { blocks, headings }, code, slots };
}

function slotKey(p: ReturnType<typeof place>): string {
  return p.at === 'block' ? `block-${p.index}` : p.at === 'heading' ? `heading-${p.id}` : p.at;
}

function readShow(): boolean {
  try {
    return siteStorage()?.getItem(SHOW_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Inline notes on docs pages: "Record output" under each code block, a note
 * button by each heading (behind one "Show note controls" toggle per site, off
 * by default), and the notes already written shown where they were written. Active while an incident is open, while working a procedure
 * (work log), or inside the Procedures tab's frame.
 */
export default function ProcessAnnotator(): React.JSX.Element | null {
  const { incident, worklog } = useAiConfig();
  const { pathname } = useLocation();
  const { page, procedure, stepIndex } = useCurrentPage();
  const { active, list } = useIncidents();
  const log = useWorklog();
  const framed = inFrame();
  const embed = framed ? embedContext() : undefined;

  const inc = incident.enabled
    ? embed
      ? list.find((i) => i.id === embed.incidentId)
      : active
    : undefined;
  // Runs are for working a procedure in the normal site, not for the AAR frame.
  const useRuns = !framed && worklog.enabled && Boolean(procedure?.steps?.length);
  const run = useRuns && procedure ? log.currentFor(procedure.url) : undefined;
  const on = Boolean(page) && (Boolean(inc) || useRuns) && !(framed && !embed);

  const [show, setShow] = useState(readShow);
  const [scan, setScan] = useState<Scan>();

  // Scan after the page renders, and again when its content is replaced.
  useEffect(() => {
    if (!on) {
      setScan(undefined);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last: Scan | undefined;
    const rescan = () => {
      const root =
        document.querySelector('.theme-doc-markdown') ??
        document.querySelector('article .markdown');
      const pres = root?.querySelectorAll('pre').length ?? 0;
      if (last && root === last.root && pres === last.code.length + countSlotPres(root)) return;
      last = scanPage();
      setScan(last);
    };
    const obs = new MutationObserver((records) => {
      // Ignore our own slots changing.
      if (records.every((r) => (r.target as Element).closest?.(`[${SLOT_ATTR}]`))) return;
      clearTimeout(timer);
      timer = setTimeout(rescan, 150);
    });
    const raf = requestAnimationFrame(rescan);
    obs.observe(document.querySelector('main') ?? document.body, {
      childList: true,
      subtree: true,
    });
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      obs.disconnect();
      for (const el of document.querySelectorAll(`[${SLOT_ATTR}]`)) el.remove();
    };
  }, [on, pathname]);

  const notes = useMemo(() => {
    if (!page) return [];
    const fromRuns = useRuns && procedure ? log.runsOf(procedure.url) : [];
    return mergeNotes(
      inc ? incidentNotes(inc, page.url) : [],
      ...fromRuns.map((r) => runNotes(r, page.url)),
    );
  }, [inc, page, useRuns, procedure, log]);

  const toggleShow = useCallback(() => {
    setShow((v) => {
      try {
        siteStorage()?.setItem(SHOW_KEY, v ? '0' : '1');
      } catch {
        /* ignore */
      }
      return !v;
    });
  }, []);

  if (!on || !scan || !page) return null;

  const writable = Boolean(inc && !inc.closedAt) || useRuns;
  const placed = new Map<string, PageNote[]>();
  for (const n of notes) {
    const k = slotKey(place(n.anchor, scan.shape));
    placed.set(k, [...(placed.get(k) ?? []), n]);
  }

  /** Step number of this page (or of a heading on the procedure page) in its procedure. */
  const stepFor = (headingId?: string): number | undefined => {
    if (!procedure?.steps) return undefined;
    if (stepIndex) return stepIndex;
    if (!headingId) return undefined;
    const i = procedure.steps.findIndex((s) => s.url?.endsWith(`#${headingId}`));
    return i >= 0 ? i + 1 : undefined;
  };

  const save = (kind: NoteKind, text: string, anchor: Anchor, command?: string) =>
    saveProcessNote({
      kind,
      text,
      page,
      anchor,
      command,
      stepN: stepFor(anchor.headingId) ?? (stepIndex || undefined),
      procedure,
      inc,
      ...(useRuns ? { log, run } : {}),
    });

  const toolbar = (key: string): React.ReactNode => {
    if (!writable) return null;
    if (key === 'page') {
      return (
        <Composer
          context={
            inc && !inc.closedAt ? `${inc.ref}` : run ? run.label || 'this run' : 'a new run'
          }
          options={['note', 'improvement', 'output']}
          labels={{
            note: 'Note on this page',
            improvement: 'Suggest an improvement',
            output: 'Record output',
          }}
          onSave={(k, t) => save(k, t, {})}
        />
      );
    }
    if (key.startsWith('block-')) {
      const i = Number(key.slice(6));
      const b = scan.shape.blocks[i]!;
      const anchor: Anchor = {
        blockIndex: i,
        blockHash: b.hash,
        ...(b.headingId ? { headingId: b.headingId } : {}),
      };
      return (
        <Composer
          context={commandLabel(scan.code[i] ?? '')}
          options={['output', 'note', 'improvement']}
          labels={{ output: 'Record output', note: 'Note', improvement: 'Improve' }}
          onSave={(k, t) => save(k, t, anchor, k === 'output' ? scan.code[i] : undefined)}
          compact
        />
      );
    }
    if (key.startsWith('heading-')) {
      const id = key.slice(8);
      return (
        <Composer
          context={id}
          options={['note', 'improvement']}
          labels={{ note: 'Note', improvement: 'Improve' }}
          onSave={(k, t) => save(k, t, { headingId: id })}
          compact
          quiet
        />
      );
    }
    return null;
  };

  const portals: React.ReactNode[] = [];
  for (const [key, el] of scan.slots) {
    const here = placed.get(key) ?? [];
    if (key === 'page') {
      portals.push(
        createPortal(
          <div className={styles.pageBar} data-ai-agent-notes-ui>
            <span className={styles.pageBarLabel}>
              {inc
                ? `${inc.closedAt ? 'Notes from' : 'Notes go to'} ${inc.ref}`
                : 'Notes go to the work log'}
              {notes.length > 0 && ` · ${notes.filter((n) => !n.struck).length} on this page`}
            </span>
            <Button variant="ghost" onClick={toggleShow} aria-pressed={show}>
              {show ? 'Hide note controls' : 'Show note controls'}
            </Button>
            {show && toolbar('page')}
            {here.length > 0 && <Cards notes={here} />}
          </div>,
          el,
          key,
        ),
      );
      continue;
    }
    if (key === 'orphan') {
      if (here.length)
        portals.push(
          createPortal(
            <div className={styles.orphans}>
              <p className={styles.muted}>
                Notes that no longer match the page (it has changed since they were written):
              </p>
              <Cards notes={here} />
            </div>,
            el,
            key,
          ),
        );
      continue;
    }
    // Notes already written stay where they were written; only the add controls hide.
    if (!show && here.length === 0) continue;
    portals.push(
      createPortal(
        <div className={styles.slot} data-slot={key.split('-')[0]}>
          {here.length > 0 && <Cards notes={here} />}
          {show && toolbar(key)}
        </div>,
        el,
        key,
      ),
    );
  }
  return <>{portals}</>;
}

/** <pre> elements inside our own slots (note cards with output). */
function countSlotPres(root: Element | null): number {
  return root ? root.querySelectorAll(`[${SLOT_ATTR}] pre`).length : 0;
}

function Composer({
  context,
  options,
  labels,
  onSave,
  compact,
  quiet,
}: {
  context: string;
  options: NoteKind[];
  labels: Partial<Record<NoteKind, string>>;
  onSave: (kind: NoteKind, text: string) => void;
  compact?: boolean;
  quiet?: boolean;
}) {
  const [kind, setKind] = useState<NoteKind | null>(null);
  const [text, setText] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (kind) ref.current?.focus();
  }, [kind]);
  const secrets = kind === 'output' || kind === 'note' ? findSecrets(text) : [];

  if (!kind) {
    return (
      <div
        className={styles.toolbar}
        data-quiet={quiet || undefined}
        data-compact={compact || undefined}
      >
        {options.map((k) => (
          <Button
            key={k}
            variant="ghost"
            onClick={() => setKind(k)}
            title={`${labels[k]}: ${context}`}
          >
            {labels[k]}
          </Button>
        ))}
      </div>
    );
  }
  const cancel = () => {
    setKind(null);
    setText('');
  };
  return (
    <form
      className={styles.editor}
      onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim()) return;
        onSave(kind, text);
        cancel();
      }}
    >
      <div className={styles.kinds} role="radiogroup" aria-label="Kind of note">
        {options.map((k) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={k === kind}
            className={styles.kind}
            data-kind={k}
            onClick={() => setKind(k)}
          >
            {NOTE_KIND_LABEL[k]}
          </button>
        ))}
        {kind === 'output' && context && <code className={styles.ctx}>{context}</code>}
      </div>
      <textarea
        ref={ref}
        className={styles.text}
        data-mono={kind === 'output' || undefined}
        rows={kind === 'output' ? 8 : 3}
        value={text}
        aria-label={labels[kind] ?? NOTE_KIND_LABEL[kind]}
        placeholder={
          kind === 'output'
            ? 'Paste the command output'
            : kind === 'improvement'
              ? 'What should change in this procedure, and why?'
              : 'What you saw or did here'
        }
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') cancel();
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) e.currentTarget.form?.requestSubmit();
        }}
      />
      {secrets.length > 0 && (
        <p className={styles.warn} role="alert">
          This looks like it contains a {secrets.join(', ')}. Notes are kept in this browser and go
          into reports.{' '}
          <Button variant="ghost" onClick={() => setText(maskSecrets(text))}>
            Mask it
          </Button>
        </p>
      )}
      <div className={styles.actions}>
        <Button type="submit" variant="primary" disabled={!text.trim()}>
          Save
        </Button>
        <Button onClick={cancel}>Cancel</Button>
      </div>
    </form>
  );
}

function Cards({ notes }: { notes: PageNote[] }) {
  return (
    <ul className={styles.cards}>
      {notes.map((n) => (
        <Card key={n.id} n={n} />
      ))}
    </ul>
  );
}

function Card({ n }: { n: PageNote }) {
  const log = useWorklog();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(n.text);
  const lines = n.text.split('\n');
  const long = n.kind === 'output' && lines.length > 8;
  const actor = incidents.actor() || 'Unknown';
  const fromInc = 'incidentId' in n.from ? n.from : undefined;
  const fromRun = 'runId' in n.from ? n.from : undefined;
  const closed = fromInc ? Boolean(incidents.get(fromInc.incidentId)?.closedAt) : false;

  const strike = () => {
    if (fromInc)
      incidents.update(fromInc.incidentId, (i) => strikeEntry(i, fromInc.entryId, actor));
    if (fromRun)
      log.updateNote(fromRun.runId, fromRun.noteId, { strike: n.struck ? null : { by: actor } });
  };
  const saveEdit = () => {
    const t = text.trim();
    if (t && t !== n.text) {
      if (fromInc)
        incidents.update(fromInc.incidentId, (i) => editEntry(i, fromInc.entryId, t, actor));
      if (fromRun) log.updateNote(fromRun.runId, fromRun.noteId, { text: t });
    }
    setEditing(false);
  };
  const time = new Date(n.at).toISOString().slice(11, 16) + 'Z';
  return (
    <li className={styles.card} data-kind={n.kind} data-struck={n.struck || undefined}>
      <div className={styles.cardHead}>
        <span className={styles.cardKind}>{NOTE_KIND_LABEL[n.kind]}</span>
        <span className={styles.muted}>
          {time} · {n.by}
          {n.stepN ? ` · step ${n.stepN}` : ''}
          {n.edited ? ' · edited' : ''}
          {n.sentAt ? ' · sent to owner' : ''}
          {n.struck ? ' · struck' : ''}
        </span>
        {!closed && (
          <span className={styles.cardActions}>
            {n.kind !== 'output' && !n.struck && !editing && (
              <Button variant="ghost" onClick={() => setEditing(true)}>
                Edit
              </Button>
            )}
            <Button variant="ghost" onClick={strike} title="Mark wrong; it stays in the record">
              {n.struck ? 'Unstrike' : 'Strike'}
            </Button>
          </span>
        )}
      </div>
      {editing ? (
        <div className={styles.editor}>
          <textarea
            className={styles.text}
            rows={3}
            value={text}
            aria-label="Edit note"
            onChange={(e) => setText(e.target.value)}
          />
          <div className={styles.actions}>
            <Button variant="primary" onClick={saveEdit}>
              Save
            </Button>
            <Button onClick={() => setEditing(false)}>Cancel</Button>
          </div>
        </div>
      ) : n.kind === 'output' ? (
        <>
          <pre className={styles.output}>
            {long && !open ? lines.slice(0, 8).join('\n') + '\n…' : n.text}
          </pre>
          {long && (
            <Button variant="ghost" onClick={() => setOpen((v) => !v)}>
              {open ? 'Show less' : `Show all ${lines.length} lines`}
            </Button>
          )}
        </>
      ) : (
        <p className={styles.cardText}>{n.text}</p>
      )}
    </li>
  );
}
