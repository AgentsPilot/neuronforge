/**
 * @jest-environment node
 *
 * A single booking's make-up is never "Session n" on the Needs-you card
 * (ClickUp 1gaepaw15h5, follow-up of 1gaepaw0wjg).
 *
 * `bookMakeUpSession` numbers every make-up, a single booking's included. After
 * two make-ups in a row the booking holds session numbers 1 and 2, and
 * `isSeries` (more than one distinct number) labelled the second "Session 2".
 * It now asks the shared `isPackageBooking` too, so the drawer, the routes and
 * the card give one answer.
 */

jest.mock('@/lib/logger', () => {
  const logger = { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn(), child: () => logger };
  return { createLogger: () => logger };
});

import {
  isSeries,
  toMeetingFact,
  MEETING_FACT_COLUMNS,
  type BookingMeetings,
  type MeetingFact,
} from '@/lib/scheduling/meetingFacts';

const BOOKING = { id: 'b1', start_time: '2026-11-26T09:00:00Z', end_time: '2026-11-26T10:00:00Z' };

function fact(overrides: Partial<MeetingFact>): MeetingFact {
  return {
    id: 'm',
    bookingId: 'b1',
    start: '2026-12-01T09:00:00Z',
    end: '2026-12-01T10:00:00Z',
    status: null,
    sessionNumber: null,
    occurrenceNumber: 1,
    outcomeBy: null,
    outcomeAt: null,
    timezone: null,
    ...overrides,
  };
}

function facts(rows: MeetingFact[]): BookingMeetings {
  return { ok: true, byBooking: new Map([['b1', rows]]) };
}

describe('isSeries on a single booking with make-ups', () => {
  it('is false after two make-ups in a row', () => {
    const rows = [
      /* The original hour: unnumbered, missed. */
      fact({ id: 'orig', start: '2026-11-26T09:00:00Z', status: 'no_show' }),
      /* First make-up, also missed. */
      fact({ id: 'mu1', start: '2026-12-03T09:00:00Z', status: 'no_show', sessionNumber: 1, replacesMeetingId: 'orig' }),
      /* Second make-up, still ahead. */
      fact({ id: 'mu2', start: '2026-12-10T09:00:00Z', sessionNumber: 2, replacesMeetingId: 'mu1' }),
    ];

    expect(isSeries(BOOKING, facts(rows))).toBe(false);
  });
});

describe('isSeries on a package (unchanged)', () => {
  it('is true for two sold sessions', () => {
    const rows = [
      fact({ id: 's1', sessionNumber: 1, replacesMeetingId: null }),
      fact({ id: 's2', start: '2026-12-08T09:00:00Z', sessionNumber: 2, replacesMeetingId: null }),
    ];

    expect(isSeries(BOOKING, facts(rows))).toBe(true);
  });

  it('is true for a package whose session was made up', () => {
    const rows = [
      fact({ id: 's1', status: 'no_show', sessionNumber: 1, replacesMeetingId: null }),
      fact({ id: 's2', start: '2026-12-08T09:00:00Z', sessionNumber: 2, replacesMeetingId: 's1' }),
    ];

    expect(isSeries(BOOKING, facts(rows))).toBe(true);
  });

  it('is true when the make-up column was never read (fail-safe toward package)', () => {
    const rows = [
      fact({ id: 's1', sessionNumber: 1 }),
      fact({ id: 's2', start: '2026-12-08T09:00:00Z', sessionNumber: 2 }),
    ];

    expect(isSeries(BOOKING, facts(rows))).toBe(true);
  });
});

describe('the meeting fact carries the make-up link', () => {
  it('selects replaces_meeting_id', () => {
    expect(MEETING_FACT_COLUMNS).toMatch(/\breplaces_meeting_id\b/);
  });

  it('maps it onto the fact', () => {
    const mapped = toMeetingFact({
      id: 'mu1',
      booking_id: 'b1',
      start_time: '2026-12-03T09:00:00Z',
      session_number: 1,
      replaces_meeting_id: 'orig',
    });

    expect(mapped?.replacesMeetingId).toBe('orig');
  });
});
