import React from 'react';
import type { ToolActivity as T } from '../../client/agentStore.js';
import styles from './styles.module.css';

function label(t: T): string {
  const a = t.args;
  switch (t.name) {
    case 'search_docs':
      return `Searching docs for “${String(a.query ?? '')}”`;
    case 'get_doc':
      return `Reading ${String(a.url ?? '')}${a.heading ? ` › ${String(a.heading)}` : ''}`;
    case 'get_procedure':
      return `Loading procedure steps (${String(a.url ?? '')})`;
    default:
      return `Running ${t.name}`;
  }
}

export default function ToolActivity({ tools }: { tools: T[] }) {
  if (!tools.length) return null;
  return (
    <ul className={styles.tools} aria-label="Agent activity">
      {tools.map((t) => (
        <li key={t.id} data-status={t.status}>
          <span aria-hidden>{t.status === 'running' ? '⏳' : t.status === 'ok' ? '✓' : '⚠'}</span>{' '}
          {label(t)}
        </li>
      ))}
    </ul>
  );
}
