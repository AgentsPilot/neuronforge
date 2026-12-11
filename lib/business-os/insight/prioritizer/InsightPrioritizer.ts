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
import type { LearnedFace, ReactionCounts } from '../learn/types';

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
   *
   * Since slice 1 of the learning loop this is built from `learned.attention`
   * (`ownerHistoryFromLearned`), never from a query of its own (A0-R1).
   * `dismissed` INCLUDES snoozes and `snoozed` is the subset of it that was a
   * snooze (the one snooze rule, A0-R4, held in `learn/attention.ts`); the
   * preference term therefore never adds `snoozed` on top of `dismissed`.
   */
  detectorActions: Map<
    string,
    {
      acted: number;
      dismissed: number;
      snoozed: number;
      automated: number;
      viewed: number;
      /**
       * Advisor reactions recorded in the D-1 vocabulary (slice 6), beside the
       * legacy actions above, never the same row twice. Used only at or above
       * `MIN_REACTIONS_FOR_A_TYPE` (R-6).
       */
      reactions?: ReactionCounts;
    }
  >;
  /**
   * How her followed advice turned out, per detector (A0-R14, R-6).
   *
   * Optional and absent means "no outcome term": an unreadable or missing
   * read is neutral, never negative (A0-R3). `unmeasurable` is not carried,
   * because it moves nothing (A0-R15).
   */
  outcomes?: Map<string, { improved: number; worsened: number; unchanged: number }>;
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
 * How much one outcome verdict moves the preference term (R-6, SA ruling OQ-9).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * INSIDE THE EXISTING TERM, NEVER A NEW MULTIPLIER.
 *
 * Each `improved` adds 0.05 up to +0.15; each `worsened` or `unchanged`
 * subtracts 0.05 down to -0.10; `unmeasurable` does nothing. The result is
 * still clamped to [`MIN_PREFERENCE`, 1] and the term is worth 10 points, so
 * the whole learned signal moves a score by at most -3 / +5 points, under one
 * severity band (7.5 points). Advice that keeps working rises a little; advice
 * that keeps failing sinks a little; neither can outrank money going missing.
 *
 * The penalty cap is smaller than the reward cap on purpose: an `unchanged`
 * figure may be a slow month rather than bad advice, and this term feeds
 * itself (see `MIN_PREFERENCE`).
 * ─────────────────────────────────────────────────────────────────────────────
 */
const OUTCOME_STEP = 0.05;
const OUTCOME_MAX_LIFT = 0.15;
const OUTCOME_MAX_DROP = 0.1;

/**
 * Fewer reactions than this for a type, and they move nothing (R-6; slice 1
 * D-3, carried to slice 6 task 6.7 by the SA).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT IT GATES, AND WHAT IT DOES NOT.
 *
 * It gates the reactions recorded in the D-1 vocabulary (the `reaction`
 * column, slice 6): `approved` and `edited` count as engaged, `dismissed` at
 * the dismiss weight, `ignored` and `expired` at the "left" weight, all inside
 * the existing rates, clamp and 10-point term (OQ-9). Two answers are not a
 * pattern, so below three nothing moves.
 *
 * It does NOT gate the legacy disposition term (acted, automated, dismissed,
 * snoozed, viewed), exactly as the SA ruled on D-3: applying it there would
 * re-rank cards on history that has not changed, a difference A0.1 does not
 * allow. The legacy term keeps its own floor, `MIN_PREFERENCE`.
 *
 * Advisor cards only. Needs-you reactions are captured in `learned.attention`
 * for Phase B and never reach this term (R-6 scope).
 * ─────────────────────────────────────────────────────────────────────────────
 */
export const MIN_REACTIONS_FOR_A_TYPE = 3;

/**
 * Turn what the LEARN face knows about her into the prioritizer's history.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE PRIORITIZER NO LONGER READS HER HISTORY ITSELF (learning loop slice 1).
 *
 * It ran its own query of `owner_insight_history` (newest 100 rows, the error
 * ignored, snoozes counted its own way) and its own read of the onboarding
 * concerns, beside `learnAttention` and `learned.onboarding` reading the same
 * things differently. Now there is one reader and one interpreter
 * (A0-R1, A0-R2), and this function only reshapes their answer.
 *
 * NEUTRAL WHEN UNKNOWN, IN EVERY DIRECTION.
 *   - no `learned` (the state failed to build, or a caller without one):
 *     no history, no outcomes, no concerns;
 *   - `attention` unreadable or failed: no history and no outcomes, so every
 *     detector scores `NEUTRAL_PREFERENCE`, never the demotion an empty
 *     history of views would mean (A0-R3);
 *   - outcomes unreadable (`null`): no outcome term.
 * Concerns fall back to none, which is the existing open direction: the lift
 * only ever lifts, so losing it buries nothing.
 *
 * Pure and exported, so the ranking can be tested from a fixture face.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function ownerHistoryFromLearned(
  learned: LearnedFace | undefined,
  monthlyRevenue: number | null
): OwnerHistory {
  const detectorActions: OwnerHistory['detectorActions'] = new Map();
  let outcomes: OwnerHistory['outcomes'];

  const attention = learned?.attention;
  if (attention && attention.read.state === 'ok' && attention.byDetector) {
    for (const entry of attention.byDetector) {
      detectorActions.set(entry.detectorId, {
        acted: entry.acted,
        dismissed: entry.dismissed,
        snoozed: entry.snoozed,
        automated: entry.automated,
        viewed: entry.viewed,
        ...(entry.fromReactions ? { reactions: entry.fromReactions } : {}),
      });
    }

    if (attention.outcomes) {
      outcomes = new Map();
      for (const entry of attention.outcomes) {
        outcomes.set(entry.detectorId, {
          improved: entry.improved,
          worsened: entry.worsened,
          unchanged: entry.unchanged,
        });
      }
    }
  }

  const onboarding = learned?.onboarding;

  return {
    detectorActions,
    outcomes,
    monthlyRevenue,
    concerns: {
      painPoints: onboarding?.painPoints ?? null,
      goals: onboarding?.goals ?? null,
      stated: onboarding?.stated ?? null,
    },
  };
}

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
    const outcomeShift = this.outcomeShift(detectorId, history);

    /*
     * Neutral for a detector she has never been shown. Not a penalty: a card
     * she has never seen has told us nothing, and starting new detectors below
     * old ones would mean a finding's first appearance is also its quietest.
     *
     * The outcome shift still applies (slice 1): the action a verdict measures
     * can sit outside the 90-day reaction window while its measurement, taken
     * 30 or 90 days later, sits inside it.
     */
    if (!actions) return this.clampPreference(NEUTRAL_PREFERENCE + outcomeShift);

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
     * ⚠️ SNOOZES ARE INSIDE `dismissed` (slice 1, A0-R4). `snoozed` is the
     * subset that was a snooze and is NOT added again here. This reader used
     * to keep snoozes outside every rate (in the total, never in the dismiss
     * rate), which was the second of the two snooze rules; there is now one,
     * and it lives in `learn/attention.ts`.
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
    const legacyEngaged = actions.acted + actions.automated;
    const legacyLeft = Math.max(0, actions.viewed - legacyEngaged - actions.dismissed);

    /*
     * The reactions in the D-1 vocabulary, mapped onto the SAME three rates
     * (R-6), and only once there are enough of them to be a pattern. When
     * there are none (every advisor row written so far) this adds zero to
     * each count and the term is exactly the slice 1 term.
     */
    const reactions = actions.reactions;
    const reactionCount = reactions
      ? reactions.approved + reactions.edited + reactions.dismissed + reactions.ignored + reactions.expired
      : 0;
    const counted = reactions && reactionCount >= MIN_REACTIONS_FOR_A_TYPE ? reactions : null;

    const engaged = legacyEngaged + (counted ? counted.approved + counted.edited : 0);
    const dismissed = actions.dismissed + (counted ? counted.dismissed : 0);
    const left = legacyLeft + (counted ? counted.ignored + counted.expired : 0);
    const total = engaged + dismissed + left;

    if (total === 0) return this.clampPreference(NEUTRAL_PREFERENCE + outcomeShift);

    const engagedRate = engaged / total;
    const dismissRate = dismissed / total;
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
    const score =
      NEUTRAL_PREFERENCE + engagedRate * 0.5 - dismissRate * 0.3 - leftRate * 0.15 + outcomeShift;

    return this.clampPreference(score);
  }

  /** The existing clamp, unchanged: [`MIN_PREFERENCE`, 1]. */
  private clampPreference(score: number): number {
    return Math.max(MIN_PREFERENCE, Math.min(1, score));
  }

  /**
   * How far outcome verdicts move this detector's preference (R-6).
   *
   * 0 when there are no verdicts, when they could not be read, or when every
   * verdict is `unmeasurable` (which is not carried at all, A0-R15).
   */
  private outcomeShift(detectorId: string, history: OwnerHistory): number {
    const counts = history.outcomes?.get(detectorId);
    if (!counts) return 0;

    const lift = Math.min(OUTCOME_MAX_LIFT, counts.improved * OUTCOME_STEP);
    const drop = Math.min(OUTCOME_MAX_DROP, (counts.worsened + counts.unchanged) * OUTCOME_STEP);

    return lift - drop;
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
    coveredDetectorIds?: ReadonlySet<string>,
    /*
     * What the LEARN face knows about her: her reactions and their outcomes
     * (`attention`) and what she wants (`onboarding`). The ONLY source of
     * either since slice 1 of the learning loop (A0-R1, A0-R2); this class no
     * longer queries `owner_insight_history` or the profile for them.
     *
     * OPTIONAL, and absent means neutral: no history term, no outcome term, no
     * concern lift. The same open direction as `coveredDetectorIds`. The
     * detect cron passes `state?.learned`, which it has already built.
     */
    learned?: LearnedFace
  ): Promise<PrioritizedInsight[]> {
    if (detections.length === 0) {
      return [];
    }

    // Load user context
    const context = await this.loadBusinessContext(userId);
    const history = ownerHistoryFromLearned(learned, context.monthlyRevenue);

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
    coveredDetectorIds?: ReadonlySet<string>,
    /* See `prioritize`. Absent means neutral ranking on history and concerns. */
    learned?: LearnedFace
  ): Promise<PrioritizedInsight[]> {
    const prioritized = await this.prioritize(userId, detections, coveredDetectorIds, learned);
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
