/**
 * The Stripe routes still write their audit entries after Layer 3 step 0 (Q-1).
 *
 * They used to POST to /api/audit/log over HTTP with an `x-user-id` header. That
 * route now needs a session, which a server-to-server fetch does not carry, so
 * the entries would silently have stopped. They are now written in-process,
 * under the session user, with the same action, entity, details and (through
 * EVENT_METADATA) the same severity and flags.
 */

import { NextRequest } from 'next/server';

const USER = { id: '2f734ed5-3681-4049-880d-3de7b096bea3', email: 'owner@example.com' };

const mockLog = jest.fn();
jest.mock('@/lib/services/AuditTrailService', () => ({
  AuditTrail: { log: (...args: unknown[]) => mockLog(...args) },
}));

const mockLogError = jest.fn();
const mockLogWarn = jest.fn();
jest.mock('@/lib/logger', () => {
  const make = (): Record<string, unknown> => {
    const logger: Record<string, unknown> = {
      info: jest.fn(),
      warn: (...a: unknown[]) => mockLogWarn(...a),
      error: (...a: unknown[]) => mockLogError(...a),
      debug: jest.fn(),
    };
    logger.child = () => logger;
    return logger;
  };
  return { createLogger: () => make() };
});

jest.mock('next/headers', () => ({ cookies: () => ({ get: () => undefined }) }));

// A PostgREST builder: any chain, resolving to the row configured for its
// table. Each chain is logged (which client, every call and its arguments), so
// slice 2 can assert the client, columns, payload and filters. A chain that
// calls `.update(` is a write: it resolves to `data: null` and its own error.
// Errors and throws are keyed `<table>.<select|update>`.
type MockCall = { client: string; table: string; ops: Array<[string, ...unknown[]]> };
const mockCalls: MockCall[] = [];
const mockRows: Record<string, unknown> = {};
const mockErrors: Record<string, unknown> = {};
const mockThrows: Record<string, Error> = {};
function mockBuilder(table: string, client = 'legacy'): unknown {
  const call: MockCall = { client, table, ops: [] };
  mockCalls.push(call);
  const kind = () => (call.ops.some(([op]) => op === 'update') ? 'update' : 'select');
  const result = () => ({
    data: kind() === 'update' ? null : mockRows[table] ?? null,
    error: mockErrors[`${table}.${kind()}`] ?? null,
  });
  const proxy: unknown = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === 'then') {
          return (resolve: (v: unknown) => void, reject: (e: unknown) => void) =>
            Promise.resolve(result()).then(resolve, reject);
        }
        return (...args: unknown[]) => {
          const op = String(prop);
          const thrown = mockThrows[`${table}.${op}`];
          if (thrown) throw thrown;
          call.ops.push([op, ...args]);
          if (op === 'single' || op === 'maybeSingle') return Promise.resolve(result());
          return proxy;
        };
      },
    }
  );
  return proxy;
}

const mockGetUser = jest.fn();
jest.mock('@supabase/ssr', () => ({
  createServerClient: () => ({
    auth: { getUser: () => mockGetUser() },
    from: (table: string) => mockBuilder(table),
  }),
}));
jest.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ from: (table: string) => mockBuilder(table) }),
}));

// Slice 2: the four billing routes take the session from `getUser()`, read on
// the caller's RLS client and write on the service-role singleton. The same
// `mockGetUser` drives both these and the untouched create-checkout.
jest.mock('@/lib/auth', () => ({
  getUser: async () => (await mockGetUser()).data.user,
}));
jest.mock('@/lib/supabaseServerAuth', () => ({
  createAuthenticatedServerClient: async () => ({ from: (table: string) => mockBuilder(table, 'rls') }),
}));
jest.mock('@/lib/supabaseServer', () => ({
  supabaseServer: { from: (table: string) => mockBuilder(table, 'service') },
}));
// SA-2: ConfigRepository defaults to the BROWSER client. Any use of it server
// side is recorded and throws, so a default-constructed repository fails.
const mockBrowserClientUses: string[] = [];
jest.mock('@/lib/supabaseClient', () => ({
  supabase: {
    from: (table: string) => {
      mockBrowserClientUses.push(table);
      throw new Error('browser client used server-side');
    },
  },
}));

// The cancel and reactivate routes take their client from the lazy getter,
// which refuses before it constructs anything when the key is unset (B-1). The
// SDK is mocked below, so this placeholder never reaches Stripe.
process.env.STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || 'sk_test_jest-not-a-real-key';

const mockSubscriptionUpdate = jest.fn();
const mockInvoicesList = jest.fn();
jest.mock('stripe', () =>
  jest.fn().mockImplementation(() => ({
    subscriptions: { update: (...a: unknown[]) => mockSubscriptionUpdate(...a) },
    invoices: { list: (...a: unknown[]) => mockInvoicesList(...a) },
  }))
);

const mockStripeService = {
  createPortalSession: jest.fn(),
  createCustomCreditSubscription: jest.fn(),
  createBoostPackCheckout: jest.fn(),
};
jest.mock('@/lib/stripe/StripeService', () => ({ getStripeService: () => mockStripeService }));

import { getEventMetadata } from '@/lib/audit/events';
import { POST as cancelPOST } from '../cancel-subscription/route';
import { POST as reactivatePOST } from '../reactivate-subscription/route';
import { POST as portalPOST } from '../create-portal/route';
import { POST as checkoutPOST } from '../create-checkout/route';
import { GET as invoicesGET } from '../invoices/route';

function req(url: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  });
}

const fetchSpy = jest.spyOn(global, 'fetch');

beforeEach(() => {
  mockLog.mockReset();
  mockLog.mockResolvedValue(undefined);
  mockGetUser.mockReset();
  mockGetUser.mockResolvedValue({ data: { user: USER }, error: null });
  fetchSpy.mockReset();
  mockSubscriptionUpdate.mockReset();
  // Stripe at 2025-10-29.clover: the billing period lives on the subscription item.
  mockSubscriptionUpdate.mockResolvedValue({ id: 'sub_123', items: { data: [{ current_period_end: 1790000000 }] } });
  mockStripeService.createPortalSession.mockResolvedValue({ id: 'bps_1', url: 'https://billing.stripe.test/x' });
  mockStripeService.createCustomCreditSubscription.mockResolvedValue({ id: 'cs_1', client_secret: 'secret_1' });
  mockStripeService.createBoostPackCheckout.mockResolvedValue({ id: 'cs_2', client_secret: 'secret_2' });
  for (const key of Object.keys(mockRows)) delete mockRows[key];
  for (const key of Object.keys(mockErrors)) delete mockErrors[key];
  for (const key of Object.keys(mockThrows)) delete mockThrows[key];
  mockCalls.length = 0;
  mockBrowserClientUses.length = 0;
  mockLogError.mockReset();
  mockLogWarn.mockReset();
  mockInvoicesList.mockReset();
  mockInvoicesList.mockResolvedValue({ data: [], has_more: false });
});

afterAll(() => fetchSpy.mockRestore());

/** The one audit entry the route wrote, and proof it went in-process. */
function onlyEntry() {
  expect(mockLog).toHaveBeenCalledTimes(1);
  const calledAuditRoute = fetchSpy.mock.calls.some(([url]) => String(url).includes('/api/audit/log'));
  expect(calledAuditRoute).toBe(false);
  return mockLog.mock.calls[0][0] as Record<string, unknown>;
}

/** Severity and flags stored come from metadata: assert they are what the route sent before. */
function expectStored(action: string, severity: string, flags: string[]) {
  expect(getEventMetadata(action).severity).toBe(severity);
  expect(getEventMetadata(action).complianceFlags).toEqual(flags);
}

describe('Stripe routes keep writing their audit entries (Q-1)', () => {
  it('cancel-subscription → SUBSCRIPTION_CANCELED under the session user', async () => {
    mockRows.user_subscriptions = { stripe_subscription_id: 'sub_123', stripe_customer_id: 'cus_1' };
    const res = await cancelPOST(req('http://localhost/api/stripe/cancel-subscription'));
    expect(res.status).toBe(200);
    const entry = onlyEntry();
    expect(entry).toMatchObject({
      action: 'SUBSCRIPTION_CANCELED',
      entityType: 'subscription',
      entityId: 'sub_123',
      userId: USER.id,
      resourceName: 'Subscription Cancellation',
      details: expect.objectContaining({ subscription_id: 'sub_123', cancel_at_period_end: true }),
    });
    expect(entry).not.toHaveProperty('request');
    expectStored('SUBSCRIPTION_CANCELED', 'info', ['SOC2', 'FINANCIAL']);
  });

  it('reactivate-subscription → SUBSCRIPTION_REACTIVATED under the session user', async () => {
    mockRows.user_subscriptions = { stripe_subscription_id: 'sub_123', stripe_customer_id: 'cus_1', cancel_at_period_end: true };
    const res = await reactivatePOST(req('http://localhost/api/stripe/reactivate-subscription'));
    expect(res.status).toBe(200);
    expect(onlyEntry()).toMatchObject({ action: 'SUBSCRIPTION_REACTIVATED', entityType: 'subscription', entityId: 'sub_123', userId: USER.id });
    expectStored('SUBSCRIPTION_REACTIVATED', 'info', ['SOC2', 'FINANCIAL']);
  });

  // The period end is read from subscription.items.data[0] (Basil moved it off
  // the Subscription object), into both the response and the audit details.
  it.each([
    ['cancel-subscription', cancelPOST, { cancel_at_period_end: false }],
    ['reactivate-subscription', reactivatePOST, { cancel_at_period_end: true }],
  ] as const)('%s reads current_period_end from the first subscription item', async (path, handler, extra) => {
    mockRows.user_subscriptions = { stripe_subscription_id: 'sub_123', stripe_customer_id: 'cus_1', ...extra };
    const res = await handler(req(`http://localhost/api/stripe/${path}`));
    expect(res.status).toBe(200);
    expect((await res.json()).current_period_end).toBe(1790000000);
    expect(onlyEntry().details).toMatchObject({ current_period_end: 1790000000 });
  });

  it.each([
    ['cancel-subscription', cancelPOST, { cancel_at_period_end: false }],
    ['reactivate-subscription', reactivatePOST, { cancel_at_period_end: true }],
  ] as const)('%s returns current_period_end null when the subscription has no items', async (path, handler, extra) => {
    mockSubscriptionUpdate.mockResolvedValue({ id: 'sub_123', items: { data: [] } });
    mockRows.user_subscriptions = { stripe_subscription_id: 'sub_123', stripe_customer_id: 'cus_1', ...extra };
    const res = await handler(req(`http://localhost/api/stripe/${path}`));
    expect(res.status).toBe(200);
    expect((await res.json()).current_period_end).toBeNull();
    expect(onlyEntry().details).toMatchObject({ current_period_end: null });
  });

  it('create-portal → CUSTOMER_PORTAL_ACCESSED under the session user', async () => {
    mockRows.user_subscriptions = { stripe_customer_id: 'cus_1' };
    const res = await portalPOST(req('http://localhost/api/stripe/create-portal'));
    expect(res.status).toBe(200);
    expect(onlyEntry()).toMatchObject({ action: 'CUSTOMER_PORTAL_ACCESSED', entityType: 'subscription', entityId: 'cus_1', userId: USER.id });
    expectStored('CUSTOMER_PORTAL_ACCESSED', 'info', ['SOC2']);
  });

  it("create-portal returns the owner to the resolver's address, never the caller's Origin header (PROD-1c, A-2 R-b)", async () => {
    mockRows.user_subscriptions = { stripe_customer_id: 'cus_1' };
    const original = process.env.NEXT_PUBLIC_APP_URL;
    process.env.NEXT_PUBLIC_APP_URL = 'https://staging.example.test';
    try {
      const request = new NextRequest('http://localhost/api/stripe/create-portal', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://elsewhere.example.test' },
      });
      await portalPOST(request);
      expect(mockStripeService.createPortalSession).toHaveBeenCalledWith(
        'cus_1',
        'https://staging.example.test/settings?tab=billing'
      );
    } finally {
      if (original === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
      else process.env.NEXT_PUBLIC_APP_URL = original;
    }
  });

  // Plan payments P-1 (PF-12): credit subscriptions are no longer sold. No
  // checkout is initiated, so no SUBSCRIPTION_CHECKOUT_INITIATED entry is
  // written, and Stripe is never called. The event stays registered for the
  // entries already in the trail.
  it('create-checkout (custom credits) → 410, no audit entry, no Stripe call', async () => {
    const res = await checkoutPOST(req('http://localhost/api/stripe/create-checkout', { purchaseType: 'custom_credits', pilotCredits: 5000 }));
    expect(res.status).toBe(410);
    expect(mockLog).not.toHaveBeenCalled();
    expect(mockStripeService.createCustomCreditSubscription).not.toHaveBeenCalled();
    expectStored('SUBSCRIPTION_CHECKOUT_INITIATED', 'info', ['SOC2', 'FINANCIAL']);
  });

  // Plan payments P-10 (Credits Boost FR-40): the AgentsPilot boost purchase is
  // switched off. No checkout is initiated, so no BOOST_PACK_CHECKOUT_INITIATED
  // entry is written. The event stays registered for the entries already in the
  // trail, as SUBSCRIPTION_CHECKOUT_INITIATED does.
  it('create-checkout (boost pack) → 410, no audit entry, no Stripe call', async () => {
    const res = await checkoutPOST(req('http://localhost/api/stripe/create-checkout', { purchaseType: 'boost_pack', boostPackId: 'bp_1' }));
    expect(res.status).toBe(410);
    expect(mockLog).not.toHaveBeenCalled();
    expect(mockStripeService.createBoostPackCheckout).not.toHaveBeenCalled();
    expectStored('BOOST_PACK_CHECKOUT_INITIATED', 'info', ['SOC2', 'FINANCIAL']);
  });

  it('a failing audit write does not fail the payment action', async () => {
    mockLog.mockRejectedValue(new Error('queue broken'));
    mockRows.user_subscriptions = { stripe_customer_id: 'cus_1' };
    const res = await portalPOST(req('http://localhost/api/stripe/create-portal'));
    expect(res.status).toBe(200);
  });

  it('writes no entry when the caller is not signed in', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null });
    const res = await portalPOST(req('http://localhost/api/stripe/create-portal'));
    expect(res.status).toBe(401);
    expect(mockLog).not.toHaveBeenCalled();
  });
});

// ── Legacy Stripe slice 2: the four billing routes on repositories ───────────
//
// T-1 to T-8 of the slice 2 workplan. T-9 (create-portal's error text and its
// missing-key 503) lives in the C-1 and B-1 files with its siblings.

const INVOICE = {
  id: 'in_1',
  number: 'N-0001',
  created: 1790000000,
  amount_paid: 500, // $5
  amount_due: 500,
  currency: 'usd',
  status: 'paid',
  hosted_invoice_url: 'https://invoice.stripe.test/i/1',
  invoice_pdf: 'https://invoice.stripe.test/p/1',
  lines: { data: [{ description: 'Pro plan' }] },
  period_start: 1789000000,
  period_end: 1790000000,
  metadata: {},
};

const SUB_ROW = { stripe_subscription_id: 'sub_123', stripe_customer_id: 'cus_1', cancel_at_period_end: false };
const CANCELING_ROW = { ...SUB_ROW, cancel_at_period_end: true };

type RouteCase = {
  name: string;
  run: (query?: string) => Promise<Response>;
  row: Record<string, unknown>;
  fallback: string;
};

const ROUTE_CASES: RouteCase[] = [
  {
    name: 'cancel-subscription',
    run: () => cancelPOST(req('http://localhost/api/stripe/cancel-subscription')),
    row: SUB_ROW,
    fallback: 'Failed to cancel subscription',
  },
  {
    name: 'reactivate-subscription',
    run: () => reactivatePOST(req('http://localhost/api/stripe/reactivate-subscription')),
    row: CANCELING_ROW,
    fallback: 'Failed to reactivate subscription',
  },
  {
    name: 'invoices',
    run: (query = '') => invoicesGET(new NextRequest(`http://localhost/api/stripe/invoices${query}`)),
    row: SUB_ROW,
    fallback: 'Failed to fetch invoices',
  },
  {
    name: 'create-portal',
    run: () => portalPOST(req('http://localhost/api/stripe/create-portal')),
    row: SUB_ROW,
    fallback: 'Failed to create portal session',
  },
];

const byName = (name: string) => ROUTE_CASES.find((c) => c.name === name)!;
const callsOn = (client: string, table = 'user_subscriptions') =>
  mockCalls.filter((c) => c.client === client && c.table === table);
const opArgs = (call: MockCall, op: string) => call.ops.find(([o]) => o === op)?.slice(1);
const stripeCalls = () =>
  mockSubscriptionUpdate.mock.calls.length +
  mockInvoicesList.mock.calls.length +
  mockStripeService.createPortalSession.mock.calls.length;

describe('Legacy Stripe slice 2: billing routes on repositories', () => {
  beforeEach(() => {
    mockStripeService.createPortalSession.mockClear();
  });

  // SA-2: a default-constructed ConfigRepository would reach the browser client.
  afterEach(() => {
    expect(mockBrowserClientUses).toEqual([]);
  });

  describe('T-1: happy path', () => {
    it('cancel-subscription → 200 with today’s body', async () => {
      mockRows.user_subscriptions = SUB_ROW;
      const res = await byName('cancel-subscription').run();
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        success: true,
        message: 'Subscription canceled successfully. You will retain access until the end of your billing period.',
        current_period_end: 1790000000,
      });
      expect(mockSubscriptionUpdate).toHaveBeenCalledWith('sub_123', { cancel_at_period_end: true });
    });

    it('reactivate-subscription → 200 with today’s body', async () => {
      mockRows.user_subscriptions = CANCELING_ROW;
      const res = await byName('reactivate-subscription').run();
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        success: true,
        message: 'Subscription reactivated successfully. Billing will continue as normal.',
        current_period_end: 1790000000,
      });
      expect(mockSubscriptionUpdate).toHaveBeenCalledWith('sub_123', { cancel_at_period_end: false });
    });

    it('invoices → 200 with the formatted list, priced at the admin-set credit cost', async () => {
      mockRows.user_subscriptions = SUB_ROW;
      mockRows.ais_system_config = [{ config_key: 'pilot_credit_cost_usd', config_value: '0.001' }];
      mockInvoicesList.mockResolvedValue({ data: [INVOICE], has_more: true });
      const res = await byName('invoices').run();
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body).toEqual({
        invoices: [
          {
            id: 'in_1',
            number: 'N-0001',
            created: 1790000000,
            amount_paid: 500,
            amount_due: 500,
            currency: 'usd',
            status: 'paid',
            hosted_invoice_url: 'https://invoice.stripe.test/i/1',
            invoice_pdf: 'https://invoice.stripe.test/p/1',
            description: 'Pro plan',
            period_start: 1789000000,
            period_end: 1790000000,
            metadata: {},
            pilot_credits: 5000,
          },
        ],
        has_more: true,
        last_invoice_id: 'in_1',
      });
      expect(mockInvoicesList).toHaveBeenCalledWith({ customer: 'cus_1', limit: 10, starting_after: undefined });
    });

    it('create-portal → 200 { url }', async () => {
      mockRows.user_subscriptions = SUB_ROW;
      const res = await byName('create-portal').run();
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ url: 'https://billing.stripe.test/x' });
    });
  });

  describe.each(ROUTE_CASES)('$name', ({ name, run, row, fallback }) => {
    it('T-2: 401 without a session, no repository call, no audit', async () => {
      mockGetUser.mockResolvedValue({ data: { user: null }, error: null });
      mockRows.user_subscriptions = row;
      const res = await run();
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ success: false, error: 'Unauthorized' });
      expect(mockCalls).toEqual([]);
      expect(stripeCalls()).toBe(0);
      expect(mockLog).not.toHaveBeenCalled();
    });

    it('T-4 (D-4): a failed subscription read is a 500, no Stripe call, no audit, no details', async () => {
      mockRows.user_subscriptions = row;
      mockErrors['user_subscriptions.select'] = { code: '57014', message: 'canceling statement due to statement timeout' };
      const res = await run();
      expect(res.status).toBe(500);
      const body = await res.json();
      expect(body).toEqual({ success: false, error: fallback });
      expect(body).not.toHaveProperty('details');
      expect(stripeCalls()).toBe(0);
      expect(mockLog).not.toHaveBeenCalled();
      expect(mockLogError).toHaveBeenCalledWith(
        expect.objectContaining({ userId: USER.id }),
        expect.stringContaining('subscription read failed')
      );
    });

    it('T-5: the read runs on the caller’s RLS client, scoped to the session user only', async () => {
      mockRows.user_subscriptions = row;
      await run();
      const reads = callsOn('rls').filter((c) => !opArgs(c, 'update'));
      expect(reads).toHaveLength(1);
      expect(opArgs(reads[0], 'select')).toEqual(['stripe_subscription_id, stripe_customer_id, cancel_at_period_end']);
      expect(reads[0].ops.filter(([op]) => op === 'eq')).toEqual([['eq', 'user_id', USER.id]]);
      expect(reads[0].ops.some(([op]) => op === 'maybeSingle')).toBe(true);
      // Nothing on the legacy hand-rolled clients any more.
      expect(mockCalls.filter((c) => c.client === 'legacy')).toEqual([]);
      // The service role is only ever used for the two writes.
      const service = mockCalls.filter((c) => c.client === 'service');
      if (name === 'invoices' || name === 'create-portal') {
        expect(service).toEqual([]);
      } else {
        expect(service).toHaveLength(1);
        expect(opArgs(service[0], 'update')).toBeDefined();
      }
    });
  });

  describe('T-3: no subscription row', () => {
    it.each([
      ['cancel-subscription', 'No active subscription found'],
      ['reactivate-subscription', 'No subscription found'],
      ['create-portal', 'No active subscription found'],
    ])('%s → 404 with today’s text', async (name, text) => {
      const res = await byName(name).run();
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ success: false, error: text });
      expect(stripeCalls()).toBe(0);
      expect(mockLog).not.toHaveBeenCalled();
    });

    it('invoices → 200 empty list, Stripe never called', async () => {
      const res = await byName('invoices').run();
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ invoices: [], has_more: false });
      expect(mockInvoicesList).not.toHaveBeenCalled();
    });
  });

  describe('T-5: the writes run on the service role, with the exact payload', () => {
    it.each([
      ['cancel-subscription', SUB_ROW, ['cancel_at_period_end', 'updated_at'], { cancel_at_period_end: true }],
      [
        'reactivate-subscription',
        CANCELING_ROW,
        ['cancel_at_period_end', 'canceled_at', 'updated_at'],
        { cancel_at_period_end: false, canceled_at: null },
      ],
    ] as const)('%s', async (name, row, keys, fixed) => {
      mockRows.user_subscriptions = row;
      const res = await byName(name).run();
      expect(res.status).toBe(200);
      const writes = callsOn('service');
      expect(writes).toHaveLength(1);
      const payload = opArgs(writes[0], 'update')![0] as Record<string, unknown>;
      expect(Object.keys(payload)).toEqual(keys);
      expect(payload).toMatchObject(fixed);
      expect(writes[0].ops.map(([op]) => op)).toEqual(['update', 'eq']); // no RETURNING
      expect(opArgs(writes[0], 'eq')).toEqual(['user_id', USER.id]);
      // No write ever runs on the caller's client (S-6 revoked UPDATE there).
      expect(callsOn('rls').some((c) => opArgs(c, 'update'))).toBe(false);
    });
  });

  describe('T-6 (D-3): invoices query validation', () => {
    it.each([
      ['limit 0', '?limit=0'],
      ['limit 101', '?limit=101'],
      ['limit abc', '?limit=abc'],
      ['limit 1.5', '?limit=1.5'],
      ['starting_after not an invoice id', '?starting_after=not-an-invoice'],
      ['starting_after with punctuation', '?starting_after=in_1%27%3B--'],
      ['starting_after over 255 characters', `?starting_after=in_${'a'.repeat(260)}`],
    ])('%s → 400, before any read or Stripe call', async (_label, query) => {
      mockRows.user_subscriptions = SUB_ROW;
      const res = await byName('invoices').run(query);
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body).toEqual({ success: false, error: 'Invalid request' });
      expect(mockCalls).toEqual([]);
      expect(mockInvoicesList).not.toHaveBeenCalled();
    });

    it('an empty parameter counts as absent: `limit=&starting_after=` still means 10, from the start', async () => {
      mockRows.user_subscriptions = SUB_ROW;
      const res = await byName('invoices').run('?limit=&starting_after=');
      expect(res.status).toBe(200);
      expect(mockInvoicesList).toHaveBeenCalledWith({ customer: 'cus_1', limit: 10, starting_after: undefined });
    });

    it('valid values pass through', async () => {
      mockRows.user_subscriptions = SUB_ROW;
      const res = await byName('invoices').run('?limit=100&starting_after=in_1AbC');
      expect(res.status).toBe(200);
      expect(mockInvoicesList).toHaveBeenCalledWith({ customer: 'cus_1', limit: 100, starting_after: 'in_1AbC' });
    });
  });

  describe('T-7 (D-1): invoices credit figure', () => {
    beforeEach(() => {
      mockRows.user_subscriptions = SUB_ROW;
      mockInvoicesList.mockResolvedValue({ data: [INVOICE], has_more: false });
    });

    async function credits(): Promise<unknown> {
      const res = await byName('invoices').run();
      expect(res.status).toBe(200);
      return (await res.json()).invoices[0].pilot_credits;
    }

    it('reads the two keys from ais_system_config as key/value rows, on the caller’s client', async () => {
      mockRows.ais_system_config = [{ config_key: 'pilot_credit_cost_usd', config_value: '0.001' }];
      expect(await credits()).toBe(5000);
      const configCalls = mockCalls.filter((c) => c.table === 'ais_system_config');
      expect(configCalls).toHaveLength(1);
      expect(configCalls[0].client).toBe('rls');
      expect(opArgs(configCalls[0], 'select')).toEqual(['config_key, config_value']);
      expect(opArgs(configCalls[0], 'in')).toEqual(['config_key', ['pilot_credit_cost_usd', 'tokens_per_pilot_credit']]);
    });

    it('no config row keeps the default price (500 cents → 10416 credits)', async () => {
      expect(await credits()).toBe(10416);
    });

    it('a config read error keeps the defaults, logs a warning and still answers 200', async () => {
      mockErrors['ais_system_config.select'] = { code: '42501', message: 'permission denied' };
      expect(await credits()).toBe(10416);
      expect(mockLogWarn).toHaveBeenCalledWith(
        expect.objectContaining({ userId: USER.id }),
        expect.stringContaining('pricing config read failed')
      );
    });

    it.each([['0'], ['-1'], ['abc']])('a price of %p gives pilot_credits: null, never a division by it', async (price) => {
      mockRows.ais_system_config = [{ config_key: 'pilot_credit_cost_usd', config_value: price }];
      expect(await credits()).toBeNull();
    });
  });

  describe('T-8: unchanged edge cases', () => {
    it('reactivate → 400 when the subscription is not set to cancel, no Stripe call', async () => {
      mockRows.user_subscriptions = SUB_ROW;
      const res = await byName('reactivate-subscription').run();
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ success: false, error: 'Subscription is not set to cancel' });
      expect(mockSubscriptionUpdate).not.toHaveBeenCalled();
    });

    it.each([
      ['cancel-subscription', SUB_ROW, 'Subscription cancel: database update failed'],
      ['reactivate-subscription', CANCELING_ROW, 'Subscription reactivate: database update failed'],
    ])('%s: a failed DB update after Stripe succeeded still answers 200 and logs (SA Q-6)', async (name, row, message) => {
      mockRows.user_subscriptions = row;
      mockErrors['user_subscriptions.update'] = { code: '42501', message: 'permission denied' };
      const res = await byName(name).run();
      expect(res.status).toBe(200);
      expect((await res.json()).success).toBe(true);
      expect(mockLogError).toHaveBeenCalledWith(expect.objectContaining({ userId: USER.id }), message);
      expect(mockLog).toHaveBeenCalledTimes(1);
    });

    // SA-5: a THROWN update used to reach the route's outer catch (500). The
    // repository now catches it, so it is the same 200 + error log as above.
    it.each([
      ['cancel-subscription', SUB_ROW, 'Subscription cancel: database update failed'],
      ['reactivate-subscription', CANCELING_ROW, 'Subscription reactivate: database update failed'],
    ])('%s: a thrown DB update now answers 200 and logs (behaviour change, SA-5)', async (name, row, message) => {
      mockRows.user_subscriptions = row;
      mockThrows['user_subscriptions.update'] = new Error('socket hang up');
      const res = await byName(name).run();
      expect(res.status).toBe(200);
      expect(mockLogError).toHaveBeenCalledWith(expect.objectContaining({ userId: USER.id }), message);
    });
  });
});
