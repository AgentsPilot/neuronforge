/**
 * `reminderTiming`: may this reminder row go out today, against the due date as it is NOW?
 *
 * The owner's rule: a client is never chased about an invoice they still have
 * days to pay. These cases assert on REFUSING, which is the point; the "still
 * sends" cases are there so a check that refused everything would fail too.
 */

import { reminderTiming, type ReminderTimingInput } from '@/lib/payments/reminderSchedule';

const base: ReminderTimingInput = {
  reminderType: 'upcoming_due',
  daysBefore: 3,
  dueDate: '2026-12-20',
  businessToday: '2026-12-17',
  configuredDaysBefore: [3],
  automatic: true,
};

const at = (overrides: Partial<ReminderTimingInput>) => reminderTiming({ ...base, ...overrides });

describe('upcoming_due ("due soon")', () => {
  it('sends on its day: three days before the current due date', () => {
    expect(at({})).toEqual({ send: true });
  });

  it('the due date moved later after the row was written: not sent, moved to the new day', () => {
    // Written for a 2026-12-20 due date, so it fires on the 17th. The owner
    // moved the due date to 2027-01-05; on the 17th the client has 19 days.
    expect(at({ dueDate: '2027-01-05' })).toEqual({
      send: false,
      reason: 'before_its_day',
      sendOn: '2027-01-02',
    });
  });

  it('an automatic "due soon" note goes only on its own day: a late one is dropped (SA S1)', () => {
    /* Two days before would sit two days from the due-day note, inside the
       three-day spacing; the due-day note follows instead. */
    expect(at({ businessToday: '2026-12-18' })).toEqual({ send: false, reason: 'past_its_day' });
    expect(at({ businessToday: '2026-12-19' })).toEqual({ send: false, reason: 'past_its_day' });
    expect(at({ businessToday: '2026-12-20' })).toEqual({ send: false, reason: 'past_its_day' });
  });

  it('a row written for day -1 under the old list is not sent once the list is [3]', () => {
    expect(at({ daysBefore: 1, businessToday: '2026-12-19' })).toEqual({
      send: false,
      reason: 'no_longer_on_the_schedule',
    });
  });

  it('a row the schedule did not write (no daysBefore) is not judged by date', () => {
    expect(at({ daysBefore: null, businessToday: '2026-12-01' })).toEqual({ send: true });
  });

  it("the owner's own release is held to never-early only", () => {
    expect(at({ automatic: false, dueDate: '2027-01-05' })).toMatchObject({ send: false, reason: 'before_its_day' });
    expect(at({ automatic: false, businessToday: '2026-12-19' })).toEqual({ send: true });
    expect(at({ automatic: false, businessToday: '2026-12-18' })).toEqual({ send: true });
    expect(at({ automatic: false, daysBefore: 1, businessToday: '2026-12-19' })).toEqual({ send: true });
  });
});

describe('due_today', () => {
  const due = (overrides: Partial<ReminderTimingInput>) =>
    at({ reminderType: 'due_today', daysBefore: null, businessToday: '2026-12-20', ...overrides });

  it('sends on the due day', () => {
    expect(due({})).toEqual({ send: true });
  });

  it('the due date moved later: not sent, moved to the new due day', () => {
    expect(due({ dueDate: '2027-01-05' })).toEqual({ send: false, reason: 'before_its_day', sendOn: '2027-01-05' });
  });

  it('after the due day it is stale for an automatic sender; the overdue steps take over', () => {
    expect(due({ businessToday: '2026-12-21' })).toEqual({ send: false, reason: 'past_its_day' });
    expect(due({ businessToday: '2026-12-21', automatic: false })).toEqual({ send: true });
  });
});

describe('overdue', () => {
  const late = (overrides: Partial<ReminderTimingInput>) =>
    at({ reminderType: 'overdue', daysBefore: null, ...overrides });

  it('never before the due date has passed on the business calendar, whoever sends', () => {
    expect(late({ businessToday: '2026-12-19' })).toEqual({ send: false, reason: 'not_late_yet' });
    expect(late({ businessToday: '2026-12-20' })).toEqual({ send: false, reason: 'not_late_yet' });
    expect(late({ businessToday: '2026-12-20', automatic: false })).toEqual({ send: false, reason: 'not_late_yet' });
  });

  it('the due date moved later after the overdue row was queued: not sent', () => {
    expect(late({ businessToday: '2026-12-23', dueDate: '2027-01-05' })).toEqual({ send: false, reason: 'not_late_yet' });
  });

  it('sends once the due date has passed', () => {
    expect(late({ businessToday: '2026-12-21' })).toEqual({ send: true });
    expect(late({ businessToday: '2026-12-23' })).toEqual({ send: true });
  });

  describe('a stalled automatic row (SA S2), milestones [3, 7]', () => {
    const stalled = (overdueDays: number, businessToday: string, automatic = true) =>
      late({ overdueDays, businessToday, configuredOverdueDays: [3, 7], automatic });

    it('the day-3 row survives a spacing move of up to three days', () => {
      expect(stalled(3, '2026-12-23')).toEqual({ send: true }); // day 3
      expect(stalled(3, '2026-12-26')).toEqual({ send: true }); // day 6
    });

    it('the day-3 row is dropped once it would reach the day-7 step', () => {
      expect(stalled(3, '2026-12-27')).toEqual({ send: false, reason: 'past_its_day' }); // day 7
    });

    it('the day-7 row survives up to day 10, then the collection agent has it', () => {
      expect(stalled(7, '2026-12-30')).toEqual({ send: true }); // day 10
      expect(stalled(7, '2026-12-31')).toEqual({ send: false, reason: 'past_its_day' }); // day 11
    });

    it("the owner's release is not judged by staleness", () => {
      expect(stalled(3, '2026-12-31', false)).toEqual({ send: true });
    });

    it('without a stored list the default [3, 7] applies', () => {
      expect(late({ overdueDays: 3, businessToday: '2026-12-27' })).toEqual({ send: false, reason: 'past_its_day' });
    });
  });
});

describe('edges', () => {
  it('no due date: nothing to judge, the other guards decide', () => {
    expect(at({ dueDate: null })).toEqual({ send: true });
  });

  it('a timestamp due date is read as its date', () => {
    expect(at({ dueDate: '2026-12-20T00:00:00+00:00' })).toEqual({ send: true });
  });

  it('crosses a month and a year boundary correctly', () => {
    expect(at({ dueDate: '2027-01-02', businessToday: '2026-12-30' })).toEqual({ send: true });
    expect(at({ dueDate: '2027-01-02', businessToday: '2026-12-29' })).toEqual({
      send: false,
      reason: 'before_its_day',
      sendOn: '2026-12-30',
    });
  });
});
