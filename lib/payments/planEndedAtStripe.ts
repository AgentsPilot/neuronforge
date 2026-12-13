/**
 * Why did Stripe end a card plan before it was paid up? (Money fix A-F3.)
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The owner's decision (2026-12-13), on Stripe's own
 * `cancellation_details.reason`:
 *
 *   owner_cancelled  Cancelled in the Stripe dashboard. The remaining unpaid
 *                    periods are closed, exactly as stopping it in the app does.
 *   keep_billing     The card gave up (`payment_failed`), or the plan ran out
 *                    at its own bound with periods unpaid. The client still
 *                    owes them; they are invoiced as before.
 *   unclear          Anything else. Neither billed nor closed: the owner is
 *                    asked.
 *
 * PROVED, NEVER GUESSED. Which reason Stripe gives when a schedule or a
 * `cancel_at` ends a subscription on its own is not confirmed, and it may be
 * `cancellation_requested`, the same as a dashboard cancel. No test clock was
 * run, so "the owner cancelled" needs all three (SA code review A-F3, 2(b)):
 *
 *  - the reason is `cancellation_requested`;
 *  - it ended more than an hour before the `cancel_at` we set (ended AT it is
 *    the bound running out: keep billing);
 *  - it ended more than an hour before the due date of the plan's last open
 *    period, our own bound (a schedule anchored on an early first payment
 *    ends before `cancel_at`, so `cancel_at` alone is not proof).
 *
 * Anything else, including no `cancel_at` (a checkout-sold plan) and
 * "cancel at period end", is `unclear`: the owner decides.
 *
 * Pure: the webhook reads the event, this decides, the webhook writes.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/payments/planEndedAtStripe
 */

export type PlanEndKind = 'owner_cancelled' | 'keep_billing' | 'unclear';

/** On the plan row (`cancel_reason`) when Stripe ended it and it is not clear why. The biller holds its periods. */
export const PLAN_ENDED_UNCLEAR = 'ended_at_stripe_unclear';
/**
 * On the plan row (`cancel_reason`) once the owner answered "keep billing" for
 * an unclear end (SA code review finding 1). Not the hold marker, so the
 * biller invoices the periods; kept distinct so reports can tell her decision
 * from an automatic one.
 */
export const PLAN_ENDED_OWNER_KEPT_BILLING = 'ended_at_stripe_keep_billing';
/** On the plan row (`cancel_reason`) when the owner cancelled it in the Stripe dashboard. */
export const PLAN_STOPPED_IN_STRIPE = 'stopped_in_stripe';

/** How early an end must be, before `cancel_at`, to count as a person's cancel. */
const EARLY_BY_SECONDS = 60 * 60;

/** The fields of a Stripe subscription this reads. All optional: the payload is not trusted to carry them. */
export interface EndedSubscriptionFields {
  cancellation_details?: { reason?: string | null } | null;
  cancel_at?: number | null;
  cancel_at_period_end?: boolean | null;
  ended_at?: number | null;
  canceled_at?: number | null;
}

/** What we know about the plan ourselves, read by the webhook. */
export interface OwnPlanBound {
  /**
   * The due date (unix seconds) of the plan's LAST open period: our own bound,
   * independent of anything Stripe holds. Null when no open period is known.
   */
  lastOpenDue: number | null;
}

/** Does this end need our own bound to be decided? Lets the webhook skip the read otherwise. */
export function needsOwnBound(subscription: EndedSubscriptionFields): boolean {
  return (subscription.cancellation_details?.reason ?? null) === 'cancellation_requested';
}

export function classifyPlanEnd(subscription: EndedSubscriptionFields, own: OwnPlanBound): PlanEndKind {
  const reason = subscription.cancellation_details?.reason ?? null;

  if (reason === 'payment_failed') return 'keep_billing';
  if (reason !== 'cancellation_requested') return 'unclear';

  const cancelAt = typeof subscription.cancel_at === 'number' ? subscription.cancel_at : null;
  const endedAt =
    typeof subscription.ended_at === 'number'
      ? subscription.ended_at
      : typeof subscription.canceled_at === 'number'
        ? subscription.canceled_at
        : null;

  if (endedAt === null || cancelAt === null) return 'unclear';

  /* Ran out at the bound we set: the schedule or `cancel_at` ended it. */
  if (endedAt >= cancelAt - EARLY_BY_SECONDS) return 'keep_billing';

  /*
   * Early against Stripe's `cancel_at` is NOT enough (SA code review A-F3,
   * finding 2): a client who paid period 1 early has a schedule that ends
   * before the `cancel_at` set at creation, so a natural end with a failed
   * last charge also looks early. It must ALSO be well before the due date of
   * the plan's last open period, our own bound. Otherwise the owner decides.
   */
  if (own.lastOpenDue === null) return 'unclear';
  return endedAt < own.lastOpenDue - EARLY_BY_SECONDS ? 'owner_cancelled' : 'unclear';
}
