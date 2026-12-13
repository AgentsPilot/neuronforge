/**
 * The Money page: a plan charge that lost its booking groups under its order,
 * and is counted once.
 *
 * Live case 2026-12-07: a card plan's first payment was written with no
 * booking, 0.12s before the plan was linked, and rendered as an order of its
 * own beside the booking it paid. The period row still named the charge
 * (`transaction_id`) and the booking.
 *
 * Measured before the fix with these same inputs: NOT counted twice. The paid
 * period is never counted as money, so Collected held the charge once; the
 * fault was an extra row and a booking order short by that payment.
 *
 * Pure functions only: the same `lendPlanChargesTheirBooking` the money route
 * calls, then the same `buildMoneyItems` and `totalMoney`.
 *
 * Workplan: docs/workplans/BUSINESS_OS_PLAN_PAYMENT_KEEPS_ITS_BOOKING_WORKPLAN.md
 */

import fs from 'fs';
import path from 'path';

import { buildMoneyItems, totalMoney, type MoneyPlan, type MoneyTransaction } from '@/lib/payments/moneyItems';
import { lendPlanChargesTheirBooking } from '@/lib/payments/planChargeBooking';

const BOOKING = 'booking-1';

const orphan: MoneyTransaction = {
  id: 'tx-plan-1',
  amount: 100,
  currency: 'USD',
  status: 'succeeded',
  description: 'Payment 1 of 2',
  invoice_id: null,
  booking_id: null,
  contact_id: null,
  paid_at: '2026-12-07T07:28:40.370Z',
  created_at: '2026-12-07T07:28:40.370Z',
  metadata: { source: 'payment_plan', subscription_id: 'sub_1', installment_number: 1, installment_count: 2 },
};

const plan: MoneyPlan = {
  id: 'plan-1',
  installmentCount: 2,
  periodsPaid: 1,
  status: 'active',
  periods: [
    {
      id: 'inst-1',
      installmentNumber: 1,
      amount: 100,
      currency: 'USD',
      dueDate: '2026-12-07',
      status: 'paid',
      paidAt: '2026-12-07T07:28:40.500Z',
      transactionId: 'tx-plan-1',
    },
    {
      id: 'inst-2',
      installmentNumber: 2,
      amount: 100,
      currency: 'USD',
      dueDate: '2099-01-07',
      status: 'pending',
      paidAt: null,
      transactionId: null,
    },
  ],
};

const bookings = [{ id: BOOKING, title: 'Clean4U', startTime: '2026-12-08T10:00:00.000Z', contactId: 'contact-1' }];

/** The period rows as the route reads them: `booking_id` and `transaction_id`. */
const periodLinks = [
  { booking_id: BOOKING, transaction_id: 'tx-plan-1' },
  { booking_id: BOOKING, transaction_id: null },
];

function build(transactions: MoneyTransaction[]) {
  return buildMoneyItems({ transactions, bookings, plansByBookingId: { [BOOKING]: plan } });
}

describe('lendPlanChargesTheirBooking', () => {
  it('gives an orphaned plan charge the booking of the period that names it', () => {
    const [lent] = lendPlanChargesTheirBooking([orphan], periodLinks);
    expect(lent.booking_id).toBe(BOOKING);
    // A copy: the row read from the database is not mutated.
    expect(orphan.booking_id).toBeNull();
  });

  it('never moves a charge that already names a booking', () => {
    const linked = { ...orphan, booking_id: 'booking-elsewhere' };
    expect(lendPlanChargesTheirBooking([linked], periodLinks)[0].booking_id).toBe('booking-elsewhere');
  });

  it('leaves a charge no period names alone (a genuinely standalone plan)', () => {
    const loose = { ...orphan, id: 'tx-other' };
    expect(lendPlanChargesTheirBooking([loose], periodLinks)[0].booking_id).toBeNull();
  });

  it('ignores a period with no booking', () => {
    expect(
      lendPlanChargesTheirBooking([orphan], [{ booking_id: null, transaction_id: 'tx-plan-1' }])[0].booking_id
    ).toBeNull();
  });
});

describe('the Money page with an orphaned plan charge', () => {
  it('before: an extra row, and Collected still counted the charge once', () => {
    const items = build([orphan]);
    expect(items).toHaveLength(2);
    expect(totalMoney(items).collected).toBe(100);
  });

  it('after: one order, holding the charge, counted once', () => {
    const items = build(lendPlanChargesTheirBooking([orphan], periodLinks));

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: 'booking', bookingId: BOOKING });
    expect(items[0].entries.map(entry => entry.key)).toEqual(['tx-plan-1']);

    const totals = totalMoney(items);
    expect(totals.collected).toBe(100);
    // The second period, still to come, is the only thing outstanding.
    expect(totals.outstanding).toBe(100);
    // The order is the whole job: the charge plus the unpaid period.
    expect(items[0].amount).toBe(200);
  });

  it('the route runs every transaction through it before grouping', () => {
    const route = fs.readFileSync(path.join(process.cwd(), 'app/api/payments/money/route.ts'), 'utf8');
    expect(route).toContain("from '@/lib/payments/planChargeBooking'");
    const grouping = route.slice(route.indexOf('const allItems = buildMoneyItems('));
    expect(grouping.slice(0, 1200)).toMatch(/transactions: lendPlanChargesTheirBooking\(/);
    expect(route).toMatch(/periodChargeLinks = \(installments \?\? \[\]\)\.map/);
  });
});
