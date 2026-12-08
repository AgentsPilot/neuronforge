/**
 * The two reads the A3 money checks make (Learning Loop Phase A slice 8,
 * task 8.1): `listPaidAmounts` and `hasPaidBefore`.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * What each must keep doing:
 *   - name the owner (`user_id`, CLAUDE.md rule 4) on every query;
 *   - read ONE currency only (never another currency's invoices, A3-R4);
 *   - never ask for more than 1,000 rows (PostgREST's cap, rangeCap guard);
 *   - answer an error as an error, never as "no history" or "never paid", so
 *     the check holds instead of guessing (a check that cannot read holds);
 *   - sit ABOVE the webhook section of the class (its guard forbids scoped,
 *     logged reads below the header).
 *
 * The client is injected, so no test reaches the network (G8).
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import type { SupabaseClient } from '@supabase/supabase-js';
import { PaymentInvoiceRepository, PaymentTransactionRepository } from '@/lib/repositories/PaymentRepository';

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn(), child: jest.fn() }),
}));

interface Query {
  table: string;
  select?: string;
  eqs: Array<[string, unknown]>;
  ins: Array<[string, unknown]>;
  gtes: Array<[string, unknown]>;
  orders: Array<[string, unknown]>;
  limit?: number;
}

/** One builder per `.from()`, each resolving to the result queued for its table. */
function mockSupabase(results: Record<string, { data?: unknown; error?: unknown }>) {
  const queries: Query[] = [];
  const client = {
    from: jest.fn((table: string) => {
      const query: Query = { table, eqs: [], ins: [], gtes: [], orders: [] };
      queries.push(query);
      const resolved = { data: results[table]?.data ?? null, error: results[table]?.error ?? null };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a chainable test double
      const builder: any = {
        select: (cols: string) => ((query.select = cols), builder),
        eq: (col: string, val: unknown) => (query.eqs.push([col, val]), builder),
        in: (col: string, val: unknown) => (query.ins.push([col, val]), builder),
        gte: (col: string, val: unknown) => (query.gtes.push([col, val]), builder),
        order: (col: string, opts: unknown) => (query.orders.push([col, opts]), builder),
        limit: (n: number) => ((query.limit = n), builder),
        then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(resolved).then(res, rej),
      };
      return builder;
    }),
  } as unknown as SupabaseClient;
  return { client, queries };
}

const USER = '11111111-1111-4111-8111-111111111111';
const CONTACT = '22222222-2222-4222-8222-222222222222';
const SINCE = new Date('2025-12-08T00:00:00Z');

describe('listPaidAmounts', () => {
  it('reads this owner\'s paid invoices in one currency, since the date, newest first, at most 1,000', async () => {
    const { client, queries } = mockSupabase({
      payment_invoices: { data: [{ id: 'inv-1', amount: '500', currency: 'ILS' }, { id: 'inv-2', amount: 700, currency: 'ils' }] },
    });
    const repo = new PaymentInvoiceRepository(client);

    const result = await repo.listPaidAmounts(USER, 'ILS', SINCE);

    expect(result).toEqual({
      data: [
        { id: 'inv-1', amount: 500, currency: 'ILS' },
        { id: 'inv-2', amount: 700, currency: 'ils' },
      ],
      error: null,
    });
    expect(queries).toHaveLength(1);
    const [query] = queries;
    expect(query.table).toBe('payment_invoices');
    expect(query.eqs).toContainEqual(['user_id', USER]);
    expect(query.ins).toContainEqual(['status', ['paid', 'partially_refunded']]);
    expect(query.ins).toContainEqual(['currency', ['ILS', 'ils']]);
    expect(query.gtes).toEqual([['paid_at', SINCE.toISOString()]]);
    expect(query.orders).toEqual([['paid_at', { ascending: false }]]);
    expect(query.limit).toBeLessThanOrEqual(1000);
  });

  it('never asks for another currency: the filter names only the spellings of the one asked for', async () => {
    const { client, queries } = mockSupabase({ payment_invoices: { data: [] } });
    await new PaymentInvoiceRepository(client).listPaidAmounts(USER, 'eur', SINCE);
    const currencies = queries[0].ins.find(([col]) => col === 'currency')?.[1] as string[];
    expect(currencies.map(c => c.toUpperCase())).toEqual(['EUR', 'EUR']);
    expect(currencies).not.toContain('USD');
  });

  it('answers a failed read as an error, never as an empty history', async () => {
    const { client } = mockSupabase({ payment_invoices: { error: new Error('boom') } });
    const result = await new PaymentInvoiceRepository(client).listPaidAmounts(USER, 'ILS', SINCE);
    expect(result.data).toBeNull();
    expect(result.error).toBeInstanceOf(Error);
  });
});

describe('listSucceededAmounts (owner decision 2026-12-08: payments count toward the history)', () => {
  it('reads this owner\'s succeeded payments in one currency, since the date, newest first, at most 1,000, with the invoice each settled', async () => {
    const { client, queries } = mockSupabase({
      payment_transactions: { data: [{ amount: '300', currency: 'ILS', invoice_id: null }, { amount: 500, currency: 'ILS', invoice_id: 'inv-1' }] },
    });
    const result = await new PaymentTransactionRepository(client).listSucceededAmounts(USER, 'ILS', SINCE);

    expect(result).toEqual({
      data: [
        { amount: 300, currency: 'ILS', invoice_id: null },
        { amount: 500, currency: 'ILS', invoice_id: 'inv-1' },
      ],
      error: null,
    });
    const [query] = queries;
    expect(query.table).toBe('payment_transactions');
    expect(query.eqs).toContainEqual(['user_id', USER]);
    /* The class's existing "paid" predicate: a fully refunded payment is money given back. */
    expect(query.eqs).toContainEqual(['status', 'succeeded']);
    expect(query.ins).toContainEqual(['currency', ['ILS', 'ils']]);
    expect(query.gtes).toEqual([['created_at', SINCE.toISOString()]]);
    expect(query.limit).toBeLessThanOrEqual(1000);
  });

  it('answers a failed read as an error, never as an empty history', async () => {
    const { client } = mockSupabase({ payment_transactions: { error: new Error('boom') } });
    const result = await new PaymentTransactionRepository(client).listSucceededAmounts(USER, 'ILS', SINCE);
    expect(result.data).toBeNull();
    expect(result.error).toBeInstanceOf(Error);
  });
});

describe('hasPaidBefore', () => {
  it('true on a paid invoice of this client, both reads scoped to the owner and the client, one row each', async () => {
    const { client, queries } = mockSupabase({
      payment_invoices: { data: [{ id: 'inv-1' }] },
      payment_transactions: { data: [] },
    });
    const result = await new PaymentInvoiceRepository(client).hasPaidBefore(USER, CONTACT);

    expect(result).toEqual({ data: true, error: null });
    const invoices = queries.find(q => q.table === 'payment_invoices');
    const payments = queries.find(q => q.table === 'payment_transactions');
    for (const query of [invoices, payments]) {
      expect(query?.eqs).toContainEqual(['user_id', USER]);
      expect(query?.eqs).toContainEqual(['contact_id', CONTACT]);
      expect(query?.limit).toBe(1);
    }
    expect(invoices?.ins).toContainEqual(['status', ['paid', 'partially_refunded']]);
    expect(payments?.eqs).toContainEqual(['status', 'succeeded']);
  });

  it('true on a succeeded payment alone', async () => {
    const { client } = mockSupabase({ payment_invoices: { data: [] }, payment_transactions: { data: [{ id: 'tx-1' }] } });
    expect((await new PaymentInvoiceRepository(client).hasPaidBefore(USER, CONTACT)).data).toBe(true);
  });

  it('false when neither read finds one', async () => {
    const { client } = mockSupabase({ payment_invoices: { data: [] }, payment_transactions: { data: [] } });
    expect(await new PaymentInvoiceRepository(client).hasPaidBefore(USER, CONTACT)).toEqual({ data: false, error: null });
  });

  it('a found payment stands even when the other read failed', async () => {
    const { client } = mockSupabase({
      payment_invoices: { error: new Error('boom') },
      payment_transactions: { data: [{ id: 'tx-1' }] },
    });
    expect((await new PaymentInvoiceRepository(client).hasPaidBefore(USER, CONTACT)).data).toBe(true);
  });

  it('nothing found and a read failed: an error, never "never paid" and never "paid"', async () => {
    const { client } = mockSupabase({
      payment_invoices: { data: [] },
      payment_transactions: { error: new Error('boom') },
    });
    const result = await new PaymentInvoiceRepository(client).hasPaidBefore(USER, CONTACT);
    expect(result.data).toBeNull();
    expect(result.error).toBeInstanceOf(Error);
  });
});

describe('placement', () => {
  it('listSucceededAmounts sits above the webhook section of PaymentTransactionRepository', () => {
    const src = readFileSync(join(process.cwd(), 'lib/repositories/PaymentRepository.ts'), 'utf8');
    const classStart = src.indexOf('export class PaymentTransactionRepository');
    const webhook = src.indexOf('// Stripe webhook: keyed by Stripe ids or rows the route has already proved owned', classStart);
    const at = src.indexOf('async listSucceededAmounts(');
    expect(at).toBeGreaterThan(classStart);
    expect(at).toBeLessThan(webhook);
  });

  it('both methods sit above the webhook section of PaymentInvoiceRepository', () => {
    const src = readFileSync(join(process.cwd(), 'lib/repositories/PaymentRepository.ts'), 'utf8');
    const classStart = src.indexOf('export class PaymentInvoiceRepository');
    /* The class's own webhook header: the first one after the class opens (each repository has one). */
    const webhook = src.indexOf('// Stripe webhook: keyed by Stripe ids or rows the route has already proved owned', classStart);
    expect(classStart).toBeGreaterThan(0);
    expect(webhook).toBeGreaterThan(classStart);
    for (const method of ['async listPaidAmounts(', 'async hasPaidBefore(']) {
      const at = src.indexOf(method);
      expect(at).toBeGreaterThan(classStart);
      expect(at).toBeLessThan(webhook);
    }
  });
});
