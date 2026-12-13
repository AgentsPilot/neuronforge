/**
 * A plan payment keeps its booking, even when Stripe is faster than the link.
 *
 * Live case 2026-12-07: booking 07:28:38.28, the Stripe `invoice.paid` handler
 * wrote the period's payment at 40.37 from a subscription row with no booking,
 * and the link to the booking landed at 40.49. The payment kept NULL booking
 * and client for good and showed on the Money page as an order of its own.
 *
 * Workplan: docs/workplans/BUSINESS_OS_PLAN_PAYMENT_KEEPS_ITS_BOOKING_WORKPLAN.md
 *
 * Every repository is mocked: no database, no network.
 */

import type Stripe from 'stripe';

const mockInsert = jest.fn();
const mockLinkCharges = jest.fn();
const mockFindPeriodLinks = jest.fn();
const mockMarkPeriodPaid = jest.fn();
const mockMarkBookingPaid = jest.fn();
const mockFindPlan = jest.fn();

jest.mock('@/lib/repositories/PaymentRepository', () => ({
  paymentInvoiceRepository: {
    findByStripeInvoiceId: jest.fn(async () => ({ data: null, error: null })),
  },
  paymentTransactionRepository: {
    insertFromWebhookReturningId: (...args: unknown[]) => mockInsert(...args),
    linkPlanChargesToBooking: (...args: unknown[]) => mockLinkCharges(...args),
  },
}));

jest.mock('@/lib/repositories/PaymentPlanRepository', () => ({
  paymentPlanRepository: {
    findInstallmentIdByStripeInvoiceId: jest.fn(async () => ({ data: null, error: null })),
    findPeriodLinks: (...args: unknown[]) => mockFindPeriodLinks(...args),
    markPeriodPaidFromStripe: (...args: unknown[]) => mockMarkPeriodPaid(...args),
    findNextPendingPeriod: jest.fn(async () => ({ data: null, error: null })),
  },
}));

jest.mock('@/lib/repositories/PaymentPlanSubscriptionRepository', () => ({
  paymentPlanSubscriptionRepository: {
    findBySubscriptionId: (...args: unknown[]) => mockFindPlan(...args),
    recordPeriodPaid: jest.fn(async () => ({ data: null, error: null })),
    close: jest.fn(async () => ({ data: null, error: null })),
  },
}));

jest.mock('@/lib/repositories/SchedulingRepository', () => ({
  schedulingBookingRepository: {
    markPaidForOwner: (...args: unknown[]) => mockMarkBookingPaid(...args),
  },
}));

jest.mock('@/lib/payments/invoicePaymentIntent', () => ({
  resolveInvoicePaymentIntent: jest.fn(async () => 'pi_plan_1'),
}));
jest.mock('@/lib/payments/processorFee', () => ({
  resolveProcessorFee: jest.fn(async () => null),
  feeColumns: jest.fn(() => ({})),
}));
jest.mock('@/lib/payments/stripeAccountContext', () => ({
  describeChargeAccount: jest.fn(() => ({})),
}));
jest.mock('@/lib/payments/refundMath', () => ({
  fromMinorUnits: (minor: number) => minor / 100,
}));

import { recordPlanPeriodPaid } from '@/lib/payments/recordPlanPeriod';

const OWNER = 'owner-a';
const OTHER = 'owner-b';
const BOOKING = 'booking-1';
const CONTACT = 'contact-1';
const SUB = 'sub_live_1';

const log = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), child: jest.fn() };

const deps = {
  ownsAccount: jest.fn(async () => true),
  stripe: () => ({}) as unknown as Stripe,
  // A minimal logger: the module only calls these four.
  log: log as unknown as Parameters<typeof recordPlanPeriodPaid>[3]['log'],
};

const invoice = { id: 'in_1', amount_paid: 10000, currency: 'usd', total: 10000 } as unknown as Stripe.Invoice;

function planRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'plan-row-1',
    user_id: OWNER,
    contact_id: null,
    booking_id: null,
    service_id: 'svc-1',
    currency: 'USD',
    periods_paid: 0,
    installment_count: 3,
    ...overrides,
  };
}

/** The row handed to the insert. */
const inserted = () => mockInsert.mock.calls[0][0] as Record<string, unknown>;

beforeEach(() => {
  jest.clearAllMocks();
  mockInsert.mockResolvedValue({ data: { id: 'tx-1' }, error: null });
  mockLinkCharges.mockResolvedValue({ data: 1, error: null });
  mockMarkPeriodPaid.mockResolvedValue({ data: null, error: null });
  mockMarkBookingPaid.mockResolvedValue({ data: null, error: null });
});

describe('the race: the period is linked, the subscription not yet', () => {
  it('writes the payment with the period booking and client', async () => {
    mockFindPlan.mockResolvedValue({ data: planRow(), error: null });
    mockFindPeriodLinks.mockResolvedValue({
      data: { user_id: OWNER, booking_id: BOOKING, contact_id: CONTACT },
      error: null,
    });

    await recordPlanPeriodPaid(invoice, SUB, 'acct_1', deps);

    expect(inserted()).toMatchObject({ user_id: OWNER, booking_id: BOOKING, contact_id: CONTACT });
    // The period this payment settles: our plan row and period 1, for the owner.
    expect(mockFindPeriodLinks).toHaveBeenCalledWith(OWNER, 'plan-row-1', 1);
    // And the booking is brought up to date, as it would be for a linked plan.
    expect(mockMarkBookingPaid).toHaveBeenCalledWith(BOOKING, OWNER);
  });

  it('heals the row when the link lands between the read and the insert', async () => {
    mockFindPlan.mockResolvedValue({ data: planRow(), error: null });
    mockFindPeriodLinks
      .mockResolvedValueOnce({ data: { user_id: OWNER, booking_id: null, contact_id: null }, error: null })
      .mockResolvedValueOnce({
        data: { user_id: OWNER, booking_id: BOOKING, contact_id: CONTACT },
        error: null,
      });

    await recordPlanPeriodPaid(invoice, SUB, 'acct_1', deps);

    expect(inserted()).toMatchObject({ booking_id: null, contact_id: null });
    expect(mockLinkCharges).toHaveBeenCalledWith(OWNER, SUB, { bookingId: BOOKING, contactId: CONTACT });
    expect(mockMarkBookingPaid).toHaveBeenCalledWith(BOOKING, OWNER);
  });

  it('asks nothing extra when the plan already names its booking and client', async () => {
    mockFindPlan.mockResolvedValue({
      data: planRow({ booking_id: BOOKING, contact_id: CONTACT }),
      error: null,
    });

    await recordPlanPeriodPaid(invoice, SUB, 'acct_1', deps);

    expect(mockFindPeriodLinks).not.toHaveBeenCalled();
    expect(mockLinkCharges).not.toHaveBeenCalled();
    expect(inserted()).toMatchObject({ booking_id: BOOKING, contact_id: CONTACT });
  });
});

describe('a plan with no booking at all', () => {
  it('stays standalone: nothing is invented and nothing is stamped', async () => {
    mockFindPlan.mockResolvedValue({ data: planRow(), error: null });
    mockFindPeriodLinks.mockResolvedValue({
      data: { user_id: OWNER, booking_id: null, contact_id: null },
      error: null,
    });

    await recordPlanPeriodPaid(invoice, SUB, 'acct_1', deps);

    expect(inserted()).toMatchObject({ booking_id: null, contact_id: null });
    expect(mockLinkCharges).not.toHaveBeenCalled();
    expect(mockMarkBookingPaid).not.toHaveBeenCalled();
  });

  it('a failed read leaves the plan values, never fails the payment', async () => {
    mockFindPlan.mockResolvedValue({ data: planRow(), error: null });
    mockFindPeriodLinks.mockResolvedValue({ data: null, error: new Error('db down') });

    await expect(recordPlanPeriodPaid(invoice, SUB, 'acct_1', deps)).resolves.toBe(true);
    expect(inserted()).toMatchObject({ booking_id: null, contact_id: null });
  });
});

describe('another owner', () => {
  it('a period of another business is never used, even if a scope were lost', async () => {
    mockFindPlan.mockResolvedValue({ data: planRow(), error: null });
    mockFindPeriodLinks.mockResolvedValue({
      data: { user_id: OTHER, booking_id: 'their-booking', contact_id: 'their-contact' },
      error: null,
    });

    await recordPlanPeriodPaid(invoice, SUB, 'acct_1', deps);

    expect(inserted()).toMatchObject({ user_id: OWNER, booking_id: null, contact_id: null });
    expect(mockLinkCharges).not.toHaveBeenCalled();
    expect(mockMarkBookingPaid).not.toHaveBeenCalled();
    // The read itself is scoped to the plan owner, never to anyone else.
    for (const call of mockFindPeriodLinks.mock.calls) expect(call[0]).toBe(OWNER);
  });

  it('a client is never borrowed from a period of a different booking', async () => {
    mockFindPlan.mockResolvedValue({ data: planRow({ booking_id: BOOKING }), error: null });
    mockFindPeriodLinks.mockResolvedValue({
      data: { user_id: OWNER, booking_id: 'another-booking', contact_id: 'another-contact' },
      error: null,
    });

    await recordPlanPeriodPaid(invoice, SUB, 'acct_1', deps);

    expect(inserted()).toMatchObject({ booking_id: BOOKING, contact_id: null });
  });

  it('takes nothing from Stripe metadata', async () => {
    mockFindPlan.mockResolvedValue({ data: planRow(), error: null });
    mockFindPeriodLinks.mockResolvedValue({ data: null, error: null });
    const tagged = {
      ...invoice,
      metadata: { booking_id: 'stripe-says-booking', contact_id: 'stripe-says-contact' },
    } as unknown as Stripe.Invoice;

    await recordPlanPeriodPaid(tagged, SUB, 'acct_1', deps);

    expect(inserted()).toMatchObject({ booking_id: null, contact_id: null });
  });
});
