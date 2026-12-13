/**
 * A reminder for a duplicate bill on a booking already paid is HELD for the
 * owner, never sent (money audit 2026-12-11, #11).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT HAPPENED
 *
 * Booking 8079b913 (test): invoice d40aa0a2, ₪300, paid. A second ₪300 invoice
 * for the same booking stayed `overdue` and collected 11 reminder rows. The
 * sender's settled guard asks only whether THIS invoice is paid, so the client
 * was asked to pay twice.
 *
 * THE RULE (owner: hold and show the owner, never cancel the invoice; SA
 * points 8, 10 and 11)
 *
 *  - Hold `booking_paid_on_another_invoice` only on a DUPLICATE: another
 *    invoice on the same booking is settled, in the SAME currency and for the
 *    SAME amount, and neither is a plan period or stage bill. A different
 *    amount is a charge the owner chose to add; a different currency is never
 *    compared.
 *  - An `installment:` key, or an id that is not one of this user's
 *    invoices, gives no reason. Only a read ERROR holds (`check_unreadable`).
 *  - Once the owner RELEASED a hold for this reason, it is not held again:
 *    she chose to chase it.
 *  - The money reasons are exactly what they were.
 *
 * Real `runHoldChecks`, real facts loader, repositories stubbed: no test
 * reaches the network (G8).
 * ─────────────────────────────────────────────────────────────────────────────
 */

jest.mock('@/lib/logger', () => {
  const l = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), child: () => l };
  return { createLogger: () => l };
});

const USER = '11111111-1111-4111-8111-111111111111';
const BOOKING = '8079b913-0000-4000-8000-000000000000';
const OPEN = '50a7624c-0000-4000-8000-000000000000';
const PAID = 'd40aa0a2-0000-4000-8000-000000000000';

type Row = Record<string, unknown>;

const mockState: {
  invoices: Row[];
  findByIdError: unknown;
  periodNamed: string[];
  periodsError: boolean;
  released: boolean;
  releasedError: boolean;
} = { invoices: [], findByIdError: null, periodNamed: [], periodsError: false, released: false, releasedError: false };

jest.mock('@/lib/repositories/PaymentRepository', () => ({
  paymentInvoiceRepository: {
    /* Five paid ILS invoices around ₪300 and a client who has paid: no money reason trips. */
    listPaidAmounts: async () => ({
      data: [280, 290, 300, 310, 320].map(amount => ({ amount, currency: 'ILS' })),
      error: null,
    }),
    hasPaidBefore: async () => ({ data: true, error: null }),
    findById: async (id: string) => {
      if (mockState.findByIdError) return { data: null, error: mockState.findByIdError };
      const row = mockState.invoices.find(invoice => invoice.id === id);
      return row ? { data: row, error: null } : { data: null, error: Object.assign(new Error('no rows'), { code: 'PGRST116' }) };
    },
    findByBookingId: async (bookingId: string) => ({
      data: mockState.invoices.filter(invoice => invoice.booking_id === bookingId),
      error: null,
    }),
  },
  paymentTransactionRepository: {
    listSucceededAmounts: async () => ({ data: [], error: null }),
  },
}));

jest.mock('@/lib/repositories/PaymentPlanRepository', () => ({
  paymentPlanRepository: {
    findInvoiceIdsNamedByPeriods: async (_userId: string, ids: string[]) =>
      mockState.periodsError
        ? { data: null, error: new Error('read failed') }
        : { data: ids.filter(id => mockState.periodNamed.includes(id)), error: null },
  },
}));

jest.mock('@/lib/repositories/ClientSendDecisionRepository', () => ({
  clientSendDecisionRepository: {
    hasReleasedHoldWithReason: async () =>
      mockState.releasedError ? { data: null, error: new Error('read failed') } : { data: mockState.released, error: null },
  },
}));

import { runHoldChecks } from '../holdChecks';

const REASON = 'booking_paid_on_another_invoice';

function invoice(id: string, overrides: Row = {}): Row {
  return {
    id,
    user_id: USER,
    booking_id: BOOKING,
    amount: 300,
    currency: 'ILS',
    status: 'overdue',
    paid_at: null,
    refund_status: 'none',
    refunded_amount: 0,
    ...overrides,
  };
}

const PAID_ROW = { status: 'paid', paid_at: '2026-11-20T10:00:00Z' };

function check(entityId = OPEN, jobId: 'invoice_chase' | 'quote_follow_up' = 'invoice_chase') {
  return runHoldChecks({
    userId: USER,
    jobId,
    entityId,
    contactId: 'c-paid',
    sender: 'chaser:chase_invoices',
    amount: 300,
    currency: 'ILS',
  });
}

beforeEach(() => {
  mockState.invoices = [invoice(OPEN), invoice(PAID, PAID_ROW)];
  mockState.findByIdError = null;
  mockState.periodNamed = [];
  mockState.periodsError = false;
  mockState.released = false;
  mockState.releasedError = false;
});

describe('a duplicate bill on a booking already paid (8079b913)', () => {
  it('is held for the owner', async () => {
    const { reasons } = await check();

    expect(reasons).toContain(REASON);
  });

  it('is not held again after the owner released it (SA point 11)', async () => {
    mockState.released = true;

    expect((await check()).reasons).not.toContain(REASON);
  });

  it('holds as unreadable when the release history cannot be read', async () => {
    mockState.released = false;
    mockState.releasedError = true;

    expect((await check()).reasons).toContain('check_unreadable');
  });
});

describe('not a duplicate: no hold (SA point 8)', () => {
  it('a different amount on a paid booking is a charge the owner chose', async () => {
    mockState.invoices = [invoice(OPEN, { amount: 120 }), invoice(PAID, PAID_ROW)];

    expect((await check()).reasons).not.toContain(REASON);
  });

  it('a different currency is never compared', async () => {
    mockState.invoices = [invoice(OPEN, { currency: 'ILS' }), invoice(PAID, { ...PAID_ROW, currency: 'USD' })];

    expect((await check()).reasons).not.toContain(REASON);
  });

  it('a plan booking: paid period-1 bill and open period-2 bill, both named by periods', async () => {
    mockState.periodNamed = [OPEN, PAID];

    expect((await check()).reasons).not.toContain(REASON);
  });

  it('the only bill on the booking', async () => {
    mockState.invoices = [invoice(OPEN)];

    expect((await check()).reasons).not.toContain(REASON);
  });

  it('the other bill was refunded or cancelled, so nothing was kept', async () => {
    mockState.invoices = [invoice(OPEN), invoice(PAID, { ...PAID_ROW, refund_status: 'full', refunded_amount: 300 })];
    expect((await check()).reasons).not.toContain(REASON);

    mockState.invoices = [invoice(OPEN), invoice(PAID, { status: 'cancelled' })];
    expect((await check()).reasons).not.toContain(REASON);
  });
});

describe('read order (SA point 10)', () => {
  it('an instalment key gives no reason', async () => {
    expect((await check('installment:abc')).reasons).toEqual([]);
  });

  it('an id that is not one of this user\'s invoices gives no reason', async () => {
    expect((await check('99999999-0000-4000-8000-000000000000')).reasons).toEqual([]);
  });

  it('a read error holds as unreadable', async () => {
    mockState.findByIdError = new Error('connection reset');

    expect((await check()).reasons).toContain('check_unreadable');
  });

  it('the quote job is not checked for this', async () => {
    expect((await check(OPEN, 'quote_follow_up')).reasons).not.toContain(REASON);
  });

  it('with no duplicate, the money reasons are exactly what they were', async () => {
    mockState.invoices = [invoice(OPEN)];

    expect((await check()).reasons).toEqual([]);
  });
});
