/**
 * How big the problem was at the moment the owner acted.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THE DETECTION FIGURE IS THE WRONG "BEFORE"
 *
 * `MeasurementService` uses `insights.current_value` as the starting point, and
 * for the three declared gap-measurable detectors that is a count of the gap's
 * own rows — so the comparison is at least between like and like. But it is the
 * figure from when the CARD FIRED, and the card fired on the night's detection
 * run. An owner who reads it four days later and acts has moved a different
 * number: a chaser card raised at 16 overdue invoices is often acted on at 19.
 *
 * Using the older figure does not merely add noise, it biases the verdict in a
 * direction. Overdue sets grow while they sit, so the gap has usually risen
 * between detection and action — and measuring from the lower, earlier figure
 * makes every outcome look worse than it was, which would teach the loop that
 * acting does not help.
 *
 * So the size is read AT THE ACTION, and that reading becomes the baseline the
 * 30- and 90-day sweeps compare against.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHERE IT IS STORED, AND WHY NOT IN `insight_measurements`
 *
 * The obvious home is a horizon-0 row in `insight_measurements`, and the
 * database refuses it: `CHECK (horizon_days > 0)`, verified live. Relaxing that
 * is a migration, and this needs no new column — `insights.process_parameters`
 * is jsonb that already carries per-insight facts the detector and the cron
 * attach (`coverage` among them), and one more key beside them costs nothing.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONLY FOR THE DECLARED DETECTORS, and the reason is `gapAsMeasure`'s: a
 * reading is comparable only where the insight's figure counts the SAME ROWS
 * the gap counts. `gapMeasureFor` returns null for anything unverified, and
 * null means no reading is taken rather than a reading nobody can interpret.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/insight/outcome/gapAtAction
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { createLogger } from '@/lib/logger';
import { findGaps } from '@/lib/business-os/gaps/findGaps';
import { agentCoverage } from '@/lib/business-os/gaps/coverage';
import { attributableToOwner, gapMeasureFor, gapSize } from './gapAsMeasure';

const logger = createLogger({ module: 'InsightGapAtAction' });

/** The key this reading lives under in `insights.process_parameters`. */
export const GAP_AT_ACTION_KEY = 'gap_at_action';

export interface GapAtAction {
  /** Which gap was measured — recorded so a later reader can check the pairing. */
  gapId: string;
  /** How many of its rows were open when the owner acted. */
  size: number;
  /** When, so a sweep can tell this reading from the detection figure. */
  at: string;
}

/** Is this a reading we can use? Shape-checked, because it comes out of jsonb. */
export function readGapAtAction(
  processParameters: unknown,
  expectedGapId?: string
): GapAtAction | null {
  if (!processParameters || typeof processParameters !== 'object') return null;

  const raw = (processParameters as Record<string, unknown>)[GAP_AT_ACTION_KEY];
  if (!raw || typeof raw !== 'object') return null;

  const { gapId, size, at } = raw as Record<string, unknown>;

  if (typeof gapId !== 'string' || typeof at !== 'string') return null;
  /*
   * Null rejected before the finiteness check, because `Number(null)` is 0 and
   * 0 is a MEANINGFUL reading here — it is what success looks like. Coercing an
   * absent value to zero would report a solved problem at the moment of action.
   */
  if (size === null || size === undefined) return null;
  const count = Number(size);
  if (!Number.isFinite(count) || count < 0) return null;

  /*
   * A reading of a DIFFERENT gap is not a reading of this one. The allow-list
   * could change between the action and the sweep, and comparing across gaps
   * is the population error the outcome module exists to avoid.
   */
  if (expectedGapId && gapId !== expectedGapId) return null;

  return { gapId, size: count, at };
}

/**
 * Take the reading, or report that none could be taken.
 *
 * Returns null for a detector with no declared pairing, and for a gap that
 * could not be read — both of which leave the sweep on its existing fallback
 * rather than inventing a baseline.
 */
export async function measureGapAtAction(
  supabase: SupabaseClient,
  userId: string,
  detectorId: string,
  at = new Date()
): Promise<GapAtAction | null> {
  const pairing = gapMeasureFor(detectorId);
  if (!pairing) return null;

  try {
    /*
     * Who else is working this queue, asked BEFORE the reading is taken.
     *
     * A baseline recorded here is compared, days later, against a fresh count
     * of the same gap. If an agent is chasing it too, that comparison cannot
     * say whether she or the agent moved it, so no baseline is the honest
     * answer. See `attributableToOwner`.
     */
    const coverage = await agentCoverage(userId);
    if (!attributableToOwner(coverage, pairing.gapId)) {
      logger.debug(
        { userId, detectorId, gapId: pairing.gapId },
        'An agent works this gap; no baseline taken, because no change could be attributed'
      );
      return null;
    }

    const gaps = await findGaps(userId, { now: at });
    const size = gapSize(gaps, pairing.gapId);

    if (size === null) {
      logger.debug(
        { userId, detectorId, gapId: pairing.gapId },
        'Gap not readable at action time; no baseline taken'
      );
      return null;
    }

    return { gapId: pairing.gapId, size, at: at.toISOString() };
  } catch (err) {
    /* Unreadable is not zero. No baseline beats a wrong one. */
    logger.warn(
      { err, userId, detectorId },
      'Could not read the gap at action time; no baseline taken'
    );
    return null;
  }
}
