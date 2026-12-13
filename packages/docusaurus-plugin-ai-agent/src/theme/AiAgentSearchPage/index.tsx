import React, { useEffect, useState } from 'react';
import Layout from '@theme/Layout';
import Link from '@docusaurus/Link';
import Head from '@docusaurus/Head';
import { useHistory, useLocation } from '@docusaurus/router';
import { useAiConfig } from '../../client/config.js';
import { useAgent } from '../../client/agentStore.js';
import { useDebounced, useSearch } from '../../client/hooks.js';
import Highlight from '../AiAgent/Highlight.js';
import { SparkIcon } from '../AiAgent/icons.js';
import styles from './styles.module.css';
import Button from '../AiAgent/Button.js';

const PAGE_SIZE = 20;

function useQueryParam(name: string): [string, (v: string) => void] {
  const location = useLocation();
  const history = useHistory();
  const value = new URLSearchParams(location.search).get(name) ?? '';
  const set = (v: string) => {
    const params = new URLSearchParams(location.search);
    if (v) params.set(name, v);
    else params.delete(name);
    history.replace({ search: params.toString() });
  };
  return [value, set];
}

/** Full search page: every result, filters and pagination. Works without an API key. */
export default function AiAgentSearchPage() {
  const config = useAiConfig();
  const agent = useAgent();
  const [q, setQ] = useQueryParam('q');
  const [section, setSection] = useQueryParam('section');
  const [type, setType] = useQueryParam('type');
  const [input, setInput] = useState(q);
  const [page, setPage] = useState(1);
  const debounced = useDebounced(input, 200);

  useEffect(() => setInput(q), [q]);
  useEffect(() => {
    if (debounced !== q) setQ(debounced);
    setPage(1);
  }, [debounced]); // eslint-disable-line react-hooks/exhaustive-deps

  const { result, loading, error } = useSearch(q, {
    section: section || undefined,
    type: type || undefined,
  });
  const pages = result?.pages ?? [];
  const totalPages = Math.max(1, Math.ceil(pages.length / PAGE_SIZE));
  const visible = pages.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <Layout title={q ? `Search: ${q}` : 'Search'} description="Search the documentation">
      <Head>
        <meta name="robots" content="noindex" />
      </Head>
      <main className={`container margin-vert--lg ${styles.page}`}>
        <h1>Search the documentation</h1>
        <form className={styles.form} role="search" onSubmit={(e) => e.preventDefault()}>
          <input
            className={styles.input}
            type="search"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Search…"
            aria-label="Search query"
            autoFocus
          />
          {config.aiEnabled && q && (
            <Button
              variant="primary"
              size="lg"
              onClick={() => {
                agent.setPanelOpen(true);
                agent.send({
                  display: q,
                  text: q,
                  searchSeed: {
                    query: q,
                    results: pages.slice(0, 5).map((p) => ({
                      url: p.hits[0]?.url ?? p.url,
                      title: p.title,
                      snippet: p.hits[0]?.snippet ?? '',
                    })),
                  },
                });
              }}
            >
              <SparkIcon /> Ask the agent
            </Button>
          )}
        </form>

        {result && (
          <div className={styles.filters}>
            <label>
              Section{' '}
              <select
                value={section}
                onChange={(e) => {
                  setSection(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All</option>
                {Object.entries(result.facets.sections).map(([s, n]) => (
                  <option key={s} value={s}>
                    {s} ({n})
                  </option>
                ))}
              </select>
            </label>
            {Object.keys(result.facets.types).length > 0 && (
              <label>
                Type{' '}
                <select
                  value={type}
                  onChange={(e) => {
                    setType(e.target.value);
                    setPage(1);
                  }}
                >
                  <option value="">All</option>
                  {Object.entries(result.facets.types).map(([t, n]) => (
                    <option key={t} value={t}>
                      {t} ({n})
                    </option>
                  ))}
                </select>
              </label>
            )}
            <span className={styles.count} role="status">
              {result.total} page{result.total === 1 ? '' : 's'} found
            </span>
          </div>
        )}

        {loading && !result && <p>Loading search index…</p>}
        {error && <p className={styles.error}>Search is unavailable: {error.message}</p>}
        {q && result && result.total === 0 && <p>No results for “{q}”.</p>}

        <ol className={styles.results} start={(page - 1) * PAGE_SIZE + 1}>
          {visible.map((p) => (
            <li key={p.url} className={styles.result}>
              <Link to={p.hits[0]?.url ?? p.url} className={styles.resultTitle}>
                {p.title}
              </Link>
              <span className={styles.meta}>
                {p.section && <span>{p.section}</span>}
                {p.type && <span className={styles.badge}>{p.type}</span>}
                <span className={styles.url}>{p.url}</span>
              </span>
              {p.hits.map((h) => (
                <div key={h.chunkId} className={styles.hit}>
                  {h.heading && h.heading !== p.title && (
                    <Link to={h.url} className={styles.hitHeading}>
                      {h.heading}
                    </Link>
                  )}
                  <p className={styles.snippet}>
                    <Highlight text={h.snippet} terms={h.terms} />
                  </p>
                </div>
              ))}
            </li>
          ))}
        </ol>

        {totalPages > 1 && (
          <nav className={styles.pager} aria-label="Search result pages">
            <Button disabled={page <= 1} onClick={() => setPage(page - 1)}>
              ← Previous
            </Button>
            <span>
              Page {page} of {totalPages}
            </span>
            <Button disabled={page >= totalPages} onClick={() => setPage(page + 1)}>
              Next →
            </Button>
          </nav>
        )}
      </main>
    </Layout>
  );
}
