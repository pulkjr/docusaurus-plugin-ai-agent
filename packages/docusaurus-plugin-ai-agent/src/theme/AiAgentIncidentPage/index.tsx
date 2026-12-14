import React, { useEffect, useState } from 'react';
import Layout from '@theme/Layout';
import Head from '@docusaurus/Head';
import Link from '@docusaurus/Link';
import { useHistory, useLocation } from '@docusaurus/router';
import { useAiConfig } from '../../client/config.js';
import { incidents, useIncidents } from '../../client/useIncidents.js';
import {
  formatDuration,
  meanMetrics,
  METRIC_LABEL,
  metrics,
  parseUtc,
  SEVERITIES,
  statusOf,
  CLOSURE_LABEL,
  closureOf,
  countsInTrends,
  statusText,
  utcStamp,
  type Incident,
  type Metrics,
  type Severity,
} from '../../client/incident.js';
import Button from '../AiAgent/Button.js';
import ImportFile, { type ImportOutcome } from '../AiAgent/ImportFile.js';
import { parseIncidentExport } from '../../client/importMerge.js';
import IncidentDetail from './Detail.js';
import styles from './styles.module.css';

import { incidentHref, useNow } from './util.js';

function DeclareForm() {
  const { incident } = useAiConfig();
  const { actor } = useIncidents();
  const history = useHistory();
  const [title, setTitle] = useState('');
  const [severity, setSeverity] = useState<Severity>('SEV2');
  const [symptom, setSymptom] = useState('');
  const [services, setServices] = useState('');
  const [started, setStarted] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setName(actor), [actor]);

  const submit = () => {
    if (!title.trim()) {
      setError('Give the incident a short title, e.g. "vCenter down in Boston".');
      return;
    }
    const at = started.trim() ? parseUtc(started) : undefined;
    if (started.trim() && at === undefined) {
      setError('Impact start: use UTC "HH:MM" or "YYYY-MM-DD HH:MM", or leave it empty for now.');
      return;
    }
    if (name.trim() && name.trim() !== actor) incidents.setActor(name);
    const inc = incidents.declare({ title, severity, symptom, services, at });
    history.push(incidentHref(incident.route, inc.id));
  };

  return (
    <form
      className={styles.declare}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      aria-labelledby="inc-declare"
    >
      <h2 id="inc-declare" className={styles.h2}>
        Declare an incident
      </h2>
      <p className={styles.muted}>
        Only the title is needed now. Everything else can be filled in as you go; the clock starts
        when you declare.
      </p>
      <div className={styles.formGrid}>
        <label className={styles.field} data-wide>
          Title
          <input
            className={styles.input}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="vCenter down in Boston"
            autoFocus
            required
          />
        </label>
        <label className={styles.field}>
          Severity
          <select
            className={styles.input}
            value={severity}
            onChange={(e) => setSeverity(e.target.value as Severity)}
          >
            {SEVERITIES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          Your name
          <input
            className={styles.input}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Shown as incident commander"
            autoComplete="name"
          />
        </label>
        <label className={styles.field} data-wide>
          What is happening (first symptom)
          <input
            className={styles.input}
            value={symptom}
            onChange={(e) => setSymptom(e.target.value)}
            placeholder="Alert: vCenter health red; vSphere Client returns 503"
          />
        </label>
        <label className={styles.field}>
          Affected services / hosts
          <input
            className={styles.input}
            value={services}
            onChange={(e) => setServices(e.target.value)}
            placeholder="vc01.bos, Boston cluster"
          />
        </label>
        <label className={styles.field}>
          Impact started (UTC, optional)
          <input
            className={styles.input}
            value={started}
            onChange={(e) => setStarted(e.target.value)}
            placeholder={`now, or ${utcStamp(Date.now()).slice(11, 16)}`}
          />
        </label>
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <Button type="submit" variant="primary">
        Declare and start the timeline
      </Button>
    </form>
  );
}

function Row({ inc, now, all }: { inc: Incident; now: number; all: Incident[] }) {
  const { incident } = useAiConfig();
  const status = statusOf(inc);
  const impactKnown = inc.milestones.impactStart !== undefined;
  const start = inc.milestones.impactStart ?? inc.milestones.declared ?? inc.createdAt;
  const end = inc.milestones.resolved ?? (status === 'closed' ? inc.closedAt : undefined);
  return (
    <li className={styles.row} data-status={status}>
      <span className={styles.sev}>{inc.severity}</span>
      <div className={styles.rowMain}>
        <Link to={incidentHref(incident.route, inc.id)} className={styles.rowTitle}>
          {inc.title}
        </Link>
        {inc.closedAt && closureOf(inc).kind !== 'complete' && (
          <span className={styles.kindBadge}>{CLOSURE_LABEL[closureOf(inc).kind]}</span>
        )}
        <span className={styles.muted}>
          {inc.ref} · {impactKnown ? 'started' : 'declared'} {utcStamp(start)}
          {impactKnown ? '' : ' (impact start unconfirmed)'} · {statusText(inc, all)} ·{' '}
          {end ? `lasted ${formatDuration(end - start)}` : `${formatDuration(now - start)} so far`}
        </span>
      </div>
    </li>
  );
}

function Trends({ closed, excluded }: { closed: Incident[]; excluded: number }) {
  if (!closed.length) return null;
  const mean = meanMetrics(closed);
  return (
    <section aria-labelledby="inc-trends" className={styles.section}>
      <h2 id="inc-trends" className={styles.h2}>
        Averages over {closed.length} closed {closed.length === 1 ? 'incident' : 'incidents'}
      </h2>
      <dl className={styles.metrics}>
        {(Object.keys(METRIC_LABEL) as (keyof Metrics)[]).map((k) => (
          <div key={k}>
            <dt>{METRIC_LABEL[k].replace('Time to', 'Mean time to').replace('(T', '(MT')}</dt>
            <dd>
              {mean[k] !== undefined ? formatDuration(mean[k]!) : '—'}
              {mean.unconfirmed[k] > 0 && (
                <span className={styles.muted}> ({mean.unconfirmed[k]} unconfirmed)</span>
              )}
            </dd>
          </div>
        ))}
      </dl>
      {excluded > 0 && (
        <p className={styles.muted}>
          {excluded} false {excluded === 1 ? 'positive or duplicate' : 'positives or duplicates'}{' '}
          left out.
        </p>
      )}
    </section>
  );
}

function IncidentList() {
  const { incident } = useAiConfig();
  const { list, active, ready } = useIncidents();
  const now = useNow(30_000);
  const open = list.filter((i) => !i.closedAt);
  const closed = list.filter((i) => i.closedAt);
  return (
    <>
      <header className={styles.pageHead}>
        <h1 className={styles.h1}>Incidents</h1>
        <p className={styles.lede}>
          Declare an incident to keep a timestamped (UTC) timeline of what was seen, tried and said,
          then turn it into an after-action report. Records stay in this browser and are never
          deleted automatically. To carry one to another browser, download its JSON from the report
          and import it there.
        </p>
        <div className={styles.toolbar}>
          <ImportFile
            label="Import incident JSON…"
            title="Add or merge an incident downloaded from another browser (Download JSON on its report)"
            onText={(text) => importIncident(text, incident.route)}
          />
        </div>
      </header>
      {active ? (
        <section className={styles.callout} aria-label="Open incident">
          <strong>{active.ref}</strong> is open: {active.title}.{' '}
          <Link to={incidentHref(incident.route, active.id)}>Go to its timeline</Link>.
        </section>
      ) : (
        ready && <DeclareForm />
      )}
      {open.length > 0 && (
        <section aria-labelledby="inc-open" className={styles.section}>
          <h2 id="inc-open" className={styles.h2}>
            Open
          </h2>
          <ul className={styles.rows}>
            {open.map((i) => (
              <Row key={i.id} inc={i} now={now} all={list} />
            ))}
          </ul>
        </section>
      )}
      <Trends
        closed={closed.filter(
          (i) =>
            countsInTrends(i) &&
            (metrics(i).ttr !== undefined || metrics(i).unconfirmed.includes('ttr')),
        )}
        excluded={closed.filter((i) => !countsInTrends(i)).length}
      />
      {closed.length > 0 && (
        <section aria-labelledby="inc-closed" className={styles.section}>
          <h2 id="inc-closed" className={styles.h2}>
            Closed
          </h2>
          <ul className={styles.rows}>
            {closed.map((i) => (
              <Row key={i.id} inc={i} now={now} all={list} />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function importIncident(text: string, route: string): ImportOutcome {
  const parsed = parseIncidentExport(text);
  if ('error' in parsed) return { ok: false, message: parsed.error };
  const r = incidents.importRecord(parsed.incident);
  const link = <Link to={incidentHref(route, r.incident.id)}>{r.incident.ref}</Link>;
  const handed = parsed.handover
    ? ` This file is a handover from ${parsed.handover.from}: open the incident to accept it.`
    : '';
  if (r.isNew) {
    return {
      ok: true,
      message: (
        <>
          Imported {link}: {r.incident.title}.{handed}
        </>
      ),
    };
  }
  if (!r.changed) {
    return {
      ok: true,
      message: (
        <>
          Nothing new: {link} already has everything in this file.{handed}
        </>
      ),
    };
  }
  const n = r.added.entries;
  const c = r.conflicts.length;
  return {
    ok: true,
    message: (
      <>
        Merged into {link}: {n} new {n === 1 ? 'entry' : 'entries'}
        {c > 0 && `, ${c} ${c === 1 ? 'difference' : 'differences'} logged on its timeline`}.
        {handed}
      </>
    ),
  };
}

/** Incident mode: declare, keep the timeline, write and print the after-action report. */
export default function AiAgentIncidentPage() {
  const { search } = useLocation();
  const { incident } = useAiConfig();
  const { list, ready } = useIncidents();
  const id = new URLSearchParams(search).get('id');
  const inc = id ? list.find((i) => i.id === id) : undefined;
  return (
    <Layout
      title={inc ? `${inc.ref}: ${inc.title}` : 'Incidents'}
      description="Incident timeline and after-action report"
    >
      <Head>
        <meta name="robots" content="noindex" />
      </Head>
      <main className={styles.page}>
        {id && inc ? (
          <IncidentDetail inc={inc} />
        ) : id && ready ? (
          <p>
            This incident is not in this browser. Incidents are stored per browser: download its
            JSON where it was recorded and import it on the{' '}
            <Link to={incident.route}>incidents page</Link>.
          </p>
        ) : (
          <IncidentList />
        )}
      </main>
    </Layout>
  );
}
