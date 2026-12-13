/**
 * What each Needs-you action is, as a job: the one map the card, the routes
 * and the guards read (SA ruling SR-13, Learning Loop Phase A).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE MAP, NOT TWO.
 *
 * The workplan first put a `NEEDS_YOU_SEND_JOBS` map beside the card's
 * `endpointFor` and a `NEEDS_YOU_REACTIONS` map beside the reaction routes.
 * Two maps keyed by the same action drift, and server code may not import a
 * `'use client'` component. So this is one record in a pure module, keyed by
 * every `GapAction`, which makes a new action a type error until it is mapped.
 *
 *   jobId     the client job a press does (J-R8: an owner press is the owner
 *             acting; from slice 5 it records an `owner` decision for this job
 *             and supersedes a queued automatic send). `'none'` where the
 *             press sends nothing to a client: it navigates, records, or only
 *             opens a screen where the owner decides.
 *
 *   reaction  (slice 6, A1-R5) what the press records in the one reaction
 *             store, and WHICH ROUTE records it. `opens_a_screen` where the
 *             press only navigates: the owner decides on the screen it opens
 *             (the drawer, the quote builder), which is not a Needs-you
 *             surface, so no reaction is recorded there (SA SR-9).
 *
 * The presses that are not a `GapAction` (the secondaries and handlers
 * outside `endpointFor`, "Not now") are `NEEDS_YOU_HANDLER_REACTIONS` below, in
 * this same module, keyed by their own closed union.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/gaps/actions
 */

import type { GapAction, GapId } from './types';
import type { JobId } from '@/lib/business-os/jobs/jobs';
/* Type only, erased at build: this module is read by the card in the browser. */
import type { OwnerReaction } from '@/lib/repositories/types';

/**
 * What one Needs-you press records (A1-R5, slice 6).
 *
 *   recorded         `route` records `reaction` (plus `subReason`) through
 *                    `recordNeedsYouReaction`, after its own action succeeded,
 *                    only when the request names the Needs-you item (SR-9).
 *                    `byDraftOutcome`: the reply routes map `draftOutcome.ts`
 *                    onto approved / edited instead (A1-R9).
 *   opens_a_screen   the press navigates; nothing is recorded (see header).
 */
export type NeedsYouReactionSpec =
  | {
      kind: 'recorded';
      reaction: OwnerReaction;
      subReason?: string;
      byDraftOutcome?: true;
      /** The route file that records it. The guard reads this file. */
      route: string;
    }
  | { kind: 'opens_a_screen'; reason: string };

export interface NeedsYouActionSpec {
  jobId: JobId | 'none';
  reaction: NeedsYouReactionSpec;
}

const SCREEN = (reason: string): NeedsYouReactionSpec => ({ kind: 'opens_a_screen', reason });
const RECORDED = (route: string, reaction: OwnerReaction = 'approved'): NeedsYouReactionSpec => ({
  kind: 'recorded',
  reaction,
  route,
});

export const NEEDS_YOU_ACTIONS: Readonly<Record<NonNullable<GapAction>, NeedsYouActionSpec>> = {
  /* `/api/crm/contacts/[id]/send-booking-link` (S-17). */
  send_booking_link: {
    jobId: 'lead_enquiry',
    reaction: RECORDED('app/api/crm/contacts/[id]/send-booking-link/route.ts'),
  },
  /* `/api/scheduling/bookings/[id]/cancel`, client notice (S-32). */
  cancel_booking: {
    jobId: 'booking_cancel',
    reaction: RECORDED('app/api/scheduling/bookings/[id]/cancel/route.ts'),
  },
  /* `RefundModal` → `/api/payments/refunds`, client notice (S-33). */
  refund: { jobId: 'refund', reaction: RECORDED('app/api/payments/refunds/route.ts') },
  /* Navigates to the quote editor; the send is a later `send_quote`. */
  write_quote: { jobId: 'none', reaction: SCREEN('opens the quote builder; the owner decides there') },
  /* `/api/business-os/proposals/[id]/send` (S-11). */
  send_quote: {
    jobId: 'quote_first_send',
    reaction: RECORDED('app/api/business-os/proposals/[id]/send/route.ts'),
  },
  /* `/api/scheduling/bookings/[id]/intake` (S-24). */
  chase_intake: {
    jobId: 'intake_chase',
    reaction: RECORDED('app/api/scheduling/bookings/[id]/intake/route.ts'),
  },
  /* `/api/payments/invoices/[id]/chase` (S-5). */
  chase_payment: {
    jobId: 'invoice_chase',
    reaction: RECORDED('app/api/payments/invoices/[id]/chase/route.ts'),
  },
  /* `/api/payments/invoices/[id]/send` (S-6). */
  deliver_invoice: {
    jobId: 'invoice_delivery',
    reaction: RECORDED('app/api/payments/invoices/[id]/send/route.ts'),
  },
  /* `/api/business-os/proposals/[id]/remind` (S-10). */
  chase_quote: {
    jobId: 'quote_follow_up',
    reaction: RECORDED('app/api/business-os/proposals/[id]/remind/route.ts'),
  },
  /* The reply box, `/api/business-os/gaps/reply` `send` / `write` (S-29). */
  answer_client: {
    jobId: 'client_reply',
    reaction: {
      kind: 'recorded',
      reaction: 'approved',
      byDraftOutcome: true,
      route: 'app/api/business-os/gaps/reply/route.ts',
    },
  },
  /*
   * `/api/business-os/proposals/[id]/extend`: emails the client only when the
   * owner asks it to, through `sendQuoteReminder` with the `extended` variant
   * (found while completing the sender list, task 4.7). The quote job.
   */
  extend_quote: {
    jobId: 'quote_follow_up',
    reaction: RECORDED('app/api/business-os/proposals/[id]/extend/route.ts'),
  },
  /* Navigates: the owner marks a phase done on the booking. */
  bill_stage: { jobId: 'none', reaction: SCREEN('opens the booking; the phase is marked done in the drawer') },
  /* Navigates: the owner says what happened at a meeting. */
  mark_meeting: { jobId: 'none', reaction: SCREEN('opens the booking; one of three answers is chosen there') },
  /* Navigates: raising an invoice decides an amount and a date. */
  send_invoice: { jobId: 'none', reaction: SCREEN('opens the booking; the amount and date are decided there') },
  /* Navigates: the owner confirms a handover. */
  mark_delivered: { jobId: 'none', reaction: SCREEN('opens the booking; the handover is confirmed there') },
  /*
   * Money fix A-F3: lifts the hold on a plan Stripe ended without a clear
   * reason, so the biller invoices it. Sends nothing to the client itself.
   */
  keep_billing: {
    jobId: 'none',
    reaction: RECORDED('app/api/business-os/payment-plans/[id]/keep-billing/route.ts'),
  },
};

/** The job a Needs-you press does, or null when it sends nothing to a client. */
export function jobForNeedsYouAction(action: GapAction): JobId | null {
  if (!action) return null;
  const spec = NEEDS_YOU_ACTIONS[action];
  return spec && spec.jobId !== 'none' ? spec.jobId : null;
}

/**
 * The Needs-you presses that are not a `GapAction`: the secondaries and the
 * handlers outside `endpointFor`, and the generic "Not now" (A1-R5, A1-R7,
 * A1-R8). Keyed by a closed union, so a new handler is a type error until it
 * says what it records. `jobId` is the press's own job: recorded in `job_id`
 * only when the row names no action. It never enters the recommendation type,
 * which is always the row's (`needsYouRecommendationType`, SA CR6-1).
 */
export type NeedsYouHandlerAction =
  | 'not_now'
  | 'discard_draft'
  | 'reply_handled'
  | 'mark_held'
  | 'mark_no_show'
  | 'mark_paid'
  | 'keep_payment'
  | 'keep_after_refund'
  | 'acknowledge_chase'
  | 'refund_request_handled'
  | 'refund_request_declined'
  | 'stop_queued_reply'
  | 'hurry_queued_reply'
  /* A send held for the owner's OK (slice 7, A2-R5): Send, Edit and send, Don't send. */
  | 'send_held'
  | 'edit_and_send_held'
  | 'dont_send_held';

export const NEEDS_YOU_HANDLER_REACTIONS: Readonly<
  Record<NeedsYouHandlerAction, { jobId: JobId | 'none'; reaction: Extract<NeedsYouReactionSpec, { kind: 'recorded' }> }>
> = {
  /* "Not now" on any row (A1-R7): hidden until the next business-local day. */
  not_now: {
    jobId: 'none',
    reaction: { kind: 'recorded', reaction: 'dismissed', subReason: 'not_now', route: 'app/api/business-os/gaps/hide/route.ts' },
  },
  /* The agent's draft thrown away (A1-R8). */
  discard_draft: {
    jobId: 'client_reply',
    reaction: { kind: 'recorded', reaction: 'dismissed', subReason: 'draft_discarded', route: 'app/api/business-os/gaps/reply/route.ts' },
  },
  /* "Handled" on a waiting client mail. */
  reply_handled: {
    jobId: 'client_reply',
    reaction: { kind: 'recorded', reaction: 'approved', route: 'app/api/business-os/gaps/reply/route.ts' },
  },
  /* Mark held, confirm delivery: both are `.../complete`. */
  mark_held: {
    jobId: 'none',
    reaction: { kind: 'recorded', reaction: 'approved', route: 'app/api/scheduling/bookings/[id]/complete/route.ts' },
  },
  mark_no_show: {
    jobId: 'none',
    reaction: { kind: 'recorded', reaction: 'approved', route: 'app/api/scheduling/bookings/[id]/no-show/route.ts' },
  },
  mark_paid: {
    jobId: 'none',
    reaction: { kind: 'recorded', reaction: 'approved', route: 'app/api/payments/invoices/[id]/mark-paid/route.ts' },
  },
  keep_payment: {
    jobId: 'none',
    reaction: { kind: 'recorded', reaction: 'approved', route: 'app/api/scheduling/bookings/[id]/keep-payment/route.ts' },
  },
  keep_after_refund: {
    jobId: 'none',
    reaction: { kind: 'recorded', reaction: 'approved', route: 'app/api/scheduling/bookings/[id]/keep-after-refund/route.ts' },
  },
  /* "Understood" on a late invoice the chaser still works. */
  acknowledge_chase: {
    jobId: 'invoice_chase',
    reaction: { kind: 'recorded', reaction: 'approved', route: 'app/api/business-os/gaps/acknowledge/route.ts' },
  },
  /* A refund request (and `assess_refund_requests`' recommendation) answered. */
  refund_request_handled: {
    jobId: 'refund',
    reaction: { kind: 'recorded', reaction: 'approved', route: 'app/api/business-os/refund-requests/decide/route.ts' },
  },
  refund_request_declined: {
    jobId: 'refund',
    reaction: { kind: 'recorded', reaction: 'dismissed', subReason: 'declined', route: 'app/api/business-os/refund-requests/decide/route.ts' },
  },
  /* A queued enquiry reply stopped or sent now (`/api/business-os/leads/[id]`). */
  stop_queued_reply: {
    jobId: 'lead_enquiry',
    reaction: { kind: 'recorded', reaction: 'dismissed', subReason: 'stopped', route: 'app/api/business-os/leads/[id]/route.ts' },
  },
  hurry_queued_reply: {
    jobId: 'lead_enquiry',
    reaction: { kind: 'recorded', reaction: 'approved', subReason: 'sent_now', route: 'app/api/business-os/leads/[id]/route.ts' },
  },
  /*
   * A held send (slice 7, A2-R5): approved / edited / dismissed. `jobId` here
   * is a placeholder: the held route always records the DECISION's own job
   * and sender (`heldSend` on the record), whatever the press says.
   */
  send_held: {
    jobId: 'none',
    reaction: { kind: 'recorded', reaction: 'approved', route: 'app/api/business-os/held-sends/[id]/route.ts' },
  },
  edit_and_send_held: {
    jobId: 'none',
    reaction: { kind: 'recorded', reaction: 'edited', route: 'app/api/business-os/held-sends/[id]/route.ts' },
  },
  dont_send_held: {
    jobId: 'none',
    reaction: { kind: 'recorded', reaction: 'dismissed', subReason: 'dont_send', route: 'app/api/business-os/held-sends/[id]/route.ts' },
  },
};

/** The facts of one row that can change which action it recommends. */
export interface RowActionFacts {
  /** What the booking holds; a positive figure is money held. */
  value?: number | null;
  /** A payment plan still charging this client. */
  planLive?: boolean | null;
}

/**
 * The action ONE ROW recommends: the single per-row rule, read by the card's
 * `actionFor` (what the button does) and by the gaps GET (what the day's
 * exposure records), so a row's exposure and its reactions carry one type
 * (A1-R2, SA CR6-1).
 *
 * Every gap has one answer except `booking_cancelled`: if money is held or a
 * plan is live, the business owes it back (`refund`); otherwise the hour is
 * free again (`send_booking_link`). A live plan wins over an empty balance.
 * Pure.
 */
export function rowActionFor(
  gapId: GapId | string,
  gapAction: GapAction,
  facts: RowActionFacts
): GapAction {
  if (gapId !== 'booking_cancelled') return gapAction;
  const moneyHeld = typeof facts.value === 'number' && facts.value > 0;
  return moneyHeld || facts.planLive ? 'refund' : 'send_booking_link';
}

/**
 * The stable recommendation type of a Needs-you row (A1-R2): `<jobId>:<action>`
 * from the row's OWN recommended action (`rowActionFor`), so every answer to a
 * row (send it, mark it paid, not now) and the day it was shown count against
 * one type. A row with no action is `none:<gapId>`, never merged with other
 * gaps; the press itself lives only in `action_id` (SA CR6-1). Pure.
 */
export function needsYouRecommendationType(
  gapId: GapId | string,
  rowAction: GapAction | undefined
): { recommendationType: string; jobId: JobId | 'none' } {
  if (rowAction) {
    const jobId = NEEDS_YOU_ACTIONS[rowAction].jobId;
    return { recommendationType: `${jobId}:${rowAction}`, jobId };
  }
  return { recommendationType: `none:${gapId}`, jobId: 'none' };
}

/**
 * The recommendation type of a HELD send (A1-R2): `<jobId>:<sender>`, the job
 * the message does and who was about to send it. Read by the gaps GET for the
 * held row's exposure, by the held route for the owner's answer, and written
 * the same way by the expiry RPC (`e.job_id || ':' || e.sender`, 20261149), so
 * the day it was shown, the answer and the expiry count against one type. Pure.
 */
export function heldRecommendationType(jobId: string, sender: string): string {
  return `${jobId}:${sender}`;
}
