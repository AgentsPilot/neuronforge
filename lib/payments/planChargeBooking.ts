/**
 * A plan charge that lost its booking still belongs to its order.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The Money page groups payments into orders by `payment_transactions.booking_id`.
 * A card plan's period can be recorded before the plan is linked to its booking
 * (live case 2026-12-07: written 0.12s before the link), so the charge carries
 * no booking and rendered as an order of its own beside the booking it paid.
 *
 * The period row knows better: it names the charge in `transaction_id` and the
 * booking in `booking_id`. This lends the charge that booking, for grouping
 * only. Nothing is written.
 *
 * Counted once either way. The paid period inside the booking's order is never
 * counted as money (`unpaidPeriods` drops `paid`; collected comes from entries),
 * so moving the charge's entry under the booking moves the figure, it does not
 * add a second one.
 *
 * ONLY A CHARGE WITH NO BOOKING is touched. A charge already naming a booking
 * keeps it, even if a period says otherwise. Both inputs must already be scoped
 * to the signed-in owner: this joins two lists, it does not check tenancy.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/payments/planChargeBooking
 */

/** The two fields of a plan period this needs. */
export interface PlanPeriodChargeLink {
  booking_id: string | null;
  transaction_id: string | null;
}

/**
 * The transactions, with each orphaned plan charge given the booking of the
 * period that names it. Rows needing no change are returned as they were.
 */
export function lendPlanChargesTheirBooking<T extends { id: string; booking_id?: string | null }>(
  transactions: T[],
  periods: PlanPeriodChargeLink[]
): T[] {
  const bookingOfCharge = new Map<string, string>();
  for (const period of periods) {
    if (period.transaction_id && period.booking_id && !bookingOfCharge.has(period.transaction_id)) {
      bookingOfCharge.set(period.transaction_id, period.booking_id);
    }
  }

  if (bookingOfCharge.size === 0) return transactions;

  return transactions.map(transaction => {
    if (transaction.booking_id) return transaction;
    const bookingId = bookingOfCharge.get(transaction.id);
    return bookingId ? { ...transaction, booking_id: bookingId } : transaction;
  });
}
