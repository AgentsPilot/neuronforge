/**
 * One order told as a story: what happened, what comes next, and whether the
 * owner has to do anything.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS IS FOR
 *
 * The Money page's order card (owner-approved "Option B", revised layout
 * 2026-12-11). Closed, the row carries a bar and a line of figures
 * (`rowSummary`). Open, it has four bands: a header with three figures, a
 * status band (a badge and one sentence), the steps, and a row of buttons.
 * Every word and every colour decision is made here, from a `MoneyItem` and
 * the business's own reminder settings; the card only renders.
 *
 * THE RULES IT KEEPS
 *
 *   Real data only.  A step exists because a column says it happened or will:
 *                    an invoice's `sent_at`, a due date, a meeting's time, the
 *                    reminder days the business STORED. Nothing is dated by
 *                    guesswork. Reminder and agent steps are left out when the
 *                    settings could not be read (`reminders: null`).
 *   One definition.  Late is `isLateEntry` / `isLatePeriod`; what is owed and
 *                    collected is `itemFlow`. The card cannot disagree with the
 *                    totals or the filters, which all read the same.
 *   One palette.     `STORY_COLOURS` is the drawer's own (`STATUS_TONE`), so
 *                    the closed row, the open card and the drawer agree.
 *   Per currency.    Figures are worked out one currency at a time and never
 *                    summed across currencies.
 *   Nothing to act.  The card never carries a drawer action (send, mark paid,
 *                    refund...). The story only says whether one is needed.
 *   Every order.     A bill beside a plan, several bills, a payment request
 *                    with no invoice and a draft are all told (owner,
 *                    2026-12-11). Null is left only for an order with nothing
 *                    in it, or periods marked paid with no money behind them;
 *                    the card then draws its old body.
 *
 * Pure: no I/O, no React. Words are returned as phrases (a translation key, an
 * English fallback and already-formatted params) so this is testable and the
 * language is the card's business.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/payments/moneyStory
 */

import { shiftBusinessDateKey } from '@/lib/scheduling/businessTime';
import {
  isLateEntry,
  isLatePeriod,
  itemFlow,
  overpaidByCurrency,
  todayKey,
  type MoneyEntry,
  type MoneyItem,
  type MoneyPeriod,
} from './moneyItems';
import { calendarDaysBetween, clientReminderDays } from './reminderSchedule';
import { STATUS_TONE } from './moneyStatusTone';
import { businessDayFor } from '@/lib/business-os/businessDay';
/* Pure (moved out of `senderOrder` for exactly this): who chases an invoice on
   a given day, the same answer the `invoice_unpaid` card gets. */
import { windowForDay, type SenderWindow } from '@/lib/business-os/jobs/senderWindow';

// ==================== TYPES ====================

/** The business's reminder schedule as the route resolved it. */
export interface StoryReminders {
  /** Days before the due date of the friendly note, as stored (sender fallback applied). */
  daysBefore: number[];
  /** Days past due of the overdue reminders, lowest first. */
  overdueDays: number[];
  /** `chase_invoices_enabled`: the switch every reminder answers to. */
  chaseOn: boolean;
  /**
   * Who chases an invoice on which day past due: `invoiceChaseOrder` for this
   * business (chaser window, then the agent's window up to ITS stop day, or no
   * agent window at all). Read with `windowForDay`, as the card does.
   */
  windows: SenderWindow[];
}

/** The agent's window, if this business has one. */
function agentWindow(r: StoryReminders | null): SenderWindow | null {
  return r?.windows.find(w => w.sender.startsWith('agent:')) ?? null;
}

/** A sentence or label, in the reader's language once the card renders it. */
export interface Phrase {
  key: string;
  fallback: string;
  params?: Record<string, string>;
}

/**
 * done green · late red · due orange (a payment still to come) · answer amber ·
 * upcoming hollow grey (a future step that is not a payment) · neutral grey.
 */
export type StoryStepState = 'done' | 'late' | 'due' | 'answer' | 'upcoming' | 'neutral' | 'void';

/** Three lines under a dot: a title, a status/date line, an optional detail. */
export interface StoryStep {
  id: string;
  state: StoryStepState;
  title: Phrase;
  status?: Phrase | null;
  detail?: Phrase | null;
  /** Money that will never be charged: the title is struck through and the dot is hollow and dashed. */
  struck?: boolean;
}

export type StoryKind =
  | 'invoice'
  | 'date_plan'
  | 'meeting_plan'
  | 'paid'
  | 'partly_refunded'
  | 'refunded'
  | 'cancelled'
  /* Owed money with no plan that is not one invoice: several bills, or a
     payment request with no invoice behind it. Each bill is its own step. */
  | 'bills'
  /* Nothing asked for yet: the order's bills are drafts nobody has sent. */
  | 'draft';

/** One part of an order's money. The same six the bar draws. */
export type MoneyPartKind = 'collected' | 'overdue' | 'outstanding' | 'not_billed' | 'refunded' | 'cancelled';

export interface MoneyPart {
  kind: MoneyPartKind;
  amount: number;
  currency: string;
}

export interface StoryFigures {
  currency: string;
  /** COLLECTED (net of refunds), or PAID (what arrived, before refunds) on a refunded order. */
  first: 'collected' | 'paid';
  paid: number;
  /** `kept`: a booking cancelled after it was paid in full, with nothing
      refunded and nothing left uncharged: the money stays with the business. */
  second: { kind: 'overdue' | 'outstanding' | 'not_billed' | 'refunded' | 'cancelled' | 'kept'; amount: number };
  /** YOU KEPT (paid minus refunded), on a refunded order only; null otherwise. */
  kept: number | null;
  /**
   * ORDER VALUE, always the last cell (owner, 2026-12-11): the same figure the
   * closed row prints on the right, the order's full original value with
   * refunded and cancelled money included.
   */
  total: { kind: 'order'; amount: number };
}

/** The status band: a badge and one sentence (facts, then muted advice). */
export interface StoryStatus {
  tone: 'late' | 'answer' | 'calm' | 'done';
  badge: Phrase;
  facts: Phrase[];
  advice: Phrase | null;
  /** The per-meeting "needs an answer" case leads band 4 with "Open the booking". */
  action: 'order' | 'booking';
}

export interface MoneyStory {
  kind: StoryKind;
  /** "2 payments" or "3 meetings, paid after each one", for the subtitle. */
  count: Phrase;
  figures: StoryFigures[];
  steps: StoryStep[];
  status: StoryStatus;
}

export interface StoryContext {
  /** Today as `YYYY-MM-DD`. Defaults to `todayKey()`, the clock `itemFlow` uses. */
  today?: string;
  /** Now, for "has this meeting started". Defaults to the wall clock. */
  nowMs?: number;
  /** The business's settings, or null when they could not be read. */
  reminders: StoryReminders | null;
  money: (amount: number, currency: string) => string;
  /** A date or an instant, as the reader writes dates. */
  date: (iso: string) => string;
  /** The word for an invoice with no number yet, translated (`payments.invoice`). */
  invoiceWord?: string;
  /** "The client", translated (`money.story.the_client`), for a sentence with no name. */
  clientWord?: string;
  /**
   * The business's timezone, for turning a meeting's INSTANT into the day it
   * falls on there ("in 2 days" must match the date printed beside it).
   */
  timeZone?: string;
}

// ==================== ONE PALETTE ====================

/**
 * The colours of an order, closed, open and in the drawer.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The DRAWER's own (`STATUS_TONE`, via `moneyStatusTone`), so its bar and the
 * closed row's bar and the open card's dots are the same colour by
 * construction (owner, 2026-12-11: "closed, open and drawer must all agree").
 * `notBilled` (a per-meeting payment nobody has been asked for yet) takes the
 * colour the drawer gives it today: Outstanding. `answer` (amber) is only for "needs an answer";
 * `hollow` and `track` are the timeline's outline and connector.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export const STORY_COLOURS = {
  paid: STATUS_TONE.paid,
  outstanding: STATUS_TONE.awaiting_payment,
  late: STATUS_TONE.overdue,
  /* The drawer lists a not-yet-billed payment under "Outstanding", in its
     colour; the card follows it so the two never disagree. */
  notBilled: STATUS_TONE.awaiting_payment,
  refunded: STATUS_TONE.refunded,
  cancelled: STATUS_TONE.cancelled,
  answer: '#ffb74d',
  hollow: '#9aa4b5',
  track: '#3a465b',
} as const;

/** Each part's colour, for the bar segment and the dot beside its word. */
export const PART_COLOURS: Record<MoneyPartKind, string> = {
  collected: STORY_COLOURS.paid,
  overdue: STORY_COLOURS.late,
  outstanding: STORY_COLOURS.outstanding,
  not_billed: STORY_COLOURS.notBilled,
  refunded: STORY_COLOURS.refunded,
  cancelled: STORY_COLOURS.cancelled,
};

// ==================== COPY ====================

/**
 * Every string this module can produce, with its English fallback. The card
 * translates `money.story.<name>`. Exported so the translation guard can check
 * that en, he and es carry every one of them.
 */
export const STORY_COPY = {
  /* Step titles. */
  t_quote: 'Quote accepted',
  t_booked: 'Booked',
  t_plan: 'Plan agreed',
  t_invoice: 'Invoice',
  t_created: 'Invoice created',
  t_due: 'Due · {amount}',
  t_payment: 'Payment {n} · {amount}',
  t_payments_range: 'Payments {from} to {to}',
  t_more_one: '1 more payment',
  t_more_other: '{n} more payments',
  t_friendly: 'Friendly reminder',
  t_reminders: 'Reminders',
  t_agent: 'Collection agent',
  t_meeting: 'Meeting {k}',
  t_paid: 'Paid',
  t_paid_full: 'Paid in full',
  t_refunded: 'Refunded',
  t_cancelled: 'Cancelled',
  /* Status lines (coloured by state). */
  s_date: '{date}',
  s_paid: 'Paid {date}',
  s_paid_nodate: 'Paid',
  s_sent: 'Sent {date}',
  s_raised: 'Raised {date}',
  s_due: 'Due {date}',
  s_not_paid: '{date}, not paid',
  s_from: 'From {date}',
  s_next: 'Next on {date}',
  s_last: 'Last one {date}',
  s_since: 'Since {date}',
  s_stopped: 'Stopped after {date}',
  s_refunded: 'Refunded',
  s_cancelled: 'Cancelled',
  s_when_done: 'When the work is done',
  s_once_held: 'Once meeting {k} is held',
  s_held: 'Held',
  s_no_show: 'No-show',
  s_meeting_cancelled: 'Meeting cancelled',
  s_unmarked: 'Passed, not marked yet',
  s_moved: 'Moved, new time not known',
  /* Details (muted). */
  d_value: '{value}',
  d_in_days_one: 'in 1 day',
  d_in_days_other: 'in {n} days',
  d_today: 'today',
  d_automatic: 'goes out automatically',
  d_went_back: '{amount} went back',
  d_amount_after: '{amount} after it',
  /* Subtitle counts. */
  count_payments_one: '1 payment',
  count_payments_other: '{n} payments',
  count_meetings_one: '1 meeting, paid after it',
  count_meetings_other: '{n} meetings, paid after each one',
  /* Status band badges. */
  b_on_track: 'On track',
  b_days_late_one: '1 day late',
  b_days_late_other: '{n} days late',
  b_answer: 'Needs an answer',
  b_paid: 'Paid in full',
  b_refunded: 'Refunded',
  b_cancelled: 'Cancelled',
  /* Status band facts. */
  f_payment_late_one: 'Payment {p} is 1 day late.',
  f_payment_late_other: 'Payment {p} is {n} days late.',
  f_agent_on: 'The collection agent takes over on {date}.',
  f_agent_chasing: 'The collection agent is chasing it.',
  f_reminder_on: 'The next reminder goes on {date}.',
  f_no_chase: 'Nothing is chasing it automatically.',
  f_nobody_left: 'Nobody is chasing this any more.',
  f_agent_stopped: 'Your collection agent has stopped chasing this.',
  f_needs_answer: 'Meeting {k} on {date} needs an answer.',
  f_mark_held: 'Mark it held and the {amount} invoice goes to {name}.',
  f_mark_held_anon: 'Mark it held and the {amount} invoice goes to the client.',
  f_due_in_one: 'Due in 1 day.',
  f_due_in_other: 'Due in {n} days.',
  f_due_today: 'Due today.',
  f_waiting: 'Sent, waiting for payment.',
  f_next_due_in_one: 'Next {amount} is due in 1 day.',
  f_next_due_in_other: 'Next {amount} is due in {n} days.',
  f_next_due_today: 'Next {amount} is due today.',
  f_meeting_then: 'Next meeting is on {date}. The {amount} invoice goes once it is held.',
  f_meeting_undated: 'The {amount} invoice goes once meeting {k} is held.',
  f_work_then: 'The next {amount} is billed when the work is done.',
  f_went_back: '{amount} went back to the client.',
  /* Status band advice (muted). */
  a_nothing_now: 'Nothing to do now.',
  a_unless_paid: 'Nothing to do unless {name} paid another way.',
  a_unless_paid_anon: 'Nothing to do unless the client paid another way.',
  a_remind_from_story: 'Send a reminder from "See the whole story".',
  a_nothing_owed: 'Nothing is owed until then.',
  a_nothing: 'Nothing to do.',
  /* The closed row's tail. */
  r_next_due: 'next due {date}',
  r_due: 'due {date}',
  r_needs_answer: 'meeting {k} needs an answer',
  r_paid_of: '{paid}/{count} paid',
  /* Refunded and cancelled orders. */
  t_invoice_sent_amount: 'Invoice sent · {amount}',
  t_invoice_amount: 'Invoice · {amount}',
  t_paid_amount: 'Paid · {amount}',
  t_refunded_amount: 'Refunded · {amount}',
  t_closed: 'Closed',
  t_plan_stopped: 'Plan stopped',
  s_refunded_full_on: '{date}, in full',
  s_not_charged: 'Cancelled, not charged',
  s_nothing_left: 'Nothing left to collect',
  d_kept: 'kept',
  b_partly_refunded: 'Partly refunded',
  b_refunded_full: 'Refunded in full',
  b_plan_stopped: 'Plan stopped',
  f_refund_full_same: '{name} paid {amount} on {date} and got all of it back the same day.',
  f_refund_full_later: '{name} paid {amount} on {date} and got all of it back on {back}.',
  f_refund_full_plain: '{name} paid {amount} and got all of it back.',
  f_refund_part: '{name} paid {amount} and got {back} back.',
  f_kept_one: 'Payment {n} ({amount}) was paid and stays yours.',
  f_kept_many: 'Payments {list} ({amount}) were paid and stay yours.',
  f_never_one: 'Payment {n} ({amount}) will never be charged.',
  f_never_many: 'Payments {list} ({amount}) will never be charged.',
  f_invoice_cancelled: '{ref} ({amount}) was cancelled and will never be charged.',
  f_nothing_owed: 'Nothing is owed.',
  /* Money audit 2026-12-11 #1: a client charged above the bill. Net of what
     was already given back, so it disappears once the excess is refunded. */
  f_overpaid: 'The client paid {amount} more than was billed.',
  the_client: 'The client',
  r_returned_full: 'paid and returned in full, {date}',
  r_returned_full_plain: 'paid and returned in full',
  r_returned_part: 'paid, part returned {date}',
  r_returned_part_plain: 'paid, part returned',
  r_plan_stopped: 'plan stopped',
  r_cancelled: 'cancelled',
  r_cancelled_lead: 'Cancelled',
  f_booking_cancelled: 'The booking was cancelled.',
  f_booking_cancelled_by_you: 'The booking was cancelled by you.',
  f_booking_cancelled_by_client: 'The booking was cancelled by the client.',
  b_cancelled_refunded: 'Cancelled · refunded',
  t_booking_cancelled: 'Booking cancelled',
  d_by_you: 'by you',
  d_by_client: 'by the client',
  d_meeting_on: 'meeting {date}',
  r_you_kept: 'you kept {amount}',
  t_payment_paid: 'Payment {n} paid · {amount}',
  t_payment_refunded: 'Payment {n} refunded · {amount}',
  t_payment_not_charged: 'Payment {n} not charged · {amount}',
  s_was_due: 'was due {date}',
  d_refunded_on: 'Refunded {date}',
  /* Kept for the drawer and the old list ("after meeting 1", not "Due · —"). */
  st_after_meeting: 'after meeting {k}',
  st_when_done: 'when the work is done',
  /* Bills told one by one: beside a plan, several with no plan, a payment
     request with no invoice, a draft not sent yet (owner, 2026-12-11: every
     order uses the card, booking 6caf0b33). */
  t_separate_invoice: 'Separate invoice · {amount}',
  t_separate_request: 'Separate payment request · {amount}',
  t_request_amount: 'Payment request · {amount}',
  d_not_in_plan: '{ref}, not part of the plan',
  d_not_in_plan_plain: 'Not part of the plan',
  s_draft: 'Draft, not sent yet',
  s_failed: 'Payment failed',
  b_not_billed: 'Not billed yet',
  f_bill_late_one: '{ref} is 1 day late.',
  f_bill_late_other: '{ref} is {n} days late.',
  f_request_late_one: 'The payment request is 1 day late.',
  f_request_late_other: 'The payment request is {n} days late.',
  f_failed: 'A payment attempt failed.',
  f_not_sent_one: 'The invoice is a draft and has not been sent.',
  f_not_sent_other: '{n} invoices are drafts and have not been sent.',
  a_send_from_story: 'Send it from "See the whole story" when it is ready.',
  f_check_separate: 'Check {ref} ({amount}): it is a separate invoice, not part of the plan.',
  f_check_separate_request: 'Check the separate payment request ({amount}): it is not part of the plan.',
  r_not_billed: 'not billed yet',
} as const;

export type StoryCopyName = keyof typeof STORY_COPY;

function p(name: StoryCopyName, params?: Record<string, string | number>): Phrase {
  return {
    key: `money.story.${name}`,
    fallback: STORY_COPY[name],
    ...(params
      ? { params: Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])) }
      : {}),
  };
}

/** `_one` / `_other` by count. */
function plural(base: string, n: number, params: Record<string, string | number> = {}): Phrase {
  const name = `${base}_${n === 1 ? 'one' : 'other'}` as StoryCopyName;
  return p(name, { n, ...params });
}

/** Fill a phrase with a translator; a missing key (t returns the key) uses the fallback. */
export function sayPhrase(phrase: Phrase, t: (key: string) => string): string {
  const raw = t(phrase.key);
  let text = raw && raw !== phrase.key ? raw : phrase.fallback;
  for (const [k, v] of Object.entries(phrase.params ?? {})) {
    text = text.split(`{${k}}`).join(v);
  }
  return text;
}

// ==================== READING THE ITEM ====================

const COLLECTED: MoneyEntry['status'][] = ['paid', 'partially_refunded', 'refunded'];
const OUTSTANDING: MoneyEntry['status'][] = ['awaiting_payment', 'overdue', 'failed'];

const dayOf = (iso: string) => String(iso).slice(0, 10);

/** The day an INSTANT falls on where the business is; the UTC day without a zone. */
function dayInZone(iso: string, ctx: StoryContext): string {
  if (!ctx.timeZone) return dayOf(iso);
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return dayOf(iso);
  return businessDayFor(at, ctx.timeZone).date;
}

/**
 * When a period's meeting is, or null. A `moved` meeting the route could not
 * resolve to its current attempt has no time we can trust: undated.
 */
function meetingStart(view: { period: MoneyPeriod }): string | null {
  const meeting = view.period.meeting;
  if (!meeting || meeting.status === 'moved') return null;
  return meeting.startTime ?? null;
}

type PeriodState = 'paid' | 'refunded' | 'cancelled' | 'late' | 'billed' | 'waiting' | 'unbilled';

interface PeriodView {
  period: MoneyPeriod;
  n: number;
  entry: MoneyEntry | null;
  state: PeriodState;
  currency: string;
  /** The date the money is due, from the invoice where there is one. */
  due: string | null;
  paidAt: string | null;
  /** The meeting's number for the words, falling back to the period's. */
  k: number;
}

/** The entry that bills this period: invoice, then charge, then the period number. Same order as `scheduleOf`. */
function entryOf(item: MoneyItem, period: MoneyPeriod): MoneyEntry | null {
  return (
    item.entries.find(e => period.invoiceId && e.invoiceId === period.invoiceId) ??
    item.entries.find(e => period.transactionId && e.transactionIds.includes(period.transactionId)) ??
    item.entries.find(e => e.planPeriod?.number === period.installmentNumber) ??
    null
  );
}

function viewPeriods(item: MoneyItem, today: string): PeriodView[] {
  return (item.plan?.periods ?? []).map(period => {
    const entry = entryOf(item, period);
    const returned = Number(period.refundedAmount ?? 0);
    const due = entry?.dueDate ?? period.dueDate ?? null;

    let state: PeriodState;
    if (period.status === 'cancelled' || entry?.status === 'cancelled') state = 'cancelled';
    else if (entry?.status === 'refunded' || (period.status === 'paid' && returned > 0 && returned >= period.amount)) {
      state = 'refunded';
    } else if (period.status === 'paid' || (entry && COLLECTED.includes(entry.status))) state = 'paid';
    else if (entry && OUTSTANDING.includes(entry.status)) state = isLateEntry(entry, today) ? 'late' : 'billed';
    else if (period.dueDate) state = isLatePeriod(period, today) ? 'late' : 'waiting';
    else state = 'unbilled';

    return {
      period,
      n: period.installmentNumber,
      entry,
      state,
      currency: period.currency || item.currency,
      due,
      paidAt: period.paidAt ?? entry?.paidAt ?? null,
      k: period.meeting?.number ?? period.installmentNumber,
    };
  });
}

const isSettled = (view: PeriodView) => view.state === 'paid' || view.state === 'refunded' || view.state === 'cancelled';

/** A plan paid after meetings (or after the work), rather than on dates. */
function isAfterEventPlan(item: MoneyItem): boolean {
  return (item.plan?.periods ?? []).some(
    period => Boolean(period.meeting) || (period.trigger === 'manual' && !period.dueDate)
  );
}

/**
 * Entries no plan period accounts for: a bill raised BESIDE the plan.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Booking 6caf0b33 (owner, 2026-12-11): a 400 + 400 plan and a third 400
 * invoice linked to the booking but to no instalment. The order value said
 * 1,200 while the plan rows listed 800, so the third bill was visible only as
 * a slice of the bar. These are told as their own steps, in date order, and
 * counted in the status. Empty when the order has no plan.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function strayEntries(item: MoneyItem): MoneyEntry[] {
  const periods = item.plan?.periods ?? [];
  if (periods.length === 0) return [];
  const claimed = new Set(
    periods.map(period => entryOf(item, period)?.key).filter((key): key is string => Boolean(key))
  );
  return item.entries.filter(e => !claimed.has(e.key));
}

/**
 * A stray that is truly separate from the plan. An entry the processor marked
 * as a plan period (`isPlanPeriod` / `planPeriod`) that no period claims is
 * still the plan's money; it is shown, but never called "not part of the plan".
 */
function isSeparate(entry: MoneyEntry): boolean {
  return !entry.isPlanPeriod && !entry.planPeriod;
}

/** A plan order's separate bills (strays no instalment explains). */
function separateStrays(item: MoneyItem): MoneyEntry[] {
  return strayEntries(item).filter(isSeparate);
}

/**
 * What CANCELLED separate bills beside a plan are worth, in one currency.
 *
 * Owner, 2026-12-11, booking 6caf0b33: a duplicate bill beside the plan,
 * cancelled, is not part of the order. The closed row leaves it out of its bar
 * and words (`rowSummary`), and the money export leaves it out of Amount and
 * Never collected (`csvFiguresByCurrency`, money audit 2026-12-11 #12). One
 * definition, so the two cannot drift. A PAID or open separate bill is not
 * counted here: the client really was sent it.
 */
export function cancelledSeparateBillsIn(item: MoneyItem, currency: string): number {
  return separateStrays(item)
    .filter(e => e.currency === currency && e.status === 'cancelled')
    .reduce((sum, e) => sum + e.amount, 0);
}

/** One currency's line in the money export. */
export interface CsvFigures {
  currency: string;
  /** The order's face value, voided plan stages included (deliberate, see `moneyCsv`). */
  amount: number;
  refunded: number;
  /** Billed and called off; the export's "Never collected". */
  neverCollected: number;
}

/**
 * The money export's figures, one line per currency, never summed across them.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Money audit 2026-12-11, #12. The export printed `item.amount`, which adds a
 * cancelled duplicate bill beside a plan (1,200 for an 800 order) and adds
 * currencies (a ₪500 + $100 order read "600 ILS"). Only CANCELLED separate bills
 * come off (`cancelledSeparateBillsIn`), not every separate bill as
 * `orderValueOf` does: the export has no bar, so a paid add-on bill must stay
 * in it or the bank would show money no row accounts for (SA, Fix C point 9).
 *
 * One currency: the row's own figures, less that one rule, so an ordinary order
 * exports exactly as before. Several: each currency on its own, with the same
 * face-value rule `buildMoneyItems` uses for `item.amount`.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function csvFiguresByCurrency(item: MoneyItem): CsvFigures[] {
  const slices = currencySlices(item);

  if (slices.length <= 1) {
    const stray = cancelledSeparateBillsIn(item, item.currency);
    return [
      {
        currency: item.currency,
        amount: Math.max(0, item.amount - stray),
        refunded: item.refunded,
        neverCollected: Math.max(0, itemFlow(item).cancelled - stray),
      },
    ];
  }

  return slices.map(({ currency, slice }) => {
    const stray = cancelledSeparateBillsIn(item, currency);
    /* `buildMoneyItems`' own face value: every entry, plus each period no entry
       bills and nobody has paid. */
    const face =
      slice.entries.reduce((sum, e) => sum + e.amount, 0) +
      (slice.plan?.periods ?? [])
        .filter(period => period.status !== 'paid' && !period.invoiceId)
        .reduce((sum, period) => sum + period.amount, 0);
    return {
      currency,
      amount: Math.max(0, face - stray),
      refunded: slice.entries.reduce((sum, e) => sum + e.refunded, 0),
      neverCollected: Math.max(0, itemFlow(slice).cancelled - stray),
    };
  });
}

/**
 * ORDER VALUE: what the order was sold for.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * `item.amount` (or, per currency, the flow's whole) LESS any separate bill
 * beside a plan. Owner, 2026-12-11, booking 6caf0b33: sold for 800 (2 x 400),
 * with a third 400 invoice linked to the booking and to no instalment, most
 * likely a duplicate bill for payment 2. The order value is the deal (800),
 * not the deal plus a bill nobody agreed to. The bill stays visible as its
 * own step and in the status band, and its owed money stays in the bar and
 * the owed figures, because the client really was sent it.
 *
 * Exported so the closed row's right side prints the same figure as the open
 * card's ORDER VALUE cell.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function orderValueOf(item: MoneyItem, currency: string = item.currency, base: number = item.amount): number {
  const extra = separateStrays(item)
    .filter(e => e.currency === currency)
    .reduce((sum, e) => sum + e.amount, 0);
  return Math.max(0, base - extra);
}

/** The bills an order's status speaks about besides its plan periods. */
function looseEntries(item: MoneyItem, kind: StoryKind): MoneyEntry[] {
  if (kind === 'bills' || kind === 'draft') return item.entries;
  if (kind === 'date_plan' || kind === 'meeting_plan') return strayEntries(item);
  return [];
}

function classify(item: MoneyItem): StoryKind | null {
  const flow = itemFlow(item);

  if (flow.outstanding <= 0) {
    /*
     * CANCELLED ONLY WHEN THE ORDER IS. The booking was called off, the plan
     * itself was stopped (`MoneyPlan.status`), or nothing was ever collected.
     * A single voided bill (reissued and paid) or one replaced milestone does
     * NOT make a paid order dead: it stays paid and shows the void as a struck
     * step. The same mistake once let "a single dead milestone speak for the
     * whole order" (booking da424f7c, see `MoneyFlowPage`).
     */
    if (item.bookingCancelled) return 'cancelled';
    if (item.plan?.status === 'cancelled') return 'cancelled';
    if (flow.collected + flow.refunded <= 0) {
      /* A draft waiting to be sent is the live part of the order, even beside
         a voided bill it replaces: the same rule as above, a void is not the
         whole order. */
      if (item.entries.some(e => e.status === 'draft')) return 'draft';
      if (flow.cancelled > 0 || item.status === 'cancelled') return 'cancelled';
      /* Money arrived, of nothing: a zero-amount payment (a free booking). */
      if (item.entries.some(e => COLLECTED.includes(e.status))) return 'paid';
      /* Only bills binned before they were sent (`cancelledMoneyOf` counts them as 0). */
      if (item.entries.length > 0 && item.entries.every(e => e.status === 'cancelled')) return 'cancelled';
      /* Nothing in it, or plan periods marked paid with no payment behind
         them: no fact to tell, so the card keeps its old body. */
      return null;
    }
    if (flow.collected > 0 && flow.refunded > 0) return 'partly_refunded';
    if (flow.collected > 0) return 'paid';
    return 'refunded';
  }

  /* A bill raised beside the plan no longer stops the story: it is told as
     its own step (`strayEntries`), so the plan keeps its kind. */
  if (item.plan && item.plan.periods.length > 0) {
    return isAfterEventPlan(item) ? 'meeting_plan' : 'date_plan';
  }

  const owed = item.entries.filter(e => OUTSTANDING.includes(e.status));
  if (owed.length === 1 && owed[0].invoiceId) return 'invoice';
  /* Several bills, or a payment request with no invoice behind it. */
  return 'bills';
}

function meetingPassed(view: PeriodView, nowMs: number): boolean {
  /* `meetingStart`, so an unresolved `moved` meeting is never "passed". */
  const start = meetingStart(view);
  return Boolean(start) && new Date(String(start)).getTime() <= nowMs;
}

/** A meeting that has happened, is not marked, and nothing has been billed for it. */
function needsAnswer(view: PeriodView, nowMs: number): boolean {
  return (
    !isSettled(view) &&
    !view.entry &&
    Boolean(view.period.meeting) &&
    !view.period.meeting?.status &&
    meetingPassed(view, nowMs)
  );
}

// ==================== MONEY, PER CURRENCY ====================

/**
 * The order cut one currency at a time. Every money figure this module prints
 * is worked out on one of these, never on the whole order: money is never
 * summed across currencies (CLAUDE.md § Currency).
 */
function currencySlices(item: MoneyItem): Array<{ currency: string; slice: MoneyItem }> {
  const periods = item.plan?.periods ?? [];
  const currencies = [
    ...new Set([...item.entries.map(e => e.currency), ...periods.map(period => period.currency || item.currency)]),
  ].filter(Boolean);
  if (currencies.length === 0) currencies.push(item.currency);

  return currencies.map(currency => ({
    currency,
    slice: {
      ...item,
      entries: item.entries.filter(e => e.currency === currency),
      ...(item.plan
        ? { plan: { ...item.plan, periods: periods.filter(period => (period.currency || item.currency) === currency) } }
        : {}),
    },
  }));
}

/**
 * One currency's money in its six parts. `overdue` is the late part of what is
 * owed; `not_billed` is a per-meeting (or when-the-work-is-done) payment nobody
 * has been asked for yet; `outstanding` is the rest of what is owed. The three
 * together are `itemFlow(...).outstanding`, so nothing is counted twice.
 */
function partsOf(slice: MoneyItem, currency: string, today: string): MoneyPart[] {
  const flow = itemFlow(slice);
  const notBilled = viewPeriods(slice, today)
    .filter(view => view.state === 'unbilled')
    .reduce((sum, view) => sum + view.period.amount, 0);
  const outstanding = Math.max(0, flow.outstanding - flow.overdue - notBilled);
  return [
    { kind: 'collected' as const, amount: flow.collected, currency },
    { kind: 'overdue' as const, amount: flow.overdue, currency },
    { kind: 'outstanding' as const, amount: outstanding, currency },
    { kind: 'not_billed' as const, amount: notBilled, currency },
    { kind: 'refunded' as const, amount: flow.refunded, currency },
    { kind: 'cancelled' as const, amount: flow.cancelled, currency },
  ];
}

/** What went back, one amount per currency ("USD 50.00 · ILS 20.00"), or null. Never added. */
function refundedText(item: MoneyItem, ctx: StoryContext): string | null {
  const parts = currencySlices(item)
    .map(({ currency, slice }) => ({ currency, amount: itemFlow(slice).refunded }))
    .filter(part => part.amount > 0)
    .map(part => ctx.money(part.amount, part.currency));
  return parts.length > 0 ? parts.join(' · ') : null;
}

/**
 * What drafts in one currency are worth. A draft is in no `itemFlow` total
 * (nobody has been asked), but it is in the order value, so a draft order
 * shows it as NOT BILLED YET rather than as nothing.
 */
function draftedIn(slice: MoneyItem): number {
  return slice.entries.filter(e => e.status === 'draft').reduce((sum, e) => sum + e.amount, 0);
}

/**
 * ORDER VALUE per currency, never summed across them: the same figure the open
 * card's ORDER VALUE cell prints for each currency box (`figuresOf`). Exported
 * so the drawer shows one figure per currency the way the card does (owner,
 * 2026-12-11), instead of one total that mixed currencies.
 */
export function orderValuesByCurrency(item: MoneyItem): { currency: string; amount: number }[] {
  const slices = currencySlices(item);
  if (slices.length <= 1) return [{ currency: item.currency, amount: orderValueOf(item) }];
  return slices.map(({ currency, slice }) => {
    const flow = itemFlow(slice);
    /* Drafts count only on a draft order, exactly as `figuresOf` counts them. */
    const drafted = classify(item) === 'draft' ? draftedIn(slice) : 0;
    const whole = flow.collected + flow.refunded + flow.outstanding + flow.cancelled + drafted;
    return { currency, amount: orderValueOf(item, currency, whole) };
  });
}

function figuresOf(item: MoneyItem, kind: StoryKind, today: string): StoryFigures[] {
  const slices = currencySlices(item);
  return slices.map(({ currency, slice }) => {
    const flow = itemFlow(slice);
    const amountOf = (k: MoneyPartKind) => partsOf(slice, currency, today).find(part => part.kind === k)!.amount;
    const drafted = kind === 'draft' ? draftedIn(slice) : 0;
    /* The closed row's own figure (`item.amount`) when there is one currency,
       so the two can never differ; per currency otherwise, never summed. */
    const whole =
      slices.length === 1
        ? item.amount
        : flow.collected + flow.refunded + flow.outstanding + flow.cancelled + drafted;
    /* Less a separate bill beside a plan: the order value is the deal (`orderValueOf`). */
    const total = { kind: 'order' as const, amount: orderValueOf(item, currency, whole) };

    /* Not billed yet: COLLECTED | NOT BILLED YET (the drafts) | ORDER VALUE. */
    if (kind === 'draft') {
      return {
        currency,
        first: 'collected' as const,
        paid: flow.collected,
        second: { kind: 'not_billed' as const, amount: drafted },
        kept: null,
        total,
      };
    }

    /* Refunded: PAID (what arrived) | REFUNDED | YOU KEPT. Also on a
       cancelled booking that refunded: net "Collected" beside "Refunded"
       reads as 0 - 50 = 0, which nobody can follow. */
    if (kind === 'refunded' || kind === 'partly_refunded' || (kind === 'cancelled' && flow.refunded > 0)) {
      return {
        currency,
        first: 'paid' as const,
        paid: flow.collected + flow.refunded,
        second: { kind: 'refunded' as const, amount: flow.refunded },
        kept: flow.collected,
        total,
      };
    }
    /* Cancelled / stopped: COLLECTED (what stays) | CANCELLED | ORDER VALUE. */
    if (kind === 'cancelled') {
      /* Owner, 2026-12-11: a booking cancelled AFTER it was paid in full, with
         nothing refunded and nothing left uncharged, drew "Cancelled 0.00"
         struck through: true, and meaningless. It says what stays instead. */
      const keptAll = flow.cancelled <= 0 && flow.collected > 0;
      return {
        currency,
        first: 'collected' as const,
        paid: flow.collected,
        second: keptAll
          ? { kind: 'kept' as const, amount: flow.collected }
          : { kind: 'cancelled' as const, amount: flow.cancelled },
        kept: null,
        total,
      };
    }

    let second: StoryFigures['second'];
    if (flow.overdue > 0) second = { kind: 'overdue', amount: flow.overdue };
    else if (amountOf('outstanding') > 0) second = { kind: 'outstanding', amount: amountOf('outstanding') };
    else if (amountOf('not_billed') > 0) second = { kind: 'not_billed', amount: amountOf('not_billed') };
    else second = { kind: 'outstanding', amount: 0 };

    return {
      currency,
      first: 'collected' as const,
      paid: flow.collected,
      second,
      kept: null,
      total,
    };
  });
}

// ==================== THE CLOSED ROW ====================

export interface RowSummary {
  /** The bar's segments: the row's own currency, in the drawer's order. */
  bar: MoneyPart[];
  /** "● Collected $30.00 ● Outstanding $30.00": every currency, never summed. */
  words: MoneyPart[];
  /**
   * "Cancelled", first, when the booking was called off while money is still
   * owed (once nothing is owed the tail says it instead). Null otherwise.
   */
  lead: Phrase | null;
  /** "1/2 paid", on a plan only; null on single bills and on orders that are over. */
  paidOf: Phrase | null;
  /**
   * "next due Dec 16" / "due Dec 4" / "meeting 1 needs an answer" /
   * "paid and returned in full, Nov 25" / "plan stopped", or null.
   */
  tail: Phrase | null;
  /**
   * "you kept $0.00", drawn at the END of the words line once something was
   * refunded or cancelled; one amount per currency, never added. The right
   * side always stays the order value (owner, 2026-12-11). Null otherwise.
   */
  kept: Phrase | null;
}

/** The latest day money went back, from the entries that record one. */
function refundDay(item: MoneyItem): string | null {
  const days = item.entries.map(e => e.refundedAt).filter((d): d is string => Boolean(d)).sort();
  return days.length > 0 ? days[days.length - 1] : null;
}

/** The first day money arrived. */
function paidDay(item: MoneyItem): string | null {
  const days = [
    ...item.entries.filter(e => COLLECTED.includes(e.status)).map(e => e.paidAt),
    ...(item.plan?.periods ?? []).map(period => period.paidAt),
  ].filter((d): d is string => Boolean(d)).sort();
  return days[0] ?? null;
}

/** A stopped plan, as opposed to a cancelled booking or bill. */
function isStoppedPlan(item: MoneyItem): boolean {
  /* The plan's own status, not "some period was cancelled": one replaced
     milestone is not a stopped plan. */
  return item.plan?.status === 'cancelled' && !item.bookingCancelled;
}

/**
 * The closed row's bar and line, in the drawer's words and colours. Built for
 * every row (closed or open), so it is cheap and never needs the settings.
 */
export function rowSummary(
  item: MoneyItem,
  ctx: Pick<StoryContext, 'date' | 'today' | 'nowMs'> & { money?: StoryContext['money'] }
): RowSummary {
  const today = ctx.today ?? todayKey();
  const money = ctx.money ?? ((amount: number, currency: string) => `${currency} ${amount.toFixed(2)}`);
  const nowMs = ctx.nowMs ?? Date.now();
  const slices = currencySlices(item);
  const kind = classify(item);

  /*
   * A DRAFT ORDER'S BAR IS ITS DRAFTS, as NOT BILLED YET: the same figure the
   * open card's header gives it (`figuresOf`). Otherwise the row would draw an
   * empty bar beside an order value. It replaces the period-based "not billed"
   * part rather than adding to it: a period billed by a draft is that draft,
   * and counting both would double it.
   */
  /*
   * A CANCELLED SEPARATE BILL IS NOT PART OF THE ORDER. Owner, 2026-12-11,
   * booking 6caf0b33: a duplicate bill beside the plan, cancelled, drew a
   * "Cancelled 400" band on the closed row beside an ORDER VALUE of 800 that
   * already leaves it out (`orderValueOf`), while the open card showed only
   * Collected and Overdue. Dropped from the bar and the words so the closed
   * row, the open card and the drawer tell one story. An OPEN separate bill
   * stays: the client really was sent it.
   */
  /* The shared rule, so the CSV leaves out exactly what this row leaves out. */
  const cancelledStrayIn = (currency: string) => cancelledSeparateBillsIn(item, currency);
  const partsFor = (slice: MoneyItem, currency: string): MoneyPart[] => {
    const stray = cancelledStrayIn(currency);
    const parts = partsOf(slice, currency, today).map(part =>
      part.kind === 'cancelled' && stray > 0 ? { ...part, amount: Math.max(0, part.amount - stray) } : part
    );
    if (kind !== 'draft') return parts;
    return parts.map(part => (part.kind === 'not_billed' ? { ...part, amount: draftedIn(slice) } : part));
  };
  const all = slices.flatMap(({ currency, slice }) => partsFor(slice, currency));

  const own = slices.find(s => s.currency === item.currency) ?? slices[0];
  const order: MoneyPartKind[] = ['collected', 'overdue', 'outstanding', 'not_billed', 'refunded', 'cancelled'];
  const bar = partsFor(own.slice, own.currency).filter(part => part.amount > 0);
  const words = order.flatMap(k => all.filter(part => part.kind === k && part.amount > 0));

  const views = viewPeriods(item, today);
  /* Plans only, as the old row did: "1/1 paid" on a single bill is noise. */
  const paidOf = item.plan && views.length > 0
    ? p('r_paid_of', { paid: views.filter(v => v.state === 'paid').length, count: views.length })
    : null;

  let tail: Phrase | null = null;
  const lateDues = [
    ...item.entries.filter(e => isLateEntry(e, today) && e.dueDate).map(e => dayOf(e.dueDate as string)),
    ...views.filter(v => v.state === 'late' && v.due).map(v => dayOf(v.due as string)),
  ].sort();
  const unanswered = views.find(v => needsAnswer(v, nowMs));
  if (lateDues.length > 0) tail = p('r_due', { date: ctx.date(lateDues[0]) });
  else if (unanswered) tail = p('r_needs_answer', { k: unanswered.k });
  else {
    const nextDue = [
      ...item.entries.filter(e => OUTSTANDING.includes(e.status) && e.dueDate).map(e => dayOf(e.dueDate as string)),
      ...views.filter(v => (v.state === 'waiting' || v.state === 'billed') && v.due).map(v => dayOf(v.due as string)),
    ].sort()[0];
    if (nextDue) tail = p('r_next_due', { date: ctx.date(nextDue) });
  }
  /* A draft order says so, as its open card's badge does. */
  if (!tail && kind === 'draft') tail = p('r_not_billed');

  /* Over: the tail says what happened, and the right side what stayed. */
  if (kind === 'refunded' || kind === 'partly_refunded' || kind === 'cancelled') {
    const back = refundDay(item);
    const closedTail =
      kind === 'refunded'
        ? back ? p('r_returned_full', { date: ctx.date(back) }) : p('r_returned_full_plain')
        : kind === 'partly_refunded'
          ? back ? p('r_returned_part', { date: ctx.date(back) }) : p('r_returned_part_plain')
          : isStoppedPlan(item)
            ? p('r_plan_stopped')
            : p('r_cancelled');
    return {
      bar,
      words,
      lead: null,
      paidOf: null,
      tail: closedTail,
      kept: p('r_you_kept', {
        amount: slices
          .map(({ currency, slice }) => money(itemFlow(slice).collected, currency))
          .join(' · '),
      }),
    };
  }

  /* A called-off booking still owing money says so first, as the old row did. */
  const lead = item.bookingCancelled ? p('r_cancelled_lead') : null;
  return { bar, words, lead, paidOf, tail, kept: null };
}

// ==================== STEPS ====================

const MAX_STEPS = 6;

/**
 * Keep the row to six: fold the leading paid periods into one range, then, if
 * still too long, fold the tail into "N more payments". The first (start) and
 * last (finish) steps always stay.
 */
function fit(start: StoryStep, middle: StoryStep[], finish: StoryStep | null): StoryStep[] {
  const room = MAX_STEPS - 1 - (finish ? 1 : 0);
  let body = [...middle];

  if (body.length > room) {
    let run = 0;
    while (run < body.length && body[run].id.startsWith('paid-')) run++;
    if (run >= 2) {
      const from = body[0].id.slice(5);
      const to = body[run - 1].id.slice(5);
      body = [
        { id: 'paid-range', state: 'done', title: p('t_payments_range', { from, to }), status: p('s_paid_nodate') },
        ...body.slice(run),
      ];
    }
  }

  if (body.length > room) {
    const kept = body.slice(0, room - 1);
    const hidden = body.length - kept.length;
    body = [...kept, { id: 'more', state: 'upcoming', title: plural('t_more', hidden) }];
  }

  return [start, ...body, ...(finish ? [finish] : [])];
}

function inDays(today: string, day: string): Phrase {
  const n = calendarDaysBetween(today, day);
  if (n <= 0) return p('d_today');
  return plural('d_in_days', n);
}

const value = (text: string) => p('d_value', { value: text });

function startStep(item: MoneyItem, entry: MoneyEntry | null, ctx: StoryContext): StoryStep {
  /* From a quote: the route found the accepted proposal behind this order. */
  if (item.quote) {
    return {
      id: 'start',
      state: 'done',
      title: p('t_quote'),
      status: item.quote.acceptedAt ? p('s_date', { date: ctx.date(item.quote.acceptedAt) }) : null,
    };
  }
  if (item.bookingId) return { id: 'start', state: 'done', title: p('t_booked') };
  if (item.plan) return { id: 'start', state: 'done', title: p('t_plan') };
  return {
    id: 'start',
    state: 'done',
    title: p('t_created'),
    status: entry?.raisedAt ? p('s_date', { date: ctx.date(entry.raisedAt) }) : null,
    detail: value(entry?.invoiceNumber ?? ctx.invoiceWord ?? 'Invoice'),
  };
}

function invoiceSteps(item: MoneyItem, entry: MoneyEntry, ctx: StoryContext, today: string): StoryStep[] {
  const ref = entry.invoiceNumber ?? ctx.invoiceWord ?? 'Invoice';
  const r = ctx.reminders;
  const middle: StoryStep[] = [];

  if (item.bookingId || item.quote) {
    middle.push({
      id: 'sent',
      state: 'done',
      title: p('t_invoice'),
      status: entry.sentAt
        ? p('s_sent', { date: ctx.date(entry.sentAt) })
        : entry.raisedAt
          ? p('s_raised', { date: ctx.date(entry.raisedAt) })
          : null,
      detail: value(ref),
    });
  } else if (entry.sentAt) {
    middle.push({ id: 'sent', state: 'done', title: p('t_invoice'), status: p('s_sent', { date: ctx.date(entry.sentAt) }), detail: value(ref) });
  }

  const due = entry.dueDate ? dayOf(entry.dueDate) : null;
  const late = isLateEntry(entry, today);
  if (due) {
    middle.push({
      id: 'due',
      state: late ? 'late' : 'due',
      title: p('t_due', { amount: ctx.money(entry.amount, entry.currency) }),
      status: late ? p('s_not_paid', { date: ctx.date(due) }) : p('s_due', { date: ctx.date(due) }),
      detail: late ? null : inDays(today, due),
    });
  }

  /* The business's stored schedule, never "sent": we know the days, not the sends. */
  if (due && r?.chaseOn) {
    const dates = clientReminderDays(r.daysBefore, r.overdueDays).map(d => shiftBusinessDateKey(due, d));
    const next = dates.find(d => d > today);
    middle.push(
      next === undefined
        ? { id: 'reminders', state: 'done', title: p('t_reminders'), status: p('s_last', { date: ctx.date(dates[dates.length - 1]) }) }
        : dates[0] > today
          ? { id: 'reminders', state: 'upcoming', title: p('t_reminders'), status: p('s_from', { date: ctx.date(dates[0]) }), detail: p('d_automatic') }
          : { id: 'reminders', state: 'upcoming', title: p('t_reminders'), status: p('s_next', { date: ctx.date(next) }), detail: p('d_automatic') }
    );
  }

  /* The agent's own window from `invoiceChaseOrder`: from the day after it
     starts through ITS stop day, exactly as the invoice card reads it. */
  const agent = agentWindow(r);
  if (due && agent && agent.afterDay !== null) {
    const takeover = shiftBusinessDateKey(due, agent.afterDay + 1);
    const daysLate = calendarDaysBetween(due, today);
    const stopped = agent.throughDay !== null && daysLate > agent.throughDay;
    middle.push(
      stopped
        ? {
            id: 'agent',
            state: 'late',
            title: p('t_agent'),
            status: p('s_stopped', { date: ctx.date(shiftBusinessDateKey(due, agent.throughDay as number)) }),
          }
        : takeover <= today
          ? { id: 'agent', state: 'done', title: p('t_agent'), status: p('s_since', { date: ctx.date(takeover) }) }
          : { id: 'agent', state: 'upcoming', title: p('t_agent'), status: p('s_from', { date: ctx.date(takeover) }), detail: p('d_automatic') }
    );
  }

  return fit(startStep(item, entry, ctx), middle, { id: 'finish', state: 'upcoming', title: p('t_paid') });
}

/** One settled period as a step. */
function settledStep(view: PeriodView, ctx: StoryContext): StoryStep {
  const title = p('t_payment', { n: view.n, amount: ctx.money(view.period.amount, view.currency) });
  const ref = view.period.invoiceNumber ?? view.entry?.invoiceNumber ?? null;
  if (view.state === 'paid') {
    return {
      id: `paid-${view.n}`,
      state: 'done',
      title,
      status: view.paidAt ? p('s_paid', { date: ctx.date(view.paidAt) }) : p('s_paid_nodate'),
      detail: ref ? value(ref) : null,
    };
  }
  if (view.state === 'refunded') return { id: `refunded-${view.n}`, state: 'neutral', title, status: p('s_refunded'), detail: ref ? value(ref) : null };
  return { id: `cancelled-${view.n}`, state: 'neutral', title, status: p('s_cancelled'), detail: ref ? value(ref) : null };
}

/** One unsettled payment as a step: red late, orange due, grey when nobody has been asked yet. */
function owedStep(view: PeriodView, ctx: StoryContext, today: string): StoryStep {
  const title = p('t_payment', { n: view.n, amount: ctx.money(view.period.amount, view.currency) });
  const ref = view.period.invoiceNumber ?? view.entry?.invoiceNumber ?? null;
  if (view.state === 'late') {
    return { id: `late-${view.n}`, state: 'late', title, status: view.due ? p('s_not_paid', { date: ctx.date(view.due) }) : null, detail: ref ? value(ref) : null };
  }
  if (view.due) {
    return { id: `due-${view.n}`, state: 'due', title, status: p('s_due', { date: ctx.date(view.due) }), detail: ref ? value(ref) : inDays(today, dayOf(view.due)) };
  }
  return {
    id: `wait-${view.n}`,
    state: 'upcoming',
    title,
    status: view.period.meeting ? p('s_once_held', { k: view.k }) : p('s_when_done'),
  };
}

// ==================== BILLS, ONE BY ONE ====================

/** A step and the day it happened or falls due, for putting bills in date order. */
interface Timed {
  step: StoryStep;
  at: string | null;
}

/**
 * The day a bill sits on the timeline: when it was paid, else when it falls
 * due, else when it was raised. A voided bill has none: it never happened as
 * money, so it goes last (as `closedSteps` puts it).
 */
function billAt(entry: MoneyEntry): string | null {
  if (entry.status === 'cancelled') return null;
  if (COLLECTED.includes(entry.status)) return entry.paidAt ?? entry.date ?? null;
  return entry.dueDate ?? entry.raisedAt ?? entry.date ?? null;
}

/**
 * One bill as a step, whatever its state. `stray` is a bill beside a plan:
 * a truly separate one says so in its title and detail ("Separate invoice",
 * "INV-1, not part of the plan"), so it is never read as an instalment.
 *
 * An entry with no invoice behind it (a payment link or request) is a
 * "Payment request". The states are the timeline's own: paid green, late red,
 * due orange, a draft still to come, a void struck.
 */
function billStep(entry: MoneyEntry, ctx: StoryContext, today: string, stray: boolean): StoryStep {
  const amount = ctx.money(entry.amount, entry.currency);
  const isInvoice = Boolean(entry.invoiceId);
  const planNumber = entry.planPeriod?.number ?? null;
  const separate = stray && isSeparate(entry);

  const title: Phrase =
    stray && planNumber !== null
      ? p('t_payment', { n: planNumber, amount })
      : separate
        ? p(isInvoice ? 't_separate_invoice' : 't_separate_request', { amount })
        : p(isInvoice ? 't_invoice_amount' : 't_request_amount', { amount });
  const detail: Phrase | null = separate
    ? entry.invoiceNumber
      ? p('d_not_in_plan', { ref: entry.invoiceNumber })
      : p('d_not_in_plan_plain')
    : entry.invoiceNumber
      ? value(entry.invoiceNumber)
      : null;
  const id = `entry-${entry.key}`;

  if (entry.status === 'refunded') return { id, state: 'neutral', title, status: p('s_refunded'), detail };
  if (COLLECTED.includes(entry.status)) {
    return { id, state: 'done', title, status: entry.paidAt ? p('s_paid', { date: ctx.date(entry.paidAt) }) : p('s_paid_nodate'), detail };
  }
  if (entry.status === 'cancelled') return { id, state: 'void', struck: true, title, status: p('s_not_charged'), detail };
  if (entry.status === 'draft') return { id, state: 'upcoming', title, status: p('s_draft'), detail };

  const due = entry.dueDate ? dayOf(entry.dueDate) : null;
  if (isLateEntry(entry, today)) {
    return { id, state: 'late', title, status: p('s_not_paid', { date: ctx.date(due ?? dayOf(entry.date)) }), detail };
  }
  /* A failed charge is still owed and not yet late: orange, saying what happened. */
  if (entry.status === 'failed') return { id, state: 'due', title, status: p('s_failed'), detail };
  if (due) {
    return { id, state: 'due', title, status: p('s_due', { date: ctx.date(due) }), detail: detail ?? inDays(today, due) };
  }
  return {
    id,
    state: 'due',
    title,
    status: entry.sentAt
      ? p('s_sent', { date: ctx.date(entry.sentAt) })
      : entry.raisedAt
        ? p('s_raised', { date: ctx.date(entry.raisedAt) })
        : null,
    detail,
  };
}

/**
 * Put loose bills into a plan's steps by date WITHOUT reordering the plan's
 * own (its order is the schedule). A bill goes before the first plan step
 * dated after it; an undated bill goes last. Days, not instants: a due date
 * and a payment time compare on the calendar.
 */
function weave(plan: Timed[], bills: Timed[]): StoryStep[] {
  const out = [...plan];
  const sorted = [...bills].sort((a, b) => {
    if (a.at === b.at) return 0;
    if (a.at === null) return 1;
    if (b.at === null) return -1;
    return dayOf(a.at).localeCompare(dayOf(b.at));
  });
  for (const bill of sorted) {
    const at = bill.at ? dayOf(bill.at) : null;
    const index = at === null ? -1 : out.findIndex(t => t.at !== null && dayOf(t.at) > at);
    if (index === -1) out.push(bill);
    else out.splice(index, 0, bill);
  }
  return out.map(t => t.step);
}

/** The strays of a plan order, as dated steps. */
function strayTimed(item: MoneyItem, ctx: StoryContext, today: string): Timed[] {
  return strayEntries(item).map(entry => ({ step: billStep(entry, ctx, today, true), at: billAt(entry) }));
}

/**
 * Several bills with no plan, a payment request, or a draft order: each bill
 * a step in date order. A draft plan shows its periods (paid, or billed by a
 * draft) with any stray beside them.
 *
 * Opens with "Booked" / "Quote accepted" / "Plan agreed" when the order has
 * one; a bill on its own opens with its first bill, as `closedSteps` does.
 */
function billsSteps(item: MoneyItem, views: PeriodView[], ctx: StoryContext, today: string): StoryStep[] {
  const isPlan = views.length > 0;
  const planSteps: Timed[] = views.map(view => {
    if (isSettled(view)) return { step: settledStep(view, ctx), at: view.paidAt ?? view.due };
    const ref = view.period.invoiceNumber ?? view.entry?.invoiceNumber ?? null;
    return {
      step: {
        id: `draft-${view.n}`,
        state: 'upcoming' as const,
        title: p('t_payment', { n: view.n, amount: ctx.money(view.period.amount, view.currency) }),
        status: view.entry?.status === 'draft'
          ? p('s_draft')
          : view.due
            ? p('s_due', { date: ctx.date(view.due) })
            : null,
        detail: ref ? value(ref) : null,
      },
      at: view.due,
    };
  });
  const loose: Timed[] = isPlan
    ? strayTimed(item, ctx, today)
    : item.entries.map(entry => ({ step: billStep(entry, ctx, today, false), at: billAt(entry) }));
  const middle = weave(planSteps, loose);
  const finish: StoryStep = { id: 'finish', state: 'upcoming', title: p('t_paid_full') };

  if (item.bookingId || item.quote || isPlan) return fit(startStep(item, null, ctx), middle, finish);
  const [first, ...rest] = middle;
  return first ? fit(first, rest, finish) : fit(startStep(item, null, ctx), [], finish);
}

function datePlanSteps(item: MoneyItem, views: PeriodView[], ctx: StoryContext, today: string): StoryStep[] {
  const r = ctx.reminders;
  const middle: Timed[] = [];
  const strays = strayTimed(item, ctx, today);
  /* A late bill beside the plan is late money too: no "friendly" note then. */
  const anyLate =
    views.some(view => view.state === 'late') || strays.some(stray => stray.step.state === 'late');
  let noted = false;

  for (const view of views) {
    if (isSettled(view)) {
      middle.push({ step: settledStep(view, ctx), at: view.paidAt ?? view.due });
      continue;
    }
    /* The friendly note before the NEXT dated payment only, when the business
       has the chaser on and nothing is late. */
    if (!noted && !anyLate && view.due && view.state !== 'late' && r?.chaseOn && r.daysBefore.length > 0) {
      noted = true;
      const noteDay = shiftBusinessDateKey(dayOf(view.due), -Math.max(...r.daysBefore));
      middle.push({
        step:
          noteDay <= today
            ? { id: 'note', state: 'done', title: p('t_friendly'), status: p('s_date', { date: ctx.date(noteDay) }) }
            : { id: 'note', state: 'upcoming', title: p('t_friendly'), status: p('s_date', { date: ctx.date(noteDay) }), detail: p('d_automatic') },
        at: noteDay,
      });
    }
    middle.push({ step: owedStep(view, ctx, today), at: view.due });
  }

  return fit(startStep(item, null, ctx), weave(middle, strays), { id: 'finish', state: 'upcoming', title: p('t_paid_full') });
}

function meetingPlanSteps(item: MoneyItem, views: PeriodView[], ctx: StoryContext, today: string, nowMs: number): StoryStep[] {
  /* Steps go in with the day their payment sits on (due, else the meeting,
     else when it was paid), so a stray bill can be woven in by date. */
  const timed: Timed[] = [];
  let currentAt: string | null = null;
  const middle = {
    push: (step: StoryStep) => {
      timed.push({ step, at: currentAt });
    },
  };
  let firstFutureSeen = false;

  for (const view of views) {
    currentAt = view.due ?? meetingStart(view) ?? view.paidAt;
    if (isSettled(view)) {
      currentAt = view.paidAt ?? view.due;
      middle.push(settledStep(view, ctx));
      continue;
    }
    const meeting = view.period.meeting ?? null;
    const start = meetingStart(view);
    const amount = ctx.money(view.period.amount, view.currency);
    const passed = meetingPassed(view, nowMs);
    const current = Boolean(view.entry) || passed || !firstFutureSeen;
    if (!passed && !view.entry) firstFutureSeen = true;

    if (!current) {
      middle.push(
        meeting
          ? {
              id: `later-${view.n}`,
              state: 'upcoming',
              title: p('t_meeting', { k: view.k }),
              status: start ? p('s_date', { date: ctx.date(start) }) : meeting.status === 'moved' ? p('s_moved') : null,
              detail: p('d_amount_after', { amount }),
            }
          : owedStep(view, ctx, today)
      );
      continue;
    }

    if (meeting) {
      const status = meeting.status;
      /* "Not marked yet" ONLY for a meeting with no status at all: a status is
         the owner's answer (or a move), and the words must not contradict it.
         "In N days" counts on the business's calendar, like the date. */
      const line: Phrase | null =
        status === 'held'
          ? p('s_held')
          : status === 'no_show'
            ? p('s_no_show')
            : status === 'cancelled'
              ? p('s_meeting_cancelled')
              : status === 'moved'
                ? p('s_moved')
                : status
                  ? null
                  : passed
                    ? p('s_unmarked')
                    : start
                      ? p('s_date', { date: ctx.date(start) })
                      : null;
      /* Still to come and unmarked: the date is the status line, "in N days"
         the detail. Otherwise the status line says what happened and the
         detail carries the date. */
      const detail: Phrase | null = start
        ? !status && !passed
          ? inDays(today, dayInZone(start, ctx))
          : value(ctx.date(start))
        : null;
      const state: StoryStepState =
        status === 'held' || status === 'no_show'
          ? 'done'
          : status === 'cancelled'
            ? 'neutral'
            : needsAnswer(view, nowMs)
              ? 'answer'
              : 'upcoming';
      middle.push({ id: `meeting-${view.n}`, state, title: p('t_meeting', { k: view.k }), status: line, detail });
    }

    middle.push({ ...owedStep(view, ctx, today), id: `bill-${view.n}` });
  }

  return fit(startStep(item, null, ctx), weave(timed, strayTimed(item, ctx, today)), {
    id: 'finish',
    state: 'upcoming',
    title: p('t_paid_full'),
  });
}

/** Amounts one per currency ("USD 15.00 · ILS 20.00"), never added. */
function moneyList(pairs: Array<{ currency: string; amount: number }>, ctx: StoryContext): string {
  const byCurrency = new Map<string, number>();
  for (const pair of pairs) byCurrency.set(pair.currency, (byCurrency.get(pair.currency) ?? 0) + pair.amount);
  return [...byCurrency].map(([currency, amount]) => ctx.money(amount, currency)).join(' · ');
}

/**
 * An order that is over, told as EVENTS in the order they happened.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Each event once: Booked (when it was booked; the meeting as its detail) →
 * Payment n paid → Payment n refunded (its own step, refund colour) → Booking
 * cancelled / Plan stopped → Payment m not charged (struck, dashed dot) →
 * Paid in full / Closed. Sorted by the timestamps we read: `paid_at`,
 * `refunded_at`, the period's `cancelled_at`, the invoice's `sent_at`. An
 * event with no time keeps its place after the one before it.
 *
 * The booking's own cancellation has NO time (`scheduling_bookings` stores no
 * `cancelled_at`), so it goes right after the last money event and before the
 * payments it left uncharged. Over six steps, a payment's "paid" and
 * "refunded" merge into one step carrying both lines.
 *
 * Owner, 2026-12-11 (booking 46142cad): the old order showed payment 1 only
 * as "Refunded" (the payment vanished), the refund twice, and the
 * cancellation before the refund it followed.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function closedSteps(item: MoneyItem, kind: StoryKind, views: PeriodView[], ctx: StoryContext): StoryStep[] {
  type Event = { step: StoryStep; at: string | null; group: 'money' | 'void'; n?: number };
  const events: Event[] = [];
  const lone = item.entries.length === 1 ? item.entries[0] : null;
  const isPlan = Boolean(item.plan && views.length > 0);

  const refundEvent = (id: string, title: Phrase, amount: number, paid: number, at: string | null, n?: number): Event => ({
    step: {
      id,
      state: 'neutral',
      title,
      status: at
        ? amount >= paid
          ? p('s_refunded_full_on', { date: ctx.date(at) })
          : p('s_date', { date: ctx.date(at) })
        : amount >= paid
          ? p('s_refunded')
          : null,
    },
    at,
    group: 'money',
    n,
  });

  if (isPlan) {
    for (const view of views) {
      const amount = ctx.money(view.period.amount, view.currency);
      const ref = view.period.invoiceNumber ?? view.entry?.invoiceNumber ?? null;
      if (view.state === 'paid' || view.state === 'refunded') {
        const returned = Number(view.period.refundedAmount ?? 0) || Number(view.entry?.refunded ?? 0);
        events.push({
          step: {
            id: `paid-${view.n}`,
            state: 'done',
            title: p('t_payment_paid', { n: view.n, amount }),
            status: view.paidAt ? p('s_date', { date: ctx.date(view.paidAt) }) : p('s_paid_nodate'),
            detail: ref ? value(ref) : kind === 'cancelled' && returned <= 0 ? p('d_kept') : null,
          },
          at: view.paidAt,
          group: 'money',
          n: view.n,
        });
        if (returned > 0) {
          events.push(
            refundEvent(
              `refund-${view.n}`,
              p('t_payment_refunded', { n: view.n, amount: ctx.money(returned, view.currency) }),
              returned,
              view.period.amount,
              view.entry?.refundedAt ?? null,
              view.n
            )
          );
        }
      }
    }
    for (const view of views.filter(v => v.state === 'cancelled')) {
      events.push({
        step: {
          id: `void-${view.n}`,
          state: 'void',
          struck: true,
          title: p('t_payment_not_charged', { n: view.n, amount: ctx.money(view.period.amount, view.currency) }),
          status: view.period.dueDate ? p('s_was_due', { date: ctx.date(view.period.dueDate) }) : p('s_not_charged'),
        },
        at: view.period.cancelledAt ?? null,
        group: 'void',
      });
    }
    /* A bill beside the plan (`strayEntries`) is its own event too, labelled
       as separate, so a paid order never hides money it took or voided. */
    const today = ctx.today ?? todayKey();
    for (const entry of strayEntries(item)) {
      const step = billStep(entry, ctx, today, true);
      if (entry.status === 'cancelled') {
        events.push({ step: { ...step, id: `void-${entry.key}` }, at: null, group: 'void' });
        continue;
      }
      if (!COLLECTED.includes(entry.status)) continue;
      /* `settled-`, as below: the refund merge pairs it with `refund-<key>`. */
      events.push({
        step: {
          ...step,
          id: `settled-${entry.key}`,
          state: 'done',
          status: entry.paidAt ? p('s_date', { date: ctx.date(entry.paidAt) }) : p('s_paid_nodate'),
        },
        at: entry.paidAt ?? null,
        group: 'money',
      });
      if (entry.refunded > 0) {
        events.push(
          refundEvent(
            `refund-${entry.key}`,
            p('t_refunded_amount', { amount: ctx.money(entry.refunded, entry.currency) }),
            entry.refunded,
            entry.amount,
            entry.refundedAt ?? null
          )
        );
      }
    }
  } else {
    for (const entry of item.entries) {
      const amount = ctx.money(entry.amount, entry.currency);
      const ref = entry.invoiceNumber;
      if (entry.status === 'cancelled') {
        events.push({
          step: {
            id: `void-${entry.key}`,
            state: 'void',
            struck: true,
            title: p('t_invoice_amount', { amount }),
            status: p('s_not_charged'),
            detail: ref ? value(ref) : null,
          },
          at: null,
          group: 'void',
        });
        continue;
      }
      if (!COLLECTED.includes(entry.status)) continue;
      /* The "sent" step only for a single bill: with several, each paid step
         carries its number instead, so the row stays inside six steps. */
      if (ref && item.entries.length === 1) {
        events.push({
          step: {
            id: `sent-${entry.key}`,
            state: 'done',
            title: entry.sentAt ? p('t_invoice_sent_amount', { amount }) : p('t_invoice_amount', { amount }),
            status: entry.sentAt
              ? p('s_date', { date: ctx.date(entry.sentAt) })
              : entry.raisedAt
                ? p('s_raised', { date: ctx.date(entry.raisedAt) })
                : null,
            detail: value(ref),
          },
          at: entry.sentAt ?? entry.raisedAt ?? null,
          group: 'money',
        });
      }
      /* `settled-`, not `paid-`: `fit` reads a `paid-<n>` id as a period number. */
      events.push({
        step: {
          id: `settled-${entry.key}`,
          state: 'done',
          title: p('t_paid_amount', { amount }),
          status: entry.paidAt ? p('s_date', { date: ctx.date(entry.paidAt) }) : null,
          detail: ref && item.entries.length > 1 ? value(ref) : null,
        },
        at: entry.paidAt ?? null,
        group: 'money',
      });
      if (entry.refunded > 0) {
        events.push(
          refundEvent(
            `refund-${entry.key}`,
            p('t_refunded_amount', { amount: ctx.money(entry.refunded, entry.currency) }),
            entry.refunded,
            entry.amount,
            entry.refundedAt ?? null
          )
        );
      }
    }
  }

  /* In time order; an untimed event keeps its place after the one before. */
  let carried = '';
  const keyed = events.map((event, index) => {
    if (event.at) carried = event.at;
    /* A bill voided at no recorded time goes last: it never happened as money. */
    const key = event.at ?? (event.group === 'void' ? '\uffff' : carried);
    return { event, key, index };
  });
  keyed.sort((x, y) => (x.key === y.key ? x.index - y.index : x.key < y.key ? -1 : 1));
  const ordered = keyed.map(k => k.event);

  /* The cancellation, untimed: after the last money event, before the
     payments it left uncharged. */
  const stopStep: StoryStep | null = item.bookingCancelled
    ? {
        id: 'cancelled-booking',
        state: 'neutral',
        title: p('t_booking_cancelled'),
        detail:
          item.bookingCancelledBy === 'owner'
            ? p('d_by_you')
            : item.bookingCancelledBy === 'client'
              ? p('d_by_client')
              : null,
      }
    : isStoppedPlan(item)
      ? { id: 'stopped', state: 'neutral', title: p('t_plan_stopped') }
      : null;
  let middle = ordered.map(e => e.step);
  if (stopStep) {
    const firstVoid = ordered.findIndex(e => e.group === 'void');
    if (firstVoid === -1) middle.push(stopStep);
    else middle.splice(firstVoid, 0, stopStep);
  }

  /* How it ends: paid in full, or closed. A cancellation or a stop already
     says it ended, so it needs no "Closed" after it. */
  const finish: StoryStep | null =
    kind === 'paid'
      ? { id: 'finish', state: 'done', title: p('t_paid_full') }
      : stopStep
        ? null
        : { id: 'finish', state: 'neutral', title: p('t_closed'), status: p('s_nothing_left') };

  /* Booked (when, with the meeting as its detail), or a quote; a bill on its
     own opens with its first event. */
  let start: StoryStep;
  if (item.bookingId || item.quote) {
    const base = startStep(item, lone, ctx);
    start =
      base.title.key === 'money.story.t_booked'
        ? {
            ...base,
            status: item.bookingCreatedAt ? p('s_date', { date: ctx.date(item.bookingCreatedAt) }) : null,
            detail: item.bookingMeetingAt ? p('d_meeting_on', { date: ctx.date(item.bookingMeetingAt) }) : null,
          }
        : base;
  } else if (isPlan) {
    start = startStep(item, null, ctx);
  } else {
    start = middle.shift() ?? startStep(item, lone, ctx);
  }

  /* A one-payment plan paid in full would say the same fact twice. */
  if (kind === 'paid' && isPlan && middle.length === 1) middle = [];

  /* Over six: merge each payment's "paid" and "refunded" into one step,
     the refund as its second line. */
  const room = MAX_STEPS - 1 - (finish ? 1 : 0);
  if (middle.length > room) {
    const refundAt = new Map(
      ordered.filter(e => e.step.id.startsWith('refund-')).map(e => [e.step.id.slice(7), e.at] as const)
    );
    const paidIdOf = (id: string) =>
      id.startsWith('paid-') ? id.slice(5) : id.startsWith('settled-') ? id.slice(8) : null;
    const hasPaid = new Set(middle.map(step => paidIdOf(step.id)).filter(Boolean) as string[]);
    middle = middle
      .filter(step => !(step.id.startsWith('refund-') && hasPaid.has(step.id.slice(7))))
      .map(step => {
        const id = paidIdOf(step.id);
        if (!id || !refundAt.has(id)) return step;
        const at = refundAt.get(id);
        return { ...step, detail: at ? p('d_refunded_on', { date: ctx.date(at) }) : p('s_refunded') };
      });
  }

  return fit(start, middle, finish);
}

// ==================== THE STATUS BAND ====================

/** "The booking was cancelled" (by you / by the client, when the booking says). */
function cancelledByFact(item: MoneyItem): Phrase {
  if (item.bookingCancelledBy === 'owner') return p('f_booking_cancelled_by_you');
  if (item.bookingCancelledBy === 'client') return p('f_booking_cancelled_by_client');
  return p('f_booking_cancelled');
}

/**
 * Who paid what and what came back: full (same day / later / undated) or
 * partial. Amounts per currency, never added.
 */
function refundFact(item: MoneyItem, ctx: StoryContext, name: string | null): Phrase {
  const who = name ?? ctx.clientWord ?? 'The client';
  const slices = currencySlices(item).map(({ currency, slice }) => ({ currency, flow: itemFlow(slice) }));
  const paidAmount = moneyList(slices.map(({ currency, flow }) => ({ currency, amount: flow.collected + flow.refunded })), ctx);
  const back = refundedText(item, ctx) ?? '';
  const partial = slices.some(({ flow }) => flow.collected > 0);
  const paidOn = paidDay(item);
  const backOn = refundDay(item);
  if (partial) return p('f_refund_part', { name: who, amount: paidAmount, back });
  if (paidOn && backOn && dayOf(paidOn) === dayOf(backOn)) {
    return p('f_refund_full_same', { name: who, amount: paidAmount, date: ctx.date(paidOn) });
  }
  if (paidOn && backOn) {
    return p('f_refund_full_later', { name: who, amount: paidAmount, date: ctx.date(paidOn), back: ctx.date(backOn) });
  }
  return p('f_refund_full_plain', { name: who, amount: paidAmount });
}

/** The status band of an order that is over. */
function closedStatus(
  item: MoneyItem,
  kind: StoryKind,
  views: PeriodView[],
  ctx: StoryContext,
  name: string | null
): StoryStatus {
  if (kind === 'paid') {
    return { tone: 'done', badge: p('b_paid'), facts: [], advice: p('a_nothing'), action: 'order' };
  }

  /*
   * REFUNDED: who paid what, when, and what came back. Only facts we have:
   * the amounts (per currency, never added) and the recorded dates.
   */
  if (kind === 'refunded' || kind === 'partly_refunded') {
    return {
      tone: 'done',
      badge: kind === 'refunded' ? p('b_refunded_full') : p('b_partly_refunded'),
      facts: [refundFact(item, ctx, name), p('f_nothing_owed')],
      advice: p('a_nothing'),
      action: 'order',
    };
  }

  /*
   * A CANCELLED BOOKING THAT REFUNDED: say the cancellation first (and who, if
   * the booking records it), then the refund sentence. No cancel date: the
   * booking does not store one.
   */
  if (item.bookingCancelled && itemFlow(item).refunded > 0) {
    return {
      tone: 'done',
      badge: p('b_cancelled_refunded'),
      facts: [cancelledByFact(item), refundFact(item, ctx, name), p('f_nothing_owed')],
      advice: p('a_nothing'),
      action: 'order',
    };
  }

  /*
   * CANCELLED / PLAN STOPPED: what was paid and stays, what will never be
   * charged. No stop date: nothing on this read records one.
   */
  const facts: Phrase[] = [];
  if (item.plan && views.length > 0) {
    const kept = views.filter(view => view.state === 'paid');
    const voided = views.filter(view => view.state === 'cancelled');
    const say = (list: PeriodView[], one: StoryCopyName, many: StoryCopyName) => {
      if (list.length === 0) return;
      const amount = moneyList(list.map(view => ({ currency: view.currency, amount: view.period.amount })), ctx);
      facts.push(
        list.length === 1
          ? p(one, { n: list[0].n, amount })
          : p(many, { list: list.map(view => view.n).join(', '), amount })
      );
    };
    say(kept, 'f_kept_one', 'f_kept_many');
    say(voided, 'f_never_one', 'f_never_many');
  } else {
    for (const entry of item.entries.filter(e => e.status === 'cancelled')) {
      facts.push(
        p('f_invoice_cancelled', {
          ref: entry.invoiceNumber ?? ctx.invoiceWord ?? 'Invoice',
          amount: ctx.money(entry.amount, entry.currency),
        })
      );
    }
  }
  const back = refundedText(item, ctx);
  if (back) facts.push(p('f_went_back', { amount: back }));
  facts.push(p('f_nothing_owed'));
  return {
    tone: 'done',
    badge: isStoppedPlan(item) ? p('b_plan_stopped') : p('b_cancelled'),
    facts,
    advice: p('a_nothing'),
    action: 'order',
  };
}

/**
 * The status band. A booking that was called off while money is still owed
 * says so FIRST (the old row led with "Cancelled ·" for exactly this), then
 * the usual sentence about the money.
 */
function statusOf(item: MoneyItem, kind: StoryKind, views: PeriodView[], ctx: StoryContext, today: string, nowMs: number): StoryStatus {
  const status = withSeparateCheck(item, kind, moneyStatusOf(item, kind, views, ctx, today, nowMs), ctx);
  if (item.bookingCancelled && kind !== 'cancelled') {
    return { ...status, facts: [p('f_booking_cancelled'), ...status.facts] };
  }
  return status;
}

/**
 * A separate bill still open beside a plan is something for the owner to
 * check (owner, booking 6caf0b33: most likely a second bill for an instalment
 * already billed). One sentence per bill, after the money sentence; on a calm
 * order "Nothing to do now" is dropped, since there is something to check.
 */
function withSeparateCheck(item: MoneyItem, kind: StoryKind, status: StoryStatus, ctx: StoryContext): StoryStatus {
  if (kind !== 'date_plan' && kind !== 'meeting_plan') return status;
  const open = separateStrays(item).filter(e => OUTSTANDING.includes(e.status));
  if (open.length === 0) return status;
  const checks = open.map(e => {
    const amount = ctx.money(e.amount, e.currency);
    return e.invoiceId
      ? p('f_check_separate', { ref: e.invoiceNumber ?? ctx.invoiceWord ?? 'Invoice', amount })
      : p('f_check_separate_request', { amount });
  });
  return {
    ...status,
    facts: [...status.facts, ...checks],
    advice: status.tone === 'calm' ? null : status.advice,
  };
}

function moneyStatusOf(item: MoneyItem, kind: StoryKind, views: PeriodView[], ctx: StoryContext, today: string, nowMs: number): StoryStatus {
  const r = ctx.reminders;
  const name = item.contactName?.trim() || null;
  const canOpenBooking = Boolean(item.bookingId && item.contactId);

  if (kind === 'paid' || kind === 'refunded' || kind === 'partly_refunded' || kind === 'cancelled') {
    return closedStatus(item, kind, views, ctx, name);
  }

  /* Nothing asked for yet: say so, and where to send it from. */
  if (kind === 'draft') {
    const drafts = item.entries.filter(e => e.status === 'draft').length;
    return {
      tone: 'calm',
      badge: p('b_not_billed'),
      facts: [plural('f_not_sent', Math.max(1, drafts))],
      advice: p('a_send_from_story'),
      action: 'order',
    };
  }

  /* The bills told beside (or instead of) plan periods; their money counts too. */
  const loose = looseEntries(item, kind);
  const looseOwed = loose.filter(e => OUTSTANDING.includes(e.status));

  /* 1. Late money leads. The oldest late due date speaks for the order. */
  const lateDue: Array<{ due: string; n: number | null; entry: MoneyEntry | null }> = [];
  if (kind === 'invoice') {
    const entry = item.entries.find(e => OUTSTANDING.includes(e.status));
    if (entry && isLateEntry(entry, today)) lateDue.push({ due: dayOf(entry.dueDate ?? entry.date), n: null, entry: null });
  } else {
    for (const view of views) if (view.state === 'late' && view.due) lateDue.push({ due: dayOf(view.due), n: view.n, entry: null });
    for (const entry of looseOwed) {
      if (isLateEntry(entry, today)) lateDue.push({ due: dayOf(entry.dueDate ?? entry.date), n: null, entry });
    }
  }
  lateDue.sort((a, b) => a.due.localeCompare(b.due));

  if (lateDue.length > 0) {
    const oldest = lateDue[0];
    const days = Math.max(1, calendarDaysBetween(oldest.due, today));
    const facts: Phrase[] = [];
    /* Which bill is late, once there is more than one thing it could be. */
    const owedCount = views.filter(view => !isSettled(view)).length + looseOwed.length;
    if (oldest.entry) {
      if (owedCount > 1 || views.length > 0) {
        facts.push(
          oldest.entry.invoiceId
            ? plural('f_bill_late', days, { ref: oldest.entry.invoiceNumber ?? ctx.invoiceWord ?? 'Invoice' })
            : plural('f_request_late', days)
        );
      }
    } else if (oldest.n !== null && views.length > 1) {
      facts.push(plural('f_payment_late', days, { p: oldest.n }));
    }
    const unlessPaid = name ? p('a_unless_paid', { name }) : p('a_unless_paid_anon');
    let advice: Phrase = unlessPaid;
    /* The chasers chase INVOICES. A late payment request has no invoice for
       them to chase, so nothing is claimed about who is chasing it. */
    const chased = !(oldest.entry && !oldest.entry.invoiceId);

    /*
     * WHO IS CHASING IT TODAY, the same answer the `invoice_unpaid` card gives:
     * `windowForDay` over this business's `invoiceChaseOrder` windows.
     *
     *   chaser window   the next reminder's date, if one is still to go
     *   agent window    the agent is chasing it
     *   no window       before the agent starts: when it takes over.
     *                   Past the agent's stop day: it has stopped.
     *                   Switch off, or last reminder gone and no agent:
     *                   nobody is chasing it, and it is the owner's.
     *
     * Settings unknown (`reminders: null`): nothing is claimed either way.
     */
    if (r && chased) {
      const daysLate = calendarDaysBetween(oldest.due, today);
      const window = windowForDay(r.windows, daysLate);
      const agent = agentWindow(r);

      if (window?.sender.startsWith('chaser:')) {
        const next = r.overdueDays.map(d => shiftBusinessDateKey(oldest.due, d)).find(d => d > today);
        if (next) facts.push(p('f_reminder_on', { date: ctx.date(next) }));
      } else if (window?.sender.startsWith('agent:')) {
        facts.push(p('f_agent_chasing'));
      } else if (agent && agent.afterDay !== null && daysLate <= agent.afterDay) {
        facts.push(p('f_agent_on', { date: ctx.date(shiftBusinessDateKey(oldest.due, agent.afterDay + 1)) }));
      } else if (agent && agent.throughDay !== null && daysLate > agent.throughDay) {
        facts.push(p('f_agent_stopped'));
        advice = p('a_remind_from_story');
      } else if (!r.chaseOn) {
        facts.push(p('f_no_chase'));
        advice = p('a_remind_from_story');
      } else {
        facts.push(p('f_nobody_left'));
        advice = p('a_remind_from_story');
      }
    }
    return { tone: 'late', badge: plural('b_days_late', days), facts, advice, action: 'order' };
  }

  /* 2. A meeting that happened and nobody marked: the money waits on it. */
  const unanswered = views.find(view => needsAnswer(view, nowMs));
  const unansweredStart = unanswered ? meetingStart(unanswered) : null;
  if (unanswered && unansweredStart) {
    const amount = ctx.money(unanswered.period.amount, unanswered.currency);
    return {
      tone: 'answer',
      badge: p('b_answer'),
      facts: [
        p('f_needs_answer', { k: unanswered.k, date: ctx.date(unansweredStart) }),
        name ? p('f_mark_held', { amount, name }) : p('f_mark_held_anon', { amount }),
      ],
      advice: p('a_nothing_owed'),
      action: canOpenBooking ? 'booking' : 'order',
    };
  }

  const calm = (facts: Phrase[]): StoryStatus => ({ tone: 'calm', badge: p('b_on_track'), facts, advice: p('a_nothing_now'), action: 'order' });

  /* 3. A bill is out and not yet late. */
  if (kind === 'invoice') {
    const entry = item.entries.find(e => OUTSTANDING.includes(e.status));
    const due = entry?.dueDate ? dayOf(entry.dueDate) : null;
    if (!due) return calm([p('f_waiting')]);
    const n = calendarDaysBetween(today, due);
    return calm([n <= 0 ? p('f_due_today') : plural('f_due_in', n)]);
  }

  /* 3b. Several bills, or a payment request: the next one due speaks. */
  if (kind === 'bills') {
    const facts: Phrase[] = [];
    if (looseOwed.some(e => e.status === 'failed')) facts.push(p('f_failed'));
    const next = looseOwed
      .filter(e => e.dueDate)
      .sort((a, b) => dayOf(a.dueDate as string).localeCompare(dayOf(b.dueDate as string)))[0];
    if (next?.dueDate) {
      const amount = ctx.money(next.amount, next.currency);
      const days = calendarDaysBetween(today, dayOf(next.dueDate));
      facts.push(
        looseOwed.length > 1
          ? days <= 0 ? p('f_next_due_today', { amount }) : plural('f_next_due_in', days, { amount })
          : days <= 0 ? p('f_due_today') : plural('f_due_in', days)
      );
    } else if (facts.length === 0) {
      facts.push(p('f_waiting'));
    }
    return calm(facts);
  }

  /* The next dated money: a plan period, or a bill beside the plan, whichever
     falls due first. */
  const open = views.filter(view => !isSettled(view));
  const nextDated = open.find(view => view.due && (view.state === 'billed' || view.state === 'waiting'));
  const nextStray = looseOwed
    .filter(e => e.dueDate && !isLateEntry(e, today))
    .sort((a, b) => dayOf(a.dueDate as string).localeCompare(dayOf(b.dueDate as string)))[0];
  const nextMoney =
    nextStray?.dueDate && (!nextDated?.due || dayOf(nextStray.dueDate) < dayOf(nextDated.due))
      ? { due: nextStray.dueDate, amount: nextStray.amount, currency: nextStray.currency }
      : nextDated?.due
        ? { due: nextDated.due, amount: nextDated.period.amount, currency: nextDated.currency }
        : null;
  if (nextMoney) {
    const amount = ctx.money(nextMoney.amount, nextMoney.currency);
    const days = calendarDaysBetween(today, dayOf(nextMoney.due));
    return calm([days <= 0 ? p('f_next_due_today', { amount }) : plural('f_next_due_in', days, { amount })]);
  }

  const upcoming = open.find(view => !view.entry);
  if (upcoming) {
    const amount = ctx.money(upcoming.period.amount, upcoming.currency);
    const start = meetingStart(upcoming);
    return calm([
      start
        ? p('f_meeting_then', { date: ctx.date(start), amount })
        : upcoming.period.meeting
          ? p('f_meeting_undated', { amount, k: upcoming.k })
          : p('f_work_then', { amount }),
    ]);
  }

  return calm([]);
}

// ==================== ONE TONE, CLOSED AND OPEN ====================

/**
 * The order's state in one word, for the status band and anything else that
 * needs it. Decided from the same predicates as the band:
 *
 *   late     something is past due (`itemFlow(...).overdue`)
 *   answer   a meeting happened, nobody marked it, nothing is billed for it
 *   calm     money still to come, nothing late, nothing waiting on the owner
 *   done     paid in full
 *   neutral  refunded or cancelled
 */
export type StoryTone = 'late' | 'answer' | 'calm' | 'done' | 'neutral';

export function storyTone(item: MoneyItem, nowMs: number = Date.now(), today: string = todayKey()): StoryTone {
  const flow = itemFlow(item);
  if (flow.overdue > 0) return 'late';
  if (viewPeriods(item, today).some(view => needsAnswer(view, nowMs))) return 'answer';
  if (flow.outstanding > 0) return 'calm';
  /* A draft order's band is calm ("Not billed yet"), not over. */
  if (!item.bookingCancelled && classify(item) === 'draft') return 'calm';
  if (item.bookingCancelled || flow.collected <= 0) return 'neutral';
  return 'done';
}

// ==================== THE ENTRY POINT ====================

/**
 * The story of one order. Null only for an order with nothing to tell (no
 * entries, or plan periods marked paid with no money behind them); see
 * `classify` and the module header.
 */
export function buildMoneyStory(item: MoneyItem, ctx: StoryContext): MoneyStory | null {
  const today = ctx.today ?? todayKey();
  const nowMs = ctx.nowMs ?? Date.now();
  const kind = classify(item);
  if (!kind) return null;

  const views = viewPeriods(item, today);

  let steps: StoryStep[];
  switch (kind) {
    case 'invoice': {
      const entry = item.entries.find(e => OUTSTANDING.includes(e.status));
      if (!entry) return null;
      steps = invoiceSteps(item, entry, ctx, today);
      break;
    }
    case 'date_plan':
      steps = datePlanSteps(item, views, ctx, today);
      break;
    case 'meeting_plan':
      steps = meetingPlanSteps(item, views, ctx, today, nowMs);
      break;
    case 'bills':
    case 'draft':
      steps = billsSteps(item, views, ctx, today);
      break;
    default:
      steps = closedSteps(item, kind, views, ctx);
  }

  const withMeetings = views.filter(view => view.period.meeting).length;
  const count =
    kind === 'meeting_plan' && withMeetings > 0 && withMeetings === views.length
      ? plural('count_meetings', views.length)
      : plural('count_payments', item.plan && views.length > 0 ? views.length : item.entries.length);

  return {
    kind,
    count,
    figures: figuresOf(item, kind, today),
    steps,
    status: withOverpaid(statusOf(item, kind, views, ctx, today, nowMs), item, ctx),
  };
}

/**
 * Adds "The client paid {amount} more than was billed." to the status band, one
 * per currency, whatever the story's kind. Collected stays the bill, so without
 * this a client charged twice was invisible on the card (money audit
 * 2026-12-11, #1-display). Gone once the excess is refunded.
 */
function withOverpaid(status: StoryStatus, item: MoneyItem, ctx: StoryContext): StoryStatus {
  const extra = overpaidByCurrency(item).map(part => p('f_overpaid', { amount: ctx.money(part.amount, part.currency) }));
  return extra.length > 0 ? { ...status, facts: [...status.facts, ...extra] } : status;
}
