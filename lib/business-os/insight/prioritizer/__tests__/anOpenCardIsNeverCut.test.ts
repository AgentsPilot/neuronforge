/**
 * A card already on screen is refreshed even when it falls below the cut.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS CAUGHT, AND IT WAS FOUND BY AN OWNER LOOKING AT THEIR OWN DASHBOARD
 *
 * The detection cron asks for the top 10 and stores what it gets. On the
 * reporting account, 2026-12-04, there were TWELVE detections — and the two
 * below the line were `cash_ar_aging` and `cash_revenue_at_risk`, both of them
 * covered by the owner's own chaser and therefore demoted by the coverage
 * multiplier this class applies.
 *
 * Their cards stayed open and stopped being refreshed. The aging card read "1
 * invoice" while its detector was reporting three, and neither card could ever
 * gain the `process_parameters.coverage` split — the chaser-window line, the
 * whole point of the feature — because that is attached to a detection on its
 * way to being STORED. A detection that is cut is never stored.
 *
 * So the multiplier had changed EXISTENCE rather than rank, which is the one
 * thing `gaps/coverage.ts` forbids: "the answer is not to hide a gap because an
 * agent exists." Demoting covered work is right; freezing its card is not.
 *
 * `count` answers "how many cards should this business be shown". The cron uses
 * the same call to decide what to WRITE. Those are different questions, and a
 * stale card is worse than a demoted one: the owner reads a figure that is no
 * longer true and has no way to tell.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { InsightPrioritizer } from '../InsightPrioritizer';
import type { DetectionResult } from '../../detectors/types';

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

const USER = '08456106-aa50-4810-b12c-7ca84102da31';

/**
 * A client that answers the open-card read and nothing else.
 *
 * `insights` is asked twice by this class for different reasons — the cooldown
 * check and the new open-card check — and both land here. Returning the same
 * rows to both is harmless: the cooldown path reads `status`/`detected_at`,
 * which these rows do not carry, and `mayRaiseAgain` treats a row with no
 * stamp as no evidence of a recent finding.
 */
function clientWithOpenCards(detectorIds: string[]) {
  return {
    from: () => {
      const chain: Record<string, unknown> = {
        then: (resolve: (v: { data: unknown[]; error: null }) => unknown) =>
          resolve({ data: detectorIds.map(detector_id => ({ detector_id })), error: null }),
      };
      for (const m of ['select', 'eq', 'in', 'gte', 'lte', 'order', 'limit']) chain[m] = () => chain;
      return chain;
    },
  };
}

/** A client whose every read fails, for the fail-direction case. */
function brokenClient() {
  return {
    from: () => {
      const chain: Record<string, unknown> = {
        then: (resolve: (v: { data: null; error: Error }) => unknown) =>
          resolve({ data: null, error: new Error('unreadable') }),
      };
      for (const m of ['select', 'eq', 'in', 'gte', 'lte', 'order', 'limit']) chain[m] = () => chain;
      return chain;
    },
  };
}

const detection = (detectorId: string, severity = 'high'): DetectionResult =>
  ({
    detectorId,
    category: 'cash_flow',
    severity,
    detectedAt: new Date(),
    affectedCount: 4,
    estimatedImpactUsd: 600,
    cooldownHours: 24,
  }) as unknown as DetectionResult;

/** Twelve findings, as the reporting account had. */
const TWELVE = [
  'cash_ar_overdue', 'sales_stalled', 'ops_utilization_low', 'crm_cold_leads',
  'conv_pipeline_stuck', 'cash_work_unbilled', 'cash_cancelled_unrefunded',
  'cash_income_drop', 'ret_reschedule_churn', 'conv_no_next_step',
  'cash_ar_aging', 'cash_revenue_at_risk',
].map(id => detection(id));

describe('the cut at ten', () => {
  it('still returns only ten when nothing is open', async () => {
    const prioritizer = new InsightPrioritizer(clientWithOpenCards([]) as never);
    const top = await prioritizer.getTopInsights(USER, TWELVE, 10);

    expect(top).toHaveLength(10);
  });

  it('keeps a demoted finding whose card is open, so it is refreshed', async () => {
    /*
     * THE LIVE CASE. Both are covered, so both are demoted; both have open
     * cards, so both must still be written.
     */
    const covered = new Set(['cash_ar_aging', 'cash_revenue_at_risk']);
    const prioritizer = new InsightPrioritizer(
      clientWithOpenCards(['cash_ar_aging', 'cash_revenue_at_risk']) as never
    );

    const stored = await prioritizer.getTopInsights(USER, TWELVE, 10, covered);
    const ids = stored.map(p => p.detection.detectorId);

    expect(ids).toContain('cash_ar_aging');
    expect(ids).toContain('cash_revenue_at_risk');
    expect(stored.length).toBeGreaterThan(10);
  });

  it('appends them rather than promoting them', async () => {
    /* Being stale is not a reason to rank higher. The first ten are unchanged. */
    const covered = new Set(['cash_ar_aging']);
    const withOpen = new InsightPrioritizer(clientWithOpenCards(['cash_ar_aging']) as never);
    const withoutOpen = new InsightPrioritizer(clientWithOpenCards([]) as never);

    const kept = await withOpen.getTopInsights(USER, TWELVE, 10, covered);
    const plain = await withoutOpen.getTopInsights(USER, TWELVE, 10, covered);

    expect(kept.slice(0, 10).map(p => p.detection.detectorId)).toEqual(
      plain.map(p => p.detection.detectorId)
    );
    expect(kept[kept.length - 1].detection.detectorId).toBe('cash_ar_aging');
  });

  it('does not duplicate a finding that was already in the top ten', async () => {
    const prioritizer = new InsightPrioritizer(
      clientWithOpenCards(TWELVE.map(d => d.detectorId)) as never
    );

    const stored = await prioritizer.getTopInsights(USER, TWELVE, 10);
    const ids = stored.map(p => p.detection.detectorId);

    expect(new Set(ids).size).toBe(ids.length);
  });

  it('falls back to the plain cut when the open-card read fails', async () => {
    /*
     * An unreadable read must not silently widen what gets written. The next
     * run tries again; the same direction every other read in this module
     * takes when it cannot see.
     */
    const prioritizer = new InsightPrioritizer(brokenClient() as never);
    const stored = await prioritizer.getTopInsights(USER, TWELVE, 10);

    expect(stored).toHaveLength(10);
  });

  it('does nothing when there is no cut to make', async () => {
    const prioritizer = new InsightPrioritizer(
      clientWithOpenCards(['cash_ar_aging']) as never
    );

    const stored = await prioritizer.getTopInsights(USER, TWELVE.slice(0, 3), 10);
    expect(stored).toHaveLength(3);
  });
});
