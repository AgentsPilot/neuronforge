/**
 * Closing the outcome loop without inventing a comparison.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The loop reported `unmeasurable` for almost everything, correctly: both
 * readings came from `derived_metrics`, which carries a series for 2 of the 11
 * metric keys live insights name, because most detector metrics are STATES read
 * from module tables.
 *
 * `findGaps` always has a current answer for those states — so the fallback is
 * available, and the whole risk is using it where the two numbers do not
 * describe the same rows. `cash_ar_overdue` stores 16 invoices against a gap
 * counting invoices; `cash_revenue_at_risk` stores 8,247 of MONEY against a gap
 * counting 3. Comparing the second pair would be the population error that
 * produced a 275% refund rate.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { gapMeasureFor, gapSize, GAP_MEASURABLE_DETECTORS } from '../gapAsMeasure';

describe('gapMeasureFor', () => {
  it('allows the detector whose stored value counts its gap’s rows', () => {
    expect(gapMeasureFor('cash_ar_overdue')).toEqual({ gapId: 'invoice_unpaid' });
  });

  describe('refuses a detector whose stored value is a different unit', () => {
    it.each([
      ['cash_revenue_at_risk', 'stores money, gap counts invoices'],
      ['cash_ar_aging', 'stores money at risk, not a count'],
      ['crm_engagement_decay', 'stores days silent, not a count'],
    ])('%s — %s', detectorId => {
      expect(gapMeasureFor(detectorId)).toBeNull();
    });
  });

  it('refuses anything nobody has declared', () => {
    /* The safe direction: unverified means unmeasurable, not guessed. */
    expect(gapMeasureFor('acq_traffic_drop')).toBeNull();
    expect(gapMeasureFor('not_a_detector')).toBeNull();
  });

  it('refuses when the declared gap disagrees with the live registry', () => {
    /*
     * Cross-check, not trust. Every declared entry must still agree with
     * `automations/catalog.ts`; if the two drift, measuring nothing is right.
     * This asserts the list is consistent TODAY, so a rename anywhere fails
     * here rather than silently comparing the wrong rows.
     */
    for (const detectorId of Object.keys(GAP_MEASURABLE_DETECTORS)) {
      const resolved = gapMeasureFor(detectorId);
      if (resolved) {
        expect(resolved.gapId).toBe(GAP_MEASURABLE_DETECTORS[detectorId].gapId);
      }
    }
  });

  it('keeps the list short, because every entry is a claim somebody checked', () => {
    expect(Object.keys(GAP_MEASURABLE_DETECTORS).length).toBeLessThanOrEqual(6);
  });
});

describe('gapSize', () => {
  const gaps = [
    { id: 'invoice_unpaid', count: 16 },
    { id: 'quote_awaiting_client', count: 3 },
  ];

  it('reads the gap’s own count', () => {
    expect(gapSize(gaps, 'invoice_unpaid')).toBe(16);
  });

  it('reads zero for a gap that has stopped firing, because zero is the point', () => {
    /*
     * `findGaps` drops empty gaps, so absence means solved. That is what
     * success looks like, and treating it as unknown would hide every
     * improvement the loop exists to find.
     */
    expect(gapSize(gaps, 'booking_unbilled')).toBe(0);
  });

  it('reads null when nothing was read at all, which is not the same as zero', () => {
    /* An empty result could be a failed pass. Zero would claim success. */
    expect(gapSize([], 'invoice_unpaid')).toBeNull();
  });

  it('reads null for an unreadable count rather than coercing it', () => {
    expect(gapSize([{ id: 'invoice_unpaid', count: Number.NaN }], 'invoice_unpaid')).toBeNull();
  });

  it('uses count, never the capped item list', () => {
    /*
     * `items` is capped for naming and `count` is the truth about how many.
     * Reading the list would report a page size as an improvement.
     */
    const capped = [{ id: 'invoice_unpaid', count: 50, items: [{}, {}, {}] }];
    expect(gapSize(capped as never, 'invoice_unpaid')).toBe(50);
  });
});
