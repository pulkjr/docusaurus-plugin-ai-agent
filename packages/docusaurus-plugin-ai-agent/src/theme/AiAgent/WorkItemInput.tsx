import React, { useEffect, useId, useState } from 'react';
import styles from './styles.module.css';

interface Props {
  /** The ID saved now, if any. */
  value?: number;
  /** Save typed text; return false when it is not a work item ID. */
  onCommit: (input: string) => boolean;
  /** Visible label. Hidden visually when `compact`. */
  label?: string;
  compact?: boolean;
  /** Extra name for screen readers, e.g. which run this is for. */
  describe?: string;
}

/** Work item ID field: saved on blur / Enter, Escape reverts, bad input is flagged. */
export default function WorkItemInput({
  value,
  onCommit,
  label = 'Work item',
  compact,
  describe,
}: Props) {
  const id = useId();
  const saved = value ? `#${value}` : '';
  const [text, setText] = useState(saved);
  const [bad, setBad] = useState(false);
  useEffect(() => {
    setText(saved);
    setBad(false);
  }, [saved]);

  const commit = () => {
    if (text.trim() === saved) return setBad(false);
    setBad(!onCommit(text));
  };

  return (
    <div className={compact ? styles.workItemCompact : styles.workItem}>
      <label htmlFor={id} className={compact ? styles.visuallyHidden : undefined}>
        {describe ? `${label} for ${describe}` : label}
      </label>
      <input
        id={id}
        className={styles.workItemInput}
        value={text}
        inputMode="numeric"
        placeholder="#12345"
        autoComplete="off"
        spellCheck={false}
        aria-invalid={bad || undefined}
        aria-describedby={bad ? `${id}-err` : undefined}
        title="Work item ID, #ID, AB#ID or a link to the work item"
        onChange={(e) => {
          setText(e.target.value);
          setBad(false);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            (e.target as HTMLInputElement).blur();
          } else if (e.key === 'Escape') {
            setText(saved);
            setBad(false);
          }
        }}
      />
      {bad && (
        <span id={`${id}-err`} className={styles.workItemError} role="alert">
          Not a work item ID.
        </span>
      )}
    </div>
  );
}
