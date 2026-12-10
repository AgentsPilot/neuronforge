/**
 * CRM Cold Leads Detector
 *
 * Detects leads that have gone cold (no activity in 7+ days).
 * This is an absolute threshold detector - fires immediately when cold leads exist.
 *
 * A lead with a next step is not cold (OD-6, FU-2, 2026-12-10; definition
 * version 2): a future booking or an open task is the owner having handled
 * them, and a handled issue must not alert again. "A next step" is the one
 * definition in `detectors/nextStep.ts`, shared with `conv_no_next_step` and
 * `conv_pipeline_stuck`.
 *
 * @see docs/INSIGHT_SYSTEM_PLAN.md
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { BaseDetector } from './BaseDetector';
import { runBusinessQuery } from '@/lib/business-os/bizql';
import type { FindQuery, FindResult } from '@/lib/business-os/bizql/types';
import { contactsWithANextStep } from '../nextStep';
import { DETECTOR_DEFINITION_VERSIONS } from '../definitionVersions';

/**
 * How many leads this detector will look at.
 *
 * A ceiling, not a page size: the count it reports is the count it read, so a
 * truncated read would understate. 500 is far above any live account and
 * detectable if it is ever hit.
 */
const COLD_LEAD_CEILING = 500;

/**
 * How many recent activities to read across all of this owner's leads.
 *
 * Only presence matters — one recent activity makes a lead warm — so a ceiling
 * cannot change a verdict unless an owner has thousands of recent activities
 * against leads alone, at which point none of them is cold.
 *
 * 1,000 rather than the 2,000 this started at, to stay under the platform's
 * standing cap on a single read (`rangeCap.source.guard`, FF1-R1). The argument
 * above is unchanged by it: `COLD_LEAD_CEILING` is 500, so a thousand rows is
 * two recent activities per lead before truncation can bite, and a lead with
 * two recent activities is not the one this detector is looking for. Respecting
 * the cap beats carving an exception into it.
 */
const ACTIVITY_CEILING = 1000;
import type { DetectorDefinition, DetectionResult, InsightSeverity } from '../types';

export class CrmColdLeadsDetector extends BaseDetector {
  definition: DetectorDefinition = {
    id: 'crm_cold_leads',
    name: 'Cold Leads',
    category: 'conversion',
    description: 'Detects leads without activity in 7+ days',

    watchedMetrics: ['conversion.cold_leads_count'],
    documentsEventTypes: ['contact.created', 'contact.stage_changed'],

    baselineWindow: 'week',
    thresholdType: 'absolute',
    threshold: 0,
    direction: 'above',
    minSamples: 1,

    severityFn: (coldCount: number): InsightSeverity => {
      if (coldCount >= 10) return 'critical';
      if (coldCount >= 5) return 'high';
      if (coldCount >= 2) return 'medium';
      return 'low';
    },

    pairedProcessId: 'send_followup_nudge',
    /*
     * Runs even while this category's vector is dark, because a lead going cold is about that lead, not about site traffic — and a
     * business with a full CRM and no website would never hear about it.
     */
    ignoresVectorMaturity: true,

    /*
     * `claimType: 'instance'`.
     *
     * A count of named contacts who have gone cold. Worth saying with five leads
     * as much as with five hundred, which is exactly what an instance claim is.
     *
     * Declared rather than left to default: `effectiveClaimType` assumes
     * `rate` for an undeclared detector, which holds the card until the
     * vector is fully lit. For a claim that is true from the first row,
     * that is silence with no safety benefit. Hazard H15.
     */
    claimType: 'instance',

    eligibleForAutomation: true,
    /* Version 2 from FU-2 (a lead with a next step is not cold). */
    definitionVersion: DETECTOR_DEFINITION_VERSIONS.crm_cold_leads,
    cooldownHours: 24,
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

    const daysThreshold = 7;
    const coldDate = new Date();
    coldDate.setDate(coldDate.getDate() - daysThreshold);

    /*
     * ─────────────────────────────────────────────────────────────────────────
     * THROUGH BizQL, SO THE STAGE VOCABULARY IS THE OWNER'S OWN.
     *
     * This asked for `['lead', 'new_lead', 'prospect', 'enquiry']`. Pipeline
     * stages are PER USER, seeded by vertical at onboarding, so a fixed list is
     * a guess about somebody else's business — and measured against live data
     * on 2026-12-04 the guess caught ONE of the eight stage keys in use:
     *
     *   `inquiry`   6 contacts, 3 accounts — MISSED; the list spelled it `enquiry`
     *   `trial`     7 contacts            — MISSED
     *   `prospect`  0 contacts, ever      — it is a stage TYPE, not a key
     *   `new_lead`  0 contacts, ever
     *
     * `{ $semantic: 'lead' }` is the fix, and the catalog already carries it:
     * `contacts.stage` declares `semanticColumn: 'stage_type'`, so the compiler
     * resolves the term into THIS owner's own stage keys. The catalog's own
     * comment names this exact case — "a contact's stage is whatever this
     * business called it: `inquiry` here, labelled 'פנייה'".
     *
     * `prospect` as well as `lead`: someone who enquired and someone who was
     * qualified and then went quiet are both cold leads.
     *
     * ONE ACCOUNT LOSES A FINDING, AND THAT IS CORRECT. The dry-run diff showed
     * `n=2` disappearing for an account with four contacts in stage `lead` and
     * ZERO rows in `crm_pipeline_stages`. The compiler resolves the term
     * through `stage_type`, so nothing configured means nothing matched — and
     * its own comment defends that: "a business with no 'past client' stage
     * genuinely has no past clients."
     *
     * Checked before accepting it: that is the ONLY account on the platform
     * with contacts and no pipeline, and it has `onboarding_completed = false`.
     * Onboarding seeds the stages, so every real business has four to six.
     * "Contacts but no pipeline" is not a product state, and classifying a
     * contact by string-matching its stage key would be the guess this whole
     * declaration exists to avoid.
     *
     * AND THE TENANT BOUNDARY IS NO LONGER THIS FILE'S JOB. The compiler forces
     * `user_id` on the outer query and every sub-query, from the context rather
     * than from anything the query could say — which is the whole reason BizQL
     * exists, per its own header: "29 independent chances to forget the only
     * tenant boundary the product has."
     * ─────────────────────────────────────────────────────────────────────────
     */
    const leadResult = await runBusinessQuery(
      {
        op: 'find',
        entity: 'contacts',
        where: [{ field: 'stage', op: 'in', value: [{ $semantic: 'lead' }, { $semantic: 'prospect' }] }],
        select: ['id', 'first_name', 'last_name', 'email', 'stage', 'created_at'],
        limit: COLD_LEAD_CEILING,
      } as FindQuery,
      { userId, consumer: 'detector' }
    );

    /*
     * `QueryResult` is a union of the four op results, so it is narrowed rather
     * than cast: a `find` always returns a `FindResult`, and asserting that in
     * one place is better than a cast at every read below.
     */
    const found = leadResult as FindResult;

    const leads = (found.rows ?? []) as Array<{
      id: string;
      first_name: string | null;
      last_name: string | null;
      email: string | null;
      stage: string;
      created_at: string;
    }>;
    if (leads.length === 0) {
      this.logDetection(userId, null);
      return null;
    }

    /*
     * Recent activity for those leads, also through BizQL.
     *
     * The second of this detector's two reads, so nothing here touches a table
     * directly any more and the tenant boundary is the compiler's throughout.
     *
     * `activity_date is not null` matters as much here as it did in
     * `crm_engagement_decay`, where an undated row sorted FIRST under
     * `DESC` — Postgres puts nulls first — and became "the latest activity",
     * reporting a client silent since 1970. This read only asks whether any
     * activity is recent, so an undated row could only make a cold lead look
     * warm; still excluded, because an absent date is not a recent one.
     */
    const leadIds = leads.map((l) => l.id);
    const activityResult = (await runBusinessQuery(
      {
        op: 'find',
        entity: 'activities',
        where: [
          { field: 'contact_id', op: 'in', value: leadIds },
          { field: 'activity_date', op: 'gte', value: coldDate.toISOString() },
          { field: 'activity_date', op: 'is_not_null' },
        ],
        select: ['contact_id', 'activity_date'],
        limit: ACTIVITY_CEILING,
      } as FindQuery,
      { userId, consumer: 'detector' }
    )) as FindResult;

    const activities = activityResult.rows as Array<{ contact_id: string }>;

    // Find leads with recent activity
    const activeLeadIds = new Set(activities?.map((a) => a.contact_id) || []);

    // Quiet leads = leads without recent activity
    const quietLeads = leads.filter((lead) => {
      // If lead was created after the cold threshold, it's not cold yet
      if (new Date(lead.created_at) > coldDate) {
        return false;
      }
      return !activeLeadIds.has(lead.id);
    });

    /*
     * Cold = quiet AND nothing planned (FU-2). Asked only about the quiet
     * ones, so the read stays small; it throws rather than excluding nobody.
     */
    const withNextStep = await contactsWithANextStep(
      userId,
      new Date(),
      quietLeads.map((lead) => lead.id)
    );
    const coldLeads = quietLeads.filter((lead) => !withNextStep.has(lead.id));

    if (coldLeads.length === 0) {
      this.logDetection(userId, null);
      return null;
    }

    // Calculate severity
    const severity = this.definition.severityFn(coldLeads.length, 0);

    // Estimate impact: avg deal value × conversion rate × cold leads
    // This business's own figure, not a constant — see BaseDetector.
    const avgDealValue = await this.resolveAverageDealValue(userId);
    // This business's own rate, from who has actually paid it — null when
    // there is too little history to divide. See BaseDetector.
    const conversionRate = await this.resolveLeadConversionRate(userId);
    const estimatedLoss =
      avgDealValue === null || conversionRate === null
        ? undefined
        : coldLeads.length * avgDealValue * conversionRate;

    const result = this.createDetectionResult({
      severity,
      metricKey: 'conversion.cold_leads_count',
      currentValue: coldLeads.length,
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
      affectedEntityIds: coldLeads.map((l) => l.id),
      affectedCount: coldLeads.length,
      estimatedImpactUsd: estimatedLoss,
      impactDirection: 'opportunity',
      impactPeriod: 'monthly',
      processParameters: {
        days_threshold: daysThreshold,
        tone: 'friendly',
        contact_ids: coldLeads.map((l) => l.id),
        contact_names: coldLeads.map((l) =>
          `${l.first_name || ''} ${l.last_name || ''}`.trim() || l.email
        ),
      },
    });

    this.logDetection(userId, result);
    return result;
  }
}
