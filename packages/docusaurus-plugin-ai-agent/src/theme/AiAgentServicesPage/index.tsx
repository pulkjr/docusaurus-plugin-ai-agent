import React, { useEffect, useMemo, useRef, useState } from 'react';
import Layout from '@theme/Layout';
import Head from '@docusaurus/Head';
import Link from '@docusaurus/Link';
import { useLocation } from '@docusaurus/router';
import { useAiConfig } from '../../client/config.js';
import { useServices } from '../../client/useServices.js';
import {
  allTags,
  buildServicesQuery,
  countItems,
  pageSections,
  parseServicesQuery,
  serviceHost,
  totalItems,
} from '../../client/servicesFilter.js';
import type { ServicesFile } from '../../shared/servicesFile.js';
import Button from '../AiAgent/Button.js';
import { ServiceIcon } from '../AiAgent/serviceIcons.js';
import ServiceLink from '../AiAgent/ServiceLink.js';
import styles from './styles.module.css';

/** Where the services file is explained (F3 writes docs/deployment.md). */
export const DEPLOYMENT_DOC_URL =
  'https://github.com/pulkjr/docusaurus-plugin-ai-agent/blob/main/docs/deployment.md';

function Catalog({ file }: { file: ServicesFile }) {
  const location = useLocation();
  const { search } = location;
  const initial = useMemo(() => parseServicesQuery(search), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [q, setQ] = useState(initial.q);
  const [tag, setTag] = useState(initial.tag);
  // The last query string this page wrote to the address bar itself (replaceState does not
  // tell the router). Every other location change, even back to the first query, wins.
  const written = useRef(search);
  useEffect(() => {
    if (search === written.current) return;
    const next = parseServicesQuery(search);
    setQ(next.q);
    setTag(next.tag);
    written.current = search;
  }, [search, location]);
  const tags = useMemo(() => allTags(file), [file]);
  const sections = useMemo(() => pageSections(file, { q, tag }), [file, q, tag]);
  const total = totalItems(file);
  const shown = countItems(sections);

  // Keep the address bar in step with the filter (a shareable link) without adding history entries.
  useEffect(() => {
    const next = buildServicesQuery({ q, tag });
    if (next !== window.location.search)
      window.history.replaceState(window.history.state, '', window.location.pathname + next);
    written.current = next;
  }, [q, tag]);

  return (
    <>
      <div className={styles.filters}>
        <label className={styles.filterLabel} htmlFor="services-filter">
          Filter services
        </label>
        <input
          id="services-filter"
          type="search"
          className={styles.input}
          value={q}
          placeholder="Name, description, tag or host"
          onChange={(e) => setQ(e.target.value)}
        />
        {tags.length > 0 && (
          <div className={styles.tags} role="group" aria-label="Filter by tag">
            {tags.map((t) => (
              <Button
                key={t}
                variant={tag.toLowerCase() === t.toLowerCase() ? 'primary' : 'default'}
                aria-pressed={tag.toLowerCase() === t.toLowerCase()}
                onClick={() => setTag(tag.toLowerCase() === t.toLowerCase() ? '' : t)}
              >
                {t}
              </Button>
            ))}
          </div>
        )}
      </div>
      <p role="status" className={styles.count} data-testid="services-shown">
        {shown} of {total} services
      </p>
      {sections.length === 0 && <p>No services match.</p>}
      {sections.map((s) => (
        <section key={s.id} aria-labelledby={`svc-${s.id}`} className={styles.group}>
          <h2 id={`svc-${s.id}`} className={styles.h2}>
            {s.name}
          </h2>
          <ul className={styles.cards}>
            {s.items.map((it) => (
              <li key={it.id} className={styles.card}>
                <div className={styles.cardHead}>
                  <ServiceIcon icon={it.icon} size={20} className={styles.cardIcon} />
                  <ServiceLink url={it.url} className={styles.cardName}>
                    {it.name}
                  </ServiceLink>
                </div>
                {it.description && <p className={styles.desc}>{it.description}</p>}
                {it.tags?.length ? (
                  <ul className={styles.cardTags} aria-label="Tags">
                    {it.tags.map((t) => (
                      <li key={t} className={styles.tag}>
                        {t}
                      </li>
                    ))}
                  </ul>
                ) : null}
                <p className={styles.host}>{serviceHost(it.url)}</p>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

function Body() {
  const config = useAiConfig();
  const services = useServices();
  if (services.status === 'loading') return <p>Loading…</p>;
  if (services.status === 'missing')
    return (
      <div data-testid="services-none">
        <p>No services are configured for this environment.</p>
        <p>
          The list comes from a services file on this server (<code>{config.servicesFileUrl}</code>
          ). The{' '}
          <a
            href={DEPLOYMENT_DOC_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={styles.inlineLink}
          >
            deployment guide
            <span className={styles.visuallyHidden}> (opens in new tab)</span>
          </a>{' '}
          explains how to add one.
        </p>
      </div>
    );
  if (services.status === 'ok') {
    if (services.itemCount === 0)
      return <p data-testid="services-none">No services are configured for this environment.</p>;
    return <Catalog file={services.file} />;
  }
  return (
    <p data-testid="services-bad">
      {services.status === 'invalid'
        ? 'The services file is invalid, so no services are listed.'
        : 'The services file could not be read, so no services are listed.'}{' '}
      <Link to={config.aboutRoute} className={styles.inlineLink}>
        See the details on the About page
      </Link>
      .
    </p>
  );
}

/** `/services`: the environment's tools as cards by group. Works with AI off. */
export default function AiAgentServicesPage() {
  const { environment } = useAiConfig();
  const services = useServices();
  const label = environment?.label ?? environment?.name;
  const title = (services.status === 'ok' && services.file.title) || 'Environment tools';
  return (
    <Layout title="Environment tools" description="Tools and consoles of this environment">
      <Head>
        <meta name="robots" content="noindex" />
      </Head>
      <main className={styles.page}>
        <header className={styles.header}>
          <h1 className={styles.h1}>{title}</h1>
          {label && (
            <p className={styles.env} data-testid="services-env">
              Environment: <strong>{label}</strong>
            </p>
          )}
        </header>
        <Body />
      </main>
    </Layout>
  );
}
