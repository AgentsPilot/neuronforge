/**
 * @jest-environment node
 *
 * When the client picks a make-up time, the booking moves to it (owner
 * decision, ClickUp 1gaepaw0wjg follow-up).
 *
 *   · `bookMakeUpSession` asks the repository to re-derive the booking, for
 *     every caller, and never fails the booking over it;
 *   · with the booking NULL, the make-up is the meeting the reminder names,
 *     under its OWN gate key, so it neither collides with nor repeats the
 *     reminder sent for the missed hour.
 *
 * Package behaviour (no write) is pinned in
 * `lib/repositories/__tests__/SchedulingRepository.mirrorAfterMakeUp.test.ts`.
 */

const createMeeting = jest.fn();
const mirrorAfterMakeUp = jest.fn();

jest.mock('@/lib/repositories/SchedulingRepository', () => ({
  schedulingBookingRepository: {
    createMeeting: (...args: unknown[]) => createMeeting(...args),
    findMakeUpBillable: async () => ({ data: false, error: null }),
    setMeetingBillable: async () => ({ data: null, error: null }),
    mirrorAfterMakeUp: (...args: unknown[]) => mirrorAfterMakeUp(...args),
  },
}));
jest.mock('@/lib/payments/reconcileSessionStages', () => ({
  reconcileSessionStages: async () => undefined,
}));
jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

import { bookMakeUpSession } from '@/lib/scheduling/makeUpSession';
import { upcomingUnansweredSlots, type BookingMeetings, type MeetingFact } from '@/lib/scheduling/meetingFacts';
import { legacyReminderCoversMeeting, meetingGateKey } from '@/lib/business-os/gaps/meetingQueue';

const request = {
  userId: 'user-1',
  containerId: '122bde3a',
  missedMeetingId: 'df2fd540',
  startTime: '2026-11-30T09:00:00Z',
  endTime: '2026-11-30T10:00:00Z',
  timezone: null,
  siblings: [],
};

beforeEach(() => {
  jest.clearAllMocks();
  createMeeting.mockResolvedValue({ data: { id: 'b0d9104d' }, error: null });
  mirrorAfterMakeUp.mockResolvedValue({ mirrored: true });
});

describe('bookMakeUpSession re-derives the booking', () => {
  it('asks the repository to follow the make-up, for this booking', async () => {
    const result = await bookMakeUpSession(request);

    expect(result.id).toBe('b0d9104d');
    expect(mirrorAfterMakeUp).toHaveBeenCalledWith('122bde3a', 'user-1');
  });

  it('a failure there never fails the booking', async () => {
    mirrorAfterMakeUp.mockRejectedValue(new Error('down'));
    const result = await bookMakeUpSession(request);

    expect(result.error).toBeNull();
    expect(result.id).toBe('b0d9104d');
  });

  it('does not run when the make-up could not be written', async () => {
    createMeeting.mockResolvedValue({ data: null, error: new Error('slot taken') });
    await bookMakeUpSession(request);

    expect(mirrorAfterMakeUp).not.toHaveBeenCalled();
  });
});

describe('with the booking NULL, the reminder is for the make-up', () => {
  const fact = (over: Partial<MeetingFact>): MeetingFact => ({
    id: 'x',
    bookingId: '122bde3a',
    start: '2026-11-26T09:00:00Z',
    end: null,
    status: null,
    sessionNumber: null,
    occurrenceNumber: 1,
    outcomeBy: null,
    outcomeAt: null,
    timezone: null,
    ...over,
  });

  const facts: BookingMeetings = {
    ok: true,
    byBooking: new Map([
      [
        '122bde3a',
        [
          fact({ id: 'df2fd540', status: 'no_show', outcomeBy: 'owner' }),
          fact({ id: 'b0d9104d', start: '2026-11-30T09:00:00Z', sessionNumber: 1 }),
        ],
      ],
    ]),
  };

  const booking = {
    id: '122bde3a',
    start_time: '2026-11-26T09:00:00Z',
    /* What `mirrorAfterMakeUp` now writes. */
    meeting_status: null,
  };

  it('the upcoming meeting is the make-up, not the missed hour', () => {
    const slots = upcomingUnansweredSlots(booking, facts, Date.parse('2026-11-28T00:00:00Z'));
    expect(slots.map(slot => slot.meetingId)).toEqual(['b0d9104d']);
  });

  it('the make-up has its own gate key, separate from the missed meeting', () => {
    expect(meetingGateKey('b0d9104d')).toBe('meeting:b0d9104d');
    expect(meetingGateKey('b0d9104d')).not.toBe(meetingGateKey('df2fd540'));
  });

  it('a booking-level reminder SENT for Nov 26 does not cover (block) the make-up', () => {
    const covered = legacyReminderCoversMeeting(
      { status: 'sent', sent_at: '2026-11-25T09:00:00Z' },
      { start: '2026-11-30T09:00:00Z', dueAt: new Date('2026-11-29T09:00:00Z') }
    );
    expect(covered).toBe(false);
  });

  it('a booking-level reminder still PENDING covers it, so nothing is sent twice', () => {
    /* Its dispatcher resolves the booking's live meeting itself. */
    expect(
      legacyReminderCoversMeeting(
        { status: 'pending' },
        { start: '2026-11-30T09:00:00Z', dueAt: new Date('2026-11-29T09:00:00Z') }
      )
    ).toBe(true);
  });
});
