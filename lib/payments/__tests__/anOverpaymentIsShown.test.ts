/**
 * Money a client paid ABOVE the bill is shown to the owner, and stops being
 * shown once it is given back.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE CASE (money audit 2026-12-11, item #1-display). Booking 32f0d1b9: two
 * ₪46.66 plan invoices. The first was charged ₪93.32 at Stripe (a doubled
 * draft, fixed at the source by Fix A #1), the second ₪46.66. Stripe took
 * ₪139.98 for ₪93.32 billed, and nothing on the Money page said so.
 *
 * SA's rule for launch (workplan Fix C, SA review point 1):
 *   - Collected stays the BILL net of refunds; a refund eats the excess first:
 *     collected = amount - max(0, refunded - overpaid).
 *   - A refund is "in full" only against what was actually CHARGED, as the
 *     database trigger already decides.
 *   - The owner sees the NET excess, max(0, overpaid - refunded), and the note
 *     disappears once that is refunded (a fixed issue never alerts again).
 *   - Never across currencies.
 *
 * Pure: items built through `buildMoneyItems`, the real path.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import {
  buildMoneyItems,
  itemFlow,
  overpaidByCurrency,
  totalMoney,
  type MoneyInvoice,
  type MoneyTransaction,
} from '@/lib/payments/moneyItems';
import { buildMoneyStory, rowSummary, type StoryContext } from '@/lib/payments/moneyStory';

const TODAY = '2026-12-11';

beforeAll(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(`${TODAY}T12:00:00`));
});

afterAll(() => {
  jest.useRealTimers();
});

const ctx: StoryContext = {
  reminders: null,
  money: (amount, currency) => `${currency} ${amount.toFixed(2)}`,
  date: iso => iso.slice(0, 10),
};

const BOOKING = { id: 'b-32f0d1b9', title: 'חבילת טיפולים', status: 'confirmed', startTime: '2026-11-01T09:00:00Z' };

function invoice(over: Partial<MoneyInvoice>): MoneyInvoice {
  return {
    id: 'inv-1',
    invoice_number: 'INV-00045',
    amount: 46.66,
    currency: 'ILS',
    status: 'paid',
    due_date: '2026-11-04',
    paid_at: '2026-11-04T10:00:00Z',
    created_at: '2026-11-01T10:00:00Z',
    booking_id: BOOKING.id,
    refunded_amount: 0,
    ...over,
  };
}

function charge(over: Partial<MoneyTransaction>): MoneyTransaction {
  return {
    id: 'tx-1',
    amount: 46.66,
    currency: 'ILS',
    status: 'succeeded',
    invoice_id: 'inv-1',
    paid_at: '2026-11-04T10:00:00Z',
    created_at: '2026-11-04T10:00:00Z',
    ...over,
  };
}

/** The live 32f0d1b9 shape: one doubled charge, one correct one. */
function liveCase(refundedOnFirst = 0) {
  return buildMoneyItems({
    bookings: [BOOKING],
    invoices: [
      invoice({ id: 'inv-1', refunded_amount: refundedOnFirst }),
      invoice({ id: 'inv-2', invoice_number: 'INV-00046', paid_at: '2026-12-04T10:00:00Z', due_date: '2026-12-04' }),
    ],
    transactions: [
      charge({ id: 'tx-d0fb2245', invoice_id: 'inv-1', amount: 93.32, refunded_amount: refundedOnFirst }),
      charge({ id: 'tx-bf67788b', invoice_id: 'inv-2', amount: 46.66, paid_at: '2026-12-04T10:00:00Z' }),
    ],
  });
}

describe('an invoice charged above its bill', () => {
  it('keeps Collected at the bill and names the excess per currency (32f0d1b9)', () => {
    const [item] = liveCase();

    // Unchanged figure: the bill, net of refunds.
    expect(itemFlow(item).collected).toBeCloseTo(93.32, 2);
    expect(totalMoney([item]).byCurrency.ILS.collected).toBeCloseTo(93.32, 2);

    const first = item.entries.find(e => e.invoiceId === 'inv-1')!;
    expect(first.overpaid).toBeCloseTo(46.66, 2);
    expect(overpaidByCurrency(item)).toEqual([{ currency: 'ILS', amount: 46.66 }]);
  });

  it('tells the owner on the open card', () => {
    const [item] = liveCase();
    const story = buildMoneyStory(item, ctx)!;
    const fact = story.status.facts.find(f => f.key === 'money.story.f_overpaid');
    expect(fact).toBeDefined();
    expect(fact!.params?.amount).toBe('ILS 46.66');
  });

  it('refunding the excess reads partly refunded and keeps the bill collected', () => {
    const [item] = liveCase(46.66);
    const first = item.entries.find(e => e.invoiceId === 'inv-1')!;

    // The trigger compares the refund with what was PAID (93.32): partial.
    expect(first.status).toBe('partially_refunded');
    // The refund ate the excess, not the bill.
    expect(itemFlow(item).collected).toBeCloseTo(93.32, 2);
    expect(itemFlow(item).refunded).toBeCloseTo(46.66, 2);
  });

  it('stops showing the note once the excess was refunded (3b)', () => {
    const [item] = liveCase(46.66);
    expect(overpaidByCurrency(item)).toEqual([]);
    const story = buildMoneyStory(item, ctx)!;
    expect(story.status.facts.some(f => f.key === 'money.story.f_overpaid')).toBe(false);
  });

  it('a refund beyond the excess comes off the bill', () => {
    const [item] = liveCase(93.32);
    const first = item.entries.find(e => e.invoiceId === 'inv-1')!;
    expect(first.status).toBe('refunded');
    expect(itemFlow(item).collected).toBeCloseTo(46.66, 2);
  });

  it('the closed row still builds after the refund (bars are flex-based)', () => {
    const [item] = liveCase(46.66);
    const summary = rowSummary(item, { date: d => d, today: TODAY });
    const collected = summary.words.find(w => w.kind === 'collected');
    expect(collected?.amount).toBeCloseTo(93.32, 2);
  });
});

describe('no excess, nothing changes', () => {
  it('two payments that add up to the bill are not an overpayment', () => {
    const [item] = buildMoneyItems({
      bookings: [BOOKING],
      invoices: [invoice({})],
      transactions: [charge({ id: 'a', amount: 23.33 }), charge({ id: 'b', amount: 23.33 })],
    });
    expect(item.entries[0].overpaid ?? 0).toBe(0);
    expect(overpaidByCurrency(item)).toEqual([]);
    expect(itemFlow(item).collected).toBeCloseTo(46.66, 2);
  });

  it('a failed or pending attempt never counts as money taken', () => {
    const [item] = buildMoneyItems({
      bookings: [BOOKING],
      invoices: [invoice({})],
      transactions: [
        charge({ id: 'ok' }),
        charge({ id: 'failed', status: 'failed' }),
        charge({ id: 'pending', status: 'pending' }),
      ],
    });
    expect(item.entries[0].overpaid ?? 0).toBe(0);
  });

  it('a charge in another currency is never counted against the bill', () => {
    const [item] = buildMoneyItems({
      bookings: [BOOKING],
      invoices: [invoice({})],
      transactions: [charge({ id: 'ok' }), charge({ id: 'usd', currency: 'USD', amount: 10 })],
    });
    expect(item.entries[0].overpaid ?? 0).toBe(0);
  });

  /* SA, Fix C final review: currency codes are compared case-insensitively, so
     a charge stored as 'ils' still counts against an 'ILS' bill. */
  it('a charge whose currency code is lowercase still counts against the bill', () => {
    const [item] = buildMoneyItems({
      bookings: [BOOKING],
      invoices: [invoice({})],
      transactions: [charge({ amount: 93.32, currency: 'ils' })],
    });
    expect(item.entries[0].overpaid).toBeCloseTo(46.66, 2);
  });

  it('a full refund of an ordinary invoice still reads refunded', () => {
    const [item] = buildMoneyItems({
      bookings: [BOOKING],
      invoices: [invoice({ refunded_amount: 46.66 })],
      transactions: [charge({ refunded_amount: 46.66 })],
    });
    expect(item.entries[0].status).toBe('refunded');
    expect(itemFlow(item).collected).toBe(0);
  });
});
