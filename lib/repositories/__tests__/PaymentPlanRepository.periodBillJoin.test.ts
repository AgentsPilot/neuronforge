/**
 * The queries that join a Stripe-raised plan bill to its period, and the one
 * that finds such a bill before a period is billed again.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Live case 2026-11-25/26 (test mode): Stripe's bill for period 2 was mirrored
 * with no join to the period, and our own invoice for the same period followed
 * once the subscription ended. These filters are what keep that from
 * recurring, so each is pinned:
 *
 *   · every query is scoped by `user_id` (tenant-isolation-guard)
 *   · the join is CONDITIONAL — `invoice_id IS NULL` and the expected status —
 *     so it can never overwrite a bill already named
 *   · the join never writes `stripe_invoice_id`, the dedupe key of
 *     `recordPlanPeriodPaid`; filling it would skip the payment of this bill
 *   · only `pending` periods are offered to the mirror: a `billed` one with no
 *     bill is a `billStage` claim in flight
 *   · open Stripe bills are LIVE statuses with a Stripe invoice, oldest first
 *
 * No database: a recording client.
 * Workplan: docs/workplans/BUSINESS_OS_PLAN_PERIOD_DOUBLE_BILL_WORKPLAN.md
 * ─────────────────────────────────────────────────────────────────────────────
 */

import type { SupabaseClient } from '@supabase/supabase-js';

jest.mock('@/lib/logger', () => {
  const logger = { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn(), child: () => logger };
  return { createLogger: () => logger };
});
jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: { marker: 'service-role-default' } }));

import { PaymentPlanRepository } from '@/lib/repositories/PaymentPlanRepository';
import { PaymentInvoiceRepository } from '@/lib/repositories/PaymentRepository';

interface Calls {
  table?: string;
  select?: string;
  update?: Record<string, unknown>;
  chain: Array<[string, ...unknown[]]>;
}

function recordingClient(result: { data?: unknown; error?: unknown } = {}) {
  const calls: Calls = { chain: [] };
  const resolved = { data: result.data ?? null, error: result.error ?? null };

  const builder: Record<string, unknown> = {};
  for (const method of ['eq', 'is', 'in', 'not', 'order', 'neq']) {
    builder[method] = jest.fn((...args: unknown[]) => {
      calls.chain.push([method, ...args]);
      return builder;
    });
  }
  builder.select = jest.fn((cols: string) => {
    calls.select = cols;
    calls.chain.push(['select', cols]);
    return builder;
  });
  builder.update = jest.fn((row: Record<string, unknown>) => {
    calls.update = row;
    calls.chain.push(['update']);
    return builder;
  });
  builder.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
    Promise.resolve(resolved).then(res, rej);

  const client = {
    from: jest.fn((table: string) => {
      calls.table = table;
      return builder;
    }),
  } as unknown as SupabaseClient;

  return { client, calls };
}

const has = (calls: Calls, ...entry: unknown[]) =>
  calls.chain.some(c => JSON.stringify(c) === JSON.stringify(entry));

describe('findUnbilledPeriodsOfSubscription', () => {
  it('reads only this owner\'s pending, unbilled periods of this plan, lowest number first', async () => {
    const { client, calls } = recordingClient({
      data: [{ id: 'p2', user_id: 'owner-a', installment_number: 2 }],
    });
    const result = await new PaymentPlanRepository(client).findUnbilledPeriodsOfSubscription('owner-a', 'plan-sub-1');

    expect(calls.table).toBe('payment_plan_installments');
    expect(has(calls, 'eq', 'user_id', 'owner-a')).toBe(true);
    expect(has(calls, 'eq', 'subscription_id', 'plan-sub-1')).toBe(true);
    expect(has(calls, 'eq', 'status', 'pending')).toBe(true);
    expect(has(calls, 'is', 'invoice_id', null)).toBe(true);
    expect(has(calls, 'order', 'installment_number', { ascending: true })).toBe(true);
    expect(result.data).toEqual([{ id: 'p2', user_id: 'owner-a', installment_number: 2 }]);
  });

  it('a failed read is an error, never an empty list', async () => {
    const { client } = recordingClient({ error: new Error('down') });
    const result = await new PaymentPlanRepository(client).findUnbilledPeriodsOfSubscription('owner-a', 'plan-sub-1');
    expect(result.data).toBeNull();
    expect(result.error).toBeTruthy();
  });
});

describe('linkPeriodToExistingBill', () => {
  it('is conditional on no bill and the expected status, and scoped by owner', async () => {
    const { client, calls } = recordingClient({ data: [{ id: 'p2' }] });
    const result = await new PaymentPlanRepository(client).linkPeriodToExistingBill('owner-a', 'p2', 'inv-1', 'pending');

    expect(calls.table).toBe('payment_plan_installments');
    expect(has(calls, 'eq', 'id', 'p2')).toBe(true);
    expect(has(calls, 'eq', 'user_id', 'owner-a')).toBe(true);
    expect(has(calls, 'eq', 'status', 'pending')).toBe(true);
    expect(has(calls, 'is', 'invoice_id', null)).toBe(true);
    expect(result.data).toBe(true);
  });

  it('writes the bill and `billed`, and never `stripe_invoice_id` (recordPlanPeriodPaid\'s dedupe key)', async () => {
    const { client, calls } = recordingClient({ data: [{ id: 'p2' }] });
    await new PaymentPlanRepository(client).linkPeriodToExistingBill('owner-a', 'p2', 'inv-1', 'billed');

    expect(calls.update).toMatchObject({ invoice_id: 'inv-1', status: 'billed' });
    expect(Object.keys(calls.update ?? {}).sort()).toEqual(['invoice_id', 'status', 'updated_at']);
    expect(has(calls, 'eq', 'status', 'billed')).toBe(true);
  });

  it('reports false when the row had already moved on', async () => {
    const { client } = recordingClient({ data: [] });
    const result = await new PaymentPlanRepository(client).linkPeriodToExistingBill('owner-a', 'p2', 'inv-1', 'pending');
    expect(result.data).toBe(false);
    expect(result.error).toBeNull();
  });
});

describe('findInvoiceIdsNamedByPeriods', () => {
  it('scoped by owner, and returns only the ids a period names', async () => {
    const { client, calls } = recordingClient({ data: [{ invoice_id: 'inv-1' }, { invoice_id: null }] });
    const result = await new PaymentPlanRepository(client).findInvoiceIdsNamedByPeriods('owner-a', ['inv-1', 'inv-2']);

    expect(has(calls, 'eq', 'user_id', 'owner-a')).toBe(true);
    expect(has(calls, 'in', 'invoice_id', ['inv-1', 'inv-2'])).toBe(true);
    expect(result.data).toEqual(['inv-1']);
  });

  it('an empty list asks nothing', async () => {
    const { client } = recordingClient();
    const result = await new PaymentPlanRepository(client).findInvoiceIdsNamedByPeriods('owner-a', []);
    expect(result.data).toEqual([]);
    expect((client as unknown as { from: jest.Mock }).from).not.toHaveBeenCalled();
  });
});

describe('findOpenStripeBillsForBooking', () => {
  it('this owner\'s open bills on this booking that carry a Stripe invoice, oldest first', async () => {
    const { client, calls } = recordingClient({
      data: [{ id: 'inv-1', amount: 400, currency: 'ILS', status: 'sent' }],
    });
    const result = await new PaymentInvoiceRepository(client).findOpenStripeBillsForBooking('bk-1', 'owner-a');

    expect(calls.table).toBe('payment_invoices');
    expect(has(calls, 'eq', 'user_id', 'owner-a')).toBe(true);
    expect(has(calls, 'eq', 'booking_id', 'bk-1')).toBe(true);
    expect(has(calls, 'not', 'stripe_invoice_id', 'is', null)).toBe(true);
    expect(has(calls, 'in', 'status', ['draft', 'sent', 'overdue'])).toBe(true);
    expect(has(calls, 'order', 'created_at', { ascending: true })).toBe(true);
    expect(result.data).toHaveLength(1);
  });

  it('a failed read is an error, never "no bills"', async () => {
    const { client } = recordingClient({ error: new Error('down') });
    const result = await new PaymentInvoiceRepository(client).findOpenStripeBillsForBooking('bk-1', 'owner-a');
    expect(result.data).toBeNull();
    expect(result.error).toBeTruthy();
  });
});
