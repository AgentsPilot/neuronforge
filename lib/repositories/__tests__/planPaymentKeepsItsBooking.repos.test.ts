/**
 * The two repository methods behind "a plan payment keeps its booking".
 *
 * Both run as the service role, so each must scope to the owner itself, and the
 * write must be idempotent: only rows with no booking yet, never moved, no
 * `.or()`. A recording fake client: no database, no network.
 *
 * Workplan: docs/workplans/BUSINESS_OS_PLAN_PAYMENT_KEEPS_ITS_BOOKING_WORKPLAN.md
 */

import type { SupabaseClient } from '@supabase/supabase-js';

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: { marker: 'service-role-default' } }));

import { PaymentPlanRepository } from '@/lib/repositories/PaymentPlanRepository';
import { PaymentTransactionRepository } from '@/lib/repositories/PaymentRepository';

type Call = [method: string, ...args: unknown[]];

function recordingClient(result: Record<string, unknown>) {
  const calls: Call[] = [];
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'insert', 'update', 'eq', 'in', 'is', 'not', 'or', 'order', 'limit']) {
    builder[method] = (...args: unknown[]) => {
      calls.push([method, ...args]);
      return builder;
    };
  }
  builder.maybeSingle = (...args: unknown[]) => {
    calls.push(['maybeSingle', ...args]);
    return Promise.resolve(result);
  };
  builder.then = (onF: (v: unknown) => unknown, onR: (e: unknown) => unknown) =>
    Promise.resolve(result).then(onF, onR);
  const client = {
    from: (table: string) => {
      calls.push(['from', table]);
      return builder;
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

describe('PaymentPlanRepository.findPeriodLinks', () => {
  it('reads the settled period, scoped to the owner', async () => {
    const row = { user_id: 'owner-a', booking_id: 'b-1', contact_id: 'c-1' };
    const { client, calls } = recordingClient({ data: row, error: null });

    const result = await new PaymentPlanRepository(client).findPeriodLinks('owner-a', 'plan-row-1', 2);

    expect(result).toEqual({ data: row, error: null });
    expect(calls).toContainEqual(['from', 'payment_plan_installments']);
    expect(calls).toContainEqual(['eq', 'user_id', 'owner-a']);
    expect(calls).toContainEqual(['eq', 'subscription_id', 'plan-row-1']);
    expect(calls).toContainEqual(['eq', 'installment_number', 2]);
  });

  it('a failed read answers null with the error, never throws', async () => {
    const failure = { code: 'XX000', message: 'down' };
    const { client } = recordingClient({ data: null, error: failure });

    const result = await new PaymentPlanRepository(client).findPeriodLinks('owner-a', 'plan-row-1', 1);

    expect(result.data).toBeNull();
    expect(result.error).toBe(failure);
  });
});

describe('PaymentTransactionRepository.linkPlanChargesToBooking', () => {
  it('stamps only this owner’s unlinked charges of this subscription', async () => {
    const { client, calls } = recordingClient({ data: [{ id: 'tx-1' }], error: null });

    const result = await new PaymentTransactionRepository(client).linkPlanChargesToBooking('owner-a', 'sub_1', {
      bookingId: 'b-1',
      contactId: 'c-1',
    });

    expect(result).toEqual({ data: 1, error: null });
    expect(calls).toContainEqual(['from', 'payment_transactions']);
    expect(calls).toContainEqual(['update', { booking_id: 'b-1', contact_id: 'c-1' }]);
    expect(calls).toContainEqual(['eq', 'user_id', 'owner-a']);
    expect(calls).toContainEqual(['eq', 'metadata->>source', 'payment_plan']);
    expect(calls).toContainEqual(['eq', 'metadata->>subscription_id', 'sub_1']);
    expect(calls).toContainEqual(['is', 'booking_id', null]);
    expect(calls.some(([method]) => method === 'or')).toBe(false);
  });

  it('a null client leaves the contact column alone', async () => {
    const { client, calls } = recordingClient({ data: [], error: null });

    await new PaymentTransactionRepository(client).linkPlanChargesToBooking('owner-a', 'sub_1', {
      bookingId: 'b-1',
      contactId: null,
    });

    expect(calls).toContainEqual(['update', { booking_id: 'b-1' }]);
  });
});
