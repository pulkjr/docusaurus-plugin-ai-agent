import type { DocPage } from '../shared/types.js';
import type { EntryAnnotation, Incident } from './incident.js';
import { clampOutput, noteEntryText, type Anchor, type NoteKind } from './annotations.js';
import { revisionOf } from './revision.js';
import { incidents } from './useIncidents.js';
import type { WorklogApi } from './useWorklog.js';
import type { Run } from './worklog.js';

/**
 * Save a note written in a procedure page: to the incident's timeline (when
 * one is open for it) and to the work log run (when working the procedure).
 * Returns where it went, for a confirmation message.
 */
export function saveProcessNote(n: {
  kind: NoteKind;
  text: string;
  page: Pick<DocPage, 'url' | 'title' | 'commit' | 'lastUpdatedAt'>;
  anchor?: Anchor;
  command?: string;
  stepN?: number;
  procedure?: DocPage;
  inc?: Incident;
  /** When set (with procedure), the note also goes to the work log. */
  log?: WorklogApi;
  run?: Run;
}): { incident: boolean; run: boolean } {
  const anchor = n.anchor ?? {};
  const body = n.kind === 'output' ? clampOutput(n.text).text : n.text.trim();
  const out = { incident: false, run: false };
  const revision = revisionOf(n.page);
  if (!body) return out;
  const where = {
    pageUrl: n.page.url,
    pageTitle: n.page.title,
    anchor,
    ...(n.command ? { command: n.command } : {}),
    ...(n.stepN ? { stepN: n.stepN } : {}),
    ...(revision ? { revision } : {}),
  };
  if (n.inc && !n.inc.closedAt) {
    const annotation: EntryAnnotation = {
      kind: n.kind,
      ...where,
      ...(n.procedure ? { procedureUrl: n.procedure.url, procedureTitle: n.procedure.title } : {}),
    };
    out.incident = incidents.logTo(n.inc.id, {
      category: n.kind === 'output' ? 'triage' : 'note',
      source: 'human',
      text: noteEntryText({ ...n, text: body, pageTitle: n.page.title }),
      ...(n.kind === 'output' ? { detail: body } : {}),
      link: {
        url: n.page.url + (anchor.headingId ? `#${anchor.headingId}` : ''),
        title: n.page.title,
      },
      annotation,
    });
  }
  if (n.log && n.procedure?.steps?.length) {
    out.run = Boolean(
      n.log.addNote(n.run ? { runId: n.run.id } : { procedure: n.procedure }, {
        kind: n.kind,
        text: body,
        by: incidents.actor() || 'Unknown',
        ...where,
      }),
    );
  }
  return out;
}
