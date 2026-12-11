/**
 * Weekday anchors, and the four lists that must agree about them.
 *
 * A weekday is the kind of date an anchor exists for: spoken relative to now,
 * resolved by the server against a real calendar. Without one, "כמה פגישות יש
 * לי ביום רביעי?" had no expressible form — so the planner did the arithmetic
 * itself. Told it was Monday 7 September it filtered on the 14th, a Monday; on
 * another run it emitted no day filter at all and reported every booking the
 * business had ever taken as Wednesday's.
 */

import { resolveDateExpr, ANCHOR_WORDS } from '../dates';
import { DATE_ANCHORS } from '../types';
import { buildPlanTool } from '../planner/planTool';
import { validatePlan } from '../planner/validatePlan';
import { valueLabel } from '../render/describePlan';
import { parseSpokenDate } from '../mutate/spokenDate';
import type { DateExpr } from '../types';
import type { Plan } from '../planner/Planner';

const TZ = 'UTC';
const weekdayOf = (iso: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'long' })
    .format(new Date(iso))
    .toLowerCase();

describe('a weekday the user named', () => {
  it.each(['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'])(
    'resolves %p to a date that really is that weekday',
    (day) => {
      expect(weekdayOf(resolveDateExpr({ $date: day } as DateExpr, TZ, 'datetime'))).toBe(day);
    }
  );

  it('never resolves to the past', () => {
    // "On Wednesday" means the one coming, not the one gone.
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);

    for (const day of ['sunday', 'wednesday', 'saturday']) {
      const resolved = new Date(resolveDateExpr({ $date: day } as DateExpr, TZ, 'datetime'));
      expect(resolved.getTime()).toBeGreaterThanOrEqual(today.getTime());
    }
  });

  it('stays within the coming week', () => {
    // The NEXT occurrence — counting today — so it can never be more than six
    // days out. A wider answer would mean the arithmetic wrapped.
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);

    for (const day of DATE_ANCHORS.filter((a) => weekdayNames.has(a))) {
      const resolved = new Date(resolveDateExpr({ $date: day } as DateExpr, TZ, 'datetime'));
      const daysAhead = (resolved.getTime() - today.getTime()) / 86_400_000;
      expect(daysAhead).toBeLessThanOrEqual(6);
    }
  });

  it('composes with an offset for the week before', () => {
    const next = new Date(resolveDateExpr({ $date: 'wednesday' } as DateExpr, TZ, 'datetime'));
    const last = new Date(
      resolveDateExpr({ $date: 'wednesday', offset: { weeks: -1 } } as DateExpr, TZ, 'datetime')
    );

    expect(weekdayOf(last.toISOString())).toBe('wednesday');
    expect((next.getTime() - last.getTime()) / 86_400_000).toBe(7);
  });
});

const weekdayNames = new Set([
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
]);

/**
 * A quarter and a year — the two units that had no legal form at all.
 *
 * Day, week, month and a named date were all expressible; quarter and year
 * were not, so "how many invoices did I have last quarter?" could only be
 * answered by the model working out the dates itself. It wrote an absolute
 * YYYY-MM-DD, the digit rule correctly objected that no number in the request
 * could have produced one, and the owner was asked which day they meant. A
 * 300-probe sweep on 2026-12-10 counted 15 of those false asks.
 *
 * The clock is PINNED for every case here. Read against the real one, "the
 * quarter starts in January" is only true for three months of the year, and a
 * suite that is right by calendar accident is the thing `dst-anchors.test.ts`
 * exists to complain about.
 */
describe('a quarter', () => {
  const at = (iso: string) => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(iso));
  };
  afterEach(() => {
    jest.useRealTimers();
  });

  // One month from each quarter, plus both edges of the year.
  it.each([
    ['2026-01-01T12:00:00Z', '2026-01-01', '2026-04-01'],
    ['2026-02-14T12:00:00Z', '2026-01-01', '2026-04-01'],
    ['2026-05-09T12:00:00Z', '2026-04-01', '2026-07-01'],
    ['2026-08-31T12:00:00Z', '2026-07-01', '2026-10-01'],
    ['2026-11-20T12:00:00Z', '2026-10-01', '2027-01-01'],
    ['2026-12-31T12:00:00Z', '2026-10-01', '2027-01-01'],
  ])('on %s runs from %s up to %s', (now, start, end) => {
    at(now);
    expect(resolveDateExpr({ $date: 'start_of_quarter' }, TZ, 'date')).toBe(start);
    // The upper bound is EXCLUSIVE — the first day of the next quarter, which
    // is the only form that cannot count a boundary row twice.
    expect(resolveDateExpr({ $date: 'end_of_quarter' }, TZ, 'date')).toBe(end);
  });

  it('is three months long, and the fourth one rolls into January', () => {
    at('2026-11-20T12:00:00Z');
    expect(resolveDateExpr({ $date: 'end_of_quarter' }, TZ, 'date')).toBe('2027-01-01');
  });

  it('says "last quarter" as an offset of three months', () => {
    at('2026-11-20T12:00:00Z');

    expect(
      resolveDateExpr({ $date: 'start_of_quarter', offset: { months: -3 } }, TZ, 'date')
    ).toBe('2026-07-01');
    // And its exclusive upper bound is this quarter's start — the two-bound
    // form the planner is told to use.
    expect(resolveDateExpr({ $date: 'start_of_quarter' }, TZ, 'date')).toBe('2026-10-01');
  });

  it('is a CALENDAR quarter, never a fiscal one', () => {
    // Nothing in the product records a fiscal year, and guessing an offset here
    // would answer over three months the owner never named.
    at('2026-05-09T12:00:00Z');
    expect(resolveDateExpr({ $date: 'start_of_quarter' }, TZ, 'date')).toBe('2026-04-01');
  });
});

describe('a year', () => {
  const at = (iso: string) => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(iso));
  };
  afterEach(() => {
    jest.useRealTimers();
  });

  it('runs from 1 January up to the next 1 January', () => {
    at('2026-05-09T12:00:00Z');
    expect(resolveDateExpr({ $date: 'start_of_year' }, TZ, 'date')).toBe('2026-01-01');
    expect(resolveDateExpr({ $date: 'end_of_year' }, TZ, 'date')).toBe('2027-01-01');
  });

  it('holds on both edges of the year', () => {
    at('2026-01-01T00:30:00Z');
    expect(resolveDateExpr({ $date: 'start_of_year' }, TZ, 'date')).toBe('2026-01-01');

    at('2026-12-31T23:30:00Z');
    expect(resolveDateExpr({ $date: 'end_of_year' }, TZ, 'date')).toBe('2027-01-01');
  });

  it('is read on the BUSINESS clock, not the server\'s', () => {
    // 31 December 22:00 UTC is already 1 January in Auckland, so the year the
    // question is about is not the year the server is in.
    at('2026-12-31T22:00:00Z');
    expect(resolveDateExpr({ $date: 'start_of_year' }, 'Pacific/Auckland', 'date')).toBe(
      '2027-01-01'
    );
    expect(resolveDateExpr({ $date: 'start_of_year' }, 'UTC', 'date')).toBe('2026-01-01');
  });
});

describe('the years offset', () => {
  const at = (iso: string) => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(iso));
  };
  afterEach(() => {
    jest.useRealTimers();
  });

  it('says "last year" and "two years ago"', () => {
    at('2026-05-09T12:00:00Z');

    expect(resolveDateExpr({ $date: 'start_of_year', offset: { years: -1 } }, TZ, 'date')).toBe(
      '2025-01-01'
    );
    expect(resolveDateExpr({ $date: 'start_of_year', offset: { years: -2 } }, TZ, 'date')).toBe(
      '2024-01-01'
    );
    // The bound that closes "last year" is this year's start.
    expect(resolveDateExpr({ $date: 'start_of_year' }, TZ, 'date')).toBe('2026-01-01');
  });

  it('moves forward too, and composes with the other units', () => {
    at('2026-05-09T12:00:00Z');

    expect(resolveDateExpr({ $date: 'today', offset: { years: 1 } }, TZ, 'date')).toBe('2027-05-09');
    expect(
      resolveDateExpr({ $date: 'today', offset: { years: -1, months: 1, days: 2 } }, TZ, 'date')
    ).toBe('2025-06-11');
  });

  it('means twelve months, and clamps a day the target month does not have', () => {
    // 29 February exists in 2024 and not in 2025. Rolling over into 1 March
    // would move a due date into the wrong month, silently.
    expect(resolveDateExpr({ $date: '2024-02-29', offset: { years: 1 } } as DateExpr, TZ, 'date')).toBe(
      '2025-02-28'
    );
    expect(resolveDateExpr({ $date: '2024-02-29', offset: { years: 4 } } as DateExpr, TZ, 'date')).toBe(
      '2028-02-29'
    );
  });

  it('clamps ONCE, against the month the result lands in', () => {
    /*
     * The reason `years` is folded into the months arithmetic instead of being
     * a second pass. Two passes would clamp 31 March to the 28th before the
     * year moved, and then carry that 28th into a February with 29 days.
     */
    expect(
      resolveDateExpr({ $date: '2027-03-31', offset: { months: -1, years: 1 } } as DateExpr, TZ, 'date')
    ).toBe('2028-02-29');
  });
});

describe('the four copies of the anchor list, and the words for them', () => {
  /*
   * The vocabulary is spelled out in types.ts, dates.ts, validatePlan.ts and
   * planTool.ts. They had already drifted: planTool advertised a narrower set
   * than the resolver accepted, silently withholding start_of_day/end_of_day
   * from the planner. Nothing failed — the planner just never used them.
   */
  it('the tool schema advertises exactly what the resolver accepts', () => {
    const tool = buildPlanTool(['bookings']) as unknown as {
      function: { parameters: { properties: { steps: { items: { properties: Record<string, { description?: string }> } } } } };
    };

    const described = tool.function.parameters.properties.steps.items.properties.where
      ? JSON.stringify(tool.function.parameters)
      : '';

    for (const anchor of DATE_ANCHORS) {
      expect(described).toContain(anchor);
    }
  });

  it('the resolver resolves every anchor it publishes', () => {
    for (const anchor of DATE_ANCHORS) {
      expect(() => resolveDateExpr({ $date: anchor } as DateExpr, TZ)).not.toThrow();
    }
  });

  /**
   * The copy in `validatePlan.ts`, and it was NOT pinned by anything.
   *
   * The case above carries the name this one has now, and it only ever called
   * the RESOLVER: a vocabulary added to types.ts, dates.ts and the tool schema
   * but missed in the validator's own Set left this file green while every plan
   * using the new anchor was refused one layer later — reported to the planner
   * as an invented anchor, which is the one thing it had not done. Adding
   * start_of_quarter without this would have reproduced it exactly.
   *
   * Driven through the real `validatePlan`, not read out of the Set, so the
   * assertion is about what a plan is allowed to say.
   */
  it('the validator accepts a plan filtered on every anchor', () => {
    for (const anchor of DATE_ANCHORS) {
      const plan = {
        steps: [
          {
            id: 's1',
            op: 'find',
            entity: 'bookings',
            where: [{ field: 'start_time', op: 'gte', value: { $date: anchor } }],
          },
        ],
        answer: { text: 'You have {s1.count} bookings.', primary_step: 's1' },
      } as unknown as Plan;

      expect(validatePlan(plan).filter((p) => p.includes('$date anchor'))).toEqual([]);
    }
  });

  /**
   * ANCHOR_WORDS is read in BOTH directions — the answer line renders it and
   * the pending-fill path parses replies back through it — and a missing entry
   * does not throw. `describePlan` falls back to the raw key, so the owner is
   * shown "start_of_quarter" in the sentence explaining what was understood,
   * which is the one word in it they cannot check.
   */
  it('every anchor has a word a person would say, in all three languages', () => {
    for (const anchor of DATE_ANCHORS) {
      for (const language of ['en', 'he', 'es']) {
        expect(ANCHOR_WORDS[anchor]?.[language]).toBeTruthy();
      }
    }
  });
});

/**
 * AN HOUR, WHICH THE GRAMMAR COULD NOT SAY AT ALL.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Measured 2026-12-10, 3 runs of 3: "move my 10am booking tomorrow to 2pm" died
 * every time. An anchor is a DAY and `IsoCalendarDate` is a DAY, so "at 2pm" had
 * no legal form, the model wrote `{"$date":"2026-12-11T14:00:00"}`, and the date
 * check refused it — correctly. Every reschedule and every "book Thursday at
 * ten" hit the same wall.
 *
 * The same five seams the anchor list has to agree across, because an hour is
 * read in exactly the same directions: the resolver, the validator, the tool
 * schema, the answer line that renders it and the fill path that parses it back.
 * ─────────────────────────────────────────────────────────────────────────────
 */
describe('a time of day', () => {
  const hourIn = (iso: string, zone: string) =>
    new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .format(new Date(iso));

  const dayIn = (iso: string, zone: string) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date(iso));

  it('puts the hour on the day the anchor resolved to', () => {
    const resolved = resolveDateExpr({ $date: 'tomorrow', time: '14:00' }, TZ, 'datetime');
    const day = resolveDateExpr({ $date: 'tomorrow' }, TZ, 'date');

    expect(dayIn(resolved, TZ)).toBe(day);
    expect(hourIn(resolved, TZ)).toBe('14:00');
  });

  it('is a WALL CLOCK, not hours added to midnight', () => {
    /*
     * The whole reason `time` is a field rather than `offset: {hours: 14}`.
     *
     * 8 March 2026 is the day Los Angeles springs forward: local midnight is
     * 08:00Z at UTC-8, and adding fourteen hours to that instant lands at
     * 22:00Z — 15:00 local, because the day lost an hour at 02:00. Two o'clock
     * has to be two o'clock.
     */
    const zone = 'America/Los_Angeles';
    const resolved = resolveDateExpr({ $date: '2026-03-08', time: '14:00' }, zone, 'datetime');

    expect(dayIn(resolved, zone)).toBe('2026-03-08');
    expect(hourIn(resolved, zone)).toBe('14:00');
    // And the arithmetic this replaces would have been an hour out.
    expect(new Date(resolved).toISOString()).not.toBe('2026-03-08T22:00:00.000Z');
  });

  it('holds east of Greenwich too', () => {
    const zone = 'Asia/Jerusalem';
    const resolved = resolveDateExpr({ $date: 'thursday', time: '09:30' }, zone, 'datetime');

    expect(hourIn(resolved, zone)).toBe('09:30');
    expect(weekdayOfDate(dayIn(resolved, zone))).toBe('thursday');
  });

  const weekdayOfDate = (iso: string) =>
    ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'][
      new Date(`${iso}T00:00:00Z`).getUTCDay()
    ];

  it('is applied AFTER the offset, so "last Thursday at ten" is that Thursday', () => {
    const zone = 'Asia/Jerusalem';
    const last = resolveDateExpr(
      { $date: 'thursday', offset: { weeks: -1 }, time: '10:00' },
      zone,
      'datetime'
    );
    const next = resolveDateExpr({ $date: 'thursday', time: '10:00' }, zone, 'datetime');

    expect(hourIn(last, zone)).toBe('10:00');
    expect(weekdayOfDate(dayIn(last, zone))).toBe('thursday');
    expect(
      (new Date(`${dayIn(next, zone)}T00:00:00Z`).getTime() -
        new Date(`${dayIn(last, zone)}T00:00:00Z`).getTime()) /
        86_400_000
    ).toBe(7);
  });

  it('takes seconds when they are given, and refuses anything else', () => {
    expect(resolveDateExpr({ $date: '2026-10-30', time: '14:05:30' }, TZ, 'datetime')).toBe(
      '2026-10-30T14:05:30.000Z'
    );

    // A malformed time fails loudly rather than resolving to midnight: an
    // appointment silently moved to 00:00 is found out about by the client.
    for (const time of ['2pm', '25:00', '14:60', '14', 'noon', '']) {
      expect(() => resolveDateExpr({ $date: 'tomorrow', time }, TZ, 'datetime')).toThrow();
    }
  });

  it('is dropped on a date column, which has no hour to hold it', () => {
    // The day is still exactly the day asked for, so refusing the expression
    // would lose a filter that is right about it.
    expect(resolveDateExpr({ $date: '2026-10-30', time: '14:00' }, TZ, 'date')).toBe('2026-10-30');
  });

  it('is accepted by the validator on every anchor', () => {
    for (const anchor of DATE_ANCHORS) {
      const plan = {
        steps: [
          {
            id: 's1',
            op: 'find',
            entity: 'bookings',
            where: [
              { field: 'start_time', op: 'gte', value: { $date: anchor, time: '10:00' } },
            ],
          },
        ],
        answer: { text: 'You have {s1.count} bookings.', primary_step: 's1' },
      } as unknown as Plan;

      expect(validatePlan(plan).filter((p) => /\$date anchor|time of day|inside the day/.test(p))).toEqual(
        []
      );
    }
  });

  it('refuses a malformed time, naming the form', () => {
    const plan = {
      steps: [
        {
          id: 's1',
          op: 'find',
          entity: 'bookings',
          where: [{ field: 'start_time', op: 'gte', value: { $date: 'tomorrow', time: '2pm' } }],
        },
      ],
      answer: { text: 'You have {s1.count} bookings.', primary_step: 's1' },
    } as unknown as Plan;

    const problems = validatePlan(plan).filter((p) => p.includes('time of day'));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('HH:MM');
  });

  /**
   * The measured dead end, and the message that has to end it.
   *
   * A generic "that is not an anchor" listing twenty-one day anchors reads as
   * "say it again without the part you were asked for" — three attempts of that
   * is what the owner paid for. The repair is mechanical, so the message states
   * it: split the day from the hour, and carry the hour over.
   */
  it('tells a full ISO datetime where its hour belongs', () => {
    const plan = {
      steps: [
        {
          id: 's1',
          op: 'find',
          entity: 'bookings',
          where: [
            { field: 'start_time', op: 'gte', value: { $date: '2026-12-11T14:00:00' } },
          ],
        },
      ],
      answer: { text: 'You have {s1.count} bookings.', primary_step: 's1' },
    } as unknown as Plan;

    const problems = validatePlan(plan).filter((p) => p.includes('puts an hour inside the day'));
    expect(problems).toHaveLength(1);
    // The hour it wrote, handed back in the shape that is legal.
    expect(problems[0]).toContain('"time":"14:00"');
  });

  it('is advertised in the tool schema', () => {
    // Un-escaped, so the assertion reads as the JSON the model is shown.
    const described = JSON.stringify(buildPlanTool(['bookings'])).replace(/\\"/g, '"');

    expect(described).toContain('"time":"14:00"');
    // And the shape it must stop reaching for is named, not merely omitted.
    expect(described).toContain('2026-12-11T14:00:00');
  });

  it('is rendered beside the day in the sentence the owner checks', () => {
    const shown = valueLabel(
      'bookings',
      'start_time',
      undefined,
      { $date: 'tomorrow', time: '14:00' },
      'en'
    );
    expect(shown).toBe('tomorrow at 14:00');

    // In every language, or a Hebrew reader reads an English preposition.
    expect(
      valueLabel('bookings', 'start_time', undefined, { $date: 'tomorrow', time: '14:00' }, 'he')
    ).toBe('מחר בשעה 14:00');
  });

  it('is read back out of what a person answers', () => {
    expect(parseSpokenDate('tomorrow at 2pm', 'en', TZ)).toEqual({
      $date: 'tomorrow',
      time: '14:00',
    });
    expect(parseSpokenDate('מחר ב-14:00', 'he', TZ)).toEqual({ $date: 'tomorrow', time: '14:00' });
    expect(parseSpokenDate('Thursday 9:30', 'en', TZ)).toEqual({
      $date: 'thursday',
      time: '09:30',
    });

    // A bare number is NOT an hour: "ב-2" is as likely to be the second of the
    // month, and guessing between them moves an appointment by weeks.
    expect(parseSpokenDate('מחר ב-2', 'he', TZ)).toEqual({ $date: 'tomorrow' });
    // And an hour with no day is not a date at all.
    expect(parseSpokenDate('14:00', 'en', TZ)).toBeNull();
  });
});

describe('east of Greenwich — where the off-by-one lived', () => {
  /*
   * These ran only in UTC, and that is exactly why the bug survived.
   *
   * `today` is local midnight expressed as a UTC instant, so in Asia/Jerusalem
   * it is 21:00Z the PREVIOUS day. Calling getUTCDay() on it answers Monday for
   * a Tuesday — one day of error in every weekday calculation, for everyone
   * ahead of UTC, invisible to a test suite that never leaves UTC.
   *
   * It was not only the new weekday anchors: `start_of_week` and `end_of_week`
   * carried the same line and had been wrong the whole time.
   */
  const ZONES = ['Asia/Jerusalem', 'Pacific/Auckland', 'America/Los_Angeles'];

  /*
   * The resolver returns a CALENDAR DATE, so its weekday is read as one.
   *
   * The first version of this helper formatted noon UTC in the business zone —
   * which is already the next day in Auckland, so it reported Monday for a
   * Sunday and failed a correct resolver. The same mistake the resolver itself
   * had, made again one layer up: a civil fact must not be derived from an
   * instant.
   */
  const weekdayOfDate = (iso: string) =>
    ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'][
      new Date(`${iso}T00:00:00Z`).getUTCDay()
    ];

  it.each(ZONES)('resolves each weekday correctly in %s', (zone) => {
    for (const day of ['sunday', 'wednesday', 'saturday']) {
      const resolved = resolveDateExpr({ $date: day } as DateExpr, zone, 'date');
      expect(weekdayOfDate(resolved)).toBe(day);
    }
  });

  it.each(ZONES)('starts the week on a Sunday in %s', (zone) => {
    const start = resolveDateExpr({ $date: 'start_of_week' } as DateExpr, zone, 'date');
    expect(weekdayOfDate(start)).toBe('sunday');
  });

  it.each(ZONES)('ends the week exactly seven days later in %s', (zone) => {
    const start = resolveDateExpr({ $date: 'start_of_week' } as DateExpr, zone, 'date');
    const end = resolveDateExpr({ $date: 'end_of_week' } as DateExpr, zone, 'date');
    const days =
      (new Date(`${end}T00:00:00Z`).getTime() - new Date(`${start}T00:00:00Z`).getTime()) /
      86_400_000;

    expect(days).toBe(7);
  });

  it('resolves a weekday to today when today IS that weekday', () => {
    const zone = 'Asia/Jerusalem';
    const todayName = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'long' })
      .format(new Date())
      .toLowerCase();

    const resolved = resolveDateExpr({ $date: todayName } as DateExpr, zone, 'date');
    const todayLocal = new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date());

    expect(resolved).toBe(todayLocal);
  });
});
