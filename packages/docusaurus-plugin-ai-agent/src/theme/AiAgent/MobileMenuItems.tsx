import React from 'react';
import { useNavbarMobileSidebar } from '@docusaurus/theme-common/internal';
import { useAgent } from '../../client/agentStore.js';
import { useAiConfig } from '../../client/config.js';
import { useIncidents } from '../../client/useIncidents.js';
import { useMilestones } from '../../client/useMilestones.js';
import { formatDuration } from '../../client/incident.js';
import { OPEN_MILESTONES_EVENT } from '../../client/milestoneAlerts.js';
import { OPEN_TRACKER_EVENT } from '../../client/navEvents.js';
import Link from '@docusaurus/Link';
import { useServices } from '../../client/useServices.js';
import Button, { buttonClass } from './Button.js';
import { AgentIcon, ChecklistIcon, ToolsIcon } from './icons.js';
import styles from './styles.module.css';

/** Closes the mobile menu. Rendered only inside NavbarMobileSidebarProvider (mobile=true). */
function useCloseMobileSidebar(): () => void {
  const sidebar = useNavbarMobileSidebar();
  return () => {
    if (sidebar.shown) sidebar.toggle();
  };
}

/**
 * What the navbar item shows inside the mobile menu (Docusaurus renders every
 * item a second time there, below 997px): ask the agent, the incident status
 * with its milestone state, and the work tracker. Each entry closes the menu
 * and opens the same panel the desktop buttons open.
 */
export default function MobileMenuItems() {
  const config = useAiConfig();
  const { setPanelOpen } = useAgent();
  const closeSidebar = useCloseMobileSidebar();
  const services = useServices();
  const { active } = useIncidents();
  const ms = useMilestones(config.incident.enabled ? active : undefined);

  const go = (after: () => void) => () => {
    closeSidebar();
    after();
  };

  const att = ms.attention;
  const dueNow = att.overdue.length + att.dueSoon.length;
  let milestone = '';
  if (att.overdue.length) {
    milestone = `${att.overdue[0]!.label} overdue`;
  } else if (att.dueSoon.length) {
    const d = att.dueSoon[0]!;
    milestone = `${d.label} due in ${formatDuration(d.dueAt - ms.now)}`;
  } else if (att.next) {
    milestone = `next: ${att.next.label} in ${formatDuration(att.next.dueAt - ms.now)}`;
  }

  return (
    <>
      {config.aiEnabled && (
        <li className="menu__list-item">
          <Button
            variant="ghost"
            className={styles.menuButton}
            icon={<AgentIcon size={18} />}
            aria-haspopup="dialog"
            onClick={go(() => setPanelOpen(true))}
          >
            Ask the agent
          </Button>
        </li>
      )}
      {config.incident.enabled && active && (
        <li className="menu__list-item">
          <Button
            variant="ghost"
            className={styles.menuButton}
            aria-haspopup="dialog"
            data-attention={dueNow ? (att.overdue.length ? 'overdue' : 'due') : undefined}
            onClick={go(() => window.dispatchEvent(new Event(OPEN_MILESTONES_EVENT)))}
          >
            <span className={styles.incidentDot} aria-hidden />
            <span>
              Incident {active.severity}
              {milestone ? ` · ${milestone}` : ''}
            </span>
          </Button>
        </li>
      )}
      {config.worklog.enabled && (
        <li className="menu__list-item">
          <Button
            variant="ghost"
            className={styles.menuButton}
            icon={<ChecklistIcon size={18} />}
            aria-haspopup="dialog"
            onClick={go(() => window.dispatchEvent(new Event(OPEN_TRACKER_EVENT)))}
          >
            Work tracker
          </Button>
        </li>
      )}
      {services.status === 'ok' && services.itemCount > 0 && (
        <li className="menu__list-item">
          <Link
            to={config.servicesRoute}
            className={buttonClass('ghost', styles.menuButton)}
            onClick={closeSidebar}
          >
            <ToolsIcon size={18} />
            Environment tools
          </Link>
        </li>
      )}
    </>
  );
}
