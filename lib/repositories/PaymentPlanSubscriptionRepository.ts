/**
 * A client's live payment plan, as this platform records it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Stripe executes the schedule — it charges each period, retries a decline,
 * chases an expiring card, handles SCA. This table is the local record every
 * read goes through, because insights, detectors and the money list query
 * Postgres, and a detector that made a network call per plan would be slow,
 * rate-limited, and unavailable exactly when Stripe is.
 *
 * ORDER OF WRITES: the row is created BEFORE Stripe is called, in `pending`,
 * and the Stripe references are filled in afterwards. A crash mid-flight then
 * leaves evidence of an attempt rather than an invisible half-made plan — the
 * same rule the refund ledger follows, for the same reason.
 *
 * NO CARD DATA. Only Stripe references and the display metadata Stripe reports
 * back: brand, last four, expiry. Expiry earns its place beyond display — it
 * makes "this card expires before their final payment" something an insight can
 * find, rather than something discovered when the charge fails.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/repositories/PaymentPlanSubscriptionRepository
 */

import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';
import { supabaseServer } from '@/lib/supabaseServer';
import { PLAN_STOPPED_STATUSES } from '@/lib/payments/planStatus';
import { PLAN_ENDED_OWNER_KEPT_BILLING, PLAN_ENDED_UNCLEAR } from '@/lib/payments/planEndedAtStripe';
import type { CancelledBy } from '@/lib/business-os/cancellationReasons';
import { createLogger } from '@/lib/logger';

const logger = createLogger({ service: 'PaymentPlanSubscriptionRepository' });

export type PlanSubscriptionStatus =
  | 'pending'
  | 'active'
  | 'past_due'
  | 'paused'
  | 'completed'
  | 'cancelled';

export interface PlanSubscription {
  id: string;
  user_id: string;
  contact_id: string | null;
  booking_id: string | null;
  service_id: string | null;
  payment_plan_id: string | null;
  stripe_subscription_id: string | null;
  stripe_schedule_id: string | null;
  stripe_customer_id: string | null;
  stripe_connect_account_id: string | null;
  installment_count: number;
  installment_amount: number;
  currency: string;
  frequency: string;
  periods_paid: number;
  status: PlanSubscriptionStatus;
  next_charge_at: string | null;
  next_charge_amount: number | null;
  card_brand: string | null;
  card_last4: string | null;
  card_exp_month: number | null;
  card_exp_year: number | null;
}

export interface CreatePlanSubscriptionInput {
  userId: string;
  contactId?: string | null;
  bookingId?: string | null;
  serviceId?: string | null;
  /**
   * The `payment_plans` offer this sale was made under.
   *
   * A real FK on the table that nothing was writing, so a subscription could
   * not be traced back to the terms it was sold on — the same link the
   * projected periods carry.
   */
  paymentPlanId?: string | null;
  installmentCount: number;
  installmentAmount: number;
  currency: string;
  frequency: string;
  stripeConnectAccountId: string | null;
  /**
   * The booking attempt this plan was sold under, mirrored onto our own row.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * On a smart link the client pays BEFORE the booking exists, so `bookingId`
   * above is null here and something has to attach the plan afterwards. That
   * job belongs to `linkPaymentsToBooking`, which finds the sale by asking
   * Stripe's SEARCH API for `metadata['attempt_id']`.
   *
   * Stripe documents that search as eventually consistent, and it is: measured
   * 2026-10-25, a subscription created 0.51s before the booking was invisible
   * to search at link time and returned by the identical query minutes later.
   * So the plan's money — subscription, periods and charges — stayed attached
   * to nothing, the booking read `paid` with no payment, and a refund offered
   * ₪0 over ₪250 the client had actually paid.
   *
   * The routes that create this row already know the attempt (they put it in
   * Stripe's own metadata in the same breath), so recording it here makes the
   * link a local equality match with no index to wait for.
   *
   * NOT a replacement for the Stripe search. That still covers the case this
   * cannot — a row this platform never wrote because the webhook was late.
   * This covers the one the search cannot: a row we wrote seconds ago.
   * ───────────────────────────────────────────────────────────────────────────
   */
  attemptId?: string | null;
}

export interface PlanSubscriptionResult<T> {
  data: T | null;
  error: Error | null;
}

/**
 * What the Stripe webhook needs to decide how a plan ended (CF-5 PR 4): who
 * owns it, whether it is already closed, and how many periods were paid.
 */
export type WebhookPlanEndState = Pick<
  PlanSubscription,
  'id' | 'user_id' | 'status' | 'installment_count' | 'periods_paid'
>;

/** How Stripe ended a plan: it ran to its last period, or it was stopped. */
export type WebhookPlanOutcome = 'completed' | 'cancelled';

/**
 * supabase-js's result, passed through unchanged (the same error object). The
 * webhook methods below neither catch nor log (see their section).
 */
export interface WebhookPlanSubscriptionResult<T> {
  data: T | null;
  error: PostgrestError | null;
}

export class PaymentPlanSubscriptionRepository {
  private supabase: SupabaseClient;

  /**
   * Client injected, defaulting to the service-role one.
   *
   * Every other repository in this directory takes its client this way; this
   * one held `supabaseServer` directly, which left no seam for a unit test and
   * is what the `new-repository` checklist asks for.
   */
  constructor(supabaseClient: SupabaseClient = supabaseServer) {
    this.supabase = supabaseClient;
  }

  /**
   * Record the intent to charge, before Stripe is asked to.
   *
   * The unique index on `booking_id` for live statuses is what stops a second
   * plan being created for one appointment — refused by the database rather
   * than by whichever code path happens to check.
   */
  async create(input: CreatePlanSubscriptionInput): Promise<PlanSubscriptionResult<PlanSubscription>> {
    try {
      const { data, error } = await this.supabase
        .from('payment_plan_subscriptions')
        .insert({
          user_id: input.userId,
          contact_id: input.contactId ?? null,
          booking_id: input.bookingId ?? null,
          service_id: input.serviceId ?? null,
          payment_plan_id: input.paymentPlanId ?? null,
          installment_count: input.installmentCount,
          installment_amount: input.installmentAmount,
          currency: input.currency,
          frequency: input.frequency,
          stripe_connect_account_id: input.stripeConnectAccountId,
          status: 'pending',
          /* The attempt, so a sale made before its booking can still be found
             without Stripe's search index. See `attemptId` on the input. */
          metadata: input.attemptId ? { attempt_id: input.attemptId } : {},
        })
        .select()
        .single();

      if (error) throw error;
      return { data, error: null };
    } catch (error) {
      logger.error({ err: error, userId: input.userId, bookingId: input.bookingId }, 'Could not record the payment plan');
      return { data: null, error: error as Error };
    }
  }

  /** Fill in what Stripe answered, and mark the plan live. */
  async attachStripe(
    id: string,
    userId: string,
    stripe: {
      subscriptionId?: string | null;
      scheduleId?: string | null;
      customerId?: string | null;
    }
  ): Promise<PlanSubscriptionResult<PlanSubscription>> {
    try {
      const { data, error } = await this.supabase
        .from('payment_plan_subscriptions')
        .update({
          stripe_subscription_id: stripe.subscriptionId ?? null,
          stripe_schedule_id: stripe.scheduleId ?? null,
          stripe_customer_id: stripe.customerId ?? null,
          status: 'active',
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)
        .eq('user_id', userId)
        .select()
        .single();

      if (error) throw error;
      return { data, error: null };
    } catch (error) {
      logger.error({ err: error, id }, 'Could not attach Stripe references to the plan');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Is a payment plan still CHARGING this client?
   *
   * ───────────────────────────────────────────────────────────────────────────
   * The live-plan question. Its sibling `findAnyForBooking` asks a different
   * one, and the two must never be merged behind a flag — see that method.
   *
   * `installment_count`, NEVER `periods_total`, which does not exist. One
   * unknown name makes PostgREST reject the WHOLE select, so a typo here would
   * report every cancelled booking as having no live plan: the silent-nothing
   * failure this codebase has been bitten by before.
   *
   * `maybeSingle` is safe BECAUSE of the status filter: the partial unique
   * index `idx_plan_subs_one_live_per_booking` allows at most one row per
   * booking in exactly these statuses. Asking without the filter could match an
   * old stopped plan alongside a live one, and `maybeSingle` would then throw —
   * reporting "no plan" on precisely the booking that has two.
   *
   * The status list is derived from `PLAN_STOPPED_STATUSES` rather than
   * retyped, so this cannot drift from what `cancelPlan` considers finished.
   * ───────────────────────────────────────────────────────────────────────────
   */
  async findLiveForBooking(
    bookingId: string,
    userId: string
  ): Promise<PlanSubscriptionResult<Pick<
    PlanSubscription,
    'id' | 'status' | 'installment_count' | 'periods_paid' | 'next_charge_at'
  > | null>> {
    try {
      const { data, error } = await this.supabase
        .from('payment_plan_subscriptions')
        .select('id, status, installment_count, periods_paid, next_charge_at')
        .eq('user_id', userId)
        .eq('booking_id', bookingId)
        .not('status', 'in', `(${PLAN_STOPPED_STATUSES.join(',')})`)
        .maybeSingle();

      if (error) throw error;
      return { data: data ?? null, error: null };
    } catch (error) {
      logger.error(
        { err: error, bookingId, userId },
        'Could not check whether a payment plan is still charging'
      );
      return { data: null, error: error as Error };
    }
  }

  /**
   * The due date of a plan's LAST open (not paid, not cancelled) period, or
   * null when none is open. Our own bound for a plan Stripe ended (money fix
   * A-F3, SA code review finding 2): "the owner cancelled" must be well before
   * it. Scoped to the plan's owner, proved by the webhook's `accountOwns`.
   *
   * Errors are returned, not logged or caught: the webhook throws on them so
   * Stripe redelivers (finding 3).
   */
  async findLastOpenPeriodDue(
    userId: string,
    planId: string
  ): Promise<{ data: string | null; error: unknown }> {
    const { data, error } = await this.supabase
      .from('payment_plan_installments')
      .select('due_date')
      .eq('user_id', userId)
      .eq('subscription_id', planId)
      .not('status', 'in', '(paid,cancelled)')
      .order('due_date', { ascending: false })
      .limit(1)
      .maybeSingle();
    return { data: (data as { due_date: string | null } | null)?.due_date ?? null, error };
  }

  /**
   * The owner's "keep billing" answer for a plan Stripe ended with an unclear
   * reason (money fix A-F3, SA code review finding 1): the hold marker is
   * replaced with her decision, so the hourly biller invoices the periods.
   *
   * CONDITIONAL on `user_id`, `status = 'cancelled'` and the hold marker still
   * being there, so it only ever lifts a hold that exists on her own plan.
   * `null` data means nothing matched (not hers, or already answered).
   */
  async releaseEndedUnclearHold(
    planId: string,
    userId: string
  ): Promise<PlanSubscriptionResult<{ id: string; contact_id: string | null } | null>> {
    try {
      const { data, error } = await this.supabase
        .from('payment_plan_subscriptions')
        .update({ cancel_reason: PLAN_ENDED_OWNER_KEPT_BILLING, updated_at: new Date().toISOString() })
        .eq('id', planId)
        .eq('user_id', userId)
        .eq('status', 'cancelled')
        .eq('cancel_reason', PLAN_ENDED_UNCLEAR)
        .select('id, contact_id')
        .maybeSingle();

      if (error) throw error;
      return { data: (data as { id: string; contact_id: string | null } | null) ?? null, error: null };
    } catch (error) {
      logger.error({ err: error, planId, userId }, 'Could not lift the hold on a plan Stripe ended');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Plans Stripe ended for a reason that could not be told, that still have
   * unpaid periods: the owner has to say "keep billing or close" (money fix
   * A-F3, `lib/payments/planEndedAtStripe.ts`). The biller holds these periods
   * meanwhile. Each plan comes with what is still open on it, in its own
   * currency. User-scoped.
   *
   * Closes on its own: once the owner stops the plan (periods `cancelled`) or
   * the periods are billed and paid, no open period is left and the plan drops
   * out.
   */
  async listEndedUnclearWithOpenPeriods(
    userId: string,
    marker: string
  ): Promise<PlanSubscriptionResult<Array<{
    id: string;
    contact_id: string | null;
    booking_id: string | null;
    currency: string | null;
    cancelled_at: string | null;
    open_periods: number;
    open_amount: number;
  }>>> {
    try {
      const { data: plans, error } = await this.supabase
        .from('payment_plan_subscriptions')
        .select('id, contact_id, booking_id, currency, cancelled_at')
        .eq('user_id', userId)
        .eq('status', 'cancelled')
        .eq('cancel_reason', marker);

      if (error) throw error;
      const rows = (plans ?? []) as Array<{
        id: string;
        contact_id: string | null;
        booking_id: string | null;
        currency: string | null;
        cancelled_at: string | null;
      }>;
      if (rows.length === 0) return { data: [], error: null };

      /* Unsettled, the same rule as every close: not `paid`, not `cancelled`. */
      const { data: periods, error: periodError } = await this.supabase
        .from('payment_plan_installments')
        .select('subscription_id, amount')
        .eq('user_id', userId)
        .in('subscription_id', rows.map(row => row.id))
        .not('status', 'in', '(paid,cancelled)');

      if (periodError) throw periodError;

      const open = new Map<string, { count: number; amount: number }>();
      for (const period of (periods ?? []) as Array<{ subscription_id: string; amount: number | string | null }>) {
        const tally = open.get(period.subscription_id) ?? { count: 0, amount: 0 };
        tally.count += 1;
        tally.amount += Number(period.amount ?? 0);
        open.set(period.subscription_id, tally);
      }

      return {
        data: rows
          .filter(row => open.has(row.id))
          .map(row => ({
            ...row,
            open_periods: open.get(row.id)!.count,
            open_amount: Math.round(open.get(row.id)!.amount * 100) / 100,
          })),
        error: null,
      };
    } catch (error) {
      logger.error({ err: error, userId }, 'Could not read the plans Stripe ended for an unclear reason');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Is ANY plan row attached to this booking, live or finished?
   *
   * ───────────────────────────────────────────────────────────────────────────
   * A DIFFERENT QUESTION FROM `findLiveForBooking`, AND DELIBERATELY UNFILTERED.
   *
   * This one exists for the pre-delete check. `booking_id` is `ON DELETE
   * RESTRICT`, and RESTRICT counts ANY row — finished ones included. Copying
   * the live-only filter here would let a booking with a stopped plan through
   * to a delete the database then rejects, and that refusal arrives at the very
   * LAST step: after the invoices have been voided and deleted, the calendar
   * event removed and the client emailed that their appointment is cancelled.
   * Every one of those is unrecoverable, and the email is a lie the moment the
   * delete fails.
   *
   * Two named methods rather than one with a `liveOnly` flag, because the
   * caller that gets this wrong gets it wrong silently and expensively.
   * ───────────────────────────────────────────────────────────────────────────
   */
  async findAnyForBooking(
    bookingId: string,
    userId: string
  ): Promise<PlanSubscriptionResult<Pick<PlanSubscription, 'id' | 'status'> | null>> {
    try {
      const { data, error } = await this.supabase
        .from('payment_plan_subscriptions')
        .select('id, status')
        .eq('user_id', userId)
        .eq('booking_id', bookingId)
        .limit(1)
        .maybeSingle();

      if (error) throw error;
      return { data: data ?? null, error: null };
    } catch (error) {
      logger.error(
        { err: error, bookingId, userId },
        'Could not check for a payment plan attached to a booking'
      );
      return { data: null, error: error as Error };
    }
  }

  /**
   * Find the plan a Stripe subscription belongs to.
   *
   * Not user-scoped: the caller is a webhook, which has no session and is
   * identified by a globally unique Stripe id. Every caller must still check
   * that the resolved `user_id` matches the account the event came from.
   */
  async findBySubscriptionId(subscriptionId: string): Promise<PlanSubscriptionResult<PlanSubscription>> {
    try {
      const { data, error } = await this.supabase
        .from('payment_plan_subscriptions')
        .select('*')
        .eq('stripe_subscription_id', subscriptionId)
        .maybeSingle();

      if (error) throw error;
      return { data, error: null };
    } catch (error) {
      logger.error({ err: error, subscriptionId }, 'Could not find the plan for this subscription');
      return { data: null, error: error as Error };
    }
  }

  /**
   * A period was collected.
   *
   * `periods_paid` is what "2 of 3 paid" reads from, and it is incremented from
   * the row rather than recomputed, so a redelivered webhook does not
   * double-count — the caller dedupes on the Stripe invoice id first, which the
   * unique index on `payment_plan_installments.stripe_invoice_id` enforces.
   */
  async recordPeriodPaid(
    id: string,
    periodsPaid: number,
    next: { chargeAt?: string | null; amount?: number | null } = {}
  ): Promise<PlanSubscriptionResult<PlanSubscription>> {
    try {
      const { data, error } = await this.supabase
        .from('payment_plan_subscriptions')
        .update({
          periods_paid: periodsPaid,
          next_charge_at: next.chargeAt ?? null,
          next_charge_amount: next.amount ?? null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)
        .select()
        .single();

      if (error) throw error;
      return { data, error: null };
    } catch (error) {
      logger.error({ err: error, id }, 'Could not record a paid period');
      return { data: null, error: error as Error };
    }
  }

  /** Why the last period failed, so the business can be told something useful. */
  async recordFailure(
    id: string,
    failureCode: string | null
  ): Promise<PlanSubscriptionResult<PlanSubscription>> {
    try {
      const { data, error } = await this.supabase
        .from('payment_plan_subscriptions')
        .update({
          status: 'past_due',
          last_failure_code: failureCode,
          last_failure_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)
        .select()
        .single();

      if (error) throw error;
      return { data, error: null };
    } catch (error) {
      logger.error({ err: error, id }, 'Could not record a plan failure');
      return { data: null, error: error as Error };
    }
  }

  /** The plan reached its end, or was stopped. */
  async close(
    id: string,
    status: 'completed' | 'cancelled',
    /**
     * Why it was stopped — a code from `cancellationReasons`, the note behind it,
     * and who stopped it.
     *
     * Ignored for `'completed'`: a plan that ran to its end was not cancelled and
     * has no reason. Optional because plans closed by older callers exist; the
     * API requires a code on everything new.
     */
    structured?: {
      code?: string | null;
      note?: string | null;
      cancelledBy?: CancelledBy | null;
    }
  ): Promise<PlanSubscriptionResult<PlanSubscription>> {
    try {
      const { data, error } = await this.supabase
        .from('payment_plan_subscriptions')
        .update({
          status,
          [status === 'completed' ? 'completed_at' : 'cancelled_at']: new Date().toISOString(),
          // Only a cancellation has a reason. A completed plan carrying one would
          // read as though it had been stopped early.
          ...(status === 'cancelled'
            ? {
                cancel_reason: structured?.code || null,
                // Trimmed to null: '' reads as a note that exists and says nothing.
                cancel_note: structured?.note?.trim() || null,
                cancelled_by: structured?.cancelledBy || null,
              }
            : {}),
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)
        .select()
        .single();

      if (error) throw error;
      return { data, error: null };
    } catch (error) {
      logger.error({ err: error, id, status }, 'Could not close the plan');
      return { data: null, error: error as Error };
    }
  }

  // Stripe webhook: keyed by Stripe ids or rows the route has already proved owned (⟨unscoped-by-design⟩)
  //
  // Moved out of `app/api/stripe/webhook/route.ts` (`handlePlanSubscriptionEnded`)
  // with no behaviour change (CF-5 PR 4, CLAUDE.md rule 1). Each method issues
  // exactly the query the route issued inline: same table, operation, columns,
  // filters, payload and its key order, terminal. The webhook's
  // characterisation harness records the full chain.
  //
  // No `user_id` filter, as an exception to rule 4, bounded per
  // docs/REPOSITORY_STRATEGY.md ("unscoped by design"): each doc names the owner
  // check it relies on instead. A unit test asserts neither adds one.
  //
  // Errors: supabase-js's own `{ data, error }`, with no try/catch and no
  // logging, unlike the methods above. A catch would turn a thrown query into a
  // quiet miss where the route used to fail with 500 and let Stripe retry.
  //
  // The names are fixed: the webhook's harness and `fix1Ownership.qa` delegate
  // to these two by name (workplan SA O-2).

  /**
   * ⟨unscoped-by-design⟩ The plan a Stripe subscription belongs to, reduced to
   * what deciding its end needs, or `null` when it is not one of our plans.
   *
   * Owner check relied on: the key is the subscription id of a
   * signature-verified `customer.subscription.deleted` event, which no business
   * can choose. The route then calls `accountOwns` on the returned `user_id`
   * and writes nothing for an account that does not own the plan.
   */
  async findEndStateBySubscriptionId(
    stripeSubscriptionId: string
  ): Promise<WebhookPlanSubscriptionResult<WebhookPlanEndState>> {
    const { data, error } = await this.supabase
      .from('payment_plan_subscriptions')
      .select('id, user_id, status, installment_count, periods_paid')
      .eq('stripe_subscription_id', stripeSubscriptionId)
      .maybeSingle<WebhookPlanEndState>();
    return { data, error };
  }

  /**
   * ⟨unscoped-by-design⟩ Records how Stripe ended a plan: `completed_at` for a
   * plan that ran to its end, `cancelled_at` for one that was stopped. Not
   * `close()`: that writes the three cancel-reason columns and reads the row
   * back, which the webhook never did.
   *
   * Owner check relied on: the row was found by `findEndStateBySubscriptionId`
   * and proved owned (`accountOwns`) before this write; the id is that row's.
   */
  async endFromStripe(
    id: string,
    outcome: WebhookPlanOutcome,
    /*
     * Why Stripe ended it, when that decides what happens to the periods
     * (money fix A-F3, `lib/payments/planEndedAtStripe.ts`). Written to the
     * existing reason columns only for a cancelled plan, and only when given,
     * so every other end writes exactly what it always did.
     */
    stop?: { cancelReason: string; cancelledBy: 'owner' | 'system' }
  ): Promise<WebhookPlanSubscriptionResult<null>> {
    const { error } = await this.supabase
      .from('payment_plan_subscriptions')
      .update({
        status: outcome,
        [outcome === 'completed' ? 'completed_at' : 'cancelled_at']: new Date().toISOString(),
        ...(outcome === 'cancelled' && stop
          ? { cancel_reason: stop.cancelReason, cancelled_by: stop.cancelledBy }
          : {}),
        updated_at: new Date().toISOString(),
      })
      .eq('id', id);
    return { data: null, error };
  }
}

export const paymentPlanSubscriptionRepository = new PaymentPlanSubscriptionRepository();
