/**
 * The two reminder emails.
 *
 * `now` is injected on every case, so none of these is a function of the minute
 * the suite happens to run.
 */

import {
  generateMeetingReminderEmail,
  generateOwnerMeetingReminderEmail,
} from '../meeting-reminder';
import type { BrandingData } from '../base-template';

const branding: BrandingData = {
  businessName: 'Harbour Physio',
  primaryColor: '#F97316',
} as BrandingData;

/** The appointment, and a set of "now"s at known distances from it. */
const STARTS_AT = new Date('2026-10-01T14:00:00.000Z');
const HOUR = 3_600_000;

const base = {
  clientName: 'Dana',
  businessName: 'Harbour Physio',
  serviceName: 'Initial assessment',
  startsAt: STARTS_AT,
  timezone: 'UTC',
  branding,
};

describe('the client reminder', () => {
  it('says how near it is in words, not in a raw hour count', () => {
    const tomorrow = generateMeetingReminderEmail({
      ...base,
      now: STARTS_AT.getTime() - 30 * HOUR,
    });
    expect(tomorrow.subject).toContain('tomorrow');

    const soon = generateMeetingReminderEmail({
      ...base,
      now: STARTS_AT.getTime() - 2 * HOUR,
    });
    expect(soon.subject).toContain('in about 2 hours');
  });

  it('still carries the full date, for somebody reading it late', () => {
    // "Tomorrow" alone is worse than useless to a person who opens the mail a
    // day after it arrived.
    const { html } = generateMeetingReminderEmail({
      ...base,
      now: STARTS_AT.getTime() - 30 * HOUR,
    });

    expect(html).toContain('2026');
  });

  it('offers a way to move it when there is a link', () => {
    const { html } = generateMeetingReminderEmail({
      ...base,
      manageUrl: 'https://example.test/manage/abc',
      now: STARTS_AT.getTime() - 24 * HOUR,
    });

    expect(html).toContain('https://example.test/manage/abc');
  });

  it('renders without one rather than showing a dead button', () => {
    const { html } = generateMeetingReminderEmail({
      ...base,
      manageUrl: null,
      now: STARTS_AT.getTime() - 24 * HOUR,
    });

    expect(html).toContain('Initial assessment');
    expect(html).not.toContain('Change the time');
  });

  it('drops the footnote with the button, because it names it', () => {
    /*
     * `footnote` reads "you can move it using the link above" and used to render
     * unconditionally. `manageUrlFor` returns null when APP_URL is missing or the
     * token cannot be signed, so reminders already went out pointing at a link
     * that was not in the email — and the sender now also withholds the link once
     * the notice window has closed, which would have made it every time.
     */
    const withLink = generateMeetingReminderEmail({
      ...base,
      manageUrl: 'https://example.test/manage/abc',
      now: STARTS_AT.getTime() - 48 * HOUR,
    });
    expect(withLink.html).toContain('the link above');

    const without = generateMeetingReminderEmail({
      ...base,
      manageUrl: null,
      now: STARTS_AT.getTime() - 2 * HOUR,
    });
    expect(without.html).not.toContain('the link above');
    // And nothing took its place: this email asks for nothing. See the test
    // below, which forbids "reply to this" outright.
    expect(without.html.toLowerCase()).not.toContain('reply');
  });

  it.each(['en', 'es', 'he'] as const)(
    'never leaves a dangling link reference in %s',
    locale => {
      /*
       * Per locale, because the footnote is three separate strings and an
       * unconditional render would have stranded each of them. The unknown-locale
       * fallback carries a fourth copy.
       */
      const { html } = generateMeetingReminderEmail({
        ...base,
        locale,
        manageUrl: null,
        now: STARTS_AT.getTime() - 2 * HOUR,
      });

      expect(html).not.toContain('undefined');
      for (const phrase of ['link above', 'enlace de arriba', 'הקישור למעלה']) {
        expect(html).not.toContain(phrase);
      }
    }
  );

  it('asks for nothing', () => {
    /*
     * No confirmation, no reply, no "please let us know". A reminder that
     * creates an obligation is another thing on somebody's list, and the ones
     * that get ignored are the ones that ask.
     */
    const { html } = generateMeetingReminderEmail({
      ...base,
      now: STARTS_AT.getTime() - 24 * HOUR,
    });

    expect(html.toLowerCase()).not.toContain('confirm');
    expect(html.toLowerCase()).not.toContain('reply to this');
  });

  it('speaks the reader language', () => {
    const he = generateMeetingReminderEmail({
      ...base,
      locale: 'he',
      now: STARTS_AT.getTime() - 30 * HOUR,
    });

    expect(he.subject).toContain('מחר');
    expect(he.html).toContain('היי Dana');
  });
});

describe('the owner heads-up', () => {
  const ownerBase = { ...base, clientName: 'Dana', now: STARTS_AT.getTime() - 2 * HOUR };

  it('leads with who is coming', () => {
    // The owner is deciding what to do in the next hour; the name is the first
    // thing they need, not the service.
    const { subject, html } = generateOwnerMeetingReminderEmail(ownerBase);

    expect(subject.startsWith('Dana')).toBe(true);
    expect(html.indexOf('Dana')).toBeLessThan(html.indexOf('Initial assessment'));
  });

  it('carries what can still be fixed before the appointment', () => {
    const { html } = generateOwnerMeetingReminderEmail({
      ...ownerBase,
      outstanding: { intakeMissing: true, paymentDue: '₪420' },
    });

    expect(html).toContain('intake form has not come back');
    expect(html).toContain('₪420');
  });

  it('says so in one line when there is nothing outstanding', () => {
    // A list of everything that is fine is a list nobody reads.
    const { html } = generateOwnerMeetingReminderEmail(ownerBase);

    expect(html).toContain('Nothing outstanding');
    expect(html).not.toContain('intake form has not come back');
  });

  it('shows how to reach the client when contact details exist', () => {
    const { html } = generateOwnerMeetingReminderEmail({
      ...ownerBase,
      clientEmail: 'dana@example.test',
      clientPhone: '+972 50 000 0000',
    });

    expect(html).toContain('dana@example.test');
    expect(html).toContain('+972 50 000 0000');
  });

  it('is not the client email with the greeting swapped', () => {
    const owner = generateOwnerMeetingReminderEmail(ownerBase);
    const client = generateMeetingReminderEmail(ownerBase);

    expect(owner.subject).not.toBe(client.subject);
    // The client is asked to come; the owner is told who is coming.
    expect(owner.html).not.toContain('Looking forward to seeing you');
  });
});

/*
 * SA audit M2: "how near" is decided by the CALENDAR in the appointment's own
 * timezone. With the default 24-hour lead time the reminder drains at about
 * 24 hours before, and the old hours-only rule called a 10:00 meeting
 * tomorrow "later today".
 */
describe('how near, by the calendar', () => {
  const TEN_TOMORROW = new Date('2026-12-10T08:00:00.000Z'); // 10:00 in Israel
  const israel = { ...base, startsAt: TEN_TOMORROW, timezone: 'Asia/Jerusalem' };

  it('a 10:00 meeting tomorrow, reminded 23 hours before, says tomorrow', () => {
    const email = generateMeetingReminderEmail({ ...israel, now: TEN_TOMORROW.getTime() - 23 * HOUR });
    expect(email.subject).toContain('tomorrow');
    expect(email.subject).not.toContain('later today');
  });

  it('three calendar days away says in 3 days', () => {
    const email = generateMeetingReminderEmail({ ...israel, now: TEN_TOMORROW.getTime() - (2 * 24 + 23) * HOUR });
    expect(email.subject).toContain('in 3 days');
  });

  it('later the same day, more than 12 hours ahead, says later today', () => {
    /* 23:00 meeting, reminded at 07:00 the same day (Israel). */
    const late = new Date('2026-12-10T21:00:00.000Z');
    const email = generateMeetingReminderEmail({
      ...base,
      startsAt: late,
      timezone: 'Asia/Jerusalem',
      now: late.getTime() - 16 * HOUR,
    });
    expect(email.subject).toContain('later today');
  });

  it('within 12 hours on the same day says in about N hours', () => {
    const email = generateMeetingReminderEmail({ ...israel, now: TEN_TOMORROW.getTime() - 3 * HOUR });
    expect(email.subject).toContain('in about 3 hours');
  });

  it('subjects carry no em dash', () => {
    const client = generateMeetingReminderEmail({ ...israel, now: TEN_TOMORROW.getTime() - 23 * HOUR });
    const owner = generateOwnerMeetingReminderEmail({ ...israel, clientName: 'Dana', now: TEN_TOMORROW.getTime() - 23 * HOUR });
    expect(client.subject).not.toContain('—');
    expect(owner.subject).not.toContain('—');
  });
});
