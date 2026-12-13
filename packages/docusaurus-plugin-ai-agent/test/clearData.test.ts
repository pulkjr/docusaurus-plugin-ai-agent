// @vitest-environment jsdom
/** Plan A2 / D3: "Clear all AI data" clears this site only, and the backup before it. */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  BACKUP_SCHEMA,
  LEGACY_CLAIM_KEY,
  clearSiteData,
  siteBackup,
  siteOwnedKeys,
} from '../src/client/siteStorage.js';
import { maskDeep } from '../src/client/redact.js';

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

function seed() {
  localStorage.setItem('ai-agent@/ops/:apiKey', 'sk-ops');
  localStorage.setItem('ai-agent@/ops/:incident:1', JSON.stringify({ v: 1, title: 'Outage' }));
  localStorage.setItem('ai-agent@/ops/:quarantine:run:x@1', '{"v":1,"raw":"not json"}');
  localStorage.setItem('ai-agent@/dev/:apiKey', 'sk-dev');
  localStorage.setItem('ai-agent@/dev/:incident:9', '{}');
  localStorage.setItem('theme', 'dark');
  sessionStorage.setItem('ai-agent@/ops/:chat:active', 'c1');
}

describe('clearSiteData', () => {
  it('removes this site’s keys only', () => {
    seed();
    expect(clearSiteData(localStorage, '/ops/')).toBe(3);
    expect(clearSiteData(sessionStorage, '/ops/')).toBe(1);
    const left = Object.keys(localStorage).sort();
    expect(left).toEqual(['ai-agent@/dev/:apiKey', 'ai-agent@/dev/:incident:9', 'theme']);
    expect(sessionStorage.length).toBe(0);
  });

  it('removes un-prefixed legacy keys only when this site holds the claim', () => {
    localStorage.setItem('ai-agent:actor', 'Ana');
    localStorage.setItem(LEGACY_CLAIM_KEY, '/dev/');
    expect(clearSiteData(localStorage, '/ops/')).toBe(0);
    expect(localStorage.getItem('ai-agent:actor')).toBe('Ana');
    localStorage.setItem(LEGACY_CLAIM_KEY, '/ops/');
    expect(clearSiteData(localStorage, '/ops/')).toBe(1);
    expect(localStorage.getItem('ai-agent:actor')).toBeNull();
    // The claim itself stays, so another site never adopts keys that reappear.
    expect(localStorage.getItem(LEGACY_CLAIM_KEY)).toBe('/ops/');
  });

  it('leaves no key of this site behind', () => {
    seed();
    clearSiteData(localStorage, '/ops/');
    expect(siteOwnedKeys(localStorage, '/ops/')).toEqual([]);
  });
});

describe('siteBackup', () => {
  it('holds every record of this site, parsed, without the API key', () => {
    seed();
    const b = siteBackup(
      localStorage,
      sessionStorage,
      'https://docs/ops/',
      '/ops/',
      Date.UTC(2026, 0, 1),
    );
    expect(b.schema).toBe(BACKUP_SCHEMA);
    expect(b.exportedAt).toBe('2026-01-01T00:00:00.000Z');
    expect(Object.keys(b.local).sort()).toEqual([
      'ai-agent:incident:1',
      'ai-agent:quarantine:run:x@1',
    ]);
    expect(b.local['ai-agent:incident:1']).toEqual({ v: 1, title: 'Outage' });
    expect(b.session).toEqual({ 'ai-agent:chat:active': 'c1' });
    expect(JSON.stringify(b)).not.toContain('sk-ops');
    expect(JSON.stringify(b)).not.toContain('sk-dev');
  });

  it('is masked like every other export when downloaded', () => {
    localStorage.setItem('ai-agent@/:incident:1', JSON.stringify({ text: 'password=Hunter2!' }));
    const out = JSON.stringify(maskDeep(siteBackup(localStorage, undefined, 'https://d/', '/')));
    expect(out).toContain('password=****');
    expect(out).not.toContain('Hunter2!');
  });
});
