import React from 'react';
import Layout from '@theme/Layout';
import Head from '@docusaurus/Head';
import { useAiConfig } from '../../client/config.js';
import { useServices } from '../../client/useServices.js';
import AiOffNotice from '../AiAgent/AiOffNotice.js';
import Diagnostics from './Diagnostics.js';
import SiteData from './SiteData.js';
import styles from './styles.module.css';

function hostOf(url?: string): string {
  try {
    return url ? new URL(url).host : '—';
  } catch {
    return '—';
  }
}

/** The services file: status, item count and the items that were skipped. */
function ServicesStatus() {
  const config = useAiConfig();
  const services = useServices();
  const label =
    services.status === 'loading'
      ? 'Checking…'
      : services.status === 'ok'
        ? 'OK'
        : services.status === 'missing'
          ? 'Missing'
          : 'Invalid';
  const problems =
    services.status === 'ok'
      ? services.problems
      : services.status === 'invalid'
        ? services.errors
        : services.status === 'error'
          ? [services.message]
          : [];
  return (
    <section aria-labelledby="services-status">
      <h2 id="services-status" className={styles.h2}>
        Environment services
      </h2>
      <dl className={styles.facts}>
        <dt>Services file</dt>
        <dd>
          <code>{config.servicesFileUrl}</code>
        </dd>
        <dt>Status</dt>
        <dd data-testid="services-status">{services.status === 'error' ? 'Error' : label}</dd>
        {services.status === 'ok' && (
          <>
            <dt>Services listed</dt>
            <dd data-testid="services-count">{services.itemCount}</dd>
          </>
        )}
      </dl>
      {services.status === 'missing' && (
        <p data-testid="services-missing">
          There is no services file on this server. That is fine: no environment services are
          listed. {services.hint}
        </p>
      )}
      {problems.length ? (
        <>
          <p>
            {services.status === 'ok'
              ? 'These items were skipped. The rest are listed.'
              : 'The services file cannot be used:'}
          </p>
          <ul data-testid="services-problems">
            {problems.map((e) => (
              <li key={e}>
                <code>{e}</code>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

/** Environment status: which environment file applies and why AI is on or off. */
export default function AiAgentAboutPage() {
  const config = useAiConfig();
  const { aiStatus, environment } = config;
  const status =
    aiStatus.state === 'on' ? 'On' : aiStatus.state === 'loading' ? 'Checking…' : 'Off';
  return (
    <Layout title="About the docs agent" description="Environment status of the docs agent">
      <Head>
        <meta name="robots" content="noindex" />
      </Head>
      <main className={styles.page}>
        <h1>About the docs agent</h1>
        <dl className={styles.facts}>
          <dt>Environment</dt>
          <dd>{environment?.label ?? environment?.name ?? 'Not set'}</dd>
          <dt>AI</dt>
          <dd data-testid="ai-status">{status}</dd>
          {aiStatus.state === 'on' && (
            <>
              <dt>Endpoint host</dt>
              <dd>{hostOf(config.endpoint)}</dd>
              <dt>Default model</dt>
              <dd>{config.chatModel}</dd>
            </>
          )}
          <dt>Environment file</dt>
          <dd>
            <code>{config.envFileUrl}</code>
          </dd>
          <dt>Plugin version</dt>
          <dd>{config.pluginVersion}</dd>
        </dl>
        <AiOffNotice showAboutLink={false} />
        {aiStatus.errors?.length ? (
          <section aria-labelledby="env-errors">
            <h2 id="env-errors" className={styles.h2}>
              Problems in the environment file
            </h2>
            <ul data-testid="env-errors">
              {aiStatus.errors.map((e) => (
                <li key={e}>
                  <code>{e}</code>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <ServicesStatus />
        <Diagnostics />
        <SiteData />
      </main>
    </Layout>
  );
}
