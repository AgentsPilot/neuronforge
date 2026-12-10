/**
 * The hand-over from booking-keyed queue rows to meeting-keyed ones.
 *
 * ClickUp 1gaepaw0wjg. Rows queued before reminders became per-meeting carry a
 * booking id. One that already reminded the client about THIS hour must stop a
 * second reminder; one that reminded them about an hour that has since moved
 * must not, because they were told the wrong time and are owed the right one.
 */

import {
  legacyCompletionCoversMeeting,
  legacyReminderCoversMeeting,
  meetingGateKey,
} from '../meetingQueue';

const HOUR = 60 * 60 * 1000;
const START = '2026-11-11T09:00:00.000Z';
/* A 24-hour lead: due the day before at 09:00. */
const DUE = new Date(Date.parse(START) - 24 * HOUR);

const sentAt = (iso: string) => ({ status: 'sent', sent_at: iso, next_attempt_at: iso, created_at: iso });

describe('legacyReminderCoversMeeting', () => {
  it('covers the meeting it was sent for', () => {
    expect(legacyReminderCoversMeeting(sentAt(DUE.toISOString()), { start: START, dueAt: DUE })).toBe(true);
  });

  it('allows for a drain that ran late', () => {
    const late = new Date(DUE.getTime() + 10 * 60_000).toISOString();
    expect(legacyReminderCoversMeeting(sentAt(late), { start: START, dueAt: DUE })).toBe(true);
  });

  it('does NOT cover a meeting moved half an hour later (SA S5: no slack before the due moment)', () => {
    /* Sent on time for 08:30, so thirty minutes before this 09:00 meeting's due. */
    const forHalfPast = new Date(DUE.getTime() - 30 * 60_000).toISOString();
    expect(legacyReminderCoversMeeting(sentAt(forHalfPast), { start: START, dueAt: DUE })).toBe(false);
  });

  it('a SKIPPED old row never covers, even with its due inside the window (SA S1)', () => {
    /* Skipped `meeting_moved`: nothing reached the client. */
    const skipped = { status: 'skipped', sent_at: null, next_attempt_at: DUE.toISOString(), created_at: DUE.toISOString() };
    expect(legacyReminderCoversMeeting(skipped, { start: START, dueAt: DUE })).toBe(false);
  });

  it('a FAILED old row never covers', () => {
    const failed = { status: 'failed', sent_at: null, next_attempt_at: DUE.toISOString(), created_at: DUE.toISOString() };
    expect(legacyReminderCoversMeeting(failed, { start: START, dueAt: DUE })).toBe(false);
  });

  it('a sent row with no sent_at covers nothing (no fallback to the due time)', () => {
    const noStamp = { status: 'sent', sent_at: null, next_attempt_at: DUE.toISOString(), created_at: DUE.toISOString() };
    expect(legacyReminderCoversMeeting(noStamp, { start: START, dueAt: DUE })).toBe(false);
  });

  it('does NOT cover a meeting moved two hours later after the reminder went (the 07:00 to 09:00 drift)', () => {
    /* Sent a day before 07:00, which is two hours before this meeting's due time. */
    const forSeven = new Date(DUE.getTime() - 2 * HOUR).toISOString();
    expect(legacyReminderCoversMeeting(sentAt(forSeven), { start: START, dueAt: DUE })).toBe(false);
  });

  it('does NOT cover a make-up two weeks after the reminder (booking 122bde3a)', () => {
    const nov25 = '2026-11-25T08:00:00.000Z';
    const dec10 = '2026-12-10T09:30:00.000Z';
    const dueDec10 = new Date(Date.parse(dec10) - 24 * HOUR);
    expect(legacyReminderCoversMeeting(sentAt(nov25), { start: dec10, dueAt: dueDec10 })).toBe(false);
  });

  it('a pending old row covers, so the sweep waits for it to settle', () => {
    expect(legacyReminderCoversMeeting({ status: 'pending', next_attempt_at: DUE.toISOString() }, { start: START, dueAt: DUE })).toBe(true);
  });

  it('an unreadable time covers nothing', () => {
    expect(legacyReminderCoversMeeting({ status: 'sent', sent_at: null, next_attempt_at: null, created_at: null }, { start: START, dueAt: DUE })).toBe(false);
  });
});

describe('legacyCompletionCoversMeeting', () => {
  it('only while the old row is still to run', () => {
    expect(legacyCompletionCoversMeeting({ status: 'pending' })).toBe(true);
    expect(legacyCompletionCoversMeeting({ status: 'processing' })).toBe(true);
    expect(legacyCompletionCoversMeeting({ status: 'sent' })).toBe(false);
    expect(legacyCompletionCoversMeeting({ status: 'skipped' })).toBe(false);
  });
});

describe('meetingGateKey', () => {
  it('is namespaced, so a decision row can never be read as a booking id', () => {
    expect(meetingGateKey('abc')).toBe('meeting:abc');
  });
});
