/**
 * An invoice raised twice carries its lines ONCE (money audit 2026-12-11, #1).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT HAPPENED
 *
 * INV-00045 was ₪46.66. The client was charged ₪93.32 on 2026-11-04.
 *
 * `raiseInvoiceForPayment` creates the Stripe invoice with an idempotency key
 * (`raise_invoice_<id>`), so a repeat within 24 hours gets the SAME draft back.
 * The lines were then added with no key, so every repeat (a second load of the
 * pay panel, two tabs, a retry after a failed finalise) added them again to
 * that same draft, and the draft was finalised at double.
 *
 * The fake below behaves as Stripe does: a request with a key it has seen
 * returns the cached object and changes nothing; a request without a key
 * always creates.
 * ─────────────────────────────────────────────────────────────────────────────
 */

jest.mock('@/lib/logger', () => {
  const l = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), child: () => l };
  return { createLogger: () => l };
});

interface FakeLine {
  invoice: string;
  quantity: number;
  unit_amount: number;
}

const mockDrafts: Record<string, { id: string; lines: FakeLine[] }> = {};
const mockSeenKeys = new Map<string, unknown>();
let mockNextId = 1;

/** Stripe's rule: a seen key returns the first answer, unchanged. */
function idempotent<T>(options: { idempotencyKey?: string } | undefined, run: () => T): T {
  const key = options?.idempotencyKey;
  if (key && mockSeenKeys.has(key)) return mockSeenKeys.get(key) as T;
  const result = run();
  if (key) mockSeenKeys.set(key, result);
  return result;
}

function invoiceView(id: string) {
  const draft = mockDrafts[id];
  const subtotal = draft.lines.reduce((sum, line) => sum + line.quantity * line.unit_amount, 0);
  return {
    id,
    status: 'draft',
    hosted_invoice_url: null,
    invoice_pdf: null,
    amount_due: subtotal,
    subtotal,
    total: subtotal,
    currency: 'ils',
    lines: { data: draft.lines.map(line => ({ ...line })) },
  };
}

jest.mock('stripe', () =>
  jest.fn().mockImplementation(() => ({
    customers: {
      list: async () => ({ data: [{ id: 'cus_1' }] }),
      create: async () => ({ id: 'cus_1' }),
    },
    invoices: {
      create: async (_params: unknown, options?: { idempotencyKey?: string }) =>
        idempotent(options, () => {
          const id = `in_${mockNextId++}`;
          mockDrafts[id] = { id, lines: [] };
          return { id };
        }),
      retrieve: async (id: string) => invoiceView(id),
    },
    invoiceItems: {
      create: async (
        params: { invoice: string; quantity: number; unit_amount: number },
        options?: { idempotencyKey?: string }
      ) =>
        idempotent(options, () => {
          const line = { invoice: params.invoice, quantity: params.quantity, unit_amount: params.unit_amount };
          mockDrafts[params.invoice].lines.push(line);
          return { id: `ii_${mockNextId++}` };
        }),
    },
  }))
);

import { StripeInvoiceService } from '@/lib/stripe/StripeInvoiceService';

const PARAMS = {
  connectAccountId: 'acct_1',
  customerEmail: 'client@example.com',
  customerName: 'Client',
  lineItems: [{ description: 'Period 1', quantity: 1, unit_price: 4666, total: 4666 }],
  dueDate: new Date(Date.now() + 86_400_000),
  currency: 'ils',
  autoAdvance: false,
  idempotencyKey: 'raise_invoice_INV-00045',
};

beforeEach(() => {
  for (const key of Object.keys(mockDrafts)) delete mockDrafts[key];
  mockSeenKeys.clear();
  mockNextId = 1;
});

describe('raising the same invoice twice', () => {
  it('leaves the draft with its lines once, asking for 4666 and not 9332', async () => {
    const service = new StripeInvoiceService('sk_test_fake');

    const first = await service.createInvoice(PARAMS);
    const second = await service.createInvoice(PARAMS);

    expect(second.invoiceId).toBe(first.invoiceId);
    expect(mockDrafts[first.invoiceId].lines).toHaveLength(1);
    expect(invoiceView(first.invoiceId).subtotal).toBe(4666);
  });

  it('reports the subtotal and the line count, so a caller can check them before finalising', async () => {
    const service = new StripeInvoiceService('sk_test_fake');

    const created = await service.createInvoice(PARAMS);

    expect(created.subtotal).toBe(4666);
    expect(created.lineCount).toBe(1);
  });

  it('still adds every line once for a caller that passes no key (unchanged)', async () => {
    const service = new StripeInvoiceService('sk_test_fake');
    const { idempotencyKey: _unused, ...withoutKey } = PARAMS;

    const created = await service.createInvoice({
      ...withoutKey,
      lineItems: [...PARAMS.lineItems, { description: 'Period 2', quantity: 2, unit_price: 100, total: 200 }],
    });

    expect(mockDrafts[created.invoiceId].lines).toHaveLength(2);
  });
});
