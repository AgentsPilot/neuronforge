/**
 * Cash AR Overdue Detector
 *
 * Detects when accounts receivable is overdue (7+ days).
 * This is an absolute threshold detector - no baseline needed.
 *
 * @see docs/INSIGHT_SYSTEM_PLAN.md Section 3
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { BaseDetector } from './BaseDetector';
import type { DetectorDefinition, DetectionResult, InsightSeverity } from '../types';
import { PaymentInvoiceRepository } from '@/lib/repositories/PaymentRepository';
import {
  OVERDUE_AFTER_DAYS,
  UNPAID_INVOICE_STATUSES,
  overdueSelector,
  totalOverdue,
} from '@/lib/payments/overdueReceivables';
import { createLogger } from '@/lib/logger';

const logger = createLogger({ module: 'CashArOverdueDetector' });

export class CashArOverdueDetector extends BaseDetector {
  definition: DetectorDefinition = {
    id: 'cash_ar_overdue',
    name: 'Overdue Invoices',
    category: 'cash_flow',
    description: 'Detects invoices that are 7+ days overdue',

    watchedMetrics: ['cashflow.ar_overdue_usd'],
    documentsEventTypes: ['invoice.overdue'],

    baselineWindow: 'week', // Not used for absolute threshold
    thresholdType: 'absolute',
    threshold: 0, // Any AR > 0 with 7+ days
    direction: 'above',
    minSamples: 1, // Can fire immediately

    severityFn: (arAmount: number): InsightSeverity => {
      if (arAmount >= 5000) return 'critical';
      if (arAmount >= 2000) return 'high';
      if (arAmount >= 500) return 'medium';
      return 'low';
    },

    pairedProcessId: 'chase_overdue_invoices',
    /*
     * Runs even while this category's vector is dark, because an invoice past its due date is a document that exists, not a rate — the
     * first one is as overdue as the fiftieth.
     */
    ignoresVectorMaturity: true,

    /*
     * `claimType: 'instance'`.
     *
     * Money owed on NAMED invoices. The sum is true at any sample size -- three
     * overdue invoices are three overdue invoices whether the business has
     * taken thirty payments or three -- so there is no denominator to declare
     * and no rate being claimed.
     *
     * Declared rather than left to default: `effectiveClaimType` assumes
     * `rate` for an undeclared detector, which holds the card until the
     * vector is fully lit. For a claim that is true from the first row,
     * that is silence with no safety benefit. Hazard H15.
     */
    claimType: 'instance',

    eligibleForAutomation: true,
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

    /*
     * ─────────────────────────────────────────────────────────────────────────
     * THE POPULATION IS DECLARED ONCE, IN `payments/overdueReceivables.ts`.
     *
     * This card's figure and the `cashflow.ar_overdue_usd` series that the
     * outcome loop re-reads to judge whether her action helped came from two
     * different selections under one metric key — 2 invoices and 222.04 here
     * against 4 and 514.04 there, on a live account. The selector, the
     * already-settled filter and the currency rule now all come from one
     * place, so the two cannot drift again.
     * ─────────────────────────────────────────────────────────────────────────
     */
    const now = new Date();
    const invoiceRepo = new PaymentInvoiceRepository(this.supabase);
    const { data: fetched, error } = await invoiceRepo.getOverdueInvoices(
      userId,
      overdueSelector(now)
    );

    if (error) {
      throw error;
    }

    const owed = totalOverdue(fetched ?? []);

    /*
     * Nothing counted: no invoices at all, or every amount unreadable or
     * non-positive, or the money has already moved. No finding either way.
     */
    if (owed.counted.length === 0) {
      this.logDetection(userId, null);
      return null;
    }

    /*
     * ─────────────────────────────────────────────────────────────────────────
     * THE DENOMINATOR: HER UNPAID INVOICES, NOT ALL OF THEM EVER.
     *
     * "16 overdue" says nothing about scale. "16 of your 24 unpaid invoices"
     * does, and it is the figure that stands in for a baseline on a card that
     * has none — which is nearly every card: 142 of 145 live insights carry no
     * `baseline_value` at all.
     *
     * The population is the one `overdueReceivables.ts` already declares, so
     * the denominator and the numerator are selected by the same list and
     * cannot drift. All-time would be the wrong choice twice over: it only
     * grows, so the share shrinks as she invoices more, and a paid invoice from
     * last year is not something she is waiting on.
     *
     * A head-only count, so this costs no rows.
     *
     * ⚠️ Deliberately NOT a far-future `asOfDate` on the existing read. That is
     * exactly how `MetricsComputeService` came to disagree with this detector
     * about which invoices are overdue: `asOfDate: '9999-12-31'` neutralises
     * the date test, and step 0 of this plan existed to remove it.
     *
     * The count does not apply `moneyHasNotMoved`, which is row-level, so a
     * settled invoice whose status is stale is still counted in the
     * denominator. That inflates it slightly and therefore UNDERSTATES the
     * share that is overdue, which is the safe direction for an alarm.
     * ─────────────────────────────────────────────────────────────────────────
     */
    const unpaid = await invoiceRepo.count(userId, {
      status: UNPAID_INVOICE_STATUSES.join(','),
    });

    /*
     * Absent rather than wrong. A failed count, or one below the number of
     * overdue invoices we are holding, cannot produce an honest "N of M" — and
     * "16 of your 3" would be read as a bug, correctly.
     */
    const denominator =
      unpaid.data !== null && unpaid.data >= owed.counted.length ? unpaid.data : undefined;

    if (denominator === undefined) {
      logger.info(
        { userId, counted: owed.counted.length, unpaid: unpaid.data },
        'No denominator for the overdue card: the unpaid count is missing or smaller than the overdue set'
      );
    }

    if (owed.singleCurrency === null) {
      logger.info(
        { userId, currencies: owed.byCurrency.map(c => c.currency), invoices: owed.counted.length },
        'Overdue invoices span more than one currency; reporting the count without a combined total'
      );
    }

    /*
     * Graded on the LARGEST SINGLE-CURRENCY total, which is always a real
     * figure in a real currency — never on the sum across currencies.
     *
     * Grading on the count instead would have put every multi-currency account
     * in the lowest band, since `severityFn` reads an amount and nothing else.
     *
     * The second argument is the baseline the interface requires and this
     * detector's own `severityFn` ignores: it is an absolute threshold, so
     * there is nothing to have moved from. Zero, matching `baselineValue`
     * below.
     */
    const severity = this.definition.severityFn(owed.largest, 0);

    const result = this.createDetectionResult({
      severity,
      metricKey: 'cashflow.ar_overdue_usd',
      /*
       * The money where one currency makes it honest, otherwise the COUNT.
       *
       * `currentValue` feeds `metricKey` `cashflow.ar_overdue_usd`, and a key
       * naming a currency may only ever carry a single-currency figure. Where
       * several are in play there is no honest total, and the count is the one
       * true thing left to say.
       *
       * ⚠️ So this field holds two different units depending on the account.
       * `affectedCount` is the only field that is always a count, and the
       * outcome loop's gap fallback reads THAT — see `gapAsMeasure.ts`, whose
       * allow-list was built on the belief that this field held 16 invoices
       * when every live row held money.
       */
      currentValue: owed.total ?? owed.counted.length,
      baselineValue: 0, // No baseline for absolute threshold
      thresholdValue: this.definition.threshold,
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
      affectedEntityType: 'invoice',
      affectedEntityIds: owed.counted.map((inv) => inv.id),
      affectedCount: owed.counted.length,
      /*
       * The denominator and what it counts. `BaseDetector` puts both on
       * `process_parameters` and the card builds the sentence from them; the
       * unit is explicit rather than inferred, because a number with no noun
       * is the fault `countNouns.ts` exists to prevent.
       */
      sampleSize: denominator,
      /*
       * `unpaid_invoice`, not `invoice`. The unit has to name the POPULATION,
       * because that is what makes the share true: 24 is her unpaid invoices,
       * not every invoice she has ever raised. A generic noun would let the
       * same key be reused by a detector counting a different set, and the
       * sentence would quietly start meaning something else.
       */
      sampleUnit: 'unpaid_invoice',
      /* Undefined where currencies span: no money claim rather than a wrong one. */
      estimatedImpactUsd: owed.total ?? undefined,
      impactDirection: 'loss',
      impactPeriod: 'monthly',
      processParameters: {
        days_threshold: OVERDUE_AFTER_DAYS,
        tone: 'professional',
        invoice_ids: owed.counted.map((inv) => inv.id),
        /* Always the split, so a reader can see what the total is made of. */
        currency: owed.singleCurrency ?? undefined,
        owed_by_currency: owed.byCurrency,
      },
    });

    this.logDetection(userId, result);
    return result;
  }
}
