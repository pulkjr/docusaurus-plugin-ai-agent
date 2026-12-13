// @vitest-environment jsdom
/** Plan A4: persistent storage and the SEV1/SEV2 export reminder. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  checkPersistence,
  lastIncidentExport,
  markIncidentExported,
  nextExportReminder,
  nextExportReminderFor,
  requestPersistentStorage,
  resetDurability,
  snoozeExportReminder,
} from '../src/client/durability.js';

const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 1, 9, 0);

beforeEach(() => {
  resetDurability();
  localStorage.clear();
});

const nav = (persisted: boolean, grant: boolean) =>
  ({
    storage: { persisted: vi.fn(async () => persisted), persist: vi.fn(async () => grant) },
  }) as unknown as Navigator & { storage: { persist: ReturnType<typeof vi.fn> } };

describe('requestPersistentStorage', () => {
  it('asks once per page load', async () => {
    const n = nav(false, true);
    expect(await requestPersistentStorage(n)).toBe('persistent');
    expect(await requestPersistentStorage(n)).toBe('persistent');
    expect(n.storage.persist).toHaveBeenCalledTimes(1);
  });
  it('does not ask when already persistent, and reports a refusal', async () => {
    const yes = nav(true, false);
    expect(await requestPersistentStorage(yes)).toBe('persistent');
    expect(yes.storage.persist).not.toHaveBeenCalled();
    resetDurability();
    expect(await requestPersistentStorage(nav(false, false))).toBe('best-effort');
  });
  it('copes with browsers without the API', async () => {
    expect(await requestPersistentStorage({} as Navigator)).toBe('unsupported');
    expect(await checkPersistence(undefined)).toBe('unsupported');
  });
});

describe('export reminder', () => {
  const sev1 = { id: 'i1', severity: 'SEV1' as const, createdAt: T0 };

  it('is due every N minutes from the declaration, the last download or the last snooze', () => {
    expect(nextExportReminder(sev1, 30)).toBe(T0 + 30 * MIN);
    expect(nextExportReminder(sev1, 30, { exportedAt: T0 + 40 * MIN })).toBe(T0 + 70 * MIN);
    expect(
      nextExportReminder(sev1, 30, { exportedAt: T0 + 40 * MIN, snoozedAt: T0 + 50 * MIN }),
    ).toBe(T0 + 80 * MIN);
  });

  it('is only for open SEV1/SEV2 incidents, and can be turned off', () => {
    expect(nextExportReminder({ ...sev1, severity: 'SEV2' }, 30)).not.toBeNull();
    expect(nextExportReminder({ ...sev1, severity: 'SEV3' }, 30)).toBeNull();
    expect(nextExportReminder({ ...sev1, closedAt: T0 + 1 }, 30)).toBeNull();
    expect(nextExportReminder(sev1, 0)).toBeNull();
  });

  it('reads the stored download and snooze times for this site', () => {
    markIncidentExported('i1', T0 + 10 * MIN);
    expect(lastIncidentExport('i1')).toBe(T0 + 10 * MIN);
    expect(localStorage.getItem('ai-agent@/:incidentExportedAt:i1')).toBe(String(T0 + 10 * MIN));
    expect(nextExportReminderFor(sev1, 30)).toBe(T0 + 40 * MIN);
    snoozeExportReminder('i1', T0 + 45 * MIN);
    expect(nextExportReminderFor(sev1, 30)).toBe(T0 + 75 * MIN);
  });
});
