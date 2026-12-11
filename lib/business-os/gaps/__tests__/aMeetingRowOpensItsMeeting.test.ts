/**
 * A row about one meeting opens that meeting (ClickUp 1gaepaw0wjg).
 *
 * Two unmarked sessions of one package are two rows with one booking id. The
 * drawer's focus matches a meeting id on any card (`holdsFocus` in
 * BookingsTab), so passing the meeting opens the session asked about rather
 * than the booking's first hour. A meeting id alone is never a reason to offer
 * the link: the booking rules decide that, as before.
 */

import { readFileSync } from 'fs';
import { join } from 'path';

import { bookingIdToOpen, bookingLevelAnswerFits } from '../needsYouPresenter';

describe('bookingIdToOpen', () => {
  it('opens the meeting where the row names one', () => {
    expect(bookingIdToOpen('meeting_unmarked', { entityId: 'b1', meetingId: 's2' })).toBe('s2');
  });

  it('opens the booking for a legacy row with no meeting', () => {
    expect(bookingIdToOpen('meeting_unmarked', { entityId: 'b1' })).toBe('b1');
  });

  it('offers nothing where the gap names no booking, meeting or not', () => {
    expect(bookingIdToOpen('invoice_unpaid', { entityId: 'inv1', meetingId: 's2' })).toBeNull();
  });

  it('keeps an explicit booking id for gaps that set one', () => {
    expect(bookingIdToOpen('booking_unbilled', { entityId: 'b1', bookingId: 'b1', meetingId: 'm2' })).toBe('m2');
    expect(bookingIdToOpen('booking_cancelled', { entityId: 'b1', bookingId: 'b1' })).toBe('b1');
  });
});

/*
 * SA B1. The card's "It went ahead", confirm and "No-show" post to the BOOKING
 * routes. On a package session that closes the package (or, for a no-show,
 * takes every later session out of every chase), and on a make-up off the
 * booking's hour `syncMeeting` moves the meeting back to that hour. So those
 * buttons appear only where the server judged the booking route to answer
 * this row's meeting; otherwise the row opens the drawer on the meeting.
 */
describe('bookingLevelAnswerFits', () => {
  it('a legacy row (no meeting) may use the booking routes', () => {
    expect(bookingLevelAnswerFits({})).toBe(true);
  });

  it("the booking's own single appointment may", () => {
    expect(bookingLevelAnswerFits({ meetingId: 'm1', answersThroughBooking: true })).toBe(true);
  });

  it('a package session or a make-up may not', () => {
    expect(bookingLevelAnswerFits({ meetingId: 's2', answersThroughBooking: false })).toBe(false);
  });

  it('an unknown flag on a meeting row is a no, never a guess', () => {
    expect(bookingLevelAnswerFits({ meetingId: 's2' })).toBe(false);
    expect(bookingLevelAnswerFits({ meetingId: 's2', answersThroughBooking: null })).toBe(false);
  });
});

describe('the card obeys it', () => {
  const card = readFileSync(
    join(process.cwd(), 'components', 'business-os', 'insight', 'NeedsYouCard.tsx'),
    'utf8'
  );

  it('hosts the booking-level primary only where the rule allows', () => {
    const host = card.slice(card.indexOf('const hostPrimary ='), card.indexOf('const lastQuoteChase'));
    expect(host).toContain('bookingLevelAnswerFits(item)');
  });

  it('offers the booking-level no-show only where the rule allows', () => {
    const canRun = card.slice(card.indexOf('const canRun ='), card.indexOf('const commit ='));
    expect(canRun).toMatch(/action === 'mark_no_show'[\s\S]*bookingLevelAnswerFits\(item\)/);
  });
});
