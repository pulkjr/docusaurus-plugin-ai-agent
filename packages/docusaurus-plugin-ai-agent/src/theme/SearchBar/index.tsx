import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useHistory } from '@docusaurus/router';
import { useAiConfig } from '../../client/config.js';
import { useAgent } from '../../client/agentStore.js';
import { useDebounced, useSearch, warmSearch } from '../../client/hooks.js';
import { getSearchClient } from '../../client/search/searchClient.js';
import { SearchIcon, SparkIcon } from '../AiAgent/icons.js';
import Highlight from '../AiAgent/Highlight.js';
import styles from './styles.module.css';

type Option =
  | { kind: 'agent' }
  | {
      kind: 'result';
      url: string;
      title: string;
      heading?: string;
      snippet: string;
      terms: string[];
      type?: string;
      section?: string;
    }
  | { kind: 'all' };

/**
 * Borderless navbar search that grows to fill the free space. Keyword
 * results work without an API key; the "Ask the agent" option hands the
 * query to the LLM agent.
 */
export default function SearchBar() {
  const config = useAiConfig();
  const agent = useAgent();
  const history = useHistory();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const debounced = useDebounced(query, 120);
  const { result, loading, error } = useSearch(debounced, { limit: config.navbarResults }, open);

  const agentAvailable = config.aiEnabled;
  const agentFirst =
    agentAvailable && config.searchDefaultAction === 'agent' && Boolean(agent.apiKey);

  const options = useMemo<Option[]>(() => {
    if (!query.trim()) return [];
    const results: Option[] = (result?.pages ?? []).map((p) => {
      const best = p.hits[0];
      return {
        kind: 'result',
        url: best?.url ?? p.url,
        title: p.title,
        heading: best?.heading && best.heading !== p.title ? best.heading : undefined,
        snippet: best?.snippet ?? '',
        terms: p.terms,
        type: p.type,
        section: p.section,
      };
    });
    const agentOpt: Option[] = agentAvailable ? [{ kind: 'agent' }] : [];
    const all: Option[] = [{ kind: 'all' }];
    return agentFirst ? [...agentOpt, ...results, ...all] : [...results, ...agentOpt, ...all];
  }, [query, result, agentAvailable, agentFirst]);

  useEffect(() => setActive(0), [debounced]);

  // Hotkey: "/" focuses the search (Ctrl/Cmd+K also works but isn't advertised).
  useEffect(() => {
    if (!config.searchHotkeys) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing = t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
      if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing)) {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [config.searchHotkeys]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const askAgent = async (q: string) => {
    let searchSeed;
    try {
      const hits = await getSearchClient(config.dataPath).searchChunks(q, 5);
      searchSeed = {
        query: q,
        results: hits.map((h) => ({
          url: h.url,
          title: h.heading ? `${h.title} › ${h.heading}` : h.title,
          snippet: h.snippet,
        })),
      };
    } catch {
      searchSeed = undefined;
    }
    agent.setPanelOpen(true);
    agent.send({ display: q, text: q, searchSeed });
  };

  const choose = (opt: Option | undefined) => {
    const q = query.trim();
    if (!opt || !q) return;
    setOpen(false);
    inputRef.current?.blur();
    if (opt.kind === 'result') history.push(opt.url);
    else if (opt.kind === 'all')
      history.push(`${config.searchPageRoute}?q=${encodeURIComponent(q)}`);
    else void askAgent(q);
  };

  const activeId = (i: number) => `${listId}-opt-${i}`;

  return (
    <div className={`ai-agent-search ${styles.wrap}`} ref={wrapRef}>
      <SearchIcon className={styles.icon} />
      <input
        ref={inputRef}
        className={styles.input}
        type="search"
        value={query}
        placeholder={config.searchPlaceholder}
        aria-label="Search the docs"
        role="combobox"
        aria-expanded={open && options.length > 0}
        aria-controls={listId}
        aria-activedescendant={open && options.length ? activeId(active) : undefined}
        aria-autocomplete="list"
        aria-keyshortcuts={config.searchHotkeys ? '/' : undefined}
        autoComplete="off"
        spellCheck={false}
        onFocus={() => {
          warmSearch(config.dataPath);
          setOpen(true);
        }}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (!options.length) return;
            const d = e.key === 'ArrowDown' ? 1 : -1;
            setActive((a) => (a + d + options.length) % options.length);
          } else if (e.key === 'Enter') {
            e.preventDefault();
            if ((e.ctrlKey || e.metaKey) && agentAvailable) choose({ kind: 'agent' });
            else if (e.shiftKey) choose({ kind: 'all' });
            // AI off: Enter opens the top result; with none (or still loading) it keeps the
            // dropdown open instead of jumping to the search page.
            else if (!agentAvailable && !options.some((o) => o.kind === 'result')) return;
            else choose(options[active]);
          } else if (e.key === 'Escape') {
            setOpen(false);
            inputRef.current?.blur();
          }
        }}
      />
      {open && query.trim() && (
        <div className={styles.dropdown}>
          <ul id={listId} role="listbox" aria-label="Search results" className={styles.list}>
            {options.map((opt, i) => (
              <li
                key={opt.kind === 'result' ? opt.url : opt.kind}
                id={activeId(i)}
                role="option"
                aria-selected={i === active}
                className={styles.option}
                data-kind={opt.kind}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(opt);
                }}
              >
                {opt.kind === 'agent' && (
                  <span className={styles.agentRow}>
                    <SparkIcon /> Ask the agent: <strong>“{query.trim()}”</strong>
                    {!agent.apiKey && <span className={styles.hint}>needs API key</span>}
                    <span className={styles.shortcut}>{agentFirst ? 'Enter' : 'Ctrl+Enter'}</span>
                  </span>
                )}
                {opt.kind === 'result' && (
                  <>
                    <span className={styles.title}>
                      {opt.title}
                      {opt.heading && <span className={styles.heading}> › {opt.heading}</span>}
                      {opt.type && <span className={styles.badge}>{opt.type}</span>}
                    </span>
                    {opt.snippet && (
                      <span className={styles.snippet}>
                        <Highlight text={opt.snippet} terms={opt.terms} />
                      </span>
                    )}
                  </>
                )}
                {opt.kind === 'all' && (
                  <span className={styles.allRow}>
                    {result ? `See all ${result.total} results` : 'Open search page'}
                    <span className={styles.shortcut}>Shift+Enter</span>
                  </span>
                )}
              </li>
            ))}
          </ul>
          {loading && !result && <div className={styles.status}>Loading search index…</div>}
          {error && <div className={styles.status}>Search unavailable: {error.message}</div>}
          {result && result.total === 0 && <div className={styles.status}>No keyword matches.</div>}
        </div>
      )}
    </div>
  );
}
