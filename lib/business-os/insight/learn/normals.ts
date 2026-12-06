/**
 * What each metric usually reads for her.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE ENGINE WAS ALREADY THERE; NOTHING ASKED IT THIS QUESTION
 *
 * `BaselineCalculator` has read `derived_metrics` since it was written, and
 * `BaseDetector` holds an instance of it. But it is only ever consulted by a
 * detector deciding whether to FIRE — never to tell the owner where she stands.
 * So the platform could compute her normal and had no surface that said it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONLY THE METRICS SHE ACTUALLY HAS HISTORY FOR
 *
 * 43 metric keys are watched by detectors; 14 have a series in
 * `derived_metrics` at all, and a key needs `BaselineCalculator`'s minimum
 * (7 daily, 4 weekly, 3 monthly readings) before a mean means anything. A
 * metric short of that is ABSENT from the result rather than present with a
 * small sample: a mean of two readings is not a normal, and a card comparing
 * against one would be inventing exactly the benchmark this module refuses to
 * hold.
 *
 * The period type is RESOLVED FROM HER ROWS, not assumed. The same metric has
 * daily, weekly and monthly series on this platform, and asking for the wrong
 * one returns nothing while the history sits there.
 *
 * @module lib/business-os/insight/learn/normals
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { createLogger } from '@/lib/logger';
import { BaselineCalculator } from '../metrics/BaselineCalculator';
import type { MetricKey, PeriodType } from '../metrics/types';
import type { MetricNormal, NormalsPart } from './types';

const logger = createLogger({ module: 'InsightLearnNormals' });

/** How far back a normal is drawn from. Long enough to hold a monthly series. */
export const NORMALS_LOOKBACK_DAYS = 120;

/**
 * Below this many non-zero readings, there is no normal to compare against.
 *
 * Three is the lowest count at which "it happens sometimes" is distinguishable
 * from "it happened once". The sample minimum alone is not enough: on one live
 * account 11 of 13 series that clear it are zeros end to end, and
 * `acquisition.page_views` on the reporting account has ONE non-zero reading in
 * 119 days, giving a mean of 0.008 that nothing honest can be said against.
 */
export const MIN_NONZERO_READINGS = 3;

/**
 * Finest first.
 *
 * A daily series gives the most readings for the same window, so it is the
 * best-supported normal where one exists. `MeasurementRepository` resolves ties
 * the same way and for the same reason.
 */
const PERIOD_PREFERENCE: PeriodType[] = ['daily', 'weekly', 'monthly'];

/**
 * Her normals, one per metric that has enough of her own history.
 *
 * Reads which (metric, period) pairs she actually has before computing
 * anything, so this costs one query plus one per pair that exists rather than
 * one per watched key per period.
 */
export async function learnNormals(
  supabase: SupabaseClient,
  userId: string
): Promise<NormalsPart> {
  const since = new Date(Date.now() - NORMALS_LOOKBACK_DAYS * 86_400_000).toISOString();

  type Row = {
    metric_key: string;
    period_type: string;
    value: number | string | null;
    period_start: string;
  };

  let rows: Row[];
  try {
    /*
     * `value` and `period_start` come back in this one read so the latest
     * reading needs no second query per metric. `getLatestMetricValue` exists
     * and would have cost one round trip each, which at 14 metrics per business
     * across every business in a nightly sweep is a cost with no answer behind
     * it that this read does not already hold.
     */
    const result = await supabase
      .from('derived_metrics')
      .select('metric_key, period_type, value, period_start')
      .eq('user_id', userId)
      .gte('period_start', since);
    if (result.error) throw result.error;
    rows = (result.data ?? []) as Row[];
  } catch (err) {
    logger.warn({ err, userId }, 'Could not read her metric history; claiming no normals');
    return {
      /*
       * Fails to REFUSE. An unreadable history is not "she has no normal": a
       * card told the second would say "this is unusual for you" about a
       * business whose history simply failed to load.
       */
      read: { state: 'unreadable', onUnknown: 'refuse', reason: 'derived_metrics unreadable' },
      byMetric: null,
      considered: null,
      flat: null,
    };
  }

  /* The finest period each metric actually has, so nothing asks for a series that is not there. */
  const bestPeriod = new Map<string, PeriodType>();
  for (const row of rows) {
    const period = PERIOD_PREFERENCE.find(p => p === row.period_type);
    if (!period) continue;
    const held = bestPeriod.get(row.metric_key);
    if (!held || PERIOD_PREFERENCE.indexOf(period) < PERIOD_PREFERENCE.indexOf(held)) {
      bestPeriod.set(row.metric_key, period);
    }
  }

  /*
   * How many readings of each pair were not zero, from the rows already in hand.
   *
   * This is the gate the sample count cannot be: a hundred readings of zero is
   * a hundred readings and no normal.
   */
  const nonZeroOf = new Map<string, number>();
  for (const row of rows) {
    if (row.value === null) continue;
    const value = Number(row.value);
    if (!Number.isFinite(value) || value === 0) continue;
    const key = `${row.metric_key}|${row.period_type}`;
    nonZeroOf.set(key, (nonZeroOf.get(key) ?? 0) + 1);
  }

  /*
   * The newest reading per (metric, period), from the rows already in hand.
   *
   * `Number(row.value)` is checked rather than trusted: `derived_metrics.value`
   * is `numeric`, which supabase-js returns as a STRING, and `Number(null)` is
   * 0 — the trap that hid a money line on a live card earlier this week.
   */
  const latestOf = new Map<string, { at: number; value: number }>();
  for (const row of rows) {
    const at = Date.parse(row.period_start);
    const value = Number(row.value);
    if (!Number.isFinite(at) || row.value === null || !Number.isFinite(value)) continue;
    const key = `${row.metric_key}|${row.period_type}`;
    const held = latestOf.get(key);
    if (!held || at > held.at) latestOf.set(key, { at, value });
  }

  const considered = bestPeriod.size;
  if (considered === 0) {
    /*
     * A real answer, not a failure: a new account has no history and the
     * honest thing to say about her normal is nothing at all.
     */
    return { read: { state: 'ok', onUnknown: 'refuse' }, byMetric: [], considered: 0, flat: 0 };
  }

  const calculator = new BaselineCalculator(supabase);
  const byMetric: MetricNormal[] = [];
  let failed = 0;
  let flat = 0;

  for (const [metricKey, periodType] of bestPeriod) {
    const nonZeroReadings = nonZeroOf.get(`${metricKey}|${periodType}`) ?? 0;

    /*
     * Dropped BEFORE the baseline query, so a series that has never moved
     * costs nothing to skip. Counted, because "we watch this and it has never
     * happened to you" is a real thing to know.
     */
    if (nonZeroReadings < MIN_NONZERO_READINGS) {
      flat += 1;
      continue;
    }

    try {
      const baseline = await calculator.computeBaseline(
        userId,
        metricKey as MetricKey,
        periodType,
        NORMALS_LOOKBACK_DAYS
      );

      /*
       * `isSignificant` is the calculator's own minimum-sample verdict
       * (7 daily / 4 weekly / 3 monthly, or the metric definition's own
       * figure). A baseline short of it is dropped here rather than carried
       * with a flag, because a caller holding a `MetricNormal` must be able to
       * use it without re-checking whether it is real.
       */
      if (!baseline.isSignificant) continue;

      byMetric.push({
        metricKey,
        periodType,
        mean: baseline.mean,
        stdDev: baseline.stdDev,
        sampleSize: baseline.sampleSize,
        nonZeroReadings,
        latest: latestOf.get(`${metricKey}|${periodType}`)?.value ?? null,
      });
    } catch (err) {
      failed += 1;
      logger.warn({ err, userId, metricKey }, 'One normal could not be computed; skipping it');
    }
  }

  return {
    read:
      failed === 0
        ? { state: 'ok', onUnknown: 'refuse' }
        : {
            state: 'partial',
            onUnknown: 'refuse',
            reason: `${failed} of ${considered} metrics unreadable`,
          },
    byMetric,
    considered,
    flat,
  };
}
