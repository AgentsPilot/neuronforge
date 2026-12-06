/**
 * What "open" means for an insight, in one place.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * `InsightRepository` has always had this list: the statuses at which a finding
 * is still on the owner's dashboard, so a second detection updates that row
 * instead of raising a duplicate beside it.
 *
 * `BaseDetector` now needs the same answer — a finding that is on screen is
 * never on cooldown, because its figures have to follow the data — and two
 * copies of a status list drift the day a status is added. It cannot import the
 * repository (the repository constructs detectors' siblings and the cycle is
 * real), so the list lives here and both import it.
 *
 * Plain data, no imports: this file must stay importable from anywhere.
 *
 * @module lib/business-os/insight/openStatuses
 */

/**
 * Still an OPEN FINDING: raised, maybe read, maybe put off, but neither acted
 * on nor dismissed nor resolved.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY `snoozed` BELONGS HERE, AND WHAT ITS ABSENCE DID
 *
 * This list was `['new', 'viewed']`, which made a snoozed insight invisible to
 * every reader at once, and the consequences compounded:
 *
 *   · `findActive` filters `.in('status', OPEN_STATUSES)` and then
 *     `.or('snoozed_until.is.null,snoozed_until.lt.now')` — a clause that could
 *     never be reached, because the `.in` had already excluded every snoozed
 *     row. So a snooze was not a delay, it was a permanent hide.
 *   · `resolveStaleInsights` never saw the row either, so it could never close.
 *   · `create` looks for an existing open row to update. It did not find the
 *     snoozed one, so when the cooldown expired the detector INSERTED A SECOND
 *     ROW beside it. Snooze was a duplicate generator.
 *   · `isOnCooldown` treated it as closed, which is what let that re-fire
 *     happen at all.
 *
 * The live database already agreed with this reading: the partial index
 * `idx_insights_open_by_user` is declared
 * `WHERE status IN ('new', 'viewed', 'snoozed')`. The index was right and the
 * code was wrong.
 *
 * OPEN IS NOT THE SAME AS VISIBLE. A row with a future `snoozed_until` is an
 * open finding the owner has asked not to see yet, so every DISPLAY read pairs
 * this list with the snooze-expiry filter, and `resolveStaleInsights` refuses
 * to close one whose snooze has not run out. Those are the two places that
 * care about the difference.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export const OPEN_STATUSES = ['new', 'viewed', 'snoozed'] as const;

export type OpenInsightStatus = (typeof OPEN_STATUSES)[number];

/**
 * Is this still an open finding? A null status is not.
 *
 * Derived from the list rather than restated, because the two drifted: this
 * function hardcoded `new || viewed` and would have silently disagreed with
 * `OPEN_STATUSES` the moment a status was added — which is exactly what just
 * happened.
 */
export function isOpenStatus(status: string | null | undefined): boolean {
  return typeof status === 'string' && (OPEN_STATUSES as readonly string[]).includes(status);
}

/**
 * Statuses `create` must UPDATE rather than insert a sibling beside.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WIDER THAN `OPEN_STATUSES`, AND DELIBERATELY SO.
 *
 * Identity and openness are different questions and the code answered both
 * with one list. `automated` — work the owner handed to an agent — is not
 * open: nothing is being asked of them, it must not be swept, and it does not
 * belong in the cooldown logic. But it IS still the row for that detector, so
 * a detector firing again while it exists used to INSERT A SECOND ROW.
 *
 * Measured on the reporting account: `cash_ar_overdue` held an automated row
 * reading 4 invoices / ₪1,500 beside a live one reading 16 / ₪4,871.70, and
 * `conv_pipeline_stuck` one reading 1 contact beside one reading 6. Three such
 * pairs, every stale half dated from whenever the owner pressed the button.
 *
 * Exactly the duplicate-generator `snoozed` was before D5, and the same cause:
 * a status missing from the list `create` matches on.
 *
 * `dismissed` and `acted` stay out. Those are finished decisions by a person,
 * and re-opening one because a detector fired again would overrule them.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export const SAME_FINDING_STATUSES = [...OPEN_STATUSES, 'automated'] as const;
