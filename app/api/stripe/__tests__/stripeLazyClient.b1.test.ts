/**
 * B-1: the legacy Stripe routes load, and answer, with no Stripe key set.
 * (create-portal joined the table in legacy Stripe slice 2, SA Q-2.)
 *
 * Production launches with no Stripe settings. These three routes used to build
 * a Stripe client at module scope, the SDK throws in its constructor without a
 * key, and `next build` loads route modules while collecting page data, so the
 * build died. The client is now created on first use, and a request that needs
 * Stripe without a key gets a handled 503 in the standard error format.
 *
 * The real `stripe` package is used on purpose (not mocked): the point is to
 * prove the SDK is never constructed at import. The key is refused before
 * construction, so nothing here reaches the network.
 */

import { NextRequest } from 'next/server';
import Stripe from 'stripe';

const USER = { id: '2f734ed5-3681-4049-880d-3de7b096bea3', email: 'owner@example.com' };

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

// Legacy Stripe slice 2: the routes take the session from `getUser()`, read on
// the caller's RLS client (`createAuthenticatedServerClient`) and write on the
// service-role singleton. Both clients resolve through the builder above.
jest.mock('@/lib/auth', () => ({
  getUser: async () => (await mockGetUser()).data.user,
}));
jest.mock('@/lib/supabaseServerAuth', () => ({
  createAuthenticatedServerClient: async () => ({ from: (table: string) => mockBuilder(table) }),
}));
jest.mock('@/lib/supabaseServer', () => ({
  supabaseServer: { from: (table: string) => mockBuilder(table) },
}));
// SA-2: ConfigRepository defaults to the BROWSER client; using it server side throws.
jest.mock('@/lib/supabaseClient', () => ({
  supabase: {
    from: () => {
      throw new Error('browser client used server-side');
    },
  },
}));

type Handler = (req: NextRequest) => Promise<Response>;

const ROUTES = [
  { path: 'cancel-subscription', method: 'POST', row: { stripe_subscription_id: 'sub_123', stripe_customer_id: 'cus_1' } },
  {
    path: 'reactivate-subscription',
    method: 'POST',
    row: { stripe_subscription_id: 'sub_123', stripe_customer_id: 'cus_1', cancel_at_period_end: true },
  },
  { path: 'invoices', method: 'GET', row: { stripe_customer_id: 'cus_1' } },
  // Slice 2 (SA Q-2): the portal route used to answer 500 with the raw
  // "STRIPE_SECRET_KEY ... is not set" text; it now fails like its siblings.
  { path: 'create-portal', method: 'POST', row: { stripe_customer_id: 'cus_1' } },
] as const;

/** Loads a route in a fresh module registry, so the import itself is under test. */
function loadRoute(path: string): Record<string, Handler> {
  let mod: Record<string, Handler> = {};
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- the import must run inside the test
    mod = require(`../${path}/route`);
  });
  return mod;
}

const originalKey = process.env.STRIPE_SECRET_KEY;

beforeEach(() => {
  delete process.env.STRIPE_SECRET_KEY;
  jest.clearAllMocks();
  mockGetUser.mockResolvedValue({ data: { user: USER }, error: null });
  for (const key of Object.keys(mockRows)) delete mockRows[key];
});

afterAll(() => {
  if (originalKey === undefined) delete process.env.STRIPE_SECRET_KEY;
  else process.env.STRIPE_SECRET_KEY = originalKey;
});

describe('B-1: legacy Stripe routes with no Stripe key', () => {
  // The premise: without this, a module-level client would be harmless and the
  // import tests below could not go red.
  it('the installed Stripe SDK throws in its constructor without a key', () => {
    expect(() => new Stripe(undefined as unknown as string)).toThrow();
  });

  it.each(ROUTES)('$path: the module loads with STRIPE_SECRET_KEY unset', ({ path, method }) => {
    const mod = loadRoute(path);
    expect(typeof mod[method]).toBe('function');
  });

  it.each(ROUTES)(
    '$path: a request that needs Stripe gets a handled 503, no crash, no internal details',
    async ({ path, method, row }) => {
      mockRows.user_subscriptions = row;
      const handler = loadRoute(path)[method];

      const res = await handler(new NextRequest(`http://localhost/api/stripe/${path}`, { method }));

      expect(res.status).toBe(503);
      const body = await res.json();
      expect(body).toEqual({ success: false, error: 'Billing is not available right now. Please try again later.' });
      expect(body).not.toHaveProperty('details');
      expect(mockLogError).toHaveBeenCalledWith(
        expect.objectContaining({ userId: USER.id }),
        expect.stringContaining('Stripe is not configured')
      );
      expect(mockAudit).not.toHaveBeenCalled();
    }
  );

  it('auth still comes first: an anonymous caller gets 401, not the billing message', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null });
    const res = await loadRoute('cancel-subscription').POST(
      new NextRequest('http://localhost/api/stripe/cancel-subscription', { method: 'POST' })
    );
    expect(res.status).toBe(401);
  });

  it('a user with no Stripe customer still gets an empty invoice list, not a 503', async () => {
    const res = await loadRoute('invoices').GET(new NextRequest('http://localhost/api/stripe/invoices'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ invoices: [], has_more: false });
  });
});
