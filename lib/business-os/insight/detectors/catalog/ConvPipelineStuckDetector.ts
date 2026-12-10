/**
 * Conversion Pipeline Stuck Detector
 *
 * Detects contacts stuck in the same pipeline stage for too long (14+ days).
 * Helps identify deals that need attention to move forward.
 *
 * A contact with a next step is not stuck (OD-6, FU-3, 2026-12-10; definition
 * version 2): the owner who booked them or wrote a task for them has handled
 * it, and a handled issue must not alert again. "A next step" is the one
 * definition in `detectors/nextStep.ts`, shared with `conv_no_next_step` and
 * `crm_cold_leads`.
 *
 * @see docs/INSIGHT_SYSTEM_PLAN.md
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { BaseDetector } from './BaseDetector';
import { detectorRows } from '../detectorQuery';
import { contactsWithANextStep } from '../nextStep';
import { DETECTOR_DEFINITION_VERSIONS } from '../definitionVersions';
import { createLogger } from '@/lib/logger';
import type { DetectorDefinition, DetectionResult, InsightSeverity } from '../types';
import { getStageKeysByType, CLIENT_STAGE_TYPES, TERMINAL_STAGE_TYPES } from '@/lib/crm/StageTypeUtils';

const logger = createLogger({ module: 'ConvPipelineStuckDetector' });

/** The columns this detector ages a contact by. */
interface StuckContactRow {
  id: string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  stage: string | null;
  updated_at: string | null;
  stage_entered_at: string | null;
}

export class ConvPipelineStuckDetector extends BaseDetector {
  definition: DetectorDefinition = {
    id: 'conv_pipeline_stuck',
    name: 'Pipeline Stuck',
    category: 'conversion',
    description: 'Detects contacts stuck in same stage for 14+ days',

    watchedMetrics: ['conversion.pipeline_velocity'],
    documentsEventTypes: ['contact.stage_changed'],

    baselineWindow: 'week',
    thresholdType: 'absolute',
    threshold: 14, // 14 days in same stage
    direction: 'above',
    minSamples: 1,

    severityFn: (stuckCount: number, avgDaysStuck: number): InsightSeverity => {
      if (avgDaysStuck >= 28 || stuckCount >= 5) return 'critical';
      if (avgDaysStuck >= 21 || stuckCount >= 3) return 'high';
      if (avgDaysStuck >= 14 || stuckCount >= 1) return 'medium';
      return 'low';
    },

    pairedProcessId: 'send_followup_nudge',
    /*
     * Runs even while this category's vector is dark, because a named person sitting in a stage is true regardless of how much traffic
     * the website has had, which is what `conv` actually measures.
     */
    ignoresVectorMaturity: true,

    eligibleForAutomation: true,
    /* Version 2 from FU-3 (a contact with a next step is not stuck). */
    definitionVersion: DETECTOR_DEFINITION_VERSIONS.conv_pipeline_stuck,
    cooldownHours: 48,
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

    const daysThreshold = 14;
    const stuckDate = new Date();
    stuckDate.setDate(stuckDate.getDate() - daysThreshold);

    // Get stages to exclude (clients and terminal stages) using semantic stage_type
    const excludeTypes = [...CLIENT_STAGE_TYPES, ...TERMINAL_STAGE_TYPES];
    const excludeStageKeys = await getStageKeysByType(this.supabase, userId, excludeTypes);

    /*
     * ─────────────────────────────────────────────────────────────────────────
     * AGED BY `stage_entered_at`, NOT BY `updated_at`.
     *
     * `updated_at` is how long since the ROW was last touched by anything, so
     * correcting a phone number, adding a tag or saving a note reset the clock
     * and a contact genuinely parked in one stage for six weeks read as
     * freshly active. The activity check below catches the opposite error and
     * does nothing for this one.
     *
     * Filtered in code rather than in the query, because the comparison is
     * "stage_entered_at, or updated_at where the column has not been
     * backfilled yet" and PostgREST cannot express a COALESCE in a filter. The
     * stage exclusion stays in the query, so the set read back is still small.
     *
     * The fallback is not defensive habit: the column arrives in
     * 20260928_contact_stage_entered_at.sql, and until that migration is
     * applied this detector must go on working exactly as it did.
     * ─────────────────────────────────────────────────────────────────────────
     */
    /*
     * The stage exclusion as a PREDICATE, not a hand-built PostgREST string.
     *
     * It used to assemble `("a","b")` and pass it to `.not('stage','in',…)`,
     * which is a filter expression written by string concatenation — so a stage
     * key containing a quote or a comma would have changed the shape of the
     * query rather than being matched. Owner-configured stage keys are not
     * hostile, but they are not ours either.
     */
    const allContacts = await detectorRows<StuckContactRow>(userId, {
      entity: 'contacts',
      where:
        excludeStageKeys.length > 0
          ? [{ field: 'stage', op: 'not_in', value: excludeStageKeys }]
          : [],
      select: ['id', 'first_name', 'last_name', 'email', 'stage', 'updated_at', 'stage_entered_at'],
    });

    /** When this contact entered the stage it is in, as well as we can know. */
    const enteredStageAt = (c: StuckContactRow): number | null => {
      const stamp = c.stage_entered_at ?? c.updated_at;
      if (!stamp) return null;
      const parsed = Date.parse(stamp);
      return Number.isNaN(parsed) ? null : parsed;
    };

    /*
     * A contact with NEITHER date is not counted as stuck.
     *
     * `Date.parse(undefined)` is NaN and every comparison against NaN is false,
     * so such a row was already excluded — by accident rather than by rule. Now
     * it is excluded because an unknown age cannot be aged.
     */
    const contacts = allContacts.filter(c => {
      const entered = enteredStageAt(c);
      return entered !== null && entered < stuckDate.getTime();
    });

    if (contacts.length === 0) {
      this.logDetection(userId, null);
      return null;
    }

    // Check for any recent activity that might indicate movement
    const contactIds = contacts.map((c) => c.id);
    let recentActivities: Array<{ contact_id: string | null }> = [];
    try {
      recentActivities = await detectorRows<{ contact_id: string | null }>(userId, {
        entity: 'activities',
        where: [
          { field: 'contact_id', op: 'in', value: contactIds },
          { field: 'activity_date', op: 'gte', value: stuckDate.toISOString() },
        ],
        select: ['contact_id', 'activity_date'],
      });
    } catch (err) {
      /*
       * The error was discarded before this, which left the exclusion EMPTY —
       * and an empty exclusion here over-reports: every contact with recent
       * activity would be listed as stuck. Throwing is the safe direction, so
       * this logs and rethrows rather than carrying on with nothing.
       */
      logger.warn({ err, userId }, 'Could not read recent activity; refusing to report stuck contacts');
      throw err;
    }

    // Contacts with recent activity might be progressing
    const activeContactIds = new Set(recentActivities.map(a => a.contact_id));

    // Filter to quiet contacts (no activity AND no stage change)
    const quietContacts = contacts.filter((c) => !activeContactIds.has(c.id));

    /*
     * Stuck = quiet AND nothing planned (FU-3). Asked only about the quiet
     * ones; a failed read throws, as the activity read above does.
     */
    const withNextStep = await contactsWithANextStep(
      userId,
      new Date(),
      quietContacts.map((c) => c.id)
    );
    const stuckContacts = quietContacts.filter((c) => !withNextStep.has(c.id));

    if (stuckContacts.length === 0) {
      this.logDetection(userId, null);
      return null;
    }

    // Calculate average days stuck
    const now = new Date();
    const daysStuckList = stuckContacts.map(
      c => Math.floor((now.getTime() - (enteredStageAt(c) ?? now.getTime())) / (1000 * 60 * 60 * 24))
    );
    const avgDaysStuck = Math.round(daysStuckList.reduce((a, b) => a + b, 0) / daysStuckList.length);

    // Calculate severity
    const severity = this.definition.severityFn(stuckContacts.length, avgDaysStuck);

    // Estimate impact: stuck deals × avg deal value × probability decay
    // This business's own figure, not a constant — see BaseDetector.
    const avgDealValue = await this.resolveAverageDealValue(userId);
    // This business's own rate, from who has actually paid it — null when
    // there is too little history to divide. See BaseDetector.
    const conversionRate = await this.resolveLeadConversionRate(userId);
    const estimatedLoss =
      avgDealValue === null || conversionRate === null
        ? undefined
        : stuckContacts.length * avgDealValue * conversionRate;

    // Group by stage for analysis
    const stageBreakdown = stuckContacts.reduce((acc, c) => {
      /* A contact with no stage is counted, under a key that says so rather
         than under the string "null" — which is what indexing by a null
         produced before the row shape was typed honestly. */
      const key = c.stage ?? 'unassigned';
      acc[key] = (acc[key] || 0) + 1;
      return acc;
    }, {} as Record<string, number>);

    const result = this.createDetectionResult({
      severity,
      metricKey: 'conversion.pipeline_velocity',
      currentValue: stuckContacts.length,
      baselineValue: 0,
      thresholdValue: 0,
      /*
       * Nothing changed by a hundred per cent.
       *
       * This detector counts: there is no baseline to have moved from, and a
       * hardcoded 100 reached the narrator as a real measurement. It produced
       * sentences like "a 100% increase in risk compared to your usual client
       * retention" and "a 100% increase in your expected cash flow" — arithmetic
       * presented as a trend, about a base of zero.
       *
       * `hasRealBaseline` now keeps the figure out of the prompt, but that guard
       * reads `baselineValue`, so it is the second line of defence. This is the
       * first: a count reports no change, because none was measured.
       */
      percentChange: 0,
      direction: 'above',
      affectedEntityType: 'contact',
      affectedEntityIds: stuckContacts.map((c) => c.id),
      affectedCount: stuckContacts.length,
      estimatedImpactUsd: estimatedLoss,
      impactDirection: 'opportunity',
      impactPeriod: 'monthly',
      processParameters: {
        days_threshold: daysThreshold,
        avg_days_stuck: avgDaysStuck,
        stage_breakdown: stageBreakdown,
        contact_ids: stuckContacts.map((c) => c.id),
        contact_details: stuckContacts.map((c) => ({
          id: c.id,
          name: `${c.first_name || ''} ${c.last_name || ''}`.trim() || c.email,
          stage: c.stage,
          days_stuck: Math.floor((now.getTime() - (enteredStageAt(c) ?? now.getTime())) / (1000 * 60 * 60 * 24)),
        })),
      },
    });

    this.logDetection(userId, result);
    return result;
  }
}
