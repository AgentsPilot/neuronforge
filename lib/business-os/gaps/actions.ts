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
 * Slice 6 adds `reaction` to each entry (A1-R5) in this same record.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/gaps/actions
 */

import type { GapAction } from './types';
import type { JobId } from '@/lib/business-os/jobs/jobs';

export interface NeedsYouActionSpec {
  jobId: JobId | 'none';
}

export const NEEDS_YOU_ACTIONS: Readonly<Record<NonNullable<GapAction>, NeedsYouActionSpec>> = {
  /* `/api/crm/contacts/[id]/send-booking-link` (S-17). */
  send_booking_link: { jobId: 'lead_enquiry' },
  /* `/api/scheduling/bookings/[id]/cancel`, client notice (S-32). */
  cancel_booking: { jobId: 'booking_cancel' },
  /* `RefundModal` → `/api/payments/refunds`, client notice (S-33). */
  refund: { jobId: 'refund' },
  /* Navigates to the quote editor; the send is a later `send_quote`. */
  write_quote: { jobId: 'none' },
  /* `/api/business-os/proposals/[id]/send` (S-11). */
  send_quote: { jobId: 'quote_first_send' },
  /* `/api/scheduling/bookings/[id]/intake` (S-24). */
  chase_intake: { jobId: 'intake_chase' },
  /* `/api/payments/invoices/[id]/chase` (S-5). */
  chase_payment: { jobId: 'invoice_chase' },
  /* `/api/payments/invoices/[id]/send` (S-6). */
  deliver_invoice: { jobId: 'invoice_delivery' },
  /* `/api/business-os/proposals/[id]/remind` (S-10). */
  chase_quote: { jobId: 'quote_follow_up' },
  /* The reply box, `/api/business-os/gaps/reply` `send` / `write` (S-29). */
  answer_client: { jobId: 'client_reply' },
  /*
   * `/api/business-os/proposals/[id]/extend`: emails the client only when the
   * owner asks it to, through `sendQuoteReminder` with the `extended` variant
   * (found while completing the sender list, task 4.7). The quote job.
   */
  extend_quote: { jobId: 'quote_follow_up' },
  /* Navigates: the owner marks a phase done on the booking. */
  bill_stage: { jobId: 'none' },
  /* Navigates: the owner says what happened at a meeting. */
  mark_meeting: { jobId: 'none' },
  /* Navigates: raising an invoice decides an amount and a date. */
  send_invoice: { jobId: 'none' },
  /* Navigates: the owner confirms a handover. */
  mark_delivered: { jobId: 'none' },
};

/** The job a Needs-you press does, or null when it sends nothing to a client. */
export function jobForNeedsYouAction(action: GapAction): JobId | null {
  if (!action) return null;
  const spec = NEEDS_YOU_ACTIONS[action];
  return spec && spec.jobId !== 'none' ? spec.jobId : null;
}
