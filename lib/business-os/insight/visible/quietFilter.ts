/**
 * Leave quiet advisor types off a push surface (learning loop Phase B, B-5).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT IT DOES (SA ruling SB-5)
 *
 * The owner turned a KIND of advice down three times in a row and was asked
 * once whether it is not relevant or just not now. While that type is quiet,
 * its cards are left out of the dashboard carousel and My Day. This is the one
 * place the display rule is written:
 *
 *   1. A card is a candidate to drop only when its OWN `detector_id` is quiet.
 *      A story card is its own type (`correlated_<patternId>`), so quieting a
 *      member detector never hides a story, and quieting a story never hides
 *      its members.
 *   2. The visible set is built from the cards that are NOT quiet. A quiet
 *      parent is therefore absent from it, so its parts find no parent on
 *      screen and stand on their own, exactly as roll-up already does when a
 *      parent did not fire.
 *   3. A quiet card that belongs inside a visible, not-quiet parent is KEPT:
 *      it is a line inside a card the owner did not turn down, and dropping it
 *      would make that card's figures stop adding up.
 *   4. Every other quiet card is dropped.
 *
 * DISPLAY ONLY. The detect run never reads this (quietIsDisplayOnly guard):
 * `resolveStaleInsights` would otherwise close a quiet type's findings
 * (INV-6) and its outcome measurement would stop (DB-4). The rows stay where
 * they are; only the response leaves them out.
 *
 * Pure: no repository, no Supabase, no logger. It decides nothing about WHICH
 * types are quiet; that is `learnQuiet`'s job (one interpreter, SB-3).
 *
 * @module lib/business-os/insight/visible/quietFilter
 */

import { cardThisBelongsInside } from './rollUp';

/** The fields the filter reads; every card shape the GET returns has them. */
export interface QuietFilterCard {
  detector_id?: string | null;
  estimated_impact_usd?: number | string | null;
  process_parameters?: Record<string, unknown> | null;
}

/**
 * The cards to show, in their original order, with quiet types left out
 * (rules 1 to 4 above). An empty quiet set returns the same array.
 */
export function withoutQuiet<T extends QuietFilterCard>(
  cards: T[],
  quietTypes: ReadonlySet<string>
): T[] {
  if (quietTypes.size === 0 || cards.length === 0) return cards;

  const isQuiet = (card: T) => typeof card.detector_id === 'string' && quietTypes.has(card.detector_id);

  /* Rule 2: the visible set is the cards that are not quiet. */
  const visibleNotQuiet = new Set<string>();
  for (const card of cards) {
    if (!isQuiet(card) && typeof card.detector_id === 'string') visibleNotQuiet.add(card.detector_id);
  }

  return cards.filter((card) => {
    if (!isQuiet(card)) return true;
    /* Rule 3: a line inside a parent the owner did not turn down stays. */
    return cardThisBelongsInside(card, visibleNotQuiet) !== null;
  });
}
