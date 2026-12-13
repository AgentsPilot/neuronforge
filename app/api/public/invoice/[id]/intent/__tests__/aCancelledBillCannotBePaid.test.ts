/**
 * A bill the owner cancelled cannot be paid from its link (money audit
 * 2026-12-11, #3).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The older `pay` route refuses `cancelled`. This route, which the portal's
 * card form calls, refused only paid and refunded. So a cancelled bill with no
 * Stripe id was RAISED at Stripe on the spot, and a cancelled bill whose
 * Stripe invoice had been voided was raised AGAIN by the void re-raise below
 * it: in both cases the client got a card form for money they do not owe.
 *
 * Only `cancelled` is a new refusal (SA point 3): a `draft` row can be a real,
 * sent debt whose "mark sent" write failed, so it stays payable.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { NextRequest } from 'next/server';

jest.mock('@/lib/logger', () => {
  const l = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), child: () => l };
  return { createLogger: () => l };
});

jest.mock('@/lib/security/rateLimit', () => ({
  rateLimit: async () => ({ allowed: true }),
  tooManyRequests: jest.fn(),
  RATE_LIMITS: { read: { windowSeconds: 60 } },
}));

jest.mock('@/lib/payments/invoiceAccessToken', () => ({
  mayViewInvoice: async () => ({ allowed: true, reason: 'token' }),
}));

const mockRaise = jest.fn();
jest.mock('@/lib/payments/raiseInvoiceForPayment', () => ({
  raiseInvoiceForPayment: (...args: unknown[]) => mockRaise(...args),
}));

jest.mock('@/lib/payments/stripeAccountContext', () => ({
  resolvePaymentCollectionCapability: async () => ({ canCollect: true, accountId: 'acct_1' }),
}));

const mockStripeRetrieve = jest.fn();
jest.mock('stripe', () =>
  jest.fn().mockImplementation(() => ({ invoices: { retrieve: (...a: unknown[]) => mockStripeRetrieve(...a) } }))
);

let mockRow: Record<string, unknown> = {};
const mockUpdate = jest.fn();

jest.mock('@/lib/supabaseServer', () => ({
  supabaseServer: {
    from: () => {
      const chain: Record<string, unknown> = {};
      const pass = () => chain;
      Object.assign(chain, {
        select: pass,
        eq: pass,
        maybeSingle: () => Promise.resolve({ data: mockRow, error: null }),
        update: (payload: unknown) => {
          mockUpdate(payload);
          return { eq: () => ({ eq: () => Promise.resolve({ error: null }) }) };
        },
      });
      return chain;
    },
  },
}));

import { GET } from '@/app/api/public/invoice/[id]/intent/route';

function row(overrides: Record<string, unknown>) {
  return {
    id: 'inv-1',
    user_id: 'user-1',
    status: 'sent',
    amount: 300,
    currency: 'ILS',
    stripe_invoice_id: null,
    paid_at: null,
    refund_status: 'none',
    sent_at: '2026-12-01T10:00:00Z',
    created_at: '2026-12-01T10:00:00Z',
    ...overrides,
  };
}

async function call() {
  const request = new NextRequest('https://example.test/api/public/invoice/inv-1/intent?t=tok');
  const response = await GET(request, { params: Promise.resolve({ id: 'inv-1' }) });
  return { status: response.status, body: await response.json() };
}

beforeEach(() => {
  jest.clearAllMocks();
  process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY = 'pk_test_fake';
  process.env.STRIPE_SECRET_KEY = 'sk_test_fake';
  mockRaise.mockResolvedValue({ ok: true, stripeInvoiceId: 'in_new' });
  mockStripeRetrieve.mockResolvedValue({
    id: 'in_new',
    status: 'open',
    amount_due: 30000,
    confirmation_secret: { client_secret: 'secret_1' },
  });
});

describe('a cancelled bill', () => {
  it('with no Stripe invoice yet: refused, and nothing is raised at Stripe', async () => {
    mockRow = row({ status: 'cancelled' });

    const { status, body } = await call();

    expect(mockRaise).not.toHaveBeenCalled();
    expect(status).toBe(409);
    expect(body).toMatchObject({ success: false, error: 'cancelled' });
  });

  it('whose Stripe invoice was voided: refused, the id is not cleared, and it is not raised again', async () => {
    mockRow = row({ status: 'cancelled', stripe_invoice_id: 'in_old' });
    mockStripeRetrieve.mockResolvedValue({ id: 'in_old', status: 'void', amount_due: 30000 });

    const { status, body } = await call();

    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockRaise).not.toHaveBeenCalled();
    expect(status).toBe(409);
    expect(body).toMatchObject({ success: false, error: 'cancelled' });
  });
});

describe('bills that stay payable (unchanged)', () => {
  it('a sent bill gets its secret', async () => {
    mockRow = row({ status: 'sent' });

    const { status, body } = await call();

    expect(status).toBe(200);
    expect(body).toMatchObject({ success: true, clientSecret: 'secret_1' });
  });

  it('a draft bill is NOT refused (SA point 3: a failed "mark sent" must not block a real debt)', async () => {
    mockRow = row({ status: 'draft' });

    const { status, body } = await call();

    expect(mockRaise).toHaveBeenCalled();
    expect(status).toBe(200);
    expect(body).toMatchObject({ success: true });
  });
});
