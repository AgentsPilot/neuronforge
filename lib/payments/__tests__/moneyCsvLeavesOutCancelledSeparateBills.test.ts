/**
 * The money export prints what the order is worth, not a cancelled duplicate.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Money audit 2026-12-11, item #12. Five bookings carry a plan of 2 x ₪400 and a
 * third ₪400 bill linked to the booking but to no instalment, which the owner
 * cancelled (booking 6caf0b33 is the one the owner looked at). The open card and
 * the closed row say 800; the CSV said Amount 1,200 and Never collected 400,
 * counting a bill nobody agreed to.
 *
 * SA's rule (Fix C review point 9): subtract only CANCELLED separate bills, the
 * same rule `rowSummary` already applies (`cancelledStraysIn`). Not
 * `orderValueOf`, which also drops PAID and open separate bills: the CSV has no
 * bar, and a paid add-on bill vanishing from the file would leave money in the
 * bank that no row accounts for. The deliberate face-value rule stays
 * (`moneyCsv.ts`: voided plan STAGES are in Amount and in Never collected).
 *
 * Pure: `buildMoneyCsvRows` over items built by `buildMoneyItems`.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { buildMoneyCsvRows } from '@/lib/payments/moneyCsv';
import {
  buildMoneyItems,
  type MoneyInvoice,
  type MoneyPeriod,
  type MoneyPlan,
  type MoneyTransaction,
} from '@/lib/payments/moneyItems';

const t = () => '';
const formatDate = (d: string) => d.slice(0, 10);

/** Column positions, as `buildMoneyCsvRows` writes them. */
const AMOUNT = 4;
const NEVER_COLLECTED = 6;
const CURRENCY = 7;

const BOOKING = { id: 'b-6caf0b33', title: 'Package', status: 'confirmed', startTime: '2026-11-01T09:00:00Z' };

function invoice(id: string, over: Partial<MoneyInvoice> = {}): MoneyInvoice {
  return {
    id,
    amount: 400,
    currency: 'ILS',
    status: 'paid',
    created_at: '2026-11-01T00:00:00Z',
    paid_at: '2026-11-02T00:00:00Z',
    due_date: '2026-11-02',
    booking_id: BOOKING.id,
    sent_at: '2026-11-01T00:00:00Z',
    ...over,
  };
}

function paidBy(invoiceId: string, amount = 400, currency = 'ILS'): MoneyTransaction {
  return {
    id: `tx-${invoiceId}`,
    amount,
    currency,
    status: 'succeeded',
    invoice_id: invoiceId,
    paid_at: '2026-11-02T00:00:00Z',
    created_at: '2026-11-02T00:00:00Z',
  };
}

function period(n: number, invoiceId: string, status = 'paid'): MoneyPeriod {
  return {
    id: `p${n}`,
    installmentNumber: n,
    amount: 400,
    currency: 'ILS',
    dueDate: '2026-11-02',
    status,
    paidAt: status === 'paid' ? '2026-11-02T00:00:00Z' : null,
    transactionId: null,
    invoiceId,
  };
}

const plan = (periods: MoneyPeriod[]): MoneyPlan => ({
  id: 'plan-1',
  installmentCount: periods.length,
  periodsPaid: periods.filter(p => p.status === 'paid').length,
  status: 'active',
  periods,
});

/** The data rows only (the first row is the headings). */
const rowsOf = (items: ReturnType<typeof buildMoneyItems>) => buildMoneyCsvRows(items, t, formatDate).slice(1);

describe('a cancelled separate bill beside a plan', () => {
  it('is not in Amount nor in Never collected (6caf0b33: 800, blank)', () => {
    const items = buildMoneyItems({
      bookings: [BOOKING],
      invoices: [invoice('i1'), invoice('i2'), invoice('dup', { status: 'cancelled', paid_at: null })],
      transactions: [paidBy('i1'), paidBy('i2')],
      plansByBookingId: { [BOOKING.id]: plan([period(1, 'i1'), period(2, 'i2')]) },
    });

    const [row] = rowsOf(items);
    expect(row[AMOUNT]).toBe('800.00');
    expect(row[NEVER_COLLECTED]).toBe('');
  });
});

describe('what must not change', () => {
  it('a PAID separate bill stays in Amount, so the bank reconciles', () => {
    const items = buildMoneyItems({
      bookings: [BOOKING],
      invoices: [invoice('i1'), invoice('i2'), invoice('extra')],
      transactions: [paidBy('i1'), paidBy('i2'), paidBy('extra')],
      plansByBookingId: { [BOOKING.id]: plan([period(1, 'i1'), period(2, 'i2')]) },
    });

    const [row] = rowsOf(items);
    expect(row[AMOUNT]).toBe('1200.00');
  });

  it('a voided plan STAGE stays in Amount and is named in Never collected', () => {
    const items = buildMoneyItems({
      bookings: [BOOKING],
      invoices: [invoice('i1'), invoice('i2', { status: 'cancelled', paid_at: null })],
      transactions: [paidBy('i1')],
      plansByBookingId: { [BOOKING.id]: plan([period(1, 'i1'), period(2, 'i2', 'cancelled')]) },
    });

    const [row] = rowsOf(items);
    expect(row[AMOUNT]).toBe('800.00');
    expect(row[NEVER_COLLECTED]).toBe('400.00');
  });

  it('an ordinary single-currency order is exported exactly as before', () => {
    const items = buildMoneyItems({
      bookings: [BOOKING],
      invoices: [invoice('i1', { amount: 250, refunded_amount: 50 })],
      transactions: [{ ...paidBy('i1', 250), refunded_amount: 50 }],
    });

    const [row] = rowsOf(items);
    expect(row[AMOUNT]).toBe('250.00');
    expect(row[5]).toBe('50.00');
    expect(row[NEVER_COLLECTED]).toBe('');
    expect(row[CURRENCY]).toBe('ILS');
  });
});

describe('one order holding two currencies', () => {
  it('is one line per currency, never 600 of anything', () => {
    const items = buildMoneyItems({
      bookings: [BOOKING],
      invoices: [invoice('ils', { amount: 500 }), invoice('usd', { amount: 100, currency: 'USD' })],
      transactions: [paidBy('ils', 500), paidBy('usd', 100, 'USD')],
    });

    const rows = rowsOf(items);
    expect(rows).toHaveLength(2);
    expect(rows.map(r => [r[AMOUNT], r[CURRENCY]])).toEqual([
      ['500.00', 'ILS'],
      ['100.00', 'USD'],
    ]);
  });
});
