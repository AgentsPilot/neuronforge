/**
 * The one place a refund happens.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * There were two refund implementations before this, and they had drifted on
 * every invariant that matters: one accumulated the refunded total and the other
 * overwrote it; one checked for over-refund and the other did not; one wrote a
 * transaction status the schema did not declare. Neither passed a Stripe
 * idempotency key, neither recorded which account the charge lived on, and
 * neither actually reached Stripe — the UI path threw on a processor registry
 * that is never populated, and the other used a platform client that cannot see
 * a connected account's payment intent.
 *
 * The invariants that make a refund safe are all-or-nothing, so they live
 * together here:
 *
 *   · the account is READ, never guessed — an unresolved row is refused
 *   · the ledger row is written BEFORE Stripe is called, so a crash mid-flight
 *     leaves evidence rather than a silent loss
 *   · a repeated request returns the original refund instead of making a second
 *   · over-refund is rejected by a row lock in the database, not by a check here
 *
 * WHAT THIS DELIBERATELY DOES NOT DO
 *
 * It does not compute `refunded_amount`, or set the transaction's status, or
 * touch the invoice. Those are derived by triggers from the ledger. Writing them
 * here would recreate exactly the drift this replaces.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/payments
 */

import Stripe from 'stripe';
import { createHash, randomUUID } from 'crypto';
import { supabaseServer } from '@/lib/supabaseServer';
import { crmActivityRepository } from '@/lib/repositories/CRMActivityRepository';
import { activitySentence } from '@/lib/business-os/activityText';
import { createLogger } from '@/lib/logger';
import { resolveRefundAccount, stripeRequestOptions } from './stripeAccountContext';
import { stripeConnectRepository } from '@/lib/repositories/PaymentRepository';
import { paymentRefundRepository, type StripeRefundStatePatch } from '@/lib/repositories/PaymentRefundRepository';
import { fromMinorUnits, resolveRefundAmount } from './refundMath';
import { REFUND_ROW_ID_METADATA_KEY, mapStripeRefundStatus } from './stripeRefundLedger';

const logger = createLogger({ module: 'RefundService' });

export type RefundErrorCode =
  /** No transaction, or not this user's. */
  | 'NOT_FOUND'
  /** The payment never settled, so there is nothing to return. */
  | 'NOT_REFUNDABLE'
  /** Which Stripe account holds this charge is not known well enough to be safe. */
  | 'ACCOUNT_UNRESOLVED'
  /** Asked for more than is left, or for nothing at all. */
  | 'EXCEEDS_REMAINING'
  | 'NOT_POSITIVE'
  | 'NOTHING_REMAINING'
  /** The connected account has already been paid out and cannot fund this. */
  | 'BALANCE_INSUFFICIENT'
  /**
   * There is no Stripe payment intent or charge to refund against.
   *
   * Money this platform did not take through Stripe — a payment recorded by
   * hand, or one whose reference was never written — cannot be returned through
   * Stripe. Reported so the UI can withhold the button rather than offer a
   * refund that fails at the last step.
   */
  | 'MISSING_REFERENCE'
  /**
   * More than one payment answers to what the caller named.
   *
   * A booking with a deposit and a balance, or a payment plan with twelve
   * periods. Reported rather than resolved: picking one silently is exactly how
   * "refund this booking" came to return a twelfth of the money.
   */
  | 'AMBIGUOUS_TARGET'
  /**
   * An earlier attempt with this same request id is still pending.
   *
   * Distinct from a failure: the money may yet move. Callers must not record a
   * refund, update a booking, or email the client on this — which is precisely
   * what they did while the replay branch reported every prior attempt as a
   * success.
   */
  | 'IN_FLIGHT'
  /** Stripe refused for some other reason. */
  | 'PROCESSOR_ERROR';

/**
 * Stripe's own refund reasons.
 *
 * Not the same thing as the free-text note the owner writes: this is the
 * classification Stripe records against the charge, and it is consequential —
 * `fraudulent` feeds Stripe's risk signals and its dispute handling, and a
 * business that refunds fraud as `requested_by_customer` is withholding
 * information from the system meant to protect it.
 */
export type StripeRefundReason = 'duplicate' | 'fraudulent' | 'requested_by_customer';

export interface RefundRequest {
  userId: string;
  transactionId: string;
  /**
   * The Stripe classification. Defaults to `requested_by_customer`, which was
   * previously hardcoded — so a duplicate charge and a fraudulent one were both
   * reported to Stripe as the customer changing their mind.
   */
  stripeReason?: StripeRefundReason;
  /** Major units. Omitted means everything still remaining. */
  amount?: number | null;
  reason?: string;
  /**
   * The owner's own sentence about why the money went back.
   *
   * Beside `reason`, never instead of it: that one holds the canned key the
   * refund-pattern detector groups on and the drawer translates, and prose
   * cannot be grouped. Both are required by the API.
   */
  reasonNote?: string;
  source: 'app' | 'webhook' | 'reconciler' | 'manual';
  initiatedBy?: string | null;
  /**
   * Stable for one user intent. A resubmitted form, a double click and a retry
   * after a timeout all carry the same value and produce ONE refund.
   */
  clientRequestId?: string;
  /**
   * The business is RECORDING a refund it made itself, outside any processor.
   *
   * A bank transfer sent back, cash handed over. There is nothing to call, so
   * this writes the ledger row and stops — the triggers derive the transaction,
   * invoice and booking state from it exactly as they do for a Stripe refund.
   *
   * ─────────────────────────────────────────────────────────────────────────
   * TWO CONDITIONS, AND BOTH ARE REQUIRED.
   *
   * This flag alone is not enough. It says the business asserts it returned the
   * money; the transaction's `processor_type` says whether the money could have
   * moved without us. Trusting the flag by itself would let a Stripe payment be
   * marked refunded while the client's card was never credited — the invoice
   * would close, the booking would free, revenue would drop, and the client
   * would still be out of pocket with a document saying otherwise.
   *
   * The reverse is equally deliberate: a payment whose `processor_type` is
   * 'stripe' but whose charge reference was never recorded must NOT fall
   * through to here. That money did go through Stripe and has to come back the
   * same way; recording it by hand would leave a real charge un-refunded and a
   * ledger claiming it was returned.
   * ─────────────────────────────────────────────────────────────────────────
   */
  manual?: boolean;
}

export interface RefundSuccess {
  ok: true;
  refundId: string;
  processorRefundId: string | null;
  amount: number;
  currency: string;
  /** True when this request matched an earlier one and nothing new happened. */
  replayed: boolean;
}

export interface RefundFailure {
  ok: false;
  code: RefundErrorCode;
  message: string;
  /** Major units still refundable, where that is known. */
  remaining?: number;
  /**
   * The ledger row, on `IN_FLIGHT` when this request opened one (Money fix B
   * #7a). Optional: a refusal before the ledger has no row to name.
   */
  refundId?: string;
  /**
   * Why, in a form the dialog can say in the owner's language (Money fix B,
   * SA CR-2). Set on the refusals #7a added; `message` stays the English text
   * for the chat and the logs.
   */
  refusal?: RefundRefusal;
}

/** A structured refusal reason (Money fix B #7a, SA CR-2). */
export interface RefundRefusal {
  kind: 'unconfirmed' | 'earlier_went_through' | 'earlier_unconfirmed' | 'earlier_processing';
  /** Major units of the EARLIER refund, in its own currency. Absent on `unconfirmed`. */
  amount?: number;
  currency?: string;
  /** `YYYY-MM-DD` the earlier refund was asked for. */
  date?: string;
}

export type RefundResult = RefundSuccess | RefundFailure;

interface TransactionRow {
  id: string;
  user_id: string;
  invoice_id: string | null;
  amount: number;
  currency: string;
  status: string;
  refunded_amount: number | null;
  /** 'stripe' | 'manual' | … — who took the money, if anyone. */
  processor_type: string | null;
  stripe_payment_intent_id: string | null;
  stripe_charge_id: string | null;
  stripe_connect_account_id: string | null;
  account_resolution: string | null;
}

const TRANSACTION_COLUMNS =
  'id, user_id, invoice_id, amount, currency, status, refunded_amount, processor_type, stripe_payment_intent_id, stripe_charge_id, stripe_connect_account_id, account_resolution';

/**
 * What to tell Stripe to refund: the payment intent, or failing that the charge.
 *
 * ONE resolver, because the answer has to be the same in three places that used
 * to decide separately — the refundability check the UI reads, the guard before
 * the ledger is written, and the Stripe call itself. When only the last of them
 * knew, a payment with no reference was offered a refund button, accepted, given
 * a ledger row, and then failed at Stripe with a 502 whose real reason
 * production hides. Every payment plan installment was in exactly that state.
 */
export function resolveStripeRefundTarget(
  tx: Pick<TransactionRow, 'stripe_payment_intent_id' | 'stripe_charge_id'>
): { payment_intent: string } | { charge: string } | null {
  if (tx.stripe_payment_intent_id) return { payment_intent: tx.stripe_payment_intent_id };
  if (tx.stripe_charge_id) return { charge: tx.stripe_charge_id };
  return null;
}

/** Alias, so the target can be consulted before the account without confusion. */
const stripeTargetFor = resolveStripeRefundTarget;

/**
 * Stripe accepted the refund and has not finished it (slice 3, S3-2).
 *
 * Shown by every caller that renders `IN_FLIGHT` as an error banner, so it has
 * to say the two things the owner needs: the request worked, and pressing the
 * button again would be wrong.
 */
const PROCESSING_AT_STRIPE_MESSAGE =
  'Stripe has accepted this refund and is still processing it. It will show as refunded once Stripe confirms. Do not refund it again.';

/**
 * The reply never came back, so nobody knows whether Stripe made the refund
 * (Money fix B #7a). Says the one thing that matters: do not press again.
 */
const UNCONFIRMED_MESSAGE =
  'We could not confirm this refund with Stripe. Do not refund again: it may already have gone through. Check the payment again in a few minutes.';

/**
 * Did Stripe ANSWER with a refusal, as opposed to not answering at all?
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Money fix B #7a (audit R-2, SA C-3). Only a 4xx reply is a refusal: Stripe
 * looked at the request and did not make the refund. Everything else is an
 * UNKNOWN outcome, and writing `failed` over it frees the refund budget while
 * the money may already have moved, so a second partial refund goes out:
 *
 *   - no `statusCode` at all: `StripeConnectionError`, a timeout, a dropped
 *     socket. A Node `code` such as `ECONNRESET` is not Stripe's answer, which
 *     is why `code` is not the test;
 *   - 409: `idempotency_key_in_use`, the same request is still being worked
 *     on (the SDK's own retry can meet it);
 *   - 5xx: Stripe's own failure, which it documents as indeterminate.
 *
 * Duck-typed on `statusCode` rather than `instanceof`, because the SDK's
 * classes all carry it and a re-bundled SDK can break `instanceof`.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function stripeDefinitelyRefused(error: unknown): boolean {
  const status = (error as { statusCode?: unknown })?.statusCode;
  return typeof status === 'number' && status >= 400 && status < 500 && status !== 409;
}

/** How long an unanswered request may still be landing at Stripe. */
const NOT_AT_STRIPE_AFTER_MS = 10 * 60 * 1000;

const NO_REFERENCE_MESSAGE =
  'This payment has no Stripe reference, so it cannot be refunded through Stripe. Return it to the client directly and record it against the booking.';

/**
 * Has this business still got a payment account money could go back through?
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The question behind every "can this be refunded, or only recorded" decision
 * below, and the distinction is the whole of it:
 *
 *   · DISCONNECTED keeps the account and only stops new charges. A refund does
 *     not need `charges_enabled`, so the card route is still open and money
 *     must go back the way it came.
 *   · DELETED removes the account here and at Stripe. There is no card route
 *     left at all, and pretending otherwise leaves a client's money stuck as
 *     "held" for ever behind a button that cannot work.
 *
 * "Never had one" needs no special case: that business has no card payments, so
 * nothing reaches this.
 *
 * An unreadable answer says YES, still connected. That keeps the strict rule in
 * force — card money goes back to the card — and the cost of being wrong is a
 * refund the owner has to chase, rather than a ledger claiming a card was
 * credited when it was not.
 * ─────────────────────────────────────────────────────────────────────────────
 */
async function hasProcessorAccount(userId: string): Promise<boolean> {
  try {
    const { data, error } = await stripeConnectRepository.findByUserId(userId);
    if (error) throw error;

    return Boolean(data?.stripe_account_id);
  } catch (err) {
    logger.warn({ err, userId }, 'Could not read the payment account; treating it as connected');
    return true;
  }
}

/**
 * How much of a transaction can still be returned, and why not if it cannot.
 *
 * Exposed so the UI can show a real maximum and a real reason rather than
 * guessing client-side — which is what the current modal does, and why a direct
 * POST bypasses its only guard.
 */
export async function getRefundability(userId: string, transactionId: string) {
  const { data } = await supabaseServer
    .from('payment_transactions')
    .select(TRANSACTION_COLUMNS)
    .eq('id', transactionId)
    .eq('user_id', userId)
    .maybeSingle();

  if (!data) return { refundable: false, reason: 'NOT_FOUND' as const, remaining: 0 };

  const tx = data as TransactionRow;

  if (!['succeeded', 'refunded'].includes(tx.status)) {
    return { refundable: false, reason: 'NOT_REFUNDABLE' as const, remaining: 0 };
  }

  const account = resolveRefundAccount(tx);
  const amount = resolveRefundAmount(tx.amount, tx.refunded_amount ?? 0, tx.currency);
  const remaining = amount.ok ? amount.amountMajor : 0;

  /*
   * Money that never went through a processor has no processor account, so the
   * account check would answer first and answer wrongly.
   *
   * It reported ACCOUNT_UNRESOLVED — "we cannot tell which Stripe account this
   * belongs to" — for a bank transfer that belongs to no Stripe account at all.
   * The owner got a message about a system they do not use, and the manual
   * branch below, which is the one that applies, was never reached.
   */
  const isManualMoney = tx.processor_type === 'manual' && !resolveStripeRefundTarget(tx);

  if (!isManualMoney && !account.ok) {
    return { refundable: false, reason: account.reason, detail: account.detail, remaining };
  }

  if (!amount.ok) return { refundable: false, reason: amount.error, remaining: 0 };

  // Nothing to refund against. Checked here so the button is never offered:
  // the alternative is the owner clicking it and getting a generic failure.
  if (!resolveStripeRefundTarget(tx)) {
    /*
     * TWO DIFFERENT SITUATIONS wear this one code, and telling a business owner
     * the wrong one is worse than saying nothing.
     *
     *   processor_type 'manual' — the money never went through Stripe. Cash, a
     *     bank transfer, an invoice marked paid by hand. It has to be returned
     *     the same way it arrived.
     *
     *   processor_type 'stripe' — the money DID go through Stripe; this
     *     platform simply never recorded which charge it was. Every payment
     *     plan period collected before the reference was written is in this
     *     state. Telling that owner "this payment did not go through Stripe" is
     *     flatly untrue, and it sends them looking for a cash payment that does
     *     not exist.
     *
     * The caller gets the processor type so it can say the right one.
     */
    const processorType =
      (tx as TransactionRow & { processor_type?: string }).processor_type ?? null;

    return {
      refundable: false,
      reason: 'MISSING_REFERENCE' as const,
      detail: NO_REFERENCE_MESSAGE,
      processorType,
      /*
       * Not refundable BY US, but the business can record one it made itself.
       *
       * Only for money that never went through a processor. The other case
       * wearing this code — a Stripe payment whose charge reference was never
       * written — must stay blocked: that money has to come back through
       * Stripe, and offering to record it by hand would leave a real charge
       * standing against a ledger claiming it was returned.
       */
      recordable: processorType === 'manual',
      remaining,
    };
  }

  /*
   * Card money with no account left to send it through.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * Everything above has said this payment is refundable — it has a charge, an
   * amount and a resolved account. What it cannot have, once the business has
   * removed its payment account, is a way to actually issue the refund. Left
   * saying `refundable: true`, the dialog offers a Refund button that reaches
   * Stripe, fails, and leaves the client's money stuck as "held" with no other
   * route offered.
   *
   * So it is reported as RECORDABLE instead: the owner settles with the client
   * another way — a transfer, another provider's link, cash — and says so. The
   * ledger then closes on what actually happened rather than on a refund that
   * never could.
   *
   * Asked LAST, and only for money that went through a processor, so the common
   * case costs no extra query.
   * ───────────────────────────────────────────────────────────────────────────
   */
  if (!isManualMoney && !(await hasProcessorAccount(userId))) {
    return {
      refundable: false,
      reason: 'ACCOUNT_GONE' as const,
      detail:
        'There is no payment account connected any more, so this cannot be returned through it. Return it to the client directly and record it here.',
      processorType: tx.processor_type ?? null,
      recordable: true,
      remaining,
      currency: tx.currency,
    };
  }

  return { refundable: true, recordable: false, remaining, currency: tx.currency };
}

/**
 * Every settled payment behind whatever the caller is looking at.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * This returned ONE transaction — `.order('created_at' desc).limit(1)` — and a
 * twelve-period payment plan puts twelve transactions on one booking. So
 * "refund this booking" returned one twelfth of the money and reported success,
 * and the caller then marked the whole booking refunded.
 *
 * Returning the full set makes the ambiguity visible instead of resolving it
 * silently. What to do about it is the CALLER's decision, expressed as a scope:
 * one payment, or everything collected against the thing.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export async function resolveRefundTargets(params: {
  userId: string;
  transactionId?: string;
  invoiceId?: string;
  bookingId?: string;
}): Promise<{ transactionIds: string[] } | { error: RefundErrorCode; message: string }> {
  const { userId, transactionId, invoiceId, bookingId } = params;

  if (transactionId) return { transactionIds: [transactionId] };

  if (!invoiceId && !bookingId) {
    return { error: 'NOT_FOUND', message: 'No invoice, booking or payment was given.' };
  }

  /*
   * A booking's payments hang off it two different ways.
   *
   * A website or landing-page sale writes `booking_id` on the transaction. An
   * INVOICE raised for a booking does not: the transaction carries `invoice_id`
   * and the booking is on the invoice. Matching only `booking_id` therefore
   * found nothing for every invoice-paid booking — so refunding one from the
   * CRM booking tab reported "no settled payment", showed 0.00, and offered a
   * refund of nothing.
   *
   * Verified on live data: invoice INV-00001 settles booking
   * `18df4a3f-…` through transaction `a876d569-…`, which has `booking_id: null`.
   */
  const invoiceIds: string[] = invoiceId ? [invoiceId] : [];

  if (bookingId && !invoiceId) {
    const { data: invoices } = await supabaseServer
      .from('payment_invoices')
      .select('id')
      .eq('user_id', userId)
      .eq('booking_id', bookingId);

    invoiceIds.push(...(invoices ?? []).map(row => row.id as string));
  }

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * A THIRD WAY THE MONEY HANGS OFF A BOOKING: the booking points at IT.
   *
   * The two links above are both written on the transaction — `booking_id` for
   * a website or landing-page sale, `invoice_id` for an invoiced one. A product
   * bought through website CHECKOUT gets neither: the transaction is created
   * with `booking_id`, `invoice_id` and `contact_id` all null, and the only
   * thread between the two rows is `scheduling_bookings.payment_id`, pointing
   * the other way.
   *
   * So a course or a training block paid for by card was unrefundable from the
   * UI. The dialog opened on "₪0.00" and "no payment recorded here", over a
   * transaction sitting there succeeded for the full amount. Live proof:
   * booking 590be9ef paid ₪100 through transaction 6e8f82c2, which carries no
   * link back at all.
   *
   * This reads the pointer the booking already holds. It does not repair the
   * missing links — the checkout path should stamp them when it creates the
   * transaction, and that is the root fix — but it makes every purchase
   * already in this state refundable, which none of them were.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const pointedAt: string[] = [];

  if (bookingId && !invoiceId) {
    const { data: booking } = await supabaseServer
      .from('scheduling_bookings')
      .select('payment_id')
      .eq('id', bookingId)
      .eq('user_id', userId)
      .maybeSingle();

    const paymentId = booking?.payment_id as string | null | undefined;
    if (paymentId) pointedAt.push(paymentId);
  }

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * A FOURTH WAY: the id is a SESSION, and the money is on its PACKAGE.
   *
   * A package bought UPFRONT is one payment on the container and N sessions
   * underneath it. The sessions carry no invoice and no transaction — by
   * design, because nobody was billed per session — so every id above resolves
   * to nothing and the dialog opens on "no payment recorded here", ₪0.00, with
   * a dead refund button, over a payment sitting there succeeded in full.
   *
   * Reported from a live account: package `3af61374-…` paid ₪1,000 through
   * `INV-00044`, refundable from the invoice and from the container and from
   * neither of its four sessions.
   *
   * ── WHY THIS IS SAFE FOR THE OTHER PACKAGE TYPE ──
   *
   * Only when the id resolved to NO invoice of its own. A package billed per
   * session gives each session its own invoice, and that invoice is found
   * above — so those refund exactly as they did, against the session and not
   * against the block. This fallback can only fire where the alternative is
   * nothing at all.
   *
   * It does not repair the link, because there is no link to repair: the
   * session genuinely has no money of its own. It reads the one the meeting
   * already holds.
   * ───────────────────────────────────────────────────────────────────────────
   */
  let containerId: string | null = null;

  if (bookingId && !invoiceId && invoiceIds.length === 0 && pointedAt.length === 0) {
    const { data: meeting } = await supabaseServer
      .from('scheduling_meetings')
      .select('booking_id')
      .eq('id', bookingId)
      .eq('user_id', userId)
      .maybeSingle();

    const container = meeting?.booking_id as string | null | undefined;

    if (container) {
      containerId = container;

      const { data: invoices } = await supabaseServer
        .from('payment_invoices')
        .select('id')
        .eq('user_id', userId)
        .eq('booking_id', container);

      invoiceIds.push(...(invoices ?? []).map(row => row.id as string));

      /* And the pointer the container holds, for a package bought through
         checkout — the same third way, one level up. */
      const { data: containerBooking } = await supabaseServer
        .from('scheduling_bookings')
        .select('payment_id')
        .eq('id', container)
        .eq('user_id', userId)
        .maybeSingle();

      const paymentId = containerBooking?.payment_id as string | null | undefined;
      if (paymentId) pointedAt.push(paymentId);
    }
  }

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * A FIFTH WAY: the id is the QUOTE'S OWN BOOKING, and the money is on what
   * accepting it created.
   *
   * A quote is raised against an appointment. Accepting it raises an INVOICE
   * and, for a package, a CONTAINER booking — and the money lands on those.
   * The quote's own booking keeps none of it, so "Manage payment" on the quote
   * card resolved to nothing while the card beside it read "₪1,000 collected,
   * ₪0 outstanding, paid".
   *
   * Measured on the reporting account: three accepted upfront quotes, ₪1,000,
   * ₪950 and ₪700, every one of them refundable from its package and from its
   * invoice and from NONE of its quote bookings. The dialog opened on the
   * amount the card knew, the preflight answered, and the figure collapsed to
   * ₪0.00 a second later.
   *
   * Both links are followed because they answer in different cases: a quote
   * for a single appointment has `created_invoice_id` and no package; a
   * package quote has both, and its container may also hold a checkout
   * payment that no invoice covers.
   * ───────────────────────────────────────────────────────────────────────────
   */
  if (bookingId && !invoiceId && invoiceIds.length === 0 && pointedAt.length === 0) {
    const { data: quotes } = await supabaseServer
      .from('proposals')
      .select('created_invoice_id, package_booking_id')
      .eq('user_id', userId)
      .eq('booking_id', bookingId);

    for (const quote of quotes ?? []) {
      const invoiceFromQuote = quote.created_invoice_id as string | null;
      if (invoiceFromQuote) invoiceIds.push(invoiceFromQuote);

      const packageBooking = quote.package_booking_id as string | null;
      if (!packageBooking) continue;

      /* The container the acceptance created: its own invoices, and the
         transaction link one level up — the fourth way, reached from here. */
      containerId = packageBooking;

      const { data: packageInvoices } = await supabaseServer
        .from('payment_invoices')
        .select('id')
        .eq('user_id', userId)
        .eq('booking_id', packageBooking);

      invoiceIds.push(...(packageInvoices ?? []).map(row => row.id as string));
    }
  }

  /*
   * Newest first, and newest is not arbitrary: refunding a plan from the last
   * period backwards means a run that stops halfway has returned the money the
   * client has least benefit from, and leaves the earliest periods — the ones
   * covering work already done — intact.
   *
   * PostgREST cannot express "booking_id = X OR invoice_id IN (…)" cleanly, so
   * each link is asked for separately and the results merged — the same shape
   * `findSettledForBooking` uses for the same reason.
   */
  const queries: PromiseLike<{ data: { id: string; created_at: string }[] | null }>[] = [];

  if (bookingId && !invoiceId) {
    queries.push(
      supabaseServer
        .from('payment_transactions')
        .select('id, created_at')
        .eq('user_id', userId)
        .eq('booking_id', bookingId)
        .in('status', ['succeeded', 'refunded'])
    );
  }

  /* The same link one level up, for a package whose payment was written
     against the container rather than invoiced — see the fourth way above. */
  if (containerId) {
    queries.push(
      supabaseServer
        .from('payment_transactions')
        .select('id, created_at')
        .eq('user_id', userId)
        .eq('booking_id', containerId)
        .in('status', ['succeeded', 'refunded'])
    );
  }

  if (invoiceIds.length > 0) {
    queries.push(
      supabaseServer
        .from('payment_transactions')
        .select('id, created_at')
        .eq('user_id', userId)
        .in('invoice_id', invoiceIds)
        .in('status', ['succeeded', 'refunded'])
    );
  }

  /*
   * Scoped by `user_id` like the other two, and filtered to the same settled
   * statuses — so a booking pointing at another tenant's transaction, or at a
   * failed one, still resolves to nothing.
   */
  if (pointedAt.length > 0) {
    queries.push(
      supabaseServer
        .from('payment_transactions')
        .select('id, created_at')
        .eq('user_id', userId)
        .in('id', pointedAt)
        .in('status', ['succeeded', 'refunded'])
    );
  }

  const results = await Promise.all(queries);

  // Deduped: a transaction can carry BOTH links, and refunding it twice in one
  // group would be refused by the over-refund guard — after the first leg had
  // already returned the money.
  const seen = new Set<string>();
  const rows: { id: string; created_at: string }[] = [];

  for (const result of results) {
    for (const row of result.data ?? []) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      rows.push(row);
    }
  }

  const found = rows
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
    .map(row => row.id);

  if (found.length === 0) {
    return {
      error: 'NOT_FOUND',
      message: 'No settled payment is recorded against this, so there is nothing to refund.',
    };
  }

  return { transactionIds: found };
}

/**
 * The single-payment resolver, kept for callers that genuinely want one.
 *
 * Refuses when there is more than one candidate rather than picking, so the
 * ambiguity reaches the caller — which is the whole difference from the version
 * that silently returned a twelfth of a plan.
 */
export async function resolveRefundTarget(params: {
  userId: string;
  transactionId?: string;
  invoiceId?: string;
  bookingId?: string;
}): Promise<{ transactionId: string } | { error: RefundErrorCode; message: string }> {
  const resolved = await resolveRefundTargets(params);
  if ('error' in resolved) return resolved;

  if (resolved.transactionIds.length > 1) {
    return {
      error: 'AMBIGUOUS_TARGET',
      message:
        'More than one payment was collected against this. Choose which payment to refund, or refund all of them.',
    };
  }

  return { transactionId: resolved.transactionIds[0] };
}

/** One leg of a group refund: what was asked of a transaction, and what happened. */
export interface GroupRefundLeg {
  transactionId: string;
  ok: boolean;
  amount: number;
  currency: string | null;
  code?: RefundErrorCode;
  message?: string;
}

export interface GroupRefundOutcome {
  legs: GroupRefundLeg[];
  /** What actually went back. */
  refundedTotal: number;
  /** How many legs were asked for, so a caller can say "7 of 12". */
  requested: number;
  succeeded: number;
  currency: string | null;
}

/**
 * Refund several payments as one intent — a whole booking, or a whole plan.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * SEQUENTIAL, deliberately. The over-refund guard is a `SELECT … FOR UPDATE` in
 * a trigger; firing these in parallel makes legitimate legs contend for row
 * locks and surface as spurious `EXCEEDS_REMAINING`. A refund is not a hot path
 * and correctness is worth the latency.
 *
 * NO PARTIAL AMOUNT. Group scope refunds everything remaining on each payment.
 * Splitting an arbitrary sum across twelve periods has no honest answer — and
 * whichever one it chose, the client's statement would not match the intent.
 * A specific amount is a single-payment refund, which the caller can still make.
 *
 * NOT ATOMIC, and it does not pretend to be. Stripe refunds are individually
 * final; there is no transaction to roll back across twelve of them. So a run
 * that succeeds seven times and then hits `balance_insufficient` reports exactly
 * that, and the caller shows it. Collapsing this into a single boolean is how
 * the one-twelfth bug stayed invisible.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export async function refundGroup(request: {
  userId: string;
  transactionIds: string[];
  reason?: string;
  /**
   * The owner's own sentence about why the money went back.
   *
   * Beside `reason`, never instead of it: that one holds the canned key the
   * refund-pattern detector groups on and the drawer translates, and prose
   * cannot be grouped. Both are required by the API.
   */
  reasonNote?: string;
  source: RefundRequest['source'];
  initiatedBy?: string;
  stripeReason?: StripeRefundReason;
  /** One id for the whole intent; each leg derives its own from it. */
  clientRequestId?: string;
  /**
   * Return at most this much across the whole group.
   *
   * Omitted, every payment is refunded in full — the ordinary meaning of
   * "refund the booking". With a cap, the amount is taken from the NEWEST
   * period backwards: those are the payments the client has had least benefit
   * from, and it is the one allocation that can be explained to them. Splitting
   * a sum evenly across twelve periods produces card-statement lines that match
   * nothing the owner asked for.
   */
  maxTotal?: number;
  /**
   * The business asserting it returned this money itself.
   *
   * Refused per leg while a payment account is still connected — see `refund`.
   * Present here so refunding a whole booking behaves like refunding each of
   * its payments, which is what the dashboard's button actually does.
   */
  manual?: boolean;
}): Promise<GroupRefundOutcome> {
  const groupId = request.clientRequestId ?? crypto.randomUUID();
  const legs: GroupRefundLeg[] = [];
  let refundedTotal = 0;
  let currency: string | null = null;
  let budget = request.maxTotal ?? Infinity;

  for (const transactionId of request.transactionIds) {
    // The cap is spent. Remaining periods are left untouched rather than
    // refunded for zero, which would write meaningless ledger rows.
    if (budget <= 0) break;

    /*
     * How much this payment can take out of the cap.
     *
     * Asked of the server rather than assumed: a period may already be partly
     * refunded, and requesting more than remains fails the whole leg on the
     * over-refund guard instead of taking what is there.
     */
    let legAmount: number | undefined;

    if (request.maxTotal !== undefined) {
      const { remaining } = await getRefundability(request.userId, transactionId);
      legAmount = Math.round(Math.min(budget, remaining) * 100) / 100;
      if (legAmount <= 0) continue;
    }

    const outcome = await refund({
      userId: request.userId,
      transactionId,
      amount: legAmount,
      reason: request.reason,
      reasonNote: request.reasonNote,
      source: request.source,
      initiatedBy: request.initiatedBy,
      stripeReason: request.stripeReason,
      /*
       * Passed through so a booking refunded as a whole behaves like each of its
       * payments refunded singly. Without it, a business that has removed its
       * payment account could record a refund for one payment and not for the
       * booking those payments belong to — which is the button the dashboard
       * actually offers on a cancelled booking.
       *
       * `refund` still decides whether it is allowed: the flag is a request,
       * and it is refused while an account remains connected.
       */
      manual: request.manual,
      /*
       * Derived from the group's id, not fresh per leg.
       *
       * A retry of the same group intent then replays every leg instead of
       * refunding each of them a second time — the property the whole
       * idempotency scheme exists for, which a `randomUUID()` per leg would
       * quietly discard.
       */
      clientRequestId: `${groupId}:${transactionId}`,
    });

    if (outcome.ok) {
      refundedTotal += outcome.amount;
      budget -= outcome.amount;
      currency ??= outcome.currency;
      legs.push({ transactionId, ok: true, amount: outcome.amount, currency: outcome.currency });
      continue;
    }

    /*
     * Already fully refunded is not a failure of THIS intent.
     *
     * Refunding a booking twice, or refunding one whose periods were partly
     * returned already, should end with everything refunded and no alarm — the
     * end state the caller asked for is the end state they get.
     */
    if (outcome.code === 'NOTHING_REMAINING') {
      legs.push({ transactionId, ok: true, amount: 0, currency: null });
      continue;
    }

    /*
     * A leg Stripe is still processing may yet move its money, so it spends
     * the cap as if it had (SA Q-SA-7). Before slice 3 a pending reply came
     * back `ok: true` and was subtracted above; without this, the next leg
     * could take the same budget again and the plan would be refunded past its
     * cap, which the per-payment guard cannot see. With money, err toward
     * returning less: the owner can top up, but cannot take back.
     */
    if (outcome.code === 'IN_FLIGHT' && legAmount !== undefined) {
      budget -= legAmount;
    }

    legs.push({
      transactionId,
      ok: false,
      amount: 0,
      currency: null,
      code: outcome.code,
      message: outcome.message,
    });
  }

  return {
    legs,
    refundedTotal: Math.round(refundedTotal * 100) / 100,
    requested: request.transactionIds.length,
    succeeded: legs.filter(leg => leg.ok).length,
    currency,
  };
}

/** Stable per (user, transaction, intent) so a replay cannot become a second refund. */
function idempotencyKeyFor(userId: string, transactionId: string, clientRequestId: string): string {
  return createHash('sha256').update(`${userId}:${transactionId}:${clientRequestId}`).digest('hex');
}

/** What `confirmPendingRefund` found at Stripe for one unanswered ledger row. */
export type PendingRefundCheck = 'succeeded' | 'failed' | 'still_pending' | 'unknown';

/**
 * Ask Stripe what became of an app refund whose reply never came back.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Money fix B #7a (SA C-4, C-5). Read-only at Stripe; the one write is the
 * existing compare-and-set (`applyStripeRefundState`, expecting the row still
 * `pending` with no Stripe id), so a webhook that got there first wins, as it
 * does everywhere else. The same shape as `boostReconcilePass`: a transient
 * error leaves the row alone.
 *
 * Found by our own row id in the refund's metadata, which the create call
 * always writes. Not found after `NOT_AT_STRIPE_AFTER_MS` means the request
 * never reached Stripe: the row is marked `failed` (`not_created_at_stripe`),
 * which frees its budget. Not found sooner, or Stripe unreachable, settles
 * nothing. Never throws.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export async function confirmPendingRefund(
  userId: string,
  tx: Pick<TransactionRow, 'id' | 'stripe_payment_intent_id' | 'stripe_charge_id'>,
  row: { id: string; created_at: string; stripe_connect_account_id: string | null },
  fallbackAccount: string | null,
  log: Pick<typeof logger, 'info' | 'warn' | 'error'>
): Promise<PendingRefundCheck> {
  const target = resolveStripeRefundTarget(tx);
  const account = row.stripe_connect_account_id ?? fallbackAccount;
  if (!target || !account || !process.env.STRIPE_SECRET_KEY) return 'unknown';

  let found: Stripe.Refund | undefined;
  try {
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
    const page = await stripe.refunds.list({ ...target, limit: 100 }, stripeRequestOptions(account));
    found = page.data.find(candidate => candidate.metadata?.[REFUND_ROW_ID_METADATA_KEY] === row.id);
    if (!found && page.has_more) {
      // More than 100 refunds on one payment is not a real case; say so rather than guess.
      log.warn({ refundId: row.id }, 'More than 100 refunds on this payment; the unconfirmed one was not in the first page');
      return 'unknown';
    }
  } catch (err) {
    log.warn({ err, refundId: row.id }, 'Could not check an unconfirmed refund with Stripe');
    return 'unknown';
  }

  const now = new Date().toISOString();
  const OPENED = { status: 'pending', processorRefundId: null } as const;
  let patch: StripeRefundStatePatch;
  let outcome: PendingRefundCheck;

  if (found) {
    const status = mapStripeRefundStatus(found.status) ?? 'pending';
    patch = { status, processor_refund_id: found.id, updated_at: now };
    if (status === 'succeeded') patch.succeeded_at = now;
    if (status === 'failed') patch.failure_code = found.failure_reason ?? null;
    outcome = status === 'succeeded' ? 'succeeded' : status === 'pending' ? 'still_pending' : 'failed';
  } else if (Date.now() - new Date(row.created_at).getTime() > NOT_AT_STRIPE_AFTER_MS) {
    patch = { status: 'failed', failure_code: 'not_created_at_stripe', failure_message: null, updated_at: now };
    outcome = 'failed';
  } else {
    return 'still_pending';
  }

  const { data: written, error } = await paymentRefundRepository.applyStripeRefundState(userId, tx.id, row.id, OPENED, patch);
  if (error) {
    log.error({ err: error, refundId: row.id }, 'Could not record what Stripe said about an unconfirmed refund');
    return 'unknown';
  }
  if (written?.count === 0) {
    // Moved underneath us (a webhook, or a parallel request). Its state stands;
    // the caller treats this as unknown and asks the owner to look again.
    log.info({ refundId: row.id }, 'Unconfirmed refund was settled elsewhere first');
    return 'unknown';
  }

  log.info({ refundId: row.id, outcome, stripeRefundId: found?.id ?? null }, 'Unconfirmed refund checked with Stripe');
  return outcome;
}

/**
 * Refuse a new refund while an earlier one on the same payment is unknown.
 * Returns the refusal, or null to carry on. See `confirmPendingRefund`.
 */
async function refuseWhileUnconfirmed(
  userId: string,
  tx: TransactionRow,
  ownKey: string,
  stripeAccount: string | null,
  log: Pick<typeof logger, 'info' | 'warn' | 'error'>
): Promise<RefundFailure | null> {
  const { data: rows, error } = await paymentRefundRepository.listUnconfirmed(userId, tx.id);
  if (error) {
    log.error({ err: error }, 'Could not read earlier refunds on this payment; refusing to start a new one');
    return { ok: false, code: 'PROCESSOR_ERROR', message: 'The refund could not be started.' };
  }

  for (const row of (rows ?? []).filter(r => r.idempotency_key !== ownKey)) {
    const check = await confirmPendingRefund(userId, tx, row, stripeAccount, log);
    if (check === 'failed') continue;

    const amount = `${Number(row.amount).toFixed(2)} ${row.currency}`;
    const day = String(row.created_at).slice(0, 10);
    const facts = { amount: Number(row.amount), currency: row.currency, date: day };

    if (check === 'succeeded') {
      // C-5: the owner was told it was not confirmed. Sending this one straight
      // after learning the first went through is the double refund #7 exists
      // to prevent, so refuse once and let them look at the new figure.
      return {
        ok: false,
        code: 'NOT_REFUNDABLE',
        message: `An earlier refund of ${amount} on this payment went through. Check the amount and submit again.`,
        refusal: { kind: 'earlier_went_through', ...facts },
      };
    }

    // C-4: never a silent dead end. Named, logged, and louder once it is old.
    const ageMs = Date.now() - new Date(row.created_at).getTime();
    const context = { refundId: row.id, check, ageHours: Math.round(ageMs / 3_600_000) };
    if (ageMs > 24 * 60 * 60 * 1000) {
      log.error(context, 'Refund blocked by an earlier refund Stripe has not confirmed for over a day');
    } else {
      log.warn(context, 'Refund blocked by an earlier refund Stripe has not confirmed');
    }
    return {
      ok: false,
      code: 'IN_FLIGHT',
      refundId: row.id,
      refusal: { kind: check === 'still_pending' ? 'earlier_processing' : 'earlier_unconfirmed', ...facts },
      message: `An earlier refund of ${amount} on this payment, from ${day}, ${check === 'still_pending' ? 'is still being processed by Stripe' : 'is not confirmed yet, and we could not check it with Stripe'}. Look for it in your Stripe dashboard before refunding again.`,
    };
  }

  return null;
}

export async function refund(request: RefundRequest): Promise<RefundResult> {
  const { userId, transactionId, reason, reasonNote, source, initiatedBy } = request;
  const clientRequestId = request.clientRequestId || randomUUID();
  const log = logger.child({ userId, transactionId });

  const { data } = await supabaseServer
    .from('payment_transactions')
    .select(TRANSACTION_COLUMNS)
    .eq('id', transactionId)
    .eq('user_id', userId)
    .maybeSingle();

  if (!data) {
    return { ok: false, code: 'NOT_FOUND', message: 'That payment could not be found.' };
  }

  const tx = data as TransactionRow;

  if (!['succeeded', 'refunded'].includes(tx.status)) {
    return {
      ok: false,
      code: 'NOT_REFUNDABLE',
      message: 'This payment has not settled, so there is nothing to return.',
    };
  }

  /*
   * Is this money the platform can move, or money the business moved itself?
   *
   * Decided here, once, because everything below branches on it: a manual
   * refund needs no Stripe account, no charge reference and no API call — it
   * needs a ledger row saying the business returned the money.
   *
   * BOTH conditions. `manual` is the business asserting it; `processor_type`
   * is whether that assertion is even possible. See RefundRequest.manual.
   */
  const isManual = request.manual === true && tx.processor_type === 'manual';

  /*
   * Card money returned by hand, because there is no card route left.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * The rule below — card money goes back to the card — is right while an
   * account is connected and becomes a trap the moment one is removed. A
   * business that leaves Stripe (commonly to stop paying the percentage) keeps
   * invoicing exactly as one that never had it, but any card payment it was
   * still holding could never be given back: no refund could be issued, and
   * recording one was refused. The money sat as "held" for ever.
   *
   * What happens in that situation is that the owner settles with the client
   * another way. The platform's job is to let them say so, not to pretend it
   * did not happen.
   *
   * Allowed only when no account remains — see `hasProcessorAccount`, which
   * treats merely disconnected as still connected, because a refund does not
   * need `charges_enabled`.
   * ───────────────────────────────────────────────────────────────────────────
   */
  let returnedOutsideProcessor = false;

  if (request.manual === true && !isManual) {
    if (await hasProcessorAccount(userId)) {
      log.warn(
        { transactionId: tx.id, processorType: tx.processor_type },
        'Refused: manual refund requested for a payment taken through a processor'
      );
      return {
        ok: false,
        code: 'NOT_REFUNDABLE',
        message: 'This payment was taken through a payment processor, so it has to be refunded through it.',
      };
    }

    returnedOutsideProcessor = true;
    log.info(
      { transactionId: tx.id, processorType: tx.processor_type },
      'Recording card money as returned outside the processor: no account remains'
    );
  }

  /*
   * Both settle without calling a processor, and are kept apart so the ledger
   * can say WHICH happened: money that never went through one, or card money
   * the processor can no longer reach.
   */
  const settledByHand = isManual || returnedOutsideProcessor;

  /*
   * The account, before anything else. An unresolved charge must not reach
   * Stripe at all: the call would either error or refund from the wrong
   * balance, and the second is not recoverable.
   *
   * Resolved only when something will actually be called. A manual refund has
   * no account to get wrong, and demanding one would block exactly the
   * businesses this path exists for — the ones with no processor at all.
   */
  let stripeAccount: string | null = null;

  /*
   * Skipped for manual money whether or not `manual` was passed.
   *
   * With the flag it is irrelevant — nothing will be called. Without it, the
   * request still has to be refused, and resolving the account first refuses it
   * with the wrong reason: a bank transfer would come back as "Stripe account
   * unresolved" instead of "this payment did not go through a processor".
   */
  const isManualMoney = tx.processor_type === 'manual' && !stripeTargetFor(tx);

  if (!isManualMoney) {
    const account = resolveRefundAccount(tx);
    if (!account.ok) {
      log.warn({ resolution: tx.account_resolution }, 'Refused: Stripe account unresolved');
      return { ok: false, code: 'ACCOUNT_UNRESOLVED', message: account.detail };
    }
    stripeAccount = account.stripeAccount;
  }

  const amount = resolveRefundAmount(tx.amount, tx.refunded_amount ?? 0, tx.currency, request.amount);
  if (!amount.ok) {
    return {
      ok: false,
      code: amount.error,
      message:
        amount.error === 'NOTHING_REMAINING'
          ? 'This payment has already been fully refunded.'
          : 'That refund amount is not valid for this payment.',
      remaining: fromMinorUnits(amount.remainingMinor, tx.currency),
    };
  }

  /*
   * Before the ledger, not after.
   *
   * This check existed only inside the Stripe try-block, so a payment with no
   * reference got a `pending` ledger row that immediately had to be marked
   * failed — noise in an append-only ledger, and briefly a row holding refund
   * budget for money that was never going to move.
   */
  const stripeTarget = resolveStripeRefundTarget(tx);
  if (!settledByHand && !stripeTarget) {
    log.warn({ transactionId: tx.id }, 'Refused: no Stripe payment intent or charge on this payment');
    return { ok: false, code: 'MISSING_REFERENCE', message: NO_REFERENCE_MESSAGE };
  }

  const idempotencyKey = idempotencyKeyFor(userId, transactionId, clientRequestId);

  /*
   * Money fix B #7a: an earlier refund on this payment whose outcome is
   * unknown blocks a new one until it is known. Keeping that row `pending`
   * alone is not enough: the guard would still let a second partial through
   * (40 + 40 of 100). A replay of the SAME request is not blocked here; it
   * collides on the idempotency key below and reports the original outcome.
   */
  const blocked = await refuseWhileUnconfirmed(userId, tx, idempotencyKey, stripeAccount, log);
  if (blocked) return blocked;

  // The ledger row goes in FIRST, as `pending`.
  //
  // If the process dies between here and Stripe's answer, this row is the only
  // evidence the attempt happened — that gap is precisely where money is lost
  // invisibly today. The row also holds budget in the over-refund trigger, so a
  // second request arriving while this one is still in flight is not told the
  // funds are free.
  const { data: ledgerRow, error: ledgerError } = await supabaseServer
    .from('payment_refunds')
    .insert({
      user_id: userId,
      transaction_id: tx.id,
      invoice_id: tx.invoice_id,
      amount: amount.amountMajor,
      amount_minor: amount.amountMinor,
      currency: tx.currency,
      /*
       * A manual refund is `succeeded` on arrival.
       *
       * `pending` exists to cover the gap between asking a processor and
       * hearing back — there is no such gap here: the business is reporting
       * money it has already sent. Leaving it pending would hold refund budget
       * against a movement that is already complete, and nothing would ever
       * come along to close it.
       */
      status: settledByHand ? 'succeeded' : 'pending',
      succeeded_at: settledByHand ? new Date().toISOString() : null,
      reason: reason ?? null,
      /*
       * The sentence, beside the code.
       *
       * `reason` holds a canned key so the refund-pattern detector can group on
       * it and the drawer can render it in the reader's language. The note is
       * what that key cannot carry: a row reading `no_show` could not say the
       * client rang ahead and was refunded anyway.
       */
      reason_note: reasonNote ?? null,
      /*
       * `manual` for both, because no processor issued either. Which of the two
       * it was is recorded in the metadata below, so the books never read as
       * though a card was credited when it was not.
       */
      processor_type: settledByHand ? 'manual' : 'stripe',
      stripe_connect_account_id: stripeAccount,
      idempotency_key: idempotencyKey,
      source,
      initiated_by: initiatedBy ?? null,
      /*
       * How it settled, where that is not obvious from the row.
       *
       * `processor_type: 'manual'` covers two different events, and only one of
       * them means "this money never went through a card". The other is card
       * money returned by hand because the business removed its payment
       * account — so the flag is written explicitly rather than inferred later
       * from the absence of a reference, which is exactly the guesswork the
       * refundability check above exists to stop.
       */
      metadata: returnedOutsideProcessor ? { returned_outside_processor: true } : {},
    })
    .select('id, processor_refund_id, status, amount')
    .single();

  if (ledgerError) {
    // 23505 on the idempotency key: this exact request has been made before.
    // Return what it produced rather than refunding a second time.
    if (ledgerError.code === '23505') {
      const { data: existing } = await supabaseServer
        .from('payment_refunds')
        .select('id, processor_refund_id, amount, currency, status, failure_code, failure_message')
        .eq('idempotency_key', idempotencyKey)
        .maybeSingle();

      if (existing) {
        /**
         * WHAT the earlier attempt did decides what a replay means.
         *
         * This used to return `ok: true` for any existing row, without reading
         * `status`. So replaying a request whose refund had FAILED —
         * `balance_insufficient`, say — reported success with a null
         * `processorRefundId`, and the callers acted on it: the booking was
         * marked refunded, an audit entry was written at severity `critical`,
         * and the client was emailed about money that never moved.
         */
        if (existing.status === 'succeeded') {
          log.info({ refundId: existing.id }, 'Replayed request; returning the original refund');
          return {
            ok: true,
            refundId: existing.id,
            processorRefundId: existing.processor_refund_id,
            amount: Number(existing.amount),
            currency: existing.currency,
            replayed: true,
          };
        }

        if (existing.status === 'pending') {
          // Still in flight, or orphaned by a crash. Either way the caller must
          // not fire side effects — the money may yet move, or may not.
          log.warn({ refundId: existing.id }, 'Replayed a refund that is still pending');
          return {
            ok: false,
            code: 'IN_FLIGHT',
            message: 'This refund is still being processed. Check again shortly before retrying.',
          };
        }

        // failed / canceled. Report the original failure rather than a false
        // success; a genuine retry is a new intent and needs a new request id.
        log.warn(
          { refundId: existing.id, status: existing.status, failureCode: existing.failure_code },
          'Replayed a refund that did not succeed'
        );

        return {
          ok: false,
          code: 'PROCESSOR_ERROR',
          message:
            existing.failure_message ||
            'This refund was attempted before and did not go through. Try again as a new refund.',
        };
      }
    }

    // 23514 is the over-refund guard, which holds the row lock and is the only
    // correct place for that check.
    if (ledgerError.code === 'P0001' || ledgerError.code === '23514') {
      return {
        ok: false,
        code: 'EXCEEDS_REMAINING',
        message: 'That would refund more than this payment still has available.',
      };
    }

    log.error({ err: ledgerError }, 'Could not open the refund ledger row');
    return { ok: false, code: 'PROCESSOR_ERROR', message: 'The refund could not be started.' };
  }

  /*
   * The refund, on the client's timeline.
   *
   * Money arriving was recorded and money going back was not — the one
   * financial event with no trail beside the client it belongs to. Written in
   * the business's language, like every other activity, because this is its
   * own history rather than a label on a control.
   *
   * Non-blocking: a refund that has already left Stripe must not be reported
   * as failed because a timeline row could not be written.
   */
  /**
   * ───────────────────────────────────────────────────────────────────────────
   * THE CLIENT ASKED FOR THIS, AND HAS NOW BEEN ANSWERED.
   *
   * A client can ask for money back from the portal, which writes
   * `refund_requests` and raises a card. The owner usually answers from that
   * card — but they can equally answer from the Finance page or from chat, and
   * then the money goes back and the card sits there still asking for it.
   *
   * So the request is settled wherever the refund was issued FROM.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * IT CANNOT AFFECT THE REFUND. Deliberately, in four ways:
   *
   *  1. It runs AFTER the money has moved, at the two points
   *     `recordRefundActivity` already runs — the two places this file has
   *     established mean "a refund really happened".
   *  2. It is fire-and-forget inside its own try/catch, the same shape as
   *     `recordRefundActivity`, so nothing it does can throw into the refund
   *     path or delay the answer to the caller.
   *  3. It reads `booking_id` with its OWN query rather than widening
   *     `TRANSACTION_COLUMNS`, so the select the refund itself depends on is
   *     byte-for-byte what it was.
   *  4. It writes one column of one row of `refund_requests`, scoped to this
   *     business and to the open statuses, and touches no money table.
   *
   * A failure here leaves a settled refund and a stale card, which is the
   * state that exists today. It can never leave an unsettled refund.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const settleRefundRequest = () => {
    void (async () => {
      try {
        /*
         * Which booking this payment was for. The same two links
         * `refundableBookingsFor` follows, for the same reason: a website sale
         * writes `booking_id` on the transaction, while an invoiced booking
         * leaves it null and carries the booking on the invoice.
         */
        const { data: txRow } = await supabaseServer
          .from('payment_transactions')
          .select('booking_id')
          .eq('id', tx.id)
          .eq('user_id', userId)
          .maybeSingle();

        let bookingId = (txRow?.booking_id as string | null) ?? null;

        if (!bookingId && tx.invoice_id) {
          const { data: invoice } = await supabaseServer
            .from('payment_invoices')
            .select('booking_id')
            .eq('id', tx.invoice_id)
            .eq('user_id', userId)
            .maybeSingle();
          bookingId = (invoice?.booking_id as string | null) ?? null;
        }

        if (!bookingId) return;

        /* Imported here rather than at the top: this file must not grow a
           static dependency on the request layer, which knows nothing about
           money and must never be asked to. */
        const { refundRequestRepository } = await import(
          '@/lib/repositories/RefundRequestRepository'
        );

        const { data: open } = await refundRequestRepository.openForBooking(bookingId, userId);
        if (!open) return;

        /* With the payment it came out of. Nothing else ever knows this: the
           request names a booking, and the money may sit an invoice away. */
        await refundRequestRepository.decide(open.id, userId, 'refunded', tx.id);
        log.info(
          { refundRequestId: open.id, bookingId },
          "A client's refund request was answered by this refund"
        );
      } catch (err) {
        /* Logged and dropped. The refund stands. */
        log.error({ err }, 'Could not settle the refund request this refund answers');
      }
    })();
  };

  const recordRefundActivity = () => {
      if (tx.invoice_id || tx.user_id) {
        void (async () => {
          try {
            const { data: invoice } = await supabaseServer
              .from('payment_invoices')
              .select('contact_id, invoice_number')
              .eq('id', tx.invoice_id ?? '')
              .maybeSingle();

            if (!invoice?.contact_id) return;

            const { data: ownerProfile } = await supabaseServer
              .from('business_profiles')
              .select('language')
              .eq('user_id', tx.user_id)
              .maybeSingle();
            const ownerLocale = ownerProfile?.language || 'en';

            await crmActivityRepository.create({
              user_id: tx.user_id,
              contact_id: invoice.contact_id,
              activity_type: 'refund_issued',
              title: activitySentence('refund_issued', {
                amount: new Intl.NumberFormat(
                  ownerLocale === 'he' ? 'he-IL' : ownerLocale === 'es' ? 'es-ES' : 'en-US',
                  { style: 'currency', currency: tx.currency || 'USD' }
                ).format(amount.amountMajor),
              }, ownerLocale),
              description: JSON.stringify({
                kind: 'refund_issued',
                amount: amount.amountMajor,
                currency: tx.currency,
                reason: reason || undefined,
                invoiceNumber: invoice.invoice_number || undefined,
              }),
              auto_logged: true,
              source_capability: 'payments',
              source_entity_id: transactionId,
            });
          } catch (err) {
            log.warn({ err, refundId: ledgerRow.id }, 'Refund activity logging failed (non-blocking)');
          }
        })();
      }
  };

  if (settledByHand) {
    /*
     * Done. No processor to call — the money already moved, by hand.
     *
     * Everything downstream is identical to a Stripe refund because it is
     * driven by the ledger row, not by this function: recompute_transaction_
     * refund_state sets the transaction, propagate_refund_to_invoice sets the
     * invoice, propagate_refund_to_booking sets the booking. That is why a
     * business with no processor gets the same reporting, the same journey and
     * the same export as one with Stripe.
     */
    log.info(
      { refundId: ledgerRow.id, amount: amount.amountMajor },
      'Manual refund recorded'
    );

    recordRefundActivity();
    settleRefundRequest();

    return {
      ok: true,
      refundId: ledgerRow.id,
      // Null, not a made-up id: no processor issued this, and a reconciler
      // matching on references must not find a value that matches nothing.
      processorRefundId: null,
      amount: amount.amountMajor,
      currency: tx.currency,
      replayed: false,
    };
  }

  /*
   * The row this request opened, as the app's two post-reply writes expect to
   * find it: still `pending`, with no Stripe id yet (A-4, FR 14).
   *
   * Both writes are compare-and-set through the repository. Since the webhook
   * records `refund.*` events, it can reach this row first (the event can land
   * before Stripe's reply does). If it has, the count is 0, and the webhook's
   * state stands: it is Stripe's own word. In particular, a lost reply must not
   * write `failed` over a refund the webhook already recorded as `succeeded`.
   */
  const OPENED_BY_THIS_REQUEST = { status: 'pending', processorRefundId: null } as const;

  // Now Stripe. Only the call is inside the try: the catch below describes a
  // failed Stripe call and nothing else, so it can never write `failed` over
  // money that has moved.
  let stripeRefund: Stripe.Refund;
  try {
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);

    stripeRefund = await stripe.refunds.create(
      {
        // Non-null by the guard above: a null target on a non-manual refund
        // returned MISSING_REFERENCE before the ledger row was written.
        ...stripeTarget!,
        amount: amount.amountMinor,
        reason: request.stripeReason ?? 'requested_by_customer',
        // Our ledger row's id, so the webhook can match Stripe's `refund.*`
        // event to this row even if it arrives before the write below (F1).
        // The row id only: nothing else of ours goes into Stripe metadata.
        metadata: { [REFUND_ROW_ID_METADATA_KEY]: ledgerRow.id },
      },
      {
        // Two layers of the same guarantee. The database key stops a second row;
        // this stops a second refund if the first response was lost in transit
        // and the row never got written.
        idempotencyKey,
        ...stripeRequestOptions(stripeAccount!),
      }
    );
  } catch (error) {
    const stripeCode = (error as { code?: string })?.code;
    const message = error instanceof Error ? error.message : String(error);

    /*
     * Money fix B #7a: no answer is not a refusal. The row is left `pending`
     * with no Stripe id, holding its budget, and nothing is written. The next
     * refund on this payment checks it with Stripe first (see
     * `confirmPendingRefund`), and a `refund.*` event, if one arrives, still
     * finds it by `refund_row_id`.
     */
    if (!stripeDefinitelyRefused(error)) {
      log.warn(
        { err: error, refundId: ledgerRow.id, stripeCode, statusCode: (error as { statusCode?: unknown })?.statusCode },
        'Stripe did not answer the refund; outcome unknown, row left pending'
      );
      return {
        ok: false,
        code: 'IN_FLIGHT',
        message: UNCONFIRMED_MESSAGE,
        refundId: ledgerRow.id,
        refusal: { kind: 'unconfirmed' },
      };
    }

    const { data: failedWrite, error: failedWriteError } = await paymentRefundRepository.applyStripeRefundState(
      userId,
      tx.id,
      ledgerRow.id,
      OPENED_BY_THIS_REQUEST,
      {
        status: 'failed',
        failure_code: stripeCode ?? null,
        failure_message: message.slice(0, 500),
        updated_at: new Date().toISOString(),
      }
    );
    if (failedWriteError) {
      // Logged, not mapped (SA C-2). The row stays `pending`; a `refund.*`
      // event, if Stripe did make the refund, still finds it by `refund_row_id`.
      log.error({ err: failedWriteError, refundId: ledgerRow.id }, 'Could not mark the refund ledger row failed');
    } else if (failedWrite?.count === 0) {
      log.info({ refundId: ledgerRow.id }, "Webhook already recorded Stripe's answer; keeping it");
    }

    log.error({ err: error, stripeCode }, 'Stripe refused the refund');

    // The connected account has already been paid out. Distinct from a generic
    // failure because the business can act on it — and because marking the
    // transaction refunded here would claim money moved when none did.
    if (stripeCode === 'balance_insufficient') {
      return {
        ok: false,
        code: 'BALANCE_INSUFFICIENT',
        message:
          'This payment has already been paid out, so there are not enough funds in the Stripe balance to refund it.',
      };
    }

    return {
      ok: false,
      code: 'PROCESSOR_ERROR',
      // The provider's own words only in development. In production they leak
      // internals to whoever clicked the button.
      message:
        process.env.NODE_ENV === 'development'
          ? message
          : 'The refund could not be completed. Nothing has been charged back.',
    };
  }

  /*
   * Stripe has answered. Record what it actually said (slice 3, S3-1).
   *
   * `pending` / `requires_action` stays `pending`: the money has not moved yet,
   * and a row marked `succeeded` would count as returned in every total. An
   * answer we do not recognise is treated as still in flight, never as success.
   * `succeeded_at` is written only for a success, so a pending answer can never
   * blank a time the webhook already recorded (C-8).
   *
   * The write does not throw (the repository returns its error) and must not:
   * the answer below follows Stripe's reply whatever happens to this write
   * (SA C-2). If it fails, the row stays `pending` with no Stripe id, and the
   * webhook fills it in through `refund_row_id`. A P0001 here should be
   * unreachable: a `pending` row already holds its budget in
   * `refund_guard_before`. It is logged, not mapped.
   */
  const ledgerStatus = mapStripeRefundStatus(stripeRefund.status) ?? 'pending';
  const now = new Date().toISOString();
  const answer: StripeRefundStatePatch = {
    status: ledgerStatus,
    processor_refund_id: stripeRefund.id,
    updated_at: now,
  };
  if (ledgerStatus === 'succeeded') answer.succeeded_at = now;
  if (ledgerStatus === 'failed') answer.failure_code = stripeRefund.failure_reason ?? null;

  const { data: written, error: writeError } = await paymentRefundRepository.applyStripeRefundState(
    userId,
    tx.id,
    ledgerRow.id,
    OPENED_BY_THIS_REQUEST,
    answer
  );
  if (writeError) {
    log.error({ err: writeError, refundId: ledgerRow.id }, "Could not record Stripe's answer on the refund ledger row");
  } else if (written?.count === 0) {
    log.info({ refundId: ledgerRow.id }, "Webhook already recorded Stripe's answer; keeping it");
  }

  if (ledgerStatus === 'pending') {
    /*
     * Accepted, not done (SA-9). The existing `IN_FLIGHT` result, so no caller
     * emails the client, writes the booking, records CRM activity or audits a
     * refund that has not happened. The webhook moves the row on when Stripe
     * confirms. Its own message: the request reached Stripe and must not be
     * repeated, which the replay-path wording does not say.
     */
    log.info(
      { refundId: ledgerRow.id, stripeRefundId: stripeRefund.id, stripeStatus: stripeRefund.status },
      'Refund accepted by Stripe and still processing'
    );
    return { ok: false, code: 'IN_FLIGHT', message: PROCESSING_AT_STRIPE_MESSAGE, refundId: ledgerRow.id };
  }

  if (ledgerStatus !== 'succeeded') {
    /*
     * Stripe answered at once that the refund failed (or was canceled). This
     * used to return `ok: true`, so callers emailed the client and recorded a
     * refund for money that never moved (SA Q-SA-5).
     */
    log.warn(
      { refundId: ledgerRow.id, stripeRefundId: stripeRefund.id, stripeStatus: stripeRefund.status, failureReason: stripeRefund.failure_reason },
      'Stripe did not complete the refund'
    );
    return {
      ok: false,
      code: 'PROCESSOR_ERROR',
      message: 'The refund could not be completed. Nothing has been charged back.',
    };
  }

  log.info(
    { refundId: ledgerRow.id, stripeRefundId: stripeRefund.id, amount: amount.amountMajor },
    'Refund issued'
  );

  recordRefundActivity();
  settleRefundRequest();

  return {
    ok: true,
    refundId: ledgerRow.id,
    processorRefundId: stripeRefund.id,
    amount: amount.amountMajor,
    currency: tx.currency,
    replayed: false,
  };
}
