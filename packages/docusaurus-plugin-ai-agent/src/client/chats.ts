/**
 * Saved chats. Each chat remembers where the user was working (its "place"),
 * so they can switch to an outage and come back to a half-done procedure.
 *
 * Storage layout: one key per chat (`ai-agent:chat:<id>`), so two tabs editing
 * different chats never overwrite each other. The active chat is per tab.
 * Pure functions + a thin Storage wrapper: no React, easy to test.
 */
import type { ApiError } from './llm/errors.js';
import type { ChatMessage } from './llm/types.js';
import { findPage, findProcedure, normalizePath, type DocsData } from './data.js';
import type { ChatHistoryOptions } from '../shared/types.js';
import { readRecord, siteStorage, stamp, type Versioned } from './siteStorage.js';

export interface ToolActivity {
  id: string;
  name: string;
  args: Record<string, unknown>;
  status: 'running' | 'ok' | 'error';
}

export interface UiMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  skill?: string;
  tools?: ToolActivity[];
  error?: { kind: ApiError['kind']; message: string };
  pending?: boolean;
}

export interface Exchange {
  messages: ChatMessage[];
}

/** Where the user was working when they last used a chat. */
export interface Place {
  url: string;
  title: string;
  procedure?: { url: string; title: string; step: number; total: number };
}

/** Stored schema version of a chat. Bump it, and add a fixture, when a field is added. */
export const CHAT_VERSION = 1;

export interface Chat extends Versioned {
  id: string;
  title: string;
  /** `auto` titles follow the first message; `user` titles are never replaced. */
  titleSource: 'auto' | 'user';
  createdAt: number;
  updatedAt: number;
  messages: UiMessage[];
  /** Wire history sent to the model (bounded). */
  exchanges: Exchange[];
  place?: Place;
}

export const CHAT_PREFIX = 'ai-agent:chat:';
export const ACTIVE_KEY = 'ai-agent:activeChat';
export const LEGACY_KEY = 'ai-agent:conversation';
export const MAX_EXCHANGES = 6;
export const MAX_MESSAGES = 200;
export const DEFAULT_TITLE = 'New chat';
const DAY = 86_400_000;

let idSeq = 0;
export const newId = () =>
  `${Date.now().toString(36)}-${(idSeq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function emptyChat(now = Date.now(), title?: string): Chat {
  return {
    id: newId(),
    title: title?.trim() || DEFAULT_TITLE,
    titleSource: title?.trim() ? 'user' : 'auto',
    createdAt: now,
    updatedAt: now,
    messages: [],
    exchanges: [],
  };
}

/** Empty chats with an automatic title are not worth saving or listing. */
export const isBlank = (c: Chat) => !c.messages.length && c.titleSource === 'auto';

export function autoTitle(display: string, skillName?: string, max = 60): string {
  const text = display.replace(/\s+/g, ' ').trim();
  let title = text;
  if (skillName) {
    const rest = text.replace(/^\/\S+\s*/, '');
    title = rest ? `${skillName}: ${rest}` : skillName;
  }
  return title.length > max ? title.slice(0, max - 1).trimEnd() + '…' : title || DEFAULT_TITLE;
}

export function placeFor(data: DocsData, path: string): Place | undefined {
  const page = findPage(data, path);
  if (!page) return undefined;
  const proc = findProcedure(data, page);
  return {
    url: page.url,
    title: page.title,
    ...(proc?.procedure.steps
      ? {
          procedure: {
            url: proc.procedure.url,
            title: proc.procedure.title,
            step: proc.stepIndex,
            total: proc.procedure.steps.length,
          },
        }
      : {}),
  };
}

export function samePage(a: string, b: string): boolean {
  return normalizePath(a) === normalizePath(b);
}

/** One line describing a place, e.g. "Step 2 of 4 in Patch an ESXi host". */
export function describePlace(p: Place | undefined): string {
  if (!p) return 'No page yet';
  if (p.procedure) {
    return p.procedure.step > 0
      ? `Step ${p.procedure.step} of ${p.procedure.total} in ${p.procedure.title}`
      : `Overview of ${p.procedure.title}`;
  }
  return p.title;
}

export function relativeTime(ts: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

function isChat(v: unknown): v is Chat {
  const c = v as Chat;
  return !!c && typeof c.id === 'string' && Array.isArray(c.messages);
}

/** Read a stored chat; an unreadable one is quarantined. */
function readChat(s: Storage | undefined, key: string): Chat | undefined {
  const c = readRecord(s, key, isChat);
  if (!c) return undefined;
  // Never restore half-finished turns.
  return {
    ...c,
    exchanges: Array.isArray(c.exchanges) ? c.exchanges : [],
    messages: c.messages.map((m) => ({ ...m, pending: false })),
  };
}

export interface ChatStorage {
  loadAll(): Chat[];
  load(id: string): Chat | undefined;
  save(chat: Chat): void;
  remove(id: string): void;
  getActiveId(): string | null;
  setActiveId(id: string): void;
}

/** Most recently used first. */
export const byRecent = (a: Chat, b: Chat) => b.updatedAt - a.updatedAt;

export function createChatStorage(
  opts: ChatHistoryOptions,
  stores: { chats?: Storage; tab?: Storage } = {},
  now: () => number = Date.now,
): ChatStorage {
  const get = (): Storage | undefined => {
    try {
      return stores.chats ?? siteStorage(opts.storage === 'session' ? 'session' : 'local');
    } catch {
      return undefined;
    }
  };
  const tab = (): Storage | undefined => {
    try {
      return stores.tab ?? siteStorage('session');
    } catch {
      return undefined;
    }
  };
  const keys = (s: Storage) => {
    const out: string[] = [];
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (k?.startsWith(CHAT_PREFIX)) out.push(k);
    }
    return out;
  };

  const api: ChatStorage = {
    loadAll() {
      const s = get();
      if (!s) return [];
      migrateLegacy(s);
      const cutoff = now() - opts.retentionDays * DAY;
      const chats: Chat[] = [];
      for (const k of keys(s)) {
        const c = readChat(s, k);
        if (!c) continue; // quarantined
        if (c.updatedAt < cutoff) s.removeItem(k);
        else chats.push(c);
      }
      chats.sort(byRecent);
      for (const old of chats.splice(opts.maxChats)) s.removeItem(CHAT_PREFIX + old.id);
      return chats;
    },
    load(id) {
      return readChat(get(), CHAT_PREFIX + id);
    },
    save(chat) {
      const s = get();
      if (!s || isBlank(chat)) return;
      const trimmed: Chat = {
        ...stamp(chat, CHAT_VERSION),
        messages: chat.messages.slice(-MAX_MESSAGES),
        exchanges: chat.exchanges.slice(-MAX_EXCHANGES),
      };
      try {
        s.setItem(CHAT_PREFIX + chat.id, JSON.stringify(trimmed));
      } catch {
        // Quota: drop the oldest other chat once and retry.
        const oldest = api
          .loadAll()
          .filter((c) => c.id !== chat.id)
          .at(-1);
        if (!oldest) return;
        s.removeItem(CHAT_PREFIX + oldest.id);
        try {
          s.setItem(CHAT_PREFIX + chat.id, JSON.stringify(trimmed));
        } catch {
          /* give up: the chat still works for this page view */
        }
      }
    },
    remove(id) {
      get()?.removeItem(CHAT_PREFIX + id);
    },
    getActiveId() {
      return tab()?.getItem(ACTIVE_KEY) ?? null;
    },
    setActiveId(id) {
      try {
        tab()?.setItem(ACTIVE_KEY, id);
      } catch {
        /* ignore */
      }
    },
  };

  /** Single-conversation format from earlier versions → one saved chat. */
  function migrateLegacy(s: Storage) {
    const t = tab();
    const raw = t?.getItem(LEGACY_KEY);
    if (!t || !raw) return;
    t.removeItem(LEGACY_KEY);
    try {
      const old = JSON.parse(raw) as { messages?: UiMessage[]; exchanges?: Exchange[] };
      if (!old.messages?.length) return;
      const first = old.messages.find((m) => m.role === 'user');
      const chat: Chat = {
        ...emptyChat(now()),
        title: autoTitle(first?.content ?? DEFAULT_TITLE),
        messages: old.messages,
        exchanges: old.exchanges ?? [],
      };
      s.setItem(CHAT_PREFIX + chat.id, JSON.stringify(chat));
    } catch {
      /* ignore */
    }
  }

  return api;
}
