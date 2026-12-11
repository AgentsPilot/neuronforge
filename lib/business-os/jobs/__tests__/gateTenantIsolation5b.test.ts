/**
 * The 5b senders never act on another business's row (Learning Loop Phase A
 * slice 5b, SA SR-12, `tenant-isolation-guard`).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Same rule as the 5a file: every id a send consumes is read USER-SCOPED
 * before the gate, and a foreign id fails closed there, so neither the gate
 * nor the transport is called. Covered here: the intake request (S-22 to
 * S-25), the confirmation resend verb (S-21), the portal door's named booking
 * (S-28) and the refund notice (S-33).
 * ─────────────────────────────────────────────────────────────────────────────
 */

const mockGate = jest.fn();
const mockSendEmail = jest.fn();
const mockFindBooking = jest.fn();

jest.mock('@/lib/business-os/jobs/preSendGate', () => ({
  ...jest.requireActual('@/lib/business-os/jobs/preSendGate'),
  preSendGate: (...a: unknown[]) => mockGate(...a),
}));
jest.mock('@/lib/notifications/emailTransport', () => ({
  sendEmail: (...a: unknown[]) => mockSendEmail(...a),
  resolveOwnerReplyTo: jest.fn(),
}));
jest.mock('@/lib/notifications/recordEmailSend', () => ({ recordEmailSend: jest.fn(async () => undefined) }));
jest.mock('@/lib/repositories/SchedulingRepository', () => ({
  schedulingBookingRepository: { findById: (...a: unknown[]) => mockFindBooking(...a), update: jest.fn() },
  schedulingServiceRepository: { findById: jest.fn(async () => ({ data: null, error: null })) },
}));
jest.mock('@/lib/repositories/BusinessProfileRepository', () => ({
  businessProfileRepository: { findByUserId: jest.fn(async () => ({ data: null, error: null })) },
}));
jest.mock('@/lib/email/branding', () => ({ resolveEmailBranding: jest.fn(async () => ({})) }));
/* Every row foreign: each read scoped to this user finds nothing. */
jest.mock('@/lib/supabaseServer', () => ({
  supabaseServer: {
    from: () => {
      const chain: Record<string, unknown> = {
        maybeSingle: async () => ({ data: null, error: null }),
        single: async () => ({ data: null, error: null }),
        then: (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null }),
      };
      for (const m of ['select', 'eq', 'in', 'is', 'lt', 'gte', 'order', 'limit', 'ilike', 'neq', 'insert', 'update']) chain[m] = () => chain;
      return chain;
    },
  },
}));

import { BookingEmailService } from '@/lib/services/BookingEmailService';
import { sendPortalDoor } from '@/lib/business-os/receptionist/sendPortalDoor';
import { notifyRefund } from '@/lib/payments/notifyRefund';

const USER = '44444444-4444-4444-8444-444444444444';

beforeEach(() => {
  mockGate.mockReset();
  mockSendEmail.mockReset();
  mockFindBooking.mockReset();
  mockFindBooking.mockResolvedValue({ data: null, error: null });
});

describe('a foreign id fails closed before the gate and the transport (5b)', () => {
  it('sendIntakeFormRequest (S-22 to S-25): a foreign booking, even from the owner', async () => {
    const outcome = await BookingEmailService.sendIntakeFormRequest('foreign-booking', USER, { sender: 'owner', manual: true });
    expect(outcome.sent).toBe(false);
    expect(mockFindBooking).toHaveBeenCalledWith('foreign-booking', USER);
    expect(mockGate).not.toHaveBeenCalled();
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it('sendPortalDoor (S-28): a named booking that is not this business\'s is never opened', async () => {
    const outcome = await sendPortalDoor({
      userId: USER,
      contactId: 'contact-1',
      door: 'book',
      bookingId: 'foreign-booking',
      threadId: 'thread-1',
      sender: 'agent:draft_client_replies',
    });
    expect(outcome).toMatchObject({ sent: false, skipped: true, reason: 'no_booking' });
    expect(mockFindBooking).toHaveBeenCalledWith('foreign-booking', USER);
    expect(mockGate).not.toHaveBeenCalled();
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it('notifyRefund (S-33): a foreign transaction', async () => {
    const sent = await notifyRefund({
      userId: USER,
      transactionId: 'foreign-transaction',
      refundAmount: 10,
      currency: 'USD',
      notifyContact: true,
      sender: 'owner',
    });
    expect(sent).toBe(false);
    expect(mockGate).not.toHaveBeenCalled();
    expect(mockSendEmail).not.toHaveBeenCalled();
  });
});

describe('the confirmation resend verb reads the booking user-scoped before the gate (S-21)', () => {
  it('source order: findById(bookingId, ctx.userId), access_denied, then the gate, then the transport', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { readFileSync } = require('fs') as typeof import('fs');
    const text = readFileSync(`${process.cwd()}/lib/business-os/bizql/mutate/MutateExecutor.ts`, 'utf8');
    const handler = text.slice(text.indexOf('resend_confirmation: async'), text.indexOf('// NOT the repository\'s `cancel`'));
    const read = handler.indexOf('schedulingBookingRepository.findById(bookingId, ctx.userId)');
    const denied = handler.indexOf("new Error('access_denied')");
    const gate = handler.indexOf('preSendGate({');
    const send = handler.indexOf('BookingEmailService.sendBookingConfirmation(');
    expect(read).toBeGreaterThan(-1);
    expect(denied).toBeGreaterThan(read);
    expect(gate).toBeGreaterThan(denied);
    expect(send).toBeGreaterThan(gate);
  });
});
