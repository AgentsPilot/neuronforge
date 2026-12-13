/**
 * @jest-environment node
 *
 * A make-up never makes a booking a package (ClickUp 1gaepaw0wjg follow-up).
 *
 * One case per shape found live on 2026-12-11 (coordinator, read-only), plus
 * the package shapes the owner asked to pin explicitly. Every package shape
 * must stay a package: the predicate is the gate the drawer and the meetings
 * route now ask, so a package wrongly reading "single" would lose its
 * "The meetings" step and "Add another meeting".
 */

import { currentAttemptOf, isPackageBooking, isSoldSession } from '@/lib/business-os/bookingStatus';

describe('isSoldSession', () => {
  it('a numbered row with no replaces link is sold', () => {
    expect(isSoldSession({ session_number: 3, replaces_meeting_id: null })).toBe(true);
  });

  it('a numbered make-up is not sold', () => {
    expect(isSoldSession({ session_number: 1, replaces_meeting_id: 'missed' })).toBe(false);
  });

  it('an unnumbered attempt is not a session at all', () => {
    expect(isSoldSession({ session_number: null, replaces_meeting_id: null })).toBe(false);
  });

  it('fails safe toward sold when replaces_meeting_id was not selected', () => {
    /* A reader that forgot the column keeps treating packages as packages. */
    expect(isSoldSession({ session_number: 2 })).toBe(true);
  });
});

describe('live shapes, 2026-12-11', () => {
  it('package with sold sessions, a proposal and a numbered make-up (8 live) stays a package', () => {
    expect(
      isPackageBooking({
        soldByProposal: true,
        meetings: [
          { session_number: 1, replaces_meeting_id: null },
          { session_number: 2, replaces_meeting_id: null },
          { session_number: 3, replaces_meeting_id: 'session-2-attempt' },
        ],
      })
    ).toBe(true);
  });

  it('...and stays a package from its meetings alone, without the proposal', () => {
    expect(
      isPackageBooking({
        meetings: [
          { session_number: 1, replaces_meeting_id: null },
          { session_number: 3, replaces_meeting_id: 'session-2-attempt' },
        ],
      })
    ).toBe(true);
  });

  it('package with sold sessions and a proposal, no make-up (2 live) is a package', () => {
    expect(
      isPackageBooking({
        soldByProposal: true,
        meetings: [
          { session_number: 1, replaces_meeting_id: null },
          { session_number: 2, replaces_meeting_id: null },
        ],
      })
    ).toBe(true);
  });

  it('legacy container: child bookings, NO sold-session meeting rows (1 live) is a package', () => {
    /* Not relying on the proposal: the children alone are enough. */
    expect(isPackageBooking({ hasChildBookings: true, meetings: [] })).toBe(true);
    expect(isPackageBooking({ hasChildBookings: true, soldByProposal: true, meetings: [] })).toBe(true);
  });

  it('single booking, no proposal, no children, numbered make-up (2 live, incl. 122bde3a) is NOT a package', () => {
    expect(
      isPackageBooking({
        soldByProposal: false,
        hasChildBookings: false,
        meetings: [
          /* df2fd540: the missed original, Nov 26 */
          { session_number: null, replaces_meeting_id: null },
          /* b0d9104d: the make-up, Nov 30, moved */
          { session_number: 1, replaces_meeting_id: 'df2fd540' },
          /* a1418135: the make-up moved to Dec 10, occurrence 2 */
          { session_number: 1, replaces_meeting_id: 'df2fd540' },
        ],
      })
    ).toBe(false);
  });
});

describe('package shapes the owner asked to pin', () => {
  it('new shape: sessions as meeting rows', () => {
    expect(
      isPackageBooking({
        meetings: [1, 2, 3, 4, 5, 6].map(n => ({ session_number: n, replaces_meeting_id: null })),
      })
    ).toBe(true);
  });

  it('a session moved by the client (occurrence 2) keeps the package a package', () => {
    /* move_meeting copies session_number and leaves replaces_meeting_id null. */
    expect(
      isPackageBooking({
        meetings: [
          { session_number: 1, replaces_meeting_id: null },
          { session_number: 2, replaces_meeting_id: null },
          { session_number: 2, replaces_meeting_id: null },
        ],
      })
    ).toBe(true);
  });

  it('a session made up after a no-show keeps the package a package', () => {
    expect(
      isPackageBooking({
        meetings: [
          { session_number: 1, replaces_meeting_id: null },
          { session_number: 2, replaces_meeting_id: null },
          { session_number: 3, replaces_meeting_id: 'session-2' },
        ],
      })
    ).toBe(true);
  });

  it('a legacy package CHILD with only a make-up row is a package (SA item 1)', () => {
    expect(
      isPackageBooking({
        isLegacyChild: true,
        meetings: [
          { session_number: null, replaces_meeting_id: null },
          { session_number: 1, replaces_meeting_id: 'missed' },
        ],
      })
    ).toBe(true);
  });

  it('a proposal alone makes a package, even before any meeting row exists', () => {
    expect(isPackageBooking({ soldByProposal: true, meetings: [] })).toBe(true);
  });

  it('a plain booking with no evidence at all is not a package', () => {
    expect(isPackageBooking({})).toBe(false);
    expect(isPackageBooking({ meetings: [{ session_number: null }] })).toBe(false);
  });
});

describe('currentAttemptOf', () => {
  const missed = { id: 'df2fd540', start_time: '2026-11-26T09:00:00Z', meeting_status: 'no_show' };
  const movedMakeUp = { id: 'b0d9104d', start_time: '2026-11-30T09:00:00Z', meeting_status: 'moved' };
  const live = { id: 'a1418135', start_time: '2026-12-10T09:00:00Z', meeting_status: null as string | null };

  it('122bde3a: the open make-up, Dec 10, not the booking’s Nov 26', () => {
    expect(currentAttemptOf([missed, movedMakeUp, live])?.id).toBe('a1418135');
  });

  it('the earliest unanswered attempt when several are open', () => {
    const later = { id: 'later', start_time: '2026-12-20T09:00:00Z', meeting_status: null };
    expect(currentAttemptOf([later, live, missed])?.id).toBe('a1418135');
  });

  it('when every attempt is answered, the latest live one (moved skipped)', () => {
    const held = { ...live, meeting_status: 'held' };
    expect(currentAttemptOf([missed, movedMakeUp, held])?.id).toBe('a1418135');
    expect(currentAttemptOf([missed, movedMakeUp])?.id).toBe('df2fd540');
  });

  it('null with nothing usable', () => {
    expect(currentAttemptOf([])).toBeNull();
    expect(currentAttemptOf(null)).toBeNull();
    expect(currentAttemptOf([{ start_time: null, meeting_status: null }])).toBeNull();
  });
});
