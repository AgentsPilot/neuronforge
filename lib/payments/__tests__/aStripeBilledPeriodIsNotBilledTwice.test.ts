/**
 * A plan period Stripe has already billed is never billed a second time.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE LIVE SEQUENCE (test mode, five bookings on one account). Booking 6caf0b33:
 *
 *   25 Nov  Stripe raises its own bill for period 2 (ZAQB5FXK-0021) on the
 *           subscription. `mirrorPlanBill` writes the local row — and does not
 *           say which period it is for. Period 2 stays `pending`, no invoice.
 *   26 Nov  18:57  the subscription reaches `cancel_at` and ends.
 *   26 Nov  19:40  the hourly dated-stage billing sees a `pending` period on a
 *           plan that can no longer charge, and `billStage` raises INV-00066
 *           for period 2. The client now has two bills for one period.
 *
 * Two fixes, both pinned here:
 *
 *   A. the mirror joins its bill to the period (`periods_paid + 1`, the rule
 *      `recordPlanPeriodPaid` uses), so on the 26th the claim finds the period
 *      already billed and nothing is raised;
 *   B. `billStage` asks before raising: an open, unjoined Stripe bill for the
 *      same booking and money is joined instead — the net for a bill mirrored
 *      before A existed, or whose join failed.
 *
 * Everything runs against an in-memory store: no database, no network. The
 * repositories are faked with the same filters their own test pins
 * (`PaymentPlanRepository.periodBillJoin.test.ts`).
 *
 * Workplan: docs/workplans/BUSINESS_OS_PLAN_PERIOD_DOUBLE_BILL_WORKPLAN.md
 * ─────────────────────────────────────────────────────────────────────────────
 */

import type Stripe from 'stripe';

type Row = Record<string, unknown>;

/* The store every fake reads and writes. `mock` prefix so jest.mock may use it. */
const mockDb: { payment_plan_installments: Row[]; payment_invoices: Row[]; [table: string]: Row[] } = {
  payment_plan_installments: [],
  payment_invoices: [],
};
const mockFlags = { failBillRead: false, failPeriodRead: false };
let mockInvoiceSeq = 0;

const LIVE = ['draft', 'sent', 'overdue'];

jest.mock('@/lib/logger', () => {
  const logger = { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn(), child: () => logger };
  return { createLogger: () => logger };
});

/* A tiny query builder over the store: enough for `billStage`'s own queries. */
jest.mock('@/lib/supabaseServer', () => {
  const from = (table: string) => {
    let isUpdate = false;
    let payload: Row = {};
    let head = false;
    const filters: Array<(r: Row) => boolean> = [];
    const run = () => {
      const rows = (mockDb[table] ?? []).filter(r => filters.every(f => f(r)));
      if (isUpdate) rows.forEach(r => Object.assign(r, payload));
      return rows;
    };
    const b: Record<string, unknown> = {
      select: (_cols?: string, opts?: { head?: boolean }) => {
        if (opts?.head) head = true;
        return b;
      },
      update: (p: Row) => {
        isUpdate = true;
        payload = p;
        return b;
      },
      eq: (c: string, v: unknown) => (filters.push(r => r[c] === v), b),
      neq: (c: string, v: unknown) => (filters.push(r => r[c] !== v), b),
      is: (c: string, v: unknown) => (filters.push(r => (r[c] ?? null) === v), b),
      in: (c: string, vs: unknown[]) => (filters.push(r => vs.includes(r[c])), b),
      order: () => b,
      limit: () => b,
      maybeSingle: async () => {
        const rows = run();
        return { data: rows[0] ? { ...rows[0] } : null, error: null };
      },
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
        Promise.resolve()
          .then(() => {
            const rows = run();
            return head ? { count: rows.length, data: null, error: null } : { data: rows.map(r => ({ ...r })), error: null };
          })
          .then(res, rej),
    };
    return b;
  };
  return { supabaseServer: { from } };
});

const mockCreateInvoice = jest.fn();
const mockFindOpenStripeBills = jest.fn();

jest.mock('@/lib/repositories/PaymentRepository', () => ({
  paymentInvoiceRepository: {
    create: (row: Row) => mockCreateInvoice(row),
    findByStripeInvoiceId: async (stripeInvoiceId: string) => {
      const row = mockDb.payment_invoices.find(r => r.stripe_invoice_id === stripeInvoiceId);
      return row ? { data: { ...row }, error: null } : { data: null, error: { code: 'PGRST116' } };
    },
    findOpenStripeBillsForBooking: (bookingId: string, userId: string) => mockFindOpenStripeBills(bookingId, userId),
    getNextInvoiceNumber: async () => ({ data: 'INV-00066', error: null }),
  },
}));

jest.mock('@/lib/repositories/PaymentPlanRepository', () => ({
  paymentPlanRepository: {
    findUnbilledPeriodsOfSubscription: async (userId: string, planSubscriptionId: string) => {
      if (mockFlags.failPeriodRead) return { data: null, error: new Error('down') };
      return {
        data: mockDb.payment_plan_installments
          .filter(
            r =>
              r.user_id === userId &&
              r.subscription_id === planSubscriptionId &&
              r.status === 'pending' &&
              (r.invoice_id ?? null) === null
          )
          .sort((a, b) => Number(a.installment_number) - Number(b.installment_number))
          .map(r => ({ id: r.id, user_id: r.user_id, installment_number: r.installment_number })),
        error: null,
      };
    },
    linkPeriodToExistingBill: async (userId: string, periodId: string, invoiceId: string, expectStatus: string) => {
      const row = mockDb.payment_plan_installments.find(
        r => r.id === periodId && r.user_id === userId && r.status === expectStatus && (r.invoice_id ?? null) === null
      );
      if (!row) return { data: false, error: null };
      Object.assign(row, { invoice_id: invoiceId, status: 'billed' });
      return { data: true, error: null };
    },
    findInvoiceIdsNamedByPeriods: async (userId: string, invoiceIds: string[]) => ({
      data: mockDb.payment_plan_installments
        .filter(r => r.user_id === userId && invoiceIds.includes(r.invoice_id as string))
        .map(r => r.invoice_id as string),
      error: null,
    }),
  },
}));

const mockFindPlan = jest.fn();
jest.mock('@/lib/repositories/PaymentPlanSubscriptionRepository', () => ({
  paymentPlanSubscriptionRepository: {
    findBySubscriptionId: (id: string) => mockFindPlan(id),
  },
}));

jest.mock('@/lib/payments/invoiceSubscription', () => ({
  subscriptionIdFromInvoice: (invoice: { subscription?: string }) => invoice.subscription ?? null,
}));
jest.mock('@/lib/payments/refundMath', () => ({
  fromMinorUnits: (minor: number) => minor / 100,
}));

const mockSendInvoice = jest.fn();
jest.mock('@/lib/services/InvoiceDeliveryService', () => ({
  sendInvoice: (...args: unknown[]) => mockSendInvoice(...args),
}));
jest.mock('@/lib/services/AuditTrailService', () => ({
  auditLog: jest.fn(async () => undefined),
}));
jest.mock('@/lib/payments/paymentTerms', () => ({
  dueDateKeyForTerms: () => '2026-11-26',
  resolveTermsDays: () => 0,
  termsValueForDays: () => 'due_on_receipt',
}));
jest.mock('@/lib/repositories/UserPreferencesRepository', () => ({
  userPreferencesRepository: { findTimezone: async () => ({ data: 'Asia/Jerusalem', error: null }) },
}));
jest.mock('@/lib/scheduling/businessTime', () => ({
  safeTimezone: (zone: string | null) => zone || 'UTC',
}));

import { createLogger } from '@/lib/logger';
import { mirrorPlanBill } from '@/lib/payments/mirrorPlanBill';
import {
  choosePeriodForStripeBill,
  findOpenStripeBillForPeriod,
  linkStripeBillToPlanPeriod,
} from '@/lib/payments/planPeriodBill';
import { billStage } from '@/lib/services/PaymentStageBillingService';

const log = createLogger({ module: 'test' });

const OWNER = 'owner-a';
const BOOKING = 'bk-6caf0b33';
const PLAN_SUB = 'plan-sub-1';

const plan = (overrides: Row = {}) => ({
  id: PLAN_SUB,
  user_id: OWNER,
  contact_id: 'ct-1',
  booking_id: BOOKING,
  service_id: 'svc-1',
  currency: 'ILS',
  periods_paid: 1,
  installment_count: 3,
  status: 'active',
  ...overrides,
});

const period = (n: number, overrides: Row = {}): Row => ({
  id: `p${n}`,
  user_id: OWNER,
  payment_plan_id: 'pp-1',
  subscription_id: PLAN_SUB,
  booking_id: BOOKING,
  contact_id: 'ct-1',
  proposal_id: null,
  installment_number: n,
  amount: 400,
  currency: 'ILS',
  due_date: `2026-${9 + n}-25`,
  status: 'pending',
  trigger: 'date',
  invoice_id: null,
  ...overrides,
});

/** Stripe's own bill for period 2, as `invoice.finalized` carries it. */
const stripeBill = (overrides: Partial<Row> = {}) =>
  ({
    id: 'in_zaqb_0021',
    number: 'ZAQB5FXK-0021',
    currency: 'ils',
    amount_due: 40000,
    due_date: null,
    subscription: 'sub_1',
    hosted_invoice_url: 'https://invoice.stripe.com/i/x',
    invoice_pdf: 'https://pay.stripe.com/invoice/x/pdf',
    ...overrides,
  }) as unknown as Stripe.Invoice;

const deps = { ownsAccount: async () => true, log };

const periodRow = (id: string) => mockDb.payment_plan_installments.find(r => r.id === id)!;

beforeEach(() => {
  jest.clearAllMocks();
  mockFlags.failBillRead = false;
  mockFlags.failPeriodRead = false;
  mockInvoiceSeq = 0;

  mockDb.payment_invoices = [
    /* Our own bill for period 1, raised at sale time and already paid. */
    { id: 'inv-ours-1', user_id: OWNER, booking_id: BOOKING, amount: 400, currency: 'ILS', status: 'paid', stripe_invoice_id: 'in_first' },
  ];
  mockDb.payment_plan_installments = [
    period(1, { status: 'paid', invoice_id: 'inv-ours-1' }),
    period(2),
    period(3),
  ];

  mockFindPlan.mockResolvedValue({ data: plan(), error: null });

  mockCreateInvoice.mockImplementation(async (row: Row) => {
    if (row.stripe_invoice_id && mockDb.payment_invoices.some(r => r.stripe_invoice_id === row.stripe_invoice_id)) {
      return { data: null, error: { code: '23505', message: 'duplicate key' } };
    }
    mockInvoiceSeq += 1;
    const created = { id: `inv-new-${mockInvoiceSeq}`, ...row };
    mockDb.payment_invoices.push(created);
    return { data: created, error: null };
  });

  mockFindOpenStripeBills.mockImplementation(async (bookingId: string, userId: string) => {
    if (mockFlags.failBillRead) return { data: null, error: new Error('down') };
    return {
      data: mockDb.payment_invoices
        .filter(r => r.user_id === userId && r.booking_id === bookingId && r.stripe_invoice_id && LIVE.includes(r.status as string))
        .map(r => ({ id: r.id, amount: r.amount, currency: r.currency, status: r.status })),
      error: null,
    };
  });

  mockSendInvoice.mockResolvedValue({ error: null });
});

/** What the cron passes: a dated stage, its own due date. */
const billLikeTheCron = (stageId: string) =>
  billStage(stageId, OWNER, {
    expectTrigger: 'date',
    dueDate: periodRow(stageId).due_date as string,
    auditAction: 'PAYMENT_PLAN_STAGE_BILLED',
  });

/** Stripe-raised bill written the way it was on 25 Nov, before the join existed. */
const seedUnjoinedMirror = (overrides: Row = {}) => {
  mockDb.payment_invoices.push({
    id: 'inv-mirror-0021',
    user_id: OWNER,
    booking_id: BOOKING,
    amount: 400,
    currency: 'ILS',
    status: 'sent',
    stripe_invoice_id: 'in_zaqb_0021',
    ...overrides,
  });
};

const newInvoicesRaised = () => mockDb.payment_invoices.filter(r => String(r.invoice_number ?? '').startsWith('INV-')).length;

// ─────────────────────────────────────────────────────────────────────────────

describe('choosePeriodForStripeBill', () => {
  const p = (n: number) => ({ id: `p${n}`, user_id: OWNER, installment_number: n });

  it('takes the period recordPlanPeriodPaid would credit (periods_paid + 1) when it is free', () => {
    expect(choosePeriodForStripeBill([p(2), p(3)], 3)?.id).toBe('p3');
  });

  it('falls back to the earliest unbilled period when that one is not free', () => {
    expect(choosePeriodForStripeBill([p(3), p(2)], 1)?.id).toBe('p2');
    expect(choosePeriodForStripeBill([p(3), p(2)], null)?.id).toBe('p2');
  });

  it('nothing to join is null', () => {
    expect(choosePeriodForStripeBill([], 2)).toBeNull();
  });
});

describe('A. the mirror joins Stripe\'s bill to its period', () => {
  it('joins period periods_paid + 1 and marks it billed; other periods untouched', async () => {
    await expect(mirrorPlanBill(stripeBill(), 'acct_a', deps)).resolves.toBe(true);

    const mirrored = mockDb.payment_invoices.find(r => r.stripe_invoice_id === 'in_zaqb_0021')!;
    expect(periodRow('p2')).toMatchObject({ status: 'billed', invoice_id: mirrored.id });
    expect(periodRow('p3')).toMatchObject({ status: 'pending', invoice_id: null });
    expect(periodRow('p1')).toMatchObject({ status: 'paid', invoice_id: 'inv-ours-1' });
  });

  it('never writes stripe_invoice_id onto the period (recordPlanPeriodPaid would then skip the payment)', async () => {
    await mirrorPlanBill(stripeBill(), 'acct_a', deps);
    expect(periodRow('p2').stripe_invoice_id).toBeUndefined();
  });

  it('a count that is behind falls back to the earliest unbilled period', async () => {
    mockFindPlan.mockResolvedValue({ data: plan({ periods_paid: 0 }), error: null });
    await mirrorPlanBill(stripeBill(), 'acct_a', deps);
    expect(periodRow('p2').status).toBe('billed');
    expect(periodRow('p3').status).toBe('pending');
  });

  it('the row already existing (a race) still joins it, and still reports false', async () => {
    seedUnjoinedMirror();
    await expect(mirrorPlanBill(stripeBill(), 'acct_a', deps)).resolves.toBe(false);
    expect(periodRow('p2')).toMatchObject({ status: 'billed', invoice_id: 'inv-mirror-0021' });
  });

  it('an existing row of ANOTHER owner is never joined', async () => {
    seedUnjoinedMirror({ user_id: 'owner-b' });
    await mirrorPlanBill(stripeBill(), 'acct_a', deps);
    expect(periodRow('p2')).toMatchObject({ status: 'pending', invoice_id: null });
  });

  it('an account that does not own the plan writes nothing and joins nothing', async () => {
    await expect(
      mirrorPlanBill(stripeBill(), 'acct_x', { ownsAccount: async () => false, log })
    ).resolves.toBe(false);
    expect(mockCreateInvoice).not.toHaveBeenCalled();
    expect(periodRow('p2').status).toBe('pending');
  });

  it('a join that cannot read the periods is not fatal: the bill is still mirrored', async () => {
    mockFlags.failPeriodRead = true;
    await expect(mirrorPlanBill(stripeBill(), 'acct_a', deps)).resolves.toBe(true);
    expect(periodRow('p2').status).toBe('pending');
  });

  it('a bill a period already names is not joined to a second one', async () => {
    seedUnjoinedMirror();
    periodRow('p3').invoice_id = 'inv-mirror-0021';
    periodRow('p3').status = 'billed';

    await expect(
      linkStripeBillToPlanPeriod({
        userId: OWNER,
        planSubscriptionId: PLAN_SUB,
        invoiceId: 'inv-mirror-0021',
        expectedInstallmentNumber: 2,
        log,
      })
    ).resolves.toBeNull();
    expect(periodRow('p2')).toMatchObject({ status: 'pending', invoice_id: null });
  });
});

describe('the exact 25/26 Nov sequence', () => {
  it('with the join: the plan ends, the cron runs, and no second invoice is raised', async () => {
    // 25 Nov: Stripe raises period 2; the mirror writes and joins it.
    await mirrorPlanBill(stripeBill(), 'acct_a', deps);

    // 26 Nov 18:57: cancel_at reached.
    mockFindPlan.mockResolvedValue({ data: plan({ status: 'cancelled' }), error: null });

    // 26 Nov 19:40: the hourly dated-stage billing reaches period 2.
    const result = await billLikeTheCron('p2');

    expect(result.failure).toBe('already_done');
    expect(newInvoicesRaised()).toBe(0);
    expect(mockSendInvoice).not.toHaveBeenCalled();
    expect(mockDb.payment_invoices.filter(r => r.booking_id === BOOKING && r.status === 'sent')).toHaveLength(1);
  });

  it('without the join (mirrored before the fix): billStage finds the bill, joins it, raises nothing', async () => {
    // 25 Nov as it happened: the row exists, period 2 still pending and unjoined.
    seedUnjoinedMirror();

    const result = await billLikeTheCron('p2');

    expect(result).toMatchObject({ failure: 'already_done', invoiceId: 'inv-mirror-0021' });
    expect(periodRow('p2')).toMatchObject({ status: 'billed', invoice_id: 'inv-mirror-0021' });
    expect(newInvoicesRaised()).toBe(0);
    expect(mockCreateInvoice).not.toHaveBeenCalled();
    expect(mockSendInvoice).not.toHaveBeenCalled();
  });
});

describe('B. billStage refuses a period that already has an open Stripe bill', () => {
  it('the manual trigger gets the same answer as the cron', async () => {
    seedUnjoinedMirror();
    const result = await billStage('p2', OWNER);
    expect(result).toMatchObject({ failure: 'already_done', invoiceId: 'inv-mirror-0021' });
    expect(mockCreateInvoice).not.toHaveBeenCalled();
  });

  it('a bill for different money is not this period\'s: the period is billed', async () => {
    seedUnjoinedMirror({ amount: 150 });
    const result = await billLikeTheCron('p2');
    expect(result.failure).toBeNull();
    expect(result.invoiceId).toBe('inv-new-1');
    expect(periodRow('p2')).toMatchObject({ status: 'billed', invoice_id: 'inv-new-1' });
  });

  it('a paid or cancelled Stripe bill does not stand in for the period', async () => {
    seedUnjoinedMirror({ status: 'cancelled' });
    const result = await billLikeTheCron('p2');
    expect(result.failure).toBeNull();
    expect(result.invoiceId).toBe('inv-new-1');
  });

  it('a bill another period already names is not reused', async () => {
    seedUnjoinedMirror();
    Object.assign(periodRow('p3'), { invoice_id: 'inv-mirror-0021', status: 'billed' });

    const result = await billLikeTheCron('p2');
    expect(result.failure).toBeNull();
    expect(result.invoiceId).toBe('inv-new-1');
  });

  it('a stage with no subscription (quote, milestone, invoice plan) skips the read and bills as before', async () => {
    Object.assign(periodRow('p2'), { subscription_id: null, proposal_id: 'prop-1' });
    seedUnjoinedMirror();

    const result = await billLikeTheCron('p2');
    expect(mockFindOpenStripeBills).not.toHaveBeenCalled();
    expect(result.failure).toBeNull();
    expect(result.invoiceId).toBe('inv-new-1');
  });

  it('an unreadable answer releases the claim and bills nothing this run', async () => {
    mockFlags.failBillRead = true;

    const result = await billLikeTheCron('p2');
    expect(result.failure).toBe('claim_failed');
    expect(mockCreateInvoice).not.toHaveBeenCalled();
    /* Released, so the next run can ask again. */
    expect(periodRow('p2')).toMatchObject({ status: 'pending', invoice_id: null });
  });

  it('the existing once-only claim still holds: a period that names a bill is already done', async () => {
    Object.assign(periodRow('p2'), { status: 'billed', invoice_id: 'inv-x' });
    const result = await billLikeTheCron('p2');
    expect(result.failure).toBe('already_done');
    expect(mockFindOpenStripeBills).not.toHaveBeenCalled();
  });
});

describe('findOpenStripeBillForPeriod', () => {
  it('no booking means nothing to compare: no read, no bill', async () => {
    await expect(
      findOpenStripeBillForPeriod({ user_id: OWNER, booking_id: null, subscription_id: PLAN_SUB, amount: 400, currency: 'ILS' }, log)
    ).resolves.toEqual({ invoiceId: null, error: null });
    expect(mockFindOpenStripeBills).not.toHaveBeenCalled();
  });

  it('reads scoped to the period\'s own owner and booking', async () => {
    seedUnjoinedMirror();
    await findOpenStripeBillForPeriod(
      { user_id: OWNER, booking_id: BOOKING, subscription_id: PLAN_SUB, amount: '400.00', currency: 'ils' },
      log
    );
    expect(mockFindOpenStripeBills).toHaveBeenCalledWith(BOOKING, OWNER);
  });
});
