/**
 * Money fix B, item #5 (audit R-4).
 *
 * "Refund the whole booking, and cancel it / stop the plan as well." The cancel
 * and the stop are the owner's choice, but only once the money went back. When
 * the refunds did not all go through, the booking must stay as it is, the plan
 * must keep running, and the answer must say so.
 *
 * Every seam is mocked: no database, no network, no Stripe.
 */

const USER = '11111111-1111-4111-8111-111111111111';
const BOOKING = '22222222-2222-4222-8222-222222222222';

jest.mock('@/lib/auth', () => ({ getUser: async () => ({ id: USER }) }));

jest.mock('@/lib/logger', () => {
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  return { createLogger: () => ({ ...logger, child: () => logger }) };
});

/* A live plan behind the booking, so `stopPlanBehind` would reach `cancelPlan`. */
jest.mock('@/lib/supabaseServer', () => {
  const chain = (table: string) => {
    const builder: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'in', 'order', 'limit']) builder[method] = () => builder;
    builder.maybeSingle = () =>
      Promise.resolve({
        data:
          table === 'payment_plan_subscriptions'
            ? { id: 'plan-1' }
            : table === 'payment_transactions'
              ? { booking_id: BOOKING, invoice_id: null }
              : null,
        error: null,
      });
    return builder;
  };
  return { supabaseServer: { from: (table: string) => chain(table) } };
});

const refundGroup = jest.fn();
const resolveTargets = jest.fn(async () => ({ transactionIds: ['tx-1', 'tx-2'] }));
jest.mock('@/lib/payments/RefundService', () => ({
  resolveRefundTargets: (...a: unknown[]) => resolveTargets(...(a as [])),
  refundGroup: (...a: unknown[]) => refundGroup(...a),
  refund: jest.fn(),
  getRefundability: jest.fn(),
}));

const cancelBooking = jest.fn(async () => ({ data: { calendarEventRemoved: true, clientNotified: true }, error: null }));
jest.mock('@/lib/services/BookingLifecycleService', () => ({
  cancelBooking: (...a: unknown[]) => cancelBooking(...(a as [])),
}));

const cancelPlan = jest.fn(async () => ({ ok: true, cancelledPeriods: 1 }));
jest.mock('@/lib/payments/cancelPlan', () => ({ cancelPlan: (...a: unknown[]) => cancelPlan(...(a as [])) }));

jest.mock('@/lib/payments/notifyRefund', () => ({ notifyRefund: jest.fn(async () => undefined) }));
jest.mock('@/lib/payments/syncBookingPaymentState', () => ({ syncBookingsForTransactions: jest.fn(async () => undefined) }));
jest.mock('@/lib/services/AuditTrailService', () => ({
  AuditTrailService: { getInstance: () => ({ log: () => Promise.resolve() }) },
}));
jest.mock('@/lib/business-os/reactions/recordNeedsYouReaction', () => {
  const actual = jest.requireActual('@/lib/business-os/reactions/recordNeedsYouReaction');
  return { ...actual, recordNeedsYouReaction: jest.fn(async () => undefined) };
});

import { NextRequest } from 'next/server';
import { POST } from '@/app/api/payments/refunds/route';

function post(body: Record<string, unknown>) {
  return POST(
    new NextRequest('http://localhost/api/payments/refunds', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
    })
  );
}

const WHOLE_BOOKING_AND_CANCEL = {
  booking_id: BOOKING,
  scope: 'all',
  reason: 'requested_by_customer',
  reason_note: 'Client moved abroad',
  cancel_booking: true,
  stop_plan: true,
  cancel_reason: 'client_stopped',
};

beforeEach(() => {
  process.env.STRIPE_SECRET_KEY = 'sk_test_dummy';
  refundGroup.mockReset();
  cancelBooking.mockClear();
  cancelPlan.mockClear();
});

describe('whole-booking refund with "cancel booking" and "stop plan" ticked', () => {
  it('cancels nothing and stops nothing when every refund failed', async () => {
    refundGroup.mockResolvedValue({
      legs: [
        { transactionId: 'tx-1', ok: false, amount: 0, currency: null, code: 'PROCESSOR_ERROR', message: 'no' },
        { transactionId: 'tx-2', ok: false, amount: 0, currency: null, code: 'PROCESSOR_ERROR', message: 'no' },
      ],
      refundedTotal: 0,
      requested: 2,
      succeeded: 0,
      currency: null,
    });

    const response = await post(WHOLE_BOOKING_AND_CANCEL);
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(cancelBooking).not.toHaveBeenCalled();
    expect(cancelPlan).not.toHaveBeenCalled();
    expect(body.data.follow_ups).toBe('not_run_refund_incomplete');
  });

  it('cancels nothing when only part of the money went back', async () => {
    refundGroup.mockResolvedValue({
      legs: [
        { transactionId: 'tx-1', ok: true, amount: 100, currency: 'ILS' },
        { transactionId: 'tx-2', ok: false, amount: 0, currency: null, code: 'BALANCE_INSUFFICIENT', message: 'no' },
      ],
      refundedTotal: 100,
      requested: 2,
      succeeded: 1,
      currency: 'ILS',
    });

    const body = await (await post(WHOLE_BOOKING_AND_CANCEL)).json();

    expect(cancelBooking).not.toHaveBeenCalled();
    expect(cancelPlan).not.toHaveBeenCalled();
    expect(body.data.follow_ups).toBe('not_run_refund_incomplete');
  });

  it('says it is waiting, not failed, when a refund is still unconfirmed and none failed', async () => {
    refundGroup.mockResolvedValue({
      legs: [
        { transactionId: 'tx-1', ok: true, amount: 100, currency: 'ILS' },
        { transactionId: 'tx-2', ok: false, amount: 0, currency: null, code: 'IN_FLIGHT', message: 'pending' },
      ],
      refundedTotal: 100,
      requested: 2,
      succeeded: 1,
      currency: 'ILS',
    });

    const body = await (await post(WHOLE_BOOKING_AND_CANCEL)).json();

    expect(cancelBooking).not.toHaveBeenCalled();
    expect(cancelPlan).not.toHaveBeenCalled();
    expect(body.data.follow_ups).toBe('waiting_for_refund');
  });

  it('control: cancels and stops once every refund succeeded', async () => {
    refundGroup.mockResolvedValue({
      legs: [
        { transactionId: 'tx-1', ok: true, amount: 100, currency: 'ILS' },
        { transactionId: 'tx-2', ok: true, amount: 0, currency: null },
      ],
      refundedTotal: 100,
      requested: 2,
      succeeded: 2,
      currency: 'ILS',
    });

    const response = await post(WHOLE_BOOKING_AND_CANCEL);

    expect(response.status).toBe(200);
    expect(cancelBooking).toHaveBeenCalledTimes(1);
    expect(cancelPlan).toHaveBeenCalledTimes(1);
  });
});

describe('the dialog reports what was not done', () => {
  it('RefundModal reads follow_ups before reporting the failure', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { readFileSync } = require('fs') as typeof import('fs');
    const modal = readFileSync(`${process.cwd()}/components/payments/RefundModal.tsx`, 'utf8');
    expect(modal).toMatch(/follow_ups/);
  });
});

describe('SA CR-2: a structured refusal reaches the dialog, which translates it', () => {
  it('the single path passes `refusal` through on a refusal', async () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const service = require('@/lib/payments/RefundService') as { refund: jest.Mock };
    service.refund.mockResolvedValue({
      ok: false,
      code: 'IN_FLIGHT',
      message: 'English text',
      refusal: { kind: 'earlier_unconfirmed', amount: 40, currency: 'ILS', date: '2026-12-10' },
    });
    resolveTargets.mockResolvedValueOnce({ transactionIds: ['tx-1'] });

    const body = await (
      await post({ transaction_id: '33333333-3333-4333-8333-333333333333', reason: 'r', reason_note: 'n' })
    ).json();

    expect(body.refusal).toEqual({ kind: 'earlier_unconfirmed', amount: 40, currency: 'ILS', date: '2026-12-10' });
  });

  it('RefundModal translates it from payments.refund.refusal.* and falls back to the server text', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { readFileSync } = require('fs') as typeof import('fs');
    const modal = readFileSync(`${process.cwd()}/components/payments/RefundModal.tsx`, 'utf8');
    expect(modal).toMatch(/payments\.refund\.refusal\.\$\{/);
    expect(modal).toMatch(/data\.refusal/);
  });
});
