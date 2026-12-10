/**
 * Customer With No Next Step
 *
 * Something happened with this person, and nothing is scheduled to happen next.
 * No future booking, no open task, no movement — they are not stuck at a stage
 * anyone is watching, they have simply stopped having a future.
 *
 * This is the safety net, and it is deliberately the broadest detector in the
 * catalogue. Every other detector encodes a specific failure someone thought of
 * in advance: a lead going cold, an invoice aging, a package ending. This one
 * asks the question those all share — is anything going to happen to this
 * person? — so it catches the cases nobody enumerated.
 *
 * Because it is broad it is also the easiest to make annoying, so four things
 * are excluded rather than reported:
 *
 *  - People who have gone quiet for good. A past client or a lost lead has no
 *    next step BY DESIGN; reporting them would make the card a list of everyone
 *    the business has ever finished with.
 *  - People the owner has made a client (OD-1, 2026-12-10; definition version
 *    2). The owner moved one lead to "active" and the card kept counting them:
 *    moving someone to a client stage IS the owner handling them, and OD-6
 *    says a handled issue must not alert again. `conv_pipeline_stuck` already
 *    excluded clients; the two now agree.
 *  - People nothing has ever happened to. Without a first event there is no
 *    "next" to be missing — that is an empty CRM, not a dropped thread.
 *  - The first few days. A person who enquired this morning does not need a
 *    scheduled next step yet, and saying so would fire on every new lead.
 *
 * @see docs/architecture/BUSINESS_OS_INSIGHTS_MODULE.md
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { BaseDetector } from './BaseDetector';
import { detectorRows } from '../detectorQuery';
import { contactsWithANextStep } from '../nextStep';
import { DETECTOR_DEFINITION_VERSIONS } from '../definitionVersions';
import { CLIENT_STAGE_TYPES } from '@/lib/crm/StageTypeUtils';
import type { DetectorDefinition, DetectionResult, InsightSeverity } from '../types';

/**
 * Stage types that are SUPPOSED to have no next step.
 *
 * Read from `crm_pipeline_stages.stage_type` rather than the stage key, because
 * stage keys are invented per account by onboarding and cannot be enumerated —
 * the type is always one of a handful and is what carries the meaning.
 */
const TERMINAL_STAGE_TYPES = new Set(['past_client', 'lost', 'archived']);

/**
 * And the stage types the owner has already acted on (OD-1): a client is
 * somebody the owner has decided about, not somebody falling through.
 */
const HANDLED_STAGE_TYPES = new Set<string>([...TERMINAL_STAGE_TYPES, ...CLIENT_STAGE_TYPES]);

/** Below this, a person is too new to be missing a next step. */
const GRACE_DAYS = 3;

/** How far back something must have happened for the thread to count as live. */
const LOOKBACK_DAYS = 45;

interface ContactRow {
  id: string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  stage: string | null;
  created_at: string | null;
}

export class ConvNoNextStepDetector extends BaseDetector {
  definition: DetectorDefinition = {
    id: 'conv_no_next_step',
    name: 'No Next Step',
    category: 'conversion',
    description: 'Finds people who had activity but have nothing scheduled to happen next',

    watchedMetrics: ['conversion.pipeline_velocity'],
    documentsEventTypes: [],

    baselineWindow: 'month',
    thresholdType: 'absolute',
    threshold: 0,
    direction: 'above',
    /*
     * Three, not one. This is a pattern detector, not an alert: one person
     * between steps is ordinary business, several at once is a process leak —
     * and the recommendation ("these may fall through the cracks") only makes
     * sense about a group.
     */
    minSamples: 3,

    /*
     * The base signature is (delta, baseline); only the count carries meaning
     * here, so the second is named and ignored rather than dropped — the
     * interface is shared and a one-argument function does not satisfy it.
     */
    severityFn: (count: number, _baseline: number): InsightSeverity => {
      if (count >= 15) return 'high';
      if (count >= 8) return 'medium';
      return 'low';
    },

    // Existing process — this is exactly the nudge it was built for.
    pairedProcessId: 'send_followup_nudge',
    /*
     * Runs even while this category's vector is dark, because a person with nothing scheduled next is in that state regardless of how
     * much traffic the website has ever had, and the `conv` vector gates on
     * visitors — which would silence this for every business without a website.
     */
    ignoresVectorMaturity: true,

    eligibleForAutomation: true,
    /* Version 2 from OD-1 (clients excluded). See `definitionVersions.ts`. */
    definitionVersion: DETECTOR_DEFINITION_VERSIONS.conv_no_next_step,
    cooldownHours: 72,
  };

  constructor(supabase: SupabaseClient) {
    super(supabase);
  }

  async evaluate(userId: string): Promise<DetectionResult | null> {
    if (await this.isOnCooldown(userId)) {
      this.logDetection(userId, null);
      return null;
    }

    const now = new Date();
    const lookback = new Date(now.getTime() - LOOKBACK_DAYS * 86_400_000).toISOString();
    const graceCutoff = new Date(now.getTime() - GRACE_DAYS * 86_400_000).toISOString();

    /*
     * Still one `Promise.all`, and each read still names ITSELF when it fails.
     *
     * The error checks below used to read `result.error` per read, and the
     * message they produced is the thing worth keeping: an empty exclusion here
     * does not under-report, it OVER-reports -- everyone with a booking would
     * be listed as having no next step -- so each read bails out loudly rather
     * than quietly contributing nothing. `detectorRows` throws instead of
     * returning an error, and a bare `Promise.all` would reject with whichever
     * one lost the race and no idea which source it was. `named` restores that.
     */
    const named = <T>(source: string, read: Promise<T[]>): Promise<T[]> =>
      read.catch((err: unknown) => {
        throw new Error(
          `no_next_step: ${source} unreadable — ${err instanceof Error ? err.message : String(err)}`
        );
      });

    const [contacts, stages, activity, withNextStep] = await Promise.all([
      detectorRows<ContactRow>(userId, {
        entity: 'contacts',
        where: [{ field: 'created_at', op: 'lt', value: graceCutoff }],
        select: ['id', 'first_name', 'last_name', 'email', 'stage', 'created_at'],
      }),

      named(
        'crm_pipeline_stages',
        detectorRows<{ stage_key: string | null; stage_type: string | null }>(userId, {
          entity: 'pipeline_stages',
          select: ['stage_key', 'stage_type'],
        })
      ),

      // Anything at all having happened, recently.
      named(
        'crm_activities',
        detectorRows<{ contact_id: string | null; activity_date: string | null }>(userId, {
          entity: 'activities',
          where: [{ field: 'activity_date', op: 'gte', value: lookback }],
          select: ['contact_id', 'activity_date'],
        })
      ),

      /*
       * A future they already have, or one the owner has written down: the
       * shared definition of a next step (SA RR-6), the same two reads this
       * file used to hold inline, so `crm_cold_leads` and
       * `conv_pipeline_stuck` mean exactly what this means. It names its own
       * source when a read fails, as `named` does here.
       */
      contactsWithANextStep(userId, now),
    ]);

    const handledStages = new Set(
      stages
        .filter(row => HANDLED_STAGE_TYPES.has(String(row.stage_type)))
        .map(row => String(row.stage_key))
    );

    const hadActivity = new Set(
      activity.map(row => String(row.contact_id)).filter(Boolean)
    );
    const stranded = contacts.filter(contact => {
      if (contact.stage && handledStages.has(contact.stage)) return false;
      if (withNextStep.has(contact.id)) return false;

      // Something has to have happened. A contact created inside the lookback
      // counts as its own first event — being added IS the thing that happened.
      const createdRecently = contact.created_at ? contact.created_at >= lookback : false;
      return hadActivity.has(contact.id) || createdRecently;
    });

    if (stranded.length < this.definition.minSamples) {
      this.logDetection(userId, null);
      return null;
    }

    const severity = this.definition.severityFn(stranded.length, 0);
    const estimatedImpact = await this.opportunityValue(userId, stranded.length);

    const result = this.createDetectionResult({
      severity,
      metricKey: 'conversion.pipeline_velocity',
      currentValue: stranded.length,
      baselineValue: 0,
      thresholdValue: this.definition.minSamples,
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
      affectedEntityIds: stranded.map(c => c.id),
      affectedCount: stranded.length,
      estimatedImpactUsd: estimatedImpact,
      impactDirection: 'opportunity',
      impactPeriod: 'monthly',
      processParameters: {
        contact_ids: stranded.map(c => c.id),
        contacts: stranded.slice(0, 10).map(c => ({
          id: c.id,
          name: [c.first_name, c.last_name].filter(Boolean).join(' ').trim() || c.email,
          stage: c.stage,
        })),
      },
    });

    this.logDetection(userId, result);
    return result;
  }

  /**
   * What this many stranded people are plausibly worth.
   *
   * Priced from THIS business's own services rather than a constant. Several
   * detectors in this catalogue hardcode a $300 deal value, which is wrong for
   * a £40 barber and wronger for a £6,000 programme, and the figure is shown to
   * the owner as money. A conservative conversion fraction is applied because
   * these are people who might be recovered, not orders already placed.
   */
  private async opportunityValue(userId: string, count: number): Promise<number | undefined> {
    let data: Array<{ price: unknown }>;
    try {
      data = await detectorRows<{ price: unknown }>(userId, {
        entity: 'services',
        where: [{ field: 'is_active', op: 'eq', value: true }],
        select: ['price'],
      });
    } catch {
      // Unknown, not zero: the caller treats undefined as "no figure to show".
      return undefined;
    }

    if (data.length === 0) return undefined;

    const prices = data
      .map(row => (typeof row.price === 'number' ? row.price : parseFloat(String(row.price))))
      .filter(price => Number.isFinite(price) && price > 0);

    if (prices.length === 0) return undefined;

    /*
     * The share that actually converts, measured — not a literal 0.2.
     *
     * This multiplied by an invented 20% and showed the product to the owner as
     * money they could recover. `resolveLeadConversionRate` answers it from
     * this business's own contacts, and answers null when there is not enough
     * history to say — in which case there is no figure at all.
     */
    const conversionRate = await this.resolveLeadConversionRate(userId);
    if (conversionRate === null) return undefined;

    const average = prices.reduce((sum, price) => sum + price, 0) / prices.length;
    return Math.round(count * average * conversionRate * 100) / 100;
  }
}
