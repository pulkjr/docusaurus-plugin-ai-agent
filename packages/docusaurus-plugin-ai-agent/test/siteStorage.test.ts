// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  LEGACY_CLAIM_KEY,
  listQuarantined,
  migrateLegacyKeys,
  onSiteStorage,
  quarantine,
  scopedStorage,
  scopeKey,
  setSiteBaseUrl,
  siteStorage,
  stamp,
  unscopeKey,
  versionOf,
} from '../src/client/siteStorage.js';
import {
  createRunStorage,
  RUN_PREFIX,
  RUN_VERSION,
  toggleStep,
  type Run,
} from '../src/client/worklog.js';
import {
  addEntry,
  createIncidentStorage,
  INCIDENT_PREFIX,
  INCIDENT_VERSION,
  migrateIncidentV4,
  utcStamp,
  type Incident,
} from '../src/client/incident.js';
import { CHAT_PREFIX, CHAT_VERSION, createChatStorage, type Chat } from '../src/client/chats.js';

/** A plain in-memory Storage, as one origin's localStorage. */
class MemStorage implements Storage {
  private m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  key = (i: number) => Array.from(this.m.keys())[i] ?? null;
  getItem = (k: string) => this.m.get(k) ?? null;
  setItem = (k: string, v: string) => void this.m.set(k, String(v));
  removeItem = (k: string) => void this.m.delete(k);
  clear = () => this.m.clear();
  keys = () => Array.from(this.m.keys()).sort();
}

const fixture = (name: string): string =>
  readFileSync(join(import.meta.dirname, 'fixtures', 'storage', name), 'utf8');

const T0 = Date.UTC(2026, 10, 3, 14, 0);
const DAY = 86_400_000;

afterEach(() => {
  setSiteBaseUrl('/');
  localStorage.clear();
  sessionStorage.clear();
});

describe('site scoping', () => {
  it('maps plain keys into a site key space and back', () => {
    expect(scopeKey('ai-agent:run:a', '/ops/')).toBe('ai-agent@/ops/:run:a');
    expect(unscopeKey('ai-agent@/ops/:run:a', '/ops/')).toBe('ai-agent:run:a');
    expect(unscopeKey('ai-agent@/ops/sub/:run:a', '/ops/')).toBeUndefined();
    expect(unscopeKey('ai-agent:run:a', '/ops/')).toBeUndefined();
    expect(scopeKey('other', '/ops/')).toBe('other');
  });

  it('keeps two sites on one origin apart', () => {
    const origin = new MemStorage();
    const ops = createRunStorage(scopedStorage(origin, '/ops/'), { retentionDays: 60 }, () => T0);
    const dev = createRunStorage(scopedStorage(origin, '/dev/'), { retentionDays: 60 }, () => T0);
    const run = JSON.parse(fixture('run.v0.json')) as Run;
    ops.save(run);
    expect(ops.loadAll().map((r) => r.id)).toEqual(['fixture-run']);
    expect(dev.loadAll()).toEqual([]);
    expect(dev.load(run.id)).toBeUndefined();
    expect(origin.keys()).toEqual(['ai-agent@/ops/:run:fixture-run']);
    // Clearing one site leaves the other's data.
    dev.save({ ...run, id: 'dev-run' });
    scopedStorage(origin, '/ops/').clear();
    expect(origin.keys()).toEqual(['ai-agent@/dev/:run:dev-run']);
  });

  it('moves keys from before scoping to the first site that loads, once', () => {
    const origin = new MemStorage();
    origin.setItem('ai-agent:apiKey', 'sk-old');
    origin.setItem('ai-agent:run:r1', '{"id":"r1"}');
    origin.setItem('ai-agent@/ops/:apiKey', 'sk-new'); // already scoped: never overwritten
    origin.setItem('unrelated', 'x');
    expect(migrateLegacyKeys(origin, '/ops/')).toBe(2);
    expect(origin.keys()).toEqual([
      'ai-agent@/ops/:apiKey',
      'ai-agent@/ops/:run:r1',
      LEGACY_CLAIM_KEY,
      'unrelated',
    ]);
    expect(origin.getItem('ai-agent@/ops/:apiKey')).toBe('sk-new');
    // Another site on the origin does not take later strays.
    origin.setItem('ai-agent:actor', 'Ana');
    expect(migrateLegacyKeys(origin, '/dev/')).toBe(0);
    expect(origin.getItem('ai-agent:actor')).toBe('Ana');
    expect(migrateLegacyKeys(origin, '/ops/')).toBe(1);
  });

  it('siteStorage scopes window storage to the configured baseUrl', () => {
    localStorage.setItem('ai-agent:actor', 'Ana'); // from before scoping
    setSiteBaseUrl('ops'); // normalised to /ops/
    const s = siteStorage();
    expect(s?.getItem('ai-agent:actor')).toBe('Ana');
    s?.setItem('ai-agent:model', 'm');
    expect(localStorage.getItem('ai-agent@/ops/:model')).toBe('m');
    expect(localStorage.getItem('ai-agent:actor')).toBeNull();
    expect(siteStorage('session')?.length).toBe(0);
  });

  it('reports other tabs’ changes to this site only, as plain keys', () => {
    setSiteBaseUrl('/ops/');
    const seen: (string | null)[] = [];
    const off = onSiteStorage((k) => seen.push(k));
    for (const key of ['ai-agent@/ops/:run:a', 'ai-agent@/dev/:run:b', null]) {
      window.dispatchEvent(new StorageEvent('storage', { key }));
    }
    off();
    window.dispatchEvent(new StorageEvent('storage', { key: 'ai-agent@/ops/:run:c' }));
    expect(seen).toEqual(['ai-agent:run:a', null]);
  });
});

describe('record versions', () => {
  it('treats a missing v as 0 and never lowers it', () => {
    expect(versionOf({})).toBe(0);
    expect(stamp({}, 1).v).toBe(1);
    expect(stamp({ v: 99 }, 1).v).toBe(99);
  });

  const kinds = [
    {
      kind: 'run',
      prefix: RUN_PREFIX,
      current: RUN_VERSION,
      open(ls: Storage) {
        const s = createRunStorage(ls, { retentionDays: 60 }, () => T0);
        return {
          all: () => s.loadAll().map((r) => r.id),
          edit: (id: string) => s.save(toggleStep(s.load(id)!, 2, T0 + 1)),
        };
      },
    },
    {
      kind: 'incident',
      prefix: INCIDENT_PREFIX,
      current: INCIDENT_VERSION,
      open(ls: Storage) {
        const s = createIncidentStorage(ls);
        return {
          all: () => s.loadAll().map((i) => i.id),
          edit: (id: string) =>
            s.save(addEntry(s.load(id) as Incident, { category: 'note', text: 'later' }, 'Bo')),
        };
      },
    },
    {
      kind: 'chat',
      prefix: CHAT_PREFIX,
      current: CHAT_VERSION,
      open(ls: Storage) {
        const s = createChatStorage(
          { storage: 'local', maxChats: 20, retentionDays: 14 },
          { chats: ls, tab: new MemStorage() },
          () => T0,
        );
        return {
          all: () => s.loadAll().map((c) => c.id),
          edit: (id: string) => s.save({ ...(s.load(id) as Chat), title: 'Renamed' }),
        };
      },
    },
  ];

  for (const { kind, prefix, current, open } of kinds) {
    // Each kind's oldest (v0) and a future version; incidents also their v1 (before strike history) and v2 (before cited pages and note revisions), runs their v1 (before note revisions).
    const files = [
      `${kind}.v0.json`,
      ...(kind === 'incident'
        ? [
            'incident.v1.json',
            'incident.v2.json',
            'incident.v3.json',
            'incident.v3-extended.json',
            'incident.v4.json',
          ]
        : []),
      ...(kind === 'run' ? ['run.v1.json'] : []),
      `${kind}.v99.json`,
    ];
    for (const file of files) {
      it(`loads ${file} with no key deleted and unknown fields kept`, () => {
        const ls = new MemStorage();
        const raw = fixture(file);
        const stored = JSON.parse(raw) as { id: string; v?: number };
        const key = prefix + stored.id;
        ls.setItem(key, raw);
        const s = open(ls);
        expect(s.all()).toEqual([stored.id]);
        expect(ls.keys()).toEqual([key]);

        s.edit(stored.id);
        const saved = JSON.parse(ls.getItem(key)!) as Record<string, unknown>;
        expect(ls.keys()).toEqual([key]);
        expect(saved.v).toBe(Math.max(stored.v ?? 0, current));
        for (const field of Object.keys(stored)) {
          if (field !== 'v') expect(saved).toHaveProperty(field);
        }
        if (file.includes('v99'))
          expect(saved.futureField).toEqual({ addedIn: 99, note: expect.any(String) });
      });
    }

    it(`quarantines an unreadable ${kind} instead of deleting it`, () => {
      const ls = new MemStorage();
      ls.setItem(prefix + 'broken', '{"id": 1, trunc');
      ls.setItem(prefix + 'wrong', '{"id":"wrong"}');
      expect(open(ls).all()).toEqual([]);
      expect(ls.getItem(prefix + 'broken')).toBeNull();
      const q = listQuarantined(ls);
      expect(q.map((r) => [r.key, r.reason, r.raw])).toEqual(
        expect.arrayContaining([
          [prefix + 'broken', 'not JSON', '{"id": 1, trunc'],
          [prefix + 'wrong', 'unexpected shape', '{"id":"wrong"}'],
        ]),
      );
    });
  }

  it('leaves the original in place when the quarantine copy cannot be stored', () => {
    const ls = new MemStorage();
    ls.setItem('ai-agent:run:x', 'garbage');
    ls.setItem = () => {
      throw new Error('QuotaExceededError');
    };
    expect(quarantine(ls, 'ai-agent:run:x', 'not JSON')).toBe(false);
    expect(ls.getItem('ai-agent:run:x')).toBe('garbage');
  });
});

describe('incident v3 fixtures, plain and with the plan D fields (S0)', () => {
  const load = (file: string) => {
    const raw = fixture(file);
    const stored = JSON.parse(raw) as Incident;
    const ls = new MemStorage();
    const s = createIncidentStorage(ls);
    ls.setItem(INCIDENT_PREFIX + stored.id, raw);
    return { stored, ls, s };
  };

  it('a v3 record is saved with every field intact', () => {
    const { stored, ls, s } = load('incident.v3.json');
    expect(stored.v).toBe(3);
    const inc = s.load(stored.id)!;
    // Loading migrates it (plan D1): nothing confirmed the default times, so they move to unconfirmed.
    expect(inc).toEqual(migrateIncidentV4(stored));
    expect(inc.milestones).toEqual({ declared: stored.milestones.declared });
    expect(inc.unconfirmedMilestones).toEqual({
      impactStart: stored.milestones.impactStart,
      detected: stored.milestones.detected,
    });
    s.save(inc);
    const saved = JSON.parse(ls.getItem(INCIDENT_PREFIX + stored.id)!) as Incident;
    expect(saved.v).toBe(INCIDENT_VERSION);
    const { v: _a, ...before } = migrateIncidentV4(stored);
    const { v: _b, ...after } = saved;
    expect(after).toEqual(before);
    expect(saved.entries).toEqual(stored.entries); // no entry is changed or lost
    expect(saved.entries.some((e) => e.citedUrls && e.indexVersion)).toBe(true);
    expect(saved.pages?.[0]?.revision).toBeDefined();
  });

  it('a v3 record with every plan D field set survives a load and a save', () => {
    const { stored, ls, s } = load('incident.v3-extended.json');
    expect(stored.v).toBe(3);
    expect(stored.itsm?.change).toHaveLength(2);
    expect(stored.previousClosures).toHaveLength(1);
    expect(stored.unconfirmedMilestones).toBeDefined();
    expect(stored.review.signoffOverride).toBeDefined();
    expect(stored.actions.some((a) => a.removedAt)).toBe(true);
    expect(stored.entries.some((e) => e.change)).toBe(true);
    expect(stored.entries.every((e) => typeof e.utcOffsetMinutes === 'number')).toBe(true);
    s.save(s.load(stored.id)!);
    expect(JSON.parse(ls.getItem(INCIDENT_PREFIX + stored.id)!)).toEqual({ ...stored, v: 4 });
  });

  it('a v4 record with every field set loads unchanged and saves back identical', () => {
    const { stored, ls, s } = load('incident.v4.json');
    expect(stored.v).toBe(4);
    expect(stored.unconfirmedMilestones).toBeDefined();
    expect(stored.milestones.impactStart && stored.milestones.detected).toBeTruthy();
    expect(s.load(stored.id)).toEqual(stored);
    s.save(s.load(stored.id)!);
    expect(JSON.parse(ls.getItem(INCIDENT_PREFIX + stored.id)!)).toEqual(stored);
  });

  it('a v3 time confirmed by an unstruck entry survives the load; a struck one does not', () => {
    const v3 = JSON.parse(fixture('incident.v3.json')) as Incident;
    const at = v3.milestones.impactStart!;
    const entry = (struck: boolean) => ({
      id: 'sys-ms',
      at,
      recordedAt: at,
      actor: 'Ana',
      category: 'detection' as const,
      source: 'system' as const,
      text: `Impact started at ${utcStamp(at)}.`,
      ...(struck ? { struck: { at, actor: 'Bo' } } : {}),
    });
    for (const struck of [false, true]) {
      const ls = new MemStorage();
      ls.setItem(
        INCIDENT_PREFIX + v3.id,
        JSON.stringify({ ...v3, entries: [...v3.entries, entry(struck)] }),
      );
      const inc = createIncidentStorage(ls).load(v3.id)!;
      expect(inc.milestones.impactStart).toBe(struck ? undefined : at);
      expect(inc.unconfirmedMilestones?.impactStart).toBe(struck ? at : undefined);
      expect(inc.unconfirmedMilestones?.detected).toBe(v3.milestones.detected);
    }
  });

  it('a stored 0 counts as unset and is not kept', () => {
    const v3 = JSON.parse(fixture('incident.v3.json')) as Incident;
    const ls = new MemStorage();
    ls.setItem(
      INCIDENT_PREFIX + v3.id,
      JSON.stringify({ ...v3, milestones: { ...v3.milestones, impactStart: 0, detected: 0 } }),
    );
    const inc = createIncidentStorage(ls).load(v3.id)!;
    expect(inc.milestones).toEqual({ declared: v3.milestones.declared });
    expect(inc.unconfirmedMilestones).toBeUndefined();
  });

  it('a record taken from a site backup (raw, unmigrated) migrates the same way as a load', () => {
    // There is no restore path yet: a backup is read-only. Whatever restores one must call migrateIncidentV4.
    const v3 = JSON.parse(fixture('incident.v3.json')) as Incident;
    const ls = new MemStorage();
    ls.setItem(INCIDENT_PREFIX + v3.id, JSON.stringify(v3));
    expect(migrateIncidentV4(v3)).toEqual(createIncidentStorage(ls).load(v3.id));
  });
});

describe('incident v3 fields (QA)', () => {
  it('keeps citedUrls, indexVersion, page pins and annotation revisions through a save and a load', () => {
    const rev = { commit: 'a1b2c3d', lastUpdatedAt: '2026-12-01T10:00:00.000Z' };
    const base = JSON.parse(fixture('incident.v2.json')) as Incident;
    const entries: Incident['entries'] = [
      ...base.entries,
      {
        id: 'agent-1',
        at: T0,
        recordedAt: T0,
        actor: 'Ana',
        category: 'note',
        source: 'agent',
        text: 'Q: how do I restart vpxd?',
        detail: 'Run service-control.',
        citedUrls: ['/docs/p/restart', '/docs/p/check#verify'],
        indexVersion: 'abc123def456',
        persona: { id: 'ops', name: 'Ops' },
      },
      {
        id: 'note-1',
        at: T0,
        recordedAt: T0,
        actor: 'Ana',
        category: 'note',
        source: 'human',
        text: 'Cmdlet renamed',
        annotation: {
          kind: 'improvement',
          pageUrl: '/docs/p/check',
          pageTitle: 'Check',
          anchor: { headingId: 'verify', blockIndex: 2 },
          stepN: 1,
          revision: rev,
        },
      },
    ];
    const pages = [
      {
        url: '/docs/p',
        title: 'P',
        kind: 'procedure' as const,
        pinnedAt: T0,
        pinnedBy: 'Ana',
        revision: rev,
      },
    ];
    const inc: Incident = { ...base, id: 'v3-record', v: INCIDENT_VERSION, entries, pages };
    const ls = new MemStorage();
    const s = createIncidentStorage(ls);
    expect(s.save(inc)).toBe(true);
    const back = s.load('v3-record')!;
    expect(back.v).toBe(INCIDENT_VERSION);
    expect(back.entries).toEqual(entries);
    expect(back.pages).toEqual(pages);
    // Written back to storage as JSON: the same, field for field.
    const raw = JSON.parse(ls.getItem(INCIDENT_PREFIX + 'v3-record')!) as Incident;
    expect(raw.entries).toEqual(entries);
    expect(raw.pages).toEqual(pages);
  });
});

describe('retention', () => {
  const run = (id: string, extra: Partial<Run> = {}): Run => ({
    ...(JSON.parse(fixture('run.v0.json')) as Run),
    id,
    workItemId: undefined,
    ...extra,
  });

  it('expires plain runs but keeps a change-tagged run until it is exported after its last change', () => {
    const ls = new MemStorage();
    const exported = new Set<string>();
    const now = T0 + 90 * DAY;
    const s = createRunStorage(
      ls,
      { retentionDays: 60, isExported: (r) => exported.has(r.id) },
      () => now,
    );
    const plain = run('plain');
    const tagged = run('tagged', { workItemId: 42 });
    const change = { ...run('change'), change: { ticket: 'CHG-1' } } as Run;
    const fresh = run('fresh', { updatedAt: now });
    for (const r of [plain, tagged, change, fresh]) s.save(r);

    expect(
      s
        .loadAll()
        .map((r) => r.id)
        .sort(),
    ).toEqual(['change', 'fresh', 'tagged']);
    exported.add('tagged');
    expect(
      s
        .loadAll()
        .map((r) => r.id)
        .sort(),
    ).toEqual(['change', 'fresh']);
  });
});
