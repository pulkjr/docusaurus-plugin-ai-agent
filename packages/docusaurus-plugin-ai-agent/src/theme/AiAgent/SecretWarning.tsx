import React from 'react';
import { findSecrets } from '../../client/redact.js';
import Button from './Button.js';
import styles from './secretWarning.module.css';

/**
 * Warns when typed or pasted text looks like it holds a secret (plan A1), and
 * offers to mask it in place. What leaves the browser is masked either way;
 * this keeps secrets out of the local record too.
 */
export default function SecretWarning({
  text,
  where,
  onMask,
}: {
  text: string;
  /** What happens to the text, e.g. "Notes are kept in this browser and go into reports." */
  where: string;
  onMask: () => void;
}) {
  const kinds = findSecrets(text);
  if (!kinds.length) return null;
  return (
    <p className={styles.warn} role="alert" data-testid="secret-warning">
      This looks like it contains a {kinds.join(', ')}. {where}{' '}
      <Button variant="ghost" onClick={onMask}>
        Mask it
      </Button>
    </p>
  );
}
