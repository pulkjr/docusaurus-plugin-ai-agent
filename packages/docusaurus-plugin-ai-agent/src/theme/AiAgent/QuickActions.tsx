import React from 'react';
import { useAgent } from '../../client/agentStore.js';
import { useSkillsForContext } from './Composer.js';
import styles from './styles.module.css';

/** Chips for skills marked showAsQuickAction that need no required args. */
export default function QuickActions() {
  const { send, running, setDraft } = useAgent();
  const skills = useSkillsForContext().filter((s) => s.showAsQuickAction);
  if (!skills.length) return null;
  return (
    <div className={styles.quickActions} role="group" aria-label="Quick actions">
      {skills.map((s) => {
        const needsArgs = s.args.some((a) => a.required);
        return (
          <button
            key={s.command}
            type="button"
            className={styles.chip}
            disabled={running}
            title={
              needsArgs
                ? `Type /${s.command} followed by ${s.args.map((a) => a.name).join(', ')}`
                : s.description
            }
            onClick={() => {
              if (needsArgs) {
                setDraft(`/${s.command} `);
                document.querySelector<HTMLTextAreaElement>('[data-ai-agent-composer]')?.focus();
                return;
              }
              send({ display: `/${s.command}`, text: `Run "${s.name}".`, skill: s, skillArgs: {} });
            }}
          >
            {s.icon ? <span aria-hidden>{s.icon}</span> : null} {s.name}
          </button>
        );
      })}
    </div>
  );
}
