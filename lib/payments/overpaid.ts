/**
 * What an invoice's payments actually took, against what it billed.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS EXISTS (money audit 2026-12-11, item #1-display).
 *
 * Booking 32f0d1b9: a ₪46.66 invoice was charged ₪93.32 at Stripe. Every money
 * figure is built from the INVOICE amount, so the extra ₪46.66 the client paid
 * appeared nowhere, and refunding it read "refunded in full, you kept 0".
 *
 * The set of payments counted is the database trigger's own
 * (`20260828d_invoice_refund_state.sql`): `succeeded` and `refunded`. A
 * transaction carries its own `refunded_amount`, so its `amount` is the gross
 * charge and nothing is counted twice. Only payments in the invoice's own
 * currency count: money is never compared across currencies.
 *
 * Pure: no I/O.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/payments/overpaid
 */

/** The payment statuses that mean money arrived, as the refund trigger reads them. */
const CHARGED_STATUSES = new Set(['succeeded', 'refunded']);

const cents = (value: number) => Math.round(value * 100) / 100;

/** Gross money taken against one invoice, in its own currency. */
export function chargedOnInvoice(
  currency: string,
  payments: ReadonlyArray<{ amount: number | string | null; currency?: string | null; status: string }>
): number {
  return cents(
    payments
      /* Case-insensitive: a code stored as 'ils' is still shekels. */
      .filter(
        t =>
          CHARGED_STATUSES.has(t.status) &&
          (!t.currency || t.currency.toUpperCase() === currency.toUpperCase())
      )
      .reduce((sum, t) => sum + (Number(t.amount) || 0), 0)
  );
}

/** How much more than the bill was taken; 0 when it was not more. */
export function overpaidOf(invoiceAmount: number, charged: number): number {
  return Math.max(0, cents(charged - invoiceAmount));
}
