/**
 * Conversion Source Underperform Detector
 *
 * Detects lead sources with conversion rates significantly below average.
 * Helps optimize marketing spend by identifying underperforming channels.
 *
 * @see docs/INSIGHT_SYSTEM_PLAN.md
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { BaseDetector } from './BaseDetector';
import type { DetectorDefinition, DetectionResult, InsightSeverity } from '../types';
import { detectorRows } from '../detectorQuery';
import { buildClientStageFilter } from '@/lib/crm/StageTypeUtils';
import { resolveChannel } from '@/lib/business-os/channel-insights/channelFromReferrer';

interface SourceStats {
  source: string;
  totalLeads: number;
  convertedLeads: number;
  conversionRate: number;
}

export class ConvSourceUnderperformDetector extends BaseDetector {
  definition: DetectorDefinition = {
    id: 'conv_source_underperform',
    name: 'Lead Source Underperforming',
    category: 'conversion',
    description: 'Detects lead sources with below-average conversion rates',

    watchedMetrics: ['conversion.source_performance'],
    documentsEventTypes: ['contact.created', 'contact.stage_changed'],

    baselineWindow: 'month',
    thresholdType: 'percent_change',
    threshold: 50, // Source conversion < 50% of average
    direction: 'below',
    minSamples: 5, // Need at least 5 leads from a source

    severityFn: (deviationPercent: number, leadCount: number): InsightSeverity => {
      if (deviationPercent >= 70 && leadCount >= 10) return 'critical';
      if (deviationPercent >= 50 || leadCount >= 15) return 'high';
      if (deviationPercent >= 30) return 'medium';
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

    const sixtyDaysAgo = new Date();
    sixtyDaysAgo.setDate(sixtyDaysAgo.getDate() - 60);

    // Get all contacts with source info from last 60 days.
    // referrer_domain and utm_source are generated columns over source_metadata,
    // which lib/utils/attribution.ts has been recording for every lead. The flat
    // `source` column is kept only as a fallback for rows captured before that,
    // and for contacts entered by hand.
    const contacts = await detectorRows<{
      id: string;
      source: string | null;
      stage: string | null;
      created_at: string | null;
      referrer_domain: string | null;
      utm_source: string | null;
    }>(userId, {
      entity: 'contacts',
      where: [{ field: 'created_at', op: 'gte', value: sixtyDaysAgo.toISOString() }],
      select: ['id', 'source', 'stage', 'created_at', 'referrer_domain', 'utm_source'],
    });

    if (contacts.length < 10) {
      // Need at least 10 contacts total
      this.logDetection(userId, null);
      return null;
    }

    // Get client stages for this user (uses stage_type with fallback)
    const clientStages = await buildClientStageFilter(this.supabase, userId);
    // Convert to lowercase for case-insensitive comparison
    const clientStagesLower = clientStages.map(s => s.toLowerCase());

    // Group by source and calculate conversion rates
    const sourceStats: Record<string, SourceStats> = {};

    contacts.forEach((contact) => {
      // Resolve the real acquisition channel where attribution exists, so
      // "Instagram" and "Facebook" are separate rows rather than collapsing
      // into whatever free text the `source` column happens to hold.
      const resolved = resolveChannel(contact.referrer_domain, contact.utm_source);
      const source =
        resolved.basis === 'none' ? contact.source || 'unknown' : resolved.channel;

      if (!sourceStats[source]) {
        sourceStats[source] = {
          source,
          totalLeads: 0,
          convertedLeads: 0,
          conversionRate: 0,
        };
      }

      sourceStats[source].totalLeads++;
      /*
       * A contact with no stage counts as a lead and not as a conversion. The
       * row shape was untyped before this read went through the catalog, so
       * `includes(undefined)` compiled and an unstaged contact depended on
       * `undefined` not being in the list rather than on being excluded.
       */
      const stage = contact.stage?.toLowerCase();
      if (stage && clientStagesLower.includes(stage)) {
        sourceStats[source].convertedLeads++;
      }
    });

    // Calculate conversion rates
    Object.values(sourceStats).forEach((stats) => {
      stats.conversionRate =
        stats.totalLeads > 0 ? (stats.convertedLeads / stats.totalLeads) * 100 : 0;
    });

    // Filter sources with minimum samples
    const validSources = Object.values(sourceStats).filter(
      (s) => s.totalLeads >= this.definition.minSamples
    );

    if (validSources.length < 2) {
      // Need at least 2 sources to compare
      this.logDetection(userId, null);
      return null;
    }

    // Calculate average conversion rate
    const totalLeads = validSources.reduce((sum, s) => sum + s.totalLeads, 0);
    const totalConverted = validSources.reduce((sum, s) => sum + s.convertedLeads, 0);
    const avgConversionRate = (totalConverted / totalLeads) * 100;

    // Find underperforming sources (<50% of average)
    const thresholdRate = avgConversionRate * (this.definition.threshold / 100);
    const underperformers = validSources.filter((s) => s.conversionRate < thresholdRate);

    if (underperformers.length === 0) {
      this.logDetection(userId, null);
      return null;
    }

    // Calculate severity based on deviation and volume
    const avgDeviation =
      underperformers.reduce((sum, s) => {
        return sum + ((avgConversionRate - s.conversionRate) / avgConversionRate) * 100;
      }, 0) / underperformers.length;

    const totalUnderperformingLeads = underperformers.reduce((sum, s) => sum + s.totalLeads, 0);

    const severity = this.definition.severityFn(avgDeviation, totalUnderperformingLeads);

    // Calculate opportunity cost (leads that could have converted at avg rate).
    // Priced from what this business actually charges rather than a constant —
    // a £300 assumption is wrong in both directions for most users, and the
    // number is shown to them as money.
    const avgDealValue = await this.resolveAverageDealValue(userId);
    const expectedConversions = underperformers.reduce(
      (sum, s) => sum + s.totalLeads * (avgConversionRate / 100),
      0
    );
    const actualConversions = underperformers.reduce((sum, s) => sum + s.convertedLeads, 0);
    const missedConversions = Math.max(0, expectedConversions - actualConversions);
    const opportunityCost =
      avgDealValue === null ? undefined : missedConversions * avgDealValue;

    // Find best performing source for comparison
    const bestSource = validSources.reduce((best, s) =>
      s.conversionRate > best.conversionRate ? s : best
    );

    const result = this.createDetectionResult({
      severity,
      metricKey: 'conversion.source_performance',
      currentValue: Math.round(
        underperformers.reduce((sum, s) => sum + s.conversionRate, 0) / underperformers.length
      ),
      baselineValue: Math.round(avgConversionRate),
      thresholdValue: Math.round(thresholdRate),
      percentChange: -Math.round(avgDeviation),
      direction: 'below',
      /*
       * NO `affectedEntityIds`. This detector's subject is the business.
       *
       * `insights.affected_entity_ids` is `uuid[]` in the live database, and
       * this passed a lead-source NAME such as `website_form`, which is not a UUID and never could be. PostgREST
       * rejects the WHOLE insert with 22P02, the repository destructures the
       * error away, and the detector reported success while saving nothing.
       *
       * Verified 2026-12-03: this detector has written ZERO rows, ever, since
       * the catalogue began on 2026-09-14. It was built, registered, and
       * silently dead.
       *
       * `affectedEntityType` STAYS. It is not an id and it is load-bearing
       * copy: `countNouns` maps it to "places enquiries come from", which is what makes the card say
       * what the count is of. And every detail is already carried in
       * `processParameters` below, so nothing is lost by not pretending these
       * are entity rows.
       */
      affectedEntityType: 'lead_source',
      affectedCount: totalUnderperformingLeads,
      estimatedImpactUsd: opportunityCost === undefined ? undefined : Math.round(opportunityCost),
      impactDirection: 'loss',
      impactPeriod: 'monthly',
      processParameters: {
        avg_conversion_rate: Math.round(avgConversionRate * 10) / 10,
        threshold_rate: Math.round(thresholdRate * 10) / 10,
        best_source: {
          name: bestSource.source,
          conversion_rate: Math.round(bestSource.conversionRate * 10) / 10,
          leads: bestSource.totalLeads,
        },
        underperforming_sources: underperformers
          .sort((a, b) => a.conversionRate - b.conversionRate)
          .map((s) => ({
            source: s.source,
            total_leads: s.totalLeads,
            converted: s.convertedLeads,
            conversion_rate: Math.round(s.conversionRate * 10) / 10,
            deviation: Math.round(((avgConversionRate - s.conversionRate) / avgConversionRate) * 100),
          })),
        all_sources: validSources
          .sort((a, b) => b.conversionRate - a.conversionRate)
          .map((s) => ({
            source: s.source,
            leads: s.totalLeads,
            converted: s.convertedLeads,
            rate: Math.round(s.conversionRate * 10) / 10,
          })),
        missed_conversions: Math.round(missedConversions),
      },
    });

    this.logDetection(userId, result);
    return result;
  }

}
