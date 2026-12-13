/**
 * One list of money, grouped by the thing that was sold.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE SHAPE
 *
 *   Booking  ─ "Sarah's session, 12 Sep, ₪600, plan 2 of 3, payment failed"
 *     ├ ✓ 1 Sep  ₪200  paid
 *     ├ ✓ 1 Oct  ₪200  paid
 *     └ ⚠ 1 Nov  ₪200  card declined
 *
 * The BOOKING is the container. An invoice, a payment and a plan are not three
 * subjects — they are three facts about one session, and a business owner asks
 * "have I been paid for Sarah's session?", never "is that a transaction or an
 * invoice?".
 *
 * WHY THIS REPLACED TWO TABS
 *
 * Invoices and Payments were separate lists, so a paid invoice appeared in BOTH:
 * the same ₪200 as an invoice row and again as a payment row, with the reader
 * left to work out they were one event. Totals across the two could not be
 * added, and nothing said so.
 *
 * Two levels of collapsing happen here, in order:
 *   1. an invoice and the payments that settled it become one ENTRY
 *   2. every entry for a booking sits under one ITEM
 *
 * Money with no booking is still money: an ad-hoc invoice, or a website purchase
 * that never became an appointment, stands as its own item. The booking is the
 * container where one exists, not a requirement.
 *
 * Pure — no I/O, no formatting, no React. Deliberately: the one catastrophic
 * failure when merging two lists is counting the same money twice, and a total
 * that silently doubles is worse than the tabs it replaces, because those were
 * at least visibly separate. Purity is what lets that be proven.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/payments
 */

import { chargedOnInvoice, overpaidOf } from './overpaid';

/** How money was collected. A property of the event, not a tab it lives in. */
export type CollectionMethod = 'direct' | 'invoice' | 'plan';

export type MoneyStatus =
  | 'paid'
  | 'partially_refunded'
  | 'refunded'
  | 'awaiting_payment'
  | 'overdue'
  | 'failed'
  | 'draft'
  | 'cancelled';

export interface MoneyInvoice {
  id: string;
  invoice_number?: string | null;
  amount: number;
  currency: string;
  status: string;
  due_date?: string | null;
  paid_at?: string | null;
  created_at: string;
  contact_id?: string | null;
  booking_id?: string | null;
  refunded_amount?: number | null;
  refund_status?: string | null;
  /**
   * The day money went BACK, which `payment_transactions` has always carried
   * and the invoice side never read.
   *
   * Without it a refunded invoice could only be dated by `paid_at`, so its row
   * said "Paid · 26 Nov" beside a status of "Partly refunded" and the reader
   * had no way to learn when the return happened. Reported 2026-11-27.
   */
  refunded_at?: string | null;
  /**
   * When the client was actually asked to pay — NULL means never.
   *
   * Carried for `cancelledMoneyOf`, which will not write off an invoice nobody
   * ever sent. See that function for why.
   */
  sent_at?: string | null;
  /**
   * Denormalised on the invoice itself. There is no crm_contacts join on this
   * path, and an invoice records who it was addressed to at the time — which is
   * the right answer even if the contact has since been renamed or deleted.
   */
  client_name?: string | null;
  client_email?: string | null;
  /** First line item names what was sold, which is a better row title than a number. */
  line_items?: Array<{ description?: string | null }> | null;
  stripe_invoice_id?: string | null;
  stripe_hosted_invoice_url?: string | null;
}

export interface MoneyTransaction {
  id: string;
  amount: number;
  currency: string;
  status: string;
  description?: string | null;
  invoice_id?: string | null;
  booking_id?: string | null;
  service_id?: string | null;
  contact_id?: string | null;
  paid_at?: string | null;
  created_at: string;
  refunded_amount?: number | null;
  refund_status?: string | null;
  payment_method?: string | null;
  refunded_at?: string | null;
  refund_reason?: string | null;
  stripe_payment_intent_id?: string | null;
  stripe_charge_id?: string | null;
  /** 'stripe' | 'manual' | … — who took the money, if anyone did. */
  processor_type?: string | null;
  /**
   * A plan period's own numbers, written by the webhook.
   *
   * The stored `description` says "Payment 1 of 3" in ENGLISH — it is written
   * once, in the database, and read by every language. Carrying the numbers
   * instead lets the caller phrase it in the reader's language.
   */
  metadata?: Record<string, unknown> | null;
  /** Joined, as the transactions list already does. */
  contact?: { first_name?: string | null; last_name?: string | null; email?: string | null } | null;
}

/** What the caller knows about a booking, for the row's heading. */
export interface MoneyBooking {
  id: string;
  /**
   * The JOB's own state, which the money cannot be asked for.
   *
   * `flow.cancelled` counts money that was billed and called off, so it only
   * knows a cancellation that VOIDED something. Cancel a booking whose payment
   * has already settled and the refund lands in `refunded` instead, leaving
   * nothing anywhere to say the job itself was called off.
   *
   * Optional, so a caller that has not been updated still type-checks.
   */
  status?: string | null;
  title: string;
  startTime?: string | null;
  contactId?: string | null;
  /**
   * Who the booking is for, as the booking itself recorded it.
   *
   * `scheduling_bookings` keeps `client_first_name` / `client_last_name` on the
   * row — they are captured by the public widget before any contact exists, so
   * they are present even when `contact_id` is not. Used as the last fallback
   * for the row's client column, which otherwise reads "—" for a booking whose
   * invoice was raised without a `client_name` and whose payment carries no
   * contact join: three ways of not knowing a name the booking was holding all
   * along.
   *
   * Optional, so a caller that has not been updated still type-checks.
   */
  clientName?: string | null;
  /**
   * Who called the booking off (`scheduling_bookings.cancelled_by`: 'owner',
   * 'client' or 'system'), and the appointment's own time with no fallback
   * (`start_time`; `startTime` above falls back to the order date for a
   * product). Both for the Money card's story only. Optional.
   */
  cancelledBy?: string | null;
  meetingAt?: string | null;
  /** When the booking was made (`created_at`), for the card's "Booked" step. */
  createdAt?: string | null;
  /**
   * The package this booking is a session OF, if it is one.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * A package or an accepted quote writes ONE booking to head it and one child
   * booking per session, all pointing back at the head through
   * `scheduling_bookings.parent_booking_id`. The payment plan then bills a
   * session at a time, so each instalment names a different child.
   *
   * Grouped by booking alone, that renders as one row per session: a six-session
   * quote worth 450 appeared as six rows of 74.99, each honestly labelled
   * "payment plan · 1 payment", with the thing the client actually bought
   * nowhere on the page. The sessions are not six orders; they are one.
   *
   * So rows are grouped by the HEAD of the package where there is one. Null for
   * an ordinary standalone booking, which is its own head.
   * ───────────────────────────────────────────────────────────────────────────
   */
  parentId?: string | null;
}

export interface MoneyPeriod {
  id: string;
  installmentNumber: number;
  amount: number;
  /**
   * The installment's own currency.
   *
   * Carried because a plan is not obliged to bill in the currency of the row it
   * is grouped under, and the totals card keeps its buckets apart. Optional
   * only so a caller that has not been updated still type-checks; it falls back
   * to the item's currency.
   */
  currency?: string;
  dueDate: string | null;
  status: string;
  paidAt: string | null;
  transactionId: string | null;
  /**
   * How this period becomes billable: on its date, or when the owner says the
   * work happened.
   *
   * Carried so `unpaidPeriods` can tell a debt from an agreement. Optional only
   * so a caller that has not been updated still type-checks; absent reads as
   * `'date'`, which is the column's own default and the behaviour before this.
   */
  trigger?: 'date' | 'manual' | null;
  /** The invoice raised for this period, once one has been. */
  invoiceId?: string | null;
  /**
   * That invoice's NUMBER, so the schedule can name the money the way the
   * owner and the client both already do.
   *
   * An invoice-backed period is one piece of money with two names — "Payment
   * 2" here, `INV-00032` everywhere else — and until the row carried this,
   * nothing on the page connected them. Joined on `invoiceId` from invoices
   * the caller has already read, exactly like `refundedAmount`. Optional so a
   * caller that has not been updated still type-checks; absent reads as a
   * period with no invoice to name.
   */
  invoiceNumber?: string | null;
  /**
   * The day the schedule was written, which is when this money was agreed.
   *
   * The counterpart of `MoneyEntry.raisedAt`, and carried for the same reason:
   * a period's `dueDate` points forward, so it cannot answer a period that ends
   * today. Optional so a caller that has not been updated still type-checks.
   */
  createdAt?: string | null;
  /**
   * How much of THIS period came back.
   *
   * The installment row does not carry it: `refunded_amount` is derived by
   * trigger onto the INVOICE the period raised, so it is joined on `invoiceId`
   * from invoices the caller has already read.
   *
   * Without it the schedule under a credited order read "paid ₪400" on every
   * line while the row above showed the whole sum returned, and nothing on
   * screen said which period the money had come off. Optional so a caller that
   * has not been updated still type-checks; absent reads as no refund.
   */
  refundedAmount?: number | null;
  /**
   * The meeting this period bills, for a plan paid after each meeting.
   *
   * Read from `payment_plan_installments.meeting_id` and the meeting itself, so
   * the order card can say "Meeting 1, Dec 9, passed, not marked yet" and the
   * schedule can say "after meeting 1" where it used to print "Due · —".
   * `status` is `scheduling_meetings.meeting_status`: `held`, `no_show`,
   * `cancelled`, or null while the owner has not marked it. Optional: absent
   * on a dated period and from any caller that does not read meetings.
   */
  meeting?: {
    id: string;
    startTime: string | null;
    status: string | null;
    number: number | null;
  } | null;
  /** When this period was called off (`payment_plan_installments.cancelled_at`), for the card's event order. */
  cancelledAt?: string | null;
}

export interface MoneyPlan {
  id: string;
  installmentCount: number;
  periodsPaid: number;
  /**
   * The plan's real state: `active`, `past_due`, `cancelled`, `completed`.
   *
   * Was hardcoded to `active` because nothing read
   * `payment_plan_subscriptions` — so a stopped plan still showed as running.
   */
  status: string;
  /**
   * The `payment_plan_subscriptions` row, when this sale was bound to Stripe.
   *
   * Distinct from `id`, which is the plan OFFER the sale was made under. This
   * is the handle for stopping it — the offer cannot be cancelled, a sale can.
   * Null for a plan projected locally and never bound.
   */
  subscriptionId?: string | null;
  periods: MoneyPeriod[];
}

/** One money event: an invoice with the payments that settled it, or a lone payment. */
export interface MoneyEntry {
  key: string;
  method: CollectionMethod;
  status: MoneyStatus;
  amount: number;
  refunded: number;
  /**
   * How much MORE than this invoice's bill its payments took, before any
   * refund. Absent or 0 on every ordinary entry, and always absent on a loose
   * payment, whose amount IS the charge.
   *
   * Money audit 2026-12-11 (#1-display): a ₪46.66 invoice charged ₪93.32 at
   * Stripe showed nowhere. Collected deliberately stays the BILL (a refund
   * eats this excess first, see `collectedOf`); only the owner's note reads
   * it, through `overpaidByCurrency`, net of what was already given back.
   */
  overpaid?: number;
  /**
   * WHEN that `refunded` figure went back, when the source recorded it.
   *
   * Separate from `date` on purpose. `date` is the one date a row leads with,
   * and for a partly refunded invoice that is still the day it was paid: the
   * client's money did arrive and some of it stayed. This carries the second
   * event so a row can report both without the refund displacing the payment.
   *
   * Null on a plan period, which records a refunded AMOUNT and no date for it.
   */
  refundedAt?: string | null;
  currency: string;
  /** Whichever date matters most for this state — see `dateKind`. */
  date: string;
  /**
   * WHICH date `date` is. One unlabelled date that silently means due-or-paid-
   * or-created is worse than none: a row reading "3 Oct" tells the reader
   * nothing about whether that has happened or is going to.
   */
  dateKind: 'paid' | 'due' | 'created' | 'refunded';
  invoiceId: string | null;
  invoiceNumber: string | null;
  transactionIds: string[];
  description: string | null;

  /** Who the money is from. The thing people scan a money list for. */
  contactName: string | null;
  contactEmail: string | null;
  /** What was sold — the first line item, or the payment's description. */
  serviceLabel: string | null;
  /**
   * True when this entry is one period of a payment plan.
   *
   * The detail drawer labelled `serviceLabel` "Service" for every entry, so a
   * plan period read "שירות: תשלום 1 מתוך 3" — naming the instalment as though
   * it were the thing being sold.
   */
  isPlanPeriod?: boolean;
  /**
   * Which period of how many, for a caller that can phrase it.
   *
   * `installmentLabel` lets a caller holding `t` name the period at build time,
   * and the CRM drawer uses it — but `/api/payments/money` builds these on the
   * server, where there is no reader and no language, so it passed nothing and
   * every entry fell back to the English `description` the webhook stored.
   * Carrying the raw numbers lets the payments page phrase it in the browser,
   * from the same `payments.installment_payment` string the CRM drawer uses,
   * instead of translating the same sentence a second time on the server.
   */
  planPeriod?: { number: number; count: number };
  /**
   * The day this money was RAISED, whatever has happened to it since.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * `date` answers "what is the latest thing that happened to this", so for an
   * unpaid invoice it is the DUE date — a date in the future. That makes it the
   * wrong field to ask a period of: money not yet due can never fall inside a
   * window that ends today, so a card summing it reads zero however much is
   * owed.
   *
   * This one never moves. A caller windowing DEBTS asks this ("what did I bill
   * in October, and where does it stand now"); a caller windowing EVENTS asks
   * `date` ("what arrived in October"). Both are needed, and they are not the
   * same question.
   * ───────────────────────────────────────────────────────────────────────────
   */
  raisedAt?: string | null;
  dueDate: string | null;
  paidAt: string | null;
  paymentMethod: string | null;
  stripeInvoiceId: string | null;
  /** Stripe's own hosted page, for "view in Stripe" and as a fast copy-link path. */
  stripeHostedUrl: string | null;
  /**
   * When the client was asked to pay, or null if they never were.
   *
   * Only invoices have one. A payment was by definition never "sent", and a
   * plan period is not asked for until an invoice is raised for it.
   */
  sentAt?: string | null;
  /**
   * Whether a real job sits behind this invoice.
   *
   * A booking, which a quote's invoice also carries. It is what separates an
   * invoice for agreed work from a draft somebody binned, and it is the signal
   * `cancelledMoneyOf` reaches for when `sent_at` cannot answer.
   */
  backedByBooking?: boolean;
  /** The payment intent or charge, for support and reconciliation. */
  processorRef: string | null;
  /**
   * Who took the money — 'stripe', 'manual', or unknown.
   *
   * Distinct from `processorRef` being null, and the distinction decides
   * whether a refund can be offered. No reference on a Stripe payment means the
   * platform cannot return it; no reference on MANUAL money means there was
   * never anything to reference, and the business returns it by hand and
   * records that here.
   */
  processorType: string | null;
}

/** A row in the list: a booking and everything financial about it, or lone money. */
export interface MoneyItem {
  key: string;
  /** `booking` when a booking groups this; `standalone` for money with none. */
  kind: 'booking' | 'standalone';
  /**
   * This order's job was called off.
   *
   * Separate from `status`, which describes the MONEY. The two disagree
   * routinely and both are true: a cancelled job can hold a payment that
   * settled and was then returned, which is `cancelled` and `refunded` at once.
   */
  bookingCancelled?: boolean;
  /** Who called it off, when the booking says ('owner' / 'client' / 'system'). */
  bookingCancelledBy?: string | null;
  /** The appointment's time, when the booking has one. */
  bookingMeetingAt?: string | null;
  /** When the booking was made. */
  bookingCreatedAt?: string | null;
  title: string;
  status: MoneyStatus;
  /** `mixed` when a booking's entries were collected in more than one way. */
  method: CollectionMethod | 'mixed';

  amount: number;
  refunded: number;
  currency: string;
  date: string;

  bookingId: string | null;
  contactId: string | null;
  /** Taken from the row's entries, so a booking row names its client too. */
  contactName: string | null;
  entries: MoneyEntry[];
  plan?: MoneyPlan;
  /**
   * Set when this order came from a quote the client accepted, with the day
   * they accepted it. Added by the Money route after grouping (one read of
   * `proposals`), for the order timeline's "Quote accepted" step. Absent means
   * no quote, or a caller that does not read quotes.
   */
  quote?: { acceptedAt: string | null };

  /**
   * True when this row IS the money, so there is nothing to nest under it.
   *
   * Only standalone rows — an ad-hoc invoice, a website purchase — are flat. A
   * BOOKING always collapses, even when it holds a single invoice: the booking
   * is the container, and hiding that hierarchy whenever it happens to hold one
   * thing means the common case never shows the shape at all.
   */
  simple: boolean;
}

/**
 * What an entry says at a glance.
 *
 * Refund state wins over paid state: "paid" on money that went back is the more
 * misleading of the two. Partial stays distinct from full — the business kept
 * something, and collapsing them would misstate revenue on screen.
 */
function entryStatus(
  invoice: MoneyInvoice | null,
  transactions: MoneyTransaction[],
  refunded: number,
  amount: number,
  /* What the payments actually took. "Refunded in full" is measured against
     THAT, as the database trigger measures it: a doubled charge with the
     duplicate refunded is partly refunded, not "you kept 0". Defaults to the
     bill, which is today's comparison for every ordinary entry. */
  charged: number = amount
): MoneyStatus {
  if (refunded > 0) return refunded >= Math.max(amount, charged) ? 'refunded' : 'partially_refunded';

  if (transactions.some(t => ['succeeded', 'refunded'].includes(t.status))) return 'paid';

  // Attempted and did not arrive. "Awaiting payment" would flatten that away.
  if (transactions.length > 0 && transactions.every(t => t.status === 'failed')) return 'failed';

  if (!invoice) return 'awaiting_payment';

  switch (invoice.status) {
    case 'draft':
      return 'draft';
    case 'cancelled':
      return 'cancelled';
    case 'overdue':
      return 'overdue';
    case 'paid':
    case 'refunded':
    case 'partially_refunded':
      // The invoice claims paid but no payment backs it — the exact state the
      // money-correctness work exists to prevent. Reported as awaiting rather
      // than repeating the claim, because this list is where it would be caught.
      return 'awaiting_payment';
    default:
      return 'awaiting_payment';
  }
}

/** The worst thing true of a booking is what its row should say. */
const STATUS_SEVERITY: MoneyStatus[] = [
  'failed',
  'overdue',
  'awaiting_payment',
  'partially_refunded',
  'refunded',
  'paid',
  'draft',
  'cancelled',
];

/*
 * ─────────────────────────────────────────────────────────────────────────────
 * AN ORDER WITH MONEY STILL TO COLLECT DOES NOT REPORT `paid`.
 *
 * This read the ENTRIES alone, and an entry only exists once something has
 * been billed. So a two-stage plan that took its first payment and has not
 * raised the second has exactly one entry — the paid invoice — and the row
 * reported `paid` while the rest was still owed, some of it late.
 *
 * Measured on the live database, 2026-11-09: 18 orders are in that state, 9 of
 * them holding an OVERDUE stage. `item.amount` already counts the whole job
 * (see the builder below), so those rows carried a face value no entry
 * accounted for beside a status saying it had all come in.
 *
 * WHY THE ENTRIES STILL DECIDE FIRST
 *
 * They are the stronger evidence wherever they say anything pressing. A failed
 * charge or an overdue invoice is a fact about money that was actually asked
 * for; the plan only describes what is scheduled. So the entries win, and the
 * plan is consulted ONLY when they have nothing left to report — `paid`,
 * `draft` or `cancelled`, the three that claim there is nothing outstanding.
 *
 * WHICH PERIODS COUNT AS STILL OWED
 *
 * Exactly the predicate the plan-only builder uses, deliberately, so the two
 * cannot disagree about what "owing" means:
 *
 *   - not settled — `SETTLED_PERIOD_STATUSES` is `['paid', 'cancelled']`, and
 *     a VOIDED stage is settled in this sense. Nobody owes an instalment that
 *     was written off, so a cancelled quotation that took one stage and voided
 *     the rest keeps reporting `paid`: on the money axis that is true, and the
 *     fact that the JOB was called off is `bookingCancelled`, a separate field
 *     precisely because the two axes disagree routinely.
 *   - not already billed — a period with an invoice is represented by that
 *     invoice's entry, which the roll-up above has already weighed. Counting it
 *     here would let the plan overrule the entry that supersedes it.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function rollUpStatus(entries: MoneyEntry[], plan?: MoneyPlan): MoneyStatus {
  let fromEntries: MoneyStatus = 'awaiting_payment';
  for (const status of STATUS_SEVERITY) {
    if (entries.some(e => e.status === status)) {
      fromEntries = status;
      break;
    }
  }

  // The entries already report something the owner must act on.
  if (fromEntries !== 'paid' && fromEntries !== 'draft' && fromEntries !== 'cancelled') {
    return fromEntries;
  }

  const owed = (plan?.periods ?? []).filter(
    period => !SETTLED_PERIOD_STATUSES.includes(period.status) && !billedAsAnEntry(period)
  );
  if (owed.length === 0) return fromEntries;

  /* Late money leads, as it does in `STATUS_SEVERITY`. Anything else has
     simply not been asked for yet, which is what `awaiting_payment` means
     here — the same word the plan-only builder uses for the same state. */
  return owed.some(period => period.status === 'overdue') ? 'overdue' : 'awaiting_payment';
}

export interface BuildMoneyItemsInput {
  invoices?: MoneyInvoice[];
  transactions?: MoneyTransaction[];
  /** Titles and dates for the booking rows. Money whose booking is absent stands alone. */
  bookings?: MoneyBooking[];
  /** Keyed by booking id — a plan belongs to the booking, not to one invoice. */
  plansByBookingId?: Record<string, MoneyPlan>;
  /** Heading for money with no booking. */
  standaloneLabel?: string;
  /**
   * How to name one period of a payment plan, in the reader's language.
   *
   * Supplied by the caller because translations live in the UI layer; without
   * it the stored English description is used, which is what the drawer showed
   * a Hebrew reader.
   */
  installmentLabel?: (installmentNumber: number, installmentCount: number) => string;
}

/**
 * A plan period named in the reader's language, or null if this is not one.
 *
 * The webhook stores `description: "Payment 1 of 3"` — English, in the
 * database, read by every locale. The numbers travel in metadata beside it so
 * the phrasing can be chosen here instead of frozen at write time.
 */
/** Whether a transaction is one period of a payment plan. */
function isPlanPeriod(t: MoneyTransaction): boolean {
  return t.metadata?.source === 'payment_plan';
}

/**
 * Which period of how many, or null if this is not a plan payment.
 *
 * The one place the metadata is read and validated, so the label and the raw
 * numbers cannot disagree about whether an entry is a period.
 */
function planPeriodNumbers(t: MoneyTransaction): { number: number; count: number } | undefined {
  const meta = t.metadata;
  if (!meta || meta.source !== 'payment_plan') return undefined;

  const number = Number(meta.installment_number);
  const count = Number(meta.installment_count);
  if (!Number.isFinite(number) || !Number.isFinite(count) || count < 1) return undefined;

  return { number, count };
}

function planPeriodLabel(
  t: MoneyTransaction,
  installmentLabel?: (installmentNumber: number, installmentCount: number) => string
): string | null {
  if (!installmentLabel) return null;

  const numbers = planPeriodNumbers(t);
  if (!numbers) return null;

  return installmentLabel(numbers.number, numbers.count);
}

/** Step 1: collapse invoices and their payments into entries. */
function buildEntries(
  invoices: MoneyInvoice[],
  transactions: MoneyTransaction[],
  installmentLabel?: (installmentNumber: number, installmentCount: number) => string
): MoneyEntry[] {
  const byInvoice = new Map<string, MoneyTransaction[]>();
  const loose: MoneyTransaction[] = [];

  for (const t of transactions) {
    if (t.invoice_id) byInvoice.set(t.invoice_id, [...(byInvoice.get(t.invoice_id) ?? []), t]);
    else loose.push(t);
  }

  const entries: MoneyEntry[] = invoices.map(invoice => {
    const settling = byInvoice.get(invoice.id) ?? [];

    // From the invoice, which the trigger keeps as the sum over its payments.
    // Adding the transactions' figures here would double-count an invoice
    // settled by two of them.
    const refunded = Number(invoice.refunded_amount ?? 0);

    const settlement = settling.find(t => t.paid_at);

    /* What the payments took, beside what was billed. A separate figure, not a
       new `amount`: see `MoneyEntry.overpaid`. */
    const charged = chargedOnInvoice(invoice.currency, settling);
    const overpaid = overpaidOf(Number(invoice.amount), charged);

    return {
      key: invoice.id,
      method: 'invoice' as const,
      status: entryStatus(invoice, settling, refunded, Number(invoice.amount), charged),
      amount: Number(invoice.amount),
      refunded,
      ...(overpaid > 0 ? { overpaid } : {}),
      /*
       * `date` below deliberately stays the PAID date for a refunded invoice,
       * unlike the loose-payment branch, which leads with the refund. The two
       * differ because an invoice is a bill with its own life: it was raised,
       * it was paid, and then some of it came back. Leading with the return
       * would lose the day the client actually paid, which is the date the
       * rest of this page reconciles against.
       *
       * So the refund is carried alongside instead of replacing it, and the
       * row reports both events.
       */
      refundedAt: invoice.refunded_at ?? null,
      currency: invoice.currency,
      // Paid beats due beats raised: the most recent thing that actually
      // happened, and `dateKind` says which it is.
      date: invoice.paid_at ?? invoice.due_date ?? invoice.created_at,
      dateKind: invoice.paid_at ? 'paid' : invoice.due_date ? 'due' : 'created',
      raisedAt: invoice.created_at,
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoice_number ?? null,
      transactionIds: settling.map(t => t.id),
      description: settling.find(t => t.description)?.description ?? null,

      // The invoice's own record of who it was addressed to — right even if the
      // contact has since been renamed or removed.
      contactName: invoice.client_name ?? null,
      contactEmail: invoice.client_email ?? null,
      serviceLabel: invoice.line_items?.[0]?.description ?? null,
      dueDate: invoice.due_date ?? null,
      paidAt: invoice.paid_at ?? null,
      paymentMethod: settlement?.payment_method ?? null,
      sentAt: invoice.sent_at ?? null,
      backedByBooking: Boolean(invoice.booking_id),
      stripeInvoiceId: invoice.stripe_invoice_id ?? null,
      stripeHostedUrl: invoice.stripe_hosted_invoice_url ?? null,
      processorRef:
        settlement?.stripe_payment_intent_id ?? settlement?.stripe_charge_id ?? null,
      processorType: settlement?.processor_type ?? null,
    };
  });

  for (const t of loose) {
    const refunded = Number(t.refunded_amount ?? 0);

    const contactName = [t.contact?.first_name, t.contact?.last_name]
      .filter(Boolean)
      .join(' ')
      .trim();

    entries.push({
      key: t.id,
      method: 'direct',
      status: entryStatus(null, [t], refunded, Number(t.amount)),
      amount: Number(t.amount),
      refunded,
      refundedAt: t.refunded_at ?? null,
      currency: t.currency,
      // A refunded payment is best dated by when the money went BACK — that is
      // the event the reader is looking for.
      date: t.refunded_at ?? t.paid_at ?? t.created_at,
      dateKind: t.refunded_at ? 'refunded' : t.paid_at ? 'paid' : 'created',
      raisedAt: t.created_at,
      invoiceId: null,
      invoiceNumber: null,
      transactionIds: [t.id],
      description: planPeriodLabel(t, installmentLabel) ?? t.description ?? null,

      contactName: contactName || null,
      contactEmail: t.contact?.email ?? null,
      serviceLabel: planPeriodLabel(t, installmentLabel) ?? t.description ?? null,
      isPlanPeriod: isPlanPeriod(t),
      planPeriod: planPeriodNumbers(t),
      dueDate: null,
      paidAt: t.paid_at ?? null,
      paymentMethod: t.payment_method ?? null,
      stripeInvoiceId: null,
      stripeHostedUrl: null,
      processorRef: t.stripe_payment_intent_id ?? t.stripe_charge_id ?? null,
      processorType: t.processor_type ?? null,
    });
  }

  return entries;
}

/**
 * The list: one row per booking, plus a row for each piece of money that has no
 * booking behind it. Newest first.
 */
export function buildMoneyItems(input: BuildMoneyItemsInput): MoneyItem[] {
  const invoices = input.invoices ?? [];
  const transactions = input.transactions ?? [];
  const bookings = input.bookings ?? [];
  const plansAsGiven = input.plansByBookingId ?? {};

  const bookingById = new Map(bookings.map(b => [b.id, b]));

  /**
   * Which booking heads the order a given booking belongs to.
   *
   * A session of a package resolves to the package; everything else is its own
   * head. The parent has to be a booking we were actually given, or the row
   * would be titled with nothing — the same rule the entry grouping below
   * already applies to a booking id with no booking.
   *
   * One level only, deliberately: a package's child is never itself a package,
   * and following the chain would turn a bad row of data into an infinite loop
   * inside a money report.
   */
  const headOf = (bookingId: string): string => {
    const parentId = bookingById.get(bookingId)?.parentId ?? null;
    return parentId && bookingById.has(parentId) ? parentId : bookingId;
  };

  /**
   * The plans, re-keyed onto the order that owns them.
   *
   * Callers key by the booking an instalment names, which for a package is a
   * different session each time — so one six-instalment plan arrives as six
   * plans of one period. Folded here rather than at each call site, so the CRM
   * drawer and the orders page cannot disagree about what a package is.
   *
   * Periods are deduplicated by id: the same plan reached through two sessions
   * must not count a period twice, which on this list would overstate what the
   * client owes.
   */
  const plans: Record<string, MoneyPlan> = {};
  for (const [bookingId, plan] of Object.entries(plansAsGiven)) {
    const head = bookingById.has(bookingId) ? headOf(bookingId) : bookingId;
    const existing = plans[head];

    if (!existing) {
      plans[head] = { ...plan, periods: [...plan.periods] };
      continue;
    }

    const seen = new Set(existing.periods.map(period => period.id));
    existing.periods.push(...plan.periods.filter(period => !seen.has(period.id)));
    // A bound subscription anywhere in the package binds the package.
    existing.subscriptionId = existing.subscriptionId ?? plan.subscriptionId ?? null;
  }

  for (const plan of Object.values(plans)) {
    // Recomputed from the merged periods, so "2 of 6" cannot disagree with the
    // schedule printed under it — the same rule the callers apply per booking.
    plan.periods.sort((a, b) => a.installmentNumber - b.installmentNumber);
    plan.installmentCount = plan.periods.length;
    plan.periodsPaid = plan.periods.filter(period => period.status === 'paid').length;
  }

  // Which booking each entry belongs to — taken from the invoice or from any of
  // its payments, since either may carry it.
  const bookingOfInvoice = new Map<string, string>();
  for (const invoice of invoices) {
    if (invoice.booking_id) bookingOfInvoice.set(invoice.id, invoice.booking_id);
  }
  for (const t of transactions) {
    if (t.booking_id && t.invoice_id && !bookingOfInvoice.has(t.invoice_id)) {
      bookingOfInvoice.set(t.invoice_id, t.booking_id);
    }
  }

  const entries = buildEntries(invoices, transactions, input.installmentLabel);
  const contactOfInvoice = new Map(invoices.map(i => [i.id, i.contact_id ?? null]));
  const bookingOfTransaction = new Map(transactions.map(t => [t.id, t.booking_id ?? null]));
  const contactOfTransaction = new Map(transactions.map(t => [t.id, t.contact_id ?? null]));

  const grouped = new Map<string, MoneyEntry[]>();
  const standalone: MoneyEntry[] = [];

  for (const entry of entries) {
    const bookingId = entry.invoiceId
      ? bookingOfInvoice.get(entry.invoiceId)
      : bookingOfTransaction.get(entry.transactionIds[0]) ?? null;

    // A booking id we were given no booking for cannot head a row — there would
    // be nothing to call it. Better standalone than a row titled with a uuid.
    //
    // Through `headOf`, so an invoice raised against one session of a package
    // lands on the package's row rather than opening a second one beside it.
    if (bookingId && bookingById.has(bookingId)) {
      const head = headOf(bookingId);
      grouped.set(head, [...(grouped.get(head) ?? []), entry]);
    } else {
      standalone.push(entry);
    }
  }

  const items: MoneyItem[] = [];

  for (const [bookingId, bookingEntries] of grouped) {
    const booking = bookingById.get(bookingId)!;
    const plan = plans[bookingId];
    const methods = new Set(bookingEntries.map(e => e.method));

    items.push({
      key: bookingId,
      kind: 'booking',
      /* Read from the booking rather than inferred from the money: a refunded
         payment and a voided invoice are different events, and only one of
         them leaves a trace in `flow.cancelled`. */
      bookingCancelled: String(booking.status ?? '') === 'cancelled',
      bookingCancelledBy: booking.cancelledBy ?? null,
      bookingMeetingAt: booking.meetingAt ?? null,
      bookingCreatedAt: booking.createdAt ?? null,
      title: booking.title,
      /* The plan goes in too: without it a part-paid order reports `paid`
         while its later stages are still owed. See `rollUpStatus`. */
      status: rollUpStatus(bookingEntries, plan),
      method: plan ? 'plan' : methods.size > 1 ? 'mixed' : [...methods][0],
      /*
       * THE WHOLE JOB, NOT THE INVOICED PART OF IT.
       *
       * This summed entries alone. On a plan whose later phases have not been
       * billed yet there is no entry for them, so a three-payment job agreed at
       * 2,000 rendered as 1,400: the row said "3 payments" beside a figure that
       * accounted for two, and the un-invoiced phase appeared nowhere.
       *
       * Plan periods are added for exactly the periods with no entry
       * representing them, so a phase is counted once, by whichever of the two
       * knows about it. Adding every period instead would double the billed
       * ones straight back up, which is the bug this file just fixed one
       * function above.
       *
       * ───────────────────────────────────────────────────────────────────────
       * A CANCELLED PERIOD IS STILL PART OF THE JOB.
       *
       * This reused `SETTLED_PERIOD_STATUSES`, which is `['paid', 'cancelled']`
       * and is written for a different question — `unpaidPeriods` asks what the
       * business is still WAITING FOR, and a period nobody will pay belongs in
       * neither that figure nor the debt.
       *
       * Asked of the row's total it drops money that was genuinely agreed. A
       * stopped two-period plan whose first period had an invoice raised and
       * whose second never did rendered as:
       *
       *     ₪500.00   0/2 שולמו · בוטל
       *       תשלום 1   ₪500.00   בוטל
       *       תשלום 2   ₪500.00   בוטל
       *
       * — a header worth half the rows directly beneath it, on the one screen
       * where the two are read together. The invoiced period survived as an
       * entry; the uninvoiced one was dropped by its status and existed nowhere.
       *
       * `paid` stays excluded, and for the original reason rather than this one:
       * money that arrived always left an entry behind it — an invoice, or the
       * transaction a processor charge writes — so it is already in the sum
       * above. `billedAsAnEntry` catches the invoice case; the status catches
       * the transaction one, which carries no `invoice_id`.
       * ───────────────────────────────────────────────────────────────────────
       */
      amount:
        bookingEntries.reduce((sum, e) => sum + e.amount, 0) +
        (plan?.periods ?? [])
          .filter(period => period.status !== 'paid' && !billedAsAnEntry(period))
          .reduce((sum, period) => sum + period.amount, 0),
      refunded: bookingEntries.reduce((sum, e) => sum + e.refunded, 0),
      currency: bookingEntries[0].currency,
      date: booking.startTime ?? bookingEntries[0].date,
      bookingId,
      contactId:
        booking.contactId ??
        contactOfInvoice.get(bookingEntries[0].invoiceId ?? '') ??
        null,
      /*
       * From whichever entry knows it, then from the booking itself.
       *
       * This used to stop at the entries, on the belief that "a booking's own
       * record has only an id" — which is not true: the row carries the client
       * name the widget captured. So a booking paid by a transaction with no
       * contact join, or invoiced without a `client_name`, showed "—" in the
       * client column of the orders list while the name sat on the booking.
       */
      // `||`, not `??`: an empty string is a booking that does not know the
      // name either, and it would otherwise render as a blank cell instead of
      // the "—" that says so.
      contactName:
        bookingEntries.find(e => e.contactName)?.contactName ||
        booking.clientName ||
        null,
      entries: bookingEntries,
      ...(plan ? { plan } : {}),
      // A booking is always a container, whatever it holds.
      simple: false,
    });
  }

  /*
   * A PLAN WITH NO ENTRY IS STILL MONEY.
   *
   * ─────────────────────────────────────────────────────────────────────────────
   * Rows above are built from ENTRIES — invoices and transactions grouped by
   * booking. A booking carrying only plan periods never reaches that loop, so its
   * money appeared nowhere: not in the list, not in the row figures, not in the
   * card.
   *
   * It was tempting to call this unreachable. It is not, and Stripe is the reason
   * the mistake is easy to make:
   *
   *   A QUOTE-derived plan bills stage 1 on acceptance, so it always has an
   *   invoice. A STRIPE plan's first charge writes a transaction. Both give the
   *   booking an entry, so both are safe.
   *
   *   `createInstallmentsForBooking` gives it NEITHER. It writes the schedule and
   *   nothing else, and it is reached from the payments plugin and the
   *   `apply_payment_plan` block — neither of which needs Stripe. A business
   *   collecting by bank transfer, Bit or cash puts its whole plan down that path,
   *   and the whole plan was invisible.
   *
   * So the rule is not "plans always have an entry"; it is "plans that go through
   * a processor do". This covers the ones that do not.
   * ─────────────────────────────────────────────────────────────────────────────
   */
  for (const [bookingId, plan] of Object.entries(plans)) {
    if (grouped.has(bookingId)) continue;
    const booking = bookingById.get(bookingId);
    if (!booking) continue;

    // The same test the figures above use, so a phase is counted once here too.
    const owing = plan.periods.filter(
      period => !SETTLED_PERIOD_STATUSES.includes(period.status) && !billedAsAnEntry(period)
    );
    if (owing.length === 0) continue;

    items.push({
      key: bookingId,
      kind: 'booking',
      /* The twin of the builder above; both must set it or a plan-only order
         loses the fact that its job was called off. */
      bookingCancelled: String(booking.status ?? '') === 'cancelled',
      bookingCancelledBy: booking.cancelledBy ?? null,
      bookingMeetingAt: booking.meetingAt ?? null,
      bookingCreatedAt: booking.createdAt ?? null,
      title: booking.title,
      // Every period here is unbilled by definition, so nothing has been asked
      // for yet — which is what `awaiting_payment` means on this list.
      status: 'awaiting_payment',
      method: 'plan',
      amount: owing.reduce((sum, period) => sum + period.amount, 0),
      refunded: 0,
      currency: owing[0].currency || plan.periods[0]?.currency || '',
      date: booking.startTime ?? '',
      bookingId,
      contactId: booking.contactId ?? null,
      /* The booking's own client name, as the entry-built twin above falls back
         to. It was null here, so a plan-only order led with its service name
         while every other order led with the client: "why do only some rows
         show Tal Omer" (ClickUp 1gaepaw0qzw). `||`, as above: an empty string
         is a booking that does not know the name either. */
      contactName: booking.clientName || null,
      /* No entries, and that is the point: there is no paper for this money yet. */
      entries: [],
      plan,
      // A plan always expands to show its schedule, which is the only place this
      // row's detail lives.
      simple: false,
    });
  }

  for (const entry of standalone) {
    items.push({
      key: entry.key,
      /*
       * ── AN INSTALMENT IS AN ORDER, EVEN WITH ITS BOOKING LINK MISSING ─────
       *
       * `kind` splits the page in two: work sold, and money with no booking
       * behind it. It was decided by the booking link alone, so a plan period
       * the processor charged without one was filed under "Invoices without an
       * order" — where a row titled "Payment 1 of 2" plainly contradicts the
       * heading above it. Reported from the page itself on 2026-11-08.
       *
       * The entry already knows better: `planPeriod` is what `planPeriodText`
       * reads to title that very row. A period belongs to the plan that
       * scheduled it whether or not anything joined it to a booking, so the
       * question is "is this part of a plan", not "did the link survive".
       *
       * `bookingId` stays null below — this does not invent a booking, and the
       * row's own open-the-booking action already refuses when there is none.
       */
      kind: entry.planPeriod ? 'booking' : 'standalone',
      // What was SOLD leads: "ייעוץ אישי" identifies a row, "INV-00012" does
      // not. The number moves to the second line as a reference.
      //
      // A payment's own description is usually derived from the invoice
      // ("Payment for invoice INV-00001"), so it ranks below the line item and
      // above the bare number.
      title:
        entry.serviceLabel ??
        entry.invoiceNumber ??
        entry.description ??
        input.standaloneLabel ??
        'Payment',
      status: entry.status,
      method: entry.method,
      amount: entry.amount,
      refunded: entry.refunded,
      currency: entry.currency,
      date: entry.date,
      /*
       * THE BOOKING BEHIND THE INVOICE, not a flat null.
       *
       * This said `bookingId: null` outright, which was true of the
       * TRANSACTION and false of the money: a website sale writes `booking_id`
       * on the transaction, while an invoiced booking leaves it null and
       * carries the booking on the INVOICE. `bookingOfInvoice` already follows
       * that hop for the booking-grouped branch above; this branch did not
       * consult it.
       *
       * The cost was not cosmetic. Anything matching money to a booking found
       * nothing for every invoiced sale — the refund story in the money drawer
       * came back empty for the one refund it was built to explain, because
       * the request named the booking and the item claimed to have none.
       *
       * The same one-hop mistake `refundableBookings.ts` documents, and the
       * same one that made the refund agent report "no payment recorded" on a
       * booking marked paid.
       */
      bookingId: entry.invoiceId ? (bookingOfInvoice.get(entry.invoiceId) ?? null) : null,
      contactId:
        contactOfInvoice.get(entry.invoiceId ?? '') ??
        contactOfTransaction.get(entry.transactionIds[0]) ??
        null,
      contactName: entry.contactName,
      entries: [entry],
      simple: true,
    });
  }

  return items.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
}

export interface MoneyCurrencyTotals {
  /** Arrived and stayed. */
  collected: number;
  /** Asked for and not yet settled. */
  outstanding: number;
  refunded: number;
  /**
   * Billed and called off: money that will never arrive.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * NOT THE SAME AS REFUNDED, AND THE TWO MUST NEVER RESTATE EACH OTHER.
   *
   *   refunded   came in, went back
   *   cancelled  was asked for, never came, never will
   *
   * They meet on one row and it is a row this product creates deliberately.
   * Refunding through the dialog with "cancel booking" on VOIDS the unpaid
   * invoices as it goes (`cancelBooking` → `voidInvoice`), so one booking can
   * finish with a refunded payment beside a cancelled invoice. Counting the full
   * face value in both would tell the owner the same money was returned AND
   * written off.
   *
   * So cancelled is `amount - refunded`: the part nobody got back, because
   * nobody ever paid it. A cancelled entry that was fully refunded contributes
   * nothing here and everything to `refunded`, which is the truth about it.
   * ───────────────────────────────────────────────────────────────────────────
   */
  cancelled: number;
  /**
   * The part of `outstanding` that is already late.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * A SUBSET, NOT A FOURTH BUCKET.
   *
   * `overdue` money is also `outstanding` money — it has been asked for and has
   * not arrived. Adding the two would double-count every late invoice, so the
   * summary shows "waiting" as `outstanding - overdue` and the four figures
   * still reconcile against the total.
   *
   * Kept separate because they are different problems: outstanding waits,
   * overdue needs chasing. One figure for both means the owner cannot see which
   * of the two they have.
   *
   * Counts an ENTRY the processor or the overdue sweep marked `overdue`, and a
   * plan period whose own due date has passed — a period is never given that
   * status, so without the second half a plan could be months late and report
   * nothing.
   * ───────────────────────────────────────────────────────────────────────────
   */
  overdue: number;
}

export interface MoneyTotals extends MoneyCurrencyTotals {
  /**
   * The same figures, kept apart by currency.
   *
   * A business that has taken ₪600 and $40 has not taken 640 of anything, and a
   * single card labelled with `items[0].currency` states exactly that. The flat
   * fields above remain for the single-currency case — which is nearly every
   * business — but a caller showing money to a person should read this.
   */
  byCurrency: Record<string, MoneyCurrencyTotals>;
}

/**
 * Totals over the list.
 *
 * Summed over ENTRIES rather than items, because a booking's row amount is
 * already the sum of its entries — adding both would double every grouped
 * booking. Each entry is counted exactly once, which is the property the whole
 * merge stands or falls on.
 *
 * A draft or cancelled invoice contributes to neither total: nobody has been
 * asked to pay it, so counting it as owed would overstate what is coming.
 */
/** Settled: the money arrived, whatever happened to it afterwards. */
const COLLECTED_STATUSES: MoneyStatus[] = ['paid', 'partially_refunded', 'refunded'];

/**
 * What a settled entry kept: the BILL, net of refunds, where a refund comes off
 * any excess the client paid above the bill first.
 *
 * With no excess (`overpaid` 0, every ordinary entry) this is exactly
 * `amount - refunded`, the figure it always was. On an invoice charged twice
 * and then refunded the duplicate, it stays the bill instead of falling to 0
 * (money audit 2026-12-11, D-10). Never above the bill: the excess is reported
 * by `overpaidByCurrency`, not added here (SA, Fix C review point 1).
 */
function collectedOf(entry: MoneyEntry): number {
  return entry.amount - Math.max(0, entry.refunded - (entry.overpaid ?? 0));
}

/**
 * Money a client paid above the bill and has NOT been given back, one figure
 * per currency, never summed across them. Empty when there is none.
 *
 * Net of refunds on purpose: once the owner returns the excess the note it
 * drives must go away (a fixed issue never alerts again).
 */
export function overpaidByCurrency(item: MoneyItem): Array<{ currency: string; amount: number }> {
  const byCurrency = new Map<string, number>();
  for (const entry of item.entries) {
    const open = Math.max(0, (entry.overpaid ?? 0) - entry.refunded);
    if (open <= 0) continue;
    byCurrency.set(entry.currency, (byCurrency.get(entry.currency) ?? 0) + open);
  }
  return [...byCurrency].map(([currency, amount]) => ({ currency, amount: Math.round(amount * 100) / 100 }));
}

/**
 * Asked for and not yet settled.
 *
 * Draft and cancelled are in neither list on purpose: nobody has been asked to
 * pay them, so counting them as owed would overstate what is coming.
 */
const OUTSTANDING_STATUSES: MoneyStatus[] = ['awaiting_payment', 'overdue', 'failed'];

/**
 * A plan period nobody has to pay.
 *
 * `paid` is settled; `cancelled` was called off. The other two — `pending` and
 * `overdue` — are money the business is still waiting for. Testing for "not
 * paid" counted a cancelled installment as owed, which overstated the debt of
 * every plan somebody had stopped.
 */
const SETTLED_PERIOD_STATUSES = ['paid', 'cancelled'];

/**
 * Unpaid plan periods, one currency at a time.
 *
 * The single definition of "a plan still owes this", used by both the per-row
 * figure and the totals card. It was written twice before, and the second copy
 * — the one in `totalMoney` — did not exist at all: the card summed entries and
 * ignored plans entirely, so a business eleven months into a twelve-month plan
 * saw a row reading "$666.67 due" above a card reading zero.
 */
/*
 * Exported for the contact drawer, which has to name the DATE the next unpaid
 * period falls due. Reusing this rather than re-filtering `plan.periods` at the
 * call site: `billedAsAnEntry` is the double-count guard, and a second copy of
 * that rule would be the place the two answers start to differ.
 */
export function unpaidPeriods(item: MoneyItem): MoneyPeriod[] {
  return (item.plan?.periods ?? []).filter(
    period =>
      !SETTLED_PERIOD_STATUSES.includes(period.status) && !billedAsAnEntry(period)
  );
}

/**
 * This period has already been counted, as the invoice that bills it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE DOUBLE COUNT.
 *
 * A plan period and an invoice are not two debts. Billing a stage RAISES an
 * invoice for the same money and writes its id back onto the stage — so from
 * that moment the money exists in both rows, and this function counted both.
 *
 * Measured on a live account: one 800 stage with its own 800 invoice reported
 * 1600 outstanding, and the Outstanding card was close to double the truth
 * across every billed stage on the page.
 *
 * The entry is the one to keep. It is what the client was actually sent, it
 * carries the status that decides whether the money is late, and it is what the
 * row beneath the card lists. The period is the schedule that produced it.
 *
 * `invoiceId` is the test rather than `status === 'billed'`, because the two can
 * disagree: `settleInvoice` moves a stage to `paid` through a trigger, and a
 * stage cancelled after billing keeps its invoice. Presence of the link is the
 * fact that matters — something else is already counting this money.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function billedAsAnEntry(period: MoneyPeriod): boolean {
  return Boolean(period.invoiceId);
}

/*
 * ─────────────────────────────────────────────────────────────────────────────
 * AN UNBILLED PHASE IS COUNTED. THIS WAS ONCE THE OTHER WAY ROUND.
 *
 * A `trigger: 'manual'` phase with no invoice was excluded here, on the
 * reasoning that `OUTSTANDING_STATUSES` excludes a DRAFT invoice for the same
 * reason: "nobody has been asked to pay them, so counting them as owed would
 * overstate what is coming."
 *
 * That reasoning is right about a CLIENT's debt and wrong about this page. This
 * is the owner's book of business, and the question it answers is "what has been
 * agreed and not yet collected" — not "what is the client late on". Hiding an
 * agreed phase made a three-payment plan render as two, with a total that did
 * not match the job, and the owner could not tell whether the money was missing
 * from the page or from the plan.
 *
 * The draft-invoice carve-out above stays as it is: a draft was never sent and
 * may never be, whereas an accepted phase is money the client has agreed to.
 * ─────────────────────────────────────────────────────────────────────────────
 */


/**
 * What is still owed on one row.
 *
 * Shares its rule with `totalMoney` rather than restating it, so a row reading
 * "₪200 due" and the Outstanding card above the list cannot disagree about what
 * counts as owed — which they would, the first time either definition moved.
 */
export function outstandingOf(item: MoneyItem): number {
  const fromEntries = item.entries
    .filter(entry => OUTSTANDING_STATUSES.includes(entry.status))
    .reduce((sum, entry) => sum + entry.amount, 0);

  /**
   * A payment plan's unpaid periods are owed money too.
   *
   * They are not entries — an entry is an invoice or a payment, and a period is
   * neither until it is charged — so summing entries alone reported a client
   * eleven months into a twelve-month plan as owing nothing. Every AR figure,
   * every "outstanding" card and every overdue metric was blind to plan money.
   *
   * Counted from the periods rather than from `installmentCount - periodsPaid`
   * so an uneven split is exact: the final period carries the remainder, and
   * multiplying an average would be a different number.
   */
  const fromPlan = unpaidPeriods(item).reduce((sum, period) => sum + period.amount, 0);

  return fromEntries + fromPlan;
}

/**
 * Money that was going to arrive and then was called off — the ONE definition.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * THIS IS THE SHARED RULE. Two callers use it and neither restates it:
 *
 *   `totalMoney` here               — the orders/CRM money engine
 *   `app/api/business-os/stats`     — the reports page's Money Lost card
 *
 * They read from completely different queries, so the only thing keeping the
 * two surfaces agreeing is that both call THIS. If a third surface needs the
 * figure, call this too; do not re-derive it. A second copy would drift by
 * exactly the refunded amount and NEITHER page would look wrong — which is the
 * worst kind of bug to own.
 *
 * Takes loose primitives rather than a `MoneyItem` precisely so the stats route
 * can pass a raw `payment_invoices` row without building the whole item graph.
 *
 * The insight dashboard is deliberately NOT a caller. Three detectors already
 * report cancellations there — `OpsLastMinuteCancelsDetector`,
 * `RetCancellationSpikeDetector`, `CashCancelledUnrefundedDetector` — and they
 * price a cancellation from the BOOKING (its `payment_amount`, else the service
 * price), windowed, and only once a threshold trips. This prices it from the
 * INVOICE, all-time and unconditionally. Both are right about different
 * questions, but side by side they would print two different "lost" totals for
 * one event the moment a discount or an uninvoiced booking pulled them apart.
 * Dashboard notices; reports totals. Keep it that way.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * TWO RULES, both of them about not contradicting a figure shown elsewhere.
 *
 * 1. NET OF REFUNDS — or this restates the refund card.
 *
 *    Refunding through the dialog with "cancel booking" on voids the unpaid
 *    invoices as it goes (`cancelBooking` → `voidInvoice`), so one booking can
 *    finish with a refunded payment beside a cancelled invoice. Counting face
 *    value here as well would tell the owner the same money was handed back AND
 *    written off. Refunded money went back; it is the refund card's to report.
 *
 *      refunded   came in, went back
 *      cancelled  was asked for, never came, never will
 *
 * 2. NEVER SENT IS NEVER LOST — or this invents a loss.
 *
 *    Nobody lost potential money on an invoice they drafted and binned. The
 *    client was never told a number, so no number was ever coming. This is the
 *    file's own existing rule: `OUTSTANDING_STATUSES` excludes `draft` because
 *    "nobody has been asked to pay them, so counting them as owed would
 *    overstate what is coming" — and overstating a LOSS is the same error with
 *    the sign flipped. `voidInvoice` voids drafts along with sent invoices, so
 *    this case is reachable, not theoretical.
 *
 *    `sentAt` absent (rather than explicitly null) reads as sent. Callers that
 *    predate this field pass nothing, and silently writing their money down to
 *    zero would be a worse default than counting it.
 *
 *    THAT LIMIT IS NOW CLOSED, by the signal this note pointed at rather than
 *    by a looser reading of `sent_at`. It used to say: `sent_at` is NULL on any
 *    invoice that never went through `sendInvoice`, and that includes real ones
 *    — a paid invoice on the live account carries NULL because the owner created
 *    it and recorded the payment by hand — so an invoice delivered outside this
 *    app and then cancelled went uncounted.
 *
 *    It was reported from exactly that case: a ₪5,000 quote, accepted and then
 *    stopped, its invoice voided here and at Stripe, reading `cancelled` in the
 *    list and absent from the summary directly above it.
 *
 *    So a BOOKING behind the invoice now counts as well as a send date. A
 *    binned draft has neither and is still worth nothing, which is the whole
 *    protection; a quote's invoice carries a booking, so the accepted-quote
 *    case comes with it. The direction to err is unchanged — understating a
 *    loss disappoints, overstating one invents a debt and teaches the owner to
 *    distrust the figure — this just stops a real loss being read as an
 *    invented one.
 */
export function cancelledMoneyOf(row: {
  status: string;
  amount: number | string;
  refunded?: number | string | null;
  sentAt?: string | null;
  backedByBooking?: boolean;
}): number {
  if (row.status !== 'cancelled') return 0;
  /*
   * The KNOWN LIMIT above, closed by the signal it pointed at.
   *
   * `sent_at` is NULL on any invoice that never went through `sendInvoice`, and
   * that includes real ones: a ₪5,000 quote, accepted and then stopped, whose
   * invoice was voided both here and at Stripe. It read `בוטל` in the list and
   * was missing from the summary beside it, because this returned 0.
   *
   * A BOOKING behind the invoice is what the note said to reach for, and it is
   * the thing a binned draft does not have. A quote's invoice carries one too,
   * so the accepted-quote case comes free. An invoice with neither a send date
   * nor a job behind it is still worth nothing, which is the protection this
   * rule existed for.
   */
  if (row.sentAt === null && !row.backedByBooking) return 0;

  /*
   * `Math.max` because a refund can exceed what this platform recorded as
   * collected — refunded from the Stripe dashboard against a charge whose
   * transaction was never fully written back — and a negative write-off is not
   * a thing that can happen to a business.
   */
  return Math.max(0, Number(row.amount ?? 0) - Number(row.refunded ?? 0));
}

/**
 * The same question for a payment plan's periods.
 *
 * A quote agreed at three phases and stopped after the first lost the owner
 * phases two and three. Nobody was ever ASKED for them — no invoice was
 * raised — but they were agreed, in writing, on a quote the client accepted.
 * That is exactly the "potential money" this figure exists to name, so unlike a
 * binned draft they count.
 *
 * `invoiceId` set means an invoice WAS raised for this phase, and that invoice
 * is its own cancelled row — so the period must stay out or the phase is
 * written off twice. Same rule as `billedAsAnEntry`, which keeps the owed
 * figure from double counting the identical way.
 */
export function cancelledPlanMoneyOf(period: {
  status: string;
  amount: number | string;
  invoiceId?: string | null;
}): number {
  if (period.status !== 'cancelled') return 0;
  if (period.invoiceId) return 0;
  return Math.max(0, Number(period.amount ?? 0));
}

/**
 * One row's money, split the way the summary splits every row's.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS IS SHARED AND NOT DERIVED AT THE ROW.
 *
 * The list shows a bar per order and a figure per state above it. If the bar
 * were computed from `item.amount` and the figures from `totalMoney`, the two
 * would disagree the moment a rule changed — and the disagreement would be
 * invisible, because each looks reasonable alone.
 *
 * So this is `totalMoney` for a single item, and `totalMoney` is this summed.
 * The same entry rules, the same unpaid-period rule, the same cancelled-period
 * rule. A number in the bar can always be found in the figure above it.
 *
 * `overdue` is a SUBSET of `outstanding` here too, so a bar drawn from these
 * must take it off before measuring the waiting segment.
 * ─────────────────────────────────────────────────────────────────────────────
 */
/** Today as a calendar day, `YYYY-MM-DD`, for comparing against date-only values. */
export function todayKey(): string {
  return new Date().toLocaleDateString('en-CA');
}

/**
 * This money is late.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NOT JUST `status === 'overdue'`.
 *
 * That status is written by a CRON — the overdue sweep — so between an invoice
 * falling due and the next sweep it is late in fact and `sent` in the column.
 * A figure that read the status alone would sit at zero all morning and jump
 * when a job ran, which is a report about the scheduler rather than the money.
 *
 * `dateKind === 'due'` means `date` IS the due date, so an unsettled entry past
 * it is late whatever the status says. Compared as calendar days: a due date
 * carries no time, and parsing it into an instant reads as yesterday west of
 * UTC.
 *
 * Exported so the summary, the row's bar and the API's filter apply one rule.
 * When they drifted, clicking a figure showed fewer rows than it promised.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function isLateEntry(
  entry: Pick<MoneyEntry, 'status' | 'date' | 'dateKind'>,
  today: string = todayKey()
): boolean {
  if (entry.status === 'overdue') return true;
  if (!OUTSTANDING_STATUSES.includes(entry.status)) return false;
  return entry.dateKind === 'due' && String(entry.date).slice(0, 10) < today;
}

/**
 * A plan period past its own due date. Periods never carry an overdue status.
 *
 * Takes only the field it reads, like `isLateEntry` above. Demanding a whole
 * `MoneyPeriod` made every caller build `paidAt` and `transactionId` that this
 * never looks at — which is noise at a call site and a lie about what the
 * function depends on.
 */
export function isLatePeriod(
  period: Pick<MoneyPeriod, 'dueDate'>,
  today: string = todayKey()
): boolean {
  const due = period.dueDate ? String(period.dueDate).slice(0, 10) : null;
  return due !== null && due < today;
}

export function itemFlow(item: MoneyItem): MoneyCurrencyTotals {
  const flow: MoneyCurrencyTotals = {
    collected: 0,
    outstanding: 0,
    refunded: 0,
    cancelled: 0,
    overdue: 0,
  };
  const today = todayKey();

  for (const entry of item.entries) {
    flow.refunded += entry.refunded;

    if (COLLECTED_STATUSES.includes(entry.status)) {
      flow.collected += collectedOf(entry);
    } else if (OUTSTANDING_STATUSES.includes(entry.status)) {
      flow.outstanding += entry.amount;
      if (isLateEntry(entry, today)) flow.overdue += entry.amount;
    } else {
      flow.cancelled += cancelledMoneyOf(entry);
    }
  }

  for (const period of unpaidPeriods(item)) {
    flow.outstanding += period.amount;
    if (isLatePeriod(period, today)) flow.overdue += period.amount;
  }

  for (const period of item.plan?.periods ?? []) {
    flow.cancelled += cancelledPlanMoneyOf(period);
  }

  return flow;
}

export function totalMoney(items: MoneyItem[]): MoneyTotals {
  let collected = 0;
  let outstanding = 0;
  let refunded = 0;
  let cancelled = 0;
  let overdue = 0;
  const byCurrency: Record<string, MoneyCurrencyTotals> = {};

  const bucketFor = (currency: string) =>
    (byCurrency[currency] ??= {
      collected: 0,
      outstanding: 0,
      refunded: 0,
      cancelled: 0,
      overdue: 0,
    });

  /*
   * Today, as a calendar day.
   *
   * `due_date` is a SQL DATE with no time and no zone, so it is compared as a
   * day string rather than parsed into an instant — `new Date('2026-09-30')` is
   * midnight UTC and reads as yesterday west of it, which would report a plan
   * period as late on the morning it falls due. `en-CA` renders `YYYY-MM-DD`,
   * which sorts lexicographically.
   */
  const today = todayKey();

  for (const entry of items.flatMap(item => item.entries)) {
    const bucket = bucketFor(entry.currency);

    refunded += entry.refunded;
    bucket.refunded += entry.refunded;

    if (COLLECTED_STATUSES.includes(entry.status)) {
      collected += collectedOf(entry);
      bucket.collected += collectedOf(entry);
    } else if (OUTSTANDING_STATUSES.includes(entry.status)) {
      outstanding += entry.amount;
      bucket.outstanding += entry.amount;

      // A subset of what was just added, never a second addition to the total.
      if (isLateEntry(entry, today)) {
        overdue += entry.amount;
        bucket.overdue += entry.amount;
      }
    } else {
      // The shared rule decides, including whether this is cancelled at all.
      const written = cancelledMoneyOf(entry);
      cancelled += written;
      bucket.cancelled += written;
    }
  }

  /**
   * Plan money, counted separately because it is not an entry.
   *
   * An installment becomes an entry only once it is charged, so a schedule of
   * future periods appears nowhere in the loop above. The card summed entries
   * alone and reported zero outstanding to a business with a live plan running
   * — while the row for that same plan, using `outstandingOf`, said what was
   * really due. This is that same rule, applied to the totals.
   *
   * Iterated over items rather than a flattened list of periods so each period
   * keeps its own currency: an installment carries one, and a plan billed in
   * dollars must not land in the shekel bucket because the row happened to be
   * grouped under a shekel booking.
   */
  for (const item of items) {
    for (const period of unpaidPeriods(item)) {
      const currency = period.currency || item.currency;
      outstanding += period.amount;
      bucketFor(currency).outstanding += period.amount;

      /*
       * A period carries no `overdue` status — nothing sets one — so its own
       * due date is the only thing that can say it is late. Without this a plan
       * could be months behind and the overdue figure would read zero.
       */
      if (isLatePeriod(period, today)) {
        overdue += period.amount;
        bucketFor(currency).overdue += period.amount;
      }
    }

    /*
     * Phases of a plan that was stopped.
     *
     * A separate pass because `unpaidPeriods` deliberately excludes cancelled
     * ones — they are not owed, and nothing should chase them. But a three-phase
     * job stopped after phase one lost the owner phases two and three, and that
     * is the figure this bucket is for. See `cancelledPlanMoneyOf`.
     */
    for (const period of item.plan?.periods ?? []) {
      const written = cancelledPlanMoneyOf(period);
      if (written === 0) continue;
      cancelled += written;
      bucketFor(period.currency || item.currency).cancelled += written;
    }
  }

  return { collected, outstanding, refunded, cancelled, overdue, byCurrency };
}
