import React, { useMemo } from 'react';
import { useAiConfig } from '../../client/config.js';
import { buildHelpCatalog } from '../../client/helpCatalog.js';
import { useSkillsForContext } from './useSkillsForContext.js';
import styles from './styles.module.css';

/**
 * Every command, note prefix and hotkey, from client/helpCatalog.ts. Used by
 * `/help` (inline in the agent) and by the `?` dialog.
 */
export default function HelpList({ headingLevel = 3 }: { headingLevel?: 3 | 4 }) {
  const { incident, worklog, searchHotkeys } = useAiConfig();
  const skills = useSkillsForContext();
  const cat = useMemo(
    () =>
      buildHelpCatalog({
        incident: incident.enabled,
        worklog: worklog.enabled,
        searchHotkeys,
        skills,
      }),
    [incident.enabled, worklog.enabled, searchHotkeys, skills],
  );
  const H = `h${headingLevel}` as 'h3' | 'h4';
  return (
    <div className={styles.helpList}>
      <H className={styles.helpHeading}>Commands</H>
      <p className={styles.muted}>Type these in the agent box. They run in your browser.</p>
      <dl data-help="commands">
        {cat.commands.map((c) => (
          <div key={c.command} className={styles.helpRow}>
            <dt>
              <code>{c.usage}</code>
            </dt>
            <dd>{c.description}</dd>
          </div>
        ))}
      </dl>
      {cat.prefixes.length > 0 && (
        <>
          <H className={styles.helpHeading}>Note prefixes</H>
          <p className={styles.muted}>
            Start an incident note (<code>/note</code> or the incident page) with one of these to
            set its category. With no prefix it is a plain Note.
          </p>
          <dl data-help="prefixes">
            {cat.prefixes.map((p) => (
              <div key={p.prefix} className={styles.helpRow}>
                <dt>
                  <code>{p.prefix}</code>
                </dt>
                <dd>
                  {p.label} (also <code>{p.long}</code>)
                </dd>
              </div>
            ))}
          </dl>
        </>
      )}
      <H className={styles.helpHeading}>Hotkeys</H>
      <dl data-help="hotkeys">
        {cat.hotkeys.map((h) => (
          <div key={h.keys + h.description} className={styles.helpRow}>
            <dt>
              <kbd>{h.keys}</kbd>
            </dt>
            <dd>{h.description}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
