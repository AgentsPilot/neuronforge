/**
 * Two parts of a business stopping on the same day is one finding, not two.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Built from the reporting account's real shape, measured 2026-12-04: bookings
 * taken and payments received both ended on 12 November, while invoices kept
 * being issued (10 in the following 21 days). Two cards reported that as
 * "revenue down 74%" and "30 empty hours" and neither could see the other.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import {
  stateOf,
  stoppedTogether,
  QUIET_WEEKS_NEEDED,
  type Series,
} from '../togetherAt';

/** The live shape: ten weeks, the last three empty for two of the series. */
const live = (): Series[] => [
  { key: 'bookings_taken', weekly: [22, 6, 8, 3, 6, 4, 8, 0, 0, 0] },
  { key: 'payments_received', weekly: [8, 8, 4, 9, 12, 2, 6, 0, 0, 0] },
  { key: 'invoices_issued', weekly: [3, 2, 4, 1, 5, 2, 3, 4, 2, 4] },
  { key: 'contacts_added', weekly: [0, 1, 0, 1, 2, 2, 1, 0, 1, 0] },
];

describe('the live account', () => {
  it('finds bookings and payments stopping in the same week', () => {
    const finding = stoppedTogether(live());

    expect(finding).not.toBeNull();
    expect(finding!.stopped).toEqual(['bookings_taken', 'payments_received']);
    expect(finding!.weekIndex).toBe(6);
    expect(finding!.quietWeeks).toBe(3);
  });

  it('names what kept going, because that is what makes it specific', () => {
    /*
     * Without the contrast "your bookings stopped" is indistinguishable from
     * "your records stopped", and only one of those is a business finding.
     */
    expect(stoppedTogether(live())!.stillRunning).toContain('invoices_issued');
  });

  it('is a claim neither card could make alone', () => {
    /*
     * `cash_income_drop` sees only payments and `ops_utilization_low` only the
     * calendar. The shared week is invisible to both.
     */
    const finding = stoppedTogether(live())!;

    expect(finding.stopped).toHaveLength(2);
    expect(new Set(finding.stopped)).toEqual(
      new Set(['bookings_taken', 'payments_received'])
    );
  });
});

describe('one series at a time', () => {
  it('calls a series still running when last week had activity', () => {
    expect(stateOf({ key: 'x', weekly: [1, 2, 3] })).toEqual({ kind: 'running' });
  });

  it('calls it stopped only after enough quiet weeks', () => {
    expect(stateOf({ key: 'x', weekly: [5, 5, 0] }).kind).toBe('running');
    expect(stateOf({ key: 'x', weekly: [5, 5, 0, 0] })).toEqual({
      kind: 'stopped',
      lastActiveIndex: 1,
      quietWeeks: 2,
    });
  });

  it('refuses to call a series that barely existed "stopped"', () => {
    /*
     * One booking ever, then silence, is not a change in the business. Without
     * this a brand-new account would be told everything had stopped.
     */
    expect(stateOf({ key: 'x', weekly: [1, 0, 0, 0] })).toEqual({ kind: 'never' });
  });

  it('treats a series that was always empty as never, not as stopped', () => {
    expect(stateOf({ key: 'x', weekly: [0, 0, 0, 0] })).toEqual({ kind: 'never' });
  });

  it('refuses any claim when a week could not be read', () => {
    /*
     * INV-1. A gap we cannot see into might hold the activity that disproves
     * the stop, and an unreadable week is not a quiet one.
     */
    expect(stateOf({ key: 'x', weekly: [5, 5, null, 0, 0] })).toEqual({ kind: 'unreadable' });
    expect(stateOf({ key: 'x', weekly: [5, 5, NaN, 0, 0] })).toEqual({ kind: 'unreadable' });
  });
});

describe('what it refuses to say', () => {
  it('says nothing when everything stopped at once', () => {
    /*
     * THE REFUSAL THAT MATTERS MOST. No contrast means the likely cause is
     * that nobody is using the system — a closure, a holiday, a broken
     * integration. Worth knowing, and NOT a business finding. Dressing it as
     * one would tell an owner their bookings collapsed when in truth their
     * records did.
     */
    const finding = stoppedTogether([
      { key: 'a', weekly: [5, 5, 0, 0] },
      { key: 'b', weekly: [5, 5, 0, 0] },
      { key: 'c', weekly: [5, 5, 0, 0] },
    ]);

    expect(finding).toBeNull();
  });

  it('says nothing when only one series stopped', () => {
    /* One series falling is what a single detector already reports. */
    expect(
      stoppedTogether([
        { key: 'a', weekly: [5, 5, 0, 0] },
        { key: 'b', weekly: [5, 5, 5, 5] },
      ])
    ).toBeNull();
  });

  it('does not join two series that stopped in different weeks', () => {
    /*
     * "Together" is the entire claim. Two unrelated declines a fortnight apart
     * are two findings, and merging them would invent a connection.
     */
    expect(
      stoppedTogether([
        { key: 'a', weekly: [5, 5, 0, 0, 0, 0] },
        { key: 'b', weekly: [5, 5, 5, 5, 0, 0] },
        { key: 'c', weekly: [5, 5, 5, 5, 5, 5] },
      ])
    ).toBeNull();
  });

  it('says nothing about an empty account', () => {
    expect(stoppedTogether([])).toBeNull();
    expect(
      stoppedTogether([{ key: 'a', weekly: [0, 0, 0] }, { key: 'b', weekly: [1, 1, 1] }])
    ).toBeNull();
  });
});

describe('the thresholds are honest', () => {
  it('needs more than a single slow week', () => {
    expect(QUIET_WEEKS_NEEDED).toBeGreaterThanOrEqual(2);
  });

  it('prefers the bigger group, then the more recent one', () => {
    /* Three stopping together beats two, whenever it happened. */
    const finding = stoppedTogether([
      { key: 'old1', weekly: [5, 5, 0, 0, 0, 0] },
      { key: 'old2', weekly: [5, 5, 0, 0, 0, 0] },
      { key: 'old3', weekly: [5, 5, 0, 0, 0, 0] },
      { key: 'new1', weekly: [5, 5, 5, 5, 0, 0] },
      { key: 'new2', weekly: [5, 5, 5, 5, 0, 0] },
      { key: 'alive', weekly: [5, 5, 5, 5, 5, 5] },
    ]);

    expect(finding!.stopped).toEqual(['old1', 'old2', 'old3']);
  });
});
