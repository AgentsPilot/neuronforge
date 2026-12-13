// types/portal.ts

import type { PublicBookingSummary } from '@/components/public/AppointmentCard';
import type { RefundableBooking } from '@/lib/payments/refundableBookings';

/**
 * What `GET /api/book/manage/[token]` returns, declared once.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS IS NOT LEFT TO EACH SIDE
 *
 * The route built this shape and the portal page re-declared it by hand, and
 * the two had already drifted in both directions:
 *
 *   · the route emits `plan.periods[].label` — the milestone's NAME, the thing
 *     that lets a client tell which payment a refund came off — and the page
 *     RENDERS it, but the page's own copy of the type never declared it. The
 *     field worked only because the value arrives at runtime regardless of
 *     what the type says.
 *   · the route emits `refundedAt`, and nothing renders it at all.
 *
 * Neither is a crash, which is the problem: a hand-copied type is wrong
 * silently, and the next person to add a field has no reason to believe the
 * other side knows about it.
 *
 * Type-only and isomorphic — no server imports, no repository imports — for
 * the same reason `lib/i18n/public-pages.ts` is: the page that consumes it is
 * a client component.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/**
 * One meeting of a package, as the portal lists it.
 *
 * Each row carries its OWN signed token, so Cancel and Reschedule reach the
 * same routes as a single booking and are judged by the same rule. `canModify`
 * is the server's answer and `tooSoon` is why it said no, so the page never
 * offers an action that is about to be refused.
 */
export interface PortalPackageMeeting {
  id: string;
  /** The agreement's own numbering — never derived from an instalment count. */
  occurrenceNumber: number | null;
  startTime: string | null;
  endTime: string | null;
  status: string;
  /**
   * What actually happened: `held`, `no_show`, `cancelled`, or null while
   * nobody has said.
   *
   * `status` above cannot carry it. A session has no status of its own, so the
   * route derives one from `settleable()`, which deliberately leaves a no-show
   * OPEN — a missed session is unresolved and picking another time is the right
   * next move. That makes a missed session arrive as `confirmed`, and without
   * this field the list drew it as an ordinary upcoming hour.
   */
  meetingStatus: string | null;
  /**
   * Something already stands in for this hour, so it must not be moved again:
   * the client would end up holding both the replacement and whatever this one
   * moved to. Reported separately from `canModify` so the row can say WHY the
   * action is withheld.
   */
  alreadyReplaced: boolean;
  /**
   * This session has been moved at least once — `occurrence_number > 1`, which
   * counts ATTEMPTS at one session.
   *
   * Not to be confused with `occurrenceNumber` above, which carries the SESSION
   * number (the "4" in "session 4 of 8"). The list shows only the current
   * attempt, so without this there is no sign the hour on screen is not the one
   * the client was originally given.
   */
  wasMoved: boolean;
  /**
   * A make-up on an ordinary one-meeting booking, not a session of a package
   * (`isPackageBooking`). The page reads it as "your meeting", with no number.
   * Optional so an older payload reads as a package, as it always did.
   */
  singleBooking?: boolean;
  canModify: boolean;
  tooSoon: boolean;
  token: string;
  /**
   * Which session this is, for the reschedule route.
   *
   * A package is one booking with N meetings, so a session has no booking and
   * therefore no token of its own: `token` names the session's CONTAINER and
   * this says which of its hours. The route refuses a meeting that is not that
   * booking's, so the pair is the whole of the authorisation.
   */
  meetingId: string;
  isCurrent: boolean;
}

/**
 * Where the quote stands, for a booking that produced one.
 *
 * Absent entirely when none was raised. Looked up on existence rather than on
 * `sale_mode`, because an owner can raise a quote against an ordinary booking
 * and the client must still see it.
 */
export interface PortalQuote {
  status: string;
  total: number | null;
  currency: string | null;
  /** Null while the quote is a draft: a link would show unfinished work. */
  token: string | null;
}

/**
 * One payment of a plan.
 *
 * Ordered by `installment_number`, the agreement's own order — sorting by due
 * date put a milestone (which has no due date) first and attached a refund to
 * the wrong row.
 */
export interface PortalPlanPeriod {
  number: number;
  /**
   * The milestone's NAME. "1." and "2." cannot tell a client which payment a
   * refund came off; "on completion" can. Null on a uniform instalment plan,
   * where the number is the whole name.
   *
   * This is the field the page rendered while its local type denied it.
   */
  label?: string | null;
  amount: number;
  /**
   * `pending | billed | paid | overdue | cancelled`
   * (`lib/repositories/PaymentPlanRepository.ts:55`). Left as a string because
   * the column is plain TEXT with no CHECK and has carried values the union
   * did not know about.
   */
  status: string;
  /** Null for a milestone: it falls due when the work is done. */
  dueDate: string | null;
  /**
   * When it was settled. Null while unpaid.
   *
   * A different date from `dueDate`, and the one that matters once money has
   * moved: the card showed "due 23 November" beside "paid" on money that
   * arrived on 9 October, and showed no date at all for the milestone, which
   * has no due date by design.
   */
  paidAt?: string | null;
  refunded?: number | null;
}

/** What is owed or has been paid, however this booking was sold. */
export interface PortalPayment {
  /** `refunded` is checked FIRST: money that went back is the latest fact. */
  state: 'paid' | 'due' | 'refunded' | 'none';
  amount: number | null;
  currency: string | null;
  /** The soonest deadline across everything owing; null when none has one. */
  dueDate: string | null;
  overdue: boolean;
  /** Set on a PARTIAL refund too, which leaves `state` at 'paid'. */
  refunded?: number | null;
  refundedAt?: string | null;
  plan: {
    paid: number;
    total: number;
    periods?: PortalPlanPeriod[] | null;
  } | null;
  /**
   * Only where money is genuinely outstanding AND an invoice exists to pay
   * against. An agreed-but-unbilled quote stage counts toward the balance and
   * correctly yields no link.
   */
  payUrl?: string | null;
  /**
   * The invoice behind `payUrl`, so the portal can take the payment in place.
   *
   * Same invoice, same conditions — it is set and cleared together with the
   * URL, because a page offering to collect against an invoice the balance
   * does not cover would be the portal charging for something it is not
   * showing.
   */
  invoiceId?: string | null;
  /**
   * The signed token for that invoice.
   *
   * `/invoice/[id]` and its payment endpoint no longer accept a bare id except
   * while the invoice is new, so the in-portal card presents this the same way
   * a link from an email does.
   */
  invoiceToken?: string | null;
}

/** Whether there is a form to fill in, and whether it is done. */
export interface PortalIntake {
  required: boolean;
  completed: boolean;
}

/** The booking itself. Extends the shape `AppointmentCard` already defines. */
export interface PortalBooking extends PublicBookingSummary {
  id: string;
  clientName: string;
  clientEmail: string;
  status: string;
  /**
   * What the owner recorded as having happened: `held`, `no_show`,
   * `cancelled`, or null while nobody has said.
   *
   * Separate from `status`, which is the lifecycle (pending → confirmed →
   * completed) and is NOT updated when an outcome is marked. Anything telling
   * the client what state their appointment is in has to prefer this one, or
   * it reports a finished meeting as confirmed.
   */
  meetingStatus: string | null;
  paymentStatus: string;
  notes: string | null;
  canReschedule: boolean;
  canCancel: boolean;
  /** Null for a product purchase — no appointment to count down to. */
  hoursUntilBooking: number | null;
  /** False for a product purchase: nothing about it is scheduled. */
  isScheduled?: boolean;
  /**
   * The package this meeting belongs to, when it belongs to one.
   *
   * A package is a dateless CONTAINER booking plus one child per session, and
   * neither is the subject: what the client agreed to was the consultation
   * where the quote was accepted. `proposals.package_booking_id` names the
   * package each accepted quote created, so this is that proposal's booking —
   * the same host the CRM drawer's `foldPackageMeetings` folds the sessions
   * into.
   *
   * The container itself where a quote was sold cold and there is no booking
   * behind it; dateless, which the card renders by leading with the name.
   *
   * Null for an ordinary booking and for a product, which are their own
   * subject and have no parent to defer to.
   */
  parent?: {
    id: string;
    status: string;
    /** The package's own outcome; see `meetingStatus` above. */
    meetingStatus: string | null;
    startTime: string | null;
    endTime: string | null;
    timezone: string | null;
    serviceName: string | null;
    durationMinutes: number | null;
  } | null;
}

/** The whole successful response. */
export interface PortalResponse {
  success: true;
  booking: PortalBooking;
  /** Absent, not null, when no quote was raised. */
  quote?: PortalQuote;
  /** True only when the service promises one and none exists yet. */
  awaitingQuote: boolean;
  payment: PortalPayment;
  intake: PortalIntake;
  /** Empty for an ordinary booking; the siblings when this is a package. */
  meetings: PortalPackageMeeting[];
  /**
   * What this client could ask to have refunded, by booking. The route has
   * sent it since the refund-request work, but the type never named it, so the
   * route's response literal failed the typecheck (TS2353). Empty when nothing
   * paid can be returned.
   */
  refundableBookings: RefundableBooking[];
}
