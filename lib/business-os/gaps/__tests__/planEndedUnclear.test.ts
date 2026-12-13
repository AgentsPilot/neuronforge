/**
 * Needs-you: a card plan Stripe ended for a reason that could not be told
 * (money fix A-F3, owner decision 2026-12-13).
 *
 * The webhook marks the plan `cancel_reason = 'ended_at_stripe_unclear'`, the
 * biller holds its unpaid periods, and this row asks the owner "keep billing
 * or close?". "Keep billing" is answered on the card. It shows while an unpaid period is left, with what
 * is still open on THAT plan in its own currency, and closes on its own once
 * none is.
 */

jest.mock('@/lib/logger', () => {
  const logger = { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn(), child: () => logger };
  return { createLogger: () => logger };
});

type Row = Record<string, unknown>;

const tables: Record<string, Row[]> = {
  payment_plan_subscriptions: [],
  payment_plan_installments: [],
  crm_contacts: [],
};

/* Answers any chain with the table's rows: the filters are the database's job, asserted on the repository. */
jest.mock('@/lib/supabaseServer', () => ({
  supabaseServer: {
    from: (table: string) => {
      const builder: Record<string, unknown> = new Proxy(
        {},
        {
          get(_t, prop) {
            if (prop === 'then') {
              return (resolve: (v: unknown) => unknown) => resolve({ data: tables[table] ?? [], error: null });
            }
            return () => builder;
          },
        }
      );
      return builder;
    },
  },
}));

import { findGaps } from '../findGaps';
import { GAP_DEFINITIONS } from '../definitions';

const NOW = new Date('2026-12-13T12:00:00.000Z');

async function gap() {
  const [found] = await findGaps('user-1', { only: ['plan_ended_unclear' as never], now: NOW });
  return found ?? { count: 0, items: [] };
}

beforeEach(() => {
  tables.payment_plan_subscriptions = [
    { id: 'plan-1', contact_id: 'c1', booking_id: 'b1', currency: 'ILS', cancelled_at: '2026-12-12T09:00:00.000Z' },
  ];
  tables.payment_plan_installments = [
    { subscription_id: 'plan-1', amount: 100 },
    { subscription_id: 'plan-1', amount: 100 },
  ];
  tables.crm_contacts = [{ id: 'c1', first_name: 'Dana', last_name: 'Levi', email: 'd@example.com' }];
});

describe('plan_ended_unclear', () => {
  /* SA code review A-F3, finding 1: "Keep billing" is the card's answer; "close" is Stop plan on the booking. */
  it('is registered, answers "keep billing", and blocks on the owner', () => {
    const definition = GAP_DEFINITIONS.find(d => (d.id as string) === 'plan_ended_unclear');
    expect(definition).toBeDefined();
    expect(definition?.action).toBe('keep_billing');
    expect(definition?.blocksOn).toBe('owner');
  });

  it('asks the owner about a plan Stripe ended, with what is still open on it, in its own currency', async () => {
    const found = await gap();

    expect(found.count).toBe(1);
    expect(found.items[0]).toMatchObject({
      contactId: 'c1',
      name: 'Dana Levi',
      value: 200,
      currency: 'ILS',
      entityId: 'plan-1',
      contextKey: 'gaps.context.plan_ended_unclear',
    });
  });

  it('closes on its own once no unpaid period is left (stopped, or billed and paid)', async () => {
    tables.payment_plan_installments = [];

    expect((await gap()).count).toBe(0);
  });

  it('shows nothing when no plan is waiting', async () => {
    tables.payment_plan_subscriptions = [];

    expect((await gap()).count).toBe(0);
  });
});
