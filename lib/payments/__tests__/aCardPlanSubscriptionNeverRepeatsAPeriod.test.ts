/**
 * A card plan's subscription is raised only from period 1's own invoice, and
 * never over a period already invoiced or paid (money audit 2026-12-11, #2,
 * the payment half).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT HAPPENED
 *
 * The cron had invoiced period 2 of a card plan whose period 1 was late. When
 * the client then paid either bill, `raiseInvoiceForPayment` handed it to
 * `raisePlanSubscription`, whose only duplicate check was "does a period
 * already name a subscription". None did, so a subscription for ALL periods
 * was created, and period 2 was charged again while its invoice was open.
 *
 * THE RULE (SA points 5 and 7)
 *
 * Raise only when period 1's `invoice_id` EQUALS the invoice being paid (a
 * positive match: "set and different" would let any invoice raise one when
 * period 1 names none), period 1 is not paid, and no later period has an
 * invoice or has moved past `pending`. Otherwise `null`: the bill is paid as
 * an ordinary invoice. Refusing, rather than raising a partial subscription,
 * because a partial one needs its own count, end date and adoption scope.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const mockSubscriptionsCreate = jest.fn();
const mockPricesCreate = jest.fn();
const mockCustomersCreate = jest.fn();

jest.mock('stripe', () =>
  jest.fn().mockImplementation(() => ({
    customers: { create: mockCustomersCreate },
    prices: { create: mockPricesCreate },
    subscriptions: { create: mockSubscriptionsCreate },
  }))
);

const rows: Record<string, unknown> = {};

jest.mock('@/lib/supabaseServer', () => ({
  supabaseServer: {
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      const pass = () => chain;
      Object.assign(chain, {
        select: pass,
        eq: pass,
        order: () => Promise.resolve({ data: rows[table] ?? null, error: null }),
        maybeSingle: () => Promise.resolve({ data: rows[table] ?? null, error: null }),
        update: () => ({ eq: () => ({ eq: () => Promise.resolve({ error: null }) }) }),
      });
      return chain;
    },
  },
}));

jest.mock('@/lib/logger', () => {
  const l = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), child: () => l };
  return { createLogger: () => l };
});

import { raisePlanSubscription } from '../raisePlanSubscription';

const USER = 'owner-1';
const BOOKING = 'booking-2cbeebf7';

const cardPlanService = {
  id: 'svc-1',
  service_name: 'Coaching',
  price: 800,
  currency: 'ILS',
  collection: 'online',
  payment_type: 'installments',
  installment_count: 2,
  installment_frequency: 'weekly',
};

function period(n: number, overrides: Record<string, unknown> = {}) {
  return {
    installment_number: n,
    amount: 400,
    due_date: `2026-11-${10 + n * 7}`,
    subscription_id: null,
    payment_plan_id: 'plan-1',
    status: 'pending',
    invoice_id: null,
    ...overrides,
  };
}

const raiseFrom = (invoiceId: string) =>
  raisePlanSubscription({
    invoiceId,
    userId: USER,
    bookingId: BOOKING,
    connectAccountId: 'acct_1',
    customerEmail: 'client@example.com',
    customerName: 'A Client',
  });

beforeEach(() => {
  jest.clearAllMocks();
  rows.scheduling_bookings = { id: BOOKING, service_id: 'svc-1' };
  rows.scheduling_services = { ...cardPlanService };
  mockCustomersCreate.mockResolvedValue({ id: 'cus_1' });
  mockPricesCreate.mockResolvedValue({ id: 'price_1' });
  mockSubscriptionsCreate.mockResolvedValue({ id: 'sub_1', latest_invoice: { id: 'in_1', hosted_invoice_url: null } });
});

describe('the cron already invoiced period 2 (the live pre-state)', () => {
  beforeEach(() => {
    rows.payment_plan_installments = [
      period(1, { invoice_id: 'INV1' }),
      period(2, { invoice_id: 'INV2', status: 'billed' }),
    ];
  });

  it('paying the period-2 invoice raises NO subscription', async () => {
    expect(await raiseFrom('INV2')).toBeNull();
    expect(mockSubscriptionsCreate).not.toHaveBeenCalled();
  });

  it('paying the period-1 invoice raises NO subscription either (period 2 is already asked for)', async () => {
    expect(await raiseFrom('INV1')).toBeNull();
    expect(mockSubscriptionsCreate).not.toHaveBeenCalled();
  });
});

describe('only period 1 can start the plan', () => {
  it('raises nothing when period 1 names no invoice (positive match, SA point 5)', async () => {
    rows.payment_plan_installments = [period(1), period(2)];

    expect(await raiseFrom('INV-OTHER')).toBeNull();
    expect(mockSubscriptionsCreate).not.toHaveBeenCalled();
  });

  it('raises nothing when period 1 is already paid', async () => {
    rows.payment_plan_installments = [period(1, { invoice_id: 'INV1', status: 'paid' }), period(2)];

    expect(await raiseFrom('INV1')).toBeNull();
    expect(mockSubscriptionsCreate).not.toHaveBeenCalled();
  });

  it("raises the subscription from period 1's own invoice when nothing later is invoiced (unchanged)", async () => {
    rows.payment_plan_installments = [period(1, { invoice_id: 'INV1' }), period(2)];

    expect(await raiseFrom('INV1')).toEqual({ ok: true, stripeInvoiceId: 'in_1' });
    expect(mockSubscriptionsCreate).toHaveBeenCalledTimes(1);
  });
});

describe('one definition of a card plan (SA point 7)', () => {
  it('is online collection with a real instalment plan', () => {
    /* Required inside the test so the behavioural cases above run on their own. */
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { isCardPlanService } = require('../cardPlan') as typeof import('../cardPlan');
    expect(isCardPlanService(cardPlanService)).toBe(true);
    expect(isCardPlanService({ ...cardPlanService, collection: 'invoice' })).toBe(false);
    expect(isCardPlanService({ ...cardPlanService, payment_type: 'full' })).toBe(false);
    expect(isCardPlanService({ ...cardPlanService, installment_count: 1 })).toBe(false);
    expect(isCardPlanService(null)).toBe(false);
  });
});
