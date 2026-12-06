/**
 * Asking the detector again, which is the only reading guaranteed to compare
 * like with like.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THE LOOP MOSTLY SAYS `unmeasurable`
 *
 * Both of the existing readings come from somewhere OTHER than the thing that
 * fired. `derived_metrics` has a series for 2 of the 11 metric keys live
 * insights name, because the metrics engine aggregates `business_events` while
 * most detectors compute a STATE straight from module tables. The gap fallback
 * covers three allow-listed detectors, and the allow-list exists because
 * pairing a detection's count with a gap's count is only valid where somebody
 * has checked they count the same rows: `cash_revenue_at_risk` is money over a
 * gap of three invoices, and comparing those is the population error that
 * produced a 275% refund rate.
 *
 * So the loop usually cannot answer, which is honest and useless.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE DETECTOR IS ITS OWN BEST YARDSTICK
 *
 * Running it again needs no series, no allow-list and no verification that two
 * populations match, because there is only ONE population: the selection the
 * detector itself makes. Whatever it counted when it fired is what it counts
 * now. That is the property neither other reading has.
 *
 * ⚠️ IT COMPARES THE FIELD THE CLAIM WAS MADE IN. An instance claim ("three
 * invoices are overdue") improved when `affectedCount` fell. A rate or a trend
 * improved when `currentValue` moved off the breached side. Comparing a count
 * against a rate is the same error the allow-list guards, one layer in, so
 * `effectiveClaimType` decides which field is read — the same function the
 * vector gate uses, so the two cannot disagree about what a detector claims.
 *
 * ⚠️ NO FINDING MEANS RESOLVED, AND THAT IS THE RISKY HALF. A detector that
 * returns null is no longer firing, which is what the owner cares about. But
 * null is also what a detector returns when its data went missing or an
 * internal guard tripped, and those are not improvements. Two protections: an
 * error THROWS rather than returning null, so a failed read is never read as
 * success; and the cooldown is bypassed, because a detector silent only because
 * it fired recently would otherwise look like a problem solved.
 *
 * @module lib/business-os/insight/outcome/detectorRerun
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { DetectorEngine } from '../detectors/DetectorEngine';
import { effectiveClaimType } from '../detectors/types';
import { createLogger } from '@/lib/logger';

const logger = createLogger({ module: 'InsightDetectorRerun' });

/** What a re-run found, in the field the original claim was made in. */
export interface RerunReading {
  /** The comparable figure now, or 0 where the finding no longer fires. */
  value: number;
  /** Which field was read, so a caller can log what it compared. */
  field: 'affectedCount' | 'currentValue';
  /** True when the detector produced nothing at all. */
  resolved: boolean;
}

/**
 * The figure a detection would carry today, or null if it cannot be had.
 *
 * Null is returned only where the comparison would be dishonest: an unknown
 * detector, or a throw. It is never returned for "the problem is gone", which
 * is a reading of 0.
 */
export async function rerunForReading(
  supabase: SupabaseClient,
  userId: string,
  detectorId: string
): Promise<RerunReading | null> {
  const detector = new DetectorEngine(supabase)
    .getDetectors()
    .find(candidate => candidate.definition.id === detectorId);

  if (!detector) {
    /*
     * A detector that has been renamed or retired since the card fired. The
     * honest answer is that nothing can be compared, not that it improved.
     */
    logger.debug({ userId, detectorId }, 'No such detector; nothing to re-read');
    return null;
  }

  const field =
    effectiveClaimType(detector.definition) === 'instance' ? 'affectedCount' : 'currentValue';

  try {
    /*
     * The cooldown is bypassed, deliberately and only here.
     *
     * `isOnCooldown` exists so an owner is not shown the same card nightly.
     * This is not showing her anything: it is asking whether the thing she
     * acted on is still true. Left in place, every detection inside its own
     * cooldown window would re-read as null and be recorded as solved, which
     * is the most flattering possible lie this loop could tell itself.
     */
    const bypass = detector as unknown as { isOnCooldown: (userId: string) => Promise<boolean> };
    const realCooldown = bypass.isOnCooldown;
    bypass.isOnCooldown = async () => false;

    let result;
    try {
      result = await detector.evaluate(userId);
    } finally {
      bypass.isOnCooldown = realCooldown;
    }

    if (!result) {
      /* No longer firing. For both claim kinds that is the good direction. */
      return { value: 0, field, resolved: true };
    }

    const value = field === 'affectedCount' ? result.affectedCount : result.currentValue;

    if (typeof value !== 'number' || !Number.isFinite(value)) {
      logger.debug({ userId, detectorId, field }, 'Re-run produced no comparable figure');
      return null;
    }

    return { value, field, resolved: false };
  } catch (error) {
    /*
     * A throw is not a resolution. The whole value of this reading is that it
     * cannot confuse "I could not look" with "there is nothing there", so a
     * failure returns null and the sweep keeps `unmeasurable`.
     */
    logger.warn({ err: error, userId, detectorId }, 'Could not re-run the detector; no reading');
    return null;
  }
}
