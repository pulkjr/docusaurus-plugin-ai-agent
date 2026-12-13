import { describe, expect, it } from 'vitest';
import { firstTime } from '../src/client/milestoneAlerts.js';
import type { MilestoneDue } from '../src/client/milestoneRules.js';

const due = (dueAt: number): MilestoneDue => ({
  ruleId: 'status-update',
  label: 'Status update',
  n: 1,
  dueAt,
  state: 'overdue',
});

function memoryStore(full = false): Storage {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => {
      if (full) throw new Error('QuotaExceededError');
      m.set(k, v);
    },
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
    key: () => null,
    get length() {
      return m.size;
    },
  };
}

describe('firstTime', () => {
  it('fires once per occurrence and state', () => {
    const s = memoryStore();
    expect(firstTime('inc-a', due(1), s)).toBe(true);
    expect(firstTime('inc-a', due(1), s)).toBe(false);
    expect(firstTime('inc-a', due(2), s)).toBe(true);
  });

  it('fires once even when storage is full', () => {
    const s = memoryStore(true);
    expect(firstTime('inc-b', due(1), s)).toBe(true);
    for (let i = 0; i < 5; i++) expect(firstTime('inc-b', due(1), s)).toBe(false);
  });

  it('does not fire what another tab already fired', () => {
    const s = memoryStore();
    s.setItem('ai-agent:milestoneFired', JSON.stringify(['inc-c:status-update:1:overdue']));
    expect(firstTime('inc-c', due(1), s)).toBe(false);
  });
});
