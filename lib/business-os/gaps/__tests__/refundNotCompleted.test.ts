/**
 * Money fix B #6A (audit R-3), SA condition C-7.
 *
 * A refund the owner was NOT told the end of: still unconfirmed an hour on, or
 * failed / canceled after the dialog had already closed (a late Stripe answer,
 * a later check). Report only: the row has no button that moves money.
 *
 * What it must not do: repeat a refusal the dialog showed on the spot, keep a
 * row alive once the payment was refunded after all, or add amounts in
 * different currencies.
 */

jest.mock('@/lib/logger', () => {
  const logger = { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn(), child: () => logger };
  return { createLogger: () => logger };
});

type Row = Record<string, unknown>;

const tables: Record<string, Row[]> = {
  payment_refunds: [],
  payment_transactions: [],
  crm_contacts: [],
};

/* Answers any chain with the table's rows: the selection under test is in code, not in filters. */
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

const NOW = new Date('2026-12-11T12:00:00.000Z');
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString();

function refundRow(over: Row = {}): Row {
  return {
    id: 'rf-1',
    transaction_id: 'tx-1',
    amount: 40,
    currency: 'ILS',
    status: 'failed',
    source: 'webhook',
    created_at: minutesAgo(180),
    updated_at: minutesAgo(30),
    ...over,
  };
}

const payment = (over: Row = {}): Row => ({ id: 'tx-1', contact_id: 'c1', amount: 200, refunded_amount: 0, ...over });

/* `findGaps` leaves out a gap with nothing in it, so "none" reads as count 0 here. */
async function gap() {
  const [found] = await findGaps('user-1', { only: ['refund_not_completed' as never], now: NOW });
  return found ?? { count: 0, items: [] };
}

beforeEach(() => {
  tables.payment_refunds = [];
  tables.payment_transactions = [payment()];
  tables.crm_contacts = [{ id: 'c1', first_name: 'Dana', last_name: 'Levi', email: 'd@example.com' }];
});

describe('refund_not_completed', () => {
  it('is registered, report only, and blocks on the owner', () => {
    const definition = GAP_DEFINITIONS.find(d => (d.id as string) === 'refund_not_completed');
    expect(definition).toBeDefined();
    expect(definition?.action).toBeNull();
    expect(definition?.blocksOn).toBe('owner');
  });

  it('raises a refund that failed after the dialog closed, with its own amount and currency', async () => {
    tables.payment_refunds = [refundRow()];

    const found = await gap();

    expect(found.count).toBe(1);
    expect(found.items[0]).toMatchObject({
      contactId: 'c1',
      name: 'Dana Levi',
      value: 40,
      currency: 'ILS',
      entityId: 'rf-1',
      contextKey: 'gaps.context.refund_failed',
    });
  });

  it('raises an app refund that failed long after it was asked for (a late answer)', async () => {
    tables.payment_refunds = [refundRow({ source: 'app', created_at: minutesAgo(60), updated_at: minutesAgo(20) })];

    expect((await gap()).count).toBe(1);
  });

  it('does NOT repeat a refusal the dialog showed on the spot', async () => {
    tables.payment_refunds = [refundRow({ source: 'app', created_at: minutesAgo(60), updated_at: minutesAgo(59.9) })];

    expect((await gap()).count).toBe(0);
  });

  it('raises a refund still unconfirmed after an hour, and not one asked for ten minutes ago', async () => {
    tables.payment_refunds = [
      refundRow({ id: 'old', status: 'pending', source: 'app', created_at: minutesAgo(120), updated_at: minutesAgo(120) }),
      refundRow({ id: 'new', status: 'pending', source: 'app', created_at: minutesAgo(10), updated_at: minutesAgo(10) }),
    ];

    const found = await gap();

    expect(found.count).toBe(1);
    expect(found.items[0]).toMatchObject({ entityId: 'old', contextKey: 'gaps.context.refund_unconfirmed' });
  });

  it('closes once a later refund on the same payment succeeded', async () => {
    tables.payment_refunds = [
      refundRow(),
      refundRow({ id: 'rf-2', status: 'succeeded', source: 'app', created_at: minutesAgo(10), updated_at: minutesAgo(10) }),
    ];

    expect((await gap()).count).toBe(0);
  });

  it('closes once the payment is fully refunded', async () => {
    tables.payment_refunds = [refundRow()];
    tables.payment_transactions = [payment({ refunded_amount: 200 })];

    expect((await gap()).count).toBe(0);
  });

  it('keeps two currencies as two rows, never one sum', async () => {
    tables.payment_refunds = [
      refundRow({ id: 'a', transaction_id: 'tx-1', currency: 'ILS', amount: 40 }),
      refundRow({ id: 'b', transaction_id: 'tx-2', currency: 'USD', amount: 15 }),
    ];
    tables.payment_transactions = [payment(), payment({ id: 'tx-2' })];

    const found = await gap();

    expect(found.count).toBe(2);
    expect(found.items.map(i => [i.value, i.currency]).sort()).toEqual([
      [15, 'USD'],
      [40, 'ILS'],
    ]);
  });
});
