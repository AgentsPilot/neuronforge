/**
 * The checks that can HOLD a send for the owner's OK (step 4 of the pre-send
 * gate; Learning Loop Phase A, A3-R1, A2-R1).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * SLICE 7 BUILDS THE SLOT, SLICE 8 FILLS IT.
 *
 * From slice 7 the gate CAN hold: when a check returns a reason, the gate
 * records a `hold` decision (the held item, A2-R2) instead of a pass, and the
 * sender sends nothing. Slice 7 registers no check, so in production nothing
 * is held yet; the hold card, the release route and the expiry ship first, so
 * a hold always has somewhere to show (requirement section 13 order).
 *
 * Slice 8 adds the two A3 checks here, for `invoice_chase` and
 * `quote_follow_up` only (OQ-5: the lead jobs run neither). A check is pure
 * reasoning over reads the check makes itself through repositories; it never
 * names a plugin and never sends.
 *
 * A check that THROWS does not let the send through: the gate defers it, so
 * the row waits for a later run (silence never means yes, D-4).
 *
 * Its own module so a test can register a check with `jest.mock` and create a
 * hold the way slice 8 will (the slice 7 acceptance runs on such fixtures).
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/jobs/holdChecks
 */

import type { JobId } from './jobs';

/** How long a held send waits for the owner before it expires, nothing sent (D-4). */
export const HOLD_DAYS = 3;

/** What a check sees: the gate's own input, read user-scoped by the send function (SR-12). */
export interface HoldCheckInput {
  userId: string;
  jobId: JobId;
  entityId: string;
  contactId: string | null;
  sender: string;
  amount?: number | null;
  currency?: string | null;
}

/** The reasons to hold (`amount_over_normal`, `never_paid`, ...), or none to let it pass. */
export type HoldCheck = (input: HoldCheckInput) => Promise<string[]>;

/** Empty in slice 7. Slice 8: `invoice_chase` and `quote_follow_up`. */
export const HOLD_CHECKS: Partial<Record<JobId, HoldCheck>> = {};

/** Run the job's check, if it has one. Throws what the check throws; the gate decides what that means. */
export async function holdReasonsFor(input: HoldCheckInput): Promise<string[]> {
  const check = HOLD_CHECKS[input.jobId];
  if (!check) return [];
  const reasons = await check(input);
  return [...new Set(reasons.filter(reason => typeof reason === 'string' && reason.length > 0))];
}
