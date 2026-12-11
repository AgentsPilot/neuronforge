/**
 * "Paid after a reminder": an invoice paid in the last seven days that an
 * automatic reminder named in the seven days before the payment. One figure per
 * currency, never summed across them.
 */

const listPaidSince = jest.fn();
const automaticSendsForInvoices = jest.fn();

jest.mock('@/lib/repositories/PaymentRepository', () => ({
  paymentInvoiceRepository: { listPaidSince: (...a: unknown[]) => listPaidSince(...a) },
}));
jest.mock('@/lib/repositories/PaymentReminderRepository', () => ({
  paymentReminderRepository: {
    automaticSendsForInvoices: (...a: unknown[]) => automaticSendsForInvoices(...a),
    countAutomaticEmailsSince: jest.fn(),
  },
}));
jest.mock('@/lib/repositories/LeadResponseRepository', () => ({ leadResponseRepository: {} }));
jest.mock('@/lib/repositories/CRMActivityRepository', () => ({ crmActivityRepository: {} }));
jest.mock('../install', () => ({ actedOnSince: jest.fn(), recentRuns: jest.fn() }));
jest.mock('@/lib/repositories/CRMContactRepository', () => ({ crmContactRepository: {} }));
/* teamWeek reads the decision store for the weekly skips (Phase A 5b); unused here. */
jest.mock('@/lib/repositories/ClientSendDecisionRepository', () => ({ clientSendDecisionRepository: {} }));
jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: jest.fn(), error: jest.fn(), info: jest.fn(), debug: jest.fn() }),
}));

import { paidAfterReminderThisWeek } from '../teamWeek';

const NOW = new Date('2026-12-04T12:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

beforeEach(() => jest.clearAllMocks());

it('credits an invoice reminded within the week before it was paid, per currency', async () => {
  listPaidSince.mockResolvedValue({
    data: [
      { id: 'a', amount: 1000, currency: 'ils', paid_at: daysAgo(1) },
      { id: 'b', amount: 340, currency: 'ILS', paid_at: daysAgo(2) },
      { id: 'c', amount: 120, currency: 'USD', paid_at: daysAgo(3) },
    ],
    error: null,
  });
  automaticSendsForInvoices.mockResolvedValue({
    data: [
      { invoice_id: 'a', at: daysAgo(4) },
      { invoice_id: 'b', at: daysAgo(3) },
      { invoice_id: 'c', at: daysAgo(5) },
    ],
    error: null,
  });

  expect(await paidAfterReminderThisWeek('u1', NOW)).toEqual([
    { currency: 'ILS', amount: 1340, invoices: 2 },
    { currency: 'USD', amount: 120, invoices: 1 },
  ]);
});

it('does not credit a reminder sent after the payment, or more than a week before it', async () => {
  listPaidSince.mockResolvedValue({
    data: [
      { id: 'late', amount: 500, currency: 'ILS', paid_at: daysAgo(3) },
      { id: 'old', amount: 700, currency: 'ILS', paid_at: daysAgo(1) },
    ],
    error: null,
  });
  automaticSendsForInvoices.mockResolvedValue({
    data: [
      { invoice_id: 'late', at: daysAgo(2) },
      { invoice_id: 'old', at: daysAgo(9) },
    ],
    error: null,
  });

  expect(await paidAfterReminderThisWeek('u1', NOW)).toEqual([]);
});

it('leaves out an invoice with no currency rather than guessing one', async () => {
  listPaidSince.mockResolvedValue({
    data: [{ id: 'x', amount: 900, currency: null, paid_at: daysAgo(1) }],
    error: null,
  });
  automaticSendsForInvoices.mockResolvedValue({ data: [{ invoice_id: 'x', at: daysAgo(2) }], error: null });

  expect(await paidAfterReminderThisWeek('u1', NOW)).toEqual([]);
});

it('answers nothing, not an error, when a read fails', async () => {
  listPaidSince.mockResolvedValue({ data: null, error: new Error('down') });

  expect(await paidAfterReminderThisWeek('u1', NOW)).toEqual([]);
  expect(automaticSendsForInvoices).not.toHaveBeenCalled();
});
