/**
 * The checks that can HOLD a send for the owner's OK (step 4 of the pre-send
 * gate; Learning Loop Phase A, A3-R1, A2-R1).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * SLICE 7 BUILT THE SLOT, SLICE 8 FILLS IT.
 *
 * When a check returns a reason, the gate records a `hold` decision (the held
 * item, A2-R2) instead of a pass, and the sender sends nothing. The hold card,
 * the release route and the expiry shipped in slice 7, so a hold always has
 * somewhere to show.
 *
 * Slice 8 registers the two A3 checks (`sendChecks.ts`, facts read by
 * `sendCheckFacts.ts`) for the two MONEY jobs only:
 *
 *   invoice_chase     before-due and overdue reminders, the collection agent
 *   quote_follow_up   quote chase, last call, the stalled-deals agent
 *
 * The lead jobs run neither (OQ-5: every new lead has never paid, and a lead
 * message carries no amount). Owner presses never reach a check: the gate
 * records them before step 4 (A3-R3, J-R8). A check is pure reasoning over
 * reads made through repositories; it never names a plugin and never sends.
 *
 * A check that cannot read its facts HOLDS (`check_unreadable`): the owner
 * sees it, nothing goes out unchecked. A check that THROWS (a fault, not a
 * failed read) does not let the send through either: the gate defers it, so
 * the row waits for a later run (silence never means yes, D-4).
 *
 * Its own module so a test can register a check with `jest.mock`, or replace
 * the registry (`testing/noHoldChecks.ts`) where the test is not about checks.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/jobs/holdChecks
 */

import type { JobId } from './jobs';
import { BOOKING_PAID_ON_ANOTHER_INVOICE, evaluateMoneyChecks } from './sendChecks';
import { loadMoneyCheckFacts } from './sendCheckFacts';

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
  /** Every amount the message names, the anchor first (a statement names several, CR8-1). */
  amounts?: ReadonlyArray<{ amount: number | null; currency: string | null }> | null;
}

/** What a check found: the reasons to hold, and what it saw (stored on the decision, A3-R8). */
export interface HoldCheckResult {
  reasons: string[];
  inputs?: Record<string, unknown>;
}

/** The reasons to hold (`amount_over_normal`, `never_paid`, ...), or none to let it pass. */
export type HoldCheck = (input: HoldCheckInput) => Promise<string[] | HoldCheckResult>;

/**
 * The two A3 checks for a money message (slice 8): the amount against the
 * usual amount in the same currency, and whether the client has paid before.
 * Both always run, so both reasons land on one hold when both trip.
 */
export const moneyCheck: HoldCheck = async input => {
  /* Every named amount, each in its own currency (CR8-1); one amount when the message names one. */
  const amounts =
    input.amounts && input.amounts.length > 0 ? input.amounts : [{ amount: input.amount ?? null, currency: input.currency ?? null }];
  /*
   * Money audit #11: a reminder about ONE invoice also asks whether its
   * booking was already paid on another, identical invoice. `invoice_chase`
   * only, and never for an instalment key (`installment:<id>`), which names no
   * invoice. Run inside this check, not as a second registry entry, so the
   * registry still reads `invoice_chase: moneyCheck`.
   */
  const invoiceId = input.jobId === 'invoice_chase' && !input.entityId.includes(':') ? input.entityId : null;
  const facts = await loadMoneyCheckFacts({
    userId: input.userId,
    contactId: input.contactId,
    currencies: amounts.map(item => item.currency),
    ...(invoiceId ? { invoiceId } : {}),
  });
  const result = evaluateMoneyChecks({ amount: input.amount, currency: input.currency, amounts, ...facts });

  /* `string[]`, the shape a hold check returns: the duplicate-bill reason is
     decided from reads, not by the pure checks, so it is not a `SendCheckReason`. */
  const reasons: string[] = [...result.reasons];
  if (facts.bookingPaidElsewhere === true) {
    reasons.push(BOOKING_PAID_ON_ANOTHER_INVOICE);
  } else if (facts.bookingPaidElsewhere === 'unreadable' && !reasons.includes('check_unreadable')) {
    reasons.push('check_unreadable');
  }

  return {
    reasons,
    inputs: {
      ...result.inputs,
      ...(facts.duplicateOfInvoiceId ? { duplicateOfInvoiceId: facts.duplicateOfInvoiceId } : {}),
    },
  };
};

/** The money jobs only (OQ-5). Every other job has no check in Phase A. */
export const HOLD_CHECKS: Partial<Record<JobId, HoldCheck>> = {
  invoice_chase: moneyCheck,
  quote_follow_up: moneyCheck,
};

/** Run the job's check, if it has one. Throws what the check throws; the gate decides what that means. */
export async function runHoldChecks(input: HoldCheckInput): Promise<{ reasons: string[]; inputs: Record<string, unknown> }> {
  const check = HOLD_CHECKS[input.jobId];
  if (!check) return { reasons: [], inputs: {} };
  const found = await check(input);
  const raw = Array.isArray(found) ? found : found.reasons;
  const reasons = [...new Set(raw.filter(reason => typeof reason === 'string' && reason.length > 0))];
  const inputs = Array.isArray(found) ? {} : { ...(found.inputs ?? {}) };
  return { reasons, inputs: { ...inputs, checks: 'run' } };
}

/** The reasons only (slice 7's shape, kept for its callers and tests). */
export async function holdReasonsFor(input: HoldCheckInput): Promise<string[]> {
  return (await runHoldChecks(input)).reasons;
}
