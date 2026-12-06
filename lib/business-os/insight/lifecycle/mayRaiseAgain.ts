/**
 * May a detection be raised or refreshed right now? One answer, two callers.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS FILE EXISTS
 *
 * Two places asked the same question and gave different answers.
 *
 * `BaseDetector.isOnCooldown` was corrected on 2026-11-15 to ask it properly:
 * a finding that is OPEN is never on cooldown, because its figures have to
 * follow the data, and the window is measured from `detected_at` — how recently
 * a finding was made is a fact about the finding, not about whether anybody has
 * looked at it.
 *
 * `InsightPrioritizer.applyCooldowns` was not corrected, and still asked the old
 * question: is there a row whose `last_surfaced_at` is inside the window? Every
 * dashboard GET stamps that column, so an owner who opens My Advisor keeps their
 * card's wording and amount AS FIRST WRITTEN — the detection is dropped before
 * `createBatch` ever sees it, so `restateIfChanged` never runs. Live surface
 * counts of 400 to 600 in a few days are each one more week of that.
 *
 * So the rule lives here, pure, and both call it. `last_surfaced_at` has now
 * caused this bug twice in opposite directions — once by being null and letting
 * a weekly detector re-fire every fifteen minutes, once by being stamped and
 * freezing a card — which is the argument for it not deciding this at all.
 *
 * Plain data in, boolean out: no clock of its own, no I/O, no imports beyond the
 * status list it shares with the repository.
 *
 * @module lib/business-os/insight/lifecycle/mayRaiseAgain
 */

import { isOpenStatus } from '../openStatuses';

/** The newest insight row for one detector, as both callers can select it. */
export interface LatestInsightForDetector {
  status?: string | null;
  /** When the finding was made. The authority for the cooldown window. */
  detected_at?: string | null;
  /** Fallback only, for rows written before `detected_at` was set. */
  created_at?: string | null;
}

/**
 * True when a fresh detection should be allowed through.
 *
 * Every uncertain case returns TRUE, deliberately. A detection wrongly allowed
 * updates a row the owner can see; a detection wrongly suppressed leaves a
 * stale figure on screen with nothing to reveal it. Those costs are not
 * symmetric, so the unknowns fail toward evaluating.
 */
export function mayRaiseAgain(
  latest: LatestInsightForDetector | null | undefined,
  cooldownHours: number,
  now: Date
): boolean {
  /* Nothing raised before: nothing to be on cooldown from. */
  if (!latest) return true;

  /*
   * On screen right now — or snoozed, which is still an open finding whose
   * figures must be current for when the snooze expires. Evaluate, so the
   * existing row is refreshed rather than left as first written.
   */
  if (isOpenStatus(latest.status)) return true;

  const raisedAtValue = latest.detected_at ?? latest.created_at;
  /* A row with neither stamp is not evidence of a recent finding. */
  if (!raisedAtValue) return true;

  const raisedAt = new Date(raisedAtValue);
  if (Number.isNaN(raisedAt.getTime())) return true;

  /* A non-finite or negative window is a misconfiguration, not a reason to go quiet. */
  if (!Number.isFinite(cooldownHours) || cooldownHours <= 0) return true;

  const cooldownEnds = raisedAt.getTime() + cooldownHours * 60 * 60 * 1000;
  return now.getTime() >= cooldownEnds;
}
