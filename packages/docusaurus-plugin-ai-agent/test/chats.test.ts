import { describe, expect, it } from 'vitest';
import {
  ACTIVE_KEY,
  autoTitle,
  CHAT_PREFIX,
  createChatStorage,
  describePlace,
  emptyChat,
  LEGACY_KEY,
  MAX_EXCHANGES,
  placeFor,
  relativeTime,
  type Chat,
} from '../src/client/chats.js';
import { buildDocsData } from '../src/client/data.js';
import type { DocPage } from '../src/shared/types.js';

class MemoryStorage implements Storage {
  private m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  clear() {
    this.m.clear();
  }
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  key(i: number) {
    return [...this.m.keys()][i] ?? null;
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
}

const DAY = 86_400_000;
const opts = { storage: 'local' as const, maxChats: 3, retentionDays: 14 };
const chat = (title: string, updatedAt: number, extra: Partial<Chat> = {}): Chat => ({
  ...emptyChat(updatedAt),
  title,
  updatedAt,
  messages: [{ id: 'm', role: 'user', content: title }],
  ...extra,
});

describe('chat storage', () => {
  it('saves chats under one key each and lists most recent first', () => {
    const chats = new MemoryStorage();
    const s = createChatStorage(opts, { chats, tab: new MemoryStorage() }, () => 10 * DAY);
    s.save(chat('older', 9 * DAY));
    s.save(chat('newer', 10 * DAY));
    expect(
      [...Array(chats.length).keys()].every((i) => chats.key(i)!.startsWith(CHAT_PREFIX)),
    ).toBe(true);
    expect(s.loadAll().map((c) => c.title)).toEqual(['newer', 'older']);
  });

  it('does not save untouched chats, and trims model history', () => {
    const chats = new MemoryStorage();
    const s = createChatStorage(opts, { chats, tab: new MemoryStorage() });
    s.save(emptyChat());
    expect(chats.length).toBe(0);
    s.save(emptyChat(Date.now(), 'Outage 1234')); // named on purpose: kept
    expect(chats.length).toBe(1);
    const long = chat('long', Date.now(), {
      exchanges: Array.from({ length: 10 }, () => ({ messages: [] })),
    });
    s.save(long);
    expect(s.load(long.id)!.exchanges).toHaveLength(MAX_EXCHANGES);
  });

  it('expires old chats and keeps at most maxChats', () => {
    const now = 100 * DAY;
    const s = createChatStorage(
      opts,
      { chats: new MemoryStorage(), tab: new MemoryStorage() },
      () => now,
    );
    s.save(chat('stale', now - 15 * DAY));
    for (let i = 0; i < 4; i++) s.save(chat(`c${i}`, now - i * 1000));
    expect(s.loadAll().map((c) => c.title)).toEqual(['c0', 'c1', 'c2']);
    expect(s.loadAll()).toHaveLength(3);
  });

  it('never restores a half-finished answer', () => {
    const s = createChatStorage(opts, { chats: new MemoryStorage(), tab: new MemoryStorage() });
    const c = chat('x', Date.now());
    c.messages.push({ id: 'a', role: 'assistant', content: '', pending: true });
    s.save(c);
    expect(s.load(c.id)!.messages.at(-1)!.pending).toBe(false);
  });

  it('keeps the active chat per tab', () => {
    const tab = new MemoryStorage();
    const s = createChatStorage(opts, { chats: new MemoryStorage(), tab });
    s.setActiveId('abc');
    expect(tab.getItem(ACTIVE_KEY)).toBe('abc');
    expect(s.getActiveId()).toBe('abc');
  });

  it('migrates the old single conversation into a saved chat', () => {
    const tab = new MemoryStorage();
    tab.setItem(
      LEGACY_KEY,
      JSON.stringify({
        messages: [{ id: '1', role: 'user', content: 'restart vpxd' }],
        exchanges: [],
      }),
    );
    const s = createChatStorage(opts, { chats: new MemoryStorage(), tab });
    const [c] = s.loadAll();
    expect(c?.title).toBe('restart vpxd');
    expect(tab.getItem(LEGACY_KEY)).toBeNull();
  });
});

describe('chat helpers', () => {
  it('titles chats from the first message or skill', () => {
    expect(autoTitle('  how do I   restart vpxd ')).toBe('how do I restart vpxd');
    expect(autoTitle('/triage vcenter is down', 'Outage triage')).toBe(
      'Outage triage: vcenter is down',
    );
    expect(autoTitle('/next', 'Next step')).toBe('Next step');
    expect(autoTitle('x'.repeat(80))).toHaveLength(60);
  });

  it('describes where a chat left off', () => {
    const pages: DocPage[] = [
      {
        id: 0,
        url: '/p',
        title: 'Upgrade vCenter',
        tags: [],
        headings: [],
        boost: 1,
        type: 'procedure',
        steps: [
          { title: 'Backup', url: '/p/backup' },
          { title: 'Upgrade', url: '/p/upgrade' },
        ],
      },
      {
        id: 1,
        url: '/p/upgrade',
        title: 'Upgrade',
        tags: [],
        headings: [],
        boost: 1,
        partOf: ['/p'],
      },
      { id: 2, url: '/r', title: 'Datastore full', tags: [], headings: [], boost: 1 },
    ];
    const data = buildDocsData({ version: '1', pages }, { version: '1', chunks: [] });
    const step = placeFor(data, '/p/upgrade/');
    expect(step?.procedure).toMatchObject({ url: '/p', step: 2, total: 2 });
    expect(describePlace(step)).toBe('Step 2 of 2 in Upgrade vCenter');
    expect(describePlace(placeFor(data, '/p'))).toBe('Overview of Upgrade vCenter');
    expect(describePlace(placeFor(data, '/r'))).toBe('Datastore full');
    expect(placeFor(data, '/nope')).toBeUndefined();
  });

  it('formats relative times', () => {
    const now = 10 * DAY;
    expect(relativeTime(now - 5_000, now)).toBe('just now');
    expect(relativeTime(now - 25 * 60_000, now)).toBe('25 min ago');
    expect(relativeTime(now - 3 * 3_600_000, now)).toBe('3 h ago');
    expect(relativeTime(now - DAY, now)).toBe('yesterday');
    expect(relativeTime(now - 4 * DAY, now)).toBe('4 days ago');
  });
});
