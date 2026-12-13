import { useEffect, useState } from 'react';
import { useLocation } from '@docusaurus/router';
import { useAiConfig } from './config.js';
import { findPage, findProcedure, loadDocsData, subscribeDocsData, type DocsData } from './data.js';
import { getSearchClient } from './search/searchClient.js';
import type { SearchOptions, SearchResponse } from './search/engine.js';
import type { DocPage } from '../shared/types.js';

export function useDocsData(enabled = true): { data?: DocsData; error?: Error } {
  const { dataPath } = useAiConfig();
  const [state, setState] = useState<{ data?: DocsData; error?: Error }>({});
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    loadDocsData(dataPath).then(
      (data) => alive && setState({ data }),
      (error: Error) => alive && setState({ error }),
    );
    // A newer index was swapped in: use it from now on.
    const off = subscribeDocsData(() => {
      loadDocsData(dataPath).then(
        (data) => alive && setState({ data }),
        () => undefined,
      );
    });
    return () => {
      alive = false;
      off();
    };
  }, [dataPath, enabled]);
  return state;
}

export interface CurrentPageInfo {
  page?: DocPage;
  procedure?: DocPage;
  /** 0 = procedure overview, 1..n = step */
  stepIndex?: number;
}

export function useCurrentPage(): CurrentPageInfo {
  const { pathname } = useLocation();
  const { data } = useDocsData();
  if (!data) return {};
  const page = findPage(data, pathname);
  const proc = findProcedure(data, page);
  return { page, procedure: proc?.procedure, stepIndex: proc?.stepIndex };
}

export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function useSearch(
  query: string,
  options: SearchOptions = {},
  enabled = true,
): { result?: SearchResponse; loading: boolean; error?: Error } {
  const { dataPath } = useAiConfig();
  const [state, setState] = useState<{ result?: SearchResponse; loading: boolean; error?: Error }>({
    loading: false,
  });
  const optKey = JSON.stringify(options);
  useEffect(() => {
    if (!enabled || !query.trim()) {
      setState({ loading: false });
      return;
    }
    let alive = true;
    setState((s) => ({ ...s, loading: true }));
    getSearchClient(dataPath)
      .search(query, JSON.parse(optKey) as SearchOptions)
      .then(
        (result) => alive && setState({ result, loading: false }),
        (error: Error) => alive && setState({ error, loading: false }),
      );
    return () => {
      alive = false;
    };
  }, [query, optKey, dataPath, enabled]);
  return state;
}

/** Start loading the index in the background (e.g. on search focus). */
export function warmSearch(dataPath: string): void {
  void getSearchClient(dataPath).ready.catch(() => undefined);
}
