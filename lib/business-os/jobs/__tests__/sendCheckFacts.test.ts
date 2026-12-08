/**
 * The money check end to end over its reads (Learning Loop Phase A slice 8,
 * owner decision 2026-12-08, SA CR8-1, CR8-2): the real `moneyCheck` and the
 * real `loadMoneyCheckFacts`, with the three repository reads stubbed, so no
 * test reaches the network (G8).
 *
 *   - the history is paid invoices AND succeeded payments, same currency:
 *     six paid booking payments and no invoices is not thin history;
 *   - a payment that settled a counted invoice is counted once;
 *   - each currency the message names is read on its own, never another;
 *   - an unreadable read holds `check_unreadable`; no client holds it too.
 */

const mockPaidInvoices = jest.fn();
const mockSucceededPayments = jest.fn();
const mockHasPaidBefore = jest.fn();

jest.mock('@/lib/repositories/PaymentRepository', () => ({
  paymentInvoiceRepository: {
    listPaidAmounts: (...args: unknown[]) => mockPaidInvoices(...args),
    hasPaidBefore: (...args: unknown[]) => mockHasPaidBefore(...args),
  },
  paymentTransactionRepository: {
    listSucceededAmounts: (...args: unknown[]) => mockSucceededPayments(...args),
  },
}));
jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn(), child: jest.fn() }),
}));

import { moneyCheck } from '../holdChecks';
import { loadMoneyCheckFacts } from '../sendCheckFacts';

const USER = '11111111-1111-4111-8111-111111111111';
const CONTACT = 'c-paid';

const input = (over: Record<string, unknown> = {}) => ({
  userId: USER,
  jobId: 'invoice_chase' as const,
  entityId: 'inv-x',
  contactId: CONTACT,
  sender: 'chaser:chase_invoices',
  amount: 500,
  currency: 'ILS',
  ...over,
});

const reasonsOf = async (over: Record<string, unknown> = {}) => {
  const found = await moneyCheck(input(over));
  return Array.isArray(found) ? found : found.reasons;
};

beforeEach(() => {
  mockPaidInvoices.mockReset().mockResolvedValue({ data: [], error: null });
  mockSucceededPayments.mockReset().mockResolvedValue({ data: [], error: null });
  mockHasPaidBefore.mockReset().mockResolvedValue({ data: true, error: null });
});

describe('payments count toward the history (owner decision 2026-12-08)', () => {
  it('six paid booking payments and no invoices: not held for thin history', async () => {
    mockSucceededPayments.mockResolvedValue({
      data: [300, 400, 500, 500, 600, 700].map(amount => ({ amount, currency: 'ILS', invoice_id: null })),
      error: null,
    });
    expect(await reasonsOf()).toEqual([]);
  });

  it('a payment that settled a counted invoice is counted once: four invoices plus their four payments is still thin', async () => {
    mockPaidInvoices.mockResolvedValue({
      data: ['a', 'b', 'c', 'd'].map(id => ({ id, amount: 500, currency: 'ILS' })),
      error: null,
    });
    mockSucceededPayments.mockResolvedValue({
      data: ['a', 'b', 'c', 'd'].map(id => ({ amount: 500, currency: 'ILS', invoice_id: id })),
      error: null,
    });
    expect(await reasonsOf()).toEqual(['not_enough_history']);

    const facts = await loadMoneyCheckFacts({ userId: USER, contactId: CONTACT, currencies: ['ILS'] });
    expect(facts.paidInvoices).toHaveLength(4);
  });

  it('four invoices plus one booking payment of no invoice make five', async () => {
    mockPaidInvoices.mockResolvedValue({ data: ['a', 'b', 'c', 'd'].map(id => ({ id, amount: 500, currency: 'ILS' })), error: null });
    mockSucceededPayments.mockResolvedValue({ data: [{ amount: 500, currency: 'ILS', invoice_id: null }], error: null });
    expect(await reasonsOf()).toEqual([]);
  });
});

describe('each currency the message names is read on its own (CR8-1)', () => {
  it('a statement in ILS and USD reads ILS and USD, each with the owner\'s id', async () => {
    await moneyCheck(input({ amounts: [{ amount: 500, currency: 'ILS' }, { amount: 100, currency: 'usd' }] }));
    const asked = mockPaidInvoices.mock.calls.map(call => [call[0], call[1]]);
    expect(asked).toEqual([
      [USER, 'ILS'],
      [USER, 'USD'],
    ]);
    expect(mockSucceededPayments.mock.calls.map(call => call[1])).toEqual(['ILS', 'USD']);
  });
});

describe('a check that cannot read its facts holds', () => {
  it('the payments read failed: check_unreadable', async () => {
    mockSucceededPayments.mockResolvedValue({ data: null, error: new Error('boom') });
    expect(await reasonsOf()).toContain('check_unreadable');
  });

  it('no client on the message: check_unreadable, never never_paid (CR8-2), and paid-before is not read', async () => {
    const reasons = await reasonsOf({ contactId: null });
    expect(reasons).toContain('check_unreadable');
    expect(reasons).not.toContain('never_paid');
    expect(mockHasPaidBefore).not.toHaveBeenCalled();
  });
});
