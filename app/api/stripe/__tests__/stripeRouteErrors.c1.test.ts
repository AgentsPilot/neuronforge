/**
 * C-1: a Stripe failure in the legacy billing routes never reaches the client.
 *
 * The general `catch` in cancel-subscription, reactivate-subscription and
 * invoices used to return `error.message`, and the billing settings page shows
 * `error` to the user in an alert. A thrown Stripe error can carry request ids,
 * account ids or other internals, so outside development the body carries only
 * the fixed fallback text, with no `details`.
 */

import { NextRequest } from 'next/server';

const USER = { id: '2f734ed5-3681-4049-880d-3de7b096bea3', email: 'owner@example.com' };
const SECRET_MESSAGE = 'No such subscription: sub_internal_123; request req_internal_456';

const mockLogError = jest.fn();
jest.mock('@/lib/logger', () => {
  const make = (): Record<string, unknown> => {
    const logger: Record<string, unknown> = {
      info: jest.fn(),
      warn: jest.fn(),
      error: (...a: unknown[]) => mockLogError(...a),
      debug: jest.fn(),
    };
    logger.child = () => logger;
    return logger;
  };
  return { createLogger: () => make() };
});

jest.mock('next/headers', () => ({ cookies: () => ({ get: () => undefined }) }));

const mockAudit = jest.fn();
jest.mock('@/lib/services/AuditTrailService', () => ({
  AuditTrail: { log: (...a: unknown[]) => mockAudit(...a) },
}));

// A PostgREST builder: any chain, resolving to the row configured for its table.
const mockRows: Record<string, unknown> = {};
function mockBuilder(table: string): unknown {
  const result = { data: mockRows[table] ?? null, error: null };
  return new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === 'then') return (resolve: (v: unknown) => void) => resolve(result);
        if (prop === 'single') return () => Promise.resolve(result);
        return () => mockBuilder(table);
      },
    }
  );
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

// Every Stripe call the three routes make fails with an internal-looking message.
const mockStripeFailure = jest.fn();
jest.mock('stripe', () =>
  jest.fn().mockImplementation(() => ({
    subscriptions: { update: () => mockStripeFailure(), retrieve: () => mockStripeFailure() },
    invoices: { list: () => mockStripeFailure() },
  }))
);

// The SDK is mocked, so this placeholder only gets past the getter's key check.
process.env.STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || 'sk_test_jest-not-a-real-key';

import { POST as cancelPOST } from '../cancel-subscription/route';
import { POST as reactivatePOST } from '../reactivate-subscription/route';
import { GET as invoicesGET } from '../invoices/route';

type Handler = (req: NextRequest) => Promise<Response>;

const CASES: ReadonlyArray<[string, Handler, string, string, Record<string, unknown>]> = [
  [
    'cancel-subscription',
    cancelPOST,
    'POST',
    'Failed to cancel subscription',
    { stripe_subscription_id: 'sub_123', stripe_customer_id: 'cus_1' },
  ],
  [
    'reactivate-subscription',
    reactivatePOST,
    'POST',
    'Failed to reactivate subscription',
    { stripe_subscription_id: 'sub_123', stripe_customer_id: 'cus_1', cancel_at_period_end: true },
  ],
  ['invoices', invoicesGET, 'GET', 'Failed to fetch invoices', { stripe_customer_id: 'cus_1' }],
];

beforeEach(() => {
  jest.clearAllMocks();
  mockGetUser.mockResolvedValue({ data: { user: USER }, error: null });
  mockStripeFailure.mockRejectedValue(new Error(SECRET_MESSAGE));
  for (const key of Object.keys(mockRows)) delete mockRows[key];
});

describe('C-1: a thrown Stripe error never reaches the client outside development', () => {
  it('runs outside development (the premise)', () => {
    expect(process.env.NODE_ENV).not.toBe('development');
  });

  it.each(CASES)('%s: 500 with the fixed fallback, no details, no thrown message', async (path, handler, method, fallback, row) => {
    mockRows.user_subscriptions = row;

    const res = await handler(new NextRequest(`http://localhost/api/stripe/${path}`, { method }));

    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain(SECRET_MESSAGE);
    expect(text).not.toContain('sub_internal_123');
    const body = JSON.parse(text);
    expect(body).toEqual({ success: false, error: fallback });
    expect(body).not.toHaveProperty('details');
    // The full error still goes to the server log.
    expect(mockLogError).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.objectContaining({ message: SECRET_MESSAGE }) }),
      expect.any(String)
    );
    expect(mockAudit).not.toHaveBeenCalled();
  });
});
