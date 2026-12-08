/**
 * From when each learning-loop measure has data (learning loop Phase B, B2-R8).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * CODE CONSTANTS, NOT THE EARLIEST ROW
 *
 * Each source started being written by one Phase A (or Phase B) slice. A week
 * before that deploy has no rows because nothing recorded them, not because
 * nothing happened, so it must read "not measured", never 0. The constants are
 * NOT derived from the earliest stored row: on a quiet account that would move
 * the start to the first time anything happened and call every earlier week
 * "not measured" for the wrong reason (SA).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE DATE IS THE FIRST FULL UTC DAY AFTER READY (SA CR-B1-2, ruling 10)
 *
 * Each date is the first UTC day that STARTS at or after the Ready time of the
 * deployment that put the writer live (ENV-B0 records the commit, the PR and
 * the Ready time in the workplan, §3.4). Round UP, never down: a part-day
 * before the writer was live is "not measured", never counted. Measure 6 is
 * why: the claim (#764) existed before the G-1 records (#774), so an enquiry
 * rightly skipped earlier on the day #774 shipped has no record and would read
 * as a miss.
 *
 * Two edges, both applied by `weeklyMeasures.ts`:
 *   - a week that ends on or before the date is `not_measured` (`isCounted`);
 *   - inside the week that holds the date, only rows at or after it count
 *     (`isCountedAt`), by each measure's own anchor: the reaction's
 *     `created_at` (1 to 3, items shown), the hold's `resolved_at` (4), the
 *     later message's `created_at` (5), the first enquiry's `created_at` (6).
 *
 * A measure counts from the later of its sources' dates (a figure mixing a
 * source that had begun with one that had not would be neither).
 *
 * @module lib/business-os/learning-loop/countedSince
 */

/** The sources the six measures read, each with the day its writer shipped. */
export const SOURCE_COUNTED_SINCE = {
  /** Needs-you reactions and exposures (measures 1 to 3, items shown): #768 (574a7493), Ready 2026-12-08 16:32:53 UTC. */
  needsYouReactions: '2026-12-09',
  /** Held-item reactions (measures 1 to 3, items shown): #771 (01814337), Ready 2026-12-08 17:39:15 UTC. */
  heldReactions: '2026-12-09',
  /** Needs-you `expired` for `enquiry_unanswered` (measure 3): #771, slice 7 (C7-2), the same deploy. */
  needsYouAgedOut: '2026-12-09',
  /** Advisor reactions (measure 3): legacy rows since 2026-09, so no start is needed. */
  advisorReactions: null,
  /** Gate decisions, money and quote jobs (measure 5): #767 (378de024), Ready 2026-12-08 14:38:43 UTC. */
  gateDecisionsMoney: '2026-12-09',
  /** Gate decisions, every other job (measure 5): #768 (574a7493), Ready 2026-12-08 16:32:53 UTC. */
  gateDecisionsOther: '2026-12-09',
  /** Holds with a reason (measure 4): #772 (9b2f56a9), slice 8, the first slice that can hold; Ready 2026-12-08 20:19:31 UTC. */
  holds: '2026-12-09',
  /** The lead alert claim (measure 6 numerator): #764 (b66eceb1), slice 3; Ready 2026-12-08 03:19:11 UTC. */
  leadAlertClaim: '2026-12-09',
  /** G-1 non-alert records (measure 6): #774 (3c21177e), Phase B slice B-0; Ready 2026-12-08 22:20:53 UTC. */
  leadAlertNotSent: '2026-12-09',
} as const;

/** The later of two `YYYY-MM-DD` dates, either may be null (no start). */
function later(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return a > b ? a : b;
}

/**
 * Per measure, the day its figures start: the LATEST of the sources it needs,
 * because a figure mixing a source that had begun with one that had not would
 * be neither. Measure 3 is split by item kind, so each kind keeps its own.
 */
export const MEASURE_COUNTED_SINCE = {
  cleanApproval: later(SOURCE_COUNTED_SINCE.needsYouReactions, SOURCE_COUNTED_SINCE.heldReactions),
  editRate: later(SOURCE_COUNTED_SINCE.needsYouReactions, SOURCE_COUNTED_SINCE.heldReactions),
  dismissals: {
    advisor: SOURCE_COUNTED_SINCE.advisorReactions,
    needsYou: later(SOURCE_COUNTED_SINCE.needsYouReactions, SOURCE_COUNTED_SINCE.needsYouAgedOut),
    held: SOURCE_COUNTED_SINCE.heldReactions,
  },
  holdPrecision: SOURCE_COUNTED_SINCE.holds,
  doubleContact: later(SOURCE_COUNTED_SINCE.gateDecisionsMoney, SOURCE_COUNTED_SINCE.gateDecisionsOther),
  leadAlertReach: later(SOURCE_COUNTED_SINCE.leadAlertClaim, SOURCE_COUNTED_SINCE.leadAlertNotSent),
  itemsShown: later(SOURCE_COUNTED_SINCE.needsYouReactions, SOURCE_COUNTED_SINCE.heldReactions),
} as const;

/**
 * Is a week counted for a measure that starts on `since`? A week ending on or
 * before 00:00 UTC of `since` has no data by construction. `since` null means
 * the source has no start (always counted).
 */
export function isCounted(since: string | null, weekEndIso: string): boolean {
  if (since === null) return true;
  return weekEndIso > `${since}T00:00:00.000Z`;
}

/**
 * Is a row at `rowIso` counted for a measure that starts on `since`? Rows
 * before 00:00 UTC of the date are not (CR-B1-2), even inside a counted week.
 * Compared as instants: PostgREST's `+00:00` times do not sort as text
 * against `Z` times.
 */
export function isCountedAt(since: string | null, rowIso: string): boolean {
  if (since === null) return true;
  return Date.parse(rowIso) >= Date.parse(`${since}T00:00:00.000Z`);
}
