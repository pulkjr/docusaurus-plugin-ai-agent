import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { requestPersistentStorage } from './durability.js';
import { useAiConfig } from './config.js';
import { useCurrentPage } from './hooks.js';
import { normalizePath } from './data.js';
import {
  createRun,
  createRunStorage,
  currentRunFor,
  CURRENT_PREFIX,
  MAX_LABEL,
  parseWorkItemId,
  RUN_PREFIX,
  toggleStep,
  type Run,
  type RunStorage,
} from './worklog.js';
import type { DocPage } from '../shared/types.js';
import { incidents } from './useIncidents.js';
import { getExportedAt, localDate } from './adoExport.js';
import { onSiteStorage, siteStorage } from './siteStorage.js';
import { mergeRun } from './importMerge.js';
import { addRunNote, updateRunNote, type RunNote } from './annotations.js';

/**
 * One store per page load, shared by every tracker on screen (navbar, chat
 * panel, work log page) and kept in step with other tabs via storage events.
 */
interface Snapshot {
  runs: Run[];
  current: Record<string, string | null>;
}

const EMPTY: Snapshot = { runs: [], current: {} };
let storage: RunStorage | undefined;
let snapshot: Snapshot = EMPTY;
const listeners = new Set<() => void>();

function emit(next: Snapshot) {
  snapshot = next;
  for (const l of listeners) l();
}

function init(retentionDays: number): RunStorage {
  if (storage) return storage;
  const ls = siteStorage();
  const s = createRunStorage(ls, {
    retentionDays,
    // A run tied to a work item is kept past retention until its day is exported after its last change.
    isExported: (r) => (getExportedAt(ls, localDate(r.updatedAt)) ?? 0) >= r.updatedAt,
  });
  storage = s;
  snapshot = { runs: s.loadAll(), current: {} };
  onSiteStorage((k) => {
    if (k === null || k.startsWith(RUN_PREFIX) || k.startsWith(CURRENT_PREFIX)) {
      emit({ runs: s.loadAll(), current: {} });
    }
  });
  return s;
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

function put(run: Run) {
  storage?.save(run);
  emit({ ...snapshot, runs: [run, ...snapshot.runs.filter((r) => r.id !== run.id)] });
}

export interface WorklogApi {
  runs: Run[];
  currentFor: (procUrl: string) => Run | undefined;
  /** Runs of this procedure, newest first. */
  runsOf: (procUrl: string) => Run[];
  start: (procedure: DocPage, label?: string, workItemId?: number) => Run;
  toggle: (procedure: DocPage, step: number, runId?: string) => void;
  rename: (runId: string, label: string) => void;
  /** Set the run's work item from typed text; empty clears it. False when the text is not an ID. */
  setWorkItem: (runId: string, input: string) => boolean;
  select: (procUrl: string, runId: string) => void;
  remove: (runId: string) => void;
  /** Add a note to a run (or to the current run of the procedure, starting one if needed). */
  addNote: (
    target: { runId: string } | { procedure: DocPage },
    note: Omit<RunNote, 'id' | 'at'>,
  ) => Run | undefined;
  updateNote: (runId: string, noteId: string, patch: Parameters<typeof updateRunNote>[2]) => void;
  /** Merge runs from another browser's work log download (plan A5). Re-import changes nothing. */
  importRuns: (runs: Run[]) => RunImportSummary;
}

export interface RunImportSummary {
  added: number;
  merged: number;
  unchanged: number;
  /** Fields both browsers set differently; this browser's values were kept. */
  conflicts: number;
}

export function useWorklog(): WorklogApi {
  const { worklog } = useAiConfig();
  const snap = useSyncExternalStore(
    (l) => {
      init(worklog.retentionDays);
      return subscribe(l);
    },
    () => (storage ? snapshot : EMPTY),
    () => EMPTY,
  );

  const chosen = useCallback(
    (procUrl: string) => {
      const key = normalizePath(procUrl);
      if (key in snap.current) return snap.current[key] ?? null;
      return storage?.getCurrent(procUrl) ?? null;
    },
    [snap],
  );

  const currentFor = useCallback(
    (procUrl: string) => currentRunFor(snap.runs, procUrl, chosen(procUrl)),
    [snap, chosen],
  );

  const select = useCallback((procUrl: string, runId: string) => {
    storage?.setCurrent(procUrl, runId);
    emit({ ...snapshot, current: { ...snapshot.current, [normalizePath(procUrl)]: runId } });
  }, []);

  const start = useCallback(
    (procedure: DocPage, label = '', workItemId?: number) => {
      const run = createRun(
        { url: procedure.url, title: procedure.title, steps: procedure.steps ?? [] },
        label,
        Date.now(),
        workItemId,
      );
      put(run);
      void requestPersistentStorage(); // A4
      select(procedure.url, run.id);
      return run;
    },
    [select],
  );

  return useMemo<WorklogApi>(
    () => ({
      runs: snap.runs,
      currentFor,
      runsOf: (procUrl) => snap.runs.filter((r) => r.procedureUrl === normalizePath(procUrl)),
      start,
      select,
      toggle(procedure, step, runId) {
        const run =
          (runId && snap.runs.find((r) => r.id === runId)) ||
          currentFor(procedure.url) ||
          start(procedure);
        const next = toggleStep(run, step);
        put(next);
        // During an incident, ticked runbook steps are part of its timeline.
        const title = run.steps[step - 1]?.title ?? `Step ${step}`;
        const where = `${run.procedureTitle}${run.label ? ` (${run.label})` : ''}`;
        incidents.log({
          category: 'mitigation',
          source: 'system',
          text: next.done[step]
            ? `Completed step ${step} of ${run.steps.length} in ${where}: ${title}.`
            : `Unticked step ${step} in ${where}: ${title}.`,
          link: { url: run.steps[step - 1]?.url ?? run.procedureUrl, title },
        });
      },
      rename(runId, label) {
        const run = snap.runs.find((r) => r.id === runId);
        const l = label.trim().slice(0, MAX_LABEL);
        if (run && run.label !== l) put({ ...run, label: l, updatedAt: Date.now() });
      },
      setWorkItem(runId, input) {
        const run = snap.runs.find((r) => r.id === runId);
        const id = input.trim() ? parseWorkItemId(input) : undefined;
        if (input.trim() && id === undefined) return false;
        if (run && run.workItemId !== id) {
          const next: Run = { ...run, updatedAt: Date.now() };
          if (id) next.workItemId = id;
          else delete next.workItemId;
          put(next);
        }
        return true;
      },
      addNote(target, note) {
        const run =
          'runId' in target
            ? snap.runs.find((r) => r.id === target.runId)
            : currentFor(target.procedure.url) || start(target.procedure);
        if (!run) return undefined;
        const next = addRunNote(run, note);
        if (next !== run) put(next);
        return next;
      },
      updateNote(runId, noteId, patch) {
        const run = storage?.load(runId) ?? snap.runs.find((r) => r.id === runId);
        if (run) put(updateRunNote(run, noteId, patch));
      },
      importRuns(runs) {
        const sum: RunImportSummary = { added: 0, merged: 0, unchanged: 0, conflicts: 0 };
        let list = snapshot.runs;
        for (const imported of runs) {
          const cur = storage?.load(imported.id) ?? list.find((r) => r.id === imported.id);
          const m = mergeRun(cur, imported);
          sum.conflicts += m.conflicts.length;
          if (!m.changed) {
            sum.unchanged++;
            continue;
          }
          if (m.isNew) sum.added++;
          else sum.merged++;
          storage?.save(m.run);
          list = [m.run, ...list.filter((r) => r.id !== m.run.id)];
        }
        if (sum.added || sum.merged) {
          emit({ ...snapshot, runs: list.sort((a, b) => b.updatedAt - a.updatedAt) });
        }
        return sum;
      },
      remove(runId) {
        storage?.remove(runId);
        emit({ ...snapshot, runs: snapshot.runs.filter((r) => r.id !== runId) });
      },
    }),
    [snap, currentFor, start, select],
  );
}

/** The procedure on screen (if any) and the run being tracked for it. */
export function useProcedureRun() {
  const { procedure, stepIndex = 0 } = useCurrentPage();
  const log = useWorklog();
  const run = procedure?.steps?.length ? log.currentFor(procedure.url) : undefined;
  return { procedure: procedure?.steps?.length ? procedure : undefined, stepIndex, run, log };
}

/** Name of the run tracked for a procedure, for the agent's context (outside React). */
export function trackedLabel(procUrl: string): string | undefined {
  if (!storage) return undefined;
  const key = normalizePath(procUrl);
  const chosenId = key in snapshot.current ? snapshot.current[key] : storage.getCurrent(procUrl);
  return currentRunFor(snapshot.runs, procUrl, chosenId ?? null)?.label || undefined;
}
