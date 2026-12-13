import React, { useEffect, useState } from 'react';
import { useAgent } from '../../client/agentStore.js';
import { describePlace, relativeTime } from '../../client/chats.js';
import Button, { IconButton } from './Button.js';
import { PencilIcon, TrashIcon } from './icons.js';
import styles from './styles.module.css';

/** Re-render once a minute so "5 min ago" stays true. */
function useNow(ms = 60_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

interface Props {
  /** `menu`: pick only (panel switcher, empty state). `manage`: rename and delete too. */
  variant: 'menu' | 'manage';
  /** Hide the active chat (e.g. "continue a recent chat" suggestions). */
  excludeActive?: boolean;
  limit?: number;
  onPick?: () => void;
}

/** Chats, most recent first, each with where the user was working and when. */
export default function ChatList({ variant, excludeActive, limit, onPick }: Props) {
  const { chats, activeChat, runningIds, switchChat, renameChat, deleteChat } = useAgent();
  const [editing, setEditing] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [confirming, setConfirming] = useState<string | null>(null);
  const now = useNow();

  const list = chats.filter((c) => !excludeActive || c.id !== activeChat.id).slice(0, limit);
  if (!list.length) return null;

  return (
    <ul className={styles.chatList} data-variant={variant}>
      {list.map((c) => {
        const active = c.id === activeChat.id;
        const meta = runningIds[c.id] ? 'Answering…' : c.place ? describePlace(c.place) : '';
        return (
          <li key={c.id} className={styles.chatRow} aria-current={active ? 'true' : undefined}>
            {editing === c.id ? (
              <form
                className={styles.chatRename}
                onSubmit={(e) => {
                  e.preventDefault();
                  renameChat(c.id, draftTitle);
                  setEditing(null);
                }}
              >
                <input
                  className={styles.control}
                  aria-label="Chat name"
                  value={draftTitle}
                  maxLength={80}
                  autoFocus
                  onChange={(e) => setDraftTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.stopPropagation();
                      setEditing(null);
                    }
                  }}
                  onBlur={() => setEditing(null)}
                />
              </form>
            ) : (
              <button
                type="button"
                className={styles.chatItem}
                onClick={() => {
                  switchChat(c.id);
                  onPick?.();
                }}
              >
                <span className={styles.chatTitle}>{c.title}</span>
                <span className={styles.chatMeta}>
                  {meta && <span className={styles.chatPlace}>{meta}</span>}
                  <span className={styles.chatTime}>{relativeTime(c.updatedAt, now)}</span>
                </span>
              </button>
            )}
            {variant === 'manage' && editing !== c.id && (
              <span
                className={styles.chatActions}
                data-confirming={confirming === c.id || undefined}
              >
                {confirming === c.id ? (
                  <>
                    <Button variant="danger" onClick={() => deleteChat(c.id)}>
                      Delete
                    </Button>
                    <Button onClick={() => setConfirming(null)}>Keep</Button>
                  </>
                ) : (
                  <>
                    <IconButton
                      label={`Rename “${c.title}”`}
                      onClick={() => {
                        setDraftTitle(c.title);
                        setEditing(c.id);
                      }}
                    >
                      <PencilIcon size={14} />
                    </IconButton>
                    <IconButton label={`Delete “${c.title}”`} onClick={() => setConfirming(c.id)}>
                      <TrashIcon size={14} />
                    </IconButton>
                  </>
                )}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
