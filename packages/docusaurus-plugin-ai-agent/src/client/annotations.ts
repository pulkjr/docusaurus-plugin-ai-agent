/**
 * Inline procedure notes: command output, observations and improvement ideas
 * written at the exact place in a docs page where they happened (under a code
 * block, or under a step heading).
 *
 * Where they are kept depends on what you are doing:
 *  - during an incident: as timeline entries with an `annotation` (so they are
 *    part of the record, never deleted, editable with history, struck if wrong);
 *  - while working a procedure run (work log): on the run, `run.notes`.
 * Both at once when both are going on, as step ticks already are.
 *
 * This file is pure (no DOM, no React): the anchoring, the secret check and
 * the merging of both sources into one list the page can draw.
 */
import type { DocRevision } from '../shared/types.js';
import type { EntryAnnotation, Incident, TimelineEntry } from './incident.js';

export type NoteKind = EntryAnnotation['kind'];
export const NOTE_KIND_LABEL: Record<NoteKind, string> = {
  output: 'Output',
  note: 'Note',
  improvement: 'Improvement',
};

export type Anchor = EntryAnnotation['anchor'];

/** A note kept on a work log run. */
export interface RunNote {
  id: string;
  kind: NoteKind;
  /** The note, or the command output. */
  text: string;
  command?: string;
  pageUrl: string;
  pageTitle: string;
  anchor: Anchor;
  stepN?: number;
  at: number;
  by: string;
  struck?: { at: number; by: string };
  sentAt?: number;
  /** The doc revision the note was written against (run v2). */
  revision?: DocRevision;
}

/** One note as the page draws it, whichever store it came from. */
export interface PageNote {
  id: string;
  kind: NoteKind;
  text: string;
  command?: string;
  pageUrl: string;
  pageTitle: string;
  anchor: Anchor;
  stepN?: number;
  procedureUrl?: string;
  at: number;
  by: string;
  struck: boolean;
  edited: boolean;
  sentAt?: number;
  revision?: DocRevision;
  from: { incidentId: string; entryId: string } | { runId: string; noteId: string };
}

export const MAX_OUTPUT = 20_000;
export const MAX_NOTE = 4000;

let seq = 0;
export const newNoteId = () =>
  `${Date.now().toString(36)}-${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// ---------- Anchoring ----------

/** Short stable hash of a code block's text (whitespace-insensitive), FNV-1a. */
export function blockHash(text: string): string {
  const s = text.replace(/\s+/g, ' ').trim();
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/** What the page has to anchor to, as the annotator reads it from the DOM. */
export interface PageShape {
  /** Code blocks in page order, with the heading they sit under. */
  blocks: { hash: string; headingId?: string }[];
  /** Heading ids in page order. */
  headings: string[];
}

export type Placement =
  | { at: 'block'; index: number }
  | { at: 'heading'; id: string }
  | { at: 'page' }
  | { at: 'orphan' };

/**
 * Where a note goes on the page as it is now. The code block's text is the
 * best match (it survives edits around it), then the heading it was under,
 * then the block's position. When nothing matches, the page has changed since:
 * the note is shown apart, never dropped.
 */
export function place(anchor: Anchor, page: PageShape): Placement {
  const { blockHash: hash, headingId, blockIndex } = anchor;
  if (hash === undefined && headingId === undefined && blockIndex === undefined) {
    return { at: 'page' };
  }
  if (hash !== undefined) {
    const same = page.blocks.map((b, i) => ({ b, i })).filter(({ b }) => b.hash === hash);
    // The same command can appear twice; prefer the one under the same heading.
    const pick = same.find(({ b }) => b.headingId === headingId) ?? same[0];
    if (pick) return { at: 'block', index: pick.i };
  }
  if (headingId !== undefined && page.headings.includes(headingId)) {
    return { at: 'heading', id: headingId };
  }
  if (hash === undefined && blockIndex !== undefined && blockIndex < page.blocks.length) {
    return { at: 'block', index: blockIndex };
  }
  return { at: 'orphan' };
}

// ---------- Secrets and size ----------

// Patterns live in redact.ts (plan A1), shared by every outbound path.
export { findSecrets, maskSecrets } from './redact.js';

/** Keep output within the limit, saying how much was cut. */
export function clampOutput(text: string, max = MAX_OUTPUT): { text: string; cut: number } {
  const t = text.replace(/\s+$/, '');
  if (t.length <= max) return { text: t, cut: 0 };
  const cut = t.length - max;
  return { text: `${t.slice(0, max)}\n… (trimmed, ${cut} more characters)`, cut };
}

/** First line of a command, short, for labels ("Output of `service-control --status`"). */
export function commandLabel(cmd: string, max = 60): string {
  const first = cmd
    .trim()
    .split('\n')[0]!
    .replace(/^\$\s*/, '');
  return first.length > max ? first.slice(0, max - 1) + '…' : first;
}

// ---------- Reading notes back ----------

/** Notes on a page from an incident's timeline (struck ones too, flagged). */
export function incidentNotes(inc: Incident, pageUrl?: string): PageNote[] {
  return inc.entries
    .filter((e): e is TimelineEntry & { annotation: EntryAnnotation } =>
      Boolean(e.annotation && (!pageUrl || e.annotation.pageUrl === pageUrl)),
    )
    .map((e) => {
      const a = e.annotation;
      return {
        id: `inc:${e.id}`,
        kind: a.kind,
        text: a.kind === 'output' ? (e.detail ?? '') : e.text,
        ...(a.command ? { command: a.command } : {}),
        pageUrl: a.pageUrl,
        pageTitle: a.pageTitle,
        anchor: a.anchor,
        ...(a.stepN ? { stepN: a.stepN } : {}),
        ...(a.procedureUrl ? { procedureUrl: a.procedureUrl } : {}),
        at: e.at,
        by: e.actor,
        struck: Boolean(e.struck),
        edited: Boolean(e.revisions?.length),
        ...(a.sentAt ? { sentAt: a.sentAt } : {}),
        ...(a.revision ? { revision: a.revision } : {}),
        from: { incidentId: inc.id, entryId: e.id },
      };
    });
}

/** Notes on a page from a run. */
export function runNotes(
  run: { id: string; procedureUrl: string; notes?: RunNote[] },
  pageUrl?: string,
): PageNote[] {
  return (run.notes ?? [])
    .filter((n) => !pageUrl || n.pageUrl === pageUrl)
    .map((n) => ({
      id: `run:${n.id}`,
      kind: n.kind,
      text: n.text,
      ...(n.command ? { command: n.command } : {}),
      pageUrl: n.pageUrl,
      pageTitle: n.pageTitle,
      anchor: n.anchor,
      ...(n.stepN ? { stepN: n.stepN } : {}),
      procedureUrl: run.procedureUrl,
      at: n.at,
      by: n.by,
      struck: Boolean(n.struck),
      edited: false,
      ...(n.sentAt ? { sentAt: n.sentAt } : {}),
      ...(n.revision ? { revision: n.revision } : {}),
      from: { runId: run.id, noteId: n.id },
    }));
}

/**
 * Notes from both stores, oldest first. A note written while both an incident
 * and a run were going is saved to both; show it once (same text, kind,
 * anchor and minute), preferring the incident copy.
 */
export function mergeNotes(...lists: PageNote[][]): PageNote[] {
  const all = lists.flat().sort((a, b) => a.at - b.at);
  const seen = new Set<string>();
  const out: PageNote[] = [];
  const key = (n: PageNote) =>
    [n.kind, n.pageUrl, n.text, JSON.stringify(n.anchor), Math.floor(n.at / 60_000)].join('\u0000');
  for (const n of [...all].sort((a, b) => Number('runId' in a.from) - Number('runId' in b.from))) {
    const k = key(n);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(n);
  }
  return out.sort((a, b) => a.at - b.at);
}

// ---------- Changes ----------

export function addRunNote<R extends { notes?: RunNote[]; updatedAt: number }>(
  run: R,
  note: Omit<RunNote, 'id' | 'at'> & { at?: number },
  now = Date.now(),
): R {
  const text =
    note.kind === 'output' ? clampOutput(note.text).text : note.text.trim().slice(0, MAX_NOTE);
  if (!text) return run;
  const n: RunNote = { ...note, text, id: newNoteId(), at: note.at ?? now };
  return { ...run, notes: [...(run.notes ?? []), n], updatedAt: now };
}

export function updateRunNote<R extends { notes?: RunNote[]; updatedAt: number }>(
  run: R,
  id: string,
  patch: Partial<Pick<RunNote, 'text' | 'sentAt'>> & { strike?: { by: string } | null },
  now = Date.now(),
): R {
  return {
    ...run,
    updatedAt: now,
    notes: (run.notes ?? []).map((n) => {
      if (n.id !== id) return n;
      const next: RunNote = { ...n };
      if (patch.text !== undefined && patch.text.trim()) next.text = patch.text.trim();
      if (patch.sentAt !== undefined) next.sentAt = patch.sentAt;
      if (patch.strike === null) delete next.struck;
      else if (patch.strike) next.struck = { at: now, by: patch.strike.by };
      return next;
    }),
  };
}

/** Timeline entry text for a note: what the timeline and the report show. */
export function noteEntryText(n: {
  kind: NoteKind;
  text: string;
  command?: string;
  stepN?: number;
  pageTitle: string;
}): string {
  const where = n.stepN ? `step ${n.stepN} (${n.pageTitle})` : n.pageTitle;
  if (n.kind === 'output') {
    return n.command
      ? `Output of \`${commandLabel(n.command)}\` at ${where}.`
      : `Output recorded at ${where}.`;
  }
  return n.text.trim().slice(0, MAX_NOTE);
}
