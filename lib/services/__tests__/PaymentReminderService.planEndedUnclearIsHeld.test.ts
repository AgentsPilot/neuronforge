/**
 * A plan Stripe ended for a reason we cannot tell is neither billed nor
 * closed: the hourly biller leaves its periods for the owner (money fix A-F3,
 * owner decision 2026-12-13).
 *
 * The webhook marks such a plan `cancelled` with `cancel_reason =
 * 'ended_at_stripe_unclear'` (`lib/payments/planEndedAtStripe.ts`). A stopped
 * plan's periods are otherwise invoiced (the stranded-period rule), which is
 * right when the card failed or the plan ran out, and wrong when the owner may
 * have meant to stop it. So the biller asks the reason first.
 *
 * Real `planCanNoLongerCharge`, a supabase double for the plan row.
 */

jest.mock('@/lib/business-os/jobs/preSendGate', () =>
  jest.requireActual('@/lib/business-os/jobs/testing/passingGate').passingGateModule()
);

jest.mock('@/lib/services/PaymentEventService', () => ({
  emitPaymentEvent: jest.fn().mockResolvedValue({ data: null, error: null }),
}));

import { PaymentReminderService } from '@/lib/services/PaymentReminderService';
import { stripeConnectRepository } from '@/lib/repositories/PaymentRepository';

function supabaseWithPlan(plan: Record<string, unknown> | null) {
  const chain: Record<string, unknown> = {};
  for (const method of ['from', 'select', 'eq', 'order', 'limit', 'in', 'is', 'not']) {
    chain[method] = jest.fn(() => chain);
  }
  chain.maybeSingle = jest.fn().mockResolvedValue({ data: plan, error: null });
  return chain as any;
}

const STAGE = { user_id: 'u1', subscription_id: 'plan-row-1', payment_plan_id: 'plan-1', booking_id: 'b1' };

async function decide(plan: Record<string, unknown> | null): Promise<boolean> {
  const service = new PaymentReminderService(supabaseWithPlan(plan));
  return (service as any).planCanNoLongerCharge(STAGE);
}

beforeEach(() => {
  jest.restoreAllMocks();
  jest
    .spyOn(stripeConnectRepository, 'findByUserId')
    .mockResolvedValue({ data: { stripe_account_id: 'acct_1' }, error: null } as any);
});

describe('a plan Stripe ended', () => {
  it('for a reason we cannot tell: its periods are NOT invoiced (held for the owner)', async () => {
    expect(await decide({ status: 'cancelled', cancel_reason: 'ended_at_stripe_unclear' })).toBe(false);
  });

  it('when the card gave up or it ran out (no reason code): its periods are invoiced, as before', async () => {
    expect(await decide({ status: 'cancelled', cancel_reason: null })).toBe(true);
  });

  it('stopped by the owner, in the app or in Stripe: billable as before (its periods are already closed)', async () => {
    expect(await decide({ status: 'cancelled', cancel_reason: 'stopped_in_stripe' })).toBe(true);
    expect(await decide({ status: 'cancelled', cancel_reason: 'client_stopped' })).toBe(true);
  });

  it('a live plan is still not invoiced (unchanged)', async () => {
    expect(await decide({ status: 'active', cancel_reason: null })).toBe(false);
  });
});
