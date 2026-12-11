/**
 * A held send, as one Needs-you row (Learning Loop Phase A slice 7, A2-R4).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * PURE AND CLIENT-SAFE. The gap definition builds rows with it on the server;
 * the card and the release route read the same two rules (`canRelease`,
 * `canEdit`), so a button the card shows is a button the route accepts.
 *
 * WHAT CAN BE RELEASED (section 2.3, R-4). A release calls the job's own
 * shared send function with `sender: 'owner'`, so only jobs with a release
 * path can offer Send:
 *
 *   invoice_chase     the payment reminder (S-1/S-2) or the invoice chase
 *                     (S-3/S-4)
 *   quote_follow_up   the quote reminder (S-8/S-9)
 *
 * Every other job is held by no check in Phase A (A3 runs on these two only,
 * OQ-5); if one were held, the card offers Don't send alone and the item
 * expires like any other.
 *
 * WHAT CAN BE EDITED. "Edit" is an owner note above the template's fixed copy,
 * never a replacement of it (R-4). The chase email, the payment-reminder email
 * and the quote reminder take one; a payment reminder by SMS or in-app does
 * not (no room for a note, and the in-app copy is fixed), so Edit is hidden
 * there and Send and Don't send remain (section 2.3).
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/held/heldItem
 */

import type { GapItem, HeldItemFacts } from '@/lib/business-os/gaps/types';
import { isJobId, type JobId } from '@/lib/business-os/jobs/jobs';
import type { HeldSendRow } from '@/lib/repositories/types';

/** The jobs a held send can be released for (section 2.3). */
export const RELEASABLE_JOBS: ReadonlySet<JobId> = new Set<JobId>(['invoice_chase', 'quote_follow_up']);

/** The longest owner note a release takes (section 2.3: `string().trim().max(500)`). */
export const OWNER_NOTE_MAX = 500;

export function canRelease(jobId: string): boolean {
  return isJobId(jobId) && RELEASABLE_JOBS.has(jobId);
}

/** Edit and send: a releasable job whose message is an email (section 2.3). */
export function canEdit(jobId: string, channel: string | null | undefined): boolean {
  if (!canRelease(jobId)) return false;
  return !channel || channel === 'email';
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function amountOf(value: unknown): number | undefined {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

/**
 * One row. `name` is the contact's, read user-scoped by the caller; without a
 * contact the stored client name stands in. Returns null for a row that is
 * not a hold of a known job (never shown as something it is not).
 */
export function heldItemFrom(row: HeldSendRow, name: string | null | undefined): GapItem | null {
  if (!isJobId(row.job_id) || !row.held_at || !row.expires_at) return null;
  const state: HeldItemFacts['state'] | null =
    row.hold_status === 'held' ? 'held' : row.hold_status === 'expired' ? 'expired' : null;
  if (!state) return null;

  const message = (row.message ?? {}) as Record<string, unknown>;
  const inputs = (row.inputs ?? {}) as Record<string, unknown>;
  const channel = text(message.channel);
  const amount = amountOf(inputs.amount);
  const currency = text(inputs.currency);
  const usual = amountOf(inputs.median);

  const held: HeldItemFacts = {
    decisionId: row.id,
    jobId: row.job_id,
    sender: row.sender,
    reasons: (row.reasons ?? []).filter(reason => typeof reason === 'string'),
    heldAt: row.held_at,
    expiresAt: row.expires_at,
    state,
    /* An expired item is news, not a choice: nothing can be sent from it (D-4). */
    releasable: state === 'held' && canRelease(row.job_id),
    editable: state === 'held' && canEdit(row.job_id, channel),
    ...(channel ? { channel } : {}),
    /* The usual amount, only beside the reason that names it (slice 8). */
    ...(usual !== undefined && (row.reasons ?? []).includes('amount_over_normal') ? { usual } : {}),
    ...(text(message.subject) ?? text(message.invoiceNumber) ?? text(message.title)
      ? { subject: text(message.subject) ?? text(message.invoiceNumber) ?? text(message.title) }
      : {}),
  };

  return {
    contactId: row.contact_id ?? '',
    name: text(name) ?? text(message.clientName) ?? '',
    since: row.held_at,
    /* The deadline, so the ranking promotes one about to expire (mostUrgent). */
    ...(state === 'held' ? { eventAt: row.expires_at } : {}),
    /* The decision is the row's entity: what the release posts to, and the
       exposure's key (one per held item per day, W-Q10). */
    entityId: row.id,
    jobId: row.job_id,
    ...(amount !== undefined ? { value: amount } : {}),
    ...(currency ? { currency } : {}),
    ...(held.subject ? { subject: held.subject } : {}),
    held,
  };
}
