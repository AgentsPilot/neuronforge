/**
 * RefundOutcomeReadRepository (Money fix B #6A): read-only, every query scoped
 * by the owner. A recording fake client: no database, no network.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: { marker: 'service-role-default' } }));

import {
  RefundOutcomeReadRepository,
  REFUND_OUTCOME_COLUMNS,
  REFUND_OUTCOME_PAYMENT_COLUMNS,
} from '@/lib/repositories/RefundOutcomeReadRepository';

type Call = [method: string, ...args: unknown[]];

function recordingClient(result: { data: unknown; error: unknown }) {
  const calls: Call[] = [];
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'gte', 'in', 'order', 'limit', 'insert', 'update', 'delete', 'upsert']) {
    builder[method] = (...args: unknown[]) => {
      calls.push([method, ...args]);
      return builder;
    };
  }
  builder.then = (onF: (v: unknown) => unknown, onR: (e: unknown) => unknown) => Promise.resolve(result).then(onF, onR);
  const client = {
    from: (table: string) => {
      calls.push(['from', table]);
      return builder;
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

describe('RefundOutcomeReadRepository', () => {
  it("listRecent reads one owner's refunds since a date, newest first", async () => {
    const rows = [{ id: 'rf-1' }];
    const { client, calls } = recordingClient({ data: rows, error: null });

    const result = await new RefundOutcomeReadRepository(client).listRecent('owner-1', '2026-11-11T00:00:00.000Z');

    expect(calls).toEqual([
      ['from', 'payment_refunds'],
      ['select', REFUND_OUTCOME_COLUMNS],
      ['eq', 'user_id', 'owner-1'],
      ['gte', 'created_at', '2026-11-11T00:00:00.000Z'],
      ['order', 'created_at', { ascending: false }],
      ['limit', 200],
    ]);
    expect(result).toEqual({ data: rows, error: null });
  });

  it('listRecent passes an error through with no data', async () => {
    const error = { code: 'XX000', message: 'down' };
    const { client } = recordingClient({ data: null, error });

    expect(await new RefundOutcomeReadRepository(client).listRecent('owner-1', 'x')).toEqual({ data: null, error });
  });

  it("paymentsFor reads only this owner's payments, by id", async () => {
    const { client, calls } = recordingClient({ data: [{ id: 'tx-1' }], error: null });

    await new RefundOutcomeReadRepository(client).paymentsFor('owner-1', ['tx-1']);

    expect(calls).toEqual([
      ['from', 'payment_transactions'],
      ['select', REFUND_OUTCOME_PAYMENT_COLUMNS],
      ['eq', 'user_id', 'owner-1'],
      ['in', 'id', ['tx-1']],
    ]);
  });

  it('paymentsFor makes no query for an empty list', async () => {
    const { client, calls } = recordingClient({ data: null, error: null });

    expect(await new RefundOutcomeReadRepository(client).paymentsFor('owner-1', [])).toEqual({ data: [], error: null });
    expect(calls).toEqual([]);
  });

  it('never writes', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const code: string = require('fs').readFileSync(`${process.cwd()}/lib/repositories/RefundOutcomeReadRepository.ts`, 'utf8');
    expect(code).not.toMatch(/\.(insert|update|upsert|delete|rpc)\(/);
  });
});
