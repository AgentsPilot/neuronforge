/**
 * The intake reminder names the meeting's real day (SA audit M3).
 *
 * It always said "Tomorrow: your form" and "Your appointment is tomorrow",
 * though the chase opens up to 7 days before the meeting and the day-before
 * reminder can go the same day. Now today, tomorrow or the date, in en, he and
 * es, with no em dash and gender-neutral Hebrew.
 */

import { generateIntakeRequestEmail } from '../intake-request';
import type { BrandingData } from '../base-template';

const branding = { businessName: 'Harbour Physio', primaryColor: '#F97316' } as BrandingData;

const base = {
  clientName: 'Dana Levi',
  clientEmail: 'dana@example.test',
  serviceName: 'Assessment',
  dateTime: new Date('2026-12-12T08:00:00.000Z'),
  duration: 60,
  timezone: 'UTC',
  intakeFormUrl: 'https://example.test/intake',
  bookingId: 'bk-1',
  branding,
  isReminder: true,
};

describe('the intake reminder, by day', () => {
  it('tomorrow keeps the subject and drops the em dash from the greeting', () => {
    const email = generateIntakeRequestEmail({ ...base, reminderWhen: 'tomorrow' });
    expect(email.subject).toBe('Tomorrow: your form for Assessment');
    expect(email.html).toContain('Your appointment is tomorrow. One thing left');
  });

  it('today says today', () => {
    const email = generateIntakeRequestEmail({ ...base, reminderWhen: 'today' });
    expect(email.subject).toBe('Today: your form for Assessment');
    expect(email.html).toContain('Your appointment is today. One thing left');
  });

  it('three days away names the date, never "tomorrow"', () => {
    const email = generateIntakeRequestEmail({ ...base, reminderWhen: 'later' });
    expect(email.subject.startsWith('Before ')).toBe(true);
    expect(email.subject).not.toContain('Tomorrow');
    expect(email.html).toContain('Your appointment is on ');
  });

  it('Hebrew is gender-neutral and has no em dash', () => {
    const email = generateIntakeRequestEmail({ ...base, locale: 'he', reminderWhen: 'tomorrow' });
    expect(email.html).toContain('הפגישה מחר. נשאר עוד דבר אחד');
    expect(email.html).not.toContain('הפגישה שלכם מחר');
  });

  it('no reminder wording carries an em dash, in any language', () => {
    for (const locale of ['en', 'he', 'es'] as const) {
      for (const when of ['today', 'tomorrow', 'later'] as const) {
        const email = generateIntakeRequestEmail({ ...base, locale, reminderWhen: when });
        expect(email.subject).not.toContain('—');
      }
    }
  });
});
