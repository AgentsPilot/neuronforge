/**
 * Metrics Compute Service
 *
 * Computes derived metrics from business events.
 * Called by:
 * 1. Daily cron job to pre-compute metrics
 * 2. On-demand for real-time metric queries
 *
 * @see docs/INSIGHT_SYSTEM_PLAN.md
 */

import { SupabaseClient } from '@supabase/supabase-js';
import { createLogger } from '@/lib/logger';
import { PaymentInvoiceRepository } from '@/lib/repositories/PaymentRepository';
import { overdueSelector, totalOverdue } from '@/lib/payments/overdueReceivables';
import { BusinessEventService } from '../events/BusinessEventService';
import { BusinessEventCategory, BusinessEventType } from '../events/types';
import {
  MetricKey,
  PeriodType,
  MetricUnit,
  DerivedMetric,
  MetricsServiceResult,
  METRIC_DEFINITIONS,
  getMetricDefinition,
} from './types';
import { BaselineCalculator } from './BaselineCalculator';
import { readSnapshot } from './snapshots';

const logger = createLogger({ service: 'MetricsComputeService' });

interface ComputedMetricResult {
  value: number;
  unit: MetricUnit;
  sampleSize: number;
  breakdown?: Record<string, number>;
}

export class MetricsComputeService {
  private supabase: SupabaseClient;
  private eventService: BusinessEventService;
  private baselineCalculator: BaselineCalculator;

  constructor(supabaseClient: SupabaseClient) {
    this.supabase = supabaseClient;
    this.eventService = new BusinessEventService(supabaseClient);
    this.baselineCalculator = new BaselineCalculator(supabaseClient);
  }

  /**
   * Compute and store all metrics for a user for a given period
   */
  async computeAllMetrics(
    userId: string,
    periodType: PeriodType,
    periodStart: Date,
    periodEnd: Date
  ): Promise<MetricsServiceResult<DerivedMetric[]>> {
    try {
      logger.info({ userId, periodType, periodStart, periodEnd }, 'Computing all metrics');

      const results: DerivedMetric[] = [];

      // Get metrics for this period type
      const metricsToCompute = METRIC_DEFINITIONS.filter((m) =>
        m.periodTypes.includes(periodType)
      );

      for (const definition of metricsToCompute) {
        try {
          const result = await this.computeAndStoreMetric(
            userId,
            definition.key,
            periodType,
            periodStart,
            periodEnd
          );

          if (result.data) {
            results.push(result.data);
          }
        } catch (error) {
          logger.error(
            { err: error, userId, metricKey: definition.key },
            'Failed to compute metric'
          );
          // Continue with other metrics
        }
      }

      logger.info(
        { userId, periodType, metricsComputed: results.length },
        'Completed computing metrics'
      );

      return { data: results, error: null };
    } catch (error) {
      logger.error({ err: error, userId, periodType }, 'Failed to compute all metrics');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Compute and store a single metric
   */
  async computeAndStoreMetric(
    userId: string,
    metricKey: MetricKey,
    periodType: PeriodType,
    periodStart: Date,
    periodEnd: Date
  ): Promise<MetricsServiceResult<DerivedMetric>> {
    try {
      const definition = getMetricDefinition(metricKey);
      if (!definition) {
        throw new Error(`Unknown metric key: ${metricKey}`);
      }

      // Compute the metric value
      const computed = await this.computeMetricValue(
        userId,
        definition,
        periodStart,
        periodEnd
      );

      /*
       * Nothing computable means nothing stored.
       *
       * Distinct from a computed zero, which is a real measurement and still
       * written: no page views yesterday IS zero page views. Null only comes
       * back when no code exists to answer the question, and a row then would
       * be a figure nobody measured — the shape of bug this module spent a
       * cycle removing. `data: null, error: null` is the honest result, and
       * `computeMetricsForUser` already counts a null `data` as not-computed.
       */
      if (!computed) {
        logger.debug(
          { userId, metricKey, periodType },
          'Metric not computable; no row written'
        );
        return { data: null, error: null };
      }

      // Get baseline for comparison
      const baseline = await this.baselineCalculator.computeBaseline(
        userId,
        metricKey,
        periodType,
        30 // 30-day lookback
      );

      // Calculate percent change if we have a significant baseline
      let percentChange: number | null = null;
      if (baseline.isSignificant && baseline.mean !== 0) {
        percentChange = ((computed.value - baseline.mean) / baseline.mean) * 100;
      }

      // Upsert the metric
      const { data, error } = await this.supabase
        .from('derived_metrics')
        .upsert(
          {
            user_id: userId,
            metric_key: metricKey,
            period_type: periodType,
            period_start: periodStart.toISOString(),
            period_end: periodEnd.toISOString(),
            value: computed.value,
            unit: computed.unit,
            baseline_value: baseline.isSignificant ? baseline.mean : null,
            baseline_period: baseline.isSignificant ? 'previous_30d' : null,
            percent_change: percentChange,
            sample_size: computed.sampleSize,
            std_deviation: baseline.isSignificant ? baseline.stdDev : null,
            breakdown: computed.breakdown || null,
            computed_at: new Date().toISOString(),
          },
          {
            onConflict: 'user_id,metric_key,period_type,period_start',
          }
        )
        .select()
        .single();

      if (error) throw error;

      logger.debug(
        { userId, metricKey, value: computed.value, periodType },
        'Computed and stored metric'
      );

      return { data, error: null };
    } catch (error) {
      logger.error({ err: error, userId, metricKey }, 'Failed to compute and store metric');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Compute a metric value from events
   */
  private async computeMetricValue(
    userId: string,
    definition: typeof METRIC_DEFINITIONS[0],
    periodStart: Date,
    periodEnd: Date
  ): Promise<ComputedMetricResult | null> {
    const fromDate = periodStart.toISOString();
    const toDate = periodEnd.toISOString();

    switch (definition.aggregation) {
      case 'count':
        return this.computeCountMetric(userId, definition.eventTypes, fromDate, toDate, definition.unit);

      case 'sum':
        return this.computeSumMetric(userId, definition.eventTypes, fromDate, toDate, definition.unit);

      case 'avg':
        return this.computeAvgMetric(userId, definition.eventTypes, fromDate, toDate, definition.unit);

      case 'rate':
        return this.computeRateMetric(userId, definition.key, definition.eventTypes, fromDate, toDate);

      case 'snapshot':
        return this.computeSnapshotMetric(userId, definition.key, definition.category, definition.unit);

      default:
        /*
         * An aggregation nobody implemented. Null, not zero, for the reason
         * spelled out on `computeSnapshotMetric`: a fabricated zero is
         * indistinguishable from a measurement and feeds every baseline
         * built on top of it.
         */
        logger.warn(
          { userId, metricKey: definition.key, aggregation: definition.aggregation },
          'Metric has no computation for its aggregation; storing nothing'
        );
        return null;
    }
  }

  /**
   * Count events of specific types
   */
  private async computeCountMetric(
    userId: string,
    eventTypes: BusinessEventType[],
    fromDate: string,
    toDate: string,
    unit: MetricUnit
  ): Promise<ComputedMetricResult> {
    const result = await this.eventService.getEventCountsByType(userId, {
      fromDate,
      toDate,
    });

    if (result.error || !result.data) {
      return { value: 0, unit, sampleSize: 0 };
    }

    let total = 0;
    for (const eventType of eventTypes) {
      total += result.data[eventType] || 0;
    }

    return { value: total, unit, sampleSize: total };
  }

  /**
   * Sum value_usd for events
   */
  /**
   * A summed metric, refused rather than mixed.
   *
   * ⚠️ REFUSES TO SUM ACROSS CURRENCIES, like `cashflow.ar_overdue_usd` below.
   *
   * `getTotalValue` now returns a sum per currency, because
   * `business_events.value_usd` holds each row's NATIVE amount with the currency
   * only in `metadata`. This used to take one cross-currency number from it and
   * store it as `cashflow.revenue_mtd` under a `usd` unit: 264 live rows across
   * 9 businesses, shekels and dollars added together, with nothing on the row
   * saying so. Every baseline and detector reading that key inherited it.
   *
   * An unreadable read is also no longer `value: 0`. A fabricated zero is
   * indistinguishable from "nothing came in", and a baseline built on it is
   * wrong for a month — the same correction already applied everywhere else in
   * this module. Null is reported as `unmeasurable` by the measurement sweep,
   * which is the honest outcome.
   */
  private async computeSumMetric(
    userId: string,
    eventTypes: BusinessEventType[],
    fromDate: string,
    toDate: string,
    unit: MetricUnit
  ): Promise<ComputedMetricResult | null> {
    const result = await this.eventService.getTotalValue(userId, {
      eventTypes,
      fromDate,
      toDate,
    });

    if (result.error || result.data === null) {
      return null;
    }

    const { byCurrency, unreadableRows, rows } = result.data;
    const currencies = Object.keys(byCurrency);

    if (currencies.length > 1) {
      logger.debug(
        { userId, eventTypes, currencies, rows },
        'Event value spans more than one currency; refusing to sum'
      );
      return null;
    }

    /*
     * Value arrived that cannot be labelled.
     *
     * Not hypothetical: the currency key is absent on 17 of 53
     * `refund.completed` rows and on all 7 `service.updated` rows, every one of
     * which carries a value. Reporting the readable part as the total would
     * under-report silently, and reporting zero would be worse.
     */
    if (currencies.length === 0 && rows > 0) {
      logger.debug(
        { userId, eventTypes, rows, unreadableRows },
        'Event value present but no currency could be read; refusing to sum'
      );
      return null;
    }

    // Get sample size (count of events with values)
    const countResult = await this.eventService.getEventCountsByType(userId, {
      fromDate,
      toDate,
    });

    let sampleSize = 0;
    if (countResult.data) {
      for (const eventType of eventTypes) {
        sampleSize += countResult.data[eventType] || 0;
      }
    }

    /*
     * No rows at all is a measurement: nothing came in. Zero is right here, and
     * is the one case where it is not a fabrication.
     */
    const value = currencies.length === 1 ? byCurrency[currencies[0]] : 0;

    return {
      value,
      unit,
      sampleSize,
      /* Which currency the figure is in, since `unit` says only "usd". */
      ...(currencies.length === 1 ? { breakdown: { ...byCurrency } } : {}),
    };
  }

  /**
   * Average value from metadata
   */
  private async computeAvgMetric(
    userId: string,
    eventTypes: BusinessEventType[],
    fromDate: string,
    toDate: string,
    unit: MetricUnit
  ): Promise<ComputedMetricResult> {
    // For avg metrics, we need to query events directly
    const eventsResult = await this.eventService.getRecentEventsByTypes(userId, eventTypes, 1000);

    if (eventsResult.error || !eventsResult.data) {
      return { value: 0, unit, sampleSize: 0 };
    }

    // Filter by date range
    const events = eventsResult.data.filter((e) => {
      const eventDate = new Date(e.created_at);
      return eventDate >= new Date(fromDate) && eventDate <= new Date(toDate);
    });

    if (events.length === 0) {
      return { value: 0, unit, sampleSize: 0 };
    }

    // For reply time, look for reply_time_seconds in metadata
    let sum = 0;
    let count = 0;

    for (const event of events) {
      const metadata = event.metadata as Record<string, unknown>;
      if (metadata.reply_time_seconds) {
        // Convert seconds to hours for this metric
        sum += (Number(metadata.reply_time_seconds) / 3600);
        count++;
      } else if (metadata.value) {
        sum += Number(metadata.value);
        count++;
      }
    }

    const avg = count > 0 ? sum / count : 0;

    return { value: avg, unit, sampleSize: count };
  }

  /**
   * Calculate a rate (e.g., no-show rate)
   */
  private async computeRateMetric(
    userId: string,
    metricKey: MetricKey,
    eventTypes: BusinessEventType[],
    fromDate: string,
    toDate: string
  ): Promise<ComputedMetricResult> {
    const countResult = await this.eventService.getEventCountsByType(userId, {
      fromDate,
      toDate,
    });

    if (countResult.error || !countResult.data) {
      return { value: 0, unit: 'percentage', sampleSize: 0 };
    }

    // Calculate rate based on metric type
    if (metricKey === 'retention.no_show_rate') {
      const noShows = countResult.data['booking.no_show'] || 0;
      const completed = countResult.data['booking.completed'] || 0;
      const total = noShows + completed;

      if (total === 0) {
        return { value: 0, unit: 'percentage', sampleSize: 0 };
      }

      const rate = (noShows / total) * 100;
      return { value: rate, unit: 'percentage', sampleSize: total };
    }

    if (metricKey === 'cashflow.refund_rate') {
      /*
       * Refunds over PAYMENTS, not over refunds-plus-payments.
       *
       * The generic branch below divides the first event type by the sum of
       * all of them, which for these two would answer "what share of cash
       * movements were refunds" — a different and smaller number. A refund
       * is a payment that came back, so the denominator is the payments.
       *
       * Counts, never amounts: money in different currencies must never be
       * added, and a rate of counts needs no conversion.
       */
      const refunds = countResult.data['refund.completed'] || 0;
      const payments = countResult.data['payment.completed'] || 0;

      if (payments === 0) {
        return { value: 0, unit: 'percentage', sampleSize: 0 };
      }

      return {
        value: (refunds / payments) * 100,
        unit: 'percentage',
        sampleSize: payments,
      };
    }

    if (metricKey === 'retention.cancellation_rate') {
      const cancelled = countResult.data['booking.cancelled'] || 0;
      const created = countResult.data['booking.created'] || 0;

      if (created === 0) {
        return { value: 0, unit: 'percentage', sampleSize: 0 };
      }

      const rate = (cancelled / created) * 100;
      return { value: rate, unit: 'percentage', sampleSize: created };
    }

    // Default rate calculation
    let numerator = 0;
    let denominator = 0;

    for (const eventType of eventTypes) {
      const count = countResult.data[eventType] || 0;
      // First event type is numerator, rest are added to denominator
      if (eventTypes.indexOf(eventType) === 0) {
        numerator = count;
      }
      denominator += count;
    }

    if (denominator === 0) {
      return { value: 0, unit: 'percentage', sampleSize: 0 };
    }

    const rate = (numerator / denominator) * 100;
    return { value: rate, unit: 'percentage', sampleSize: denominator };
  }

  /**
   * Get a snapshot metric (current state, not time-based).
   *
   * ───────────────────────────────────────────────────────────────────────
   * RETURNS NULL FOR A KEY NOBODY IMPLEMENTED, AND THAT IS THE POINT.
   *
   * This used to end `return { value: 0, unit, sampleSize: 0 }`, so a
   * snapshot metric with no reader wrote a real row saying the business's
   * figure was EXACTLY ZERO. Nothing downstream can tell that apart from a
   * measured zero: `BaselineCalculator` averages it into the mean, the
   * percent-change line is computed off it, and the measurement sweep added
   * in 20261006g would read it as "the metric did not move".
   *
   * It is the same class of bug as the `₪0` impact line and the 275% refund
   * rate — an absent number rendered as a measurement — and the fix is the
   * same one: say nothing. Null means the caller writes no row at all.
   * ───────────────────────────────────────────────────────────────────────
   */
  private async computeSnapshotMetric(
    userId: string,
    metricKey: MetricKey,
    category: BusinessEventCategory,
    unit: MetricUnit
  ): Promise<ComputedMetricResult | null> {
    if (metricKey === 'cashflow.ar_overdue_usd') {
      /*
       * ─────────────────────────────────────────────────────────────────────
       * ONE DEFINITION, SHARED WITH THE CARD THE OWNER READS.
       *
       * This selected `status = 'overdue'` with a far-future `asOfDate`, so it
       * counted every flagged invoice whatever its due date — while
       * `CashArOverdueDetector`, writing the SAME metric key, selected
       * pending|sent|overdue more than 7 days past due. On a live account that
       * was 4 invoices and 514.04 here against 2 and 222.04 on the card, and
       * this series is what the outcome loop re-reads to decide whether her
       * action helped. She was shown one number and judged against another.
       *
       * The parity argument the old selector rested on (SA §9.2) was parity
       * with the bare `status='overdue'` select it replaced — parity with its
       * own history, not with the figure anyone is shown. The date beats the
       * flag: `status` is maintained by `markOverdueInvoices`, so an invoice
       * still marked `sent` sixty days past due is genuinely overdue and
       * invisible to a flag read.
       *
       * Readings before `OVERDUE_DEFINITION_CHANGED_AT` describe the old
       * population. `outcome/definitionChanges.ts` refuses to compare across
       * that date rather than report a verdict from the change itself.
       * ─────────────────────────────────────────────────────────────────────
       */
      const invoiceRepo = new PaymentInvoiceRepository(this.supabase);
      const { data, error } = await invoiceRepo.getOverdueInvoices(
        userId,
        overdueSelector(new Date())
      );

      if (error || !data) {
        /*
         * An unreadable query is not a zero. Null, so no row is written --
         * the same correction applied to every other absent figure in this
         * module. Previously this returned `value: 0`, which is
         * indistinguishable from "nothing is overdue".
         */
        return null;
      }

      const owed = totalOverdue(data);

      /*
       * ⚠️ REFUSES TO SUM ACROSS CURRENCIES, like `cashflow.ar_total`.
       *
       * This metric's NAME says USD and it summed whatever `amount` happened
       * to hold, so an Israeli business invoicing one client in dollars got ₪
       * and $ added together and stored under a dollar label. There is no FX
       * rate anywhere in the platform (CLAUDE.md § Currency & Timezone), so
       * the only honest answers are a per-currency series or none. Null is
       * reported as `unmeasurable` by the measurement sweep.
       *
       * The `_usd` suffix is kept because the key is a stored identifier that
       * detectors and `derived_metrics` rows already reference; renaming it is
       * a migration, not a cleanup.
       */
      if (owed.total === null && owed.counted.length > 0) {
        logger.debug(
          {
            userId,
            metricKey,
            currencies: owed.byCurrency.map(c => c.currency),
            invoices: owed.counted.length,
          },
          'Overdue AR spans more than one currency; refusing to sum'
        );
        return null;
      }

      /*
       * A read that succeeded and found nothing owed IS zero. That is a
       * measurement, not an absence — and it is what success looks like, so it
       * must be storable.
       */
      return { value: owed.total ?? 0, unit, sampleSize: owed.counted.length };
    }

    /*
     * Every other current-state metric lives in `snapshots.ts`.
     *
     * Kept out of this file because each reader is a real query with its own
     * judgement — which invoice statuses count as owed, what makes a link
     * dead — and a switch of those inside the compute service is how the
     * detector catalogue grew unreadable. `readSnapshot` returns null for a
     * key it has no reader for, which falls through to the refusal below.
     */
    const snapshot = await readSnapshot(this.supabase, userId, metricKey, unit);
    if (snapshot) {
      return {
        value: snapshot.value,
        unit: snapshot.unit,
        sampleSize: snapshot.sampleSize,
        breakdown: snapshot.breakdown,
      };
    }

    /*
     * No reader for this key, or the reader declined to answer. Write nothing
     * rather than zero.
     *
     * `warn`, not `debug`: a definition declaring `aggregation: 'snapshot'`
     * with no branch here is a wiring mistake, and the only symptom used to
     * be a column of zeroes that looked like data.
     */
    logger.warn(
      { userId, metricKey, category },
      'Snapshot metric has no reader; storing nothing rather than a zero'
    );
    return null;
  }

  /**
   * Get period boundaries for a given date
   */
  static getPeriodBoundaries(
    date: Date,
    periodType: PeriodType
  ): { start: Date; end: Date } {
    const start = new Date(date);
    const end = new Date(date);

    switch (periodType) {
      case 'daily':
        start.setHours(0, 0, 0, 0);
        end.setHours(23, 59, 59, 999);
        break;

      case 'weekly':
        // Start from Monday
        const dayOfWeek = start.getDay();
        const diff = start.getDate() - dayOfWeek + (dayOfWeek === 0 ? -6 : 1);
        start.setDate(diff);
        start.setHours(0, 0, 0, 0);
        end.setDate(start.getDate() + 6);
        end.setHours(23, 59, 59, 999);
        break;

      case 'monthly':
        start.setDate(1);
        start.setHours(0, 0, 0, 0);
        end.setMonth(end.getMonth() + 1);
        end.setDate(0);
        end.setHours(23, 59, 59, 999);
        break;
    }

    return { start, end };
  }
}

// Singleton export
import { supabaseServer } from '@/lib/supabaseServer';
export const metricsComputeService = new MetricsComputeService(supabaseServer);
