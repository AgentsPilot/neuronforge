/**
 * QA (CF-5 PR 4, plans and bookings): what the characterisation harness cannot
 * see, pinned at the route.
 *
 *   1. Throws, not error results. The harness answers every query with
 *      `{ data, error }`, so it cannot tell a call site that catches from one
 *      that does not. Inline, a plan or booking query that REJECTED (or threw)
 *      left the handler: 500, the claim released as `failed`, Stripe retried.
 *      That must still hold at all 10 converted route sites, and nothing
 *      downstream of the failed query may run.
 *   2. Returned errors keep their old handling (ignored, or logged with the
 *      delivery completing), and I5's `count` keeps its three readings.
 *   3. Tenant isolation: a foreign or unmapped owner writes no plan, period or
 *      booking row; owner-scoped writes carry the proved owner; H7 stays by id
 *      only (FU-4, pre-existing, documented).
 *   4. F-3 is fixed on purpose (money fix A-F3, owner decision 2026-12-13):
 *      M3 filters periods by our plan row's id, and runs only when Stripe says
 *      the owner cancelled early.
 *   5. The Q-3 hoist (PR4-D1): an owner lookup that throws, and a Stripe client
 *      that cannot be built (STRIPE_SECRET_KEY unset), both fail the delivery
 *      without the "Could not bound" line; a real bind failure still logs it.
 *
 * Workplan: docs/workplans/BUSINESS_OS_WEBHOOK_CONNECT_REPOSITORIES_WORKPLAN.md
 * (QA Testing Report, PR 4). No snapshots, no database, no Stripe network.
 */

import fs from 'fs';
import path from 'path';
import { NextRequest } from 'next/server';

type Answer = { data: unknown; error: unknown; count?: number | null };
type Rule = Answer | { reject: unknown } | { throwSync: unknown };

interface DbOp {
  table: string;
  op: string;
  chain: unknown[][];
}

const mockOps: DbOp[] = [];
const mockLogs: Array<{ level: string; args: unknown[] }> = [];
const mockCalls: string[] = [];
const mockCounts: Record<string, number> = {};
let mockRules: Record<string, Rule> = {};
let mockEvent: unknown = null;
let mockOwners: Record<string, string | null> = {};
let mockOwnerError: unknown = null;
let mockBindError: unknown = null;

const WRITE_OPS = new Set(['insert', 'update', 'upsert', 'delete']);

function mockBuilder(table: string, calls: unknown[][]): unknown {
  const resolve = () => {
    const w = calls.find((c) => WRITE_OPS.has(String(c[0])));
    const op = w ? String(w[0]) : 'select';
    mockOps.push({ table, op, chain: calls });
    const key = `${table}:${op}`;
    mockCounts[key] = (mockCounts[key] ?? 0) + 1;
    const rule = mockRules[`${key}:${mockCounts[key]}`] ?? mockRules[key];
    if (rule && 'throwSync' in rule) throw rule.throwSync;
    if (rule && 'reject' in rule) return Promise.reject(rule.reject);
    return Promise.resolve(rule ?? { data: null, error: null });
  };
  return new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === 'then') {
          return (f: (v: unknown) => unknown, r: (e: unknown) => unknown) => {
            let p: Promise<unknown>;
            try {
              p = resolve();
            } catch (e) {
              p = Promise.reject(e);
            }
            return p.then(f, r);
          };
        }
        if (prop === 'single' || prop === 'maybeSingle') return () => resolve();
        return (...args: unknown[]) => mockBuilder(table, [...calls, [String(prop), ...args]]);
      },
    }
  );
}

jest.mock('@/lib/supabaseServer', () => ({
  supabaseServer: { from: (t: string) => mockBuilder(t, []) },
  createServerSupabaseClient: () => ({ from: (t: string) => mockBuilder(t, []) }),
}));
jest.mock('@/lib/logger', () => {
  const make = (): Record<string, unknown> => {
    const at = (level: string) => (...args: unknown[]) => {
      mockLogs.push({ level, args });
    };
    const l: Record<string, unknown> = {
      info: at('info'), warn: at('warn'), error: at('error'), debug: at('debug'), trace: at('trace'), fatal: at('fatal'),
    };
    l.child = () => l;
    return l;
  };
  return { createLogger: () => make() };
});
jest.mock('@/lib/business-os/billing/planPriceCatalog', () => {
  const actual = jest.requireActual('@/lib/business-os/billing/planPriceCatalog');
  return { ...actual, planPriceCatalog: { load: () => Promise.resolve({ byPriceId: new Map(), fromCache: false }) } };
});
// The constructor stands in for stripe-node's: it throws when no key is given
// ("Neither apiKey nor config.authenticator provided"), which is the PR4-D1 case.
jest.mock('stripe', () =>
  jest.fn().mockImplementation((key?: string) => {
    mockCalls.push('stripe.client');
    if (!key) throw new Error('Neither apiKey nor config.authenticator provided');
    return {};
  })
);
jest.mock('@/lib/stripe/StripeService', () => ({ getStripeService: () => ({ constructWebhookEvent: () => mockEvent }) }));
jest.mock('@/lib/payments/stripeAccountContext', () => ({
  ...jest.requireActual('@/lib/payments/stripeAccountContext'),
  resolveAccountOwner: (_client: unknown, account: string) => {
    mockCalls.push('resolveAccountOwner');
    if (mockOwnerError) return Promise.reject(mockOwnerError);
    return Promise.resolve(account in mockOwners ? mockOwners[account] : null);
  },
}));
jest.mock('@/lib/payments/processorFee', () => ({
  ...jest.requireActual('@/lib/payments/processorFee'),
  resolveProcessorFee: () => Promise.resolve(null),
}));
jest.mock('@/lib/payments/invoicePaymentIntent', () => ({ resolveInvoicePaymentIntent: () => Promise.resolve('pi_qa_1') }));
jest.mock('@/lib/payments/bindPlanSubscription', () => ({
  bindPlanSubscription: () => {
    mockCalls.push('bind');
    return mockBindError ? Promise.reject(mockBindError) : Promise.resolve({});
  },
}));
jest.mock('@/lib/payments/syncBookingPaymentState', () => ({ syncBookingsForTransactions: () => Promise.resolve() }));
jest.mock('@/lib/repositories/CRMActivityRepository', () => ({
  crmActivityRepository: { create: () => Promise.resolve({ data: null, error: null }) },
}));
jest.mock('@/lib/services/BookingEmailService', () => ({
  BookingEmailService: { sendPaymentReceipt: () => Promise.resolve({ sent: true }) },
}));
jest.mock('@/lib/services/DisputeAlertService', () => ({ notifyOwnerOfDispute: () => Promise.resolve() }));
jest.mock('@/lib/services/AuditTrailService', () => ({ auditLog: () => Promise.resolve() }));
jest.mock('@/lib/services/QuotaAllocationService', () => ({
  QuotaAllocationService: jest.fn().mockImplementation(() => ({ allocateQuotasForUser: () => Promise.resolve({ success: true }) })),
}));
jest.mock('@/lib/utils/pricingConfig', () => ({ pilotCreditsToTokens: (n: unknown) => Promise.resolve(Number(n) * 10) }));

// Each scenario loads the route afresh (isolateModules); the first load is slow on a busy runner.
jest.setTimeout(30000);

const PWE = 'processed_webhook_events';
const PT = 'payment_transactions';
const PI = 'payment_invoices';
const PLANS = 'payment_plan_subscriptions';
const PPI = 'payment_plan_installments';
const SB = 'scheduling_bookings';
const GENERIC_500 = { success: false, error: 'Webhook processing failed' };
const OWNERS = { acct_owner_a: 'owner-a', acct_foreign: 'owner-b' };
const COULD_NOT_BOUND = 'Could not bound a payment plan - subscription may bill indefinitely';

const ok = (data: unknown): Answer => ({ data, error: null });
const dbError = (message: string): Answer => ({ data: null, error: { code: 'XX000', message, details: null, hint: null } });
const rejects = (): Rule => ({ reject: new Error('socket hang up') });
const throwsSync = (): Rule => ({ throwSync: new TypeError('sync explode') });
const invoiceRow = (over: Record<string, unknown> = {}) => ({
  id: 'pinv-0001', user_id: 'owner-a', contact_id: 'contact-1', invoice_number: 'INV-1', booking_id: null,
  status: 'sent', currency: 'USD', ...over,
});
const planRow = (over: Record<string, unknown> = {}) => ({
  id: 'plan-1', user_id: 'owner-a', contact_id: 'contact-2', booking_id: 'bk-plan-1', service_id: 'svc-1',
  currency: 'ILS', periods_paid: 0, installment_count: 3, status: 'active', ...over,
});
const endRow = (over: Record<string, unknown> = {}) => ({
  id: 'plan-1', user_id: 'owner-a', status: 'active', installment_count: 3, periods_paid: 1, ...over,
});

type Fixture =
  | 'invoice-paid-plan-period'
  | 'invoice-paid'
  | 'checkout-completed-invoice'
  | 'checkout-completed-booking'
  | 'checkout-completed-plan-foreign-links'
  | 'subscription-deleted';
/** The parts of a fixture event the scenarios patch. */
interface FixtureEvent {
  type: string;
  account?: string;
  data: { object: { metadata: Record<string, string>; [key: string]: unknown } };
}
type Patch = (ev: FixtureEvent) => void;

interface Run {
  rules?: Record<string, Rule>;
  owners?: Record<string, string | null>;
  patch?: Patch;
  ownerError?: unknown;
  bindError?: unknown;
  noStripeKey?: boolean;
}

async function run(fixture: Fixture, opts: Run = {}) {
  mockOps.length = 0;
  mockLogs.length = 0;
  mockCalls.length = 0;
  for (const k of Object.keys(mockCounts)) delete mockCounts[k];
  mockRules = opts.rules ?? {};
  mockOwners = opts.owners ?? OWNERS;
  mockOwnerError = opts.ownerError ?? null;
  mockBindError = opts.bindError ?? null;
  const ev = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'connect', `${fixture}.json`), 'utf8'));
  opts.patch?.(ev);
  mockEvent = ev;
  const savedKey = process.env.STRIPE_SECRET_KEY;
  if (opts.noStripeKey) delete process.env.STRIPE_SECRET_KEY;
  try {
    let POST: (req: NextRequest) => Promise<Response> = async () => {
      throw new Error('route not loaded');
    };
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- fresh module per scenario
      POST = require('../route').POST;
    });
    const res = await POST(
      new NextRequest('http://localhost/api/stripe/webhook', {
        method: 'POST',
        body: '{}',
        headers: { 'stripe-signature': 't=1,v1=x' },
      })
    );
    await new Promise((r) => setTimeout(r, 10));
    return { status: res.status, body: await res.json() };
  } finally {
    process.env.STRIPE_SECRET_KEY = savedKey;
  }
}

const claimRelease = () =>
  mockOps.filter((o) => o.table === PWE && o.op === 'update').map((o) => o.chain[0][1] as { status: string; failure_message?: string });
const nonClaimOps = () => mockOps.filter((o) => o.table !== PWE);
const messages = () => mockLogs.map((l) => l.args.find((a) => typeof a === 'string'));
const writesTo = (table: string) => mockOps.filter((o) => o.table === table && WRITE_OPS.has(o.op));
const filters = (o: DbOp) => o.chain.filter((c) => c[0] !== 'update' && c[0] !== 'insert');

const G: Fixture = 'invoice-paid-plan-period';
const gBase = (plan: Record<string, unknown> = {}): Record<string, Rule> => ({
  [`${PLANS}:select:1`]: ok(planRow(plan)),
  [`${PT}:insert`]: ok({ id: 'tx-period-1' }),
  [`${PPI}:select:2`]: ok({ due_date: '2026-11-08', amount: '333.33' }),
  [`${PLANS}:update`]: ok(planRow()),
});
const hBase = (inv: Record<string, unknown> = {}): Record<string, Rule> => ({
  [`${PI}:select:1`]: ok(invoiceRow({ booking_id: 'bk-inv-1', ...inv })),
  [`${PT}:insert`]: ok({ id: 'tx-h-1' }),
});
const i4Base = (inv: Record<string, unknown> = {}): Record<string, Rule> => ({
  [`${PI}:select`]: ok(invoiceRow({ id: 'pinv-0002', booking_id: 'bk-i4-1', ...inv })),
});
const mBase = (row: Record<string, unknown> = {}): Record<string, Rule> => ({ [`${PLANS}:select`]: ok(endRow(row)) });
/* A-F3 (SA finding 2): an owner cancel is also judged against OUR last open period's due date, read first. */
const LAST_OPEN_DUE_LATER = () => new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
const mOwner = (row: Record<string, unknown> = {}): Record<string, Rule> => ({
  ...mBase(row),
  [`${PPI}:select`]: ok({ due_date: LAST_OPEN_DUE_LATER() }),
});

beforeAll(() => {
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_platform_test';
  process.env.STRIPE_CONNECT_WEBHOOK_SECRET = 'whsec_connect_test';
  process.env.STRIPE_SECRET_KEY = 'sk_test_qa';
  for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const) jest.spyOn(console, m).mockImplementation(() => undefined);
});
afterAll(() => jest.restoreAllMocks());

/*
 * A-F3 (money fix, owner decision 2026-12-13): the remaining periods are
 * closed only when Stripe says the owner cancelled, early. The fixture carries
 * no reason, which is now "unclear" (nothing closed), so every scenario that
 * reaches M3 says so explicitly.
 */
const OWNER_CANCELLED: Patch = (e) => {
  const now = Math.floor(Date.now() / 1000);
  Object.assign(e.data.object, {
    ended_at: now,
    cancel_at: now + 30 * 86_400,
    cancellation_details: { reason: 'cancellation_requested' },
  });
};

// [site, fixture, rule key of the failing query, the rules that reach it, the event patch that reaches it]
type Site = [string, Fixture, string, Record<string, Rule>, Patch?];
const SITES: Site[] = [
  ['G1 findInstallmentIdByStripeInvoiceId', G, `${PPI}:select:1`, gBase()],
  ['G3 markPeriodPaidFromStripe', G, `${PPI}:update`, gBase()],
  ['G4 findNextPendingPeriod', G, `${PPI}:select:2`, gBase()],
  ['G5 markPaidForOwner', G, `${SB}:update`, gBase()],
  ['H7 markPaidUnscoped', 'invoice-paid', `${SB}:update`, hBase()],
  ['I4 markPaidAndConfirmIfPending', 'checkout-completed-invoice', `${SB}:update`, i4Base()],
  ['I5 markPaidForOwnerCounted', 'checkout-completed-booking', `${SB}:update`, {}],
  ['M1 findEndStateBySubscriptionId', 'subscription-deleted', `${PLANS}:select`, {}],
  ['M2 endFromStripe', 'subscription-deleted', `${PLANS}:update`, mBase()],
  ['M3 cancelOpenPeriodsForEndedPlan', 'subscription-deleted', `${PPI}:update`, mOwner(), OWNER_CANCELLED],
];

describe('QA CF-5 PR 4: a rejected or thrown query at a plan or booking site still fails the delivery (500, claim failed)', () => {
  const cases = SITES.flatMap(([site, fixture, key, rules, patch]) => [
    [`${site}: rejects`, fixture, key, { ...rules, [key]: rejects() }, 'socket hang up', patch] as const,
    [`${site}: throws synchronously`, fixture, key, { ...rules, [key]: throwsSync() }, 'sync explode', patch] as const,
  ]);

  it.each(cases)('%s', async (_site, fixture, key, rules, message, patch) => {
    const r = await run(fixture, { rules, patch });
    expect(r.status).toBe(500);
    expect(r.body).toEqual(GENERIC_500);
    expect(claimRelease()).toEqual([{ status: 'failed', failure_message: message }]);
    expect(messages()).toContain('Webhook processing failed');
    // The failed query is the last thing the handler did: nothing downstream ran.
    const last = nonClaimOps().at(-1);
    expect(`${last?.table}:${last?.op}`).toBe(key.split(':').slice(0, 2).join(':'));
  });
});

describe('QA CF-5 PR 4: returned errors keep their old handling', () => {
  it('G3: a period-update error is ignored; the next period, the plan count and the booking are still written', async () => {
    const r = await run(G, { rules: { ...gBase(), [`${PPI}:update`]: dbError('inst upd') } });
    expect(r.status).toBe(200);
    /*
     * Five, not four. The plan branch now looks up `payment_invoices` before it
     * returns, to settle the row behind a period that has one — the owner's
     * path raises period one as the subscription's first invoice, and nothing
     * was marking it paid, so the client's portal counted money already taken
     * as still owed. No `payment_invoices:update` follows here because this
     * fixture has no such row, which is every website plan.
     */
    expect(mockOps.map((o) => `${o.table}:${o.op}`).filter((k) => k !== `${PWE}:update`).slice(-5)).toEqual([
      `${PPI}:update`, `${PPI}:select`, `${PLANS}:update`, `${SB}:update`, 'payment_invoices:select',
    ]);
    expect(claimRelease()).toEqual([expect.objectContaining({ status: 'completed' })]);
  });

  it('G4: a next-period read error leaves the next charge unknown (null), not a failure', async () => {
    const r = await run(G, { rules: { ...gBase(), [`${PPI}:select:2`]: dbError('next read') } });
    expect(r.status).toBe(200);
    const planUpdate = writesTo(PLANS)[0].chain[0][1] as Record<string, unknown>;
    expect(planUpdate).toMatchObject({ periods_paid: 1, next_charge_at: null, next_charge_amount: null });
  });

  it('G1: a period already recorded under this Stripe invoice writes nothing', async () => {
    const r = await run(G, { rules: { ...gBase(), [`${PPI}:select:1`]: ok({ id: 'inst-1' }) } });
    expect(r.status).toBe(200);
    expect([...writesTo(PT), ...writesTo(PPI), ...writesTo(PLANS), ...writesTo(SB)]).toEqual([]);
    expect(messages()).toContain('Plan period already recorded');
  });

  it('G3: the period is closed by plan row id and period number, with the transaction id', async () => {
    await run(G, { rules: gBase({ periods_paid: 1 }) });
    const [upd] = writesTo(PPI);
    expect(upd.chain[0][1]).toMatchObject({ status: 'paid', stripe_invoice_id: 'in_plan_period_1', transaction_id: 'tx-period-1' });
    expect(filters(upd)).toEqual([['eq', 'subscription_id', 'plan-1'], ['eq', 'installment_number', 2]]);
  });

  it('G5: a booking-update error is logged and the period still counts (200, completed)', async () => {
    const r = await run(G, { rules: { ...gBase(), [`${SB}:update`]: dbError('booking upd') } });
    expect(r.status).toBe(200);
    expect(messages()).toContain('Plan period recorded but the booking still reads unpaid');
    expect(messages()).toContain('Plan period recorded');
    expect(claimRelease()).toEqual([expect.objectContaining({ status: 'completed' })]);
  });

  it('H7 and I4: a booking-update error is logged and the delivery completes', async () => {
    for (const [fixture, rules] of [['invoice-paid', hBase()], ['checkout-completed-invoice', i4Base()]] as const) {
      const r = await run(fixture, { rules: { ...rules, [`${SB}:update`]: dbError('upd') } });
      expect(r.status).toBe(200);
      expect(messages()).toContain('Failed to update booking payment status');
      expect(claimRelease()).toEqual([expect.objectContaining({ status: 'completed' })]);
    }
  });

  it('I4: paid and confirmed only while still pending', async () => {
    await run('checkout-completed-invoice', { rules: i4Base() });
    const [upd] = writesTo(SB);
    expect(Object.keys(upd.chain[0][1] as object)).toEqual(['payment_status', 'status', 'updated_at']);
    expect(upd.chain[0][1]).toMatchObject({ payment_status: 'paid', status: 'confirmed' });
    expect(filters(upd)).toEqual([['eq', 'id', 'bk-i4-1'], ['eq', 'status', 'pending']]);
  });

  it.each([
    ['count 0 → refusal logged', { data: null, error: null, count: 0 }, 'Connect checkout names a booking owned by a different business - no row updated'],
    ['count 1 → updated', { data: null, error: null, count: 1 }, 'Booking payment status updated'],
    ['count null → not read as a refusal', { data: null, error: null, count: null }, 'Booking payment status updated'],
    ['count absent → not read as a refusal', { data: null, error: null }, 'Booking payment status updated'],
    ['error → logged', { ...dbError('i5 upd'), count: null }, 'Failed to update booking payment status'],
  ] as const)('I5: %s', async (_c, answer, message) => {
    const r = await run('checkout-completed-booking', { rules: { [`${SB}:update`]: answer } });
    expect(r.status).toBe(200);
    expect(messages()).toContain(message);
    const [upd] = writesTo(SB);
    expect(upd.chain[0]).toEqual(['update', { payment_status: 'paid', updated_at: expect.any(String) }, { count: 'exact' }]);
  });

  /*
   * A-F3 (SA code review finding 3) changes this on purpose: a returned write
   * error used to be ignored, so a failed period close after the plan was
   * marked cancelled left the periods for the biller with no trace (F-3
   * again). Now the periods are closed FIRST, the plan marked after, and any
   * error throws: 500, claim released, Stripe redelivers to a plan still
   * active, which is classified again.
   */
  it('M3 returned error: 500, claim failed, and the plan is NOT marked', async () => {
    const r = await run('subscription-deleted', {
      rules: { ...mOwner(), [`${PPI}:update`]: dbError('m3') },
      patch: OWNER_CANCELLED,
    });
    expect(r.status).toBe(500);
    expect(claimRelease()).toEqual([expect.objectContaining({ status: 'failed' })]);
    expect(writesTo(PPI)).toHaveLength(1);
    expect(writesTo(PLANS)).toEqual([]);
  });

  it('M2 returned error after the close: 500, claim failed (redelivery closes again, idempotent, then marks)', async () => {
    const r = await run('subscription-deleted', {
      rules: { ...mOwner(), [`${PLANS}:update`]: dbError('m2') },
      patch: OWNER_CANCELLED,
    });
    expect(r.status).toBe(500);
    expect(claimRelease()).toEqual([expect.objectContaining({ status: 'failed' })]);
  });

  it('M2 returned error on an unclear end: 500, claim failed', async () => {
    const r = await run('subscription-deleted', { rules: { ...mBase(), [`${PLANS}:update`]: dbError('m2') } });
    expect(r.status).toBe(500);
    expect(claimRelease()).toEqual([expect.objectContaining({ status: 'failed' })]);
  });

  it('our own bound cannot be read: 500, nothing written', async () => {
    const r = await run('subscription-deleted', {
      rules: { ...mBase(), [`${PPI}:select`]: dbError('bound') },
      patch: OWNER_CANCELLED,
    });
    expect(r.status).toBe(500);
    expect([...writesTo(PPI), ...writesTo(PLANS)]).toEqual([]);
  });

  /* A-F3: a cancelled end also records why (the existing reason columns); M3 only when the owner cancelled. */
  it.each([
    ['cancelled', endRow({ periods_paid: 1 }), ['status', 'cancelled_at', 'cancel_reason', 'cancelled_by', 'updated_at'], 1],
    ['completed', endRow({ periods_paid: 3 }), ['status', 'completed_at', 'updated_at'], 0],
  ] as const)('M2: an ended plan is %s with its own timestamp; M3 only when cancelled', async (outcome, row, keys, m3) => {
    await run('subscription-deleted', {
      rules: { [`${PLANS}:select`]: ok(row), [`${PPI}:select`]: ok({ due_date: LAST_OPEN_DUE_LATER() }) },
      patch: OWNER_CANCELLED,
    });
    const [end] = writesTo(PLANS);
    expect(Object.keys(end.chain[0][1] as object)).toEqual(keys);
    expect((end.chain[0][1] as Record<string, unknown>).status).toBe(outcome);
    expect(filters(end)).toEqual([['eq', 'id', 'plan-1']]);
    expect(writesTo(PPI)).toHaveLength(m3);
  });
});

describe('QA CF-5 PR 4: tenant isolation', () => {
  it.each([
    ['G foreign plan', G, { rules: gBase({ user_id: 'owner-b' }) }],
    ['G unmapped account', G, { rules: gBase(), owners: {} }],
    ['H7 foreign invoice', 'invoice-paid', { rules: hBase({ user_id: 'owner-b' }) }],
    ['H7 unmapped account', 'invoice-paid', { rules: hBase(), owners: {} }],
    ['I4 foreign invoice', 'checkout-completed-invoice', { rules: i4Base({ user_id: 'owner-b' }) }],
    ['I4 unmapped account', 'checkout-completed-invoice', { rules: i4Base(), owners: {} }],
    ['I5 unmapped account', 'checkout-completed-booking', { owners: {} }],
    ['M foreign plan', 'subscription-deleted', { rules: mBase({ user_id: 'owner-b' }) }],
    ['M unmapped account', 'subscription-deleted', { rules: mBase(), owners: {} }],
  ] as const)('%s: no plan, period or booking row is written', async (_c, fixture, opts) => {
    const r = await run(fixture, opts as Run);
    expect(r.status).toBe(200);
    expect([...writesTo(PPI), ...writesTo(PLANS), ...writesTo(SB)]).toEqual([]);
    expect(claimRelease()).toEqual([expect.objectContaining({ status: 'completed' })]);
  });

  it('G5: the booking is marked paid only for the plan owner', async () => {
    await run(G, { rules: gBase() });
    const [upd] = writesTo(SB);
    expect(upd.chain[0][1]).toEqual({ payment_status: 'paid', updated_at: expect.any(String) });
    expect(filters(upd)).toEqual([['eq', 'id', 'bk-plan-1'], ['eq', 'user_id', 'owner-a']]);
  });

  it("I5: scoped to the SENDING account's owner, not to anything in the session", async () => {
    await run('checkout-completed-booking', {
      patch: (e) => {
        e.account = 'acct_foreign';
        e.data.object.metadata.owner_id = 'owner-a';
      },
      rules: { [`${SB}:update`]: { data: null, error: null, count: 0 } },
    });
    const [upd] = writesTo(SB);
    expect(filters(upd)).toEqual([['eq', 'id', 'bk-0001'], ['eq', 'user_id', 'owner-b']]);
  });

  it('H7: by booking id only, after the invoice owner check (FU-4, pre-existing and documented)', async () => {
    await run('invoice-paid', { rules: hBase() });
    const [upd] = writesTo(SB);
    expect(upd.chain[0][1]).toEqual({ payment_status: 'paid', updated_at: expect.any(String) });
    expect(filters(upd)).toEqual([['eq', 'id', 'bk-inv-1']]);
  });

  /*
   * A-F3 (owner decision 2026-12-13) changes this on purpose: F-3 filtered by
   * Stripe's subscription id against a column holding our plan row's uuid, so
   * it closed nothing. It now filters by OUR plan id, as `cancelPlan` does.
   */
  it('M3: scoped to the plan owner, and filtered by OUR plan id, never by Stripe\'s subscription id (A-F3)', async () => {
    await run('subscription-deleted', { rules: mOwner(), patch: OWNER_CANCELLED });
    const [m3] = writesTo(PPI);
    expect(m3.chain[0][1]).toEqual({ status: 'cancelled', next_retry_at: null, updated_at: expect.any(String) });
    expect(filters(m3)).toEqual([
      ['eq', 'user_id', 'owner-a'],
      ['eq', 'subscription_id', 'plan-1'],
      ['not', 'status', 'in', '(paid,cancelled)'],
    ]);
    expect(JSON.stringify(m3.chain)).not.toContain('sub_plan_1');
  });
});

describe('QA CF-5 PR 4: the plan-checkout hoist (PR4-D1) changes one log line and nothing else', () => {
  const PC: Fixture = 'checkout-completed-plan-foreign-links';

  it('an owner lookup that throws: 500, claim failed, no bind, and no "Could not bound" line', async () => {
    const r = await run(PC, { ownerError: new Error('connect read down') });
    expect(r.status).toBe(500);
    expect(r.body).toEqual(GENERIC_500);
    expect(claimRelease()).toEqual([{ status: 'failed', failure_message: 'connect read down' }]);
    expect(mockCalls).toEqual(['stripe.client', 'resolveAccountOwner']);
    expect(messages()).not.toContain(COULD_NOT_BOUND);
    expect(messages()).toContain('Webhook processing failed');
  });

  it.each([
    ['with an owner id', undefined],
    ['without an owner id', (e: FixtureEvent) => { delete e.data.object.metadata.owner_id; }],
  ] as const)('STRIPE_SECRET_KEY unset (%s): 500, claim failed, no lookup, no bind, no "Could not bound" line', async (_c, patch) => {
    const r = await run(PC, { noStripeKey: true, patch: patch as Patch | undefined });
    expect(r.status).toBe(500);
    expect(claimRelease()).toEqual([{ status: 'failed', failure_message: 'Neither apiKey nor config.authenticator provided' }]);
    expect(mockCalls).toEqual(['stripe.client']);
    expect(messages()).not.toContain(COULD_NOT_BOUND);
    expect(messages()).toContain('Webhook processing failed');
  });

  it('a bind that throws still goes through the catch: logged once, 500, claim failed', async () => {
    const r = await run(PC, { bindError: new Error('schedule refused') });
    expect(r.status).toBe(500);
    expect(claimRelease()).toEqual([{ status: 'failed', failure_message: 'schedule refused' }]);
    expect(mockCalls).toEqual(['stripe.client', 'resolveAccountOwner', 'bind']);
    expect(messages().filter((m) => m === COULD_NOT_BOUND)).toHaveLength(1);
  });

  it.each([
    ['not owned', (e: FixtureEvent) => { e.data.object.metadata.owner_id = 'owner-b'; }, ['stripe.client', 'resolveAccountOwner']],
    ['no owner id (no lookup)', (e: FixtureEvent) => { delete e.data.object.metadata.owner_id; }, ['stripe.client']],
    ['empty owner id (no lookup)', (e: FixtureEvent) => { e.data.object.metadata.owner_id = ''; }, ['stripe.client']],
  ] as const)('%s: refused, 200, no bind', async (_c, patch, calls) => {
    // The fixture's booking_id is removed so the later booking path (its own owner lookup) does not run.
    const r = await run(PC, { patch: (e) => { (patch as Patch)(e); delete e.data.object.metadata.booking_id; } });
    expect(r.status).toBe(200);
    expect(mockCalls).toEqual(calls);
    expect(messages()).toContain('Plan checkout names an owner this account does not own - refusing');
    expect(messages()).not.toContain(COULD_NOT_BOUND);
  });
});

/*
 * Money fix A-F3 (owner decision 2026-12-13): a card plan Stripe ended before
 * it was paid up. F-3 passed Stripe's `sub_` id to a column that holds our plan
 * row's uuid, so no period was ever closed and the hourly biller invoiced them
 * all. Now Stripe's `cancellation_details.reason` decides, and only what can be
 * proved is acted on. See `lib/payments/planEndedAtStripe.ts`.
 */
describe('A-F3: a plan Stripe ended early is closed, kept billing, or held for the owner', () => {
  const NOW = Math.floor(Date.now() / 1000);
  const ended = (details: Record<string, unknown>): Patch => (e) => {
    Object.assign(e.data.object, { ended_at: NOW, canceled_at: NOW, ...details });
  };

  it('cancelled in the Stripe dashboard before its bound: remaining periods closed by OUR plan id, as the in-app stop does', async () => {
    const r = await run('subscription-deleted', {
      rules: mOwner(),
      patch: ended({ cancellation_details: { reason: 'cancellation_requested' }, cancel_at: NOW + 30 * 86_400 }),
    });
    expect(r.status).toBe(200);
    const [m3] = writesTo(PPI);
    expect(m3.chain[0][1]).toEqual({ status: 'cancelled', next_retry_at: null, updated_at: expect.any(String) });
    expect(filters(m3)).toEqual([
      ['eq', 'user_id', 'owner-a'],
      ['eq', 'subscription_id', 'plan-1'],
      ['not', 'status', 'in', '(paid,cancelled)'],
    ]);
    const [end] = writesTo(PLANS);
    expect(end.chain[0][1]).toMatchObject({ status: 'cancelled', cancel_reason: 'stopped_in_stripe', cancelled_by: 'owner' });
  });

  it('early first payment, last charge failed at the natural end (SA finding 2): NOT closed, held for the owner', async () => {
    await run('subscription-deleted', {
      rules: { ...mBase(), [`${PPI}:select`]: ok({ due_date: new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10) }) },
      patch: ended({ cancellation_details: { reason: 'cancellation_requested' }, cancel_at: NOW + 5 * 86_400 }),
    });
    expect(writesTo(PPI)).toEqual([]);
    expect(writesTo(PLANS)[0].chain[0][1]).toMatchObject({ cancel_reason: 'ended_at_stripe_unclear' });
  });

  it('the period close runs BEFORE the plan is marked (SA finding 3)', async () => {
    await run('subscription-deleted', {
      rules: mOwner(),
      patch: ended({ cancellation_details: { reason: 'cancellation_requested' }, cancel_at: NOW + 30 * 86_400 }),
    });
    const order = nonClaimOps().filter((o) => WRITE_OPS.has(o.op)).map((o) => o.table);
    expect(order).toEqual([PPI, PLANS]);
  });

  it('the card gave up (payment_failed): nothing closed, the client still owes', async () => {
    await run('subscription-deleted', {
      rules: mBase(),
      patch: ended({ cancellation_details: { reason: 'payment_failed' }, cancel_at: NOW + 30 * 86_400 }),
    });
    expect(writesTo(PPI)).toEqual([]);
    expect((writesTo(PLANS)[0].chain[0][1] as Record<string, unknown>).cancel_reason).toBeUndefined();
  });

  it('it ran out at its own bound with periods unpaid: nothing closed, the client still owes', async () => {
    await run('subscription-deleted', {
      rules: mBase(),
      patch: ended({ cancellation_details: { reason: 'cancellation_requested' }, cancel_at: NOW }),
    });
    expect(writesTo(PPI)).toEqual([]);
  });

  it.each([
    ['no reason at all', {}],
    ['payment_disputed', { cancellation_details: { reason: 'payment_disputed' } }],
    ['a reason we do not know', { cancellation_details: { reason: 'canceled_by_retention_policy' } }],
    ['cancellation_requested with no bound to compare (schedule-bound plan)', { cancellation_details: { reason: 'cancellation_requested' } }],
  ] as const)('unclear (%s): neither closed nor billed; the plan is marked for the owner', async (_c, details) => {
    await run('subscription-deleted', { rules: mBase(), patch: ended(details) });
    expect(writesTo(PPI)).toEqual([]);
    const [end] = writesTo(PLANS);
    expect(end.chain[0][1]).toMatchObject({
      status: 'cancelled',
      cancel_reason: 'ended_at_stripe_unclear',
      cancelled_by: 'system',
    });
  });

  it('a plan paid in full is completed, whatever the reason (unchanged)', async () => {
    await run('subscription-deleted', {
      rules: mBase({ periods_paid: 3 }),
      patch: ended({ cancellation_details: { reason: 'cancellation_requested' }, cancel_at: NOW + 30 * 86_400 }),
    });
    expect(writesTo(PPI)).toEqual([]);
    expect(Object.keys(writesTo(PLANS)[0].chain[0][1] as object)).toEqual(['status', 'completed_at', 'updated_at']);
  });
});
