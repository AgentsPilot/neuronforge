/**
 * Is this Money row part of a booking, and if not, what is it?
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A standalone invoice (no booking behind it) rendered on the Money page
 * exactly like a booking order: the client's name, then the service name. The
 * owner read INV-00013, "Clean4U office based card pay", as part of a booking
 * it never belonged to. The row now says so under the name.
 *
 * Read from what `buildMoneyItems` already decided, with no new query:
 *
 *   `bookingId`   set on every row that belongs to a booking, including an
 *                 invoice grouped through its booking, an invoice whose
 *                 booking was not loaded, and a plan charge the Money route
 *                 grouped through its period (`planChargeBooking`). Any of
 *                 those is part of a booking: no line.
 *   `kind`        `booking` with no `bookingId` is a plan period with no
 *                 booking at all: a genuinely standalone plan.
 *   `entries`     a `standalone` row's single entry says whether it is an
 *                 invoice. A loose card payment with no invoice gets no line:
 *                 nothing about it looks like a booking.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/payments/moneyRowOrigin
 */

import type { MoneyItem } from '@/lib/payments/moneyItems';

/** Which "not part of a booking" line a row carries, or null for none. */
export type NotInBooking = 'invoice' | 'plan' | null;

export function notInBooking(item: Pick<MoneyItem, 'kind' | 'bookingId' | 'entries'>): NotInBooking {
  if (item.bookingId) return null;

  // A plan period nothing joined to a booking: `buildMoneyItems` files it as
  // an order (`kind: 'booking'`) and leaves `bookingId` null.
  if (item.kind === 'booking') {
    return item.entries.some(entry => entry.planPeriod || entry.isPlanPeriod) ? 'plan' : null;
  }

  return item.entries.some(entry => entry.invoiceId) ? 'invoice' : null;
}

/** The translation key for that line. */
export const NOT_IN_BOOKING_KEY = {
  invoice: 'money.not_in_booking_invoice',
  plan: 'money.not_in_booking_plan',
} as const;
