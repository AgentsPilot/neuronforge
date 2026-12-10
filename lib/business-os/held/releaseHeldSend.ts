/**
 * The ONE release path for a held send (Learning Loop Phase A slice 7, A2-R2,
 * A2-R5; SA rulings R-4, SR-6).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT A RELEASE IS
 *
 * The owner pressed Send (or Edit and send) on a held item. That is the owner
 * acting (J-R8), so the message goes out through the SAME shared send function
 * of the job, with `sender: 'owner'`: the gate records an `owner` decision,
 * the function re-checks everything it always checks, and after a successful
 * send the automatic rows queued for the same job and entity are closed as
 * `sent_by_owner` (SR-6). No second send path exists for held messages.
 *
 *   invoice_chase, held from a payment reminder  PaymentReminderService.sendReminder
 *                                                (the same channel and reminder type)
 *   invoice_chase, held from any other sender    sendInvoiceChase (the owner's chase)
 *   quote_follow_up                              sendQuoteReminder (the same variant)
 *
 * THE ORDER (SR-6, R-4), owned by the route:
 *   1. `startRelease`: held → released, conditional, so it wins or loses the
 *      race with the expiry cleanly.
 *   2. `isStillOpen` (A2-R5): the invoice unpaid, the quote unanswered. If
 *      not, nothing is sent and the item closes as `superseded`.
 *   3. `sendHeldAsOwner`. A definite failure puts the item back on hold if its
 *      three days are not over, and the owner is told it was not sent.
 *
 * The message is REBUILT from the live records at send time, not replayed from
 * the stored copy: a figure that changed since the hold (a part payment) is
 * never sent stale. The stored message is what the card showed.
 *
 * TENANT ISOLATION. `userId` is the route's `getUser()`, and the decision was
 * read with `findById(id, userId)` before anything here runs. Every entity is
 * re-read user-scoped (`tenant-isolation-guard`); the send functions read it
 * user-scoped again.
 *
 * SERVER ONLY.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/held/releaseHeldSend
 */

import { paymentInvoiceRepository } from '@/lib/repositories/PaymentRepository';
import { proposalRepository } from '@/lib/repositories/ProposalRepository';
import { isSettledInvoice, hasBeenRefunded } from '@/lib/payments/invoiceSettlement';
import { supersedeAfterOwnerSend } from '@/lib/business-os/jobs/preSendGate';
import type { SendOrigin } from '@/lib/business-os/jobs/preSendGate';
import type { ClientSendDecisionRow } from '@/lib/repositories/types';
import type { ReminderChannel, ReminderType } from '@/lib/services/PaymentReminderService';
import { canRelease } from './heldItem';

/** Why a release sent nothing because the thing is no longer open (A2-R5). The card's copy key. */
/* `not_due_yet` (invoice SA review, item c): the timing check refused a released
   reminder because the invoice is still owed but not late yet (its due date was
   moved, or has not passed). Reported as such, never as "paid". */
export type NotOpenReason = 'invoice_paid' | 'quote_answered' | 'gone' | 'not_due_yet';

/**
 * `unknown`: the record could not be read (a transient error, never a
 * not-found). The route puts the item back on hold and says so; it is never
 * closed on a read error (SA CR7-2).
 */
export type OpenCheck = { open: true } | { open: false; reason: NotOpenReason } | { open: 'unknown' };

/**
 * `failed` with `definite: true`: the message certainly did not leave (a
 * refusal before the transport, or a definite provider rejection). Only then
 * may the item go back on hold (SR-6). `definite: false`: a timeout, a throw
 * or an unknown transport answer; the message may have gone, so the item is
 * NOT re-offered, or a second press could send it twice (SA CR7-1).
 */
export type ReleaseOutcome =
  | { kind: 'sent' }
  | { kind: 'not_open'; reason: NotOpenReason }
  | { kind: 'failed'; reason: string; definite: boolean };

/** PostgREST's "no row" answer to `.single()`: the record is not there (or not this owner's). */
const NOT_FOUND_CODE = 'PGRST116';

function isNotFound(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as { code?: unknown }).code === NOT_FOUND_CODE);
}

const QUOTE_OPEN_STATUSES = new Set(['sent', 'viewed']);
const INVOICE_CLOSED_STATUSES = new Set(['paid', 'cancelled', 'void', 'refunded']);

/** An entity key namespaced by the job (`installment:<id>`), or a plain row id. */
function splitKey(entityId: string): { kind: 'installment' | 'row'; id: string } {
  return entityId.startsWith('installment:')
    ? { kind: 'installment', id: entityId.slice('installment:'.length) }
    : { kind: 'row', id: entityId };
}

/**
 * Is the thing the held message was about still open? (A2-R5.) Read
 * user-scoped. An instalment is re-checked inside the reminder's own dispatch
 * (it has no repository read of its own here), so it reads as open.
 */
export async function isStillOpen(decision: ClientSendDecisionRow, userId: string): Promise<OpenCheck> {
  if (decision.job_id === 'invoice_chase') {
    const key = splitKey(decision.entity_id);
    if (key.kind === 'installment') return { open: true };
    const { data: invoice, error } = await paymentInvoiceRepository.findById(key.id, userId);
    /* A read that failed is not an answer (CR7-2): only "no such row" is `gone`. */
    if (error && !isNotFound(error)) return { open: 'unknown' };
    if (!invoice) return { open: false, reason: 'gone' };
    const closed =
      isSettledInvoice(invoice) ||
      hasBeenRefunded(invoice) ||
      INVOICE_CLOSED_STATUSES.has(String(invoice.status ?? '').toLowerCase());
    return closed ? { open: false, reason: 'invoice_paid' } : { open: true };
  }

  if (decision.job_id === 'quote_follow_up') {
    const { data: proposal, error } = await proposalRepository.findById(decision.entity_id, userId);
    if (error && !isNotFound(error)) return { open: 'unknown' };
    if (!proposal) return { open: false, reason: 'gone' };
    return QUOTE_OPEN_STATUSES.has(String(proposal.status)) ? { open: true } : { open: false, reason: 'quote_answered' };
  }

  /* No release path, so nothing to re-check (the route refuses it before this). */
  return { open: false, reason: 'gone' };
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

const PAYMENT_REMINDER_TYPES = new Set(['upcoming_due', 'due_today', 'overdue', 'retry_failed', 'payment_received']);
const PAYMENT_CHANNELS = new Set(['email', 'sms', 'in_app']);
const QUOTE_VARIANTS = new Set(['reminder', 'extended', 'last_call']);

/**
 * Send the held message as the owner, through the job's own send function.
 * `ownerNote` only where `canEdit` allowed it (the route checks). Never throws:
 * a throw from a send function is a failure the route reports.
 */
export async function sendHeldAsOwner(
  decision: ClientSendDecisionRow,
  userId: string,
  ownerNote: string | undefined
): Promise<ReleaseOutcome> {
  if (!canRelease(decision.job_id)) return { kind: 'failed', reason: 'not_releasable', definite: true };

  const message = (decision.message ?? {}) as Record<string, unknown>;
  const origin = (decision.origin ?? {}) as Record<string, unknown>;
  const releaseOrigin: SendOrigin = {
    route: 'business-os/held-sends/[id]',
    action: ownerNote ? 'edit_and_send_held' : 'send_held',
    releasedFrom: decision.id,
  };

  try {
    if (decision.job_id === 'invoice_chase') {
      const key = splitKey(decision.entity_id);

      /* Held from the payment-reminder queue: the same reminder, the same channel. */
      if (origin.queue === 'payment_reminders' && decision.contact_id) {
        const { paymentReminderService } = await import('@/lib/services/PaymentReminderService');
        const channel = text(message.channel);
        const reminderType = text(message.reminderType);
        const result = await paymentReminderService.sendReminder(userId, {
          ...(key.kind === 'installment' ? { installmentId: key.id } : { invoiceId: key.id }),
          contactId: decision.contact_id,
          channel: (channel && PAYMENT_CHANNELS.has(channel) ? channel : 'email') as ReminderChannel,
          includePaymentLink: message.includePaymentLink !== false,
          ...(reminderType && PAYMENT_REMINDER_TYPES.has(reminderType)
            ? { reminderType: reminderType as ReminderType }
            : {}),
          metadata: {
            releasedFrom: decision.id,
            askedByAPerson: true,
            ...(ownerNote ? { ownerNote } : {}),
          },
          sender: 'owner',
        });
        /* An error from `sendReminder` may come after the dispatch: unconfirmed (CR7-1). */
        if (result.error || !result.data) return { kind: 'failed', reason: 'send_unconfirmed', definite: false };
        if (result.data.sent) {
          /* The owner's send went: close what the automatic senders queued (SR-6).
             `sendReminder` does not do this itself; the owner chase and the quote
             reminder do it inside their own functions. */
          await supersedeAfterOwnerSend({ userId, jobId: 'invoice_chase', entityId: decision.entity_id, decisionId: null });
          return { kind: 'sent' };
        }
        if (result.data.skipped) {
          return { kind: 'not_open', reason: result.data.notYet ? 'not_due_yet' : 'invoice_paid' };
        }
        /* `unconfirmed`: the transport answered nothing definite (CR7-1). */
        return result.data.unconfirmed
          ? { kind: 'failed', reason: 'send_unconfirmed', definite: false }
          : { kind: 'failed', reason: 'send_failed', definite: true };
      }

      if (key.kind === 'installment') return { kind: 'failed', reason: 'not_releasable', definite: true };

      const { sendInvoiceChase } = await import('@/lib/services/InsightActionDispatchService');
      const outcome = await sendInvoiceChase(key.id, userId, undefined, {
        /* The owner is a person: the consent read and the weekly cooldown are
           about cadence, which her press answers (see the function). */
        askedByAPerson: true,
        sender: 'owner',
        origin: releaseOrigin,
        ...(ownerNote ? { ownerNote } : {}),
      });
      if (outcome.sent) return { kind: 'sent' };
      /*
       * A RETURNED not-sent outcome is definite: every return before the
       * transport refuses without sending, and after it only a `blocked`
       * transport returns (`outcomeFromSend`); any other transport failure
       * THROWS, and a throw is unconfirmed (the catch below, CR7-1).
       */
      return outcome.skipped
        ? { kind: 'not_open', reason: 'invoice_paid' }
        : { kind: 'failed', reason: outcome.reason ?? 'send_failed', definite: true };
    }

    /* quote_follow_up */
    const { sendQuoteReminder } = await import('@/lib/services/ProposalSendService');
    const variant = text(message.variant);
    const outcome = await sendQuoteReminder(decision.entity_id, userId, {
      variant: (variant && QUOTE_VARIANTS.has(variant) ? variant : 'reminder') as 'reminder' | 'extended' | 'last_call',
      sender: 'owner',
      origin: releaseOrigin,
      ...(ownerNote ? { ownerNote } : {}),
    });
    if (outcome.ok) return { kind: 'sent' };
    if (outcome.reason === 'already_answered' || outcome.reason === 'not_found') {
      return { kind: 'not_open', reason: outcome.reason === 'not_found' ? 'gone' : 'quote_answered' };
    }
    /* `unconfirmed`: the transport was asked and did not answer definitely (CR7-1). */
    return { kind: 'failed', reason: outcome.reason ?? 'send_failed', definite: !outcome.unconfirmed };
  } catch (err) {
    /* A throw may come after the message left: never re-offered (CR7-1). */
    return { kind: 'failed', reason: err instanceof Error ? err.message : 'send_failed', definite: false };
  }
}
