/**
 * @jest-environment node
 *
 * A single booking's make-up reads as "your meeting" and its new date, never
 * "session 1" (ClickUp 1gaepaw15h5).
 *
 * Source-level, like the other guards in this folder: rendering the 2,000-line
 * portal page or the 3,600-line email service is out of proportion to the few
 * lines pinned here. The behaviour itself is unit-tested in
 * `app/api/book/manage/[token]/__tests__/packageMeetings.test.ts` and
 * `lib/scheduling/__tests__/aSingleBookingsMakeUp*.test.ts`.
 */

import { readFileSync } from 'fs';
import { join } from 'path';

const read = (...parts: string[]) => readFileSync(join(process.cwd(), ...parts), 'utf8');
const code = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/^\s*\/\/.*$/gm, '');

const page = code(read('app', 'book', 'manage', '[token]', 'page.tsx'));
const route = code(read('app', 'api', 'book', 'manage', '[token]', 'route.ts'));
const lines = code(read('lib', 'scheduling', 'packageSessionLines.ts'));
const emails = code(read('lib', 'services', 'BookingEmailService.ts'));
const copy = read('lib', 'i18n', 'public-pages.ts');

describe('the client portal', () => {
  it('decides "single booking" with the shared predicate', () => {
    expect(route).toMatch(/isPackageBooking\(/);
    expect(route).toMatch(/singleBooking:/);
  });

  it('titles a single booking\'s list "your meeting"', () => {
    expect(page).toMatch(/manage\.single_meeting_title/);
  });

  it('drops the number on a single booking\'s row', () => {
    expect(page).toMatch(/meeting\.singleBooking\s*\?/);
  });
});

describe('the copy', () => {
  it('exists in en, es and he', () => {
    const hits = copy.match(/'manage\.single_meeting_title':\s*'[^']+'/g) ?? [];
    expect(hits).toHaveLength(3);
  });

  it('has no em dash', () => {
    const hits = copy.match(/'manage\.single_meeting_title':\s*'[^']+'/g) ?? [];
    for (const hit of hits) expect(hit).not.toMatch(/—/);
  });
});

describe('the client emails', () => {
  it('list no sessions for a single booking, by the shared predicate', () => {
    expect(lines).toMatch(/isPackageBooking\(/);
    expect(lines).toMatch(/replaces_meeting_id/);
  });

  it('name the NEW hour in the reschedule notice when the caller passed one', () => {
    const start = emails.indexOf('static async sendRescheduledEmail');
    const end = emails.indexOf('static async', start + 1);
    const body = emails.slice(start, end);

    expect(body).toMatch(/const newDateTime = options\?\.sessionStart\s*\?\s*new Date\(options\.sessionStart\)/);
    expect(body).toMatch(/const endTime = options\?\.sessionEnd\s*\?\s*new Date\(options\.sessionEnd\)/);
  });

  it('name the passed hour first in the cancellation notice', () => {
    const start = emails.indexOf('static async sendCancellationEmail');
    const end = emails.indexOf('static async', start + 1);
    const body = emails.slice(start, end);

    expect(start).toBeGreaterThan(-1);
    expect(body).toMatch(/const startTime = options\?\.sessionStart\s*\?\s*new Date\(options\.sessionStart\)/);
  });

  it('name the passed hour first in the missed-meeting notice', () => {
    const start = emails.indexOf('static async sendMissedAppointmentEmail');
    const end = emails.indexOf('static async', start + 1);
    const body = emails.slice(start, end);

    expect(start).toBeGreaterThan(-1);
    expect(body).toMatch(/const missedAt = options\?\.sessionStart\s*\?\s*new Date\(options\.sessionStart\)/);
  });
});
