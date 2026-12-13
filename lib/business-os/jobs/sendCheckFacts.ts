/**
 * The facts the A3 money checks reason over, read through repositories
 * (Learning Loop Phase A slice 8, A3-R4, A3-R6, A3-R7).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * SERVER ONLY. User-scoped reads per checked send:
 *   - per currency the message names (a statement may name several, CR8-1):
 *     the paid invoices AND the succeeded payments of the last 12 months in
 *     THAT currency (`PaymentInvoiceRepository.listPaidAmounts`,
 *     `PaymentTransactionRepository.listSucceededAmounts`, owner decision
 *     2026-12-08), combined so a payment that settled a counted invoice is
 *     counted once (`combinePaidHistory`). Never another currency's.
 *   - whether the client has paid before (`hasPaidBefore`).
 *
 * A read that fails is answered `'unreadable'`, logged with its error, and
 * never thrown: the pure check turns it into a hold (`check_unreadable`), so
 * the send waits for the owner instead of going out unchecked or being lost.
 *
 * `userId` is the processed row's, handed in by the gate (SR-12); `contactId`
 * comes from the send function's own user-scoped read. Nothing here takes an
 * id from a payload.
 *
 * Its own module so a test stubs these reads with one `jest.mock` and no test
 * reaches the network (G8).
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/jobs/sendCheckFacts
 */

import { createLogger } from '@/lib/logger';
import { paymentInvoiceRepository, paymentTransactionRepository } from '@/lib/repositories/PaymentRepository';
import { paymentPlanRepository } from '@/lib/repositories/PaymentPlanRepository';
import { clientSendDecisionRepository } from '@/lib/repositories/ClientSendDecisionRepository';
import { isSettledInvoice, hasBeenRefunded } from '@/lib/payments/invoiceSettlement';
import {
  BOOKING_PAID_ON_ANOTHER_INVOICE,
  combinePaidHistory,
  historySince,
  normalCurrency,
  type MoneyCheckFacts,
  type PaidInvoiceAmount,
} from './sendChecks';

const logger = createLogger({ module: 'BusinessOS', service: 'SendCheckFacts' });

export interface MoneyCheckRead {
  userId: string;
  contactId: string | null;
  /** Every currency the message names; each is read on its own. Missing ones are skipped (the check holds on them). */
  currencies: ReadonlyArray<string | null | undefined>;
  now?: Date;
  /**
   * The invoice a reminder is about, `invoice_chase` only. When given, the
   * loader also answers whether its booking was already paid on another,
   * identical invoice (`bookingPaidElsewhere`).
   */
  invoiceId?: string | null;
}

/**
 * `true`: a duplicate of a bill already paid, hold it. `false`: not one.
 * `'unreadable'`: a read failed, hold it as unchecked. Absent when not asked.
 */
export type BookingPaidElsewhere = boolean | 'unreadable';

export type LoadedMoneyCheckFacts = Pick<MoneyCheckFacts, 'paidInvoices' | 'paidBefore'> & {
  bookingPaidElsewhere?: BookingPaidElsewhere;
  /** The settled invoice it duplicates, stored on the decision for the owner's card. */
  duplicateOfInvoiceId?: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** PostgREST's "no row" on `.single()`: a miss, not a failure. */
function isNoRow(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === 'PGRST116';
}

function sameMoney(a: { amount?: unknown; currency?: unknown }, b: { amount?: unknown; currency?: unknown }): boolean {
  const currencyA = normalCurrency(typeof a.currency === 'string' ? a.currency : null);
  const currencyB = normalCurrency(typeof b.currency === 'string' ? b.currency : null);
  /* Never across currencies: an unknown currency matches nothing. */
  if (!currencyA || currencyA !== currencyB) return false;
  const amountA = Number(a.amount);
  const amountB = Number(b.amount);
  return Number.isFinite(amountA) && Number.isFinite(amountB) && Math.abs(amountA - amountB) < 0.005;
}

/**
 * Was this invoice's booking already paid on ANOTHER, identical invoice?
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Money audit #11: booking 8079b913 had a ₪300 invoice paid and a second ₪300
 * invoice for the same booking chased eleven times. The sender's settled guard
 * asks only about THIS invoice. Owner rule: hold it and show her; never cancel
 * the invoice.
 *
 * A duplicate only (SA point 8): settled, not refunded, not cancelled, the
 * SAME currency and the SAME amount, and neither bill named by a plan period
 * or stage, where several bills on one booking are normal. A bill of another
 * amount is a charge the owner chose to add, and is chased as usual.
 *
 * Read order (SA point 10): not a uuid, or not one of this user's invoices, is
 * "no", decided quietly. Only a read ERROR is `'unreadable'`.
 *
 * Asked last, and only when a duplicate is found (SA point 11): if the owner
 * already released a hold for this reason, she chose to chase it, so "no".
 * ─────────────────────────────────────────────────────────────────────────────
 */
async function bookingPaidElsewhere(
  userId: string,
  invoiceId: string
): Promise<{ answer: BookingPaidElsewhere; duplicateOf?: string }> {
  if (!UUID.test(invoiceId)) return { answer: false };

  const own = await paymentInvoiceRepository.findById(invoiceId, userId);
  if (own.error) return isNoRow(own.error) ? { answer: false } : { answer: 'unreadable' };
  const open = own.data;
  if (!open?.booking_id) return { answer: false };
  if (isSettledInvoice(open) || open.status === 'cancelled') return { answer: false };

  const onBooking = await paymentInvoiceRepository.findByBookingId(open.booking_id, userId);
  if (onBooking.error || !onBooking.data) return { answer: 'unreadable' };

  const paidTwins = onBooking.data.filter(
    other =>
      other.id !== open.id &&
      other.status !== 'cancelled' &&
      isSettledInvoice(other) &&
      !hasBeenRefunded(other) &&
      sameMoney(other, open)
  );
  if (paidTwins.length === 0) return { answer: false };

  const named = await paymentPlanRepository.findInvoiceIdsNamedByPeriods(userId, [
    open.id,
    ...paidTwins.map(other => other.id),
  ]);
  if (named.error || !named.data) return { answer: 'unreadable' };
  const namedIds = new Set(named.data);
  if (namedIds.has(open.id)) return { answer: false };
  const twin = paidTwins.find(other => !namedIds.has(other.id));
  if (!twin) return { answer: false };

  const released = await clientSendDecisionRepository.hasReleasedHoldWithReason({
    userId,
    jobId: 'invoice_chase',
    entityId: open.id,
    reason: BOOKING_PAID_ON_ANOTHER_INVOICE,
  });
  if (released.error || released.data === null) return { answer: 'unreadable' };
  if (released.data) return { answer: false };

  return { answer: true, duplicateOf: twin.id };
}

/** One currency's history: its paid invoices and its succeeded payments, counted once. */
async function historyIn(userId: string, currency: string, since: Date): Promise<PaidInvoiceAmount[] | 'unreadable'> {
  const [invoices, payments] = await Promise.all([
    paymentInvoiceRepository.listPaidAmounts(userId, currency, since),
    paymentTransactionRepository.listSucceededAmounts(userId, currency, since),
  ]);
  if (invoices.error || !invoices.data || payments.error || !payments.data) {
    logger.error(
      { err: invoices.error ?? payments.error, userId, currency },
      'Paid history unreadable; the send is held'
    );
    return 'unreadable';
  }
  return combinePaidHistory(invoices.data, payments.data);
}

/** The reads, in parallel. Never throws. */
export async function loadMoneyCheckFacts(read: MoneyCheckRead): Promise<LoadedMoneyCheckFacts> {
  const { userId, contactId } = read;
  const currencies = [
    ...new Set(read.currencies.map(normalCurrency).filter((code): code is string => code !== null)),
  ];
  const since = historySince(read.now ?? new Date());

  const [histories, paid, duplicate] = await Promise.all([
    /* No currency at all: nothing to compare with, and the check holds on the missing currency itself. */
    Promise.all(currencies.map(currency => historyIn(userId, currency, since))),
    /* No client: it cannot be told, and the check holds (CR8-2). */
    contactId ? paymentInvoiceRepository.hasPaidBefore(userId, contactId) : Promise.resolve(null),
    /* Money audit #11: only when the caller names the invoice. A throw is a failed read. */
    read.invoiceId
      ? bookingPaidElsewhere(userId, read.invoiceId).catch(err => {
          logger.error({ err, userId }, 'Duplicate-bill check unreadable; the send is held');
          return { answer: 'unreadable' as const, duplicateOf: undefined };
        })
      : Promise.resolve(null),
  ]);

  /* One unreadable currency makes the whole history unreadable: the send holds, it never half-checks. */
  const paidInvoices: MoneyCheckFacts['paidInvoices'] = histories.some(history => history === 'unreadable')
    ? 'unreadable'
    : (histories as PaidInvoiceAmount[][]).flat();

  let paidBefore: MoneyCheckFacts['paidBefore'] = null;
  if (paid) {
    if (paid.error || paid.data === null) {
      logger.error({ err: paid.error, userId, contactId }, 'Paid-before unreadable; the send is held');
      paidBefore = 'unreadable';
    } else {
      paidBefore = paid.data;
    }
  }

  return {
    paidInvoices,
    paidBefore,
    ...(duplicate
      ? {
          bookingPaidElsewhere: duplicate.answer,
          ...(duplicate.duplicateOf ? { duplicateOfInvoiceId: duplicate.duplicateOf } : {}),
        }
      : {}),
  };
}
