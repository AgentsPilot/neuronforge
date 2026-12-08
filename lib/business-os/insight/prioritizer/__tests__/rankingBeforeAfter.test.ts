/**
 * The same history ranks the same before and after the one-reader change,
 * except where the old row limit or the old snooze rule made the difference
 * (learning loop Phase A, slice 1; A0.1 acceptance, risk R-4).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * HOW
 *
 * `OLD` below is a frozen copy of the deleted `InsightPrioritizer.loadOwnerHistory`
 * tally (newest 100 rows, no window, `snoozed` kept outside the dismiss rate)
 * and of the preference formula as it stood. `NEW` is the real path: the rows
 * the repository would return for the 90-day window, through `learnAttention`,
 * `ownerHistoryFromLearned` and the live `calculatePreferenceScore`.
 *
 * Every detector in the two shared fixtures is compared. The test fails if any
 * detector differs that is NOT in `EXPECTED_DIFFERENCES`, or if a listed one
 * stops differing, so the list is the honest record QA copies into the report.
 *
 * | Detector              | Cause                                                         |
 * |-----------------------|---------------------------------------------------------------|
 * | `sales_stalled`       | snooze rule: snoozes now count as dismissals (A0-R4, A1-R1)   |
 * | `ret_lapsed`          | `.limit(100)`: its rows sat below the newest 100 and were lost |
 * | `crm_cold_leads`      | window: rows older than 90 days, inside the old newest-100    |
 *
 * The third is the time window that REPLACES the row limit (A0-R5), so it is
 * the same cause seen from the other side: the old limit kept stale rows on a
 * quiet account and dropped recent ones on a busy one.
 *
 * Outcome verdicts are deliberately absent from this fixture: they are a new
 * term (R-6), tested in `outcomeVerdicts.test.ts`, not a difference in reading.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const mockLogger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
jest.mock('@/lib/logger', () => ({ createLogger: () => mockLogger }));
jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

import { InsightPrioritizer, ownerHistoryFromLearned } from '../InsightPrioritizer';
import { learnAttention, ATTENTION_WINDOW_DAYS } from '../../learn/attention';
import type { LearnedFace } from '../../learn/types';
import type { OwnerReactionRow } from '@/lib/repositories/types';

const NOW = new Date('2026-12-07T12:00:00.000Z');
const DAY = 86_400_000;

// ── the shared fixture ──────────────────────────────────────────────────────

let tick = 0;
/** A row `daysAgo` days old; `tick` keeps created_at unique and ordered. */
function at(detector_id: string, action: string, daysAgo: number): OwnerReactionRow {
  tick += 1;
  return {
    detector_id,
    action,
    created_at: new Date(NOW.getTime() - daysAgo * DAY - tick * 1000).toISOString(),
  };
}

function times(n: number, make: () => OwnerReactionRow): OwnerReactionRow[] {
  return Array.from({ length: n }, make);
}

/*
 * Two accounts, because the two sides of the old limit cannot both show on one:
 * the newest-100 cut always drops the OLDEST rows first.
 */

/** A busy account: more than 100 rows, so the old limit dropped real ones. */
const BUSY: OwnerReactionRow[] = [
  /* Recent and ordinary: must read identically. */
  ...times(2, () => at('cash_ar_overdue', 'acted', 1)),
  ...times(3, () => at('cash_ar_overdue', 'viewed', 1)),
  ...times(6, () => at('conv_pipeline_stuck', 'automated', 2)),
  ...times(5, () => at('conv_pipeline_stuck', 'viewed', 2)),
  ...times(1, () => at('cash_work_unbilled', 'dismissed', 3)),
  ...times(4, () => at('cash_work_unbilled', 'viewed', 3)),

  /* Snoozed: the old reader kept snoozes out of the dismiss rate. */
  ...times(4, () => at('sales_stalled', 'viewed', 4)),
  ...times(2, () => at('sales_stalled', 'snoozed', 4)),

  /* A busy recent stretch that pushes older rows below the newest 100. The old
     reader kept 73 of these 80 and the new one keeps all 80; the score is a
     RATE, so both read the same. */
  ...times(80, () => at('ops_noisy', 'viewed', 10)),

  /* Within 90 days, but below the newest 100: the old limit lost them. */
  ...times(3, () => at('ret_lapsed', 'dismissed', 40)),
  ...times(1, () => at('ret_lapsed', 'viewed', 40)),
];

/** A quiet account: under 100 rows, so the old reader kept even stale ones. */
const QUIET: OwnerReactionRow[] = [
  ...times(2, () => at('cash_ar_overdue', 'acted', 1)),
  ...times(3, () => at('cash_ar_overdue', 'viewed', 1)),
  /* Four months old: inside the old newest-100, outside the 90-day window. */
  ...times(2, () => at('crm_cold_leads', 'acted', 120)),
];

const EXPECTED_DIFFERENCES: Record<'BUSY' | 'QUIET', string[]> = {
  BUSY: ['ret_lapsed', 'sales_stalled'],
  QUIET: ['crm_cold_leads'],
};

// ── OLD: a frozen copy of the deleted reader and the formula as it stood ────

type OldCounts = { acted: number; dismissed: number; snoozed: number; automated: number; viewed: number };

function oldHistory(rows: OwnerReactionRow[]): Map<string, OldCounts> {
  const newest100 = [...rows].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 100);
  const map = new Map<string, OldCounts>();
  for (const row of newest100) {
    if (!row.detector_id) continue;
    const current = map.get(row.detector_id) || { acted: 0, dismissed: 0, snoozed: 0, automated: 0, viewed: 0 };
    if (row.action === 'acted') current.acted++;
    else if (row.action === 'dismissed') current.dismissed++;
    else if (row.action === 'snoozed') current.snoozed++;
    else if (row.action === 'automated') current.automated++;
    else if (row.action === 'viewed') current.viewed++;
    map.set(row.detector_id, current);
  }
  return map;
}

function oldPreference(actions: OldCounts | undefined): number {
  if (!actions) return 0.5;
  const engaged = actions.acted + actions.automated;
  const left = Math.max(0, actions.viewed - engaged - actions.dismissed - actions.snoozed);
  const total = engaged + actions.dismissed + actions.snoozed + left;
  if (total === 0) return 0.5;
  const score =
    0.5 + (engaged / total) * 0.5 - (actions.dismissed / total) * 0.3 - (left / total) * 0.15;
  return Math.max(0.2, Math.min(1, score));
}

// ── NEW: the real path ──────────────────────────────────────────────────────

async function newLearned(rows: OwnerReactionRow[]): Promise<LearnedFace> {
  const since = new Date(NOW.getTime() - ATTENTION_WINDOW_DAYS * DAY);
  /* What `OwnerReactionRepository.listSince` returns for the window. */
  const windowed = rows
    .filter(r => r.created_at >= since.toISOString())
    .sort((a, b) => b.created_at.localeCompare(a.created_at));

  const attention = await learnAttention({} as never, 'u1', NOW, {
    reactions: { listSince: async () => ({ data: windowed, error: null }) },
    measurements: { verdictCountsSince: async () => new Map() },
  });

  return { attention, onboarding: undefined } as unknown as LearnedFace;
}

function newPreference(detectorId: string, learned: LearnedFace): number {
  const prioritizer = new InsightPrioritizer({} as never);
  return (
    prioritizer as unknown as {
      calculatePreferenceScore: (id: string, h: ReturnType<typeof ownerHistoryFromLearned>) => number;
    }
  ).calculatePreferenceScore(detectorId, ownerHistoryFromLearned(learned, null));
}

// ── the comparison ──────────────────────────────────────────────────────────

async function differences(rows: OwnerReactionRow[]): Promise<string[]> {
  const learned = await newLearned(rows);
  const old = oldHistory(rows);
  const detectors = [...new Set(rows.map(r => r.detector_id!))].sort();

  return detectors.filter(
    id => Math.abs(oldPreference(old.get(id)) - newPreference(id, learned)) > 1e-9
  );
}

describe('before and after, on shared histories', () => {
  it('the busy fixture really does exceed the old limit, and the quiet one does not', () => {
    expect(BUSY.length).toBeGreaterThan(100);
    expect(QUIET.length).toBeLessThan(100);
  });

  it('busy account: differs only where the old limit or the snooze rule explains it', async () => {
    expect(await differences(BUSY)).toEqual(EXPECTED_DIFFERENCES.BUSY);
  });

  it('quiet account: differs only where the window replacing the limit explains it', async () => {
    expect(await differences(QUIET)).toEqual(EXPECTED_DIFFERENCES.QUIET);
  });

  it('reads the unaffected detectors identically', async () => {
    const learned = await newLearned(BUSY);
    const old = oldHistory(BUSY);

    for (const id of ['cash_ar_overdue', 'conv_pipeline_stuck', 'cash_work_unbilled', 'ops_noisy']) {
      expect({ id, score: newPreference(id, learned) }).toEqual({ id, score: oldPreference(old.get(id)) });
    }
  });

  it('each listed difference has the cause the table gives', async () => {
    const busy = await newLearned(BUSY);
    const busyOld = oldHistory(BUSY);

    /* Snooze rule: the same rows in both, but the snoozes now dismiss. */
    expect(busyOld.get('sales_stalled')!.snoozed).toBe(2);
    expect(newPreference('sales_stalled', busy)).toBeLessThan(
      oldPreference(busyOld.get('sales_stalled'))
    );

    /* Limit: the old reader never saw these rows at all. */
    expect(busyOld.has('ret_lapsed')).toBe(false);
    expect(newPreference('ret_lapsed', busy)).toBeLessThan(0.5);

    /* Window: the old reader saw rows from four months ago; the new one does not. */
    const quiet = await newLearned(QUIET);
    const quietOld = oldHistory(QUIET);
    expect(quietOld.has('crm_cold_leads')).toBe(true);
    expect(newPreference('crm_cold_leads', quiet)).toBe(0.5);
  });
});
