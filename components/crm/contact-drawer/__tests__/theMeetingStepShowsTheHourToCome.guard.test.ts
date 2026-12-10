/**
 * The drawer's meeting step shows the hour still to come (ClickUp 1gaepaw0wjg).
 *
 * A paid booking for Nov 26, marked a no-show, then moved by the owner to
 * Dec 10. The move writes the new hour as an attempt in `scheduling_meetings`
 * and leaves `booking.start_time` on Nov 26, so the step read
 * "Nov 26 · Awaiting an outcome" with the mark buttons, beside the real Dec 10
 * meeting. The Needs-you card asked "Did it happen?" for the same reason; its
 * fix is pinned in lib/business-os/gaps/__tests__/meetingUnmarked.test.ts.
 *
 * Source-level, like the other journey guards: the step is one closure inside
 * a very large render, with no seam to mount it alone.
 */

import fs from 'fs';
import path from 'path';

const TAB = fs
  .readFileSync(path.join(process.cwd(), 'components/crm/contact-drawer/BookingsTab.tsx'), 'utf8')
  .replace(/\r\n/g, '\n');

const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

describe('the meeting step reads the next unanswered attempt', () => {
  const start = TAB.indexOf('const currentSlot = (() => {');
  const slot = code(TAB.slice(start, start + 2500));

  it('is derived once, from the attempts', () => {
    expect(start).toBeGreaterThan(-1);
    expect(slot).toContain('booking.attempts ?? []');
    /* Unanswered: no outcome yet, which excludes held, no-show, cancelled and moved. */
    expect(slot).toMatch(/attempt\.meeting_status === null/);
    /* The EARLIEST unanswered one, so a package asks about its next session. */
    expect(slot).toMatch(/Date\.parse\(a\.start_time\) - Date\.parse\(b\.start_time\)/);
    /* No attempts, or all answered: the booking's own time, as before. */
    expect(slot).toMatch(/start_time: booking\.start_time, end_time: booking\.end_time/);
  });

  it('the date, the duration, the state word and the awaiting dot all read it', () => {
    const step = code(TAB.slice(start, TAB.indexOf('const scheduleDetail =', start) + 400));

    expect(step).toMatch(/const meetingStateWord = !isScheduleStep \|\| !currentSlot\.start_time/);
    expect(step).toMatch(/new Date\(currentSlot\.start_time\) > new Date\(\)/);
    expect(step).toMatch(/new Date\(currentSlot\.start_time\) <= new Date\(\)/);
    expect(step).toMatch(/formatTime\(currentSlot\.start_time\)/);
    expect(step).toMatch(/new Date\(currentSlot\.end_time\)\.getTime\(\)/);
  });

  it('and none of them still reads the booking time directly', () => {
    const from = TAB.indexOf('const scheduleDuration = (() => {', start);
    const to = TAB.indexOf('const scheduleDetail =', from) + 400;
    const region = code(TAB.slice(from, to));

    expect(from).toBeGreaterThan(start);
    expect(region).not.toMatch(/booking\.start_time|booking\.end_time/);
  });
});
