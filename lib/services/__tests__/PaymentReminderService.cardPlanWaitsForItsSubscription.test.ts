/**
 * A card plan whose first payment is late is not invoiced for its later
 * periods (money audit 2026-12-11, #2, the cron half).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT HAPPENED
 *
 * An owner-booked CARD plan has no subscription until the client pays period 1
 * (`raisePlanSubscription` explains why it cannot exist earlier). When period
 * 1 was late, the hourly scan saw "no subscription for this sale", read the
 * plan as invoice-based, and invoiced period 2. Paying either bill then raised
 * a subscription for EVERY period, so period 2 was charged twice. Live
 * pre-state (test mode): bookings 2cbeebf7 and 30ed740a.
 *
 * THE RULE (SA points 6 and 7)
 *
 * A card plan waits ONLY while a subscription can still be raised for it:
 * period 1 is not paid, it names an invoice, and that invoice is neither
 * settled nor cancelled. In every other case the period is billed as before,
 * which is safe because `raisePlanSubscription` then refuses to raise one.
 * Waiting in any other case would strand the plan's later periods for good.
 *
 * Driven through the REAL `planCanNoLongerCharge`, not a mirror: the mirror in
 * `strandedPlanPeriods.test.ts` never modelled the lookup, which is how the
 * last bug in this method survived it.
 * ─────────────────────────────────────────────────────────────────────────────
 */

jest.mock('@/lib/business-os/jobs/preSendGate', () =>
  jest.requireActual('@/lib/business-os/jobs/testing/passingGate').passingGateModule()
);

jest.mock('@/lib/services/PaymentEventService', () => ({
  emitPaymentEvent: jest.fn().mockResolvedValue({ data: null, error: null }),
}));

import { PaymentReminderService } from '@/lib/services/PaymentReminderService';
import { schedulingBookingRepository, schedulingServiceRepository } from '@/lib/repositories/SchedulingRepository';
import { paymentPlanRepository } from '@/lib/repositories/PaymentPlanRepository';
import { paymentInvoiceRepository } from '@/lib/repositories/PaymentRepository';

/** No subscription rows anywhere for this plan: the shape that was billed. */
function supabaseWithSubscriptions(rows: Array<{ id: string; booking_id: string | null }>) {
  const chain: Record<string, unknown> = {};
  for (const method of ['from', 'select', 'order', 'limit', 'in', 'is', 'not']) {
    chain[method] = jest.fn(() => chain);
  }
  /* `.eq('payment_plan_id').eq('user_id')` is the end of the subscription read. */
  let eqCalls = 0;
  chain.eq = jest.fn(() => {
    eqCalls += 1;
    if (eqCalls % 2 === 0) return Promise.resolve({ data: rows, error: null });
    return chain;
  });
  return chain as any;
}

const STAGE = {
  user_id: 'u1',
  subscription_id: null,
  payment_plan_id: 'plan-1',
  booking_id: 'booking-2cbeebf7',
};

const CARD_SERVICE = {
  id: 'svc-1',
  collection: 'online',
  payment_type: 'installments',
  installment_count: 4,
  price: 400,
};

function period(n: number, overrides: Record<string, unknown> = {}) {
  return { id: `p${n}`, installment_number: n, status: 'pending', invoice_id: null, ...overrides };
}

function arrange(opts: {
  service?: Record<string, unknown>;
  periods?: Array<Record<string, unknown>>;
  periodOneInvoice?: Record<string, unknown> | null;
}) {
  jest
    .spyOn(schedulingBookingRepository, 'findById')
    .mockResolvedValue({ data: { id: STAGE.booking_id, service_id: 'svc-1' }, error: null } as any);
  jest
    .spyOn(schedulingServiceRepository, 'findById')
    .mockResolvedValue({ data: opts.service ?? CARD_SERVICE, error: null } as any);
  jest
    .spyOn(paymentPlanRepository, 'getInstallments')
    .mockResolvedValue({ data: opts.periods ?? [period(1, { invoice_id: 'inv-1' }), period(2)], error: null } as any);
  jest.spyOn(paymentInvoiceRepository, 'findSettlementStateById').mockResolvedValue({
    data: opts.periodOneInvoice === undefined ? { id: 'inv-1', status: 'overdue' } : opts.periodOneInvoice,
    error: null,
  } as any);
}

async function decide(): Promise<boolean> {
  const service = new PaymentReminderService(supabaseWithSubscriptions([]));
  return (service as any).planCanNoLongerCharge(STAGE);
}

beforeEach(() => {
  jest.restoreAllMocks();
});

describe('a card plan with no subscription yet', () => {
  it('is NOT invoiced while period 1 is unpaid and its own invoice is still open', async () => {
    arrange({});

    expect(await decide()).toBe(false);
  });

  it('is invoiced once period 1 is paid (it fell back to invoices; no subscription can be raised)', async () => {
    arrange({ periods: [period(1, { invoice_id: 'inv-1', status: 'paid' }), period(2)] });

    expect(await decide()).toBe(true);
  });

  it("is invoiced once period 1's invoice is settled, though the period still reads pending (audit #9)", async () => {
    arrange({ periodOneInvoice: { id: 'inv-1', status: 'paid' } });

    expect(await decide()).toBe(true);
  });

  it("is invoiced when period 1's invoice was cancelled (no subscription can ever be raised)", async () => {
    arrange({ periodOneInvoice: { id: 'inv-1', status: 'cancelled' } });

    expect(await decide()).toBe(true);
  });

  it('is invoiced when period 1 names no invoice (no subscription can ever be raised)', async () => {
    arrange({ periods: [period(1), period(2)] });

    expect(await decide()).toBe(true);
  });

  it("is invoiced when period 1's invoice has paid_at set while its status still lags (SA code review 1)", async () => {
    arrange({ periodOneInvoice: { id: 'inv-1', status: 'sent', paid_at: '2026-12-01T10:00:00Z' } });

    expect(await decide()).toBe(true);
  });

  it('is invoiced when the booking or the service row no longer exists: not a card plan (SA code review 5)', async () => {
    const noRow = Object.assign(new Error('no rows'), { code: 'PGRST116' });

    arrange({});
    jest.spyOn(schedulingBookingRepository, 'findById').mockResolvedValue({ data: null, error: noRow } as any);
    expect(await decide()).toBe(true);

    arrange({});
    jest.spyOn(schedulingServiceRepository, 'findById').mockResolvedValue({ data: null, error: noRow } as any);
    expect(await decide()).toBe(true);
  });

  it('is NOT invoiced when the service cannot be read (fail closed)', async () => {
    arrange({});
    jest
      .spyOn(schedulingServiceRepository, 'findById')
      .mockResolvedValue({ data: null, error: new Error('read failed') } as any);

    expect(await decide()).toBe(false);
  });
});

describe('an invoice-based plan (unchanged)', () => {
  it('is invoiced when it falls due, whatever period 1 is doing', async () => {
    arrange({ service: { ...CARD_SERVICE, collection: 'invoice' } });

    expect(await decide()).toBe(true);
  });
});
