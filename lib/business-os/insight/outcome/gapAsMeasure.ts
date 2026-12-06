/**
 * Measuring a finding whose metric has no series, using the gap it belongs to.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THE OUTCOME LOOP MOSTLY SAYS `unmeasurable`
 *
 * Both readings come from `derived_metrics`, and that series exists for only 2
 * of the 11 metric keys live insights name. The metrics engine aggregates
 * `business_events`; most detector metrics are STATES read from module tables,
 * and a state has no series to re-read. So the sweep honestly reports that it
 * cannot tell — which is right, and useless.
 *
 * `findGaps` always has a current answer for those states. It is the second
 * source, and it closes the loop for the findings that matter most: the ones
 * about specific overdue things.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ⚠️ AN ALLOW-LIST, AND IT HAS TO BE
 *
 * The pairing is only valid where the insight's stored COUNT counts THE SAME
 * ROWS its gap counts. That is not generally true:
 *
 *   `cash_ar_overdue`      affected_count = 16 → invoices. Gap counts invoices. ✓
 *   `cash_revenue_at_risk` the finding is MONEY at risk over a gap of 3.        ✗
 *
 * Comparing 8,247 against a gap count of 3 would be the population error this
 * module's own header says it exists to avoid: a numerator and a denominator
 * from different populations, which is how a 275% refund rate happened.
 *
 * ⚠️ THE FIELD, CORRECTED. This note used to read "`cash_ar_overdue`
 * current_value = 16 → invoices ✓", and that was wrong: 16 was its
 * `affected_count`, while `current_value` held ₪4,871.70. Every live
 * `cash_ar_overdue` row holds money in that field, because the detector puts
 * the total there whenever one currency makes a total honest. The loop was
 * therefore comparing money against a count in the one entry this list was
 * built around. `MeasurementService` reads `affectedCount`, which is a count
 * in every detector.
 *
 * So a detector earns a place here only when somebody has checked that its
 * `affected_count` counts the gap's own rows. The list is short on purpose and
 * shrinks rather than grows on a hunch — the same discipline as the
 * `claimType` allow-list, which has a test per removal.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/insight/outcome/gapAsMeasure
 */

import { gapCoveringDetector } from '../coverage/coveredDetectors';
import type { AgentCoverage } from '@/lib/business-os/gaps/coverage';
import type { GapId } from '@/lib/business-os/gaps/types';

/**
 * Detectors whose `affected_count` counts the rows their gap counts.
 *
 * Each entry is a claim somebody verified. `cash_ar_overdue`: `affected_count`
 * is the number of overdue invoices, and `invoice_unpaid` counts overdue
 * invoices. Same rows, same unit — and since 2026-12-05 the same selection,
 * declared once in `payments/overdueReceivables.ts`.
 *
 * Deliberately absent, with the reason:
 *   `cash_revenue_at_risk`  the finding is money, and its gap counts invoices
 *   `cash_ar_aging`         money at risk, bucketed by age, over a different set
 *   `crm_engagement_decay`  the finding is days silent, which no gap counts
 *   every rate / trend      a percentage has no gap count to compare with
 */
export const GAP_MEASURABLE_DETECTORS: Record<string, { gapId: string; unit: 'count' }> = {
  cash_ar_overdue: { gapId: 'invoice_unpaid', unit: 'count' },
  cash_work_unbilled: { gapId: 'booking_unbilled', unit: 'count' },
  conv_followup_overdue: { gapId: 'enquiry_unanswered', unit: 'count' },
};

/**
 * The gap whose size can stand in for this detector's metric, or null.
 *
 * Null is the common and correct answer. It means the sweep should keep
 * reporting `unmeasurable` rather than compare two numbers that do not describe
 * the same thing.
 */
export function gapMeasureFor(detectorId: string): { gapId: string } | null {
  const declared = GAP_MEASURABLE_DETECTORS[detectorId];
  if (!declared) return null;

  /*
   * Cross-checked against the registries rather than trusted.
   *
   * If `automations/catalog.ts` ever says this detector's work belongs to a
   * different gap than the one declared above, the two have drifted and the
   * safe answer is to measure nothing. A silent mismatch here would compare a
   * finding about invoices with a count of something else.
   */
  const fromRegistry = gapCoveringDetector(detectorId);
  if (fromRegistry && fromRegistry !== declared.gapId) return null;

  return { gapId: declared.gapId };
}

/**
 * The gap's current size, as a number the judge can use.
 *
 * `count` rather than `items.length`: the items list is capped for naming and
 * the count is the truth about how many. Reading the capped list would report
 * an improvement that was only ever a page size.
 */
export function gapSize(
  gaps: ReadonlyArray<{ id: string; count: number }>,
  gapId: string
): number | null {
  const gap = gaps.find(candidate => candidate.id === gapId);
  /*
   * A gap absent from the result means it fired for nothing — `findGaps` drops
   * empty gaps — so zero is the honest reading, not "unknown". That matters:
   * zero is the whole point of the measurement, because it is what success
   * looks like.
   */
  if (!gap) return gaps.length > 0 ? 0 : null;

  return Number.isFinite(gap.count) ? gap.count : null;
}

/**
 * Whether a change in this gap could be attributed to the OWNER acting.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * TWO ACTORS, ONE QUEUE, NO ATTRIBUTION.
 *
 * The loop exists to answer "did what she did help". When one of her agents is
 * chasing the same gap, a drop between the two readings has two possible
 * authors and the loop cannot tell them apart: the chaser clears five invoices,
 * the count falls, and the fall is recorded as her action having worked. That
 * is a lesson learned from the wrong teacher, written into the very table that
 * later decides which cards are worth showing her.
 *
 * ⚠️ THIS IS NOT THE POPULATION FIX THE PLAN ASKED FOR, and deliberately not.
 * The plan read the card's filtered list against the loop's unfiltered one and
 * called the loop wrong. But the baseline is `affected_count` for every insight
 * acted on before `gapAtAction` existed, "which is all of them today", and that
 * figure is the DETECTOR's count, which no coverage filter has ever touched.
 * Filtering only the later reading would compare 16 unfiltered invoices against
 * 11 filtered ones and report a five-invoice improvement on a day nothing
 * happened: the population error this module's header exists to prevent, newly
 * introduced in the name of fixing it.
 *
 * So both readings stay unfiltered and agree with each other, and the loop
 * instead declines to measure at all where a second actor makes the answer
 * unknowable. `unmeasurable` is the honest verdict, and this module already
 * prefers it: "No baseline beats a wrong one."
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function attributableToOwner(coverage: AgentCoverage, gapId: string): boolean {
  return !coverage.has(gapId as GapId);
}
