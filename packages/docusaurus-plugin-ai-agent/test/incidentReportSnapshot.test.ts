/** Plan D3 + D7 (slice S1): how the after-action report renders the audit parts. */
import { afterEach, describe, expect, it } from 'vitest';
import {
  addAction,
  addEntry,
  closeIncident,
  createIncident,
  removeAction,
  reopenIncident,
  setFields,
  setMilestone,
  setSeverity,
  strikeEntry,
  type Incident,
} from '../src/client/incident.js';
import { reportMarkdown } from '../src/client/incidentReport.js';

const T0 = Date.UTC(2026, 11, 12, 14, 0, 0);
const MIN = 60_000;
const SEC = 1000;
const ORIGINAL_TZ = process.env.TZ;
afterEach(() => {
  if (ORIGINAL_TZ === undefined) delete process.env.TZ;
  else process.env.TZ = ORIGINAL_TZ;
});

/** A fixed record: everything is given an explicit time, so nothing depends on the clock. */
function record(): Incident {
  let inc = createIncident(
    { title: 'vCenter outage', severity: 'SEV3', services: 'vc01', at: T0 },
    'Ana',
    T0,
  );
  inc = addEntry(
    inc,
    { category: 'triage', text: 'vpxd stopped on vc01' },
    'Ana',
    T0 + 5 * MIN + 7 * SEC,
  );
  // Backfilled: it happened at 14:02:30 and was written down at 14:20:11.
  inc = addEntry(
    inc,
    {
      category: 'detection',
      text: 'Alert fired for datastore latency',
      at: T0 + 2 * MIN + 30 * SEC,
    },
    'Bo',
    T0 + 20 * MIN + 11 * SEC,
  );
  // Backfilled across midnight: the recorded date is shown too.
  inc = addEntry(
    inc,
    { category: 'note', text: 'Vendor call held on the bridge', at: T0 + 9 * MIN },
    'Bo',
    T0 + 12 * 60 * MIN + 4 * SEC,
  );
  inc = addEntry(inc, { category: 'note', text: 'Restarted the wrong host' }, 'Cy', T0 + 8 * MIN);
  const wrong = inc.entries.at(-1)!;
  inc = strikeEntry(inc, wrong.id, 'Ana', T0 + 9 * MIN + 15 * SEC, 'It was vc02, not vc01');
  inc = setSeverity(inc, 'SEV2', 'Ana', T0 + 10 * MIN);
  inc = setFields(inc, { services: 'vc01, vc02' }, T0 + 11 * MIN, 'Ana');
  inc = setMilestone(inc, 'resolved', T0 + 30 * MIN, 'Ana', T0 + 30 * MIN);
  inc = addAction(
    inc,
    { text: 'Add vpxd memory alert', owner: 'Bo', due: '2027-01-15', priority: 'P1' },
    T0 + 31 * MIN,
  );
  inc = addAction(
    inc,
    { text: 'Rewrite the runbook', owner: 'Cy', due: '2027-02-01' },
    T0 + 32 * MIN,
  );
  inc = removeAction(inc, inc.actions[1]!.id, 'Ana', T0 + 33 * MIN);
  inc = closeIncident(inc, 'Ana', T0 + 40 * MIN, { kind: 'external', externalRef: 'PIR-12' });
  inc = reopenIncident(inc, 'Bo', T0 + 50 * MIN);
  inc = closeIncident(inc, 'Bo', T0 + 60 * MIN, { kind: 'external', externalRef: 'PIR-12' });
  // A restored entry shows in the appendix too.
  return inc;
}

describe('after-action report rendering', () => {
  it('matches the snapshot', () => {
    process.env.TZ = 'UTC';
    expect(reportMarkdown(record(), T0 + 2 * 60 * MIN)).toMatchSnapshot();
  });

  it('does not depend on the time zone of the machine', () => {
    process.env.TZ = 'UTC';
    const utc = reportMarkdown(record(), T0 + 2 * 60 * MIN);
    process.env.TZ = 'Asia/Kolkata';
    expect(reportMarkdown(record(), T0 + 2 * 60 * MIN)).toBe(utc);
  });

  it('shows seconds, the actor of system entries, and the recorded time of backfilled rows', () => {
    const md = reportMarkdown(record(), T0 + 2 * 60 * MIN);
    expect(md).toContain('| 14:05:07Z | Triage | Ana | vpxd stopped on vc01 |');
    expect(md).toContain('| 14:02:30Z † recorded 14:20:11Z | Detection | Bo |');
    expect(md).toContain('| 14:09:00Z † recorded 2026-12-13 02:00:04Z | Note | Bo |');
    expect(md).toContain('SEV changed from SEV3 to SEV2 by Ana');
    expect(md).toContain('| system (Ana) |');
    // Under the 5-minute threshold a row is not marked.
    expect(md).not.toContain('14:05:07Z †');
  });

  it('lists struck entries, removed actions and previous closures', () => {
    const md = reportMarkdown(record(), T0 + 2 * 60 * MIN);
    expect(md).toContain('## Appendix: struck entries');
    expect(md).toContain('Struck by Ana at 2026-12-12 14:09:15Z: It was vc02, not vc01');
    expect(md).not.toContain('| Restarted the wrong host |  '); // struck rows are not in the timeline
    expect(md).toContain('## Previous closures');
    expect(md).toContain('| Rewrite the runbook | Ana | 2026-12-12 14:33:00Z |');
    expect(md).not.toContain('☐ | Rewrite the runbook');
  });
});
