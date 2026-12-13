/**
 * A Stripe draft that asks for more than we billed is never finalised
 * (money audit 2026-12-11, #1, the backstop).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The per-line keys in `StripeInvoiceService.createInvoice` stop lines being
 * added twice. This is the second wall: whatever the cause, a draft whose
 * lines do not match what we sent is refused before `finalizeForPayment`
 * makes it payable, so the client is never asked for it.
 *
 * Compared on SUBTOTAL and the line count, never on `total` (SA point 1): the
 * customer is reused from the business's own Stripe account, and a coupon on
 * it lowers `total` legitimately. That draft must still be finalised.
 * ─────────────────────────────────────────────────────────────────────────────
 */

jest.mock('@/lib/logger', () => {
  const l = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), child: () => l };
  return { createLogger: () => l };
});

const mockCreateInvoice = jest.fn();
const mockFinalize = jest.fn();
const mockUpdate = jest.fn();

jest.mock('@/lib/stripe/StripeInvoiceService', () => ({
  getStripeInvoiceService: () => ({ createInvoice: mockCreateInvoice, finalizeForPayment: mockFinalize }),
}));

jest.mock('@/lib/payments/stripeAccountContext', () => ({
  resolvePaymentCollectionCapability: async () => ({ canCollect: true, accountId: 'acct_1' }),
}));

/* Not a card plan: the ordinary invoice path is the one under test. */
jest.mock('@/lib/payments/raisePlanSubscription', () => ({ raisePlanSubscription: async () => null }));

const INVOICE = {
  id: 'inv-45',
  user_id: 'user-1',
  status: 'sent',
  amount: 46.66,
  currency: 'ILS',
  due_date: '2026-11-04',
  client_email: 'client@example.com',
  client_name: 'Client',
  invoice_number: 'INV-00045',
  line_items: [{ description: 'Period 1', quantity: 1, unit_price: 46.66, total: 46.66 }],
  stripe_invoice_id: null,
  booking_id: null,
};

jest.mock('@/lib/supabaseServer', () => ({
  supabaseServer: {
    from: () => {
      const chain: Record<string, unknown> = {};
      const pass = () => chain;
      Object.assign(chain, {
        select: pass,
        eq: pass,
        maybeSingle: () => Promise.resolve({ data: INVOICE, error: null }),
        update: (payload: unknown) => {
          mockUpdate(payload);
          return { eq: () => ({ eq: () => Promise.resolve({ error: null }) }) };
        },
      });
      return chain;
    },
  },
}));

import { raiseInvoiceForPayment } from '@/lib/payments/raiseInvoiceForPayment';

function draft(subtotal: number, lineCount: number, total = subtotal) {
  return {
    invoiceId: 'in_1',
    hostedInvoiceUrl: null,
    invoicePdf: null,
    status: 'draft',
    amountDue: total,
    currency: 'ils',
    subtotal,
    total,
    lineCount,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockFinalize.mockResolvedValue({ invoiceId: 'in_1', status: 'open', hostedInvoiceUrl: null, invoicePdf: null });
});

describe('the draft is checked before it is made payable', () => {
  it('refuses a draft carrying its lines twice: never finalised, nothing recorded', async () => {
    mockCreateInvoice.mockResolvedValue(draft(9332, 2));

    const outcome = await raiseInvoiceForPayment('inv-45', 'user-1');

    expect(mockFinalize).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(outcome).toEqual({ ok: false, reason: 'amount_mismatch' });
  });

  it('refuses a draft whose line count differs even when the subtotal happens to match', async () => {
    mockCreateInvoice.mockResolvedValue(draft(4666, 2));

    const outcome = await raiseInvoiceForPayment('inv-45', 'user-1');

    expect(mockFinalize).not.toHaveBeenCalled();
    expect(outcome).toEqual({ ok: false, reason: 'amount_mismatch' });
  });

  it('finalises a draft that matches what was sent (unchanged)', async () => {
    mockCreateInvoice.mockResolvedValue(draft(4666, 1));

    const outcome = await raiseInvoiceForPayment('inv-45', 'user-1');

    expect(mockFinalize).toHaveBeenCalledWith('in_1', 'acct_1');
    expect(outcome).toEqual({ ok: true, stripeInvoiceId: 'in_1' });
  });

  it('finalises a draft whose TOTAL is lowered by a customer discount, lines once (SA point 1)', async () => {
    mockCreateInvoice.mockResolvedValue(draft(4666, 1, 4000));

    const outcome = await raiseInvoiceForPayment('inv-45', 'user-1');

    expect(mockFinalize).toHaveBeenCalledWith('in_1', 'acct_1');
    expect(outcome).toEqual({ ok: true, stripeInvoiceId: 'in_1' });
  });
});
