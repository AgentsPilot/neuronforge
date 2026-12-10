/**
 * Base Detector
 *
 * Abstract base class for all detectors with common functionality.
 */

import { DEFINITION_VERSION_KEY } from '../definitionVersions';
import type { SupabaseClient } from '@supabase/supabase-js';
import { mayRaiseAgain } from '@/lib/business-os/insight/lifecycle/mayRaiseAgain';
import { createLogger } from '@/lib/logger';
import { BaselineCalculator } from '../../metrics/BaselineCalculator';
import { resolveBusinessTimezone } from '@/lib/business-os/businessDay';
import type { Detector, DetectorDefinition, DetectionResult, InsightSeverity } from '../types';
import type { BusinessState } from '../../state/BusinessState';
import type { MetricKey, PeriodType } from '../../metrics/types';

/**
 * A figure placed against what this business normally does.
 *
 * `sigma` is how many standard deviations from its own mean, which is the only
 * honest way to say "unusual" without a benchmark -- and this platform has no
 * benchmarks, because a 31% repeat rate is excellent for one trade and poor for
 * another. Returned only when the comparison is worth making; see
 * `compareToOwnBaseline`.
 */
export interface OwnBaselineComparison {
  /**
   * Whether the figure is outside this business's normal range (beyond 2σ).
   *
   * The whole reason this is a FIELD and not represented by returning null:
   * `null` would have to mean both "there is no baseline" and "the figure is
   * unremarkable", and those call for opposite responses -- fall back to an
   * absolute rule, or stay quiet. A detector that cannot tell them apart ends
   * up asking twice, which is what the first version of this made
   * `RetRepeatBookingLowDetector` do.
   */
  unusual: boolean;
  mean: number;
  stdDev: number;
  /** Signed distance from the mean, in standard deviations. */
  sigma: number;
  direction: 'above' | 'below';
  /** Periods behind the baseline, so copy can say "against your last N days". */
  sampleSize: number;
  periodType: PeriodType;
}

const logger = createLogger({ module: 'BaseDetector' });

/**
 * Abstract base class for detectors
 */
export abstract class BaseDetector implements Detector {
  protected supabase: SupabaseClient;
  protected baselineCalculator: BaselineCalculator;
  abstract definition: DetectorDefinition;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
    this.baselineCalculator = new BaselineCalculator(supabase);
  }

  /**
   * Main evaluation method - must be implemented by subclasses
   */
  /**
   * The finding, or null.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * `state` IS OPTIONAL AND ADDITIVE, ON PURPOSE.
   *
   * `BusinessState` is one assembled read of the whole business, and until now
   * nothing consumed it — so a detector wanting more than its own domain ran
   * its own queries beside the snapshot, which is the duplication the snapshot
   * exists to remove.
   *
   * Optional because every existing detector ignores it and must keep
   * compiling untouched, and because a detector must still work when called
   * without one: the dry-run harness and the tests do exactly that. A detector
   * that NEEDS the state falls back to reading for itself rather than
   * returning nothing.
   * ───────────────────────────────────────────────────────────────────────────
   */
  abstract evaluate(userId: string, state?: BusinessState): Promise<DetectionResult | null>;

  /**
   * Whether the last evaluation said nothing because it was SILENCED.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * A detector on cooldown returns `null`, which is the same thing it returns
   * when it looked and found nothing. The engine could not tell those apart,
   * and the nightly sweep treats "did not fire" as "the condition ended" and
   * resolves the open insight.
   *
   * That turned a 48-hour "do not re-notify" into a 48-hour deletion. On the
   * reporting account a contact sat in one pipeline stage for 35 days while
   * three separate insights were raised and auto-resolved about a day later
   * each, so the card flickered in and out and the owner lost sight of someone
   * who had never moved.
   *
   * Consumed rather than read, so a stale `true` from one user cannot be
   * attributed to the next one in the loop.
   * ───────────────────────────────────────────────────────────────────────────
   */
  private silencedByCooldown = false;

  /** Reads the flag and clears it. See `silencedByCooldown`. */
  consumeCooldownSkip(): boolean {
    const was = this.silencedByCooldown;
    this.silencedByCooldown = false;
    return was;
  }

  /**
   * May this detector RAISE its finding again, given when it last raised one?
   *
   * ───────────────────────────────────────────────────────────────────────────
   * AN INSIGHT THAT IS STILL OPEN IS NEVER ON COOLDOWN.
   *
   * Reported 2026-11-15: a refund card read "4 Refunds in 30 Days, 36.4% Rate"
   * while the account had SEVEN refunds of seventeen payments. The count was
   * right when it was raised, on 13 November, and nothing had corrected it
   * since — on the same row, `surface_count` was 60.
   *
   * The cooldown is why, and it could never have expired. It was measured from
   * `last_surfaced_at`, which `markManySurfaced` stamps every time the
   * dashboard LISTS the insight, so each page load pushed the window a week
   * further out. The detector returned `null` before computing anything, and
   * `createInsight`'s existing-row branch — which refreshes every figure and
   * rewrites the headline when a quoted number moves — was never reached.
   * Looking at the card was what stopped it being corrected.
   *
   * So the question this method asks is narrowed to the one it is for: "this
   * finding was closed recently, do not raise it again yet". A finding that is
   * still on the owner's screen is not a re-notification question at all. Its
   * figures have to follow the data, and the path that updates them starts
   * here.
   *
   * AND THE WINDOW IS MEASURED FROM WHEN IT WAS RAISED.
   *
   * `detected_at`, not `last_surfaced_at`: how recently a finding was made is a
   * fact about the finding, not about whether anybody has looked at it. The
   * regression `markManySurfaced` records — a null stamp letting a weekly
   * detector re-fire every fifteen minutes — cannot come back through this
   * door, because `detected_at` is written on every insert and every update.
   * ───────────────────────────────────────────────────────────────────────────
   */
  protected async isOnCooldown(userId: string): Promise<boolean> {
    const cooldownHours = this.definition.cooldownHours;

    const { data } = await this.supabase
      .from('insights')
      .select('status, detected_at, created_at')
      .eq('user_id', userId)
      .eq('detector_id', this.definition.id)
      .order('detected_at', { ascending: false })
      .limit(1)
      .single();

    /*
     * One rule, shared with `InsightPrioritizer.applyCooldowns`.
     *
     * The logic used to live here in full, and the prioritizer had its own
     * older copy that asked the question of `last_surfaced_at` — so the two
     * disagreed, and the one that ran first in the pipeline was the wrong one.
     * `mayRaiseAgain` is now the only place the rule exists.
     */
    const onCooldown = !mayRaiseAgain(data, cooldownHours, new Date());

    /* Recorded for the engine, which has to tell a silenced detector from a
       quiet one before the sweep decides whose insight is stale. */
    this.silencedByCooldown = onCooldown;
    return onCooldown;
  }

  /**
   * Get the latest metric value for a user
   */
  protected async getLatestMetricValue(
    userId: string,
    metricKey: MetricKey
  ): Promise<{ value: number; periodStart: Date; periodEnd: Date } | null> {
    const { data } = await this.supabase
      .from('derived_metrics')
      .select('value, period_start, period_end')
      .eq('user_id', userId)
      .eq('metric_key', metricKey)
      .order('period_end', { ascending: false })
      .limit(1)
      .single();

    if (!data) {
      return null;
    }

    return {
      value: parseFloat(data.value),
      periodStart: new Date(data.period_start),
      periodEnd: new Date(data.period_end),
    };
  }

  /**
   * Calculate baseline lookback days from window
   */
  protected getBaselineLookbackDays(): number {
    switch (this.definition.baselineWindow) {
      case 'week':
        return 7;
      case 'month':
        return 30;
      case '90days':
        return 90;
      default:
        return 30;
    }
  }

  /**
   * Calculate severity from percent change
   */
  protected calculateSeverityFromPercentChange(percentChange: number): InsightSeverity {
    const absChange = Math.abs(percentChange);

    if (absChange >= 100) return 'critical';
    if (absChange >= 50) return 'high';
    if (absChange >= 25) return 'medium';
    return 'low';
  }

  /**
   * Calculate severity from absolute value thresholds
   */
  protected calculateSeverityFromAbsolute(
    value: number,
    thresholds: { low: number; medium: number; high: number; critical: number }
  ): InsightSeverity {
    if (value >= thresholds.critical) return 'critical';
    if (value >= thresholds.high) return 'high';
    if (value >= thresholds.medium) return 'medium';
    return 'low';
  }

  /**
   * Create a detection result with common fields.
   *
   * `pairedProcessId` may be overridden per run, and the override is how a
   * detector says "not this time". The card renders "Handle it for me" from
   * this field, and an action with nothing to act on is a button that appears
   * to work and quietly does nothing — `cash_revenue_at_risk` can be entirely
   * made of instalments and proposals, neither of which the invoice chase can
   * touch. A detector in that position passes `pairedProcessId: undefined` and
   * no button is offered.
   *
   * Everything else stays derived from the definition, so opting out has to be
   * deliberate rather than accidental.
   */
  protected createDetectionResult(
    params: Omit<DetectionResult, 'detectorId' | 'detectedAt' | 'category' | 'eligibleForAutomation'>
      & {
        pairedProcessId?: string;
        /**
         * How many things this finding was computed from.
         *
         * Optional, and checked against `minSamples` when given. Supply it from
         * any detector whose claim is a RATE or a TREND — those are the ones
         * that stop being true on a small denominator. A detector counting
         * specific things ("three invoices are overdue") has nothing to declare:
         * one overdue invoice is one overdue invoice at any sample size.
         */
        sampleSize?: number;
        /**
         * What `sampleSize` counts, as a noun the owner would use.
         *
         * Required for the denominator to REACH HER. A bare number cannot be
         * said: "measured across 10" is not a sentence, and guessing the noun
         * is the fault `countNouns.ts` exists to stop — a count of empty hours
         * once reached a weekly note as "29 clients missed their appointments",
         * on a practice with six clients.
         *
         * Defaults to `affectedEntityType` when omitted, which is right
         * wherever the finding and its denominator count the same kind of
         * thing: 16 overdue invoices of her 60 invoices. Where they differ the
         * detector must say so — `biz_stopped_together` measures over WEEKS and
         * affects no entity at all.
         */
        sampleUnit?: string;
      }
  ): DetectionResult | null {
    const { sampleSize, sampleUnit, ...rest } = params;

    /*
     * `minSamples` finally does something.
     *
     * It is declared by all 40 detectors and was read by none — `BaseDetector`
     * never looked at it and neither did the engine. `ops_utilization_low`
     * declared `minSamples: 28 // 4 weeks of data` and fired on one booking for
     * months. A field that looks like a guard and is not is worse than no field,
     * because everyone who reads it believes it is enforced.
     */
    if (typeof sampleSize === 'number' && sampleSize < this.definition.minSamples) {
      logger.debug(
        { detectorId: this.definition.id, sampleSize, minSamples: this.definition.minSamples },
        'Detection withheld: below its own minimum sample size'
      );
      return null;
    }

    return {
      detectorId: this.definition.id,
      detectedAt: new Date(),
      category: this.definition.category,
      pairedProcessId: this.definition.pairedProcessId,
      cooldownHours: this.definition.cooldownHours,
      eligibleForAutomation: this.definition.eligibleForAutomation,
      ...rest,
      ...this.honest(rest),
      /*
       * ─────────────────────────────────────────────────────────────────────
       * THE DENOMINATOR TRAVELS ON `process_parameters`, NOT A NEW COLUMN.
       *
       * `insights` has no `sample_size` column and this needs no DDL: the
       * figure is display data for one sentence, read back by the card
       * exactly as `learned` and `handled_by` already are. A column would buy
       * aggregation nobody does and cost a migration to apply.
       *
       * It is attached here rather than left to each detector so that a
       * detector volunteering a sample size gets the sentence for free, and
       * so the number the owner reads is the same one `minSamples` was
       * checked against directly above. Two paths to one figure is how the
       * overdue total came to disagree with itself.
       *
       * Absent stays ABSENT. `sample_size: null` would be a denominator of
       * nothing, and a card that said "of your 0 invoices" is worse than a
       * card that says nothing.
       * ─────────────────────────────────────────────────────────────────────
       */
      processParameters: this.withDefinitionVersion(
        typeof sampleSize === 'number'
          ? {
              ...(rest.processParameters ?? {}),
              sample_size: sampleSize,
              sample_unit: sampleUnit ?? rest.affectedEntityType ?? null,
            }
          : rest.processParameters
      ),
    };
  }

  /**
   * The version this finding was counted under, on the row (SA RR-2).
   *
   * Only for a detector that declares one: a row without the stamp reads as
   * version 1, so stamping every detector would change every row for nothing.
   * The outcome loop reads it to refuse a before and after counted by two
   * different definitions (`detectors/definitionVersions.ts`).
   */
  private withDefinitionVersion(
    processParameters: Record<string, unknown> | undefined
  ): Record<string, unknown> | undefined {
    const version = this.definition.definitionVersion;
    if (typeof version !== 'number') return processParameters;
    return { ...(processParameters ?? {}), [DEFINITION_VERSION_KEY]: version };
  }

  /**
   * Correct the two claims that have been wrong most often, rather than trust
   * each detector to get them right.
   *
   * Corrected rather than thrown: this runs inside a cron loop over every
   * business, and a throw would cost one business its whole detection run over
   * a cosmetic figure. Logged at error so the detector gets fixed, degraded to
   * silence so the owner is never told something invented.
   */
  private honest(
    params: Omit<DetectionResult, 'detectorId' | 'detectedAt' | 'category' | 'eligibleForAutomation'>
  ): Partial<DetectionResult> {
    const corrections: Partial<DetectionResult> = {};

    /*
     * A change needs something to have changed FROM.
     *
     * Sixteen detectors wrote `percentChange: 100` against `baselineValue: 0`,
     * and the narrator turned it into "a 100% increase in risk compared to your
     * usual client retention" — a trend measured from nothing.
     */
    if (params.percentChange !== 0 && !params.baselineValue) {
      logger.error(
        { detectorId: this.definition.id, percentChange: params.percentChange },
        'Detector reported a percentage change with no baseline; dropping the figure'
      );
      corrections.percentChange = 0;
    }

    /*
     * Money has to be a number somebody could check.
     *
     * NaN and Infinity both arrive from a division by an empty set, and both
     * render as text beside a currency symbol.
     */
    const money = params.estimatedImpactUsd;
    if (money !== undefined && money !== null && (!Number.isFinite(money) || money <= 0)) {
      logger.error(
        { detectorId: this.definition.id, estimatedImpactUsd: money },
        'Detector reported an impossible money figure; dropping it'
      );
      corrections.estimatedImpactUsd = undefined;
    }

    return corrections;
  }

  /**
   * The zone this business's clock runs in, or NULL when nobody has said.
   *
   * Needed by any comparison that slices by day or by hour: a one-in-the-
   * morning appointment in Jerusalem is on the PREVIOUS day in UTC, so a
   * weekday read off the raw timestamp files some of a business's bookings
   * under the wrong day. A card naming the wrong day is worse than no card.
   *
   * Null rather than `'UTC'` on purpose, and the distinction is the whole
   * point of the return type. `resolveBusinessTimezone` answers `UTC` for a
   * business that CHOSE UTC and for one that was never asked, and those two
   * must not be treated alike — the second has no answer, so a detector
   * should drop the question rather than guess. CLAUDE.md § Currency &
   * Timezone, and `businessDay.ts` on why this is a named function and not an
   * inline `??`.
   *
   * `user_preferences` is the only authority. `profiles.timezone` drifts and
   * `business_profiles.timezone` does not exist — naming the latter in a
   * `.select()` makes PostgREST reject the whole query.
   */
  protected async resolveBusinessTimezone(userId: string): Promise<string | null> {
    try {
      const { data } = await this.supabase
        .from('user_preferences')
        .select('timezone')
        .eq('user_id', userId)
        .maybeSingle();

      const resolved = resolveBusinessTimezone({
        preferencesTimezone: (data as { timezone?: string | null } | null)?.timezone,
      });

      return resolved.source === 'user_preferences' ? resolved.timezone : null;
    } catch (err) {
      /*
       * Unreadable is the same as unanswered: the caller drops the dimension
       * and says nothing about days. Never throw — a comparison is an
       * enhancement to a card, and failing to add one must not take down the
       * detection it was decorating.
       */
      logger.debug({ err, userId }, 'Timezone unreadable; day-based comparison unavailable');
      return null;
    }
  }

  /**
   * What this business typically earns per converted client.
   *
   * Real collected revenue first, then the average price of the services on
   * offer. NULL when neither exists — and null means the detector must report
   * no money at all, not a number someone picked.
   *
   * Lives here because five detectors each hardcoded `const avgDealValue = 300`
   * and multiplied it by a count to produce a figure shown to the owner as
   * their own money. £300 is wrong for a £40 barber and wrong for a £6,000
   * programme, and being wrong identically in five places made it look
   * deliberate. There is no generic fallback: a business we know nothing about
   * is one we should say nothing about, because "worth approximately £1,200" is
   * read as a measurement and there is no honest default for it.
   */
  protected async resolveAverageDealValue(userId: string): Promise<number | null> {
    try {
      const { data: transactions } = await this.supabase
        .from('payment_transactions')
        .select('amount')
        .eq('user_id', userId)
        .eq('status', 'succeeded')
        .limit(200);

      const amounts = (transactions || [])
        .map((t: { amount: number | string | null }) => Number(t.amount) || 0)
        .filter((n: number) => n > 0);

      // Three is enough to average and few enough that a new business qualifies.
      if (amounts.length >= 3) {
        return amounts.reduce((sum: number, n: number) => sum + n, 0) / amounts.length;
      }

      // Too little history to average — use what the business charges instead.
      const { data: services } = await this.supabase
        .from('scheduling_services')
        .select('price')
        .eq('user_id', userId)
        .eq('is_active', true);

      const prices = (services || [])
        .map((s: { price: number | string | null }) => Number(s.price) || 0)
        .filter((n: number) => n > 0);

      if (prices.length > 0) {
        return prices.reduce((sum: number, n: number) => sum + n, 0) / prices.length;
      }
    } catch (error) {
      logger.warn({ err: error, userId }, 'Deal-value lookup failed; no money will be reported');
    }

    return null;
  }

  /**
   * How often this business's people actually end up paying.
   *
   * The companion to `resolveAverageDealValue`: value per client answers "how
   * much", this answers "how many of them". Five detectors multiplied a real
   * count by a real-ish value and then by a CONSTANT — 0.10, 0.15 — to produce
   * the money shown to the owner. The constant was the last invented number in
   * the chain, and it is the one that decides whether "5 cold leads" is worth
   * £60 or £600.
   *
   * Measured the only way that needs no new data: of the people this business
   * has taken on, how many ever paid it anything. Contacts rather than visitors,
   * because contacts are the population every one of these detectors counts.
   *
   * NULL when there is too little history to divide — a business with four
   * contacts has a "conversion rate" of 0%, 25%, 50% or 75% and none of those
   * is a fact about the business.
   */
  protected async resolveLeadConversionRate(userId: string): Promise<number | null> {
    /** Below this, the fraction is an accident of a small denominator. */
    const MIN_CONTACTS = 20;

    try {
      const [{ count: contactCount }, { data: payers }] = await Promise.all([
        this.supabase
          .from('crm_contacts')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', userId),

        // Everyone who has ever paid, de-duplicated: a client with nine
        // invoices converted once, not nine times.
        this.supabase
          .from('payment_invoices')
          .select('contact_id')
          .eq('user_id', userId)
          .not('paid_at', 'is', null)
          .not('contact_id', 'is', null)
          .limit(2000),
      ]);

      if (!contactCount || contactCount < MIN_CONTACTS) return null;

      const converted = new Set(
        (payers || []).map((row: { contact_id: unknown }) => String(row.contact_id))
      ).size;

      if (converted === 0) return null;

      // Capped at 1: more payers than contacts means a payer without a contact
      // row, which is a data question rather than a conversion above 100%.
      return Math.min(1, converted / contactCount);
    } catch (error) {
      logger.warn({ err: error, userId }, 'Conversion-rate lookup failed; no money will be reported');
      return null;
    }
  }

  /**
   * How often a visitor becomes someone in the CRM.
   *
   * The missing link in any money figure that starts from TRAFFIC. Multiplying
   * lost visitors by the lead-to-paid rate treats a passer-by and a person who
   * already made contact as the same population, which implies a large share of
   * a website's visitors become paying clients and overstates the figure by
   * whatever the real enquiry rate is.
   *
   * Unique people, not page views — see the `conv` vector, which had the same
   * fault and reported one owner reloading their own site twenty times as
   * twenty visitors.
   *
   * NULL when there is too little traffic to divide by.
   */
  /**
   * How many distinct people visited this account's site.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * THE ONE PLACE THAT COUNTS VISITORS, because four things have to be right at
   * once and a detector that rolls its own gets some of them wrong:
   *
   *   1. THE OWNER IS NOT A VISITOR. `is_owner_view` rows are theirs, and on a
   *      young account they are most of the traffic — somebody checking the
   *      site they just published. Counted, they inflate every denominator and
   *      make a healthy site look like it converts nobody.
   *
   *      Filtered in TypeScript on `=== true`, not with `.eq('is_owner_view',
   *      false)`: the column is nullable, and in Postgres that comparison drops
   *      NULL rows as well, silently discarding real visits.
   *
   *   2. SCOPED BY `user_id`, not by subdomain. An account can own several
   *      subdomains, so one of them is not the whole site — and a subdomain
   *      filter alone is scoped by a name another account could later hold.
   *
   *   3. A SESSION BEFORE AN IP. `ip_hash` alone merges an office behind one
   *      address into a single person, and merges every row missing a hash into
   *      one more. Anonymous rows are counted individually instead.
   *
   *   4. BOUNDED EXPLICITLY. PostgREST caps an unbounded select and says
   *      nothing, which would quietly stop the count at the cap on exactly the
   *      busy sites where the number matters.
   *
   * Returns null only when the read failed, so a caller can tell "no traffic"
   * (0) from "cannot say" (null) and refuse to divide by the latter.
   * ───────────────────────────────────────────────────────────────────────────
   */
  protected async resolveUniqueVisitors(userId: string, days = 30): Promise<number | null> {
    const since = new Date(Date.now() - days * 86_400_000).toISOString();

    try {
      const { data: views } = await this.supabase
        .from('website_page_views')
        .select('session_id, ip_hash, is_owner_view')
        .eq('user_id', userId)
        .gte('viewed_at', since)
        .limit(5000);

      const identities = new Set<string>();
      let anonymous = 0;
      for (const row of views || []) {
        const r = row as {
          session_id?: string | null;
          ip_hash?: string | null;
          is_owner_view?: boolean | null;
        };
        if (r.is_owner_view === true) continue;
        const id = r.session_id || r.ip_hash;
        if (id) identities.add(id);
        else anonymous += 1;
      }

      return identities.size + anonymous;
    } catch (error) {
      logger.warn({ err: error, userId }, 'Visitor count failed');
      return null;
    }
  }

  protected async resolveVisitorToLeadRate(userId: string, days = 30): Promise<number | null> {
    /** Below this, the fraction is an accident of a small denominator. */
    const MIN_VISITORS = 50;
    const since = new Date(Date.now() - days * 86_400_000).toISOString();

    try {
      /* The visitor half is `resolveUniqueVisitors`, not a second copy of it.
         Two implementations of "how many people visited" drift, and the drift
         shows up as two insights disagreeing about the same traffic. */
      const [visitors, { count: contacts }] = await Promise.all([
        this.resolveUniqueVisitors(userId, days),

        this.supabase
          .from('crm_contacts')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', userId)
          .gte('created_at', since),
      ]);

      if (visitors === null || visitors < MIN_VISITORS || !contacts) return null;

      // Capped: more new contacts than visitors means people arriving by a
      // route the website never saw, which is not a conversion above 100%.
      return Math.min(1, contacts / visitors);
    } catch (error) {
      logger.warn({ err: error, userId }, 'Visitor-to-lead lookup failed; no money will be reported');
      return null;
    }
  }

  /**
   * Log detection for debugging
   */
  /**
   * How does this figure compare to what this business normally does?
   *
   * ───────────────────────────────────────────────────────────────────────────
   * THE POINT OF THE WHOLE THING.
   *
   * Every detector in this catalogue compares a measurement to a constant
   * somebody typed: refunds above 5%, 25 visitors, 42 days. None of them asks
   * what is normal for THIS business. So a card can only ever repeat that you
   * are over a line, week after week, which is exactly the complaint that
   * started this work.
   *
   * `BaselineCalculator` has been able to answer the better question since it
   * was written -- mean, standard deviation, a 2σ band, a minimum sample count
   * -- and `BaseDetector` has handed an instance to all 44 detectors. NONE of
   * them called it. Same shape of mistake as `minSamples`, which was declared
   * by every detector and read by none.
   *
   * WHAT THIS RETURNS, AND WHY NULL IS THE IMPORTANT CASE
   *
   * `null` means ONE thing: there is no usable baseline -- too few periods, or
   * a metric that has never varied. A caller seeing null should fall back to
   * whatever absolute rule it had, because the business has no history to be
   * judged against yet.
   *
   * A returned comparison carries `unusual`. `unusual: false` is the
   * behavioural change an owner actually notices: the figure is simply where
   * this business normally sits, so there is nothing to report however it
   * compares to a typed constant. Weekly cards stop being a status report and
   * start meaning something moved.
   *
   * CALLERS MUST STILL DECIDE WHAT TO DO WITH IT. This deliberately does not
   * fire or suppress on its own -- an absolute floor can coexist with a
   * baseline ("a 60% no-show rate is bad whatever your average"), and only the
   * detector knows whether it has one.
   */
  protected async compareToOwnBaseline(
    userId: string,
    metricKey: MetricKey,
    value: number,
    periodType: PeriodType = 'daily',
    lookbackDays = 60
  ): Promise<OwnBaselineComparison | null> {
    try {
      const baseline = await this.baselineCalculator.computeBaseline(
        userId,
        metricKey,
        periodType,
        lookbackDays
      );

      if (!baseline.isSignificant) {
        logger.debug(
          { userId, metricKey, sampleSize: baseline.sampleSize },
          'No comparative claim: not enough history behind this metric yet'
        );
        return null;
      }

      /*
       * A standard deviation of zero means the figure has never moved, so every
       * value is "outside" it by definition and a 2σ test would fire on the
       * first flicker. `cashflow.ar_overdue_usd` is exactly this on a small
       * account: the same current balance every day, stdDev 0. There is no
       * spread to be unusual against, so no comparative claim is possible.
       */
      if (baseline.stdDev === 0) {
        logger.debug(
          { userId, metricKey, mean: baseline.mean },
          'No comparative claim: this metric has never varied'
        );
        return null;
      }

      const deviation = value - baseline.mean;
      const sigma = deviation / baseline.stdDev;

      return {
        // Inside the business's own normal range. The silence IS the feature,
        // and the caller is told so rather than left to infer it from null.
        unusual: Math.abs(sigma) >= 2,
        mean: Math.round(baseline.mean * 100) / 100,
        stdDev: Math.round(baseline.stdDev * 100) / 100,
        sigma: Math.round(sigma * 10) / 10,
        direction: deviation > 0 ? 'above' : 'below',
        sampleSize: baseline.sampleSize,
        periodType,
      };
    } catch (error) {
      /*
       * A baseline that cannot be read must never take a detector down with it.
       * The detector falls back to whatever absolute rule it already had, which
       * is the behaviour that existed before this helper.
       */
      logger.warn({ err: error, userId, metricKey }, 'Baseline unavailable; no comparative claim');
      return null;
    }
  }

  protected logDetection(userId: string, result: DetectionResult | null): void {
    if (result) {
      logger.info(
        {
          userId,
          detectorId: this.definition.id,
          severity: result.severity,
          currentValue: result.currentValue,
          baselineValue: result.baselineValue,
        },
        'Detection triggered'
      );
    } else {
      logger.debug(
        { userId, detectorId: this.definition.id },
        'No detection'
      );
    }
  }
}
