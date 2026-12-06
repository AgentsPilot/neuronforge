/**
 * The `detector_id` a correlated card carries, in one place.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY ONE PLACE
 *
 * `correlated_${patternId}` was built twice inside `createCorrelatedInsight`
 * and needed to be built a third time by the detection cron, which is the
 * shape that produced the bug it is now needed for.
 *
 * THE BUG. The cron closes stale insights with
 * `resolveStaleInsights(userId, [...ranDetectorIds, ...silentIds])`, and
 * `ranDetectorIds` comes from `detections.map(d => d.detectorId)` — a list no
 * `correlated_*` id can ever appear in, because no detector emits one. So every
 * correlated card was resolved at the end of the very run that created it, and
 * the next run inserted a fresh one and paid for a fresh LLM narration.
 *
 * Measured live on 2026-12-03: 39 rows, 26 `pipeline_stall` and 13
 * `cash_flow_warning`, every single one created and resolved inside one run,
 * none ever open. 39 narrations for cards nobody saw.
 *
 * Plain string in, plain string out: no imports, so anything may use it.
 *
 * @module lib/business-os/insight/correlation/correlatedDetectorId
 */

/** The prefix that marks a card as composed rather than detected. */
export const CORRELATED_DETECTOR_PREFIX = 'correlated_';

/** The `detector_id` stored on the card a correlation pattern produces. */
export function correlatedDetectorId(patternId: string): string {
  return `${CORRELATED_DETECTOR_PREFIX}${patternId}`;
}

/** Is this id a composed card's rather than a real detector's? */
export function isCorrelatedDetectorId(detectorId: string | null | undefined): boolean {
  return typeof detectorId === 'string' && detectorId.startsWith(CORRELATED_DETECTOR_PREFIX);
}
