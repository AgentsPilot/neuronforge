/**
 * Acquisition Traffic Drop Detector
 *
 * Detects when website traffic drops significantly compared to previous period.
 * This is a percent_change detector comparing last 7 days vs previous 7 days.
 *
 * @see docs/INSIGHT_SYSTEM_PLAN.md
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { BaseDetector } from './BaseDetector';
import { detectorCount, detectorRows } from '../detectorQuery';
import { createLogger } from '@/lib/logger';
import type { DetectorDefinition, DetectionResult, InsightSeverity } from '../types';

const logger = createLogger({ module: 'AcqTrafficDropDetector' });

export class AcqTrafficDropDetector extends BaseDetector {
  definition: DetectorDefinition = {
    id: 'acq_traffic_drop',
    name: 'Traffic Drop',
    category: 'acquisition',
    description: 'Detects when website traffic drops 30%+ from previous week',

    watchedMetrics: ['acquisition.unique_visitors'],
    documentsEventTypes: ['page.viewed'],

    baselineWindow: 'week',
    thresholdType: 'percent_change',
    threshold: 30, // 30% drop
    direction: 'below',
    /**
     * Unique visitors LAST week before a drop is a trend.
     *
     * Twenty. This said 1, which let two visitors becoming none render as
     * "Website Traffic Down 100%". A percentage needs a denominator somebody
     * would recognise as traffic.
     */
    minSamples: 20,

    severityFn: (percentDrop: number): InsightSeverity => {
      const absDrop = Math.abs(percentDrop);
      if (absDrop >= 50) return 'critical';
      if (absDrop >= 40) return 'high';
      if (absDrop >= 30) return 'medium';
      return 'low';
    },

    pairedProcessId: undefined, // Advisory only
    eligibleForAutomation: false,
    cooldownHours: 168, // 1 week
  };

  constructor(supabase: SupabaseClient) {
    super(supabase);
  }

  async evaluate(userId: string): Promise<DetectionResult | null> {
    // Check cooldown
    if (await this.isOnCooldown(userId)) {
      this.logDetection(userId, null);
      return null;
    }

    const now = new Date();
    const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const twoWeeksAgo = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);

    // Get user's subdomain
    const pages = await detectorRows<{ subdomain: string | null }>(userId, {
      entity: 'pages',
      select: ['subdomain'],
      limit: 1,
    });

    const subdomain = pages[0]?.subdomain;
    if (!subdomain) {
      this.logDetection(userId, null);
      return null;
    }

    // Get current week unique visitors (last 7 days)
    /*
     * ─────────────────────────────────────────────────────────────────────────
     * COUNTED DISTINCT BY THE DATABASE, where this read every row and sized a
     * Set.
     *
     * `page_views` caps at 1,000 rows by catalog, so on a week with more views
     * than that the Set was a page size and both halves of the comparison were
     * capped — which makes a busy week look identical to a quiet one and the
     * percent change read zero. `compute` with `distinct` asks the question
     * directly, and reports when even IT was capped.
     *
     * The scope also stops being the subdomain's job. These two reads carried
     * no `user_id` at all: the exemption list called them "the business's own
     * subdomain, which is globally unique by construction" — true, and a
     * property of the data rather than a filter. The compiler adds the owner
     * now, and the subdomain narrows within it.
     * ─────────────────────────────────────────────────────────────────────────
     */
    const [current, previous] = await Promise.all([
      detectorCount(userId, {
        entity: 'page_views',
        where: [
          { field: 'subdomain', op: 'eq', value: subdomain },
          { field: 'viewed_at', op: 'gte', value: weekAgo.toISOString() },
          { field: 'viewed_at', op: 'lt', value: now.toISOString() },
        ],
        field: 'ip_hash',
        distinct: true,
      }),
      detectorCount(userId, {
        entity: 'page_views',
        where: [
          { field: 'subdomain', op: 'eq', value: subdomain },
          { field: 'viewed_at', op: 'gte', value: twoWeeksAgo.toISOString() },
          { field: 'viewed_at', op: 'lt', value: weekAgo.toISOString() },
        ],
        field: 'ip_hash',
        distinct: true,
      }),
    ]);

    /*
     * Either half approximate means the comparison cannot be made. A drop
     * measured between two capped figures is not a drop in traffic, and this
     * detector's whole output is that comparison.
     */
    if (current.approximate || previous.approximate || current.value === null || previous.value === null) {
      logger.warn(
        { userId, current: current.value, previous: previous.value },
        'Visitor counts hit the aggregate cap; not reporting a traffic change'
      );
      this.logDetection(userId, null);
      return null;
    }

    const currentUnique = current.value;
    const previousUnique = previous.value;

    /*
     * A percentage needs a denominator somebody would recognise as traffic.
     *
     * The guard was `previousUnique === 0`, so two visitors last week and none
     * this week reported "website traffic down 100%" — a real division and a
     * meaningless statement.
     *
     * The floor itself is now declared rather than checked here: `sampleSize`
     * is passed to `createDetectionResult` at the end of this method, which
     * withholds the detection when it falls below `minSamples`. That is the
     * mechanism the definition always implied and never had.
     */
    if (previousUnique === 0) {
      this.logDetection(userId, null);
      return null;
    }

    // Calculate percent change
    const percentChange = ((currentUnique - previousUnique) / previousUnique) * 100;

    // Only fire if traffic dropped by threshold or more
    if (percentChange >= -this.definition.threshold) {
      this.logDetection(userId, null);
      return null;
    }

    // Calculate severity based on drop magnitude
    const severity = this.definition.severityFn(percentChange, previousUnique);

    // Estimate impact: lost visitors × conversion rate × avg deal value
    const lostVisitors = previousUnique - currentUnique;
    /*
     * Two rates, because this figure starts from TRAFFIC.
     *
     * Lost visitors are not lost leads. Applying the lead-to-paid rate straight
     * to visitors treats a passer-by as someone who already made contact, which
     * is the difference between a couple of percent and a third. The chain is
     * visitors -> people who get in touch -> people who pay.
     */
    const visitorToLead = await this.resolveVisitorToLeadRate(userId);
    const leadToPaid = await this.resolveLeadConversionRate(userId);
    const conversionRate =
      visitorToLead === null || leadToPaid === null ? null : visitorToLead * leadToPaid;
    // This business's own figure, not a constant — see BaseDetector.
    const avgDealValue = await this.resolveAverageDealValue(userId);
    // Undefined, not zero: "no estimate" and "nothing at stake" are different
    // claims, and the card omits the figure rather than printing a confident 0.
    const estimatedLoss =
      avgDealValue === null || conversionRate === null
        ? undefined
        : lostVisitors * conversionRate * avgDealValue;

    const result = this.createDetectionResult({
      /*
       * Last week's visitors are the denominator, so they are the sample.
       * Below `minSamples` (20) the percentage is arithmetic on a handful of
       * visits and `createDetectionResult` withholds the whole detection.
       */
      sampleSize: previousUnique,
      severity,
      metricKey: 'acquisition.unique_visitors',
      currentValue: currentUnique,
      baselineValue: previousUnique,
      thresholdValue: previousUnique * (1 - this.definition.threshold / 100),
      percentChange: Math.round(percentChange),
      direction: 'below',
      affectedEntityType: 'session',
      affectedEntityIds: [],
      affectedCount: lostVisitors,
      estimatedImpactUsd: estimatedLoss,
      impactDirection: 'opportunity',
      impactPeriod: 'weekly',
      processParameters: {
        current_visitors: currentUnique,
        previous_visitors: previousUnique,
        drop_percent: Math.abs(Math.round(percentChange)),
        lost_visitors: lostVisitors,
      },
    });

    this.logDetection(userId, result);
    return result;
  }
}
