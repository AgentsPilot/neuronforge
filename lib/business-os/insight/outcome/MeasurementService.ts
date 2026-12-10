/**
 * The sweep that finally asks whether the advice helped.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Runs over every business, finds the cards whose horizon has passed, reads
 * the metric again and stores what it finds. Nothing here is clever; the
 * judgement is in `judgeMovement.ts` and the two-readings-one-series rule is
 * in `MeasurementRepository.ts`. This file is the loop and the honesty about
 * what it could not do.
 *
 * TWO HORIZONS, ON PURPOSE.
 *
 * Thirty days is early enough to be useful and short enough that the owner
 * still remembers acting. Ninety is where a change either held or did not --
 * plenty of advice produces a fortnight of effort and no lasting difference,
 * and a loop that only ever looked at thirty days would learn to recommend it.
 * A second horizon is a new row, never an overwrite, so both readings survive.
 *
 * `unmeasurable` IS A RESULT AND IS STORED.
 *
 * A metric with no series in `derived_metrics` cannot be re-read, and most
 * detectors compute straight from module tables, so this will be the common
 * answer at first. Storing it is what stops the job retrying the same rows
 * forever, and what keeps "no data" from quietly reading as "no improvement"
 * when the ranking is eventually built on top.
 *
 * @module lib/business-os/insight/outcome/MeasurementService
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { createLogger } from '@/lib/logger';
import { judgeMovement } from './judgeMovement';
import { findGaps } from '@/lib/business-os/gaps/findGaps';
import { agentCoverage, NO_COVERAGE, type AgentCoverage } from '@/lib/business-os/gaps/coverage';
import { attributableToOwner, gapMeasureFor, gapSize } from './gapAsMeasure';
import { comparableAcross } from './definitionChanges';
import { definitionVersionOf } from '@/lib/business-os/insight/detectors/definitionVersions';
import { rerunForReading } from './detectorRerun';
import { MeasurementRepository, type DueInsight } from './MeasurementRepository';

const logger = createLogger({ module: 'InsightMeasurementService' });

/**
 * When a card gets re-read.
 *
 * See the header. Both run every sweep; an insight past 90 days that was never
 * measured at 30 gets both rows, which is correct — the 30-day reading is
 * still a true statement about the window it covers.
 */
export const HORIZONS_DAYS = [30, 90];

export interface SweepSummary {
  horizons: Array<{
    horizonDays: number;
    due: number;
    written: number;
    already: number;
    unmeasurable: number;
    improved: number;
    worsened: number;
    unchanged: number;
  }>;
  failed: number;
}

/**
 * Measure everything that is due, at every horizon.
 *
 * Never throws for one bad insight: a single unreadable metric must not stop
 * the sweep for every other business. Failures are counted and logged.
 */
export async function measureDueInsights(
  supabase: SupabaseClient,
  options: { horizons?: number[]; limit?: number } = {}
): Promise<SweepSummary> {
  const repo = new MeasurementRepository(supabase);
  const horizons = options.horizons ?? HORIZONS_DAYS;

  const summary: SweepSummary = { horizons: [], failed: 0 };

  /*
   * COVERAGE READ ONCE PER OWNER, FOR THE WHOLE SWEEP.
   *
   * `findDue` is global across users and the sweep walks it one insight at a
   * time, so asking inside `measureOne` would cost two queries per insight and
   * would let two insights of the same owner disagree about what her agents are
   * doing. Same reasoning as `findGaps`, which reads it once per pass so every
   * gap agrees about coverage exactly as they already agree about `now`.
   *
   * Fails open: an unreadable coverage map is empty, which attributes
   * everything to the owner and leaves the loop measuring exactly as it did
   * before this check existed.
   */
  const coverageByOwner = new Map<string, AgentCoverage>();
  const coverageFor = async (userId: string): Promise<AgentCoverage> => {
    const held = coverageByOwner.get(userId);
    if (held) return held;
    let read: AgentCoverage = NO_COVERAGE;
    try {
      read = await agentCoverage(userId);
    } catch (err) {
      logger.warn({ err }, 'Could not read agent coverage for the sweep; attributing to the owner');
    }
    coverageByOwner.set(userId, read);
    return read;
  };

  for (const horizonDays of horizons) {
    const due = await repo.findDue(horizonDays, options.limit);

    const tally = {
      horizonDays,
      due: due.length,
      written: 0,
      already: 0,
      unmeasurable: 0,
      improved: 0,
      worsened: 0,
      unchanged: 0,
    };

    for (const insight of due) {
      try {
        const outcome = await measureOne(
          repo,
          insight,
          horizonDays,
          await coverageFor(insight.userId),
          supabase
        );

        if (outcome === 'already') {
          tally.already += 1;
        } else {
          tally.written += 1;
          tally[outcome] += 1;
        }
      } catch (err) {
        /*
         * One insight's metric being unreadable is not the sweep's problem.
         * No `userId` in the line beyond the id already present: this log is
         * operational, and nothing about the business belongs in it.
         */
        summary.failed += 1;
        logger.error(
          { err, insightId: insight.id, detectorId: insight.detectorId, horizonDays },
          'Could not measure insight'
        );
      }
    }

    summary.horizons.push(tally);
  }

  logger.info({ summary }, 'Insight measurement sweep complete');
  return summary;
}

/** One insight, one horizon. Returns the verdict, or that a row already existed. */
async function measureOne(
  repo: MeasurementRepository,
  insight: DueInsight,
  horizonDays: number,
  coverage: AgentCoverage,
  /* For the detector re-run, which needs a client of its own. */
  supabase: SupabaseClient
): Promise<'improved' | 'worsened' | 'unchanged' | 'unmeasurable' | 'already'> {
  /*
   * One series for both readings. Resolved once, here, rather than
   * independently at each end -- a metric whose period type changed between
   * the two would otherwise have a daily "before" compared with a monthly
   * "after", which is the population error this whole module avoids.
   */
  const periodType = await repo.resolvePeriodType(insight.userId, insight.metricKey);

  let before: number | null = null;
  let after: number | null = null;

  const actedAt = new Date(insight.actionAt);
  const readAt = new Date();

  /*
   * A metric whose definition changed between the two readings cannot be
   * compared. `cashflow.ar_overdue_usd` is the one such key: see
   * `definitionChanges.ts` for the 57% improvement nobody earned. The pair is
   * skipped, not guessed at, and the gap fallback below gets its chance.
   */
  if (periodType && comparableAcross(insight.metricKey, actedAt, readAt)) {
    before = await repo.readMetricAt(
      insight.userId,
      insight.metricKey,
      periodType,
      actedAt
    );
    after = await repo.readMetricAt(
      insight.userId,
      insight.metricKey,
      periodType,
      readAt
    );
  }

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * NO SERIES? ASK THE GAP INSTEAD.
   *
   * `derived_metrics` carries a series for 2 of the 11 metric keys live
   * insights name, because most detector metrics are STATES read from module
   * tables and a state has nothing to re-read. So this loop has been reporting
   * `unmeasurable` for almost everything — honestly, and uselessly.
   *
   * `findGaps` always has a current answer for exactly those states. The
   * "before" is the figure stored when the card fired, which is the only one
   * that exists.
   *
   * ONLY FOR DECLARED DETECTORS, AND THE BASELINE MUST BE A COUNT.
   * The pairing holds where the stored figure counts the gap's own rows:
   * `cash_revenue_at_risk` stores 8,247 of MONEY against a gap that counts 3,
   * which would be the population error this module exists to avoid.
   *
   * ⚠️ `current_value` was the wrong field to take it from. `gapAsMeasure`'s
   * allow-list records `cash_ar_overdue` as storing "16 invoices" there; every
   * live row holds money instead (222.04, 110.00, 4871.70) and 16 was its
   * `affected_count`. So a ₪4,871.70 baseline was compared against a gap count
   * of 16 — exactly the error the list was written to prevent, inside the one
   * entry it was written around. `affectedCount` is always a count, so it is
   * what the fallback reads.
   * ───────────────────────────────────────────────────────────────────────────
   */
  /*
   * ─────────────────────────────────────────────────────────────────────────
   * NOT ACROSS A DEFINITION CHANGE (SA RR-2, Advisor Freshness F-2a).
   *
   * Both fallbacks below start from figures stored on the card, and the re-run
   * reads the detector as it counts TODAY. When the detector's definition
   * narrowed in between (OD-1, OD-6: handled people stop being counted), the
   * pair would show a fall the owner did not earn, and it would be stored and
   * learned from. What decides it is the version the stored figure was counted
   * under, stamped on the row, not when the owner acted: an acted card's
   * figure is frozen at its last detection.
   *
   * The whole fallback is refused, the gap reading included, even where the
   * baseline is the gap size taken at action: `conv_followup_overdue`, the one
   * detector here that has a gap pair, is paired with `enquiry_unanswered`,
   * whose definition changed in the same slice (OD-9, OD-10). Acted and
   * dismissed outcomes alike. The verdict is `unmeasurable`, which is the
   * honest answer and already a stored verdict.
   * ─────────────────────────────────────────────────────────────────────────
   */
  const sameDefinition = insight.definitionVersion === definitionVersionOf(insight.detectorId);
  if (before === null && after === null && !sameDefinition) {
    logger.debug(
      {
        insightId: insight.id,
        detectorId: insight.detectorId,
        storedVersion: insight.definitionVersion,
        currentVersion: definitionVersionOf(insight.detectorId),
      },
      'Stored figure was counted under another definition; leaving it unmeasurable'
    );
  }

  if (before === null && after === null && sameDefinition) {
    const viaGap = gapMeasureFor(insight.detectorId);

    /*
     * THE BASELINE IS THE READING TAKEN WHEN THE OWNER ACTED, where there is
     * one — `insight.gapAtAction`, stamped by `updateStatus`.
     *
     * `affected_count` is the figure from the night the card fired, and the gap
     * between firing and acting is days. Overdue sets grow while they sit, so
     * the older figure is not just stale: it is biased against the action
     * having worked, which would teach this loop the wrong lesson from its own
     * data. It stays as the fallback for insights acted on before the reading
     * existed, which is all of them today.
     *
     * The gap id must match. A reading of `invoice_unpaid` compared against a
     * count of `booking_unbilled` is two populations, and this module's header
     * is about exactly that error.
     */
    const baseline =
      insight.gapAtAction && insight.gapAtAction.gapId === viaGap?.gapId
        ? insight.gapAtAction.size
        : insight.affectedCount;

    /*
     * The gap fallback is only honest while SHE is the only one working it.
     * An agent on the same queue makes a drop unattributable, so the insight
     * stays `unmeasurable` rather than crediting her with the chaser's work.
     * See `attributableToOwner`.
     */
    const attributable = viaGap && attributableToOwner(coverage, viaGap.gapId);

    if (viaGap && !attributable) {
      logger.debug(
        { insightId: insight.id, detectorId: insight.detectorId, gapId: viaGap.gapId },
        'An agent works this gap; leaving it unmeasurable rather than attributing the change'
      );
    }

    if (attributable && baseline !== null) {
      try {
        const gaps = await findGaps(insight.userId, { now: new Date() });
        const current = gapSize(gaps, viaGap.gapId);

        if (current !== null) {
          before = baseline;
          after = current;
        }
      } catch (error) {
        /* An unreadable gap keeps `unmeasurable`, which is already the answer. */
        logger.warn(
          { err: error, insightId: insight.id, detectorId: insight.detectorId },
          'Could not read gaps for the outcome fallback; leaving it unmeasurable'
        );
      }
    }

    /*
     * ─────────────────────────────────────────────────────────────────────────
     * LAST RESORT: ASK THE DETECTOR AGAIN.
     *
     * Reached only when neither earlier reading produced a pair, which is the
     * common case: `derived_metrics` has a series for 2 of the 11 metric keys
     * live insights name, and the gap pairing covers three allow-listed
     * detectors. Everything else was recorded as `unmeasurable` and the loop
     * learned nothing.
     *
     * This needs no series and no allow-list, because there is only ONE
     * population: the selection the detector itself makes, at both ends. That
     * is the property the other two readings lack and the reason the allow-list
     * had to exist at all.
     *
     * The BEFORE is the detection's own stored figure in the same field, so the
     * two ends are the same measurement of the same thing. `affectedCount` for
     * an instance claim, `currentValue` for a rate or a trend, decided by
     * `effectiveClaimType` inside `rerunForReading`.
     *
     * ⚠️ Still gated on attribution. A chaser working the same queue makes a
     * fall unattributable whichever reading measures it.
     * ─────────────────────────────────────────────────────────────────────────
     */
    /*
     * Attribution for the re-run, which is a different question from the gap's.
     *
     * The gap check asks whether an agent works THAT GAP. Here there may be no
     * gap pairing at all, and the honest rule is the same one underneath: if
     * this detector's work is covered by an agent, a fall cannot be credited to
     * her. Where nothing is paired, nothing else is working it, so it is hers.
     */
    const pairedGap = gapMeasureFor(insight.detectorId);
    const attributableForRerun = !pairedGap || attributableToOwner(coverage, pairedGap.gapId);

    if (before === null && after === null && attributableForRerun) {
      const reading = await rerunForReading(supabase, insight.userId, insight.detectorId);

      if (reading) {
        const storedBefore =
          reading.field === 'affectedCount' ? insight.affectedCount : insight.currentValue;

        if (typeof storedBefore === 'number' && Number.isFinite(storedBefore)) {
          before = storedBefore;
          after = reading.value;
          logger.debug(
            {
              insightId: insight.id,
              detectorId: insight.detectorId,
              field: reading.field,
              resolved: reading.resolved,
              before,
              after,
            },
            'Measured by re-running the detector'
          );
        }
      }
    }
  }

  const movement = judgeMovement({ before, after, direction: insight.direction });

  const written = await repo.record({
    userId: insight.userId,
    insightId: insight.id,
    detectorId: insight.detectorId,
    metricKey: insight.metricKey,
    outcomeOf: insight.outcomeOf,
    actionAt: insight.actionAt,
    horizonDays,
    valueBefore: before,
    valueAfter: after,
    direction: insight.direction,
    verdict: movement.verdict,
    changePercent: movement.changePercent,
  });

  return written === 'already' ? 'already' : movement.verdict;
}
