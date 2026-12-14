/**
 * Which "Report a problem" dialog is open (plan E2). A small store outside React, so the
 * button at the end of a docs page and the action under an agent reply open the one dialog
 * mounted in the theme Root. Nothing here is persisted.
 */
import { useSyncExternalStore } from 'react';
import type { ProblemKind } from './problemReport.js';

export interface ReportRequest {
  /** Site path of the page the report is about. */
  pageUrl: string;
  /** Heading id preselected on a docs page. */
  headingId?: string;
  kind?: ProblemKind;
  /** Pre-filled block for "This answer was wrong" (see `answerContext`). */
  context?: string;
  /** Said under the title, e.g. "About an answer from the docs agent". */
  about?: string;
}

interface State {
  request: ReportRequest | null;
  /** Said to screen readers after a report was handed over. */
  notice: string;
}

let state: State = { request: null, notice: '' };
const listeners = new Set<() => void>();
const set = (next: Partial<State>) => {
  state = { ...state, ...next };
  for (const l of Array.from(listeners)) l();
};

export const openReport = (request: ReportRequest) => set({ request, notice: '' });
export const closeReport = (notice = '') => set({ request: null, notice });
export const getReportState = () => state;
export const subscribeReport = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
export const useReportState = () =>
  useSyncExternalStore(subscribeReport, getReportState, getReportState);
