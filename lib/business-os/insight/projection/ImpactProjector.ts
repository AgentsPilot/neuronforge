/**
 * Impact Projector
 *
 * Generates before/after projections for insights.
 * Shows what happens if user does nothing vs. lets the system handle it.
 *
 * @see docs/INSIGHT_SYSTEM_PLAN.md Section 5
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { createLogger } from '@/lib/logger';
import type { Insight } from '../repository/InsightRepository';
import { TRIGGERABLE_PROCESSES } from '../kernel/TriggerableProcesses';

const logger = createLogger({ module: 'ImpactProjector' });

// ===========================
// Types
// ===========================

/**
 * A line of projection copy, in the reader's language.
 *
 * The projector runs on the server and has no access to the interface language,
 * so it names a dictionary key and the numbers that fill it rather than writing
 * the sentence itself. `text` stays as the English rendering: it is what older
 * callers read, and what the UI falls back to if a key is ever missing.
 *
 * The alternative — giving the projector its own Hebrew and Spanish strings —
 * would put a second translation store on the server, to be kept in step with
 * the one the interface already has. That is how "Issue persists" ended up
 * sitting under a Hebrew heading.
 */
export interface ProjectionLine {
  /** English rendering. Fallback only. */
  text: string;
  /** Dictionary key the UI should translate, e.g. `insight.generic.do_nothing`. */
  key?: string;
  /** Values for the {placeholders} in that key. */
  params?: Record<string, string | number>;
}

export interface ImpactProjection {
  /** What happens if user does nothing */
  doNothing: {
    summary: string;
    details: string;
    /** Translatable forms of the two strings above. */
    summaryLine?: ProjectionLine;
    detailsLine?: ProjectionLine;
    projectedLoss?: number;
    projectedEffort?: string;
  };

  /** What happens if they let the system handle it */
  letMeHandleIt: {
    summary: string;
    /**
     * The second line, where there is an honest one.
     *
     * Optional because sometimes there is not. The overdue-invoice projection
     * had "and anything 7+ days late from now on — you do nothing", and both
     * halves were false: the button makes no ongoing arrangement, and the 7 was
     * borrowed from the detector's NOTICE threshold rather than from anything
     * that chases. Removing it left this field required and unfilled, which is
     * how the scoped type check found it.
     *
     * A projection with one true line beats one with a true line and an invented
     * second, so the type admits the shorter form rather than inviting filler.
     */
    details?: string;
    summaryLine?: ProjectionLine;
    detailsLine?: ProjectionLine;
    projectedOutcome: {
      cashRecovered?: number;
      timeSaved?: number; // minutes
      leadsContacted?: number;
      remindersSet?: number;
    };
  };

  /** Confidence in the projection */
  confidence: 'low' | 'medium' | 'high';

  /** Explanation of confidence */
  basis: string;
  /**
   * The translatable form of `basis`.
   *
   * INV-4: no owner-facing string reaches an owner in the wrong language, by
   * any path. `basis` is assembled on the server as English prose and was
   * rendered raw at `InsightDetailModal.tsx`, so a Hebrew owner read one
   * Latin-script sentence under an otherwise translated card. Every other
   * owner-facing line in this file already carries a `ProjectionLine`
   * alongside its string; this field was simply the one that never got one.
   */
  basisLine?: ProjectionLine;
}

// ===========================
// Historical Collection Rates
// ===========================

interface HistoricalRates {
  collectionRate: number; // % of chased invoices that get paid
  responseRate: number;   // % of follow-ups that get responses
  noShowReduction: number; // % reduction in no-shows with reminders
}

const DEFAULT_RATES: HistoricalRates = {
  collectionRate: 0.30,    // 30% collection rate
  responseRate: 0.25,      // 25% response rate
  noShowReduction: 0.40,   // 40% reduction in no-shows
};

// ===========================
// ImpactProjector
// ===========================

/**
 * Amounts here are the business's own money. The column they come from is
 * called `estimated_impact_usd`, but detectors store raw amounts in whatever
 * the business charges, so nothing may assume dollars.
 */
const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: '$',
  ILS: '₪',
  EUR: '€',
  GBP: '£',
};

function formatMoney(amount: number | null | undefined, currency: string): string {
  const value = Number(amount) || 0;
  const symbol = CURRENCY_SYMBOLS[currency?.toUpperCase()];
  return symbol ? `${symbol}${value.toLocaleString()}` : `${value.toLocaleString()} ${currency?.toUpperCase() || ''}`.trim();
}

/**
 * A money column read back from Postgres, as a number or as nothing.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * `numeric` ARRIVES AS A STRING, AND THAT BROKE A LIVE GUARD.
 *
 * `Insight.estimated_impact_usd` is typed `number`. The rows reaching this file
 * come from `repository.findActive` through `app/api/business-os/insights`, so
 * the value is whatever supabase-js returns for `numeric`, which is a STRING:
 * `"4871.70"`, `"0.00"`. The declared type simply does not describe it.
 *
 * `projectSalesStalled` therefore asked `typeof insight.estimated_impact_usd
 * === 'number'` and got `false` every time, even when the detector had priced
 * the deals properly, and the card silently dropped the money line it was
 * written to show. Nothing failed; the sentence was just shorter than intended.
 *
 * Returns `null` for absent, unparseable AND zero-or-negative. Zero is the
 * INV-1 case: `correlated_pipeline_stall` stores `"0.00"` meaning "no money
 * quantified", and rendering that as `₪0` under a `critical` severity is the
 * exact defect INV-1 was written for — a card reading "high business impact"
 * above a body reading "₪0", both invented in opposite directions from one
 * missing number. No figure is honest; a zero is not.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function toAmount(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const parsed = typeof value === 'number' ? value : parseFloat(String(value).trim());
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed;
}

/**
 * English for each period, used only as the `text` fallback.
 *
 * The PERIOD IS PART OF THE KEY, not a parameter. `t(key, params)` substitutes
 * params verbatim and does not translate them, so passing
 * `period: 'insight.period.monthly'` would print that key inside the sentence.
 * Twelve explicit keys also let each language order the phrase its own way:
 * Hebrew wants "כל חודש" after the amount where English wants "each month"
 * before it.
 */
const PERIOD_WORDS: Record<string, string> = {
  daily: 'each day',
  weekly: 'each week',
  monthly: 'each month',
};

/**
 * What the owner's business actually stands to lose, gain or keep.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * DERIVED, NOT ENUMERATED.
 *
 * Reported as "all cards show the same text": every card that was not one of
 * the five `project()` had a case for fell through to `projectGeneric`, which
 * said "the problem continues" and "this pattern will continue without
 * intervention" and named no risk at all. On the reporting account that is
 * roughly 12 of 14 cards carrying identical copy.
 *
 * The fix is NOT a sixth, seventh and fiftieth case. CLAUDE.md's platform
 * principle is explicit that hardcoded per-subject rules do not scale and
 * break when the subject changes, and a switch with 49 arms is that rule
 * written 49 times. Every detector already declares the quantities needed:
 * `estimated_impact_usd`, `impact_direction`, `impact_period`,
 * `affected_count`, `affected_entity_type`. This reads them.
 *
 * ORDER MATTERS, AND SO DOES REFUSING. Money first, because that is the risk
 * the owner is actually carrying. The count second, because "9 contacts go no
 * further" is a real consequence where no money was priced. Nothing third:
 * where a detector declared neither, the generic line stays, because inventing
 * a risk is worse than describing one vaguely.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function riskOfInaction(
  insight: Insight,
  currency: string
): ProjectionLine | null {
  const amount = toAmount(insight.estimated_impact_usd as number | string | null);

  if (amount !== null) {
    const direction = insight.impact_direction ?? 'loss';
    const money = formatMoney(amount, currency);
    const period = insight.impact_period;
    const periodWord = period ? PERIOD_WORDS[period] : undefined;

    /*
     * `impact_direction` is nullable and `cash_cancelled_unrefunded` stores it
     * null while carrying ₪1,850, so the default above is load-bearing rather
     * than defensive. Loss is the conservative reading: it describes money the
     * business already counted on, which is the direction an owner would
     * rather see overstated than missed.
     */
    const base =
      direction === 'opportunity'
        ? 'insight.risk.opportunity'
        : direction === 'savings'
          ? 'insight.risk.savings'
          : 'insight.risk.loss';

    const verb =
      direction === 'opportunity'
        ? 'stays unearned'
        : direction === 'savings'
          ? 'stays unsaved'
          : 'stays at risk';

    return periodWord && period
      ? {
          text: `${money} ${verb} ${periodWord}`,
          key: `${base}_${period}`,
          params: { amount: money },
        }
      : { text: `${money} ${verb}`, key: base, params: { amount: money } };
  }

  const count = Number(insight.affected_count) || 0;
  if (count > 0) {
    /*
     * Keyed on the entity type the detector declared, with a generic arm.
     * A type this has no copy for falls to `insight.risk.count_other` rather
     * than printing the raw column value, which is how `open_hour` would
     * otherwise have reached a card.
     */
    const known = new Set(['invoice', 'contact', 'booking', 'payment', 'open_hour', 'proposal']);
    const type = insight.affected_entity_type ?? '';
    const key = known.has(type) ? `insight.risk.count_${type}` : 'insight.risk.count_other';
    return { text: `${count} affected and unresolved`, key, params: { count } };
  }

  return null;
}

export class ImpactProjector {
  private supabase: SupabaseClient;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  /**
   * Generate impact projection for an insight
   */
  async project(insight: Insight): Promise<ImpactProjection> {
    const [rates, currency] = await Promise.all([
      this.getHistoricalRates(insight.user_id),
      this.getUserCurrency(insight.user_id),
    ]);

    switch (insight.detector_id) {
      case 'cash_ar_overdue':
        return this.projectCashArOverdue(insight, rates, currency);

      case 'ret_no_show_spike':
        return this.projectNoShowSpike(insight, rates, currency);

      case 'sales_stalled':
        return this.projectSalesStalled(insight, rates, currency);

      case 'sales_reply_slow':
        return this.projectSalesReplySlow(insight);

      case 'ops_utilization_low':
        return this.projectOpsUtilizationLow(insight, currency);

      default:
        return this.projectGeneric(insight, currency);
    }
  }

  /**
   * What this business charges in, read from what it bills. USD is the last
   * resort, and a guess when it happens.
   */
  private async getUserCurrency(userId: string): Promise<string> {
    const { data: service } = await this.supabase
      .from('scheduling_services')
      .select('currency')
      .eq('user_id', userId)
      .not('currency', 'is', null)
      .limit(1)
      .maybeSingle();

    if (service?.currency) return service.currency;

    const { data: invoice } = await this.supabase
      .from('payment_invoices')
      .select('currency')
      .eq('user_id', userId)
      .not('currency', 'is', null)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    return invoice?.currency || 'USD';
  }

  /**
   * Get historical rates for a user (or use defaults)
   */
  private async getHistoricalRates(userId: string): Promise<HistoricalRates> {
    try {
      // Try to calculate from historical data
      const { data: executions } = await this.supabase
        .from('kernel_action_log')
        .select('process_id, items_processed, items_succeeded, value_impact')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(50);

      if (!executions || executions.length < 5) {
        return DEFAULT_RATES;
      }

      // Calculate actual rates from history
      const chaseExecutions = executions.filter((e) => e.process_id === 'chase_overdue_invoices');
      const followupExecutions = executions.filter((e) => e.process_id === 'send_followup_nudge');

      let collectionRate = DEFAULT_RATES.collectionRate;
      let responseRate = DEFAULT_RATES.responseRate;

      if (chaseExecutions.length >= 3) {
        const totalChased = chaseExecutions.reduce((sum, e) => sum + (e.items_processed || 0), 0);
        const totalCollected = chaseExecutions.reduce((sum, e) => sum + (e.items_succeeded || 0), 0);
        if (totalChased > 0) {
          collectionRate = totalCollected / totalChased;
        }
      }

      if (followupExecutions.length >= 3) {
        const totalFollowed = followupExecutions.reduce((sum, e) => sum + (e.items_processed || 0), 0);
        const totalResponded = followupExecutions.reduce((sum, e) => sum + (e.items_succeeded || 0), 0);
        if (totalFollowed > 0) {
          responseRate = totalResponded / totalFollowed;
        }
      }

      return {
        collectionRate,
        responseRate,
        noShowReduction: DEFAULT_RATES.noShowReduction,
      };

    } catch (error) {
      logger.warn({ err: error }, 'Failed to get historical rates');
      return DEFAULT_RATES;
    }
  }

  /**
   * Project for overdue invoices
   */
  private projectCashArOverdue(insight: Insight, rates: HistoricalRates, currency: string): ImpactProjection {
    const arAmount = insight.current_value || 0;
    const invoiceCount = insight.affected_count || 0;
    const expectedRecovery = arAmount * rates.collectionRate;
    const manualTimeMinutes = invoiceCount * 15; // 15 min per invoice

    const usingDefaultRate = rates.collectionRate === DEFAULT_RATES.collectionRate;

    return {
      doNothing: {
        summary: `~${formatMoney(arAmount, currency)} stays unpaid`,
        summaryLine: {
          text: `~${formatMoney(arAmount, currency)} stays unpaid`,
          key: 'insight.cash_ar_overdue.do_nothing',
          params: { amount: formatMoney(arAmount, currency) },
        },
        details: `${invoiceCount} invoice${invoiceCount !== 1 ? 's' : ''} remain${invoiceCount === 1 ? 's' : ''} overdue, requiring ~${Math.round(manualTimeMinutes / 60)} hour${manualTimeMinutes >= 120 ? 's' : ''} of manual follow-up`,
        detailsLine: {
          text: `${invoiceCount} invoices remain overdue, requiring ~${Math.round(manualTimeMinutes / 60)} hours of manual follow-up`,
          /*
           * One hour takes its own key.
           *
           * The English `details` above already picks hour/hours; the
           * TRANSLATED line did not, and rendered "~1 שעות" on a live card — a
           * plural noun on a count of one, which Hebrew does not form by
           * adding a letter. Same reason `automation.unit.*` carries `_one`
           * variants, and the choice is made HERE because the key travels to
           * the client already decided.
           */
          key: Math.round(manualTimeMinutes / 60) === 1
            ? 'insight.cash_ar_overdue.do_nothing_detail_one'
            : 'insight.cash_ar_overdue.do_nothing_detail',
          params: { hours: Math.round(manualTimeMinutes / 60) },
        },
        projectedLoss: arAmount,
        projectedEffort: `${Math.round(manualTimeMinutes / 60)} hours of manual chasing`,
      },
      letMeHandleIt: {
        summary: `I chase all ${invoiceCount} today`,
        summaryLine: {
          text: `I chase all ${invoiceCount} today`,
          key: 'insight.cash_ar_overdue.handle_it',
          params: { count: invoiceCount },
        },
        /*
         * ─────────────────────────────────────────────────────────────────────
         * NO SECOND LINE, BECAUSE THE ONE THAT WAS HERE WAS FALSE TWICE.
         *
         * It read "and anything 7+ days late from now on — you do nothing", and
         * neither half held.
         *
         * The button makes no ongoing arrangement. It queues a one-off chase
         * for these invoices and THEN offers to automate — so "from now on"
         * described a decision the owner had not been asked for yet.
         *
         * And the number was borrowed from the wrong question. That 7 is
         * `days_threshold`, which is `const daysThreshold = 7` hardcoded in
         * `CashArOverdueDetector` as the cutoff for NOTICING an invoice. The
         * thing that would actually chase is the overdue schedule, which fires
         * only on its exact milestone days and never after the last one. So the
         * sentence named the precise boundary past which nothing is covered —
         * which is how four invoices reached 13 to 31 days overdue with the
         * chaser switched on the whole time.
         *
         * The summary above is true on its own: these get chased today. A
         * promise about everything after today belongs on the offer that
         * actually makes one.
         * ─────────────────────────────────────────────────────────────────────
         */
        projectedOutcome: {
          cashRecovered: expectedRecovery,
          timeSaved: manualTimeMinutes,
        },
      },
      // Say WHICH rate this is. The wording claimed "historical" even when the
      // number was the hardcoded default — the confidence flag hedged, but the
      // sentence the user reads did not. A projection is fine; describing an
      // assumption as measured history is not.
      confidence: usingDefaultRate ? 'medium' : 'high',
      basis: usingDefaultRate
        ? `Based on ${invoiceCount} eligible invoices and an assumed ` +
          `${Math.round(rates.collectionRate * 100)}% collection rate: not enough of your own ` +
          `history yet to measure it`
        : `Based on ${invoiceCount} eligible invoices and your own ` +
          `${Math.round(rates.collectionRate * 100)}% collection rate`,
      basisLine: usingDefaultRate
        ? {
            text:
              `Based on ${invoiceCount} eligible invoices and an assumed ` +
              `${Math.round(rates.collectionRate * 100)}% collection rate: not enough of ` +
              `your own history yet to measure it`,
            key: 'insight.basis.collection_rate_assumed',
            params: { count: invoiceCount, percent: Math.round(rates.collectionRate * 100) },
          }
        : {
            text:
              `Based on ${invoiceCount} eligible invoices and your own ` +
              `${Math.round(rates.collectionRate * 100)}% collection rate`,
            key: 'insight.basis.collection_rate_measured',
            params: { count: invoiceCount, percent: Math.round(rates.collectionRate * 100) },
          },
    };
  }

  /**
   * Project for no-show spike
   */
  private projectNoShowSpike(insight: Insight, rates: HistoricalRates, currency: string): ImpactProjection {
    const noShowRate = insight.current_value || 0;
    const estimatedLoss = insight.estimated_impact_usd || 0;
    const expectedReduction = estimatedLoss * rates.noShowReduction;

    const usingDefaultReduction = rates.noShowReduction === DEFAULT_RATES.noShowReduction;

    return {
      doNothing: {
        summary: `${noShowRate.toFixed(1)}% no-show rate continues`,
        summaryLine: {
          text: `${noShowRate.toFixed(1)}% no-show rate continues`,
          key: 'insight.ret_no_show_spike.do_nothing',
          params: { percent: noShowRate.toFixed(1) },
        },
        details: `Potential loss of ~${formatMoney(estimatedLoss, currency)} per week in missed appointments`,
        detailsLine: {
          text: `Potential loss of ~${formatMoney(estimatedLoss, currency)} per week in missed appointments`,
          key: 'insight.ret_no_show_spike.do_nothing_detail',
          params: { amount: formatMoney(estimatedLoss, currency) },
        },
        projectedLoss: estimatedLoss,
      },
      letMeHandleIt: {
        summary: `I send reminders 24h before each booking`,
        summaryLine: {
          text: `I send reminders 24h before each booking`,
          key: 'insight.ret_no_show_spike.handle_it',
        },
        /* Same rule as `projectSalesStalled` above: the reduction is
           `DEFAULT_RATES.noShowReduction` until `kernel_executions` has enough
           rows to measure one, and that table is empty platform-wide. No
           percentage is quoted where none was observed. */
        ...(usingDefaultReduction
          ? {}
          : {
              details: `Typically reduces no-shows by ${Math.round(rates.noShowReduction * 100)}%`,
              detailsLine: {
                text: `Typically reduces no-shows by ${Math.round(rates.noShowReduction * 100)}%`,
                key: 'insight.ret_no_show_spike.handle_it_detail',
                params: { percent: Math.round(rates.noShowReduction * 100) },
              },
            }),
        projectedOutcome: {
          cashRecovered: expectedReduction,
          remindersSet: insight.affected_count || 0,
        },
      },
      confidence: usingDefaultReduction ? 'medium' : 'high',
      basis: usingDefaultReduction
        ? `Based on ${insight.affected_count ?? 0} recent no-shows. No reduction rate is ` +
          `quoted: there is not enough of your own history yet to measure one`
        : `Based on your own ${Math.round(rates.noShowReduction * 100)}% no-show reduction with reminders`,
      basisLine: usingDefaultReduction
        ? {
            text:
              `Based on ${insight.affected_count ?? 0} recent no-shows. No reduction rate is ` +
              `quoted: there is not enough of your own history yet to measure one`,
            key: 'insight.basis.noshow_rate_assumed',
            params: { count: insight.affected_count ?? 0 },
          }
        : {
            text:
              `Based on your own ${Math.round(rates.noShowReduction * 100)}% no-show ` +
              `reduction with reminders`,
            key: 'insight.basis.noshow_rate_measured',
            params: { percent: Math.round(rates.noShowReduction * 100) },
          },
    };
  }

  /**
   * Project for stalled sales
   */
  private projectSalesStalled(insight: Insight, rates: HistoricalRates, currency: string): ImpactProjection {
    const stalledCount = insight.affected_count || 0;
    /*
     * The detector's own figure, or none.
     *
     * This was `stalledCount * 500 * 0.2` — an invented average deal and an
     * invented conversion rate, multiplied together and shown to the owner in
     * their real currency as deals they were about to lose. Exactly the
     * constant the comment in `projectOpsUtilizationLow` describes removing;
     * it survived here.
     *
     * `SalesStalledDetector` prices these from the business's own data, or
     * leaves it unset when it cannot. Where it is unset the sentence stops at
     * the count and the time, which are both real.
     */
    /*
     * `toAmount`, not a `typeof` check. The column arrives from Postgres as a
     * STRING, so the old guard was false even when the detector had priced the
     * deals and this line silently vanished. See `toAmount`.
     */
    const potentialValue = toAmount(insight.estimated_impact_usd as number | string | null);
    const expectedResponses = Math.round(stalledCount * rates.responseRate);
    const manualTimeMinutes = stalledCount * 10;

    const usingDefaultRate = rates.responseRate === DEFAULT_RATES.responseRate;

    return {
      doNothing: {
        summary: `${stalledCount} lead${stalledCount !== 1 ? 's' : ''} go cold`,
        summaryLine: {
          text: `${stalledCount} leads go cold`,
          key: 'insight.sales_stalled.do_nothing',
          params: { count: stalledCount },
        },
        // The time is measured from the count; the money only sometimes exists.
        details: potentialValue === null
          ? `~${manualTimeMinutes} minutes of manual follow-up`
          : `Potential loss of ~${formatMoney(potentialValue, currency)} in deals, plus ~${manualTimeMinutes} minutes of manual follow-up`,
        detailsLine: potentialValue === null
          ? {
              text: `~${manualTimeMinutes} minutes of manual follow-up`,
              key: 'insight.sales_stalled.do_nothing_detail_time',
              params: { minutes: manualTimeMinutes },
            }
          : {
              text: `Potential loss of ~${formatMoney(potentialValue, currency)} in deals, plus ~${manualTimeMinutes} minutes of manual follow-up`,
              key: 'insight.sales_stalled.do_nothing_detail',
              params: { amount: formatMoney(potentialValue, currency), minutes: manualTimeMinutes },
            },
        projectedLoss: potentialValue ?? undefined,
        projectedEffort: `${manualTimeMinutes} minutes of follow-up`,
      },
      letMeHandleIt: {
        summary: `I follow up with all ${stalledCount} today`,
        summaryLine: {
          text: `I follow up with all ${stalledCount} today`,
          key: 'insight.sales_stalled.handle_it',
          params: { count: stalledCount },
        },
        /*
         * ───────────────────────────────────────────────────────────────────
         * NO RATE UNLESS WE MEASURED ONE.
         *
         * This said "Typically gets 25% response rate" — rendered to a live
         * Hebrew dashboard as "בדרך כלל מביא ל-25% שיעור תגובה" — and the 25
         * is `DEFAULT_RATES.responseRate`, a constant. The rates are computed
         * from `kernel_executions` and only when it holds at least 5 rows; that
         * table holds ZERO rows across the whole platform, so no owner has ever
         * been shown anything but the constant, and the sentence said
         * "typically" as though it had been observed.
         *
         * `projectCashArOverdue` already had this right, and its comment is the
         * rule: "A projection is fine; describing an assumption as measured
         * history is not." It was applied to one projection of three.
         *
         * Omitted rather than hedged, because this field is optional for
         * exactly this and the type says so: "A projection with one true line
         * beats one with a true line and an invented second." The summary above
         * it — "I follow up with all N today" — is true on its own.
         * ───────────────────────────────────────────────────────────────────
         */
        ...(usingDefaultRate
          ? {}
          : {
              details: `Typically gets ${Math.round(rates.responseRate * 100)}% response rate`,
              detailsLine: {
                text: `Typically gets ${Math.round(rates.responseRate * 100)}% response rate`,
                key: 'insight.sales_stalled.handle_it_detail',
                params: { percent: Math.round(rates.responseRate * 100) },
              },
            }),
        projectedOutcome: {
          leadsContacted: stalledCount,
          timeSaved: manualTimeMinutes,
        },
      },
      confidence: usingDefaultRate ? 'medium' : 'high',
      basis: usingDefaultRate
        ? `Based on ${stalledCount} stalled enquiries. No response rate is quoted: ` +
          `there is not enough of your own history yet to measure one`
        : `Based on ${stalledCount} stalled enquiries and your own ` +
          `${Math.round(rates.responseRate * 100)}% response rate`,
      basisLine: usingDefaultRate
        ? {
            text:
              `Based on ${stalledCount} stalled enquiries. No response rate is quoted: ` +
              `there is not enough of your own history yet to measure one`,
            key: 'insight.basis.response_rate_assumed',
            params: { count: stalledCount },
          }
        : {
            text:
              `Based on ${stalledCount} stalled enquiries and your own ` +
              `${Math.round(rates.responseRate * 100)}% response rate`,
            key: 'insight.basis.response_rate_measured',
            params: { count: stalledCount, percent: Math.round(rates.responseRate * 100) },
          },
    };
  }

  /**
   * Project for slow reply times (advisory only)
   */
  private projectSalesReplySlow(insight: Insight): ImpactProjection {
    const currentReplyTime = insight.current_value || 0;
    const baselineReplyTime = insight.baseline_value || 0;
    const percentSlower = insight.percent_change || 0;

    return {
      doNothing: {
        summary: `Reply time stays ${Math.abs(percentSlower).toFixed(0)}% slower`,
        summaryLine: {
          text: `Reply time stays ${Math.abs(percentSlower).toFixed(0)}% slower`,
          key: 'insight.sales_reply_slow.do_nothing',
          params: { percent: Math.abs(percentSlower).toFixed(0) },
        },
        details: `${currentReplyTime.toFixed(1)}h average vs your baseline of ${baselineReplyTime.toFixed(1)}h — may impact conversion rates`,
        detailsLine: {
          text: `${currentReplyTime.toFixed(1)}h average vs your baseline of ${baselineReplyTime.toFixed(1)}h — may impact conversion rates`,
          key: 'insight.sales_reply_slow.do_nothing_detail',
          params: { current: currentReplyTime.toFixed(1), baseline: baselineReplyTime.toFixed(1) },
        },
      },
      letMeHandleIt: {
        summary: `I can draft reply templates`,
        summaryLine: { text: `I can draft reply templates`, key: 'insight.sales_reply_slow.handle_it' },
        details: `Pre-written templates for common enquiries can speed up responses`,
        detailsLine: {
          text: `Pre-written templates for common enquiries can speed up responses`,
          key: 'insight.sales_reply_slow.handle_it_detail',
        },
        projectedOutcome: {
          timeSaved: 30, // 30 minutes saved with templates
        },
      },
      confidence: 'low',
      basis: 'Advisory insight: no direct action available',
      basisLine: {
        text: 'Advisory insight: no direct action available',
        key: 'insight.basis.advisory_no_action',
      },
    };
  }

  /**
   * Project for low utilization (advisory only)
   */
  private projectOpsUtilizationLow(insight: Insight, currency: string): ImpactProjection {
    const utilization = insight.current_value || 0;
    const unfilledHours = insight.affected_count || 0;

    /*
     * What a booking is actually worth here, or nothing.
     *
     * This was `const avgBookingValue = 75`, multiplied by the empty hours and
     * shown to the owner as their own potential revenue. Nobody chose $75: it
     * was the placeholder left behind when the detector stopped guessing, and
     * on the account where it was caught the real service price was $100, so
     * the figure was wrong in the currency AND wrong in the arithmetic.
     *
     * The detector now measures it from what has actually been charged and
     * passes it through. When it could not measure one, there is no money
     * sentence at all — the same rule the rest of this module follows: a
     * detector that cannot price a business reports no impact rather than a
     * figure somebody picked.
     */
    const measured = (insight.process_parameters as Record<string, unknown> | null)?.avg_booking_value;
    const avgBookingValue = typeof measured === 'number' && measured > 0 ? measured : null;
    const potentialRevenue = avgBookingValue === null ? null : unfilledHours * avgBookingValue;

    return {
      doNothing: {
        summary: `${(100 - utilization).toFixed(0)}% of your time stays empty`,
        summaryLine: {
          text: `${(100 - utilization).toFixed(0)}% of your time stays empty`,
          key: 'insight.ops_utilization_low.do_nothing',
          params: { percent: (100 - utilization).toFixed(0) },
        },
        /*
         * The hours are measured; the money is only sometimes. With no priced
         * booking behind it the sentence ends at the hours, which is the part
         * that is true, rather than carrying a figure nobody can check.
         */
        details: potentialRevenue === null
          ? `~${unfilledHours} hours available this week`
          : `~${unfilledHours} hours available this week, potential revenue of ~${formatMoney(potentialRevenue, currency)}`,
        detailsLine: potentialRevenue === null
          ? {
              text: `~${unfilledHours} hours available this week`,
              key: 'insight.ops_utilization_low.do_nothing_detail_hours',
              params: { hours: unfilledHours },
            }
          : {
              text: `~${unfilledHours} hours available this week, potential revenue of ~${formatMoney(potentialRevenue, currency)}`,
              key: 'insight.ops_utilization_low.do_nothing_detail',
              params: { hours: unfilledHours, amount: formatMoney(potentialRevenue, currency) },
            },
        projectedLoss: potentialRevenue ?? undefined,
      },
      letMeHandleIt: {
        summary: `Offer the free slots this week to past clients`,
        summaryLine: { text: `Offer the free slots this week to past clients`, key: 'insight.ops_utilization_low.handle_it' },
        details: `Run a special offer or reach out to past clients to fill your calendar`,
        detailsLine: {
          text: `Run a special offer or reach out to past clients to fill your calendar`,
          key: 'insight.ops_utilization_low.handle_it_detail',
        },
        projectedOutcome: {},
      },
      confidence: 'low',
      basis: 'Based on the hours still unbooked in your calendar this week',
      basisLine: {
        text: 'Based on the hours still unbooked in your calendar this week',
        key: 'insight.basis.advisory_promotional',
      },
    };
  }

  /**
   * Generic projection for unknown detectors
   */
  private projectGeneric(insight: Insight, currency: string): ImpactProjection {
    /*
     * The real risk where the row declares one, the old generic line where it
     * does not. See `riskOfInaction`: this is what stops every card that has
     * no bespoke projection from reading "the problem continues".
     */
    const risk = riskOfInaction(insight, currency);

    return {
      doNothing: {
        summary: risk?.text ?? 'Issue persists',
        summaryLine: risk ?? { text: 'Issue persists', key: 'insight.generic.do_nothing' },
        // Deliberately NOT the insight's description: it is already displayed
        // in full directly above this panel, and repeating it verbatim as the
        // consequence of inaction said nothing the reader had not just read.
        details: 'This pattern will continue without intervention',
        detailsLine: {
          text: 'This pattern will continue without intervention',
          key: 'insight.generic.do_nothing_generic_detail',
        },
      },
      letMeHandleIt: {
        summary: 'Take recommended action',
        summaryLine: { text: 'Take recommended action', key: 'insight.generic.handle_it' },
        // The recommendation IS worth repeating here — it is the thing being
        // offered, and it is generated in the user's language.
        details: insight.recommendation || 'Review and address this insight',
        detailsLine: insight.recommendation
          ? { text: insight.recommendation }
          : { text: 'Review and address this insight', key: 'insight.generic.handle_it_detail' },
        projectedOutcome: {},
      },
      confidence: 'low',
      basis: 'Generic projection: specific impact unknown',
      basisLine: {
        text: 'Generic projection: specific impact unknown',
        key: 'insight.basis.generic',
      },
    };
  }
}
