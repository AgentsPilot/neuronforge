/**
 * The week range of the admin learning-loop measures (B2-R5, SA W-Q6).
 */

import { MAX_WEEKS, mondayOf, parseUtcDate, resolveWeeks } from '../weekRange';

/* Wednesday 2026-12-09, 15:30 UTC. Its Monday is 2026-12-07. */
const NOW = new Date('2026-12-09T15:30:00.000Z');

describe('mondayOf', () => {
  it.each([
    ['2026-12-07T00:00:00.000Z', '2026-12-07T00:00:00.000Z'],
    ['2026-12-09T15:30:00.000Z', '2026-12-07T00:00:00.000Z'],
    ['2026-12-13T23:59:59.999Z', '2026-12-07T00:00:00.000Z'],
    ['2026-12-14T00:00:00.000Z', '2026-12-14T00:00:00.000Z'],
  ])('%s → %s', (at, monday) => {
    expect(mondayOf(new Date(at)).toISOString()).toBe(monday);
  });
});

describe('parseUtcDate', () => {
  it('accepts a real date and refuses a rolled-over or malformed one', () => {
    expect(parseUtcDate('2026-02-28')?.toISOString()).toBe('2026-02-28T00:00:00.000Z');
    expect(parseUtcDate('2026-02-30')).toBeNull();
    expect(parseUtcDate('2026-13-01')).toBeNull();
    expect(parseUtcDate('2026-1-01')).toBeNull();
    expect(parseUtcDate('yesterday')).toBeNull();
  });
});

describe('resolveWeeks: last N complete UTC weeks', () => {
  it('12 complete weeks, Monday aligned, ending with the last complete week, plus this week so far', () => {
    const resolved = resolveWeeks({ weeks: 12 }, NOW);
    expect(resolved.mode).toBe('weeks');
    expect(resolved.weeks).toHaveLength(12);
    expect(resolved.weeks[11]).toMatchObject({
      index: 12,
      start: '2026-11-30T00:00:00.000Z',
      end: '2026-12-07T00:00:00.000Z',
      label: '2026-11-30 to 2026-12-06 (UTC)',
      partial: false,
    });
    expect(resolved.weeks[0].start).toBe('2026-09-14T00:00:00.000Z');
    for (const week of resolved.weeks) expect(new Date(week.start).getUTCDay()).toBe(1);

    expect(resolved.thisWeekSoFar).toMatchObject({
      start: '2026-12-07T00:00:00.000Z',
      end: NOW.toISOString(),
      label: 'This week so far: 2026-12-07 to 2026-12-09 (UTC)',
      partial: true,
    });
    expect(resolved.since).toBe('2026-09-14T00:00:00.000Z');
    expect(resolved.until).toBe(NOW.toISOString());
  });

  it('4 weeks gives 4', () => {
    expect(resolveWeeks({ weeks: 4 }, NOW).weeks.map(w => w.start)).toEqual([
      '2026-11-09T00:00:00.000Z',
      '2026-11-16T00:00:00.000Z',
      '2026-11-23T00:00:00.000Z',
      '2026-11-30T00:00:00.000Z',
    ]);
  });

  it('clamps an out-of-range count instead of looping', () => {
    expect(resolveWeeks({ weeks: 99 }, NOW).weeks).toHaveLength(MAX_WEEKS);
    expect(resolveWeeks({ weeks: -3 }, NOW).weeks).toHaveLength(1);
  });
});

describe('resolveWeeks: from a date', () => {
  it('7-day blocks from the date, numbered, the last partial and labelled so', () => {
    const resolved = resolveWeeks({ from: '2026-11-25' }, NOW);
    expect(resolved.mode).toBe('from');
    expect(resolved.thisWeekSoFar).toBeNull();
    expect(resolved.weeks).toEqual([
      {
        index: 1,
        start: '2026-11-25T00:00:00.000Z',
        end: '2026-12-02T00:00:00.000Z',
        label: 'Week 1: 2026-11-25 to 2026-12-01 (UTC)',
        partial: false,
      },
      {
        index: 2,
        start: '2026-12-02T00:00:00.000Z',
        end: '2026-12-09T00:00:00.000Z',
        label: 'Week 2: 2026-12-02 to 2026-12-08 (UTC)',
        partial: false,
      },
      {
        index: 3,
        start: '2026-12-09T00:00:00.000Z',
        end: NOW.toISOString(),
        label: 'Week 3: 2026-12-09 to 2026-12-09 (UTC), so far',
        partial: true,
      },
    ]);
  });

  it('more than 12 weeks back: the FIRST 12 blocks from the date (W-Q6), none partial', () => {
    const resolved = resolveWeeks({ from: '2026-06-01' }, NOW);
    expect(resolved.weeks).toHaveLength(12);
    expect(resolved.weeks[0].start).toBe('2026-06-01T00:00:00.000Z');
    expect(resolved.weeks[11]).toMatchObject({ index: 12, start: '2026-08-17T00:00:00.000Z', partial: false });
    expect(resolved.weeks[1].label).toBe('Week 2: 2026-06-08 to 2026-06-14 (UTC)');
    expect(resolved.until).toBe('2026-08-24T00:00:00.000Z');
  });

  it('a date inside the current week: one partial block', () => {
    const resolved = resolveWeeks({ from: '2026-12-08' }, NOW);
    expect(resolved.weeks).toHaveLength(1);
    expect(resolved.weeks[0]).toMatchObject({ index: 1, start: '2026-12-08T00:00:00.000Z', end: NOW.toISOString(), partial: true });
  });
});
