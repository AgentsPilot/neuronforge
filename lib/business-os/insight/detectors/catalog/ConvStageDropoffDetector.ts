/**
 * Where People Stop Moving
 *
 * The brief calls this the most important insight in the set, and it is the one
 * that needs history rather than a snapshot: "18 completed consultations this
 * month, 7 bought a package, 11 stopped after the consultation" cannot be
 * answered by looking at where people are NOW. It needs to know where they were
 * and whether they moved.
 *
 * That history was read from `crm_activities` rows of type `stage_changed`, on
 * the belief that every stage change writes one. Only the manual contact edit
 * ever did, so the table held fourteen rows across the whole platform and this
 * detector could not fire on any account. It reads `business_events` now, where
 * `trg_contact_events` records every stage change from a database trigger
 * whatever moved it. See the note at the top of `stageFlow.ts`.
 *
 * What it reports is a cohort, not a standing count. `ConvPipelineStuckDetector`
 * already says "these people are sitting in a stage"; this says "of everyone who
 * reached this stage, THIS fraction never went further" — which is the number
 * that identifies a broken step rather than a slow week.
 *
 * @see docs/architecture/BUSINESS_OS_INSIGHTS_MODULE.md
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { BaseDetector } from './BaseDetector';
import { createLogger } from '@/lib/logger';
import type { DetectorDefinition, DetectionResult, InsightSeverity } from '../types';
import {
  computeStageFlow,
  parseStageMoveFromEvent,
  TERMINAL_STAGE_TYPES,
  type StageMove,
  type StageRank,
} from '../../stageFlow';

const logger = createLogger({ module: 'ConvStageDropoffDetector' });

/** How far back a cohort is gathered from. */
const WINDOW_DAYS = 60;

/**
 * Long enough that not having moved means something.
 *
 * Without it the newest arrivals — people who reached the stage yesterday and
 * are behaving perfectly normally — would be counted as having stopped, and the
 * stage nearest the top of the funnel would always look like the worst leak.
 */
const SETTLE_DAYS = 7;

/** Below this the fraction is arithmetic, not evidence. */
const MIN_COHORT = 5;

/** Report only when this much of the cohort went nowhere. */
const LEAK_RATE = 0.5;

/** How much stage history one evaluation reads, at most. */
const STAGE_EVENT_CEILING = 5000;

/** One read's worth: the 1,000-row ceiling (FF1-R1). */
const STAGE_EVENT_PAGE = 1000;

/**
 * Stages where stopping is the correct outcome.
 *
 * Moved into `stageFlow.ts` and imported, so this detector and the funnel map
 * read the same list. They answer the same question about the same pipeline,
 * and two copies would eventually disagree — this card naming a stage the
 * diagram had just drawn green.
 */
const TERMINAL_TYPES = TERMINAL_STAGE_TYPES;

export class ConvStageDropoffDetector extends BaseDetector {
  definition: DetectorDefinition = {
    id: 'conv_stage_dropoff',
    name: 'Where People Stop Moving',
    category: 'conversion',
    description: 'Finds the stage people reach and never move past',

    watchedMetrics: ['conversion.stage_progression_rate'],
    documentsEventTypes: [],

    baselineWindow: 'month',
    thresholdType: 'percent_change',
    threshold: LEAK_RATE * 100,
    direction: 'above',
    minSamples: MIN_COHORT,

    severityFn: (stuckRate: number, stuckCount: number): InsightSeverity => {
      if (stuckRate >= 80 && stuckCount >= 10) return 'high';
      if (stuckRate >= 70 || stuckCount >= 10) return 'medium';
      return 'low';
    },

    pairedProcessId: 'send_followup_nudge',
    /*
     * Runs even while this category's vector is dark, because the cohort is its own baseline: this compares people who reached a stage
     * against each other, not this month against last, so it needs no history
     * beyond the window it already requires.
     */
    /*
     * `stage_progression_rate` is a cohort rate. The file header says it needs
     * history rather than a snapshot, and then exempted itself from the gate
     * that enforces exactly that.
     */
    claimType: 'rate',

    eligibleForAutomation: true,
    cooldownHours: 168,
  };

  constructor(supabase: SupabaseClient) {
    super(supabase);
  }

  /**
   * The window's stage history, oldest first, up to `STAGE_EVENT_CEILING`.
   *
   * Raised with the creations: ascending order keeps the oldest rows, so a
   * truncated read keeps arrivals and drops the moves out of them, turning a
   * healthy funnel into a reported blockage. Read in pages of
   * `STAGE_EVENT_PAGE` because no single read may fetch more than 1,000 rows
   * (FF1-R1, `rangeCap.source.guard`). Same `{ data, error }` shape as the one
   * call it replaces.
   */
  private async readStageEvents(
    userId: string,
    windowStart: string
  ): Promise<{ data: Record<string, unknown>[] | null; error: unknown }> {
    const rows: Record<string, unknown>[] = [];
    for (let offset = 0; offset < STAGE_EVENT_CEILING; offset += STAGE_EVENT_PAGE) {
      const size = Math.min(STAGE_EVENT_PAGE, STAGE_EVENT_CEILING - offset);
      const { data, error } = await this.supabase
        .from('business_events')
        .select('event_type, contact_id, metadata, created_at')
        .eq('user_id', userId)
        .in('event_type', ['contact.created', 'contact.stage_changed'])
        .gte('created_at', windowStart)
        .order('created_at', { ascending: true })
        .range(offset, offset + size - 1);

      if (error) return { data: null, error };
      rows.push(...((data ?? []) as Record<string, unknown>[]));
      if (!data || data.length < size) break;
    }
    return { data: rows, error: null };
  }

  async evaluate(userId: string): Promise<DetectionResult | null> {
    if (await this.isOnCooldown(userId)) {
      this.logDetection(userId, null);
      return null;
    }

    const now = Date.now();
    const windowStart = new Date(now - WINDOW_DAYS * 86_400_000).toISOString();

    const [activityResult, stagesResult] = await Promise.all([
      /* Trigger-written, so no code path can forget to log a move — and
         creations count as arrivals, or the first stage has a cohort of zero
         and can never be judged. See the note at the top of `stageFlow.ts`. */
      this.readStageEvents(userId, windowStart),

      this.supabase
        .from('crm_pipeline_stages')
        // `position` decides what counts as FORWARD — without it, being marked
        // lost would read as having moved on.
        .select('stage_key, stage_label, stage_type, position')
        .eq('user_id', userId),
    ]);

    if (activityResult.error) throw activityResult.error;
    if (stagesResult.error) throw stagesResult.error;

    const moves = (activityResult.data ?? [])
      .map(row => parseStageMoveFromEvent(row as Record<string, unknown>))
      .filter((move): move is StageMove => move !== null);

    if (moves.length === 0) {
      this.logDetection(userId, null);
      return null;
    }

    const stageMeta = new Map(
      (stagesResult.data ?? []).map(row => [
        String(row.stage_key),
        { label: String(row.stage_label ?? row.stage_key), type: String(row.stage_type ?? '') },
      ])
    );

    /*
     * The cohort maths the funnel map draws its connectors from.
     *
     * Shared rather than repeated: this detector and the map answer the same
     * question about the same funnel, and two implementations of it would
     * eventually disagree — the card naming a stage the diagram had drawn
     * green. `computeStageFlow` also knows things this copy did not, notably
     * that moving to a lost stage is not progress.
     */
    const ranks: StageRank[] = (stagesResult.data ?? []).map(row => ({
      stageKey: String(row.stage_key),
      position: Number(row.position ?? 0),
      type: row.stage_type as string | null,
    }));

    const flows = computeStageFlow(moves, {
      now,
      settleDays: SETTLE_DAYS,
      windowDays: WINDOW_DAYS,
      ranks,
    });

    let worst: {
      stage: string;
      label: string;
      cohort: number;
      stuck: string[];
      rate: number;
    } | null = null;

    for (const flow of flows) {
      const meta = stageMeta.get(flow.stageKey);
      if (meta && TERMINAL_TYPES.has(meta.type)) continue;
      if (flow.arrived < MIN_COHORT) continue;

      const rate = flow.stuck / flow.arrived;
      if (rate < LEAK_RATE) continue;

      if (!worst || flow.stuck > worst.stuck.length) {
        worst = {
          stage: flow.stageKey,
          label: meta?.label ?? flow.stageKey,
          cohort: flow.arrived,
          stuck: flow.stuckIds,
          rate,
        };
      }
    }

    if (!worst) {
      this.logDetection(userId, null);
      return null;
    }

    const stuckRate = Math.round(worst.rate * 100);
    const severity = this.definition.severityFn(stuckRate, worst.stuck.length);
    const estimatedImpact = await this.opportunityValue(userId, worst.stuck.length);

    logger.info(
      { userId, stage: worst.stage, cohort: worst.cohort, stuck: worst.stuck.length },
      'Stage drop-off detected'
    );

    const result = this.createDetectionResult({
      severity,
      metricKey: 'conversion.stage_progression_rate',
      // The rate that was breached, so the card can state it.
      currentValue: stuckRate,
      baselineValue: Math.round(LEAK_RATE * 100),
      thresholdValue: Math.round(LEAK_RATE * 100),
      percentChange: stuckRate - Math.round(LEAK_RATE * 100),
      direction: 'above',
      affectedEntityType: 'contact',
      affectedEntityIds: worst.stuck,
      affectedCount: worst.stuck.length,
      estimatedImpactUsd: estimatedImpact,
      impactDirection: 'opportunity',
      impactPeriod: 'monthly',
      processParameters: {
        stage_key: worst.stage,
        stage_label: worst.label,
        cohort_size: worst.cohort,
        stuck_count: worst.stuck.length,
        stuck_rate_percent: stuckRate,
        window_days: WINDOW_DAYS,
        contact_ids: worst.stuck.slice(0, 20),
      },
    });

    this.logDetection(userId, result);
    return result;
  }

  /** Priced from this business's own services — see ConvNoNextStepDetector. */
  private async opportunityValue(userId: string, count: number): Promise<number | undefined> {
    const { data, error } = await this.supabase
      .from('scheduling_services')
      .select('price')
      .eq('user_id', userId)
      .eq('is_active', true);

    if (error || !data?.length) return undefined;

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
