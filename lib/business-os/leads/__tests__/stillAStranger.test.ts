/**
 * OQ-14 holds while the person is a stranger, and stops when they are a client
 * (SA CR5a-2, Learning Loop Phase A 5a-X). Both sides, plus the fail direction.
 */

const mockSends = jest.fn();
const mockBookings = jest.fn();
const mockInvoices = jest.fn();

jest.mock('@/lib/repositories/EmailAutomationRepository', () => ({
  emailSendRepository: { list: (...a: unknown[]) => mockSends(...a) },
}));
jest.mock('@/lib/repositories/SchedulingRepository', () => ({
  schedulingBookingRepository: { getForContact: (...a: unknown[]) => mockBookings(...a) },
}));
jest.mock('@/lib/repositories/PaymentRepository', () => ({
  paymentInvoiceRepository: { list: (...a: unknown[]) => mockInvoices(...a) },
}));

import { stillAStranger } from '../stillAStranger';

const USER = '44444444-4444-4444-8444-444444444444';
const ok = <T>(data: T) => ({ data, error: null });

beforeEach(() => {
  mockSends.mockResolvedValue(ok([]));
  mockBookings.mockResolvedValue(ok([]));
  mockInvoices.mockResolvedValue(ok([]));
});

describe('a stranger', () => {
  it('nothing booked, nothing paid, never written to', async () => {
    expect(await stillAStranger(USER, 'c-1')).toBe(true);
  });

  it('a send that failed is not contact', async () => {
    mockSends.mockResolvedValue(ok([{ id: 's-1', sent_at: null, status: 'failed' }]));
    expect(await stillAStranger(USER, 'c-1')).toBe(true);
  });

  it('an unreadable answer keeps OQ-14 absolute: still a stranger', async () => {
    mockBookings.mockResolvedValue({ data: null, error: new Error('down') });
    expect(await stillAStranger(USER, 'c-1')).toBe(true);
  });
});

describe('a client (rebook and win-back keep writing to them)', () => {
  it('has a booking', async () => {
    mockBookings.mockResolvedValue(ok([{ id: 'b-1' }]));
    expect(await stillAStranger(USER, 'c-1')).toBe(false);
  });

  it('has paid an invoice', async () => {
    mockInvoices.mockResolvedValue(ok([{ id: 'inv-1', status: 'paid' }]));
    expect(await stillAStranger(USER, 'c-1')).toBe(false);
  });

  it('has been written to by this business (the receptionist\'s own "known")', async () => {
    mockSends.mockResolvedValue(ok([{ id: 's-2', sent_at: '2026-12-01T09:00:00Z', status: 'sent' }]));
    expect(await stillAStranger(USER, 'c-1')).toBe(false);
  });
});

it('every read is this business\'s, by the contact', async () => {
  await stillAStranger(USER, 'c-1');
  expect(mockSends).toHaveBeenCalledWith(USER, { contact_id: 'c-1', limit: 20 });
  expect(mockBookings).toHaveBeenCalledWith('c-1', USER);
  expect(mockInvoices).toHaveBeenCalledWith(USER, { contactId: 'c-1', status: 'paid', limit: 1 });
});
