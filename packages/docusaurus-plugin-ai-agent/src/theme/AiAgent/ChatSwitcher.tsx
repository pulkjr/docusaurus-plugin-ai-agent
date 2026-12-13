import React, { useEffect, useId, useRef, useState } from 'react';
import Link from '@docusaurus/Link';
import { useAgent } from '../../client/agentStore.js';
import { useAiConfig } from '../../client/config.js';
import ChatList from './ChatList.js';
import { buttonClass } from './Button.js';
import { ChevronDownIcon, PlusIcon } from './icons.js';
import styles from './styles.module.css';

/** The active chat's name; opens a list of chats to switch between. */
export default function ChatSwitcher({ onNavigate }: { onNavigate?: () => void }) {
  const { activeChat, newChat, model, runningIds } = useAgent();
  const config = useAiConfig();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const othersRunning = Object.keys(runningIds).some((id) => id !== activeChat.id);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    wrapRef.current?.querySelector<HTMLElement>('[aria-current] button, li button')?.focus();
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  return (
    <div
      className={styles.switcher}
      ref={wrapRef}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation(); // close the menu, not the whole panel
          setOpen(false);
          wrapRef.current?.querySelector<HTMLElement>('button')?.focus();
        }
      }}
    >
      <button
        type="button"
        className={styles.switcherButton}
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`Current chat: ${activeChat.title}. Switch chat`}
        onClick={() => setOpen(!open)}
      >
        <span className={styles.switcherTitle}>{activeChat.title}</span>
        {othersRunning && <span className={styles.liveDot} title="Another chat is answering" />}
        <ChevronDownIcon size={14} />
      </button>
      {open && (
        <div id={menuId} className={styles.switcherMenu} role="group" aria-label="Your chats">
          <ChatList variant="menu" onPick={() => setOpen(false)} />
          <div className={styles.switcherFooter}>
            <button
              type="button"
              className={buttonClass('ghost')}
              onClick={() => {
                newChat();
                setOpen(false);
              }}
            >
              <PlusIcon size={14} /> New chat
            </button>
            <Link
              className={buttonClass('ghost')}
              to={config.chatPageRoute}
              onClick={() => {
                setOpen(false);
                onNavigate?.();
              }}
            >
              Manage chats
            </Link>
          </div>
          {model && <p className={styles.switcherModel}>Model: {model}</p>}
        </div>
      )}
    </div>
  );
}
