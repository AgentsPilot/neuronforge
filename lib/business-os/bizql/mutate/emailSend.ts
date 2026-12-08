/**
 * Sending one email to one person — the shared implementation.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS IS NOT INSIDE ForEachExecutor ANY MORE
 *
 * It lived there as a private function, which meant BULK contact email worked
 * ("email everyone who owes me money") while sending to a SINGLE contact did
 * not: `contacts.send` was declared in the catalog, had no handler in
 * MutateExecutor, and failed every time it was asked for. The capability was
 * present and unreachable, differing only in how many people it was aimed at.
 *
 * Rather than write a second sender for the one-off case — two implementations
 * of "send an email to a client", drifting apart on branding, on validation, on
 * what counts as sent — the one that already worked moved here and both callers
 * use it.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/bizql/mutate
 */

import { sendEmail, type EmailAttachment, type EmailKind } from '@/lib/notifications/emailTransport';
import {
  preSendGate,
  mayProceed,
  refusalReason,
  recordSendFailed,
  isDefiniteRejection,
  type SendOrigin,
} from '@/lib/business-os/jobs/preSendGate';
import type { GateSender } from '@/lib/business-os/jobs/jobs';
import {
  wrapInBrandedTemplate,
  type BrandingData,
} from '@/lib/email/templates/base-template';

export interface EmailOutcome {
  ok: boolean;
  provider?: string;
  error?: string;
  /** The pre-send gate stopped it (Phase A 5b): a decision, not a failure. */
  skipped?: boolean;
}

/**
 * Who is sending and to whom, for the one pre-send gate (Learning Loop Phase A
 * 5b, S-30, S-31). Required, like `kind`: a caller that cannot say who is
 * sending cannot send.
 */
export interface EmailGateInput {
  userId: string;
  sender: GateSender;
  /** The contact, from a user-scoped read or a user-scoped find; null when the row is not a contact. */
  contactId: string | null;
  origin: SendOrigin;
}

/**
 * A conservative ceiling on what one message may carry.
 *
 * Providers differ — Resend allows ~40MB, most inbound servers reject above
 * 25MB — and the failure arrives asynchronously as a bounce, long after the
 * send was reported successful. Refusing here turns "the accountant never got
 * it" into an error the caller sees at the point of sending.
 */
const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;

/** How big a payload is, whether it arrived as a Buffer or as base64. */
function byteLength(content: Buffer | string): number {
  return Buffer.isBuffer(content)
    ? content.length
    : // base64 encodes 3 bytes per 4 characters.
      Math.ceil((content.length * 3) / 4);
}

/**
 * Validate the attachments, or say why not.
 *
 * Returns an error string rather than dropping bad entries. A silent drop is
 * the worst outcome available here: the message still goes, still reads as a
 * success, and the file it existed to deliver is simply absent — which nobody
 * discovers until the accountant asks where the ledger is.
 */
function readAttachments(
  value: unknown
): { attachments?: EmailAttachment[]; error?: string } {
  if (value === undefined || value === null) return {};
  if (!Array.isArray(value)) return { error: 'attachments must be a list' };
  if (value.length === 0) return {};

  const attachments: EmailAttachment[] = [];
  let total = 0;

  for (const entry of value) {
    if (!entry || typeof entry !== 'object') {
      return { error: 'each attachment must be an object' };
    }

    const { filename, content, contentType } = entry as Record<string, unknown>;

    if (typeof filename !== 'string' || !filename.trim()) {
      return { error: 'each attachment needs a filename' };
    }
    if (typeof contentType !== 'string' || !contentType.trim()) {
      return { error: `attachment '${filename}' needs a contentType` };
    }
    if (!Buffer.isBuffer(content) && typeof content !== 'string') {
      return { error: `attachment '${filename}' has no content` };
    }

    total += byteLength(content as Buffer | string);
    attachments.push({
      filename: filename.trim(),
      content: content as Buffer | string,
      contentType: contentType.trim(),
    });
  }

  if (total > MAX_ATTACHMENT_BYTES) {
    return {
      error: `attachments total ${Math.round(total / 1024 / 1024)}MB, over the ${
        MAX_ATTACHMENT_BYTES / 1024 / 1024
      }MB limit`,
    };
  }

  return { attachments };
}

/**
 * Send one email. Returns an outcome rather than throwing: in a fan-out, partial
 * failure is normal and the caller needs to count it, not abort on it.
 */
export async function performEmail(
  params: Record<string, unknown>,
  options: {
    branding?: BrandingData;
    /**
     * Required, deliberately. This function is reached from `contacts.send`,
     * where the body is whatever the owner typed — which can be a receipt or
     * can be a broadcast, and the caller is the only one who knows which.
     * Leaving it to a default here is how an ungated marketing path gets built
     * by accident.
     */
    kind: EmailKind;
    gate: EmailGateInput;
  }
): Promise<EmailOutcome> {
  const branding = options.branding;
  const to = params.to;

  if (typeof to !== 'string' || !to.includes('@')) {
    // A row with no usable address is skipped honestly rather than counted as
    // sent. Silently "succeeding" here is how a report claims 47 sends when
    // only 40 had an address.
    return { ok: false, error: 'no email address' };
  }

  const subject = String(params.subject ?? '').trim();
  const body = String(params.body ?? params.html ?? '').trim();

  if (!subject || !body) {
    return { ok: false, error: 'missing subject or body' };
  }

  const content = body.startsWith('<') ? body : `<p>${body.replace(/\n/g, '<br>')}</p>`;

  // Only wrap a FRAGMENT. A body that is already a whole document was authored
  // as one deliberately, and nesting a second <html> inside it renders as broken
  // markup in most clients.
  const isWholeDocument = /^\s*(<!doctype html|<html)/i.test(body);

  /*
   * A marketing message must carry its compliance footer — the unsubscribe
   * link, the sender's postal address — and that footer is added by the
   * branded wrapper. A whole document skips the wrapper, so a marketing send
   * down this branch would go out with no way to opt out of it.
   *
   * Refused rather than patched. Injecting a footer into someone else's
   * hand-authored document is guesswork, and a silently footerless marketing
   * email is the failure this whole system exists to prevent.
   */
  if (options.kind.kind === 'marketing' && isWholeDocument) {
    return {
      ok: false,
      error:
        'a marketing email cannot be sent as a whole HTML document — it would have no unsubscribe footer',
    };
  }

  const html =
    branding && !isWholeDocument ? wrapInBrandedTemplate(content, branding) : content;

  /*
   * Files, where the caller has them.
   *
   * The transport has accepted attachments all along and nothing on this path
   * ever passed any, so every capability built on it could only send prose —
   * which is why "send my accountant the ledger" had no way through even once
   * the ledger itself could be produced. A malformed attachment fails the send
   * rather than being dropped: see `readAttachments`.
   */
  const { attachments, error: attachmentError } = readAttachments(params.attachments);
  if (attachmentError) {
    return { ok: false, error: attachmentError };
  }

  // Sent as the business: this reaches a CLIENT, and it is the owner they
  // should see in their inbox and reach on Reply. The caller supplies the owner
  // — this function receives a loose param bag and has no user of its own.
  /*
   * A marketing send carries the owner in `kind` — consent is held per
   * business, so the caller has to have named it already. A transactional one
   * falls back to the loose param bag, which is where it has always come from.
   */
  const ownerUserId = typeof params.userId === 'string' ? params.userId : undefined;

  /*
   * THE ONE GATE (Learning Loop Phase A 5b, S-30, S-31). `client_message` is
   * `owner_only`: no automatic sender is registered for it, so the gate
   * records the send (an `owner` row from chat, a `pass` row from an agent)
   * and refuses nothing (S5a-D2). Nothing sent today stops. No supersede after
   * the owner's send: no automatic sender ever queues this job. A row that is
   * not a contact is keyed on its address.
   */
  const gate = await preSendGate({
    userId: options.gate.userId,
    jobId: 'client_message',
    entity: { type: 'contact', id: options.gate.contactId ?? `email:${to.trim().toLowerCase()}` },
    contactId: options.gate.contactId,
    sender: options.gate.sender,
    origin: options.gate.origin,
  });
  if (!mayProceed(gate)) {
    return { ok: false, skipped: true, error: refusalReason(gate) };
  }

  const result = await sendEmail({
    ...(options.kind.kind === 'marketing'
      ? {
          kind: 'marketing' as const,
          ownerUserId: options.kind.ownerUserId,
          contactId: options.kind.contactId,
        }
      : { kind: 'transactional' as const, ownerUserId }),
    to: [to],
    subject,
    html,
    ...(attachments ? { attachments } : {}),
  });

  if (!result.sent && isDefiniteRejection(result)) await recordSendFailed(gate, options.gate.userId);

  // Blocked is not an error the caller should retry: the recipient never agreed
  // to marketing, and that answer will not change on a second attempt.
  return {
    ok: result.sent,
    provider: result.provider,
    error: result.blocked ? `not sent: ${result.blocked}` : result.error,
  };
}
