/**
 * Work a robot is doing ranks below work nobody is doing.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE COMPLAINT THIS ANSWERS
 *
 * The advisor had no idea what the owner's agents were doing. `agentCoverage`
 * existed for the gaps registry the whole time and nothing in
 * `lib/business-os/insight/**` ever called it, so a card could sit at the top
 * of My Advisor telling an owner to chase sixteen invoices while their own
 * chaser was handling fourteen of them.
 *
 * A MULTIPLIER, NOT A SIXTH WEIGHT. `SCORE_WEIGHTS` must sum to 100, so a new
 * term means re-tuning the other five and every ranking anyone has looked at
 * moves at once — and a weight would still let a `critical` covered finding
 * outrank an uncovered one, which is the opposite of the point.
 *
 * AND IT DEMOTES, IT DOES NOT HIDE. A covered finding is still true and still
 * shown. `gaps/coverage.ts` says hiding a gap because an agent exists is the
 * wrong answer, and suppression would also starve the automation queue, which
 * is built from the same `findGaps` call.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { InsightPrioritizer } from '../InsightPrioritizer';
import type { DetectionResult } from '../../detectors/types';

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

/** Answers every read with nothing, so only the scoring is under test. */
function quietClient() {
  return {
    from: () => {
      const chain: Record<string, unknown> = {
        then: (resolve: (v: { data: unknown[]; error: null }) => unknown) =>
          resolve({ data: [], error: null }),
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

const USER = '08456106-aa50-4810-b12c-7ca84102da31';

function prioritize(detections: DetectionResult[], covered?: Set<string>) {
  const prioritizer = new InsightPrioritizer(quietClient() as never);
  return prioritizer.prioritize(USER, detections, covered);
}

describe('coverage ranking', () => {
  it('ranks an uncovered finding above an identical covered one', async () => {
    const ranked = await prioritize(
      [detection('cash_ar_overdue'), detection('cash_work_unbilled')],
      new Set(['cash_ar_overdue'])
    );

    expect(ranked[0].detection.detectorId).toBe('cash_work_unbilled');
    expect(ranked[1].detection.detectorId).toBe('cash_ar_overdue');
  });

  it('still returns the covered finding, because it is still true', async () => {
    const ranked = await prioritize([detection('cash_ar_overdue')], new Set(['cash_ar_overdue']));

    expect(ranked).toHaveLength(1);
    expect(ranked[0].score).toBeGreaterThan(0);
  });

  it('demotes by a factor, not to nothing', async () => {
    const [uncovered] = await prioritize([detection('cash_ar_overdue')]);
    const [covered] = await prioritize([detection('cash_ar_overdue')], new Set(['cash_ar_overdue']));

    expect(covered.score).toBeCloseTo(uncovered.score * 0.4, 5);
  });

  it('lets a covered CRITICAL finding fall below an uncovered high one', async () => {
    /*
     * The case a sixth weight could not have produced. A critical finding an
     * agent is already handling is not the owner's most urgent problem.
     */
    const ranked = await prioritize(
      [detection('cash_ar_overdue', 'critical'), detection('cash_work_unbilled', 'high')],
      new Set(['cash_ar_overdue'])
    );

    expect(ranked[0].detection.detectorId).toBe('cash_work_unbilled');
  });

  describe('an unreadable estate demotes nothing', () => {
    it('no set at all leaves every score intact', async () => {
      const [withSet] = await prioritize([detection('cash_ar_overdue')], new Set());
      const [without] = await prioritize([detection('cash_ar_overdue')]);

      expect(withSet.score).toBeCloseTo(without.score, 5);
    });

    it('an empty set leaves every score intact, which is the open direction', async () => {
      /*
       * `agentCoverage` returns NO_COVERAGE on a failed read, which resolves to
       * an empty set. A demoted card can fall off the end of the list and never
       * be discovered, so an unknown must never cost a finding its rank.
       */
      const ranked = await prioritize(
        [detection('cash_ar_overdue'), detection('cash_work_unbilled')],
        new Set()
      );

      expect(ranked[0].score).toBeCloseTo(ranked[1].score, 5);
    });
  });

  it('leaves a detector outside the covered set alone', async () => {
    const [covered] = await prioritize([detection('cash_work_unbilled')], new Set(['cash_ar_overdue']));
    const [plain] = await prioritize([detection('cash_work_unbilled')]);

    expect(covered.score).toBeCloseTo(plain.score, 5);
  });
});
