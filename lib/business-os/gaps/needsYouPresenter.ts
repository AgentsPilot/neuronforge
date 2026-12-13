/**
 * A gap item, turned into the four bands of `NeedsYouItemCard`.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE ONE PLACE THAT KNOWS WHAT A GAP TYPE CAN SAY.
 *
 * The card is presentational and the gap definitions are queries; this is the
 * seam between them. It exists because the alternative — twenty `gap.id ===`
 * branches inside a 3,900-line component — is how that component came to render
 * the same row two different ways in two different places.
 *
 * ── WHAT IT WILL NOT DO ─────────────────────────────────────────────────────
 *
 * It never invents a fact. The signed-off design shows five facts and an
 * agent's opinion, and for most gap types that data DOES NOT EXIST: the agent
 * fields (`refundRecommendation`, `refundReasoning`) and the money fields
 * (`paidAmount`, `refundableAmount`, `paidMethod`, `servicePrice`) are written
 * by the refund path alone. A `quote_unsent` item carries a name, a note, a
 * subject, a date and an amount, and that is all it carries.
 *
 * So each type below lists the facts it genuinely has, and a band with nothing
 * behind it is omitted rather than filled with a guess or shown empty. Filling
 * the gaps means extending each type's `find()` in `definitions.ts`, which is
 * real work per type and is tracked as such — not something a presenter can
 * paper over.
 *
 * @module lib/business-os/gaps/needsYouPresenter
 */

import type { GapId, HeldItemFacts } from './types';
/* Pure: names a sender the way the advisor card and the team card do. */
import { senderLabelKey } from '@/lib/business-os/jobs/whoHandles';
import { MIN_PAID_INVOICES } from '@/lib/business-os/jobs/sendChecks';

/** Inline stroke paths, so no icon font and no emoji. */
export const CARD_ICON = {
  undo: 'M3 12a9 9 0 1 0 3-6.7M3 4v5h5',
  clock: 'M12 12l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',
  doc: 'M6 3h8l4 4v14H6zM14 3v4h4',
  mail: 'M3 6h18v12H3zM3 7l9 6 9-6',
  calendar: 'M4 6h16v15H4zM8 3v5M16 3v5M4 11h16',
  cash: 'M2 7h20v10H2zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  send: 'M4 12l16-8-6 16-3-6-7-2z',
} as const;

/**
 * What the agent concluded, in the owner's words.
 *
 * Keyed by `refund_requests.recommendation`. These read as a verdict because
 * that is what the band above them is headed; the reasoning underneath carries
 * the why.
 */
const REFUND_VERDICT: Record<string, [string, string]> = {
  refund_full: ['gaps.card.verdict.refund_full', 'Returning all of it is the ordinary answer here.'],
  refund_partial: ['gaps.card.verdict.refund_partial', 'Returning part of it is the ordinary answer here.'],
  decline: ['gaps.card.verdict.refund_decline', 'There are grounds to say no to this one.'],
  needs_owner: ['gaps.card.verdict.needs_owner', 'It could not decide this one, so it needs you.'],
};

/**
 * Gaps whose `entityId` IS a `scheduling_bookings` id.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Some definitions set `bookingId`; the booking-centric ones put the booking in
 * `entityId` instead, because that is what their action posts to. Elsewhere
 * `entityId` is an invoice or a proposal, and sending one as `&booking=`
 * expands nothing, which looks exactly like sending no id.
 *
 * Owned HERE so the presenter (which decides whether "Open the booking" is
 * offered at all) and the card (which decides where it goes) read one list.
 * Two copies drifted: `quote_unwritten`, `meeting_auto_completed` and
 * `intake_outstanding` all carry a booking in `entityId` (each reads it from
 * `scheduling_bookings` in definitions.ts) and were missing from the card's
 * copy, so their "Open the booking" landed on the client instead.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export const ENTITY_IS_A_BOOKING: ReadonlySet<string> = new Set<string>([
  'meeting_unmarked',
  'booking_refunded',
  'meeting_upcoming',
  'quote_unwritten',
  'meeting_auto_completed',
  'intake_outstanding',
]);

/**
 * The booking a gap row is about, or null when it names none.
 *
 * A row about ONE MEETING (`meetingId`) opens that meeting: the drawer's focus
 * matches a meeting id on any card (`holdsFocus`), so the session or make-up
 * asked about is the one that opens, not the booking's first hour (ClickUp
 * 1gaepaw0wjg). Only where the gap's entity is a booking or a booking is named:
 * a meeting id is never a reason to offer the link on its own.
 */
export function bookingIdToOpen(
  gapId: string,
  item: { bookingId?: string | null; entityId?: string | null; meetingId?: string | null }
): string | null {
  const booking = item.bookingId || (ENTITY_IS_A_BOOKING.has(gapId) ? item.entityId || null : null);
  return booking ? item.meetingId || booking : null;
}

/**
 * May the card answer this row's meeting with the BOOKING routes
 * (`…/complete`, `…/no-show`)?
 *
 * Yes for a row that names no meeting (a legacy booking, where the booking IS
 * the appointment) and for one whose meeting the server judged to be the
 * booking's own single appointment (`answersThroughBooking`). No for a package
 * session or a make-up off the booking's hour: the booking route would close
 * the package, silence its later sessions, or move the make-up back to the
 * booking's hour (SA B1, ClickUp 1gaepaw0wjg). Those rows open the drawer on
 * the meeting instead (`mark_meeting`), where a session has its own route.
 */
export function bookingLevelAnswerFits(item: {
  meetingId?: string | null;
  answersThroughBooking?: boolean | null;
}): boolean {
  return !item.meetingId || item.answersThroughBooking === true;
}

/** Where a card's second link goes. The first is always the client. */
export type CardTarget = 'client' | 'booking' | 'thread' | 'invoice' | 'quote' | 'plan' | 'payment';

export interface PresentedSecondary {
  label: string;
  /* `action` is the no-panel kind `NeedsYouItemCard` already has: the press
     opens a real dialog. The refund branch used it before this union said so. */
  kind: 'amount' | 'date' | 'message' | 'confirm' | 'action';
  note: string;
  draft?: string;
  commit: string;
  /** The row action this stands for, so the host wires it to the real call. */
  action: string;
}

export interface PresentedCard {
  kind: string;
  how: string;
  iconPath: string;
  figure: string;
  figureOf: string;
  words?: string;
  why?: string;
  primaryLabel: string;
  /** The row action the primary stands for. */
  primaryAction: string;
  secondaries: PresentedSecondary[];
  secondLink?: { label: string; target: CardTarget };
  factsTitle: string;
  facts: Array<{ label: string; value: string; note?: string }>;
  story?: string;
  verdict?: string;
  because?: string;
  reply?: { title: string; draft: string; hint: string };
  /**
   * The one next step, as a sentence, shown under the figure. Guided-steps
   * style: what happened and what to do now. Absent on cards that do not set
   * it, which render exactly as before.
   */
  nextStep?: string;
  nothingToSend?: string;
  /**
   * One standing line, shown with a robot, saying an agent can take this kind
   * of work over. Unconditional where it is set — the owner asked for it on
   * every card of that kind, not only once the chaser has given up, so they
   * learn the capability exists before they need it.
   *
   * It is a statement, never an offer: the card has no press for it.
   */
  agentHint?: string;
}

/**
 * The fields this presenter reads. A subset of `GapItem`, named here so a
 * change to the gap shape fails at this boundary rather than inside the card.
 */
export interface PresentableItem {
  name: string;
  note?: string | null;
  noteKey?: string | null;
  contextKey?: string | null;
  subject?: string | null;
  quote?: string | null;
  since: string;
  eventAt?: string | null;
  value?: number | null;
  currency?: string | null;
  contactEmail?: string | null;
  /* Refund-path only. See the module note. */
  refundRecommendation?: string | null;
  refundReasoning?: string | null;
  refundClientDraft?: string | null;
  refundRecommendedAmount?: number | null;
  refundableAmount?: number | null;
  refundChosenInvoice?: string | null;
  refundChosenAmount?: number | null;
  refundChosenPaidAt?: string | null;
  refundChosenMethod?: string | null;
  refundPaymentsCount?: number | null;
  paidAmount?: number | null;
  paidAt?: string | null;
  paidMethod?: string | null;
  bookingOutcomeKey?: string | null;
  bookingWhen?: string | null;
  bookedAt?: string | null;
  servicePrice?: number | null;
  serviceMinutes?: number | null;
  sessionNumber?: number | null;
  autoHeld?: boolean | null;
  planLive?: boolean | null;
  chaserDone?: boolean | null;
  agentStoppedAfterDays?: number | null;
  overdueDays?: number | null;
  /* Invoice-path only. See `GapItem.invoiceNumber`. */
  invoiceNumber?: string | null;
  raisedAt?: string | null;
  paymentTerms?: string | null;
  remindersSent?: number | null;
  reminderDates?: string[] | null;
  ownerReminders?: number | null;
  lastOwnerReminderAt?: string | null;
  nextReminderAt?: string | null;
  chaseDays?: number[] | null;
  offerAgent?: string | null;
  openThreads?: number | null;
  answeredAt?: string | null;
  /* Read by the eighteen mockup-built types. All already on `GapItem`. */
  handledBy?: 'chaser' | 'agent' | null;
  entityId?: string | null;
  /** Read only to decide whether "Open the booking" can be offered. */
  bookingId?: string | null;
  /** The meeting a row is about, where it is one. See `GapItem.meetingId`. */
  meetingId?: string | null;
  /** See `GapItem.answersThroughBooking` and `bookingLevelAnswerFits`. */
  answersThroughBooking?: boolean | null;
  staleFrom?: string | null;
  via?: string | null;
  viaProvider?: string | null;
  threadId?: string | null;
  /** The agent's draft on a mail row. Read only to decide whether the reply
      band may call what it holds "a suggested start". */
  draftBody?: string | null;
  /** A `reply_drafted` row: the agent answered rather than handing it over. */
  agentDrafted?: boolean | null;
  /** The client's whole message, verbatim (`GapItem.clientMessage`). */
  clientMessage?: string | null;
  /** When the agent drafted a reply or handed the message over. */
  agentActedAt?: string | null;
  concerns?: Array<{ key: string; count: number; of?: number }> | null;
  /* Pass 2: read after the row exists, by `itemEnrichment.ts`. Each one is
     absent where it could not be read, and the fact it feeds is then omitted. */
  paidCurrency?: string | null;
  clientPaidTotal?: number | null;
  clientPaidCurrency?: string | null;
  clientPaidJobs?: number | null;
  lastPaymentAmount?: number | null;
  lastPaymentAt?: string | null;
  lastPaymentCurrency?: string | null;
  workDoneAt?: string | null;
  heldAt?: string | null;
  validUntil?: string | null;
  viewedAt?: string | null;
  sentAt?: string | null;
  chaseDates?: string[] | null;
  extendedFrom?: string | null;
  lastQuoteStatus?: string | null;
  lastQuoteTotal?: number | null;
  lastQuoteCurrency?: string | null;
  lastQuoteAt?: string | null;
  reminderDayBeforeSent?: boolean | null;
  reminderHoursBeforeSent?: boolean | null;
  intakeSentAt?: string | null;
  intakeRemindedAt?: string | null;
  intakeReturnedAt?: string | null;
  refundedAmount?: number | null;
  refundedAt?: string | null;
  refundReasonKey?: string | null;
  cancelReasonKey?: string | null;
  cancelNote?: string | null;
  heldFirst?: boolean | null;
  waitingOn?: Array<'quote' | 'billing'> | null;
  invoiceRaised?: boolean | null;
  invoiceStatus?: string | null;
  planTotal?: number | null;
  planStages?: number | null;
  stageNumber?: number | null;
  priorStages?: Array<{ number: number; status: string; amount: number; at?: string }> | null;
  cardOnFile?: boolean | null;
  openMoney?: number | null;
  openMoneyCurrency?: string | null;
  openInvoiceNumber?: string | null;
  openInvoiceDueDate?: string | null;
  serviceInterest?: string | null;
  enquiryMessage?: string | null;
  clientRefunds?: number | null;
  clientCancellations?: number | null;
  lastCancellationAt?: string | null;
  clientUpcoming?: number | null;
  upcomingDates?: string[] | null;
  /** `held_for_approval` only (slice 7): the held send, from its decision row. */
  held?: HeldItemFacts | null;
}

export interface PresentDeps {
  t: (key: string) => string;
  /** The card's own formatter, so one card states money one way. */
  money: (amount: number, currency?: string | null) => string;
  /** A date in the business's own clock. */
  day: (iso?: string | null) => string;
  /** "4 days", "17 hours": the span in words. See `ageInWords`. */
  ago: (iso?: string | null) => string;
  /** The hour, "10:00", in the business's own clock. Optional: without it the
      card states dates alone. */
  time?: (iso: string) => string;
  /** The day with its weekday, "Tuesday 24 Nov", for a session in the past. */
  longDay?: (iso: string) => string;
}

/**
 * How long ago, as words: "5 days", "17 hours", "1 day", or "just now".
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The card used `waitedFor`, the list row's clock, which is deliberately terse
 * ("5d", "17h") because a row has no width. On the card it sat inside
 * sentences, "the hour passed 5d ago", which no owner would write. Keyed, so
 * each language says its own plural.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function ageInWords(iso: string, t: (key: string) => string): string {
  const say = sayWith(t);
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  if (minutes < 60) return say('gaps.just_now', 'just now');
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return hours === 1
      ? say('gaps.card.span.hour', '1 hour')
      : say('gaps.card.span.hours', '{n} hours').replace('{n}', String(hours));
  }
  const days = Math.floor(hours / 24);
  return days === 1
    ? say('gaps.card.span.day', '1 day')
    : say('gaps.card.span.days', '{n} days').replace('{n}', String(days));
}

/** "Tal" from "Tal Omer". Falls back to the whole string. */
function firstNameOf(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

/**
 * Whole days left until a deadline, counting the deadline day itself as open.
 *
 * `valid_until` is a calendar date, good to the end of that day, so a quote
 * valid until the 4th has two days left on the 2nd. Never negative: a quote
 * past its date is `quote_expired`, not this.
 */
function daysUntil(dateOrIso: string): number {
  const end = /^\d{4}-\d{2}-\d{2}$/.test(dateOrIso)
    ? new Date(`${dateOrIso}T23:59:59`)
    : new Date(dateOrIso);
  return Math.max(0, Math.floor((end.getTime() - Date.now()) / 86400000));
}

/** English fallbacks for the concern labels on `client_needs_a_word`. */
const CONCERN_LABEL: Record<string, string> = {
  attendance: 'Attendance',
  lateness: 'Paying',
  drift: 'Against their record',
  persistence: 'How long',
};

/**
 * "<something> <age> ago", as ONE template.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Seventeen branches wrote `${say(…)} ${waiting} ago`, and that trailing word
 * is English prose with no key — so a Hebrew card read "הגיע מועד התשלום 5 ימים
 * ago". Caught by rendering every card through the Hebrew dictionary rather
 * than by counting keys, which it passed.
 *
 * It also cannot be fixed by translating "ago" on its own: Hebrew puts the word
 * BEFORE the span ("לפני 5 ימים") and Spanish after ("hace 5 días" is itself
 * before). Only a template with both slots lets each language put them where
 * they belong, which is the same reason `asked {age} ago` was already one.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function whenAgo(what: string, age: string, say: (k: string, f: string) => string): string {
  /* "arrived just now ago": the age already says when, so it takes no "ago".
     A template of its own rather than a dropped word, for the same reason as
     above: each language places "just now" itself. */
  if (age && age === say('gaps.just_now', 'just now')) {
    return say('gaps.card.what_just_now', '{what} just now').replace('{what}', what);
  }
  return say('gaps.card.what_ago', '{what} {age} ago')
    .replace('{what}', what)
    .replace('{age}', age);
}

/** Money, or a dash where the figure genuinely is not known. */
function cash(item: PresentableItem, deps: PresentDeps, amount?: number | null): string {
  const n = typeof amount === 'number' ? amount : item.value;
  return typeof n === 'number' ? deps.money(n, item.currency) : '—';
}

/**
 * Payment terms, as a person would say them.
 *
 * `payment_invoices.payment_terms` is free text and live rows hold all three
 * shapes: a code (`receipt`, `net30`), a sentence someone typed ("Due on
 * service date"), and nothing at all. Printing a code raw puts "net30" on a
 * card for a non-technical owner; rewriting a sentence someone wrote
 * themselves would be worse, so anything unrecognised is passed through
 * untouched.
 */
function termsInWords(raw: string, say: (key: string, fallback: string) => string): string {
  const code = raw.trim().toLowerCase();
  if (code === 'receipt' || code === 'due_on_receipt' || code === 'net0') {
    return say('gaps.card.terms.receipt', 'due on receipt');
  }
  const net = /^net[\s_-]?(\d{1,3})$/.exec(code);
  if (net) {
    return say('gaps.card.terms.net', 'due in {n} days').replace('{n}', net[1]);
  }
  return raw.trim();
}

/**
 * The facts every money-bearing card can show, because these four fields are
 * populated wherever a value is.
 */
function moneyFacts(item: PresentableItem, deps: PresentDeps) {
  /*
   * KEYED, LIKE EVERYTHING ELSE ON THE CARD.
   *
   * These five labels were written as plain English and appear on nearly
   * every one of the twenty types, so a Hebrew owner saw "Service", "Your
   * diary" and "What you were paid" on every card no matter how much of the
   * rest was translated. Reported from a Hebrew account: "all of them look
   * different and has no translations".
   */
  const say = sayWith(deps.t);
  const facts: PresentedCard['facts'] = [];
  if (item.subject) facts.push({ label: say('gaps.card.fact.service', 'Service'), value: item.subject });
  if (typeof item.servicePrice === 'number') {
    facts.push({
      label: say('gaps.card.fact.service_price', 'Service price'),
      value: deps.money(item.servicePrice, item.currency),
    });
  }
  if (typeof item.paidAmount === 'number') {
    facts.push({
      label: say('gaps.card.fact.you_were_paid', 'What you were paid'),
      value: deps.money(item.paidAmount, item.currency),
      /* The method in the reader's language, via the refund card's own keys;
         a raw "by card" in English sat inside Hebrew facts. */
      note: (() => {
        const key = item.paidMethod ? `gaps.refund.paid_by.${item.paidMethod}` : '';
        const method = key && deps.t(key) !== key ? deps.t(key) : '';
        const when = item.paidAt ? deps.day(item.paidAt) : '';
        const parts = [method, when].filter(Boolean);
        return parts.length > 0 ? `· ${parts.join(' · ')}` : undefined;
      })(),
    });
  }
  if (item.bookingWhen) {
    facts.push({
      label: say('gaps.card.fact.the_session', 'The session'),
      value: deps.day(item.bookingWhen),
    });
  }
  if (item.bookingOutcomeKey) {
    facts.push({
      label: say('gaps.card.fact.your_diary', 'Your diary'),
      value: deps.t(item.bookingOutcomeKey),
    });
  }
  return facts;
}

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * ALL TWENTY, IN THE FAMILIES `definitions.ts` GROUPS THEM BY.
 *
 * Each entry says what the card calls itself, what its figure is a figure OF,
 * which answers it offers, and which of its facts actually exist. Where a type
 * has no agent and no composer, it says so in `nothingToSend` rather than
 * rendering an empty band.
 * ─────────────────────────────────────────────────────────────────────────────
 */
/**
 * A phrase, with a usable English fallback until the dictionaries catch up.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * `t(key) || 'fallback'` DOES NOT WORK IN THIS APP, and reads as though it does.
 *
 * `LanguageContext.t` ends with `|| key`: a missing key comes back as the KEY,
 * which is a non-empty string, so the `||` never fires and the card renders
 * `gaps.card.kind.refund_requested` at a business owner. This presenter alone
 * introduced 149 keys that do not exist yet, so the idiom would have put a
 * dotted string in almost every slot on the card.
 *
 * `RefundGapBlock` already guards the same way round — `t(k) !== k` before it
 * prints a payment method — so this is the house idiom, written once.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function sayWith(t: (key: string) => string) {
  return (key: string, fallback: string): string => {
    const value = t(key);
    return value === key ? fallback : value;
  };
}

/**
 * What this card's figure MEANS, as a fact label.
 *
 * `value` is one field carrying five different facts — owed, quoted, to bill,
 * asked for, held — and labelling every one "held" states a balance that is
 * not that number. `NeedsYouCard` has the same table for its one-line rows;
 * this is the same reading, written as a label rather than a suffix.
 */
const AMOUNT_MEANS: Partial<Record<GapId, [string, string]>> = {
  invoice_unpaid: ['gaps.card.fact.owed', 'Owed'],
  invoice_unsent: ['gaps.card.fact.owed', 'Owed'],
  booking_unbilled: ['gaps.card.fact.to_bill', 'To bill'],
  stage_awaiting_completion: ['gaps.card.fact.to_bill', 'To bill'],
  quote_unwritten: ['gaps.card.fact.quoted', 'The quote'],
  quote_unsent: ['gaps.card.fact.quoted', 'The quote'],
  quote_awaiting_client: ['gaps.card.fact.quoted', 'The quote'],
  quote_deadline_unanswered: ['gaps.card.fact.quoted', 'The quote'],
  quote_expired: ['gaps.card.fact.quoted', 'The quote'],
  refund_requested: ['gaps.card.fact.asked_for', 'They asked for'],
};

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * THE FACT FLOOR: NO CARD OPENS ONTO AN EMPTY BAND.
 *
 * Reported from a live account: "only the refund card shows all the details,
 * we are missing it for the invoices". True, and it was not a layout fault.
 * `moneyFacts` reads `servicePrice`, `paidAmount`, `bookingWhen` and the diary
 * — fields the BOOKING-shaped gaps carry. An invoice gap's `find()` selects
 * eight columns and none of those are among them, so the helper returned an
 * empty array and the card drew a heading with nothing under it.
 *
 * This is the floor, not the ceiling: it states what EVERY item carries, so a
 * thin gap type still opens onto real facts while its query is extended. The
 * fix for the missing service price and the missing invoice number is in
 * `definitions.ts` — more columns per type — and that is per-type work.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function baseFacts(
  gapId: GapId,
  item: PresentableItem,
  deps: PresentDeps
): PresentedCard['facts'] {
  const say = sayWith(deps.t);
  const facts: PresentedCard['facts'] = [];

  if (item.subject) {
    facts.push({ label: say('gaps.card.fact.about', 'What it is for'), value: item.subject });
  }

  if (typeof item.value === 'number') {
    const [key, fallback] = AMOUNT_MEANS[gapId] ?? ['gaps.card.fact.held', 'Held by you'];
    facts.push({ label: say(key, fallback), value: deps.money(item.value, item.currency) });
  }

  /* The clock on the task itself. `since` is what every definition sets as the
     moment that started it — a due date on an invoice, a send date on a quote
     — and the card's own `how` line says the same in words. */
  if (item.since) {
    facts.push({
      label: say('gaps.card.fact.since', 'Waiting since'),
      value: deps.day(item.since),
      /* The same template as the strip — see `whenAgo`. A bare "ago" cannot
         be placed correctly by a language that puts it first. */
      note: `· ${
        deps.ago(item.since) === say('gaps.just_now', 'just now')
          ? deps.ago(item.since)
          : say('gaps.card.ago_note', '{age} ago').replace('{age}', deps.ago(item.since))
      }`,
    });
  }

  /* The date the thing itself happened, where that is not when it started
     waiting — the day a quote lapsed, the day a session was booked. */
  if (item.eventAt && item.eventAt !== item.since) {
    facts.push({ label: say('gaps.card.fact.dated', 'Dated'), value: deps.day(item.eventAt) });
  }

  /* The definition's own sentence about this row, which several types set and
     only a few of the branches above print. */
  const context = item.contextKey ? deps.t(item.contextKey) : null;
  const words = context && context !== item.contextKey ? context : item.noteKey
    ? (deps.t(item.noteKey) !== item.noteKey ? deps.t(item.noteKey) : null)
    : item.note ?? null;
  if (words) {
    facts.push({ label: say('gaps.card.fact.what', 'What happened'), value: words });
  }

  return facts;
}

export function presentGap(
  gapId: GapId,
  item: PresentableItem,
  deps: PresentDeps
): PresentedCard {
  const card = describeGap(gapId, item, deps);
  const say = sayWith(deps.t);

  /*
   * "Open the booking" only where there IS a booking to open. Without one the
   * host fell back to the client's drawer, so the link said booking and showed
   * the client (an `invoice_unsent` with no `booking_id`, for one). The client
   * already has its own link on every card, so dropping this loses nothing.
   */
  const secondLink =
    card.secondLink?.target === 'booking' && !bookingIdToOpen(gapId, item)
      ? undefined
      : card.secondLink;

  return {
    ...card,
    secondLink,
    /* See `baseFacts`. A heading with nothing under it is the bug being fixed. */
    facts: card.facts.length > 0 ? card.facts : baseFacts(gapId, item, deps),
    /*
     * AND THE REPLY BAND SAYS WHY IT IS EMPTY.
     *
     * The host decides whether there is a composer — a conversation to answer
     * into, or a reply the agent drafted. Four of the twenty branches set
     * `nothingToSend` for the case where there is neither; the rest left the
     * band blank, which reads as a composer that failed to load.
     */
    nothingToSend:
      card.nothingToSend ??
      say(
        'gaps.card.no_thread',
        'There is no conversation to answer here. Open the client to write to them.'
      ),
  };
}

function describeGap(
  gapId: GapId,
  item: PresentableItem,
  deps: PresentDeps
): PresentedCard {
  const { t, day, ago } = deps;
  const say = sayWith(t);
  const waiting = ago(item.since);
  const who = item.name;

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * SHARED PIECES FOR THE EIGHTEEN TYPES BUILT TO THE SIGNED-OFF MOCKUP.
   *
   * `refund_requested` and `invoice_unpaid` were built first and read none of
   * these; everything below is for the rest. Each one only states what the
   * item carries, so a missing field drops its clause rather than printing a
   * dash or a guess.
   * ───────────────────────────────────────────────────────────────────────────
   */
  /* The hour, in the business's clock. Optional in `PresentDeps`, so a host
     that does not pass it gets dates alone rather than a wrong time. */
  const time = (iso?: string | null): string => (iso && deps.time ? deps.time(iso) : '');
  const when = (iso?: string | null): string =>
    iso ? [day(iso), time(iso)].filter(Boolean).join(', ') : '';
  /* "Tuesday 24 Nov, 11:00": the form the owner recognises a past session by. */
  const longWhen = (iso?: string | null): string =>
    iso
      ? [deps.longDay ? deps.longDay(iso) : day(iso), time(iso)].filter(Boolean).join(', ')
      : '';
  /* "Your reply to Tal", not "Your reply to Tal Omer". See `firstNameOf`. */
  const first = firstNameOf(who);
  const decisionOnly = say(
    'gaps.card.decision_only',
    'This card asks you to decide something rather than to write to anybody. Whichever button you press records the answer and clears it.'
  );
  /*
   * THE SERVICE, from `note`.
   *
   * `moneyFacts` reads `subject`, which these types never set: the service or
   * quote name is in `note`. So the fact the mockup leads every card with was
   * missing on all of them and the card fell through to the floor facts.
   */
  const serviceFact = (withValue: boolean): PresentedCard['facts'] =>
    item.note
      ? [
          {
            label: say('gaps.card.fact.service', 'Service'),
            value: item.note,
            note: withValue && typeof item.value === 'number' ? `· ${cash(item, deps)}` : undefined,
          },
        ]
      : [];
  const contextLine =
    item.contextKey && t(item.contextKey) !== item.contextKey ? t(item.contextKey) : undefined;
  /* Today or tomorrow, read off the same formatter as every other date on the
     card, so it is the business's day and not the browser's. */
  const relativeDay = (iso: string): 'today' | 'tomorrow' | null => {
    const target = day(iso);
    if (!target) return null;
    if (target === day(new Date().toISOString())) return 'today';
    if (target === day(new Date(Date.now() + 86400000).toISOString())) return 'tomorrow';
    return null;
  };
  /* "{age} ago", except where the age already says when: "just now ago". */
  const agoNote = (age: string): string =>
    age === say('gaps.just_now', 'just now')
      ? age
      : say('gaps.card.ago_note', '{age} ago').replace('{age}', age);
  const daysInWords = (n: number): string =>
    n === 1
      ? say('gaps.card.span.day', '1 day')
      : say('gaps.card.span.days', '{n} days').replace('{n}', String(n));
  /* How long a session ran: whole hours where it is whole hours. */
  const lengthInWords = (minutes: number): string =>
    minutes % 60 === 0
      ? minutes === 60
        ? say('gaps.card.span.hour', '1 hour')
        : say('gaps.card.span.hours', '{n} hours').replace('{n}', String(minutes / 60))
      : say('gaps.card.span.minutes', '{n} minutes').replace('{n}', String(minutes));

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * PASS 2 PIECES: the facts read after the row exists.
   *
   * Every one returns nothing when its field is absent, so a card whose
   * enrichment failed renders exactly as it did after pass 1.
   * ───────────────────────────────────────────────────────────────────────────
   */
  /*
   * ── MONEY AND DATES IN ONE LINE, IN A RIGHT-TO-LEFT LANGUAGE ──────────────
   *
   * `isolate` wraps a token in U+2068 FIRST STRONG ISOLATE and U+2069 POP
   * DIRECTIONAL ISOLATE, so the Unicode bidi algorithm resolves it on its own
   * and never merges it with whatever sits beside it.
   *
   * Without it, a fact built as "{money}, {date}" is ONE bidi run: the Latin
   * currency code makes "74.99 ILS" strongly left-to-right, the leading digit
   * of "7 בנוב׳" is weak, and the two get reordered into each other. A Hebrew
   * owner read "· 7 74.99 ILS בנוב׳" on a stage that was billed for ₪74.99 on
   * 7 November — the day had jumped across the amount. Reported from a phone,
   * where the narrow column makes it unmissable, but the fault is the string
   * and not the width.
   *
   * The characters are invisible and carry no width, so a value is unchanged
   * for a reader and for `toContain`; only the ORDER it is drawn in changes.
   * Applied at the two places a figure is joined to something in the owner's
   * own language, rather than inside `deps.money`, so a figure standing alone
   * stays a plain string.
   * ──────────────────────────────────────────────────────────────────────────
   */
  const isolate = (text: string): string => (text ? `⁨${text}⁩` : text);
  /* Money in a named currency, falling back to the item's own. */
  const moneyIn = (amount: number, currency?: string | null): string =>
    deps.money(amount, currency ?? item.currency);
  /* "by card", or nothing where the method has no words in this language. */
  const paidBy = (method?: string | null): string => {
    if (!method) return '';
    const key = `gaps.refund.paid_by.${method}`;
    return t(key) !== key ? t(key) : '';
  };
  /* One step of a timeline: a template with `{date}`, filled. */
  const step = (key: string, fallback: string, iso?: string | null): string | null =>
    iso ? say(key, fallback).replace('{date}', day(iso)) : null;
  /* The timeline, first letter raised, or nothing if fewer than two steps. */
  const storyOf = (...steps: Array<string | null | undefined | false>): string | undefined => {
    const kept = steps.filter((s): s is string => typeof s === 'string' && s.length > 0);
    if (kept.length < 2) return undefined;
    const line = kept.join(' → ');
    return line.charAt(0).toUpperCase() + line.slice(1);
  };
  /* The paid fact shared by the diary cards: amount, how, and when. */
  const paidFact = (label: [string, string] = ['gaps.card.fact.paid', 'Paid']) =>
    typeof item.paidAmount === 'number' && item.paidAmount > 0
      ? [
          {
            label: say(label[0], label[1]),
            value: [moneyIn(item.paidAmount, item.paidCurrency), paidBy(item.paidMethod)]
              .filter(Boolean)
              .join(' '),
            note: item.paidAt ? `· ${day(item.paidAt)}` : undefined,
          },
        ]
      : [];
  /* "Their last payment" and "They have paid you", each only where read. */
  const clientPaidFact = (key: string, fallback: string) =>
    typeof item.clientPaidTotal === 'number' && item.clientPaidTotal > 0
      ? [
          {
            label: say(key, fallback),
            value: moneyIn(item.clientPaidTotal, item.clientPaidCurrency),
            note:
              typeof item.clientPaidJobs === 'number' && item.clientPaidJobs > 0
                ? item.clientPaidJobs === 1
                  ? say('gaps.card.fact.on_one_job', '· on 1 job')
                  : say('gaps.card.fact.across_jobs', '· across {n} jobs').replace(
                      '{n}',
                      String(item.clientPaidJobs)
                    )
                : undefined,
          },
        ]
      : [];
  /* A quote's status, as a word: `accepted`, `declined`, `ran out`. */
  const quoteStatusWord = (status: string): string =>
    say(`gaps.card.quote_status.${status}`, status);
  const lastQuoteFact = () =>
    item.lastQuoteStatus
      ? [
          {
            label: say('gaps.card.fact.last_quote', 'Their last quote'),
            value: quoteStatusWord(item.lastQuoteStatus),
            note:
              [
                typeof item.lastQuoteTotal === 'number'
                  ? moneyIn(item.lastQuoteTotal, item.lastQuoteCurrency)
                  : '',
                item.lastQuoteAt ? day(item.lastQuoteAt) : '',
              ]
                .filter(Boolean)
                .join(', ') || undefined,
          },
        ]
      : [];
  /* `· {note}` with the dot, for notes built from a value. */
  const dot = (text?: string | null): string | undefined => (text ? `· ${text}` : undefined);
  /* How many chases, in words, and the line of dates. */
  const chasedFact = () => {
    if (!Array.isArray(item.chaseDates)) return [];
    const n = item.chaseDates.length;
    return [
      {
        label: say('gaps.card.fact.chased', 'Chased'),
        value:
          n === 0
            ? say('gaps.card.not_yet', 'not yet')
            : n === 1
              ? say('gaps.card.once', 'once')
              : say('gaps.card.n_times', '{n} times').replace('{n}', String(n)),
        note:
          n === 0
            ? say('gaps.card.fact.no_reminder', '· no reminder sent')
            : dot(item.chaseDates.map(iso => day(iso)).join(', ')),
      },
    ];
  };
  const lastChase =
    Array.isArray(item.chaseDates) && item.chaseDates.length > 0
      ? item.chaseDates[item.chaseDates.length - 1]
      : null;
  /*
   * Chased inside the last seven days: one quote reminder a week is the rule
   * `sendQuoteReminder` enforces, so the card withholds "Chase it" and says
   * here when the next one can go instead.
   */
  const nextChaseAt =
    lastChase && Date.now() - new Date(lastChase).getTime() < 7 * 86400000
      ? new Date(new Date(lastChase).getTime() + 7 * 86400000).toISOString()
      : null;
  const chaseWaitLine = nextChaseAt
    ? say('gaps.card.why.chase_wait', 'Reminded on {last}. The next reminder can go on {next}.')
        .replace('{last}', day(lastChase as string))
        .replace('{next}', day(nextChaseAt))
    : undefined;
  /* A quote's valid-until date has gone by. */
  const validPast = item.validUntil
    ? (/^\d{4}-\d{2}-\d{2}$/.test(item.validUntil)
        ? new Date(`${item.validUntil}T23:59:59`)
        : new Date(item.validUntil)
      ).getTime() < Date.now()
    : false;

  switch (gapId) {
    /* ── Refunds ──────────────────────────────────────────────────────── */
    case 'refund_requested': {
      /* The one type with a full set: an agent ran, and the money fields are
         written by the refund path. */
      const ceiling = item.refundChosenAmount ?? item.refundableAmount;
      const facts = moneyFacts(item, deps);
      if (item.refundChosenInvoice) {
        facts.push({
          label: say('gaps.card.fact.this_payment', 'This payment'),
          value: cash(item, deps, item.refundChosenAmount),
          note: `· ${item.refundChosenInvoice}${item.refundChosenMethod ? ` · ${item.refundChosenMethod}` : ''} · ${day(item.refundChosenPaidAt)}`,
        });
      }
      if (typeof ceiling === 'number') {
        facts.push({
          label: say('gaps.card.fact.refundable_here', 'Refundable here'),
          value: deps.money(ceiling, item.currency),
          note:
            typeof item.refundableAmount === 'number' && item.refundableAmount !== ceiling
              ? say('gaps.card.on_the_booking', '· {amount} on the booking').replace(
                  '{amount}',
                  deps.money(item.refundableAmount, item.currency)
                )
              : undefined,
        });
      }

      return {
        kind: say('gaps.card.kind.refund_requested', 'Refund asked for'),
        /*
         * NOT `gaps.refund.asked_in`. Its value is the TEMPLATE "Asked in
         * {where}", so reusing it printed the placeholder raw and then added a
         * second "ago" of its own: "Asked in {where} 3h ago ago". A key that
         * already carries slots cannot be concatenated onto.
         */
        how: say('gaps.card.asked_ago', 'asked {age} ago').replace('{age}', waiting),
        iconPath: CARD_ICON.undo,
        figure: cash(item, deps),
        /*
         * THE CHARGE, ON THE LINE THAT IS ALWAYS VISIBLE.
         *
         * Reported when the card was folded: "the user do not really know
         * which request is that, which invoice or payment". It was in the
         * facts, which are band 3, so folding the card took away the one fact
         * that says WHICH money this is about. A card at rest has to name its
         * subject, and for a refund the subject is a specific payment.
         */
        /* TEMPLATES, not concatenation: Hebrew and Spanish put the figure,
           the document and the name in a different order from English, and a
           joined string cannot be reordered by a translator. */
        figureOf: item.refundChosenInvoice
          ? say('gaps.card.of_on_paid_by', 'of the {amount} on {invoice}, paid by {who}')
              .replace('{amount}', cash(item, deps, item.refundChosenAmount ?? item.paidAmount))
              .replace('{invoice}', item.refundChosenInvoice)
              .replace('{who}', who)
          : say('gaps.card.of_paid_you', 'of the {amount} {who} has paid you')
              .replace('{amount}', cash(item, deps, item.paidAmount))
              .replace('{who}', who),
        /* `quote`, not `note`: the refund gap puts the client's own sentence
           there (`quote: str(r.note)…` in definitions.ts) and leaves `note`
           unset, so reading `note` showed nothing at all. */
        words: item.quote ?? undefined,
        why: item.noteKey ? `${say('gaps.card.they_chose', 'They chose')} ${t(item.noteKey)}` : undefined,
        /*
         * A TEMPLATE, FILLED — not a word with a figure stuck on the end.
         *
         * `gaps.refund.approve` is "Refund {amount}" in English and
         * "החזר {amount}" in Hebrew. Treating it as a bare label appended the
         * figure and left the slot unfilled, so the button read "Refund
         * {amount} $40". Reported from a live card.
         *
         * Filling the slot also puts the figure where each language wants it,
         * which concatenation cannot do.
         */
        primaryLabel: say('gaps.refund.approve', 'Refund {amount}').replace(
          '{amount}',
          cash(item, deps, item.refundRecommendedAmount ?? ceiling)
        ),
        primaryAction: 'refund',
        secondaries: [
          /*
           * BOTH OPEN THE REAL THING. See `PanelKind.action`.
           *
           * These were an inline amount box and an inline message box, and both
           * were worse than what they stood in front of: `RefundModal` checks
           * the ceiling server-side and names the charge, and declining drafts
           * the client's message and asks again inside the reply box. The
           * inline decline recorded the refusal with no confirmation at all.
           */
          {
            label: say('gaps.refund.different', 'A different amount'),
            kind: 'action',
            note: `${say('gaps.refund.up_to', 'Up to')} ${cash(item, deps, ceiling)}`,
            commit: say('gaps.refund.approve_short', 'Refund'),
            action: 'refund_dialog',
          },
          {
            label: say('gaps.refund.decline', 'Decline'),
            kind: 'action',
            note: say('gaps.refund.decline_message', 'What they will be told'),
            commit: say('gaps.refund.decline_confirm', 'Send the no'),
            action: 'decline',
          },
        ],
        secondLink: { label: say('gaps.open_booking', 'Open the booking'), target: 'booking' },
        factsTitle: say('gaps.card.facts.money', 'The money behind it'),
        facts,
        story: item.bookedAt ? `${say('gaps.card.booked', 'Booked')} ${day(item.bookedAt)}` : undefined,
        /*
         * `gaps.refund.verdict.*` does not exist in any dictionary, and this
         * read it with a bare `t()` — so the card printed
         * "gaps.refund.verdict.refund_partial" where the agent's conclusion
         * should be. Every one of the four has a sentence of its own now.
         */
        verdict: item.refundRecommendation
          ? (() => {
              /* The dictionary entry, with its own fallback — the old form
                 passed an English sentence as the fallback for a key family
                 (`gaps.refund.verdict.*`) that exists in no dictionary, so
                 the English was all anyone ever saw. */
              const pair = REFUND_VERDICT[item.refundRecommendation];
              return pair
                ? say(pair[0], pair[1])
                : say('gaps.card.verdict.looked', 'The agent has looked at this one.');
            })()
          : undefined,
        because: item.refundReasoning ?? undefined,
        reply: {
          title: `${say('gaps.card.reply_to', 'Your reply to')} ${who}`,
          draft: item.refundClientDraft ?? '',
          hint: say('gaps.card.suggested', 'A suggested start · check it before sending.'),
        },
      };
    }

    case 'booking_refunded':
      /*
       * ───────────────────────────────────────────────────────────────────────
       * WHAT THIS GAP CAN TRUTHFULLY SAY, which is less than the mockup.
       *
       * The design shows a part refund with a remainder ("$25.00 still
       * refundable of the $50.00 Tal paid"). This gap finds bookings whose
       * `payment_status` is `refunded`, which only a FULL refund reaches, and
       * its item carries the service, the session time and nothing about
       * money. So the figure is the session that is still booked, which is
       * the decision actually waiting: keep it in the diary, or call it off.
       *
       * "Return the rest" and "A different amount" stay described here for the
       * pass that adds the money fields; the host drops what it cannot run.
       * No agent column: the mockup's verdict ("half of it is still with you")
       * is not true of a full refund.
       * ───────────────────────────────────────────────────────────────────────
       */
      return {
        kind: say('gaps.card.kind.booking_refunded', 'Money went back'),
        how: whenAgo(say('gaps.card.returned', 'returned'), waiting, say),
        iconPath: CARD_ICON.undo,
        figure:
          typeof item.refundableAmount === 'number'
            ? cash(item, deps, item.refundableAmount)
            : item.eventAt
              ? when(item.eventAt)
              : say('gaps.card.kind.booking_refunded', 'Money went back'),
        figureOf:
          typeof item.refundableAmount === 'number' && typeof item.paidAmount === 'number'
            ? say('gaps.card.still_refundable', 'still refundable of the {amount} {who} paid')
                .replace('{amount}', cash(item, deps, item.paidAmount))
                .replace('{who}', who)
            : say('gaps.card.refunded_still_booked', 'still booked, after {who} was refunded in full')
                .replace('{who}', who),
        primaryLabel: say('gaps.card.return_the_rest', 'Return the rest'),
        primaryAction: 'refund',
        secondaries: [
          {
            label: say('gaps.card.keep_it', 'Keep it'),
            kind: 'confirm',
            note: say(
              'gaps.card.keep_booked_note',
              'The session stays booked and this card clears.'
            ),
            commit: say('gaps.confirm', 'Confirm'),
            action: 'handled',
          },
          {
            label: say('gaps.refund.different', 'A different amount'),
            kind: 'action',
            note: say('gaps.card.up_to_left', 'Up to {amount}, which is what is left').replace(
              '{amount}',
              cash(item, deps, item.refundableAmount)
            ),
            commit: say('gaps.refund.approve_short', 'Refund'),
            action: 'refund_dialog',
          },
        ],
        secondLink: { label: say('gaps.card.open_payment', 'Open the payment'), target: 'payment' },
        factsTitle: say('gaps.card.facts.happened', 'What has already happened'),
        /*
         * PASS 2: what actually went back, read off the payments. A full
         * refund has no remainder, so none is stated: the facts are the amount
         * returned, when, the reason recorded and the session still booked.
         */
        facts: [
          ...serviceFact(false),
          ...(typeof item.refundedAmount === 'number' && item.refundedAmount > 0
            ? [
                {
                  label: say('gaps.card.fact.returned_money', 'Returned'),
                  value:
                    typeof item.paidAmount === 'number' && item.paidAmount > 0
                      ? say('gaps.card.amount_of', '{amount} of {total}')
                          .replace('{amount}', moneyIn(item.refundedAmount, item.paidCurrency))
                          .replace('{total}', moneyIn(item.paidAmount, item.paidCurrency))
                      : moneyIn(item.refundedAmount, item.paidCurrency),
                  note: dot(item.refundedAt ? day(item.refundedAt) : null),
                },
              ]
            : []),
          ...(item.refundReasonKey && t(item.refundReasonKey) !== item.refundReasonKey
            ? [
                {
                  label: say('gaps.card.fact.reason_given', 'The reason given'),
                  value: t(item.refundReasonKey),
                  note: say('gaps.card.fact.recorded_then', '· recorded at the time'),
                },
              ]
            : []),
          ...(item.eventAt
            ? [
                {
                  label: say('gaps.card.fact.still_booked_for', 'Still booked for'),
                  value: when(item.eventAt),
                },
              ]
            : []),
        ],
        why: item.refundedAt
          ? say(
              'gaps.card.why.refunded_on',
              'All of it went back on {date}, and the session is still booked'
            ).replace('{date}', day(item.refundedAt))
          : undefined,
        story: storyOf(
          step('gaps.card.story.booked', 'booked {date}', item.bookedAt),
          step('gaps.card.story.paid', 'paid {date}', item.paidAt),
          step('gaps.card.story.refunded', 'refunded {date}', item.refundedAt),
          say('gaps.card.story.still_booked', 'still booked')
        ),
        nothingToSend: decisionOnly,
      };

    /* ── Money in ─────────────────────────────────────────────────────── */
    case 'invoice_unpaid': {
      /*
       * ───────────────────────────────────────────────────────────────────────
       * THE ONE CARD BUILT OUT IN FULL, AS THE REFERENCE FOR THE OTHER NINETEEN.
       *
       * It used to show a rounded figure, "owed on this invoice", and two
       * floor facts. Everything below comes from fields `invoice_unpaid.find`
       * now carries — which document, raised when, on what terms, what the
       * platform has already sent and what it will send next.
       *
       * Nothing here is invented and nothing is inferred by an LLM: the
       * verdict is read off the reminder queue, which is the only thing that
       * actually decides whether the owner needs to do anything today.
       * ───────────────────────────────────────────────────────────────────────
       */
      const sent = item.remindersSent ?? 0;
      /*
       * WHO SENT THEM. The owner's own presses ("send a reminder" on the
       * invoice) are counted apart, so the card does not credit the platform
       * with the owner's work, and can say "you reminded them today" right
       * after they did. Reported: the drawer said "Reminder sent" while this
       * card went on recommending "Chase payment".
       */
      const ownerSent = Math.min(item.ownerReminders ?? 0, sent);
      const platformSent = sent - ownerSent;
      const ownerWhen = item.lastOwnerReminderAt
        ? relativeDay(item.lastOwnerReminderAt) === 'today'
          ? say('gaps.card.today_word', 'today')
          : day(item.lastOwnerReminderAt)
        : null;
      const ownerLine = ownerWhen
        ? say('gaps.card.you_reminded', 'You reminded them {when}').replace('{when}', ownerWhen)
        : null;
      const nextOn = item.nextReminderAt ? day(item.nextReminderAt) : null;

      /*
       * "reminded them twice" reads better than "sent 2 reminders", and the
       * count only becomes a number once the words run out.
       *
       * Kept SUBJECTLESS so the sentences below can choose who did it. The
       * first draft baked "The platform" into this and then put it in front of
       * "The platform is chasing this", which read as two announcements of the
       * same fact.
       */
      const whoDid =
        item.handledBy === 'agent'
          ? say('gaps.card.who.agent', 'Your agent')
          : say('gaps.card.who.platform', 'The platform');
      /* The platform gets its own keys: in Hebrew the verb agrees with the
         subject, and "המערכת" (feminine) read "הזכיר" beside "הסוכן". */
      const byPlatform = item.handledBy !== 'agent';
      const remindedKey = (base: string) => (byPlatform ? `${base}_platform` : base);
      const remindedTail =
        platformSent === 0
          ? null
          : platformSent === 1
            ? say(remindedKey('gaps.card.reminded_once'), 'has reminded them once')
            : platformSent === 2
              ? say(remindedKey('gaps.card.reminded_twice'), 'has reminded them twice')
              : say(remindedKey('gaps.card.reminded_n'), 'has reminded them {n} times').replace(
                  '{n}',
                  String(platformSent)
                );
      /*
       * The same fact as a sentence of its own, for the line under the figure.
       *
       * NOT NULL AT ZERO. An invoice nobody has reminded yet is the case where
       * the owner most needs telling — and leaving the line out made that card
       * read as a thinner version of the same thing rather than a different
       * situation. Reported as INV-00022 "not showing well" beside INV-00023,
       * whose only difference is one reminder.
       */
      const sentInWords = remindedTail && ownerLine
        ? `${whoDid} ${remindedTail}. ${ownerLine}`
        : remindedTail
          ? `${whoDid} ${remindedTail}`
          : ownerLine ?? say('gaps.card.nobody_reminded', 'Nobody has reminded them yet');

      const facts: PresentedCard['facts'] = [];
      if (item.subject) {
        facts.push({
          label: say('gaps.card.fact.service', 'Service'),
          value: item.subject,
          note: typeof item.value === 'number' ? `· ${cash(item, deps)}` : undefined,
        });
      }
      if (item.raisedAt) {
        facts.push({
          label: say('gaps.card.fact.raised', 'Raised'),
          value: day(item.raisedAt),
          /* The business's own terms, as written on the document. */
          note: item.paymentTerms ? `· ${termsInWords(item.paymentTerms, say)}` : undefined,
        });
      }
      /*
       * OUTSTANDING IS THE WHOLE AMOUNT, and this is the honest way to say so.
       *
       * `payment_invoices` has no paid-to-date column: an invoice in an issued
       * status has had nothing recorded against it, and a part payment would
       * have moved its status. So the figure is the amount, and the note says
       * why it is the amount rather than leaving the owner to wonder whether
       * something was paid and not counted.
       */
      if (typeof item.value === 'number') {
        facts.push({
          label: say('gaps.card.fact.outstanding', 'Outstanding'),
          value: cash(item, deps),
          note: say('gaps.card.fact.nothing_paid', '· nothing paid against it'),
        });
      }
      facts.push({
        label: say('gaps.card.fact.reminders_sent', 'Reminders sent'),
        value: String(sent),
        note:
          item.reminderDates && item.reminderDates.length > 0
            ? `· ${item.reminderDates.map(iso => day(iso)).join(', ')}`
            : say('gaps.card.fact.none_yet', '· none yet'),
      });
      if (nextOn) {
        facts.push({
          label: say('gaps.card.fact.next_reminder', 'Next reminder'),
          value: nextOn,
          note: say('gaps.card.fact.sent_for_you', '· sent for you automatically'),
        });
      }

      /*
       * ───────────────────────────────────────────────────────────────────────
       * WHO IS CHASING THIS, NAMED, WITH ITS SCHEDULE.
       *
       * This read only the reminder QUEUE and therefore said "No reminder is
       * queued for this invoice, so nothing will go out unless you send it"
       * about an invoice whose day-7 chase was four days away. Reported as
       * plainly untrue, and it was: the chaser writes a row on the day its
       * milestone falls and nothing before it, so between milestones there is
       * nothing to find.
       *
       * Three facts now decide this, all of them carried by the item:
       *
       *   handledBy       'chaser' (the owner's milestones) or 'agent'
       *                   (a live agent's window) — the gaps route clears
       *                   `chaser` where the switch is off, so this is
       *                   trustworthy on its own
       *   nextReminderAt  the queued time, or the owner's next milestone date
       *   chaseDays       the whole schedule, so the card can state it
       *
       * Absent all three, nothing is coming and saying so is correct — but it
       * is now the LAST branch rather than the first.
       * ───────────────────────────────────────────────────────────────────────
       */
      const schedule =
        item.chaseDays && item.chaseDays.length > 0
          ? say('gaps.card.chase_days', 'Your reminders go out {days} days past the due date.').replace(
              '{days}',
              item.chaseDays.join(', ')
            )
          : null;

      const whoChases =
        item.handledBy === 'agent'
          ? say('gaps.card.agent_has_it', 'Your agent is chasing this.')
          : item.handledBy === 'chaser' || nextOn
            ? say('gaps.card.chaser_has_it', 'The platform is chasing this.')
            : null;

      const agentStopped =
        !whoChases && typeof item.agentStoppedAfterDays === 'number' && typeof item.overdueDays === 'number';
      const verdict = whoChases
        ? say('gaps.card.verdict.nothing_yet', 'Nothing needs you yet.')
        : agentStopped
          ? say('gaps.card.verdict.agent_stopped', 'Your agent has stopped chasing this.')
        : item.chaserDone
          ? say('gaps.card.verdict.nobody_left', 'Nobody is chasing this any more.')
          : say('gaps.card.verdict.your_move', 'This one is yours to chase.');

      /* Built as sentences and joined, so a missing fact drops its clause
         instead of leaving "The platform has reminded them  . The next
         reminder goes on ." the way a single template would. */
      const reasoning: string[] = [];
      /* One opening sentence, not two about the same actor. "The platform is
         chasing this and has reminded them once" rather than "The platform is
         chasing this. The platform has reminded them once." */
      if (whoChases && remindedTail) {
        reasoning.push(
          say('gaps.card.chasing_and_sent', '{who} is chasing this and {sent}.')
            .replace('{who}', whoDid)
            .replace('{sent}', remindedTail)
        );
      } else if (whoChases) {
        reasoning.push(whoChases);
      } else if (remindedTail) {
        reasoning.push(`${whoDid} ${remindedTail}.`);
      } else if (!ownerLine) {
        reasoning.push(`${sentInWords}.`);
      }
      /* The owner's own reminder, said once, whoever else is chasing. */
      if (ownerLine) reasoning.push(`${ownerLine}.`);
      if (nextOn) {
        reasoning.push(
          say('gaps.card.because.next_goes', 'The next reminder goes on {day}.').replace(
            '{day}',
            nextOn
          )
        );
      }
      if (schedule && (whoChases || item.chaserDone)) reasoning.push(schedule);
      if (agentStopped) {
        /* Why the agent the owner switched on is not on this one, and the one
           setting that would put it back. */
        reasoning.push(
          say(
            'gaps.card.because.agent_stopped',
            'Your chasing agent stops at {limit} days late, and this invoice is {days} days late. To keep it chasing, raise "How far back to look" on the agent in Working for you.'
          )
            .replace('{limit}', String(item.agentStoppedAfterDays))
            .replace('{days}', String(item.overdueDays))
        );
      }
      if (whoChases) {
        reasoning.push(
          say(
            'gaps.card.because.only_if',
            'Chase by hand only to say something a reminder cannot.'
          )
        );
      } else if (item.chaserDone) {
        reasoning.push(
          say(
            'gaps.card.because.schedule_done',
            'The schedule is finished, so anything further has to come from you.'
          )
        );
      } else if (!schedule) {
        /*
         * NO SCHEDULE AT ALL means the reminders are switched OFF, which is a
         * different fact from a schedule that has run out — and the owner can
         * do something about this one. `chaseDays` is absent only when
         * `chase_invoices_enabled` is off (the switch the sender reads, since
         * Learning Loop Phase A F-1; it used to be `payment_reminder_enabled`,
         * which gates nothing); see `invoice_unpaid.find`.
         *
         * The first draft said "no milestone is left" here, which blamed a
         * spent schedule for a switch nobody had turned on.
         */
        reasoning.push(
          say(
            'gaps.card.because.reminders_off',
            'Automatic reminders are switched off, so nothing goes out unless you send it.'
          )
        );
      } else {
        reasoning.push(
          say(
            'gaps.card.because.no_schedule',
            'No reminder is queued and no milestone is left, so nothing goes out unless you send it.'
          )
        );
      }
      const because = reasoning.join(' ');

      return {
        kind: say('gaps.card.kind.invoice_unpaid', 'Invoice unpaid'),
        how: whenAgo(say('gaps.card.fell_due', 'fell due'), waiting, say),
        iconPath: CARD_ICON.doc,
        figure: cash(item, deps),
        /* WHICH document, on the line that survives folding. */
        figureOf: item.invoiceNumber
          ? `${say('gaps.card.owed_on', 'owed on')} ${item.invoiceNumber}${
              item.raisedAt ? `, ${say('gaps.card.raised', 'raised')} ${day(item.raisedAt)}` : ''
            }`
          : `${say('gaps.card.owed_on', 'owed on')} ${item.subject || say('gaps.card.this_invoice', 'this invoice')}`,
        why: sentInWords ?? undefined,
        primaryLabel: say('gaps.action.chase_payment', 'Chase payment'),
        primaryAction: 'chase_payment',
        secondaries: [
          {
            label: say('gaps.got_it', 'Got it'),
            kind: 'confirm',
            note: say('gaps.card.got_it_note', 'This clears. The automatic reminders carry on.'),
            commit: say('gaps.confirm', 'Confirm'),
            action: 'acknowledge',
          },
          {
            label: say('gaps.card.mark_paid', 'Mark as paid'),
            kind: 'confirm',
            note: say(
              'gaps.card.mark_paid_note',
              'Records the full amount as received outside the platform. Nothing is sent.'
            ),
            commit: say('gaps.confirm', 'Confirm'),
            action: 'mark_paid',
          },
        ],
        secondLink: { label: say('gaps.card.open_invoice', 'Open the invoice'), target: 'invoice' },
        factsTitle: say('gaps.card.facts.invoice', 'The invoice, and what has been tried'),
        facts,
        /*
         * The trail in one line, under the list, the way the diary reads.
         *
         * Drawn whenever the invoice has a raised date, NOT only once a
         * reminder has gone: "raised 27 Nov → next 4 Dec" is the whole story
         * of an invoice nobody has chased yet, and it is the story the owner
         * most needs. Requiring a reminder meant the two invoices that differ
         * by one send looked like different features.
         */
        story: item.raisedAt
          ? [
              `${say('gaps.card.raised', 'raised')} ${day(item.raisedAt)}`,
              ...(item.reminderDates ?? []).map(
                (iso, i) =>
                  `${i === 0 ? say('gaps.card.first_reminder', 'first reminder') : say('gaps.card.then', 'then')} ${day(iso)}`
              ),
              ...(nextOn ? [`${say('gaps.card.next', 'next')} ${nextOn}`] : []),
            ].join(' → ')
          : undefined,
        verdict,
        because,
        /*
         * ─────────────────────────────────────────────────────────────────────
         * THE ROBOT LINE, ON EVERY UNPAID INVOICE.
         *
         * `chase_overdue_invoices` is catalogued to work exactly the tail the
         * milestone chaser leaves behind, and the only place it was advertised
         * is an insight needing an invoice more than seven days past due. An
         * owner therefore met the capability for the first time at the moment
         * they had already been let down by its absence.
         *
         * Said on every card of this kind rather than only once the schedule
         * has run out, on the owner's instruction: "show it unconditionally".
         * So it is written in the conditional — what WILL be possible if an
         * invoice runs past the reminders — and stays true on a card whose
         * chaser is mid-schedule.
         *
         * Only shown where the agent is NOT already installed. Telling an
         * owner they could switch on something that is already running is the
         * one way this line could be wrong. `offerAgent` carries that fact.
         * ─────────────────────────────────────────────────────────────────────
         */
        agentHint: item.offerAgent
          ? say(
              'gaps.card.agent_hint.chase',
              'When an invoice runs past your reminders, an agent can carry on chasing it for you.'
            )
          : undefined,
      };
    }

    case 'invoice_unsent': {
      const facts: PresentedCard['facts'] = [...serviceFact(true)];
      if (item.workDoneAt) {
        facts.push({ label: say('gaps.card.fact.marked_done', 'Marked done'), value: day(item.workDoneAt) });
      }
      facts.push({
        label: say('gaps.card.fact.invoice', 'Invoice'),
        value: say('gaps.card.never_raised', 'never raised'),
        note: say('gaps.card.fact.nothing_to_pay', '· nothing to pay'),
      });
      facts.push({
        label: say('gaps.card.fact.owe_today', 'They owe you today'),
        value: deps.money(0, item.currency),
        note: say('gaps.card.fact.nothing_asked', '· because nothing was asked'),
      });
      if (typeof item.lastPaymentAmount === 'number' && item.lastPaymentAmount > 0) {
        facts.push({
          label: say('gaps.card.fact.last_payment', 'Their last payment'),
          value: moneyIn(item.lastPaymentAmount, item.lastPaymentCurrency),
          note: dot(item.lastPaymentAt ? day(item.lastPaymentAt) : null),
        });
      }
      return {
        kind: say('gaps.card.kind.invoice_unsent', 'Invoice never raised'),
        how: whenAgo(say('gaps.card.finished', 'the work finished'), waiting, say),
        iconPath: CARD_ICON.doc,
        figure: cash(item, deps),
        figureOf: say('gaps.card.never_billed', 'of work done and never billed'),
        why: say('gaps.card.nothing_late', 'Nothing is late, because nothing was ever due'),
        primaryLabel: say('gaps.card.raise_and_send', 'Raise and send it'),
        primaryAction: 'deliver_invoice',
        secondaries: [
          {
            label: say('gaps.refund.different', 'A different amount'),
            kind: 'amount',
            note: say('gaps.card.service_price_is', 'The service price is {amount}').replace(
              '{amount}',
              cash(item, deps)
            ),
            commit: say('gaps.confirm', 'Confirm'),
            action: 'invoice_amount',
          },
          {
            label: say('gaps.card.not_billing', 'Not billing this'),
            kind: 'confirm',
            note: say('gaps.card.not_billing_note', 'Marks the work as free and clears the card.'),
            commit: say('gaps.confirm', 'Confirm'),
            action: 'not_billing',
          },
        ],
        secondLink: { label: say('gaps.open_booking', 'Open the booking'), target: 'booking' },
        factsTitle: say('gaps.card.facts.work', 'The work, and what was never asked for'),
        facts,
        story: storyOf(
          step('gaps.card.story.booked', 'booked {date}', item.bookedAt),
          step('gaps.card.story.done', 'done {date}', item.workDoneAt),
          say('gaps.card.story.not_billed', 'not billed')
        ),
        verdict: say('gaps.card.verdict.invoice_unsent', 'The money has not been asked for.'),
        because: say(
          'gaps.card.because.invoice_unsent',
          'Work with no invoice behind it is the quietest way to lose a payment: nothing shows as late, because nothing was ever due. One press raises it and emails it.'
        ),
      };
    }

    case 'booking_unbilled': {
      const facts: PresentedCard['facts'] = [...serviceFact(true)];
      facts.push({
        label: say('gaps.card.fact.the_meeting', 'The meeting'),
        value: say('gaps.card.held', 'held'),
        note: dot(item.heldAt ? day(item.heldAt) : null),
      });
      facts.push({
        label: say('gaps.card.fact.charged', 'Charged'),
        value: say('gaps.card.nothing', 'nothing'),
        note: say('gaps.card.fact.no_invoice_no_card', '· no invoice, no card'),
      });
      if (typeof item.value === 'number') {
        facts.push({
          label: say('gaps.card.fact.the_service_price', 'The service price'),
          value: cash(item, deps),
          note: say('gaps.card.fact.from_catalogue', '· from your catalogue'),
        });
      }
      facts.push(...clientPaidFact('gaps.card.fact.paid_for_others', 'Paid for others'));
      return {
        kind: say('gaps.card.kind.booking_unbilled', 'Session not charged'),
        how: whenAgo(say('gaps.card.held', 'held'), waiting, say),
        iconPath: CARD_ICON.cash,
        figure: cash(item, deps, item.servicePrice),
        figureOf: say('gaps.card.catalogue_price', 'the catalogue price of a session nobody charged for'),
        why: say('gaps.card.nothing_recorded', 'No invoice, no card payment, nothing recorded'),
        primaryLabel: say('gaps.card.bill_it_now', 'Bill it now'),
        /* The gap's own action, which opens the booking where the invoice is
           raised. Named so the host keeps this label rather than its own. */
        primaryAction: 'send_invoice',
        secondaries: [
          {
            label: say('gaps.card.was_free', 'It was free'),
            kind: 'confirm',
            note: say('gaps.card.was_free_note', 'Records the session as goodwill and clears the card.'),
            commit: say('gaps.confirm', 'Confirm'),
            action: 'was_free',
          },
          {
            label: say('gaps.refund.different', 'A different amount'),
            kind: 'amount',
            note: say('gaps.card.catalogue_price_is', 'The catalogue price is {amount}').replace(
              '{amount}',
              cash(item, deps)
            ),
            commit: say('gaps.confirm', 'Confirm'),
            action: 'invoice_amount',
          },
        ],
        secondLink: { label: say('gaps.open_booking', 'Open the booking'), target: 'booking' },
        factsTitle: say('gaps.card.facts.session', 'The session, and what it cost'),
        facts,
        story: storyOf(
          step('gaps.card.story.booked', 'booked {date}', item.bookedAt),
          step('gaps.card.story.held', 'held {date}', item.heldAt),
          say('gaps.card.story.not_billed', 'not billed')
        ),
        verdict: say('gaps.card.verdict.booking_unbilled', 'Either bill it or say it was free.'),
        because: say(
          'gaps.card.because.booking_unbilled',
          'A held session with nothing against it reads as an error for as long as it sits there. If it was goodwill, saying so closes it. If it was not, the money is still collectable.'
        ),
      };
    }

    case 'stage_awaiting_completion': {
      const facts: PresentedCard['facts'] = [];
      const planKnown = typeof item.planTotal === 'number' && typeof item.planStages === 'number';
      if (item.note) {
        facts.push({
          label: say('gaps.card.fact.plan', 'Plan'),
          value: item.note,
          /* The whole plan where it was read, this stage's figure otherwise. */
          note: planKnown
            ? say('gaps.card.fact.plan_over', '· {amount} over {n}')
                .replace('{amount}', moneyIn(item.planTotal as number))
                .replace('{n}', String(item.planStages))
            : typeof item.value === 'number'
              ? `· ${cash(item, deps)}`
              : undefined,
        });
      }
      /* The stages before this one, as the plan recorded them. */
      for (const prior of item.priorStages ?? []) {
        const word =
          prior.status === 'paid'
            ? say('gaps.card.stage_paid', 'done and paid')
            : prior.status === 'billed'
              ? say('gaps.card.stage_billed', 'billed, not paid yet')
              : prior.status === 'overdue'
                ? say('gaps.card.stage_overdue', 'billed, and late')
                : say('gaps.card.not_marked', 'not marked');
        facts.push({
          label: say('gaps.card.fact.stage_n', 'Stage {n}').replace('{n}', String(prior.number)),
          value: word,
          /* Each part isolated — see `isolate`. The amount is strongly
             left-to-right and the date begins with a digit, so joined raw the
             two swap places in Hebrew. */
          note: dot(
            [moneyIn(prior.amount), prior.at ? day(prior.at) : '']
              .filter(Boolean)
              .map(isolate)
              .join(', ')
          ),
        });
      }
      if (typeof item.sessionNumber !== 'number' && typeof item.stageNumber === 'number') {
        facts.push({
          label: say('gaps.card.fact.stage_n', 'Stage {n}').replace('{n}', String(item.stageNumber)),
          value: say('gaps.card.not_marked', 'not marked'),
          note:
            typeof item.value === 'number'
              ? say('gaps.card.fact.amount_waiting', '· {amount} waiting').replace('{amount}', cash(item, deps))
              : undefined,
        });
      }
      if (typeof item.sessionNumber === 'number') {
        facts.push({
          label: say('gaps.card.fact.stage_n', 'Stage {n}').replace('{n}', String(item.sessionNumber)),
          value: say('gaps.card.not_marked', 'not marked'),
          note:
            typeof item.value === 'number'
              ? say('gaps.card.fact.amount_waiting', '· {amount} waiting').replace('{amount}', cash(item, deps))
              : undefined,
        });
      }
      if (item.since) {
        facts.push({
          label: say('gaps.card.fact.due', 'Due'),
          value: day(item.since),
          note: `· ${agoNote(waiting)}`,
        });
      }
      if (typeof item.cardOnFile === 'boolean') {
        facts.push({
          label: say('gaps.card.fact.card_on_file', 'Card on file'),
          value: item.cardOnFile ? say('gaps.card.yes', 'yes') : say('gaps.card.no', 'no'),
        });
      }
      const priors = item.priorStages ?? [];
      const lastPrior = priors[priors.length - 1];
      return {
        kind: say('gaps.card.kind.stage_awaiting_completion', 'Stage waiting'),
        how: whenAgo(say('gaps.card.due', 'due'), waiting, say),
        iconPath: CARD_ICON.cash,
        figure: cash(item, deps),
        figureOf:
          planKnown && typeof item.stageNumber === 'number'
            ? say('gaps.card.stage_of_plan', 'stage {n} of {count}, on a {amount} plan')
                .replace('{n}', String(item.stageNumber))
                .replace('{count}', String(item.planStages))
                .replace('{amount}', moneyIn(item.planTotal as number))
            : item.sessionNumber
              ? `${say('gaps.card.stage', 'stage')} ${item.sessionNumber} ${say('gaps.card.of_a_plan', 'of a payment plan')}`
              : say('gaps.card.of_a_plan', 'of a payment plan'),
        why: item.planLive
          ? say('gaps.card.plan_charges', 'Marking it done charges the card on file')
          : priors.length > 0 && priors.every(p => p.status === 'paid')
            ? say('gaps.card.why.earlier_paid', 'The earlier stages are done and paid; nobody has marked this one')
            : undefined,
        primaryLabel: say('gaps.action.bill_stage', 'Mark done and bill'),
        primaryAction: 'bill_stage',
        secondaries: [
          {
            label: say('gaps.card.not_finished', 'Not finished yet'),
            kind: 'date',
            note: say('gaps.card.when_done', 'When do you expect it to be done?'),
            commit: say('gaps.confirm', 'Confirm'),
            action: 'defer',
          },
          {
            label: say('gaps.card.mark_done_only', 'Mark done only'),
            kind: 'confirm',
            note: say('gaps.card.mark_done_only_note', 'Closes the stage without charging for it.'),
            commit: say('gaps.confirm', 'Confirm'),
            action: 'mark_done_only',
          },
        ],
        secondLink: { label: say('gaps.card.open_plan', 'Open the plan'), target: 'plan' },
        factsTitle: say('gaps.card.facts.plan', 'The plan, stage by stage'),
        facts,
        story: storyOf(
          lastPrior && lastPrior.status === 'paid' && lastPrior.at
            ? say('gaps.card.story.stage_paid', 'stage {n} paid {date}')
                .replace('{n}', String(lastPrior.number))
                .replace('{date}', day(lastPrior.at))
            : null,
          item.since
            ? typeof item.stageNumber === 'number'
              ? say('gaps.card.story.stage_due', 'stage {n} due {date}')
                  .replace('{n}', String(item.stageNumber))
                  .replace('{date}', day(item.since))
              : step('gaps.card.story.due', 'due {date}', item.since)
            : null,
          say('gaps.card.story.unmarked', 'unmarked')
        ),
        verdict: say('gaps.card.verdict.stage', 'Only you know whether it is finished.'),
        because: say(
          'gaps.card.because.stage',
          'The plan cannot charge this stage until somebody says the work behind it is done. Nothing is late from the client’s side; the stage is waiting on a yes.'
        ),
      };
    }

    /* ── Quotes ───────────────────────────────────────────────────────── */
    case 'quote_unwritten': {
      /* Only the booking path has a consultation behind it: `entityId` is
         set there and nowhere else. A quote-form request has no meeting to
         date the silence from, so it keeps the dateless line. */
      const metOn = item.entityId && item.since ? day(item.since) : null;
      const facts: PresentedCard['facts'] = [...serviceFact(false)];
      if (item.heldAt) {
        facts.push({
          label: say('gaps.card.fact.the_meeting', 'The meeting'),
          value: say('gaps.card.held', 'held'),
          note: say('gaps.card.fact.you_marked', '· you marked it'),
        });
      }
      if (item.since) {
        facts.push({
          label: say('gaps.card.fact.since_then', 'Since then'),
          value: waiting,
          note: say('gaps.card.fact.nothing_sent', '· nothing sent'),
        });
      }
      facts.push(...clientPaidFact('gaps.card.fact.they_paid_you', 'They have paid you'));
      return {
        kind: say('gaps.card.kind.quote_unwritten', 'No quote written'),
        how: whenAgo(say('gaps.card.met_them', 'you met them'), waiting, say),
        iconPath: CARD_ICON.doc,
        figure: say('gaps.card.no_price', 'No price'),
        figureOf: metOn
          ? say('gaps.card.since_consultation_on', 'has gone out since the consultation on {date}').replace(
              '{date}',
              metOn
            )
          : say('gaps.card.since_consultation', 'has gone out since the consultation'),
        why: item.heldAt ? say('gaps.card.why.you_marked_held', 'You marked the meeting as held') : undefined,
        primaryLabel: say('gaps.card.write_the_quote', 'Write the quote'),
        primaryAction: 'write_quote',
        secondaries: [
          {
            label: say('gaps.card.not_quoting', 'Not quoting this'),
            kind: 'confirm',
            note: say('gaps.card.not_quoting_note', 'Closes the job without a price and clears the card.'),
            commit: say('gaps.confirm', 'Confirm'),
            action: 'not_quoting',
          },
          {
            label: say('gaps.card.remind_later', 'Remind me later'),
            kind: 'date',
            note: say('gaps.card.when_back', 'When should this come back?'),
            commit: say('gaps.confirm', 'Confirm'),
            action: 'defer',
          },
        ],
        secondLink: { label: say('gaps.open_booking', 'Open the booking'), target: 'booking' },
        factsTitle: say('gaps.card.facts.consultation', 'The consultation, and what followed it'),
        facts,
        story: metOn
          ? storyOf(
              step('gaps.card.story.booked', 'booked {date}', item.bookedAt),
              step('gaps.card.story.met', 'met {date}', item.since),
              say('gaps.card.story.nothing_since', 'nothing since')
            )
          : undefined,
        verdict: say('gaps.card.verdict.quote_unwritten', 'This is the one that goes quiet.'),
        because: say(
          'gaps.card.because.quote_unwritten',
          'There is nothing to send until you write it, which is why this sits with you rather than with them.'
        ),
      };
    }

    case 'quote_unsent': {
      const facts: PresentedCard['facts'] = [...serviceFact(true)];
      if (item.since) {
        facts.push({ label: say('gaps.card.fact.written', 'Written'), value: day(item.since) });
      }
      facts.push({
        label: say('gaps.card.fact.sent', 'Sent'),
        value: say('gaps.card.never', 'never'),
        note: say('gaps.card.fact.client_cannot_see', '· the client cannot see it'),
      });
      if (item.validUntil) {
        facts.push({
          label: say('gaps.card.fact.good_until', 'Good until'),
          value: day(item.validUntil),
          note: validPast ? say('gaps.card.fact.already_past', '· already in the past') : undefined,
        });
      }
      facts.push(...lastQuoteFact());
      return {
        kind: say('gaps.card.kind.quote_unsent', 'Quote not sent'),
        how: whenAgo(say('gaps.card.drafted', 'drafted'), waiting, say),
        iconPath: CARD_ICON.doc,
        figure: cash(item, deps),
        figureOf: say('gaps.card.written_never_sent', 'written, and never sent to the client'),
        why: validPast
          ? say('gaps.card.why.valid_past', 'Its valid-until date is already in the past')
          : undefined,
        primaryLabel: say('gaps.card.send_it_to', 'Send it to {name}').replace('{name}', first),
        primaryAction: 'send_quote',
        secondaries: [
          {
            label: say('gaps.card.change_date', 'Change the date'),
            kind: 'date',
            note: say('gaps.card.good_until', 'The quote will say it is good until this day'),
            commit: say('gaps.confirm', 'Confirm'),
            action: 'extend_quote',
          },
          {
            label: say('gaps.card.delete_draft', 'Delete the draft'),
            kind: 'confirm',
            note: say('gaps.card.delete_draft_note', 'Removes the draft. Nothing was ever sent.'),
            commit: say('gaps.confirm', 'Confirm'),
            action: 'delete_draft',
          },
        ],
        secondLink: { label: say('gaps.card.open_quote', 'Open the quote'), target: 'quote' },
        factsTitle: say('gaps.card.facts.draft', 'The draft, as it stands'),
        facts,
        story: storyOf(
          step('gaps.card.story.written', 'written {date}', item.since),
          say('gaps.card.story.not_sent', 'not sent'),
          validPast ? say('gaps.card.story.date_passed', 'its own date has passed') : null
        ),
        verdict: validPast
          ? say('gaps.card.verdict.quote_unsent_fix_date', 'Send it, but fix the date first.')
          : say('gaps.card.verdict.quote_unsent', 'Send it.'),
        because: validPast
          ? say(
              'gaps.card.because.quote_unsent_past',
              'The quote is written and the client has never seen it. Its valid-until date is already behind us, so sending it as it stands would land as an offer that has expired.'
            )
          : say(
              'gaps.card.because.quote_unsent',
              'The quote is written and the client has never seen it.'
            ),
      };
    }

    case 'quote_awaiting_client': {
      const opened = item.contextKey === 'gaps.context.quote_viewed';
      const unopened = item.contextKey === 'gaps.context.quote_unopened';
      const facts: PresentedCard['facts'] = [...serviceFact(true)];
      if (item.since) {
        facts.push({ label: say('gaps.card.fact.sent', 'Sent'), value: when(item.since) });
      }
      if (item.viewedAt) {
        facts.push({ label: say('gaps.card.fact.they_opened', 'They opened it'), value: when(item.viewedAt) });
      }
      if (item.validUntil) {
        const left = daysUntil(item.validUntil);
        facts.push({
          label: say('gaps.card.fact.good_until', 'Good until'),
          value: day(item.validUntil),
          note: validPast
            ? say('gaps.card.fact.already_past', '· already in the past')
            : left > 0
              ? say('gaps.card.fact.away', '· {span} away').replace('{span}', daysInWords(left))
              : undefined,
        });
      }
      facts.push(...chasedFact());
      return {
        kind: say('gaps.card.kind.quote_awaiting_client', 'Quote waiting'),
        how: whenAgo(say('gaps.card.sent', 'sent'), waiting, say),
        iconPath: CARD_ICON.clock,
        figure: cash(item, deps),
        figureOf: opened
          ? say('gaps.card.sitting_with_opened', 'sitting with {who}, opened and unanswered').replace('{who}', who)
          : unopened
            ? say('gaps.card.sitting_with_unopened', 'sitting with {who}, not opened yet').replace('{who}', who)
            : `${say('gaps.card.sitting_with', 'sitting with')} ${who}`,
        why: chaseWaitLine ?? contextLine,
        primaryLabel: say('gaps.card.chase_it', 'Chase it'),
        primaryAction: 'chase_quote',
        secondaries: [
          {
            label: say('gaps.card.more_time', 'Give it more time'),
            kind: 'date',
            note: say('gaps.card.client_sees_date', 'The client sees the new date on their copy'),
            commit: say('gaps.confirm', 'Confirm'),
            action: 'extend_quote',
          },
          {
            label: say('gaps.card.let_it_go', 'Let it go'),
            kind: 'confirm',
            note: say('gaps.card.withdraw_note', 'Withdraws the quote and clears the card.'),
            commit: say('gaps.confirm', 'Confirm'),
            action: 'withdraw_quote',
          },
        ],
        secondLink: { label: say('gaps.card.open_quote', 'Open the quote'), target: 'quote' },
        factsTitle: say('gaps.card.facts.quote', 'The quote, and what they did with it'),
        facts,
        story: storyOf(
          step('gaps.card.story.sent', 'sent {date}', item.since),
          step('gaps.card.story.opened', 'opened {date}', item.viewedAt),
          step('gaps.card.story.chased', 'chased {date}', lastChase),
          say('gaps.card.story.no_answer', 'no answer since')
        ),
        /* Only where they opened it: the verdict is a reading of that fact. */
        verdict: opened
          ? say('gaps.card.verdict.quote_opened', 'Interested, not ignoring you.')
          : undefined,
        because: opened
          ? say(
              'gaps.card.because.quote_opened',
              'Silence after opening a quote is usually a question they have not asked rather than a no, and one short note tends to get it out of them.'
            )
          : undefined,
      };
    }

    case 'quote_deadline_unanswered': {
      const opened = item.contextKey === 'gaps.context.quote_viewed';
      const unopened = item.contextKey === 'gaps.context.quote_unopened';
      const left = item.eventAt ? daysUntil(item.eventAt) : null;
      const leftWords = left === null ? null : daysInWords(left);
      const facts: PresentedCard['facts'] = [...serviceFact(true)];
      if (item.eventAt) {
        facts.push({
          label: say('gaps.card.fact.good_until', 'Good until'),
          value: day(item.eventAt),
          note:
            left !== null && left > 0 && leftWords
              ? say('gaps.card.fact.away', '· {span} away').replace('{span}', leftWords)
              : undefined,
        });
      }
      if (opened || unopened || item.viewedAt) {
        facts.push({
          label: say('gaps.card.fact.they_opened', 'They opened it'),
          value: opened || item.viewedAt ? say('gaps.card.yes', 'yes') : say('gaps.card.no', 'no'),
          note: dot(item.viewedAt ? day(item.viewedAt) : null),
        });
      }
      facts.push(...chasedFact());
      facts.push({
        label: say('gaps.card.fact.answered', 'Answered'),
        value: say('gaps.card.no', 'no'),
        note: waiting
          ? say('gaps.card.fact.of_silence', '· {age} of silence').replace('{age}', waiting)
          : undefined,
      });
      const because = [
        say(
          'gaps.card.because.deadline',
          'Chasing after the date has passed means explaining why the price still stands. Chasing before it means asking a simple question.'
        ),
        ...(opened
          ? [say('gaps.card.because.deadline_opened', 'They have already opened it once.')]
          : []),
      ].join(' ');
      return {
        kind: say('gaps.card.kind.quote_deadline_unanswered', 'Quote running out'),
        how:
          left === null
            ? say('gaps.card.running_out', 'running out')
            : left === 0
              ? say('gaps.card.runs_out_today', 'runs out today')
              : say('gaps.card.runs_out_in', 'runs out in {span}').replace('{span}', leftWords ?? ''),
        iconPath: CARD_ICON.clock,
        figure:
          left === null
            ? cash(item, deps)
            : left === 0
              ? say('gaps.card.today_figure', 'Today')
              : (leftWords ?? ''),
        figureOf:
          left === null
            ? say('gaps.card.unanswered_quote', 'on a quote nobody has answered')
            : typeof item.value !== 'number'
              ? say('gaps.card.unanswered_quote', 'on a quote nobody has answered')
              : left === 0
                ? say('gaps.card.last_day_on', 'is the last day of a {amount} quote nobody has answered').replace(
                    '{amount}',
                    cash(item, deps)
                  )
                : say('gaps.card.left_on', 'left on a {amount} quote nobody has answered').replace(
                    '{amount}',
                    cash(item, deps)
                  ),
        primaryLabel: say('gaps.card.chase_it_now', 'Chase it now'),
        primaryAction: 'chase_quote',
        secondaries: [
          {
            label: say('gaps.card.move_date', 'Move the date'),
            kind: 'date',
            note: say('gaps.card.client_sees_date', 'The client sees the new date on their copy'),
            commit: say('gaps.confirm', 'Confirm'),
            action: 'extend_quote',
          },
          {
            label: say('gaps.card.let_it_run_out', 'Let it run out'),
            kind: 'confirm',
            note: item.eventAt
              ? say('gaps.card.lapse_on', 'Does nothing. It will lapse on {date}.').replace('{date}', day(item.eventAt))
              : say('gaps.card.lapse', 'Does nothing. It will lapse on its own date.'),
            commit: say('gaps.confirm', 'Confirm'),
            action: 'let_run_out',
          },
        ],
        secondLink: { label: say('gaps.card.open_quote', 'Open the quote'), target: 'quote' },
        factsTitle: say('gaps.card.facts.clock', 'The quote, and the clock on it'),
        facts,
        why: chaseWaitLine ?? (lastChase
          ? say('gaps.card.why.chased_on', 'Chased already, last on {date}').replace('{date}', day(lastChase))
          : undefined),
        story: storyOf(
          step('gaps.card.story.sent', 'sent {date}', item.sentAt ?? item.since),
          step('gaps.card.story.chased', 'chased {date}', lastChase),
          step('gaps.card.story.runs_out', 'runs out {date}', item.eventAt)
        ),
        verdict: say('gaps.card.verdict.deadline', 'Last useful moment to ask.'),
        because,
      };
    }

    case 'quote_expired': {
      const opened = item.contextKey === 'gaps.context.quote_viewed';
      const unopened = item.contextKey === 'gaps.context.quote_unopened';
      const facts: PresentedCard['facts'] = [...serviceFact(true)];
      if (item.viewedAt) {
        /* The moment, where it was read, rather than a bare yes. */
        facts.push({ label: say('gaps.card.fact.they_opened', 'They opened it'), value: when(item.viewedAt) });
      } else if (opened || unopened) {
        facts.push({
          label: say('gaps.card.fact.they_opened', 'They opened it'),
          value: opened ? say('gaps.card.yes', 'yes') : say('gaps.card.no', 'no'),
        });
      }
      if (item.eventAt) {
        facts.push({
          label: say('gaps.card.fact.good_until', 'Good until'),
          value: day(item.eventAt),
          note: item.extendedFrom
            ? say('gaps.card.fact.extended_from', '· extended once, from {date}').replace(
                '{date}',
                day(item.extendedFrom)
              )
            : undefined,
        });
      }
      facts.push({
        label: say('gaps.card.fact.since_then', 'Since then'),
        value: say('gaps.card.no_answer', 'no answer'),
        note: say('gaps.card.fact.link_turns_away', '· the link turns them away'),
      });
      facts.push(...lastQuoteFact());
      return {
        kind: say('gaps.card.kind.quote_expired', 'Quote ran out'),
        how: whenAgo(say('gaps.card.ran_out', 'ran out'), waiting, say),
        iconPath: CARD_ICON.clock,
        figure: cash(item, deps),
        figureOf: say('gaps.card.held_in_quote', 'held in a quote that no longer stands'),
        why: item.extendedFrom
          ? say('gaps.card.why.extended_from', 'Already extended once, from {date}').replace(
              '{date}',
              day(item.extendedFrom)
            )
          : item.contextKey
            ? t(item.contextKey)
            : undefined,
        primaryLabel: say('gaps.action.extend_quote', 'Give it more time'),
        primaryAction: 'extend_quote',
        secondaries: [
          {
            label: say('gaps.card.write_new_one', 'Write a new one'),
            kind: 'confirm',
            note: say('gaps.card.write_new_one_note', 'Starts a fresh quote at today’s prices.'),
            commit: say('gaps.confirm', 'Confirm'),
            action: 'write_new_quote',
          },
          {
            label: say('gaps.card.let_it_go', 'Let it go'),
            kind: 'confirm',
            note: say('gaps.card.let_it_go_note', 'Closes the quote and clears the card.'),
            commit: say('gaps.confirm', 'Confirm'),
            action: 'withdraw_quote',
          },
        ],
        secondLink: { label: say('gaps.card.open_quote', 'Open the quote'), target: 'quote' },
        factsTitle: say('gaps.card.facts.quote', 'The quote, and what they did with it'),
        facts,
        story: storyOf(
          step('gaps.card.story.sent', 'sent {date}', item.sentAt),
          step('gaps.card.story.opened', 'opened {date}', item.viewedAt),
          step('gaps.card.story.ran_out', 'ran out {date}', item.eventAt)
        ),
        /* An unopened quote gets a view too: the mockup's column is on every
           expired quote, and "never seen" is the most useful thing to know. */
        verdict: opened
          ? say('gaps.card.verdict.quote_expired', 'Worth one more window.')
          : unopened
            ? say('gaps.card.verdict.quote_expired_unopened', 'Probably never seen.')
            : undefined,
        because: opened
          ? [
              say('gaps.card.because.quote_expired', 'They opened it, which is somebody interested.'),
              item.extendedFrom
                ? say(
                    'gaps.card.because.quote_expired_again',
                    'It has lapsed once already, so a second extension is the last one worth offering before this becomes a new conversation at a new price.'
                  )
                : null,
            ]
              .filter(Boolean)
              .join(' ')
          : unopened
            ? say(
                'gaps.card.because.quote_expired_unopened',
                'They never opened it, so the price was most likely never read. Give it more time and let them know it is open again, rather than writing a new one.'
              )
            : undefined,
      };
    }

    /* ── The diary ────────────────────────────────────────────────────── */
    case 'meeting_upcoming': {
      /*
       * TODAY OR TOMORROW, IN THE BUSINESS'S OWN CLOCK.
       *
       * `day` already formats in the business's zone, so comparing its
       * output for the session against its output for now (and for now plus
       * a day) answers "is this today" without a second timezone sum here.
       */
      const at = item.eventAt ?? item.bookingWhen ?? null;
      const atTime = at ? time(at) : '';
      const relative = at ? relativeDay(at) : null;
      const facts: PresentedCard['facts'] = [...serviceFact(false)];
      if (at) {
        facts.push({ label: say('gaps.card.fact.when', 'When'), value: when(at) });
      }
      facts.push(...paidFact());
      if (item.intakeSentAt) {
        facts.push({
          label: say('gaps.card.fact.intake', 'Intake form'),
          value: item.intakeReturnedAt
            ? say('gaps.card.returned_word', 'returned')
            : say('gaps.card.not_returned_yet', 'not returned yet'),
          note: dot(
            item.intakeReturnedAt ? day(item.intakeReturnedAt) : day(item.intakeSentAt)
          ),
        });
      }
      if (typeof item.reminderDayBeforeSent === 'boolean' || typeof item.reminderHoursBeforeSent === 'boolean') {
        const sentAny = item.reminderDayBeforeSent || item.reminderHoursBeforeSent;
        facts.push({
          label: say('gaps.card.fact.reminder', 'Reminder'),
          value: sentAny
            ? say('gaps.card.reminder_sent', 'sent')
            : say('gaps.card.reminder_not_sent', 'not sent yet'),
        });
      }
      return {
        kind: say('gaps.card.kind.meeting_upcoming', 'Coming up'),
        how: !at
          ? say('gaps.card.soon', 'soon')
          : relative === 'today' && atTime
            ? say('gaps.card.today_at', 'today at {time}').replace('{time}', atTime)
            : relative === 'tomorrow' && atTime
              ? say('gaps.card.tomorrow_at', 'tomorrow at {time}').replace('{time}', atTime)
              : atTime
                ? say('gaps.card.on_day_at', 'on {day} at {time}')
                    .replace('{day}', day(at))
                    .replace('{time}', atTime)
                : day(at),
        iconPath: CARD_ICON.calendar,
        figure: !at
          ? say('gaps.card.soon_figure', 'Soon')
          : relative === 'today'
            ? say('gaps.card.today_figure', 'Today')
            : relative === 'tomorrow'
              ? say('gaps.card.tomorrow_figure', 'Tomorrow')
              : day(at),
        figureOf:
          [atTime, item.note].filter(Boolean).join(', ') ||
          say('gaps.card.a_session', 'a session with you'),
        primaryLabel: say('gaps.action.send_reminder', 'Send a reminder'),
        primaryAction: 'send_reminder',
        secondaries: [
          {
            label: say('gaps.card.reschedule', 'Reschedule'),
            kind: 'date',
            note: say('gaps.card.they_get_email', 'They get an email with the new time'),
            commit: say('gaps.confirm', 'Confirm'),
            action: 'reschedule',
          },
          {
            label: say('gaps.card.cancel_it', 'Cancel it'),
            kind: 'message',
            note: say('gaps.card.what_they_are_told', 'What {name} will be told').replace('{name}', first),
            commit: say('gaps.card.send_it', 'Send it'),
            action: 'cancel_with_note',
          },
        ],
        secondLink: { label: say('gaps.open_booking', 'Open the booking'), target: 'booking' },
        factsTitle: say('gaps.card.facts.ready', 'The session, and whether it is ready'),
        facts,
        story: storyOf(
          step('gaps.card.story.booked', 'booked {date}', item.bookedAt),
          typeof item.paidAmount === 'number' && item.paidAmount > 0
            ? step('gaps.card.story.paid', 'paid {date}', item.paidAt)
            : null,
          step('gaps.card.story.happens', 'happens {date}', at)
        ),
        verdict: say('gaps.card.verdict.upcoming', 'Nothing needs you.'),
        because: say(
          'gaps.card.because.upcoming',
          'It is here so you can see it coming without opening the diary.'
        ),
      };
    }

    case 'meeting_unmarked': {
      const facts: PresentedCard['facts'] = [...serviceFact(false)];
      if (item.since) {
        const minutes =
          item.staleFrom && item.staleFrom !== item.since
            ? Math.round((new Date(item.staleFrom).getTime() - new Date(item.since).getTime()) / 60000)
            : 0;
        facts.push({
          label: say('gaps.card.fact.when', 'When'),
          value: when(item.since),
          note: minutes > 0 ? `· ${lengthInWords(minutes)}` : undefined,
        });
      }
      facts.push({
        label: say('gaps.card.fact.marked', 'Marked'),
        value: say('gaps.card.not_marked', 'not marked'),
        note: say('gaps.card.fact.neither', '· neither held nor missed'),
      });
      if (Array.isArray(item.waitingOn)) {
        const q = item.waitingOn.includes('quote');
        const b = item.waitingOn.includes('billing');
        facts.push({
          label: say('gaps.card.fact.waiting_on', 'Waiting on this'),
          value:
            q && b
              ? say('gaps.card.waits.quote_and_billing', 'a quote, and billing')
              : q
                ? say('gaps.card.waits.quote', 'a quote')
                : b
                  ? say('gaps.card.waits.billing', 'billing')
                  : say('gaps.card.waits.nothing', 'nothing else'),
        });
      }
      if (typeof item.paidAmount === 'number') {
        facts.push({
          label: say('gaps.card.fact.money_held', 'Money held'),
          value: moneyIn(item.paidAmount, item.paidCurrency),
          note:
            item.paidAmount > 0
              ? dot([paidBy(item.paidMethod), item.paidAt ? day(item.paidAt) : ''].filter(Boolean).join(' '))
              : say('gaps.card.fact.nothing_paid_yet', '· nothing paid yet'),
        });
      }
      return {
        kind: say('gaps.card.kind.meeting_unmarked', 'Nobody marked it'),
        how: whenAgo(say('gaps.card.hour_passed', 'the hour passed'), waiting, say),
        iconPath: CARD_ICON.calendar,
        figure: say('gaps.card.did_it_happen', 'Did it happen?'),
        figureOf: item.since
          ? say('gaps.card.when_nobody_said', '{when}, and nobody has said').replace(
              '{when}',
              longWhen(item.since)
            )
          : say('gaps.card.nobody_said', 'and nobody has said'),
        why: waiting
          ? say('gaps.card.neither_on', 'Neither held nor missed, {age} on').replace('{age}', waiting)
          : undefined,
        primaryLabel: say('gaps.card.it_went_ahead', 'It went ahead'),
        primaryAction: 'mark_held',
        secondaries: [
          {
            label: say('gaps.card.no_show', 'They did not come'),
            kind: 'confirm',
            note: say('gaps.card.no_show_note', 'Marks it as a no-show. Your cancellation terms then apply.'),
            commit: say('gaps.confirm', 'Confirm'),
            action: 'mark_no_show',
          },
          {
            label: say('gaps.card.was_cancelled', 'It was cancelled'),
            kind: 'confirm',
            note: say('gaps.card.was_cancelled_note', 'Marks the session off. Any money held stays until you decide.'),
            commit: say('gaps.confirm', 'Confirm'),
            action: 'mark_cancelled',
          },
        ],
        secondLink: { label: say('gaps.open_booking', 'Open the booking'), target: 'booking' },
        factsTitle: say('gaps.card.facts.waits', 'The session, and what waits on it'),
        facts,
        story: storyOf(
          step('gaps.card.story.booked', 'booked {date}', item.bookedAt),
          step('gaps.card.story.happened', 'happened {date}', item.since),
          say('gaps.card.story.nobody_said', 'nobody said')
        ),
        verdict: say('gaps.card.verdict.unmarked', 'This is a yes or a no, and only you have it.'),
        because: say(
          'gaps.card.because.unmarked',
          'Everything downstream waits on this one answer: whether to quote, whether to bill, and whether a refund later is fair. The diary cannot work it out and the client will not tell you.'
        ),
        nothingToSend: decisionOnly,
      };
    }

    case 'meeting_auto_completed': {
      const facts: PresentedCard['facts'] = [...serviceFact(false)];
      if (item.since) {
        facts.push({ label: say('gaps.card.fact.when', 'When'), value: when(item.since) });
      }
      facts.push({
        label: say('gaps.card.fact.marked_held', 'Marked held'),
        value: say('gaps.card.by_the_clock_short', 'by the clock'),
        note: say('gaps.card.fact.not_by_person', '· not by a person'),
      });
      if (typeof item.invoiceRaised === 'boolean') {
        facts.push({
          label: say('gaps.card.fact.what_triggered', 'What it triggered'),
          value: item.invoiceRaised
            ? item.invoiceNumber
              ? say('gaps.card.invoice_named', 'invoice {number}').replace('{number}', item.invoiceNumber)
              : say('gaps.card.an_invoice', 'an invoice')
            : say('gaps.card.nothing_yet', 'nothing yet'),
          note: item.invoiceRaised
            ? undefined
            : say('gaps.card.fact.billing_waits', '· billing waits on you'),
        });
      }
      if (typeof item.paidAmount === 'number') {
        facts.push({
          label: say('gaps.card.fact.paid_so_far', 'Paid so far'),
          value: moneyIn(item.paidAmount, item.paidCurrency),
          note: item.paidAmount > 0 ? dot(item.paidAt ? day(item.paidAt) : null) : undefined,
        });
      }
      return {
        kind: say('gaps.card.kind.meeting_auto_completed', 'The clock decided'),
        how: whenAgo(say('gaps.card.marked_held', 'marked held'), waiting, say),
        iconPath: CARD_ICON.calendar,
        figure: say('gaps.card.marked_held_figure', 'Marked held'),
        figureOf: say('gaps.card.by_the_clock', 'by the clock, because its hour passed'),
        why: say('gaps.card.nobody_confirmed', 'No person confirmed this one'),
        primaryLabel: say('gaps.card.that_is_right', 'That is right'),
        primaryAction: 'confirm_held',
        secondaries: [
          {
            label: say('gaps.card.did_not_happen', 'It did not happen'),
            kind: 'confirm',
            note: say('gaps.card.did_not_happen_note', 'Unmarks it. Nothing will be billed from it.'),
            commit: say('gaps.confirm', 'Confirm'),
            action: 'mark_cancelled',
          },
          {
            label: say('gaps.card.no_show', 'They did not come'),
            kind: 'confirm',
            note: say('gaps.card.no_show_instead_note', 'Marks it as a no-show instead.'),
            commit: say('gaps.confirm', 'Confirm'),
            action: 'mark_no_show',
          },
        ],
        secondLink: { label: say('gaps.open_booking', 'Open the booking'), target: 'booking' },
        factsTitle: say('gaps.card.facts.who_said', 'The session, and who said so'),
        facts,
        story: storyOf(
          step('gaps.card.story.booked', 'booked {date}', item.bookedAt),
          step('gaps.card.story.hour_passed', 'its hour passed {date}', item.since),
          say('gaps.card.story.marked_by_clock', 'marked by the clock')
        ),
        verdict: say('gaps.card.verdict.auto_completed', 'Worth one look before it bills.'),
        because: say(
          'gaps.card.because.auto_completed',
          'Nobody confirmed this one; the time simply went by. That is right most of the time and wrong occasionally, and the occasions are the ones that charge a client for an hour that never happened.'
        ),
        nothingToSend: decisionOnly,
      };
    }

    case 'booking_cancelled': {
      const held = typeof item.value === 'number' && item.value > 0;
      const byOwner = item.contextKey === 'gaps.context.cancelled_by_owner';
      const byClient = item.contextKey === 'gaps.context.cancelled_by_client';
      /* "17:06 today" where it was today, the date and time otherwise. */
      const offAt = item.since
        ? relativeDay(item.since) === 'today' && time(item.since)
          ? say('gaps.card.time_today', '{time} today').replace('{time}', time(item.since))
          : when(item.since)
        : '';
      const facts: PresentedCard['facts'] = [...serviceFact(held)];
      if (item.since) {
        facts.push({
          label: say('gaps.card.fact.called_off', 'Called off'),
          value: when(item.since),
          note: byOwner
            ? say('gaps.card.fact.by_you', '· by you')
            : byClient
              ? say('gaps.card.fact.by_them', '· by them')
              : undefined,
        });
      }
      const reasonWords =
        item.cancelReasonKey && t(item.cancelReasonKey) !== item.cancelReasonKey
          ? t(item.cancelReasonKey)
          : null;
      if (reasonWords || item.cancelNote) {
        facts.push({
          label: say('gaps.card.fact.reason_given', 'The reason given'),
          value: reasonWords ?? (item.cancelNote as string),
          note: reasonWords && item.cancelNote ? `· ${item.cancelNote}` : undefined,
        });
      }
      if (held) {
        facts.push({
          label: say('gaps.card.fact.still_held', 'Still held'),
          value: cash(item, deps),
          note: dot([paidBy(item.paidMethod), item.paidAt ? day(item.paidAt) : ''].filter(Boolean).join(' ')),
        });
      }
      if (item.heldFirst) {
        facts.push({
          label: say('gaps.card.fact.the_meeting', 'The meeting'),
          value: say('gaps.card.held', 'held'),
          note: say('gaps.card.fact.took_place_first', '· it took place first'),
        });
      }
      return {
        kind: say('gaps.card.kind.booking_cancelled', 'Called off'),
        how: whenAgo(say('gaps.card.called_off', 'called off'), waiting, say),
        iconPath: CARD_ICON.calendar,
        figure: held
          ? cash(item, deps, item.refundableAmount ?? item.paidAmount)
          : say('gaps.card.nothing_held', 'Nothing held'),
        figureOf: held
          ? say('gaps.card.held_on_off_work', 'still held on work that is not happening')
          : say('gaps.card.hour_free_again', 'and the hour is free again'),
        /* The client's own words only. `note` is the SERVICE on this gap, and
           setting it in quotation marks put a product name in their mouth. */
        words: item.quote ?? undefined,
        why:
          offAt && byOwner
            ? say('gaps.card.you_called_off_at', 'You called it off at {when}').replace('{when}', offAt)
            : offAt && byClient
              ? say('gaps.card.they_called_off_at', 'They called it off at {when}').replace('{when}', offAt)
              : undefined,
        /* Same slot, same reason — `gaps.action.refund` is "Refund it", so
           appending produced "Refund it $111.02". `gaps.refund.approve` is
           the one that takes a figure. */
        primaryLabel: say('gaps.refund.approve', 'Refund {amount}').replace(
          '{amount}',
          cash(item, deps, item.refundableAmount ?? item.paidAmount)
        ),
        primaryAction: 'refund',
        secondaries: [
          {
            label: say('gaps.card.keep_it', 'Keep it'),
            kind: 'confirm',
            note: say('gaps.card.keep_it_cancel_note', 'The money stays with you. The time was held and lost.'),
            commit: say('gaps.confirm', 'Confirm'),
            action: 'handled',
          },
          {
            label: say('gaps.refund.different', 'A different amount'),
            kind: 'action',
            note: say('gaps.card.up_to_held', 'Up to {amount}, which is what is held').replace(
              '{amount}',
              cash(item, deps)
            ),
            commit: say('gaps.refund.approve_short', 'Refund'),
            action: 'refund_dialog',
          },
        ],
        secondLink: { label: say('gaps.open_booking', 'Open the booking'), target: 'booking' },
        factsTitle: say('gaps.card.facts.job_money', 'The job, and the money on it'),
        facts,
        story: storyOf(
          held
            ? step('gaps.card.story.paid', 'paid {date}', item.paidAt)
            : step('gaps.card.story.booked', 'booked {date}', item.bookedAt),
          step('gaps.card.story.called_off', 'called off {date}', item.since),
          held
            ? say('gaps.card.story.money_held', 'money still held')
            : say('gaps.card.story.hour_free', 'the hour is free again')
        ),
        verdict: held
          ? say('gaps.card.verdict.cancelled', 'Money held on work that is off.')
          : undefined,
        because: held
          ? say(
              'gaps.card.because.cancelled',
              'The job is cancelled and the payment has not moved. Sometimes that is right. It is here so the decision gets made rather than forgotten.'
            )
          : undefined,
      };
    }

    case 'delivery_unconfirmed': {
      /*
       * THE LIVE GAP, NOT THE MOCKUP'S.
       *
       * The mockup drew "the client has not confirmed delivery". This gap is
       * "paid, and YOU have not recorded the handover" (definitions.ts), so
       * "Ask them to confirm" would ask the client about a step the owner has
       * not taken. The one real answer is recording it, which is the primary;
       * the duplicate "Confirm it yourself" secondary that did the same press
       * is gone. The agent's view reads the invoice the item now carries.
       */
      const invoiceUnpaid =
        item.invoiceRaised === true && item.invoiceStatus !== 'paid' && item.invoiceStatus !== 'draft';
      const paidSoFar = typeof item.paidAmount === 'number' && item.paidAmount > 0;
      return {
        kind: say('gaps.card.kind.delivery_unconfirmed', 'Not confirmed'),
        /* Counted from the booking, not a handover: none was recorded, so
           "delivered N days ago" contradicted the "Handed over: not yet" fact. */
        how: whenAgo(say('gaps.card.booked_word', 'booked'), waiting, say),
        iconPath: CARD_ICON.doc,
        figure: waiting,
        figureOf: say('gaps.card.since_booked_no_handover', 'since it was booked, with no handover recorded'),
        why: invoiceUnpaid
          ? say('gaps.card.why.delivery_invoice_unpaid', 'An unpaid invoice is probably the same silence')
          : paidSoFar
            ? say('gaps.card.why.delivery_paid', 'Paid for, and the handover was never recorded')
            : undefined,
        primaryLabel: say('gaps.card.confirm_handed_over', 'It was handed over'),
        primaryAction: 'confirm_delivery',
        secondaries: [
          {
            label: say('gaps.card.more_time', 'Give it more time'),
            kind: 'date',
            note: say('gaps.card.when_back_to_you', 'When should this come back to you?'),
            commit: say('gaps.confirm', 'Confirm'),
            action: 'defer',
          },
        ],
        secondLink: { label: say('gaps.open_booking', 'Open the booking'), target: 'booking' },
        factsTitle: say('gaps.card.facts.delivery', 'The work, and what is waiting on it'),
        facts: [
          ...serviceFact(false),
          ...paidFact(),
          {
            label: say('gaps.card.fact.confirmed_by_you', 'Handed over'),
            value: say('gaps.card.not_yet', 'not yet'),
            note: waiting ? say('gaps.card.fact.waiting_for', '· {age} waiting').replace('{age}', waiting) : undefined,
          },
          ...(typeof item.invoiceRaised === 'boolean'
            ? [
                {
                  label: say('gaps.card.fact.invoice', 'Invoice'),
                  value: !item.invoiceRaised
                    ? say('gaps.card.invoice_none', 'none raised')
                    : item.invoiceStatus === 'paid'
                      ? say('gaps.card.invoice_paid', 'raised and paid')
                      : item.invoiceStatus === 'draft'
                        ? say('gaps.card.invoice_draft', 'drafted, not sent')
                        : say('gaps.card.invoice_unpaid', 'raised and unpaid'),
                  note: dot(item.invoiceNumber),
                },
              ]
            : []),
        ],
        story: storyOf(
          step('gaps.card.story.booked', 'booked {date}', item.bookedAt),
          typeof item.paidAmount === 'number' && item.paidAmount > 0
            ? step('gaps.card.story.paid', 'paid {date}', item.paidAt)
            : null,
          say('gaps.card.story.not_confirmed', 'not confirmed')
        ),
        verdict: invoiceUnpaid
          ? say('gaps.card.verdict.delivery_invoice_unpaid', 'The invoice is waiting behind this.')
          : say('gaps.card.verdict.delivery_paid', 'Only the record is missing.'),
        because: invoiceUnpaid
          ? say(
              'gaps.card.because.delivery_invoice_unpaid',
              'Nobody has recorded the handover, and the unpaid invoice beside it is probably the same silence. Confirm it was handed over, then chase the invoice.'
            )
          : say(
              'gaps.card.because.delivery_paid',
              'Nobody has recorded that the work was handed over. If it was, confirm it so the record is complete. If it was not, this is the one to deliver.'
            ),
      };
    }

    /* ── Conversation ─────────────────────────────────────────────────── */
    case 'enquiry_unanswered': {
      /*
       * WHERE IT CAME FROM, named the way the legacy row names it: the agent
       * and the mailbox for an inbox lead, the site's form otherwise. `via`
       * is the only marker that tells the two apart.
       */
      const fromLine =
        item.via === 'inbox_channel'
          ? (() => {
              const key =
                item.viaProvider === 'google-mail'
                  ? 'gaps.via.agent_gmail'
                  : item.viaProvider === 'outlook'
                    ? 'gaps.via.agent_outlook'
                    : 'gaps.via.agent';
              return say(key, say('gaps.via.agent', 'form submission, filed by the agent'));
            })()
          : item.via === 'email_enquiry'
            ? /* A stranger who wrote to the mailbox (Phase A 5a-X). Says plainly
                 that nothing goes to them unless the owner answers (OQ-14). */
              say('gaps.card.via_email_enquiry', 'Came in by email. Nothing is sent to them automatically.')
            : say('gaps.card.via_form', 'Came through the enquiry form on your site');
      const facts: PresentedCard['facts'] = [
        /* The service they named, kept apart from what they wrote. */
        ...(item.serviceInterest
          ? [{ label: say('gaps.card.fact.asked_about', 'Asked about'), value: item.serviceInterest }]
          : []),
        {
          label: say('gaps.card.fact.answered', 'Answered'),
          value: say('gaps.card.not_yet', 'not yet'),
          note: waiting
            ? say('gaps.card.fact.waiting_for', '· {age} waiting').replace('{age}', waiting)
            : undefined,
        },
        /* True by construction: the gap drops anybody who has booked. */
        {
          label: say('gaps.card.fact.known', 'Known to you'),
          value: say('gaps.card.no', 'no'),
          note: say('gaps.card.fact.no_bookings', '· no bookings with you'),
        },
        {
          label: say('gaps.card.fact.where_from', 'Where from'),
          value: fromLine,
          note: item.since ? `· ${when(item.since)}` : undefined,
        },
      ];
      return {
        kind: say('gaps.card.kind.enquiry_unanswered', 'Enquiry waiting'),
        how: whenAgo(say('gaps.card.arrived', 'arrived'), waiting, say),
        iconPath: CARD_ICON.mail,
        figure: waiting,
        figureOf: say('gaps.card.wrote_nobody_answered', 'since {who} wrote in and nobody answered').replace(
          '{who}',
          who
        ),
        words: item.quote ?? item.enquiryMessage ?? item.note ?? undefined,
        why: fromLine,
        primaryLabel: say('gaps.action.answer_client', 'Answer them'),
        primaryAction: 'answer_client',
        secondaries: [
          {
            label: say('gaps.mark_handled', 'Mark as handled'),
            kind: 'confirm',
            note: say('gaps.card.clears_nothing_sent', 'Clears the card. Nothing is sent.'),
            commit: say('gaps.confirm', 'Confirm'),
            action: 'handled',
          },
          {
            label: say('gaps.card.not_for_us', 'Not for us'),
            kind: 'message',
            note: say('gaps.card.what_they_will_be_told', 'What they will be told'),
            commit: say('gaps.card.send_it', 'Send it'),
            action: 'not_for_us',
          },
        ],
        /* Only where there IS a thread. An enquiry from the site's form has
           none, and a second "open" that lands on the client is the first
           link again. */
        secondLink: item.threadId
          ? { label: say('gaps.card.open_thread', 'Open the thread'), target: 'thread' }
          : undefined,
        factsTitle: say('gaps.card.facts.asked_who', 'What they asked, and who they are'),
        facts,
        story: storyOf(
          step('gaps.card.story.wrote', 'wrote {date}', item.since),
          say('gaps.card.story.still_waiting', 'still waiting')
        ),
        verdict: say('gaps.card.verdict.enquiry', 'Worth a real answer today.'),
        because: say(
          'gaps.card.because.enquiry',
          'A first enquiry that waits usually goes somewhere else.'
        ),
        reply: {
          title: say('gaps.card.reply_to_name', 'Your reply to {name}').replace('{name}', first),
          draft: '',
          hint: item.draftBody
            ? say('gaps.card.suggested', 'A suggested start · check it before sending.')
            : '',
        },
      };
    }

    case 'client_reply_waiting': {
      const fromAgent = item.contextKey === 'gaps.from.reply_agent';
      /*
       * THE AGENT'S OWN NOTE, which the card used to drop.
       *
       * The definition splits the row's description into the client's words
       * (`quote`) and what the agent wrote about them (`note`): what it
       * understood, and why it left the message with the owner. The card
       * showed only the generic "could not answer" line, so the one sentence
       * that explains THIS message never reached the owner (seen live on
       * 2026-12-08). `note` falls back to the subject or the quote when the
       * row carries no note of its own, and repeating either here would be a
       * second copy of a line already on the card, so those are not a note.
       */
      const agentNote = item.note?.trim();
      const hasAgentNote =
        Boolean(agentNote) && agentNote !== item.subject?.trim() && agentNote !== item.quote?.trim();
      /*
       * ─────────────────────────────────────────────────────────────────────
       * THE WHOLE STORY AND THE ONE NEXT STEP (ClickUp 1gaepaw148e).
       *
       * Three states, read in this order, each with one sentence saying what
       * to do now:
       *
       *   answered   the owner replied from the card; only closing is left
       *   drafted    the agent wrote a reply that waits for one check
       *   handed     the agent could not answer and said why
       *
       * A row with none of these (no agent behind it, nothing sent) keeps the
       * card it always had: no next-step line.
       * ─────────────────────────────────────────────────────────────────────
       */
      const draftWaiting = Boolean(item.agentDrafted) && Boolean(item.draftBody?.trim());
      /* The agent's reason without its own full stop, so the sentence around it has one. */
      const reasonClause = hasAgentNote ? (agentNote as string).replace(/[.!?。\s]+$/u, '') : '';
      const nextStep = item.answeredAt
        ? say(
            'gaps.card.next.replied',
            'You replied {date}. Mark it handled when the conversation is done.'
          ).replace('{date}', day(item.answeredAt))
        : draftWaiting
          ? say(
              'gaps.card.next.agent_drafted',
              'The agent wrote a reply to {name}. Check it and send it.'
            ).replace('{name}', first)
          : /* A drafted row with no stored draft (filed before `draft_body`)
               is NOT a hand-over, so it gets no "could not answer" line. */
            fromAgent && !item.agentDrafted
            ? reasonClause
              ? say(
                  'gaps.card.next.agent_handed_over_reason',
                  'The agent could not answer this. {reason}. Reply to {name} yourself.'
                )
                  .replace('{reason}', reasonClause)
                  .replace('{name}', first)
              : say(
                  'gaps.card.next.agent_handed_over',
                  'The agent could not answer this. Reply to {name} yourself.'
                ).replace('{name}', first)
            : undefined;
      /*
       * The story from real dates, only the steps that happened. Named where
       * the name is known; the old "they wrote" otherwise.
       */
      const wroteStep = first
        ? item.since
          ? say('gaps.card.story.name_wrote', '{name} wrote {date}')
              .replace('{name}', first)
              .replace('{date}', day(item.since))
          : null
        : step('gaps.card.story.they_wrote', 'they wrote {date}', item.since);
      const agentStep = fromAgent
        ? item.agentDrafted
          ? step('gaps.card.story.agent_drafted', 'the agent drafted a reply {date}', item.agentActedAt)
          : step('gaps.card.story.agent_handed_over', 'the agent passed it to you {date}', item.agentActedAt)
        : null;
      return {
        /*
         * ─────────────────────────────────────────────────────────────────────
         * THE HEADLINE IS THE STATE, NOT THE EVENT THAT STARTED IT.
         *
         * "Client wrote back" is what put the card here, and it stayed as the
         * headline after the owner answered — so a card whose own next line
         * read "you replied on the 13th" was still announcing an unanswered
         * message. Reported on 2026-12-13: "the title what does it mean? the
         * client replied — we responded already."
         *
         * Sending deliberately does not clear the row (see the definition),
         * so the card has a second state and needs a second headline: what is
         * left to do is close the conversation.
         * ─────────────────────────────────────────────────────────────────────
         */
        kind: item.answeredAt
          ? say('gaps.card.kind.client_reply_answered', 'Waiting to be closed')
          : say('gaps.card.kind.client_reply_waiting', 'Client wrote back'),
        how: whenAgo(say('gaps.card.arrived', 'arrived'), waiting, say),
        iconPath: CARD_ICON.mail,
        figure: waiting,
        figureOf: say('gaps.card.since_wrote_back', 'since {who} wrote back').replace('{who}', who),
        nextStep,
        /* What they actually wrote, verbatim, where the agent stored it; the
           model's optional quote on older rows. */
        words: item.clientMessage?.trim() || item.quote || undefined,
        why: item.subject ?? undefined,
        primaryLabel: say('gaps.card.send_the_reply', 'Send the reply'),
        primaryAction: 'answer_client',
        secondaries: [
          {
            label: say('gaps.mark_handled', 'Mark as handled'),
            kind: 'confirm',
            note: say('gaps.card.clears_without_sending', 'Clears the card without sending anything.'),
            commit: say('gaps.confirm', 'Confirm'),
            action: 'handled',
          },
          {
            label: say('gaps.card.reschedule', 'Reschedule'),
            kind: 'date',
            note: say('gaps.card.they_get_email', 'They get an email with the new time'),
            commit: say('gaps.confirm', 'Confirm'),
            action: 'reschedule',
          },
        ],
        secondLink: { label: say('gaps.card.open_thread', 'Open the thread'), target: 'thread' },
        factsTitle: say('gaps.card.facts.asked', 'What they asked, and what it touches'),
        facts: [
          ...(item.subject
            ? [{ label: say('gaps.card.fact.about_subject', 'About'), value: item.subject }]
            : []),
          {
            label: say('gaps.card.fact.answered', 'Answered'),
            value: item.answeredAt ? day(item.answeredAt) : say('gaps.card.not_yet', 'not yet'),
            note: item.answeredAt
              ? undefined
              : waiting
                ? say('gaps.card.fact.waiting_for', '· {age} waiting').replace('{age}', waiting)
                : undefined,
          },
          ...(typeof item.openThreads === 'number' && item.openThreads > 1
            ? [{ label: say('gaps.card.fact.open_threads', 'Open threads'), value: String(item.openThreads) }]
            : []),
          /* Money they still owe, which an answer may touch. */
          ...(typeof item.openMoney === 'number' && item.openMoney > 0
            ? [
                {
                  label: say('gaps.card.fact.open_money', 'Open money'),
                  value: moneyIn(item.openMoney, item.openMoneyCurrency),
                  note: item.openInvoiceNumber
                    ? item.openInvoiceDueDate
                      ? say('gaps.card.fact.invoice_due', '· {invoice}, due {date}')
                          .replace('{invoice}', item.openInvoiceNumber)
                          .replace('{date}', day(item.openInvoiceDueDate))
                      : `· ${item.openInvoiceNumber}`
                    : undefined,
                },
              ]
            : []),
        ],
        story: storyOf(
          wroteStep,
          agentStep,
          item.answeredAt
            ? step('gaps.card.story.you_answered', 'you answered {date}', item.answeredAt)
            : /* "still waiting" only where nothing else happened, so the
                 story always has two steps and never pads one that did. */
              agentStep
              ? null
              : say('gaps.card.story.still_waiting', 'still waiting')
        ),
        /* Only where the agent read it: that is the fact the verdict reports. */
        verdict: fromAgent
          ? item.agentDrafted
            ? say('gaps.card.verdict.reply_drafted', 'The agent wrote a reply for you to check.')
            : say('gaps.card.verdict.reply_waiting', 'The agent could not answer this one.')
          : undefined,
        /* The generic line stays as the headline (and the whole answer when
           there is no note); the note says what this message was about. */
        because: fromAgent && hasAgentNote ? agentNote : undefined,
        reply: {
          title: say('gaps.card.reply_to_name', 'Your reply to {name}').replace('{name}', first),
          draft: '',
          /*
           * Say what the text in the box IS. The agent's own reply is not "a
           * suggested start": that wording belongs to the holding reply on a
           * handed-over message.
           *
           * ───────────────────────────────────────────────────────────────────
           * AND NOTHING AT ALL ONCE THE REPLY HAS GONE.
           *
           * This read the draft alone, so after the owner answered the box
           * collapsed to "you replied 3 minutes ago" with "check it before
           * sending" printed directly underneath it — the card contradicting
           * itself about a message that was already with the client. Seen live
           * on 2026-12-13. The draft is still on the row (sending does not
           * delete it), which is why its presence cannot be the test.
           * ───────────────────────────────────────────────────────────────────
           */
          hint: item.answeredAt
            ? ''
            : draftWaiting
              ? say(
                  'gaps.card.agent_draft_hint',
                  'Written by the agent from your service list. Check it before sending.'
                )
              : item.draftBody
                ? say('gaps.card.suggested', 'A suggested start · check it before sending.')
                : '',
        },
      };
    }

    case 'client_needs_a_word': {
      const concerns = item.concerns ?? [];
      const persisted = concerns.find(c => c.key === 'persistence');
      const weeks =
        persisted && persisted.count >= 2
          ? persisted.count
          : item.since
            ? Math.floor((Date.now() - new Date(item.since).getTime()) / (7 * 86400000))
            : 0;
      const facts: PresentedCard['facts'] = concerns.map(c => ({
        label: say(`gaps.card.fact.concern.${c.key}`, CONCERN_LABEL[c.key] ?? c.key),
        /* The drawer badge's own sentence, so one set of words describes a
           client wherever they appear. */
        value: say(`client.concern.${c.key}`, String(c.count))
          .replace('{count}', String(c.count))
          .replace('{of}', String(c.of ?? '')),
      }));
      /* PASS 2: the run of trouble counted, each only where it was read. */
      if (typeof item.clientRefunds === 'number' && item.clientRefunds > 0) {
        facts.push({ label: say('gaps.card.fact.refunds', 'Refunds'), value: String(item.clientRefunds) });
      }
      if (typeof item.clientCancellations === 'number' && item.clientCancellations > 0) {
        facts.push({
          label: say('gaps.card.fact.cancellations', 'Cancellations'),
          value: String(item.clientCancellations),
          note: item.lastCancellationAt
            ? say('gaps.card.fact.last_on', '· the last on {date}').replace('{date}', day(item.lastCancellationAt))
            : undefined,
        });
      }
      if (typeof item.clientUpcoming === 'number') {
        facts.push({
          label: say('gaps.card.fact.still_booked', 'Still booked'),
          value:
            item.clientUpcoming === 0
              ? say('gaps.card.nothing', 'nothing')
              : item.clientUpcoming === 1
                ? say('gaps.card.one_session', '1 session')
                : say('gaps.card.n_sessions', '{n} sessions').replace('{n}', String(item.clientUpcoming)),
          note: item.upcomingDates && item.upcomingDates.length > 0
            ? dot(item.upcomingDates.map(iso => day(iso)).join(', '))
            : undefined,
        });
      }
      facts.push(...clientPaidFact('gaps.card.fact.spent', 'Spent with you'));
      return {
        kind: say('gaps.card.kind.client_needs_a_word', 'Worth a word'),
        how:
          weeks >= 2
            ? say('gaps.card.last_n_weeks', 'across the last {n} weeks').replace('{n}', String(weeks))
            : say('gaps.card.recent_weeks', 'across the last few weeks'),
        iconPath: CARD_ICON.mail,
        figure: concerns.length > 0 ? String(concerns.length) : say('gaps.card.kind.client_needs_a_word', 'Worth a word'),
        figureOf:
          concerns.length > 0
            ? say('gaps.card.things_going_wrong', 'things keep going wrong, all for {who}').replace('{who}', who)
            : who,
        why: say('gaps.card.nothing_broken', 'Nothing is broken; this is a pattern worth noticing'),
        primaryLabel: say('gaps.card.write_to_them', 'Write to them'),
        primaryAction: 'write_to_client',
        secondaries: [
          {
            label: say('gaps.card.nothing_to_say', 'Nothing to say'),
            kind: 'confirm',
            note: say('gaps.card.clears_nothing_sent', 'Clears the card. Nothing is sent.'),
            commit: say('gaps.confirm', 'Confirm'),
            action: 'nothing_to_say',
          },
          {
            label: say('gaps.card.remind_later', 'Remind me later'),
            kind: 'date',
            note: say('gaps.card.when_back', 'When should this come back?'),
            commit: say('gaps.confirm', 'Confirm'),
            action: 'defer',
          },
        ],
        secondLink: { label: say('gaps.lead.open_contact', 'Open the client'), target: 'client' },
        factsTitle: say('gaps.card.facts.run', 'The run of trouble'),
        facts,
        verdict: say('gaps.card.verdict.needs_a_word', 'Nothing here is broken and nothing needs fixing.'),
        because: say(
          'gaps.card.because.needs_a_word',
          'A short, human message at this point tends to keep somebody who would otherwise quietly stop booking.'
        ),
        reply: {
          title: say('gaps.card.note_to_name', 'Your note to {name}').replace('{name}', first),
          draft: '',
          hint: '',
        },
      };
    }

    /* ── Intake ───────────────────────────────────────────────────────── */
    case 'intake_outstanding': {
      const facts: PresentedCard['facts'] = [];
      if (item.bookingWhen) {
        const rel = relativeDay(item.bookingWhen);
        facts.push({
          label: say('gaps.card.fact.the_session', 'The session'),
          value: when(item.bookingWhen),
          note:
            rel === 'today'
              ? say('gaps.card.fact.today', '· today')
              : rel === 'tomorrow'
                ? say('gaps.card.fact.tomorrow', '· tomorrow')
                : undefined,
        });
      }
      if (item.since) {
        facts.push({
          label: say('gaps.card.fact.form_sent', 'Form sent'),
          value: day(item.since),
          note: item.intakeRemindedAt
            ? say('gaps.card.fact.reminded_on', '· reminded {date}').replace('{date}', day(item.intakeRemindedAt))
            : undefined,
        });
      }
      facts.push({
        label: say('gaps.card.fact.returned', 'Returned'),
        value: say('gaps.card.not_yet', 'not yet'),
        note: waiting ? `· ${waiting}` : undefined,
      });
      facts.push(...paidFact());
      return {
        kind: say('gaps.card.kind.intake_outstanding', 'Form not returned'),
        how: whenAgo(say('gaps.card.sent', 'sent'), waiting, say),
        iconPath: CARD_ICON.doc,
        figure: item.bookingWhen
          ? relativeDay(item.bookingWhen) === 'today'
            ? say('gaps.card.today_figure', 'Today')
            : relativeDay(item.bookingWhen) === 'tomorrow'
              ? say('gaps.card.tomorrow_figure', 'Tomorrow')
              : day(item.bookingWhen)
          : say('gaps.card.soon_figure', 'Soon'),
        figureOf: say('gaps.card.form_not_back', 'and the form for it has not come back'),
        why: say('gaps.card.you_carry_cost', 'The client is the blocker; you carry the cost'),
        primaryLabel: say('gaps.card.ask_again', 'Ask again'),
        primaryAction: 'chase_intake',
        secondaries: [
          {
            label: say('gaps.card.go_without', 'Go ahead without it'),
            kind: 'confirm',
            note: say('gaps.card.go_without_note', 'Clears the card. The session runs as booked.'),
            commit: say('gaps.confirm', 'Confirm'),
            action: 'go_without',
          },
          {
            label: say('gaps.card.reschedule', 'Reschedule'),
            kind: 'date',
            note: say('gaps.card.they_get_email', 'They get an email with the new time'),
            commit: say('gaps.confirm', 'Confirm'),
            action: 'reschedule',
          },
        ],
        secondLink: { label: say('gaps.open_booking', 'Open the booking'), target: 'booking' },
        factsTitle: say('gaps.card.facts.intake', 'The session, and the form behind it'),
        facts,
        story: storyOf(
          step('gaps.card.story.sent', 'sent {date}', item.intakeSentAt ?? item.since),
          step('gaps.card.story.reminded', 'reminded {date}', item.intakeRemindedAt),
          say('gaps.card.story.not_returned', 'still not returned')
        ),
        verdict: say('gaps.card.verdict.intake', 'You are the one who walks in unprepared.'),
        because: say(
          'gaps.card.because.intake',
          'The client is the blocker but you carry the cost, and going ahead without it is a real choice.'
        ),
      };
    }

    /* ── A send held for the owner's OK (slice 7, A2-R4) ─────────────── */
    case 'held_for_approval': {
      const held = item.held;
      const expired = held?.state === 'expired';
      const facts: PresentedCard['facts'] = [];
      if (who) facts.push({ label: say('held.fact.client', 'Client'), value: who });
      if (item.subject) facts.push({ label: say('held.fact.message', 'The message'), value: item.subject });
      if (typeof item.value === 'number') {
        facts.push({ label: say('held.fact.amount', 'Amount'), value: deps.money(item.value, item.currency) });
      }
      if (held?.sender) {
        const nameKey = senderLabelKey(held.sender as Parameters<typeof senderLabelKey>[0]);
        const named = nameKey ? t(nameKey) : '';
        facts.push({
          label: say('held.fact.sender', 'Would have sent it'),
          value: named && named !== nameKey ? named : say('held.sender.automatic', 'An automatic sender'),
        });
      }
      /* Short and concrete (slice 8): the usual amount beside "more than twice",
         the history threshold beside "not enough history". Codes without their
         own line read the generic one. */
      const heldReasonLine = (reason: string): string => {
        const generic = say('held.reason.generic', 'It needs your eye before it goes.');
        const usual = held?.usual;
        if (reason === 'amount_over_normal' && typeof usual === 'number') {
          return say('held.reason.amount_over_normal_usual', 'More than twice your usual amount of {usual}.').replace(
            '{usual}',
            deps.money(usual, item.currency)
          );
        }
        if (reason === 'not_enough_history') {
          return say(
            'held.reason.not_enough_history',
            'Not enough history yet: fewer than {count} paid invoices or payments in this currency.'
          ).replace('{count}', String(MIN_PAID_INVOICES));
        }
        return say(`held.reason.${reason}`, generic);
      };
      const why = (held?.reasons ?? [])
        .map(heldReasonLine)
        .filter((line, index, all) => all.indexOf(line) === index);
      if (why.length > 0) facts.push({ label: say('held.fact.why', 'Why it waits'), value: why.join(' ') });
      if (held?.expiresAt && !expired) {
        facts.push({ label: say('held.fact.expires', 'Not sent unless you say so by'), value: when(held.expiresAt) });
      }
      return {
        kind: expired ? say('held.expired', "Not sent: you didn't get to it") : say('held.title', 'Waiting for your OK'),
        how: whenAgo(say('held.held', 'held'), waiting, say),
        iconPath: CARD_ICON.send,
        figure: typeof item.value === 'number' ? cash(item, deps) : item.subject || who,
        figureOf: who
          ? say('held.figure_of', 'to {name}').replace('{name}', who)
          : say('held.figure_of_client', 'to a client'),
        why: expired ? say('held.expired', "Not sent: you didn't get to it") : why[0],
        primaryLabel: say('held.send', 'Send'),
        primaryAction: 'send_held',
        secondaries: [],
        factsTitle: say('held.facts', 'What would have gone out'),
        facts,
        nothingToSend: say('held.in_app_only', 'You decide here, in the app. Nothing goes out until you do.'),
      };
    }

    case 'refund_not_completed': {
      /*
       * Money fix B #6A. Report only: no button moves money from here (SA Q-4).
       * The figure is this refund's own amount in its own currency. The line
       * under it says which end it came to; the next step names where to act.
       */
      const unconfirmed = item.contextKey === 'gaps.context.refund_unconfirmed';
      return {
        kind: say('gaps.card.kind.refund_not_completed', 'Refund not completed'),
        how: whenAgo(say('gaps.card.refund_asked', 'asked'), waiting, say),
        iconPath: CARD_ICON.undo,
        figure: cash(item, deps),
        figureOf: unconfirmed
          ? say('gaps.card.refund_unconfirmed', 'to {who}, not confirmed by Stripe yet').replace('{who}', who)
          : say('gaps.card.refund_failed', 'to {who}, did not go through').replace('{who}', who),
        nextStep: unconfirmed
          ? say(
              'gaps.card.refund_unconfirmed_next',
              'Do not refund again yet. Check the payment in your Stripe dashboard, then open the payment here.'
            )
          : say(
              'gaps.card.refund_failed_next',
              'The money is still with you. Open the payment to refund again, or tell the client.'
            ),
        primaryLabel: say('gaps.open', 'Open it'),
        primaryAction: 'open',
        secondaries: [],
        factsTitle: say('gaps.card.facts.detail', 'Detail'),
        facts: moneyFacts(item, deps),
      };
    }

    case 'plan_ended_unclear': {
      /*
       * Money fix A-F3. Two answers: "Keep billing" here (lifts the biller's
       * hold, SA code review finding 1), or close it with Stop plan on the
       * booking. The figure is what is still open on this plan, in its own
       * currency. Worded so it is true whatever Stripe said (finding 6).
       */
      return {
        kind: say('gaps.card.kind.plan_ended_unclear', 'Payment plan ended in Stripe'),
        how: whenAgo(say('gaps.card.plan_ended', 'ended'), waiting, say),
        iconPath: CARD_ICON.undo,
        figure: cash(item, deps),
        figureOf: say('gaps.card.plan_ended_unclear', "still unpaid on {who}'s plan").replace('{who}', who),
        nextStep: say(
          'gaps.card.plan_ended_unclear_next',
          'Stripe stopped this plan and we cannot tell whether you meant to. Nothing is billed or closed until you decide: keep billing, or open the booking and stop the plan to close what is left.'
        ),
        primaryLabel: say('gaps.card.plan_keep_billing', 'Keep billing'),
        primaryAction: 'keep_billing',
        secondaries: [],
        factsTitle: say('gaps.card.facts.detail', 'Detail'),
        facts: moneyFacts(item, deps),
      };
    }

    default: {
      /*
       * A gap id added to the registry and not to this switch.
       *
       * It renders rather than throws, because a new gap type must not take the
       * whole card down — but it renders bare, which is loud enough to be found
       * in review. `never` makes it a compile error first, which is where it
       * should be caught.
       */
      const unreached: never = gapId;
      return {
        kind: String(unreached),
        how: whenAgo(say('gaps.card.arrived', 'arrived'), waiting, say),
        iconPath: CARD_ICON.doc,
        figure: cash(item, deps),
        figureOf: item.subject || '',
        primaryLabel: say('gaps.open', 'Open it'),
        primaryAction: 'open',
        secondaries: [],
        factsTitle: say('gaps.card.facts.detail', 'Detail'),
        facts: moneyFacts(item, deps),
      };
    }
  }
}
