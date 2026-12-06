/**
 * Insight Prioritizer
 *
 * Scores and ranks insights for surfacing to users.
 * Uses a weighted formula considering severity, money impact, recency, actionability, and user preferences.
 *
 * @see docs/INSIGHT_SYSTEM_PLAN.md Section 4
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { createLogger } from '@/lib/logger';
import type { DetectionResult, InsightSeverity, SEVERITY_WEIGHTS } from '../detectors/types';
import { mayRaiseAgain, type LatestInsightForDetector } from '../lifecycle/mayRaiseAgain';
import { OPEN_STATUSES } from '../openStatuses';
import { concernMultiplier, type RecordedConcerns } from './whatSheCaresAbout';

const logger = createLogger({ module: 'InsightPrioritizer' });

// ===========================
// Types
// ===========================

export interface OwnerHistory {
  /**
   * Detector ID -> what she did with that detector's cards.
   *
   * ⚠️ `automated` AND `viewed` WERE MISSING, and they are most of the data.
   * On the reporting account: 53 `viewed` rows across 24 detectors and 10
   * `automated` across 4, against 5 `acted` across 3 and 3 `dismissed`. So the
   * preference term read 8 of 71 rows and scored everything else neutral.
   *
   * `automated` is the STRONGEST form of acting — she handed the work to an
   * agent — and was counted as nothing: `conv_pipeline_stuck`, with 6
   * automated, scored exactly as if she had never seen it. `viewed` with no
   * disposition is the only signal for a card she reads and leaves, and
   * without it that was indistinguishable from a card never shown.
   */
  detectorActions: Map<
    string,
    { acted: number; dismissed: number; snoozed: number; automated: number; viewed: number }
  >;
  /** Average monthly revenue for normalization. Null when it was never measured. */
  monthlyRevenue: number | null;
  /**
   * What onboarding recorded she wants, for ordering only.
   *
   * Not her words — no question feeds these fields; see `learn/types.ts` on
   * `OnboardingPart`. Null when the profile could not be read, which must cost
   * nothing: `concernMultiplier` returns 1 for an empty set.
   */
  concerns: RecordedConcerns;
}

export interface BusinessContext {
  /**
   * The business's average monthly revenue, or NULL when it has never been
   * measured. Never a default: see `loadBusinessContext`. A null here makes
   * `calculateMoneyScore` return its neutral value, so the money term stops
   * influencing the ranking rather than influencing it with a guess.
   */
  monthlyRevenue: number | null;
  /** User's timezone for recency calculations */
  timezone?: string;
}

export interface PrioritizedInsight {
  /** Original detection result */
  detection: DetectionResult;
  /** Computed priority score (0-100) */
  score: number;
  /** Score breakdown */
  breakdown: {
    severityScore: number;
    moneyScore: number;
    recencyScore: number;
    actionScore: number;
    preferenceScore: number;
  };
}

// ===========================
// Constants
// ===========================

const SEVERITY_WEIGHTS_MAP: Record<InsightSeverity, number> = {
  critical: 1.0,
  high: 0.75,
  medium: 0.5,
  low: 0.25,
};

/**
 * Score weights (must sum to 100)
 */
const SCORE_WEIGHTS = {
  severity: 30,      // 30% - How severe is the issue
  money: 25,         // 25% - How much money is at stake
  recency: 20,       // 20% - How recent is the detection
  actionability: 15, // 15% - Can we do something about it
  preference: 10,    // 10% - User's historical preferences
};

/**
 * What a finding's score is multiplied by when an agent already covers it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A MULTIPLIER, DELIBERATELY NOT A SIXTH WEIGHT.
 *
 * Two reasons. `SCORE_WEIGHTS` must sum to 100, so adding a term means
 * re-tuning the other five and every ranking anybody has looked at moves at
 * once. And a weight would let a `critical` covered finding still outrank an
 * uncovered one, which is the opposite of the point: the owner's attention
 * should go to what nothing else is going to do.
 *
 * 0.4 demotes without silencing. A covered finding is still TRUE and still
 * shown — `gaps/coverage.ts` is explicit that hiding a gap because an agent
 * exists is the wrong answer, and suppression would also starve the automation
 * queue, which is built from the same `findGaps` call. It simply ranks below
 * work nobody is doing.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const COVERED_SCORE_MULTIPLIER = 0.4;

/**
 * What a detector she has never been shown scores on preference.
 *
 * Mid-range, so a new detector neither benefits nor suffers from having no
 * history. Anything lower would make a finding's first appearance its quietest.
 */
const NEUTRAL_PREFERENCE = 0.5;

/**
 * The floor under the preference term.
 *
 * This signal feeds itself: a detector she leaves ranks lower, is shown less,
 * and is therefore left more. Without a floor that is a demotion which makes
 * itself true — the same shape as hiding work from the sweep that was meant to
 * do it. 0.2 lets a consistently-ignored subject still surface on severity and
 * money, which is what must happen when it is her overdue invoices she has been
 * scrolling past.
 */
const MIN_PREFERENCE = 0.2;

/**
 * Cooldown hours by detector category
 */
const CATEGORY_COOLDOWNS: Record<string, number> = {
  cash_flow: 24,
  retention: 168,
  sales: 24,
  operations: 168,
  acquisition: 72,
  conversion: 72,
  pricing: 168,
};

// ===========================
// InsightPrioritizer
// ===========================

export class InsightPrioritizer {
  private supabase: SupabaseClient;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  /**
   * Calculate priority score for a single detection
   */
  calculateScore(
    detection: DetectionResult,
    history: OwnerHistory,
    context: BusinessContext
  ): number {
    const breakdown = this.getScoreBreakdown(detection, history, context);

    return (
      breakdown.severityScore +
      breakdown.moneyScore +
      breakdown.recencyScore +
      breakdown.actionScore +
      breakdown.preferenceScore
    );
  }

  /**
   * Get detailed score breakdown
   */
  getScoreBreakdown(
    detection: DetectionResult,
    history: OwnerHistory,
    context: BusinessContext
  ): PrioritizedInsight['breakdown'] {
    // Severity score (30%)
    const severityScore = SEVERITY_WEIGHTS_MAP[detection.severity] * SCORE_WEIGHTS.severity;

    // Money impact score (25%)
    const moneyScore = this.calculateMoneyScore(detection, context) * SCORE_WEIGHTS.money;

    // Recency score (20%)
    const recencyScore = this.calculateRecencyScore(detection.detectedAt) * SCORE_WEIGHTS.recency;

    // Actionability score (15%)
    const actionScore = detection.pairedProcessId
      ? SCORE_WEIGHTS.actionability
      : SCORE_WEIGHTS.actionability * 0.33;

    // Preference score (10%)
    const preferenceScore = this.calculatePreferenceScore(detection.detectorId, history) * SCORE_WEIGHTS.preference;

    return {
      severityScore,
      moneyScore,
      recencyScore,
      actionScore,
      preferenceScore,
    };
  }

  /**
   * Calculate money impact score (0-1)
   */
  private calculateMoneyScore(detection: DetectionResult, context: BusinessContext): number {
    /*
     * Neutral when either side is missing, so the term neither lifts nor sinks
     * the score. `monthlyRevenue` is null on a business whose revenue was never
     * measured — it used to be 5000, which ranked real findings against an
     * invented turnover.
     */
    if (!detection.estimatedImpactUsd || !context.monthlyRevenue) {
      return 0.5;
    }

    // Normalize impact relative to monthly revenue
    const impactRatio = detection.estimatedImpactUsd / context.monthlyRevenue;

    // Use a logarithmic scale to prevent outliers from dominating
    // 1% of revenue = 0.5, 10% = 0.8, 50%+ = 1.0
    if (impactRatio >= 0.5) return 1.0;
    if (impactRatio >= 0.1) return 0.8;
    if (impactRatio >= 0.05) return 0.7;
    if (impactRatio >= 0.01) return 0.5;
    if (impactRatio >= 0.001) return 0.3;
    return 0.1;
  }

  /**
   * Calculate recency score (0-1)
   * More recent detections score higher
   */
  private calculateRecencyScore(detectedAt: Date): number {
    const hoursSince = (Date.now() - detectedAt.getTime()) / (1000 * 60 * 60);

    // Last hour = 1.0, 6 hours = 0.8, 24 hours = 0.5, 72+ hours = 0.1
    if (hoursSince <= 1) return 1.0;
    if (hoursSince <= 6) return 0.8;
    if (hoursSince <= 24) return 0.5;
    if (hoursSince <= 72) return 0.3;
    return 0.1;
  }

  /**
   * Calculate preference score based on user history (0-1)
   */
  private calculatePreferenceScore(detectorId: string, history: OwnerHistory): number {
    const actions = history.detectorActions.get(detectorId);

    /*
     * Neutral for a detector she has never been shown. Not a penalty: a card
     * she has never seen has told us nothing, and starting new detectors below
     * old ones would mean a finding's first appearance is also its quietest.
     */
    if (!actions) return NEUTRAL_PREFERENCE;

    /*
     * ─────────────────────────────────────────────────────────────────────────
     * EVERY DISPOSITION COUNTS, INCLUDING THE TWO THAT DID NOT.
     *
     * `automated` is the strongest act she can take — she handed the work to
     * an agent and it is still running — and scored as nothing, so
     * `conv_pipeline_stuck` with 6 automated ranked as if she had never seen
     * it. `viewed` with no disposition is the ONLY signal for a card she reads
     * and leaves, and without it that was indistinguishable from a card never
     * shown.
     *
     * The dispositions are not strictly subsets of `viewed`: a card acted on
     * from the daily email was never marked viewed. So `left` is floored at
     * zero rather than assumed non-negative.
     *
     * ⚠️ `automated` LIFTS HERE WHILE COVERAGE DEMOTES, AND BOTH ARE RIGHT.
     * They answer different questions: this one is "does she engage with this
     * subject", and `COVERED_SCORE_MULTIPLIER` is "is anything already doing
     * the work". Coverage is ×0.4 against a 10-point preference term, so
     * coverage wins by a wide margin — which is the intended order of
     * priority, since the owner's attention belongs on what nothing else will
     * do. They are not in conflict and neither is a bug.
     * ─────────────────────────────────────────────────────────────────────────
     */
    const engaged = actions.acted + actions.automated;
    const left = Math.max(0, actions.viewed - engaged - actions.dismissed - actions.snoozed);
    const total = engaged + actions.dismissed + actions.snoozed + left;

    if (total === 0) return NEUTRAL_PREFERENCE;

    const engagedRate = engaged / total;
    const dismissRate = actions.dismissed / total;
    const leftRate = left / total;

    /*
     * ⚠️ FLOORED, BECAUSE THIS SIGNAL FEEDS ITSELF.
     *
     * A detector she leaves ranks lower, so it is shown less, so it is left
     * more — a demotion that makes itself true. The same shape as hiding work
     * from the automation sweep that was supposed to do it. `MIN_PREFERENCE`
     * keeps a repeatedly-ignored detector in the running on its own merits,
     * and the term is only 10 of 100 points in any case.
     *
     * Leaving a card weighs less than dismissing one: a dismissal is a
     * decision, while reading and moving on may mean she had already dealt
     * with it elsewhere. `learn/attention.ts` records the same caution in the
     * name `seenAndLeft`.
     */
    const score = NEUTRAL_PREFERENCE + engagedRate * 0.5 - dismissRate * 0.3 - leftRate * 0.15;

    return Math.max(MIN_PREFERENCE, Math.min(1, score));
  }

  /**
   * 1 when the owner is on their own, less when an agent is on it.
   *
   * Keyed on the detector's paired PROCESS rather than the detector, because
   * that is the join the platform already declares: fourteen detectors map to
   * four processes, and `automations/types.ts` says plainly that "the join is
   * on the PROCESS and not the detector". A detector with no paired process is
   * advice nothing can act on, so nothing can be covering it.
   */
  private coverageMultiplier(
    detection: DetectionResult,
    coveredDetectorIds?: ReadonlySet<string>
  ): number {
    if (!coveredDetectorIds || coveredDetectorIds.size === 0) return 1;

    return coveredDetectorIds.has(detection.detectorId) ? COVERED_SCORE_MULTIPLIER : 1;
  }

  /**
   * Prioritize and rank a list of detections
   */
  async prioritize(
    userId: string,
    detections: DetectionResult[],
    /*
     * The detectors whose work an agent is already handling.
     *
     * A resolved SET, not the coverage map, so this class stays free of the
     * registry: the detector-to-process-to-gap join lives with the coverage
     * face, which already holds every piece of it. `automations/types.ts` is
     * explicit that the join is "on the PROCESS and not the detector", and that
     * is one judgement belonging in one place.
     *
     * OPTIONAL, and absent means "assume nothing is covered" — the open
     * direction `NO_COVERAGE` exists to express. A caller that cannot read the
     * estate must never cause a finding to be demoted, because a demoted card
     * can fall off the end and never be discovered.
     */
    coveredDetectorIds?: ReadonlySet<string>
  ): Promise<PrioritizedInsight[]> {
    if (detections.length === 0) {
      return [];
    }

    // Load user context
    const context = await this.loadBusinessContext(userId);
    const history = await this.loadOwnerHistory(userId);

    // Score all detections
    const scored: PrioritizedInsight[] = detections.map((detection) => ({
      detection,
      score:
        this.calculateScore(detection, history, context) *
        this.coverageMultiplier(detection, coveredDetectorIds) *
        /*
         * A LIFT ONLY, NEVER A DEMOTION. Eight of nine live accounts have no
         * recorded concerns at all, so a penalty for "she did not mention
         * this" would demote nearly every finding on nearly every account.
         * See `whatSheCaresAbout.ts`.
         */
        concernMultiplier(detection.category, history.concerns),
      breakdown: this.getScoreBreakdown(detection, history, context),
    }));

    // Sort by score descending
    scored.sort((a, b) => b.score - a.score);

    // Apply deduplication (keep highest scored per category/entity)
    const deduplicated = this.deduplicate(scored);

    // Apply cooldowns
    const cooledDown = await this.applyCooldowns(userId, deduplicated);

    logger.info(
      {
        userId,
        inputCount: detections.length,
        outputCount: cooledDown.length,
        topScore: cooledDown[0]?.score,
      },
      'Prioritization complete'
    );

    return cooledDown;
  }

  /**
   * Load business context for a user
   */
  private async loadBusinessContext(userId: string): Promise<BusinessContext> {
    // Get average monthly revenue from derived_metrics
    const { data } = await this.supabase
      .from('derived_metrics')
      .select('value')
      .eq('user_id', userId)
      .eq('metric_key', 'cashflow.revenue_mtd')
      .order('period_end', { ascending: false })
      .limit(3);

    /*
     * NULL when revenue is unknown. Never a default.
     *
     * This fell back to 5000, and that figure then normalised the money term in
     * every score: a ₪600 finding on an account with no revenue history scored
     * as 12% of a monthly turnover nobody had measured. An invented denominator
     * ranking real advice is the same class as the 275% refund rate and the ₪0
     * impact line — a number standing in for one nobody has.
     *
     * The money term drops out instead, so ranking falls back to the terms that
     * are measured. Callers must treat null as "do not weigh money here".
     */
    const values = (data ?? [])
      .map(row => parseFloat((row as { value?: string | number | null }).value as string))
      .filter(value => Number.isFinite(value));

    return {
      monthlyRevenue: values.length > 0
        ? values.reduce((sum, value) => sum + value, 0) / values.length
        : null,
    };
  }

  /**
   * Load user's insight interaction history
   */
  private async loadOwnerHistory(userId: string): Promise<OwnerHistory> {
    const { data } = await this.supabase
      .from('owner_insight_history')
      .select('detector_id, action')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(100);

    const detectorActions = new Map<
      string,
      { acted: number; dismissed: number; snoozed: number; automated: number; viewed: number }
    >();

    if (data) {
      for (const row of data) {
        if (!row.detector_id) continue;

        const current = detectorActions.get(row.detector_id) || {
          acted: 0,
          dismissed: 0,
          snoozed: 0,
          automated: 0,
          viewed: 0,
        };

        if (row.action === 'acted') current.acted++;
        else if (row.action === 'dismissed') current.dismissed++;
        else if (row.action === 'snoozed') current.snoozed++;
        /* The two that were dropped. See `OwnerHistory`. */
        else if (row.action === 'automated') current.automated++;
        else if (row.action === 'viewed') current.viewed++;

        detectorActions.set(row.detector_id, current);
      }
    }

    // Get monthly revenue
    const context = await this.loadBusinessContext(userId);

    return {
      detectorActions,
      monthlyRevenue: context.monthlyRevenue,
      concerns: await this.loadRecordedConcerns(userId),
    };
  }

  /**
   * What onboarding recorded she wants, for ordering only.
   *
   * Nulls on any failure, and `concernMultiplier` returns 1 for nulls, so an
   * unreadable profile changes no ranking. That is the required direction: this
   * term can only ever LIFT a finding, so losing it costs an ordering nicety
   * and never buries anything.
   */
  private async loadRecordedConcerns(userId: string): Promise<RecordedConcerns> {
    try {
      const { data, error } = await this.supabase
        .from('business_profiles')
        .select('pain_points, goals')
        .eq('user_id', userId)
        .maybeSingle();

      if (error) throw error;

      const row = (data ?? {}) as { pain_points?: unknown; goals?: unknown };

      return {
        painPoints: Array.isArray(row.pain_points) ? (row.pain_points as string[]) : null,
        goals: Array.isArray(row.goals) ? (row.goals as string[]) : null,
        stated: await this.loadStatedPriorities(userId),
      };
    } catch (error) {
      logger.warn({ err: error, userId }, 'Could not read recorded concerns; ranking without them');
      return { painPoints: null, goals: null, stated: null };
    }
  }

  /**
   * What she said when asked, or null if she never was.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * READ SEPARATELY, AND IT DEGRADES RATHER THAN FAILS.
   *
   * `user_preferences.help_priorities` arrives with
   * `20261142_help_priorities_stated_by_the_owner.sql`, which is applied by
   * hand. Until it is, naming the column makes PostgREST reject the WHOLE
   * query — the trap CLAUDE.md records, and how a business with a full diary
   * once showed no times at all. So this is its own select: if the column is
   * missing, this read fails and the ranking falls back to the extracted
   * fields, which is precisely the behaviour that exists today.
   *
   * It is NOT folded into the `business_profiles` select above for the same
   * reason: one unknown column there would take the pain points down with it.
   *
   * `help_priorities_confirmed_at` is read but not returned. Its job is to
   * prove the answer is hers: a row with priorities and no timestamp was not
   * written by the question, so it is ignored rather than trusted.
   * ───────────────────────────────────────────────────────────────────────────
   */
  private async loadStatedPriorities(userId: string): Promise<string[] | null> {
    try {
      const { data, error } = await this.supabase
        .from('user_preferences')
        .select('help_priorities, help_priorities_confirmed_at')
        .eq('user_id', userId)
        .maybeSingle();

      if (error) throw error;

      const row = (data ?? {}) as {
        help_priorities?: unknown;
        help_priorities_confirmed_at?: unknown;
      };

      /* No timestamp, no provenance, no claim that she said it. */
      if (!row.help_priorities_confirmed_at) return null;

      return Array.isArray(row.help_priorities) ? (row.help_priorities as string[]) : [];
    } catch (error) {
      /*
       * Debug, not warn. Before the migration is applied this fires on every
       * run for every business, and a warn per business per night would be
       * noise that teaches operators to ignore the log.
       */
      logger.debug(
        { err: error, userId },
        'No stated help priorities available; ranking on the extracted fields'
      );
      return null;
    }
  }

  /**
   * One insight per detector, highest-scoring wins.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * The key was `category:affectedEntityType`, which is not a description of a
   * finding — it is a description of a SHAPE. Five conversion detectors all
   * report `conversion:contact`:
   *
   *   crm_cold_leads · conv_pipeline_stuck · conv_no_next_step
   *   conv_stage_dropoff · conv_service_rate_drop
   *
   * They answer five different questions, and four of them were discarded here
   * every run — not stored, not counted, not resolved, no row, no trace. The
   * owner never learned that people were stalling at a particular stage because
   * a cold-lead insight happened to score higher that day.
   *
   * A detector is the unit of a finding, and `createBatch` already refuses a
   * second open insight for the same detector, so keying on it is both the
   * honest grouping and the one the storage layer expects. Volume is bounded by
   * the top-N cap in `prioritize`, which is where a limit belongs — a visible
   * cut, not a silent collapse.
   * ───────────────────────────────────────────────────────────────────────────
   */
  private deduplicate(insights: PrioritizedInsight[]): PrioritizedInsight[] {
    const seen = new Map<string, PrioritizedInsight>();

    for (const insight of insights) {
      const key = insight.detection.detectorId;

      const existing = seen.get(key);
      if (!existing || insight.score > existing.score) {
        seen.set(key, insight);
      }
    }

    return Array.from(seen.values()).sort((a, b) => b.score - a.score);
  }

  /**
   * Drop detections whose finding is still inside its cooldown.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * TWO BUGS FIXED TOGETHER, BECAUSE THEY SHARED A CAUSE.
   *
   * 1. VIEWING FROZE THE CARD. This asked "is there a row whose
   *    `last_surfaced_at` is inside the window?" Every dashboard GET stamps
   *    that column, so an owner who opens My Advisor had their detection
   *    dropped here, before `createBatch` — and `restateIfChanged` therefore
   *    never ran. The card kept its wording and amount as first written while
   *    the invoices behind it were paid. `BaseDetector.isOnCooldown` was
   *    corrected for exactly this on 2026-11-15; this method was not, so the
   *    two disagreed about one question. Both now call `mayRaiseAgain`.
   *
   * 2. ONE QUERY PER DETECTION. The loop issued a round trip each, inside a
   *    cron with a 240s budget for every business on the platform. One query
   *    now covers them all.
   * ───────────────────────────────────────────────────────────────────────────
   */
  private async applyCooldowns(
    userId: string,
    insights: PrioritizedInsight[]
  ): Promise<PrioritizedInsight[]> {
    if (insights.length === 0) return [];

    const detectorIds = [...new Set(insights.map(i => i.detection.detectorId))];

    const { data, error } = await this.supabase
      .from('insights')
      .select('detector_id, status, detected_at, created_at')
      .eq('user_id', userId)
      .in('detector_id', detectorIds)
      .order('detected_at', { ascending: false });

    if (error) {
      /*
       * Unreadable history means we cannot prove anything is on cooldown.
       * Let them through: a refreshed card is recoverable, a card frozen by a
       * failed read is not, and nothing would say it had happened.
       */
      logger.warn(
        { err: error, userId, detectors: detectorIds.length },
        'Could not read insight history for cooldowns; evaluating all detections'
      );
      return insights;
    }

    /* Newest row per detector. The order above makes the first one seen the newest. */
    const newestByDetector = new Map<string, LatestInsightForDetector>();
    for (const row of data || []) {
      const key = (row as { detector_id?: string | null }).detector_id;
      if (typeof key !== 'string' || newestByDetector.has(key)) continue;
      newestByDetector.set(key, row as LatestInsightForDetector);
    }

    const now = new Date();
    const result: PrioritizedInsight[] = [];

    for (const insight of insights) {
      /*
       * The DETECTOR's interval first, the category map only as a fallback.
       *
       * This read the category map alone, so a detector asking for 336 hours
       * got its category's 168 and nobody could see why. Most values happened
       * to agree, which is how it went unnoticed.
       */
      const cooldownHours =
        insight.detection.cooldownHours ?? CATEGORY_COOLDOWNS[insight.detection.category] ?? 24;

      if (mayRaiseAgain(newestByDetector.get(insight.detection.detectorId), cooldownHours, now)) {
        result.push(insight);
      } else {
        logger.debug(
          { userId, detectorId: insight.detection.detectorId, cooldownHours },
          'Insight on cooldown'
        );
      }
    }

    return result;
  }

  /**
   * Get top N insights for immediate surfacing
   */
  async getTopInsights(
    userId: string,
    detections: DetectionResult[],
    count: number = 2,
    coveredDetectorIds?: ReadonlySet<string>
  ): Promise<PrioritizedInsight[]> {
    const prioritized = await this.prioritize(userId, detections, coveredDetectorIds);
    const top = prioritized.slice(0, count);

    /*
     * ─────────────────────────────────────────────────────────────────────────
     * A FINDING WHOSE CARD IS ALREADY ON SCREEN IS NEVER CUT.
     *
     * `count` answers "how many cards should this business be shown", and the
     * detection cron uses the result to decide what to STORE. Those are not the
     * same question, and conflating them leaves a card on the dashboard whose
     * figures stopped being refreshed.
     *
     * Found on the reporting account, 2026-12-04. Twelve detections, a cut at
     * ten, and the two below the line were `cash_ar_aging` and
     * `cash_revenue_at_risk` — both of them covered by the owner's chaser, so
     * both demoted by the coverage multiplier this class now applies. Their
     * cards stayed open and stale: the aging card read "1 invoice" while its
     * detector was saying three, and neither could ever gain the
     * `process_parameters.coverage` split, because that is attached to a
     * detection on its way to being stored.
     *
     * So the multiplier had changed EXISTENCE rather than rank, which is the
     * one thing `gaps/coverage.ts` says coverage must never do: "the answer is
     * not to hide a gap because an agent exists." Demoting a covered finding is
     * right. Freezing its card is not.
     *
     * The order is unchanged — these are appended after the top `count`, so
     * nothing is promoted by being stale. They are here to be REFRESHED, and a
     * surface that renders only the first `count` is unaffected.
     * ─────────────────────────────────────────────────────────────────────────
     */
    if (prioritized.length <= count) return top;

    const alreadyShowing = await this.openDetectorIds(userId);
    if (alreadyShowing.size === 0) return top;

    const kept = new Set(top.map(p => p.detection.detectorId));
    const stale = prioritized
      .slice(count)
      .filter(p => alreadyShowing.has(p.detection.detectorId) && !kept.has(p.detection.detectorId));

    if (stale.length > 0) {
      logger.info(
        {
          userId,
          cutAt: count,
          refreshed: stale.map(p => p.detection.detectorId),
        },
        'Kept findings below the cut because their cards are open and would otherwise go stale'
      );
    }

    return [...top, ...stale];
  }

  /**
   * Detectors this business currently has an OPEN card for.
   *
   * `OPEN_STATUSES` rather than a hand-written list, which is the whole reason
   * that constant exists: it includes `snoozed`, and a snoozed card is an open
   * finding the owner asked not to see YET — its figures still have to follow
   * the data, or it reappears with a number from last week.
   */
  private async openDetectorIds(userId: string): Promise<ReadonlySet<string>> {
    const { data, error } = await this.supabase
      .from('insights')
      .select('detector_id')
      .eq('user_id', userId)
      .in('status', OPEN_STATUSES);

    if (error) {
      /*
       * Fails toward the plain cut. An unreadable read must not silently widen
       * what gets written, and the next run will try again.
       */
      logger.warn({ err: error, userId }, 'Could not read open cards; applying the plain cut');
      return new Set();
    }

    return new Set(
      ((data ?? []) as Array<{ detector_id: string | null }>)
        .map(row => row.detector_id)
        .filter((id): id is string => Boolean(id))
    );
  }

  /**
   * Get insights for weekly digest
   */
  async getDigestInsights(
    userId: string,
    detections: DetectionResult[],
    count: number = 5
  ): Promise<PrioritizedInsight[]> {
    const prioritized = await this.prioritize(userId, detections);
    return prioritized.slice(0, count);
  }
}
