/**
 * Which period of a card plan a bill is for. The join that stops a period
 * being billed twice.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE DEFECT
 *
 * Stripe raises a card plan's later bills itself, on the subscription's cycle.
 * `mirrorPlanBill` reflects each one into `payment_invoices`, but wrote the row
 * without saying which period it was for: the period stayed `pending` with no
 * `invoice_id`, as if nothing had asked for it.
 *
 * When the subscription later ended (`cancel_at` reached), the hourly
 * dated-stage billing in `PaymentReminderService.billDueDatedStages` saw a
 * `pending` period on a plan that can no longer charge — the stranded-period
 * rule, correct on its own — and `billStage` raised a SECOND invoice for it.
 * Nothing asked whether a bill already existed.
 *
 * Live case (test mode), five bookings on one account. Booking 6caf0b33:
 * Stripe's bill for period 2 mirrored 25 Nov and never joined; subscription
 * cancelled 26 Nov 18:57; our own invoice for the same period 26 Nov 19:40.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * TWO HALVES, ONE MODULE
 *
 *   `linkStripeBillToPlanPeriod`  the mirror joins the bill to its period the
 *                                 moment it writes it. The root fix.
 *   `findOpenStripeBillForPeriod` `billStage` asks, before raising, whether a
 *                                 Stripe bill already covers the period. The
 *                                 net under the first half, for a join that
 *                                 failed or a bill mirrored before it existed.
 *
 * Both are NEVER FATAL. A failed join leaves the period as it was before this
 * existed; a failed lookup makes `billStage` hold off this run rather than
 * guess, because the cost of guessing wrong is a client billed twice.
 *
 * Data access through repositories only (CLAUDE.md rule 1), every read and
 * write scoped by the plan owner's `user_id` (tenant-isolation-guard): the
 * owner comes from our own plan row, whose ownership the caller has already
 * proved, never from Stripe's payload.
 *
 * @module lib/payments/planPeriodBill
 */

import 'server-only';

import type { Logger } from '@/lib/logger';
import {
  paymentPlanRepository,
  type UnbilledPlanPeriod,
} from '@/lib/repositories/PaymentPlanRepository';
import { paymentInvoiceRepository } from '@/lib/repositories/PaymentRepository';

/**
 * The period a Stripe bill is for, out of the plan's unbilled ones.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE SAME RULE `recordPlanPeriodPaid` USES, not a second one.
 *
 * That writer names the period a Stripe invoice pays as `periods_paid + 1`:
 * the plan's next period after the ones already collected. A bill Stripe has
 * just raised is for that same next period, so the mirror passes the same
 * number and this prefers it.
 *
 * When that period is not free — already joined to a bill, or the count is
 * behind because an earlier bill is still open on an invoice-collected plan —
 * the earliest unbilled period is taken instead. Bills are raised in period
 * order, so the oldest unasked period is the one a new bill asks for.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Pure. `null` when there is nothing to join.
 */
export function choosePeriodForStripeBill(
  periods: UnbilledPlanPeriod[],
  expectedInstallmentNumber: number | null
): UnbilledPlanPeriod | null {
  if (periods.length === 0) return null;

  if (expectedInstallmentNumber !== null) {
    const exact = periods.find(p => p.installment_number === expectedInstallmentNumber);
    if (exact) return exact;
  }

  return [...periods].sort((a, b) => a.installment_number - b.installment_number)[0];
}

export interface LinkStripeBillInput {
  /** The plan owner, from our own plan row (ownership already proved). */
  userId: string;
  /** Our `payment_plan_subscriptions` row id, which periods carry as `subscription_id`. */
  planSubscriptionId: string;
  /** Our `payment_invoices` row id for the Stripe bill. */
  invoiceId: string;
  /** `periods_paid + 1` from the plan row, as `recordPlanPeriodPaid` counts it. */
  expectedInstallmentNumber: number | null;
  log: Logger;
}

/**
 * Join a mirrored Stripe bill to the period it is for, and mark that period
 * `billed`.
 *
 * Safe to call twice: the write is conditional on the period still being
 * `pending` with no `invoice_id`, and a bill a period already names is never
 * joined to a second one.
 *
 * Never throws.
 *
 * @returns the id of the period joined, or `null` when none was.
 */
export async function linkStripeBillToPlanPeriod(input: LinkStripeBillInput): Promise<string | null> {
  const { userId, planSubscriptionId, invoiceId, expectedInstallmentNumber, log } = input;

  try {
    /* Already some period's? Then there is nothing to do, and joining it to a
       second period would make one bill stand for two. */
    const named = await paymentPlanRepository.findInvoiceIdsNamedByPeriods(userId, [invoiceId]);
    if (named.error) {
      log.warn({ invoiceId, planSubscriptionId }, 'Could not tell whether this plan bill is already joined; left as it is');
      return null;
    }
    if ((named.data ?? []).includes(invoiceId)) return null;

    const { data: periods, error } = await paymentPlanRepository.findUnbilledPeriodsOfSubscription(
      userId,
      planSubscriptionId
    );

    if (error || !periods) {
      log.warn({ invoiceId, planSubscriptionId }, 'Could not read the plan periods; the bill is not joined to one');
      return null;
    }

    const period = choosePeriodForStripeBill(periods, expectedInstallmentNumber);

    if (!period) {
      /* Not an anomaly on its own: a plan whose periods were never projected,
         or whose periods are all paid, billed or cancelled. Logged so a bill
         that should have found a period can be traced. */
      log.info({ invoiceId, planSubscriptionId }, 'No unbilled plan period for this Stripe bill');
      return null;
    }

    /* Defence in depth: the read was scoped by owner, and the row says so too. */
    if (period.user_id !== userId) {
      log.error({ invoiceId, planSubscriptionId }, 'Plan period belongs to another owner - not joining the bill');
      return null;
    }

    const { data: linked, error: linkError } = await paymentPlanRepository.linkPeriodToExistingBill(
      userId,
      period.id,
      invoiceId,
      'pending'
    );

    if (linkError || !linked) {
      log.warn(
        { invoiceId, periodId: period.id, planSubscriptionId },
        'Plan bill not joined to its period (the period moved on, or the write failed)'
      );
      return null;
    }

    log.info(
      { invoiceId, periodId: period.id, installmentNumber: period.installment_number, planSubscriptionId },
      'Joined a Stripe plan bill to its period'
    );
    return period.id;
  } catch (err) {
    log.warn({ err, invoiceId, planSubscriptionId }, 'Joining a Stripe plan bill to its period threw');
    return null;
  }
}

/** The period `billStage` has just claimed, as much of it as this needs. */
export interface ClaimedPlanPeriod {
  user_id: string;
  booking_id?: string | null;
  subscription_id?: string | null;
  amount: number | string | null;
  currency?: string | null;
}

export interface OpenStripeBillAnswer {
  /** Our invoice row id of the Stripe bill that covers the period, or `null`. */
  invoiceId: string | null;
  /** Set when the question could not be answered; the caller must not bill. */
  error: Error | null;
}

/**
 * Is there already an open Stripe bill for this period?
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Only a CARD plan's period can have one: Stripe raises bills only on a
 * subscription. A quote stage, a milestone or an invoice-based plan's period
 * has no `subscription_id`, so this answers "none" without a read and those
 * bill exactly as before.
 *
 * A bill covers the period when it is:
 *   · this owner's, on this booking (`mirrorPlanBill` writes the plan's
 *     booking onto the row)
 *   · backed by a Stripe invoice, and still open (draft, sent or overdue)
 *   · for the same amount and currency as the period
 *   · named by no period yet — one bill stands for one period
 *
 * Oldest first, for the reason `choosePeriodForStripeBill` takes the earliest
 * period: bills are raised in period order.
 *
 * AN UNANSWERABLE QUESTION IS NOT "NO". A failed read returns `error`, and the
 * caller holds off rather than bill: the period is billed on a later run once
 * the answer can be read, which is a delay; billing on a guess is a client
 * asked twice for the same money.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Never throws.
 */
export async function findOpenStripeBillForPeriod(
  period: ClaimedPlanPeriod,
  log: Logger
): Promise<OpenStripeBillAnswer> {
  if (!period.subscription_id || !period.booking_id) return { invoiceId: null, error: null };

  try {
    const { data: bills, error } = await paymentInvoiceRepository.findOpenStripeBillsForBooking(
      period.booking_id,
      period.user_id
    );

    if (error || !bills) {
      return { invoiceId: null, error: error ?? new Error('Open Stripe bills could not be read') };
    }

    const amount = Number(period.amount);
    const currency = (period.currency ?? '').toUpperCase();

    const sameMoney = bills.filter(
      bill =>
        Math.abs(Number(bill.amount) - amount) < 0.005 &&
        (bill.currency ?? '').toUpperCase() === currency
    );

    if (sameMoney.length === 0) return { invoiceId: null, error: null };

    const named = await paymentPlanRepository.findInvoiceIdsNamedByPeriods(
      period.user_id,
      sameMoney.map(bill => bill.id)
    );

    if (named.error || !named.data) {
      return { invoiceId: null, error: named.error ?? new Error('Joined bills could not be read') };
    }

    const taken = new Set(named.data);
    const free = sameMoney.find(bill => !taken.has(bill.id));

    return { invoiceId: free?.id ?? null, error: null };
  } catch (err) {
    log.warn({ err, bookingId: period.booking_id }, 'Looking for an existing Stripe bill threw');
    return { invoiceId: null, error: err as Error };
  }
}
