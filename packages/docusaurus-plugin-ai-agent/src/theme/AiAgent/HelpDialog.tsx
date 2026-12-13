import React, { useEffect, useId, useRef } from 'react';
import { useAgent } from '../../client/agentStore.js';
import { isHelpKey } from '../../client/helpCatalog.js';
import Button from './Button.js';
import HelpList from './HelpList.js';
import styles from './styles.module.css';

/**
 * "Keyboard shortcuts and commands". Opens on `?` (when no field has focus) or
 * from the button in the agent panel. A native modal dialog: the page behind it
 * is inert, Tab stays inside, Esc closes. Focus goes back to whatever opened it.
 */
export default function HelpDialog() {
  const { helpOpen, openHelp, closeHelp } = useAgent();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(null);
  const titleId = useId();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isHelpKey(e)) return;
      // Another dialog (API key, close-out) owns the keyboard right now.
      if (document.querySelector('dialog[open]')) return;
      e.preventDefault();
      openHelp();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [openHelp]);

  useEffect(() => {
    const d = dialogRef.current;
    if (!d) return;
    if (helpOpen && !d.open) {
      opener.current = document.activeElement;
      d.showModal();
      d.querySelector<HTMLElement>('[data-help-close]')?.focus();
    } else if (!helpOpen && d.open) {
      d.close();
      const o = opener.current as HTMLElement | null;
      opener.current = null;
      if (o?.isConnected && typeof o.focus === 'function') o.focus();
    }
  }, [helpOpen]);

  return (
    <dialog
      ref={dialogRef}
      className={`${styles.modal} ${styles.helpDialog}`}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        closeHelp();
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Tab') return;
        // Keep Tab inside: from the last control to the first, and back.
        const items = Array.from(
          e.currentTarget.querySelectorAll<HTMLElement>('button, [href], [tabindex="0"]'),
        );
        const first = items[0];
        const last = items[items.length - 1];
        if (!first || !last) return;
        const at = document.activeElement;
        if (e.shiftKey && at === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && at === last) {
          e.preventDefault();
          first.focus();
        }
      }}
    >
      {helpOpen && (
        <>
          <h2 id={titleId}>Keyboard shortcuts and commands</h2>
          <div
            className={styles.helpScroll}
            tabIndex={0}
            role="region"
            aria-label="Commands and shortcuts list"
          >
            <HelpList headingLevel={3} />
          </div>
          <div className={styles.modalActions}>
            <span className={styles.spacer} />
            <Button data-help-close onClick={closeHelp}>
              Close
            </Button>
          </div>
        </>
      )}
    </dialog>
  );
}
