import React, { useEffect, useState } from 'react';
import useBaseUrl from '@docusaurus/useBaseUrl';
import { useAiConfig } from '../../client/config.js';
import type { Incident } from '../../client/incident.js';
import { incidentExport, reportFileName } from '../../client/incidentReport.js';
import { downloadJson } from '../../client/outbound.js';
import {
  markIncidentExported,
  nextExportReminderFor,
  snoozeExportReminder,
} from '../../client/durability.js';
import Button from './Button.js';
import styles from './exportReminder.module.css';

/**
 * While a SEV1/SEV2 incident is open, asks every `incident.exportReminderMinutes`
 * for a downloaded copy (plan A4): the record exists only in this browser.
 */
export default function ExportReminder({ inc }: { inc?: Incident }) {
  const { incident, environment } = useAiConfig();
  const siteUrl = useBaseUrl('/', { absolute: true });
  const every = incident.exportReminderMinutes;
  const [due, setDue] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!inc) return setDue(false);
    const check = () => {
      const at = nextExportReminderFor(inc, every);
      setDue(at !== null && Date.now() >= at);
    };
    check();
    const t = setInterval(check, 30_000);
    return () => clearInterval(t);
  }, [inc, every, tick]);

  if (!inc || !due) return null;

  const download = () => {
    downloadJson(
      reportFileName(inc, 'json'),
      incidentExport(
        inc,
        new URL(siteUrl, window.location.origin).href,
        Date.now(),
        environment?.label,
      ),
    );
    markIncidentExported(inc.id);
    setTick((n) => n + 1);
  };
  const later = () => {
    snoozeExportReminder(inc.id);
    setTick((n) => n + 1);
  };

  return (
    <aside
      className={styles.reminder}
      aria-labelledby="export-reminder-title"
      data-testid="export-reminder"
    >
      <p id="export-reminder-title" className={styles.title}>
        {inc.severity} {inc.ref} is open: save a copy
      </p>
      <p className={styles.text}>
        This timeline exists only in this browser. Download its JSON every {every} minutes, so it
        survives a lost laptop or a cleared browser. It can be imported in any other browser.
      </p>
      <div className={styles.actions}>
        <Button variant="primary" onClick={download}>
          Download JSON now
        </Button>
        <Button variant="ghost" onClick={later}>
          Remind me in {every} minutes
        </Button>
      </div>
    </aside>
  );
}
