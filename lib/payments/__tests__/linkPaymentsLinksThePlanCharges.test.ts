/**
 * `linkPaymentsToBooking` links every charge of the plan, found by its Stripe
 * subscription id, AFTER the periods are linked.
 *
 * Live case 2026-12-07: the period's `transaction_id` had not landed when the
 * linker ran, so the old step (charges reached through freshly stamped
 * periods) found none, and the charge kept no booking for good.
 *
 * The real repository runs against a recording fake of `supabaseServer`, so
 * the order of writes and every filter are what the database would receive.
 * No network: the attempt is found locally, so Stripe search is never asked.
 *
 * Workplan: docs/workplans/BUSINESS_OS_PLAN_PAYMENT_KEEPS_ITS_BOOKING_WORKPLAN.md
 */

interface Op {
  table: string;
  op: 'select' | 'update';
  patch: Record<string, unknown> | null;
  filters: Array<[string, string, unknown]>;
}

const mockOps: Op[] = [];
/** What the plan charge update answers: the charges it matched. */
let mockChargesMatched: Array<{ id: string }> = [];
/** Whether the attempt is found among this owner's subscriptions. */
let mockAttemptIsOurs = true;

jest.mock('@/lib/supabaseServer', () => ({
  supabaseServer: {
    from(table: string) {
      const op: Op = { table, op: 'select', patch: null, filters: [] };
      mockOps.push(op);
      let single = false;

      const answer = () => {
        if (table === 'payment_plan_subscriptions') {
          if (op.op === 'update') return [{ id: 'sub-local-1' }];
          if (single) return { id: 'sub-local-1' };
          return mockAttemptIsOurs ? [{ stripe_subscription_id: 'sub_1' }] : [];
        }
        if (table === 'payment_plan_installments') {
          // The period is linked here, but its charge id has not landed yet.
          return op.op === 'update' ? [{ id: 'inst-1', payment_plan_id: 'plan-1', transaction_id: null }] : [];
        }
        if (table === 'payment_transactions') return op.op === 'update' ? mockChargesMatched : [];
        return [];
      };

      const builder: Record<string, unknown> = {};
      for (const kind of ['eq', 'is', 'not', 'in']) {
        builder[kind] = (column: string, ...rest: unknown[]) => {
          op.filters.push([kind, column, rest.length === 1 ? rest[0] : rest]);
          return builder;
        };
      }
      builder.select = () => builder;
      builder.limit = () => builder;
      builder.order = () => builder;
      builder.or = () => {
        op.filters.push(['or', '', null]);
        return builder;
      };
      builder.update = (patch: Record<string, unknown>) => {
        op.op = 'update';
        op.patch = patch;
        return builder;
      };
      builder.maybeSingle = () => {
        single = true;
        return builder;
      };
      builder.then = (resolve: (value: unknown) => unknown) => resolve({ data: answer(), error: null });
      return builder;
    },
  },
}));

jest.mock('../stripeAccountContext', () => ({
  resolveUserConnectAccounts: jest.fn(async () => []),
}));

jest.mock('@/lib/payments/syncBookingPaymentState', () => ({
  syncBookingPaymentState: jest.fn(async () => ({})),
}));

import { linkPaymentsToBooking } from '@/lib/payments/linkPaymentsToBooking';

const INPUT = { attemptId: 'attempt-1', bookingId: 'booking-1', contactId: 'contact-1', userId: 'owner-1' };

const planChargeUpdate = () =>
  mockOps.find(op => op.table === 'payment_transactions' && op.op === 'update');

beforeEach(() => {
  mockOps.length = 0;
  mockChargesMatched = [{ id: 'tx-plan-1' }];
  mockAttemptIsOurs = true;
  delete process.env.STRIPE_SECRET_KEY;
});

describe("linking a plan sale links the plan's charges", () => {
  it('finds them by the Stripe subscription id, even with no transaction_id on the period', async () => {
    const result = await linkPaymentsToBooking(INPUT);

    const update = planChargeUpdate();
    expect(update).toBeDefined();
    expect(update!.patch).toEqual({ booking_id: 'booking-1', contact_id: 'contact-1' });
    expect(update!.filters).toContainEqual(['eq', 'metadata->>subscription_id', 'sub_1']);
    expect(update!.filters).toContainEqual(['eq', 'metadata->>source', 'payment_plan']);
    expect(result.transactions).toBe(1);
  });

  it('scoped to the owner, and only charges with no booking yet', async () => {
    await linkPaymentsToBooking(INPUT);

    const update = planChargeUpdate()!;
    expect(update.filters).toContainEqual(['eq', 'user_id', 'owner-1']);
    expect(update.filters).toContainEqual(['is', 'booking_id', null]);
    expect(update.filters.some(([kind]) => kind === 'or')).toBe(false);
  });

  it('runs only after the periods are linked', async () => {
    await linkPaymentsToBooking(INPUT);

    const periods = mockOps.findIndex(op => op.table === 'payment_plan_installments' && op.op === 'update');
    const charges = mockOps.findIndex(op => op.table === 'payment_transactions' && op.op === 'update');
    expect(periods).toBeGreaterThan(-1);
    expect(charges).toBeGreaterThan(periods);
  });

  it('a charge already linked is not counted again', async () => {
    mockChargesMatched = [];

    const result = await linkPaymentsToBooking(INPUT);

    expect(planChargeUpdate()).toBeDefined();
    expect(result.transactions).toBe(0);
  });

  it("an attempt that is not this owner's links no charge at all", async () => {
    mockAttemptIsOurs = false;

    const result = await linkPaymentsToBooking(INPUT);

    expect(planChargeUpdate()).toBeUndefined();
    expect(result.transactions).toBe(0);
  });
});
