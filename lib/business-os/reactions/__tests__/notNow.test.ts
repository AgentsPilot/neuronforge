/**
 * How long "Not now" hides a Needs-you row (Learning Loop Phase A, slice 6,
 * A1-R7; SA ruling R-6): until the start of the next business-local day from
 * `user_preferences.timezone`, or 24 hours when it is NULL ("not asked").
 */

import { exposureDayFor, hiddenUntilFor, hideKey } from '../notNow';

describe('hiddenUntilFor', () => {
  it('the next business-local midnight, in the business clock (Jerusalem, UTC+2 in December)', () => {
    expect(hiddenUntilFor(new Date('2026-12-08T10:00:00.000Z'), 'Asia/Jerusalem')).toBe('2026-12-08T22:00:00.000Z');
  });

  it('a business whose day has already turned: the midnight after that (Tokyo, UTC+9)', () => {
    /* 20:00 UTC on the 8th is 05:00 on the 9th in Tokyo, so the row returns at midnight on the 10th. */
    expect(hiddenUntilFor(new Date('2026-12-08T20:00:00.000Z'), 'Asia/Tokyo')).toBe('2026-12-09T15:00:00.000Z');
  });

  it('a business behind UTC (New York, UTC-5 in December)', () => {
    expect(hiddenUntilFor(new Date('2026-12-08T10:00:00.000Z'), 'America/New_York')).toBe('2026-12-09T05:00:00.000Z');
  });

  it('NULL timezone means "not asked": 24 hours, never midnight UTC', () => {
    expect(hiddenUntilFor(new Date('2026-12-08T23:59:00.000Z'), null)).toBe('2026-12-09T23:59:00.000Z');
  });

  it('a stored zone that does not resolve is as unknown as NULL: 24 hours, never midnight UTC (SA code review)', () => {
    const at = new Date('2026-12-08T23:59:30.000Z');
    expect(hiddenUntilFor(at, 'Not/AZone')).toBe('2026-12-09T23:59:30.000Z');
  });

  it('is always in the future and at most a day and an hour away', () => {
    for (const zone of ['UTC', 'Asia/Jerusalem', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', null]) {
      for (const hour of [0, 6, 12, 18, 23]) {
        const at = new Date(Date.UTC(2026, 11, 8, hour, 30));
        const gap = new Date(hiddenUntilFor(at, zone)).getTime() - at.getTime();
        expect([zone, hour, gap > 0 && gap <= 25 * 3_600_000]).toEqual([zone, hour, true]);
      }
    }
  });
});

describe('exposureDayFor and hideKey', () => {
  it('the business-local day, UTC when no zone was set', () => {
    expect(exposureDayFor(new Date('2026-12-08T23:30:00.000Z'), 'Asia/Jerusalem')).toBe('2026-12-09');
    expect(exposureDayFor(new Date('2026-12-08T23:30:00.000Z'), null)).toBe('2026-12-08');
  });

  it('a hidden row and a shown row match on gap, contact and entity', () => {
    expect(hideKey('quote_unsent', 'c1', 'p1')).toBe(hideKey('quote_unsent', 'c1', 'p1'));
    expect(hideKey('quote_unsent', 'c1', null)).toBe(hideKey('quote_unsent', 'c1', undefined));
    expect(hideKey('quote_unsent', 'c1', 'p1')).not.toBe(hideKey('quote_expired', 'c1', 'p1'));
  });
});
