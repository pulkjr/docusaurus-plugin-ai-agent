import React, { useRef, useState, type ReactNode } from 'react';
import Button from './Button.js';
import { UploadIcon } from './icons.js';
import { MAX_IMPORT_BYTES } from '../../client/importMerge.js';
import styles from './importFile.module.css';

export interface ImportOutcome {
  ok: boolean;
  message: ReactNode;
}

/**
 * "Import JSON…": picks a file, hands its text to `onText`, and says what
 * happened in a status line next to the button (announced to screen readers).
 */
export default function ImportFile({
  label = 'Import JSON…',
  title,
  onText,
}: {
  label?: string;
  title?: string;
  onText: (text: string) => ImportOutcome;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [outcome, setOutcome] = useState<ImportOutcome | undefined>();

  async function onPick(file: File | undefined) {
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) {
      setOutcome({ ok: false, message: 'The file is too large to be an export.' });
    } else {
      try {
        setOutcome(onText(await file.text()));
      } catch {
        setOutcome({ ok: false, message: 'The file could not be read.' });
      }
    }
    if (input.current) input.current.value = ''; // picking the same file again re-imports
  }

  return (
    <span className={styles.wrap}>
      <input
        ref={input}
        type="file"
        accept="application/json,.json"
        className={styles.input}
        tabIndex={-1}
        aria-hidden="true"
        data-testid="import-file"
        onChange={(e) => void onPick(e.target.files?.[0])}
      />
      <Button
        variant="ghost"
        icon={<UploadIcon />}
        title={title}
        onClick={() => input.current?.click()}
      >
        {label}
      </Button>
      <span role="status" className={outcome?.ok === false ? styles.error : styles.ok}>
        {outcome?.message}
      </span>
    </span>
  );
}
