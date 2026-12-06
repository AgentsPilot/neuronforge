/**
 * Attach the hand-off to a money finding, as data a card can read.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHERE THIS SITS, AND WHY NOT IN THE DETECTOR
 *
 * Downstream of `evaluate`, deliberately. A detector that returned `null` — or
 * a smaller count — because an agent covers the work would silently disable the
 * automation that was covering it: `AutomationManager.runDueAutomations` re-runs
 * the detector to decide whether to queue, and `LeadResponseDispatchService`
 * builds its queue from the same `findGaps` call. Suppression upstream starves
 * the thing the suppression claims is handling the work.
 *
 * So the detector still reports all sixteen invoices, and this adds the split
 * beside it. Nothing is hidden; the card gains the ability to say which two.
 *
 * ⚠️ `affectedCount` IS NOT CHANGED HERE. It feeds the card title AND
 * `restateIfChanged`, so moving it to the uncovered count would make the stored
 * figure disagree with the detection the next run compares against. The bands
 * are additive; whoever renders the card decides which number to lead with.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/insight/coverage/coverageBands
 */

import { splitByCoverage, type CoverableItem } from './splitByCoverage';
import type { BandMoney } from './splitByCoverage';
import type { OutstandingInvoice } from '../state/BusinessState';

/** The shape attached to a detection's `processParameters.coverage`. */
export interface CoverageBandsParameter {
  /** The owner's own last day, or null when nothing covers this work. */
  covered_to_day: number | null;
  needs_you: { count: number; by_currency: BandMoney[]; unreadable_money: number };
  being_chased: { count: number; by_currency: BandMoney[]; unreadable_money: number };
  /**
   * How many of `needs_you` an agent used to hold and has now passed.
   *
   * Separate from "nothing covers this" because the two want different
   * sentences: "your chaser stops at day 60 and these are past it" is a
   * different thing to tell an owner than "nothing is chasing these at all".
   */
  past_the_agent: number;
}

/**
 * Bands for a finding about specific invoices, or null when they do not apply.
 *
 * Returns null rather than empty bands whenever the split would be a claim we
 * cannot support: a finding about no particular invoice, or one whose invoices
 * are not in the snapshot. An empty band reads as "nothing needs you", which is
 * the opposite of "we could not tell".
 */
export function coverageBandsFor(
  affectedEntityIds: readonly string[] | undefined,
  outstanding: readonly OutstandingInvoice[],
  coveredToDay: number | null
): CoverageBandsParameter | null {
  if (!affectedEntityIds || affectedEntityIds.length === 0) return null;

  const wanted = new Set(affectedEntityIds);
  const items: CoverableItem[] = outstanding
    .filter(invoice => wanted.has(invoice.id))
    .map(invoice => ({
      id: invoice.id,
      ageDays: invoice.ageDays,
      amount: invoice.amount,
      currency: invoice.currency,
    }));

  /*
   * None of the finding's invoices are in the snapshot. Could mean the read was
   * truncated, or the finding is about something else entirely — either way
   * there is nothing to split and saying "0 need you" would be false.
   */
  if (items.length === 0) return null;

  const split = splitByCoverage(items, coveredToDay);

  return {
    covered_to_day: split.coveredToDay,
    needs_you: {
      count: split.needsYou.count,
      by_currency: split.needsYou.byCurrency,
      unreadable_money: split.needsYou.unreadableMoney,
    },
    being_chased: {
      count: split.beingChased.count,
      by_currency: split.beingChased.byCurrency,
      unreadable_money: split.beingChased.unreadableMoney,
    },
    past_the_agent: split.pastTheAgent.length,
  };
}
