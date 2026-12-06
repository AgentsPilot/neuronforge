/**
 * Which findings are parts of a bigger one, declared rather than guessed.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE COMPLAINT
 *
 * "You keep adding duplicated cards. I'm not following. As a business owner I
 * do not know what is going on now. Few cards on the same issue separated."
 *
 * Thirteen cards for about seven problems. Four of them were the same unpaid
 * invoices at four different totals, and four were the same nine people seen
 * four ways. Nothing was duplicated in the database and every figure was
 * individually right; they were SLICES of one thing presented as siblings.
 *
 * Measured on the reporting account, the money family is a clean partition and
 * nothing in the product said so:
 *
 *   everything outstanding        ₪8,246.69   cash_revenue_at_risk
 *     not yet due (6 `sent`)      ₪2,074.99
 *     overdue (16)                ₪4,871.70   cash_ar_overdue
 *       60+ days (3)              ₪1,000      cash_ar_aging
 *     instalments                 ₪1,300
 *
 * 4,871.70 + 2,074.99 = 6,946.69, which is exactly the broad card's own
 * `invoice_owed`. The totals never disagreed; they were differently scoped and
 * the cards never said which scope.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY NOT THE ENTITY PARTITION, WHICH ALREADY EXISTS
 *
 * `entityPartition.ts` derives nesting from `affected_entity_ids`, and for
 * this family it gets the direction BACKWARDS. `cash_revenue_at_risk` stores
 * only the invoice ids its chase can act on — the same 16 as `cash_ar_overdue`
 * — while its money also covers instalments and invoices that are not overdue.
 * By ids the two look identical, so whichever ranked higher was called the
 * parent, and the broader card was folded into the narrower one.
 *
 * Entity nesting does not imply money nesting. That mistake has already been
 * made once today, in a caption claiming "already counted in X, not money on
 * top of it" about a card carrying ₪1,300 that genuinely was on top.
 *
 * So the hierarchy is DECLARED. It is a fact about what the detectors measure,
 * known when they were written, and not recoverable from their output.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THIS HIDES NO FINDING
 *
 * A rolled-up detector still runs, still stores its row, still keeps its own
 * figures and its own coverage. INV-6: a card the run stops mentioning gets
 * resolved by the next sweep as though the condition were false. What changes
 * is only that the owner reads it as a LINE INSIDE its parent instead of as a
 * rival card with a rival total.
 *
 * And only when the parent is actually on screen. A part whose parent did not
 * fire this run stands on its own, because the alternative is silence.
 *
 * Pure, no imports: a map and two lookups.
 *
 * @module lib/business-os/insight/visible/rollUp
 */

/**
 * Part -> the broader finding it is a slice of.
 *
 * Deliberately shallow and deliberately short. Every entry is a claim that one
 * detector measures a SUBSET of what another measures, and a wrong entry hides
 * a real finding inside an unrelated card, so nothing goes in without that
 * being demonstrably true of the numbers.
 */
export const ROLLS_UP_INTO: Readonly<Record<string, string>> = {
  /*
   * MONEY. `cash_revenue_at_risk` is everything outstanding of all three
   * kinds — its own comment calls the others "the invoices alone, because
   * that is all the chase can act on". Overdue is a subset of outstanding;
   * 60-plus-days is a subset of overdue.
   */
  cash_ar_overdue: 'cash_revenue_at_risk',
  cash_ar_aging: 'cash_ar_overdue',

  /*
   * PEOPLE. `correlated_pipeline_stall` is the pattern built FROM these, and
   * it already stores the union of their contacts (9 on the reporting
   * account, against 24 if the four are added up). It is the only one of the
   * five that counts each person once.
   *
   * `crm_cold_leads` is deliberately NOT here. A cold lead is somebody who
   * never engaged; the other three are people mid-conversation who stopped.
   * They overlap on this account and that is a fact about the data, not about
   * what the detectors mean — and the agent that answers cold leads
   * (`follow_up_new_enquiries`) is a different agent from the one answering
   * the rest. Folding it would put two different hand-offs under one heading.
   */
  conv_pipeline_stuck: 'correlated_pipeline_stall',
  conv_no_next_step: 'correlated_pipeline_stall',
  sales_stalled: 'correlated_pipeline_stall',
};

/** The broader finding this one is a part of, or null. */
export function parentOf(detectorId: string): string | null {
  return ROLLS_UP_INTO[detectorId] ?? null;
}

/**
 * Of these visible detectors, the ones to draw as cards in their own right.
 *
 * A part is folded only when its parent is in the same visible set. Walks up
 * the chain, so `cash_ar_aging` folds away when `cash_revenue_at_risk` is
 * present even though its declared parent `cash_ar_overdue` folded too.
 *
 * A cycle cannot hang this: the walk is bounded by the number of entries it
 * has already seen.
 */
export function foldsIntoVisibleParent(
  detectorId: string,
  visibleDetectorIds: ReadonlySet<string>
): string | null {
  const seen = new Set<string>([detectorId]);
  let current = parentOf(detectorId);
  /*
   * The HIGHEST visible ancestor, not the first one found.
   *
   * Returning the first was wrong and a test caught it: `cash_ar_aging`
   * attached to `cash_ar_overdue`, which is itself folded into
   * `cash_revenue_at_risk` — so the aging slice would have been filed inside
   * a card that is never drawn, and vanished. Walking to the top and keeping
   * the last visible one lands it on the card the owner actually sees.
   */
  let highestVisible: string | null = null;

  while (current !== null && !seen.has(current)) {
    if (visibleDetectorIds.has(current)) highestVisible = current;
    seen.add(current);
    current = parentOf(current);
  }

  return highestVisible;
}

/**
 * The card this one belongs inside, from either rule, or null.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * TWO RULES, AND THE SECOND ONLY WHERE IT IS SAFE.
 *
 * 1. DECLARED (`ROLLS_UP_INTO`). A fact about what the detectors measure,
 *    known when they were written. Needed for money, where one card's total
 *    genuinely contains another's.
 *
 * 2. MEASURED (`entity_partition.subset_of`), and ONLY for a card carrying no
 *    money figure. Where every one of a card's people already appears on
 *    another card, the two are about one group and showing both is the
 *    duplication the owner reported.
 *
 * THE MONEY GUARD IS THE WHOLE POINT OF THE SECOND RULE'S CONDITION.
 * `affected_entity_ids` and the amount answer different questions:
 * `cash_revenue_at_risk` stores the sixteen invoices its chase can act on
 * while its ₪8,246.69 also covers instalments and invoices not yet due. By
 * ids it looks identical to `cash_ar_overdue`; by money it contains it. A
 * caption asserting that nesting from ids alone has already been written once
 * today and was false. So a card with a figure folds only where a human
 * declared the containment.
 *
 * The declared rule wins when both apply, because it describes meaning and
 * the measured one describes this week's data.
 */
export function cardThisBelongsInside(
  insight: {
    detector_id?: string | null;
    estimated_impact_usd?: number | string | null;
    process_parameters?: Record<string, unknown> | null;
  },
  visibleDetectorIds: ReadonlySet<string>
): string | null {
  const detectorId = insight.detector_id;
  if (typeof detectorId !== 'string') return null;

  const declared = foldsIntoVisibleParent(detectorId, visibleDetectorIds);
  if (declared !== null) return declared;

  /* A figure of any size means the money rule applies and the measured one does not. */
  const raw = insight.estimated_impact_usd;
  const amount = raw === null || raw === undefined ? 0 : parseFloat(String(raw));
  if (Number.isFinite(amount) && amount > 0) return null;

  const partition = (insight.process_parameters ?? {})['entity_partition'] as
    | { subset_of?: string | null }
    | undefined;
  const subsetOf = partition?.subset_of;
  if (typeof subsetOf !== 'string' || !visibleDetectorIds.has(subsetOf)) return null;

  /*
   * And never inside something that is itself folding away, or the card lands
   * on a parent nobody draws — the bug a test caught in
   * `foldsIntoVisibleParent` and the same one would reappear here.
   */
  return foldsIntoVisibleParent(subsetOf, visibleDetectorIds) === null ? subsetOf : null;
}
