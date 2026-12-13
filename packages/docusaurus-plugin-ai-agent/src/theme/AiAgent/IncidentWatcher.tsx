import React, { useEffect } from 'react';
import { useLocation } from '@docusaurus/router';
import { useAiConfig } from '../../client/config.js';
import { findPage, loadDocsData } from '../../client/data.js';
import { initIncidents, incidents, useIncidents } from '../../client/useIncidents.js';
import { loggedPage, formatDuration, type Incident } from '../../client/incident.js';
import { useMilestones } from '../../client/useMilestones.js';
import { EMBED_ATTR, embedContext, inFrame } from '../../client/embed.js';
import ProcessAnnotator from './ProcessAnnotator.js';
import ExportReminder from './ExportReminder.js';
import {
  badgeTitle,
  firstTime,
  notifyEnabled,
  showNotification,
} from '../../client/milestoneAlerts.js';

/**
 * Mounted once in Root. Starts the incident store, and while an incident is
 * open logs each docs page you open to its timeline (once per page), so the
 * report shows which runbooks were used without anyone writing it down.
 * Also raises milestone alerts (desktop notification, tab title badge).
 */
export default function IncidentWatcher(): React.JSX.Element {
  const { incident, dataPath } = useAiConfig();
  const { pathname } = useLocation();
  const { active } = useIncidents();
  const activeId = active?.id;

  useEffect(() => {
    if (incident.enabled) initIncidents(incident);
  }, [incident]);

  // Inside the Procedures tab's frame: hide the site chrome, log nothing twice.
  const framed = inFrame();
  useEffect(() => {
    if (embedContext()) document.documentElement.setAttribute(EMBED_ATTR, '');
  }, [pathname]);

  useEffect(() => {
    if (framed || !incident.enabled || !incident.logPageViews || !activeId) return;
    let alive = true;
    void loadDocsData(dataPath)
      .then((data) => {
        const page = findPage(data, pathname);
        const inc = incidents.active();
        if (!alive || !page || !inc || inc.id !== activeId || loggedPage(inc, page.url)) return;
        const kind = page.steps?.length
          ? 'procedure'
          : page.partOf?.length
            ? 'procedure step'
            : 'page';
        incidents.log({
          category: 'triage',
          source: 'system',
          text: `Opened ${kind}: ${page.title}.`,
          link: { url: page.url, title: page.title },
        });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [pathname, activeId, dataPath, incident.enabled, incident.logPageViews, framed]);

  useEffect(() => {
    // Open incidents from before milestones existed adopt the site's rules.
    if (!framed && active && !active.milestoneRules) incidents.adoptMilestoneRules(active.id);
  }, [active, framed]);

  return (
    <>
      <MilestoneAlerts inc={incident.enabled && !framed ? active : undefined} />
      <ExportReminder inc={incident.enabled && !framed ? active : undefined} />
      <ProcessAnnotator />
    </>
  );
}

/** Desktop notification once per milestone state change; "(!N) " title prefix while overdue. */
function MilestoneAlerts({ inc }: { inc?: Incident }): null {
  const { attention, now } = useMilestones(inc);
  const overdue = attention.overdue.length;

  useEffect(() => {
    if (!inc || !notifyEnabled()) return;
    for (const d of [...attention.overdue, ...attention.dueSoon]) {
      if (!firstTime(inc.id, d)) continue;
      const title =
        d.state === 'overdue'
          ? `${inc.severity} ${inc.ref}: ${d.label} overdue`
          : `${inc.severity} ${inc.ref}: ${d.label} due in ${formatDuration(Math.max(0, d.dueAt - now))}`;
      showNotification(title, inc.title, `${inc.id}:${d.ruleId}`);
    }
  }, [inc, attention, now]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const apply = () => {
      const next = badgeTitle(document.title, overdue);
      if (next !== document.title) document.title = next;
    };
    apply();
    if (!overdue) return;
    // Route changes rewrite the title; put the prefix back.
    const obs = new MutationObserver(apply);
    obs.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => {
      obs.disconnect();
      document.title = badgeTitle(document.title, 0);
    };
  }, [overdue]);

  return null;
}
