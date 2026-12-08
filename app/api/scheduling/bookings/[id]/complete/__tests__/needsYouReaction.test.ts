/**
 * A shared route records a Needs-you reaction only when the press came from a
 * Needs-you row (Learning Loop Phase A, slice 6; SA ruling SR-9), and the
 * reaction never changes the owner's answer (A1-R10, SR-4).
 *
 * `.../complete` is pressed from Needs-you (mark held, confirm delivery) AND
 * from the drawer's booking row. Only the first is an answer to a
 * recommendation. The same shape holds for every route in the A1-R5 inventory;
 * `everyActionRecordsAReaction.guard.test.ts` holds the source of each.
 */

import { NextRequest } from 'next/server';

const complete = jest.fn();
const findContact = jest.fn();
const recordReaction = jest.fn();

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));
jest.mock('@/lib/auth', () => ({ getUser: jest.fn() }));
jest.mock('@/lib/repositories/SchedulingRepository', () => ({
  schedulingBookingRepository: { complete: (...args: unknown[]) => complete(...args) },
}));
jest.mock('@/lib/repositories/CRMContactRepository', () => ({
  crmContactRepository: { findById: (...args: unknown[]) => findContact(...args) },
}));
jest.mock('@/lib/payments/billSessionOnCompletion', () => ({ billSessionOnCompletion: jest.fn(async () => null) }));
jest.mock('@/lib/services/AuditTrailService', () => ({
  AuditTrailService: { getInstance: () => ({ log: jest.fn(() => Promise.resolve()) }) },
}));
jest.mock('@/lib/repositories/OwnerReactionRepository', () => ({
  ownerReactionRepository: { recordReaction: (...args: unknown[]) => recordReaction(...args) },
}));

import { POST } from '../route';
import { getUser } from '@/lib/auth';

const BOOKING = 'booking-1';

function post(body?: unknown) {
  return new NextRequest(`http://localhost/api/scheduling/bookings/${BOOKING}/complete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

const fromNeedsYou = {
  needsYou: { surface: 'needs_you', gapId: 'meeting_unmarked', action: 'mark_meeting', createdBy: 'system:needs_you' },
};

beforeEach(() => {
  jest.clearAllMocks();
  (getUser as jest.Mock).mockResolvedValue({ id: 'user-1' });
  complete.mockResolvedValue({ data: { id: BOOKING, contact_id: 'contact-1' }, error: null });
  findContact.mockResolvedValue({ data: { first_name: 'Dana', last_name: '' }, error: null });
  recordReaction.mockResolvedValue({ data: true, error: null });
});

describe('POST .../complete records the Needs-you reaction only for a Needs-you press', () => {
  it('a press from Needs-you writes exactly one approved reaction, after the work, for this owner', async () => {
    const response = await POST(post(fromNeedsYou), { params: { id: BOOKING } });

    expect(response.status).toBe(200);
    expect(complete).toHaveBeenCalledWith(BOOKING, 'user-1');
    expect(recordReaction).toHaveBeenCalledTimes(1);
    expect(recordReaction).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        reaction: 'approved',
        recommendationType: 'none:mark_meeting',
        gapId: 'meeting_unmarked',
        actionId: 'mark_held',
        entityType: 'scheduling_booking',
        entityId: BOOKING,
        contactId: 'contact-1',
        createdBySender: 'system:needs_you',
      })
    );
    expect(complete.mock.invocationCallOrder[0]).toBeLessThan(recordReaction.mock.invocationCallOrder[0]);
  });

  it('the same press from the drawer (no body) records nothing', async () => {
    const response = await POST(post(), { params: { id: BOOKING } });

    expect(response.status).toBe(200);
    expect(recordReaction).not.toHaveBeenCalled();
  });

  it('a malformed Needs-you field is a 400, before any work', async () => {
    const response = await POST(post({ needsYou: { surface: 'needs_you', gapId: 'not_a_gap' } }), {
      params: { id: BOOKING },
    });

    expect(response.status).toBe(400);
    expect(complete).not.toHaveBeenCalled();
    expect(recordReaction).not.toHaveBeenCalled();
  });

  it('a failed reaction write does not fail the action (A1-R10)', async () => {
    recordReaction.mockResolvedValue({ data: null, error: new Error('db down') });

    const response = await POST(post(fromNeedsYou), { params: { id: BOOKING } });

    expect(response.status).toBe(200);
    expect((await response.json()).success).toBe(true);
  });

  it('a booking that is not this owner (not found) records nothing', async () => {
    complete.mockResolvedValue({ data: null, error: null });

    const response = await POST(post(fromNeedsYou), { params: { id: BOOKING } });

    expect(response.status).toBe(404);
    expect(recordReaction).not.toHaveBeenCalled();
  });
});
