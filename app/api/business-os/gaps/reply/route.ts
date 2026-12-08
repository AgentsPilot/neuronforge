/**
 * Answer a waiting client from the dashboard, without opening the mailbox.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS CLOSES
 *
 * The "needs you" card could describe a waiting message in full — who, what
 * they asked, what the agent made of it — and then had exactly one move:
 * "open the client". The owner left for Gmail, found the thread, and answered
 * there. Everything the card knew was thrown away at the door.
 *
 * Four answers reach here, and they are genuinely different acts:
 *
 *   send     put a reply in the client's inbox, inside their own thread
 *   discard  throw away the agent's draft; answer nothing
 *   handled  this is dealt with; take it off the card
 *   write    a new message from the owner about an unpaid invoice, where
 *            there is no thread to answer (see the block on `write` below)
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT REPLIES TO A THREAD, NOT TO A MESSAGE, AND THAT IS DELIBERATE
 *
 * The activity stores `source_thread_id`. Between the agent filing the card and
 * the owner pressing send, the client may have written twice more — and
 * answering the message the agent happened to scan would thread the reply under
 * a stale message and read, to them, as a non-sequitur. `reply_to_email` takes
 * `thread_id` and resolves the newest message itself.
 *
 * THE DRAFT IS DELETED WHEN A REPLY GOES. Without that the agent's draft stays
 * in the mailbox looking unsent, and a fortnight later somebody sends the same
 * answer a second time.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * SENDING DOES NOT CLEAR THE ROW
 *
 * Only `handled` writes `reply_handled`, which is the row
 * `client_reply_waiting` excludes on. A reply frequently opens the next
 * question, and the card is the only thing holding the thread in front of the
 * owner — clearing it on their behalf puts the conversation back in the
 * mailbox they had just been given a reason not to open. They say when it is
 * done. See the block around that write for the full reasoning.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getUser } from '@/lib/auth';
import { createLogger } from '@/lib/logger';
import { AuditTrailService } from '@/lib/services/AuditTrailService';
import { PluginExecuterV2 } from '@/lib/server/plugin-executer-v2';
import { CRMActivityRepository } from '@/lib/repositories/CRMActivityRepository';
import { supabaseServer } from '@/lib/supabaseServer';
import { renderHtml, renderText, isEmpty as blocksAreEmpty } from '@/lib/business-os/mail/replyBody';
import { draftOutcomeOf, type DraftOutcome } from '@/lib/business-os/mail/draftOutcome';
import { paymentInvoiceRepository } from '@/lib/repositories/PaymentRepository';
import { crmContactRepository } from '@/lib/repositories/CRMContactRepository';
import { preSendGate, recordSendFailed, supersedeAfterOwnerSend, type GateDecision } from '@/lib/business-os/jobs/preSendGate';
import { needsYouFieldSchema, recordNeedsYouReaction } from '@/lib/business-os/reactions/recordNeedsYouReaction';

const logger = createLogger({ module: 'GapReplyAPI' });
const auditTrail = AuditTrailService.getInstance();

/**
 * Long enough for a real answer, short enough that a runaway paste cannot be
 * mailed to a client. The agent's own drafts are three sentences.
 */
const MOST_A_REPLY_SHOULD_BE = 10_000;

const replySchema = z
  .object({
    action: z.enum(['send', 'discard', 'handled', 'write']),
    contactId: z.string().uuid(),
    /** The invoice a `write` is about. The recipient is read from it. */
    entityId: z.string().uuid().optional(),
    /** The conversation to answer. Required for a send; absent on old rows. */
    threadId: z.string().min(1).max(256).optional(),
    /** The draft to remove, where the agent created one. */
    draftId: z.string().min(1).max(256).optional(),
    /** What to say, as plain text. The fallback when no blocks are sent. */
    body: z.string().trim().min(1).max(MOST_A_REPLY_SHOULD_BE).optional(),
    /*
     * ─────────────────────────────────────────────────────────────────────────
     * THE FORMATTED REPLY, AS STRUCTURE RATHER THAN MARKUP.
     *
     * The editor could post HTML and have this route sanitise it, which would
     * mean running a parser over attacker-shaped input and trusting the result
     * on a path that ends in a client's inbox. Instead it posts paragraphs and
     * list items made of text runs, and `renderHtml` writes the markup here —
     * so every tag in the outgoing mail was written by us and every character
     * the owner typed is escaped.
     *
     * Bounded on both axes. A reply is a few paragraphs; the limits exist so a
     * malformed or hostile post cannot turn into an unbounded render.
     * ─────────────────────────────────────────────────────────────────────────
     */
    blocks: z
      .array(
        z.object({
          type: z.enum(['p', 'li']),
          list: z.enum(['ul', 'ol']).optional(),
          runs: z
            .array(
              z.object({
                text: z.string().max(MOST_A_REPLY_SHOULD_BE),
                bold: z.boolean().optional(),
                italic: z.boolean().optional(),
                /* Validated again by `safeHref` at render: this only bounds
                   the size, it does not decide what is a safe address. */
                href: z.string().max(2048).optional(),
              })
            )
            .max(200),
        })
      )
      .max(100)
      .optional(),
    /** Shown on the client's timeline so the row says what it was about. */
    subject: z.string().max(500).optional(),
    /** Which mailbox answered. Only Gmail can reply today; see below. */
    provider: z.enum(['google-mail', 'outlook']).default('google-mail'),
    /* Learning Loop Phase A slice 6: the Needs-you row this answer comes from, if any (SR-9). */
    ...needsYouFieldSchema,
  })
  .refine(
    data =>
      data.action !== 'send' ||
      (!!data.threadId && (!!data.body || (data.blocks?.length ?? 0) > 0)),
    {
      message: 'A reply needs both a thread to answer and something to say',
      path: ['body'],
    }
  )
  .refine(
    data =>
      data.action !== 'write' ||
      (!!data.entityId && (!!data.body || (data.blocks?.length ?? 0) > 0)),
    {
      message: 'A message needs the invoice it is about and something to say',
      path: ['body'],
    }
  );

export async function POST(request: NextRequest) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId });

  try {
    const user = await getUser();
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const validated = replySchema.parse(await request.json());
    const { action, contactId, entityId, threadId, draftId, body, blocks, subject, provider, needsYou } = validated;

    /*
     * OUTLOOK CANNOT REPLY FROM HERE YET, and it says so rather than failing
     * obscurely. Its plugin has `create_draft` and no reply action at all —
     * see the note on step10 in `draftClientReplies.steps.json`. Marking
     * handled and discarding are provider-agnostic and work for both.
     */
    if ((action === 'send' || action === 'write') && provider !== 'google-mail') {
      requestLogger.warn({ userId: user.id, provider }, 'Reply from the card attempted on a provider that cannot send');
      return NextResponse.json(
        { success: false, error: 'This mailbox cannot send a reply from here yet', code: 'provider_cannot_reply' },
        { status: 400 }
      );
    }

    requestLogger.info({ userId: user.id, action, contactId, hasDraft: !!draftId }, 'Gap reply request received');

    const executer = await PluginExecuterV2.getInstance();
    let sentMessageId: string | undefined;

    /*
     * ─────────────────────────────────────────────────────────────────────────
     * BOTH HALVES, BUILT HERE, FROM THE SAME SOURCE.
     *
     * A formatted reply goes out as HTML with a plain-text twin, because a mail
     * client picks one and the two must say the same thing. Both come from the
     * same blocks, so they cannot drift.
     *
     * `body` remains the whole story when no blocks were sent — an older
     * client, or a caller that only has plain text. Then there is no HTML half
     * and the reply is plain, exactly as it was before the editor existed.
     * ─────────────────────────────────────────────────────────────────────────
     */
    const formatted = blocks && blocks.length > 0 ? blocks : null;
    const plain = formatted ? renderText(formatted) : (body as string);
    const html = formatted ? renderHtml(formatted) : undefined;

    if ((action === 'send' || action === 'write') && formatted && blocksAreEmpty(formatted)) {
      return NextResponse.json(
        { success: false, error: 'There is nothing to send' },
        { status: 400 }
      );
    }

    /*
     * ─────────────────────────────────────────────────────────────────────────
     * WRITE: THE OWNER'S OWN NOTE ABOUT AN INVOICE NOBODY IS CHASING ANY MORE.
     *
     * Once the platform has sent every reminder on its schedule and the
     * invoice is still unpaid, a fourth template adds nothing; a personal note
     * from the owner often does. An invoice has no mail thread, so this is a
     * NEW message rather than a reply.
     *
     * The recipient is read from the INVOICE, never taken from the request:
     * the card names an invoice, and the address it was sent to is the only
     * one this message may go to. The invoice must belong to this owner and
     * to the contact the card shows, and must still be unpaid.
     * ─────────────────────────────────────────────────────────────────────────
     */
    /*
     * THE ONE GATE (Learning Loop Phase A 5b, S-29). The owner answering a
     * client is the owner acting: recorded as an `owner` row of the
     * `client_reply` job, never held, never refused; after it went, live holds
     * for the conversation are superseded (SR-6). The contact is read
     * user-scoped (SA SR-12): one that is not this business's is not recorded
     * against the decision, and the send itself is unchanged. A `write` has no
     * thread, so it is keyed on the invoice it is about.
     */
    let replyGate: GateDecision | null = null;
    let replyEntity: string | null = null;
    const ownerSend = async (entityId: string) => {
      const { data: owned } = await crmContactRepository.findById(contactId, user.id);
      replyEntity = entityId;
      replyGate = await preSendGate({
        userId: user.id,
        jobId: 'client_reply',
        entity: { type: 'thread', id: entityId },
        contactId: owned ? contactId : null,
        sender: 'owner',
        origin: { route: 'business-os/gaps/reply', action },
      });
    };

    let writeInvoiceId: string | undefined;
    let writeSubject: string | undefined;
    if (action === 'write') {
      const { data: invoice } = await paymentInvoiceRepository.findById(entityId as string, user.id);
      if (!invoice || invoice.contact_id !== contactId) {
        return NextResponse.json({ success: false, error: 'Invoice not found' }, { status: 404 });
      }
      if (!['sent', 'pending', 'overdue'].includes(String(invoice.status))) {
        return NextResponse.json(
          { success: false, error: 'This invoice is no longer open', code: 'invoice_not_open' },
          { status: 409 }
        );
      }
      const to = invoice.client_email?.trim();
      if (!to) {
        return NextResponse.json(
          { success: false, error: 'This invoice has no client email', code: 'no_client_email' },
          { status: 409 }
        );
      }

      writeInvoiceId = invoice.id;
      writeSubject = (subject || invoice.invoice_number || 'Invoice').slice(0, 200);
      await ownerSend(`invoice:${invoice.id}`);
      const written = await executer.execute(user.id, provider, 'send_email', {
        recipients: { to: [to] },
        content: { subject: writeSubject, body: plain, ...(html ? { html_body: html } : {}) },
      });

      /* Same rule as a reply: a message that did not go is not a message. */
      const suppressed =
        (written?.data as { allowlist_suppressed?: unknown } | undefined)?.allowlist_suppressed === true;
      if (!written?.success || suppressed) {
        /* Refused before any transport: the claim must not block a retry (W-Q5). */
        if (suppressed && replyGate) await recordSendFailed(replyGate, user.id);
        requestLogger.warn({ userId: user.id, contactId, suppressed }, 'Message not sent; nothing recorded');
        return NextResponse.json(
          suppressed
            ? {
                success: false,
                error: 'Not sent: this environment only sends email to addresses on its allow-list',
                code: 'recipient_not_allowlisted',
              }
            : { success: false, error: 'The message could not be sent', code: 'message_not_sent' },
          { status: suppressed ? 409 : 502 }
        );
      }

      sentMessageId = (written.data as { message_id?: string } | undefined)?.message_id;
      requestLogger.info({ userId: user.id, contactId, sentMessageId }, 'Owner message sent about an invoice');
    }

    if (action === 'send') {
      await ownerSend(threadId as string);
      const sent = await executer.execute(user.id, provider, 'reply_to_email', {
        thread_id: threadId,
        content: { body: plain, ...(html ? { html_body: html } : {}) },
      });

      /*
       * ─────────────────────────────────────────────────────────────────────
       * A REPLY THAT DID NOT GO IS NOT A REPLY (PROD-1b, SA condition 1).
       *
       * `execute` answers with a result; it does not throw on a failed send.
       * This route used to carry on regardless, so a failed send still
       * deleted the agent's draft and wrote "reply sent" on the timeline. The
       * recipient guard makes that certain rather than rare: where the client
       * is not on the allow-list the executor answers success-shaped with
       * `allowlist_suppressed`. Either way: no draft delete, no `reply_sent`,
       * and the owner is told plainly.
       * ─────────────────────────────────────────────────────────────────────
       */
      const suppressed = (sent?.data as { allowlist_suppressed?: unknown } | undefined)?.allowlist_suppressed === true;
      if (!sent?.success || suppressed) {
        /* Refused before any transport: the claim must not block a retry (W-Q5). */
        if (suppressed && replyGate) await recordSendFailed(replyGate, user.id);
        requestLogger.warn({ userId: user.id, contactId, suppressed }, 'Reply not sent; draft and timeline left as they were');
        return NextResponse.json(
          suppressed
            ? {
                success: false,
                error: 'Not sent: this environment only sends email to addresses on its allow-list',
                code: 'recipient_not_allowlisted',
              }
            : { success: false, error: 'The reply could not be sent', code: 'reply_not_sent' },
          { status: suppressed ? 409 : 502 }
        );
      }

      // The id lives on the result's data (it was read off the result itself, which never has it).
      sentMessageId = (sent.data as { message_id?: string } | undefined)?.message_id;
      requestLogger.info({ userId: user.id, contactId, sentMessageId }, 'Reply sent into the client thread');
    }

    /* The owner's message went (both branches return above on a failure). */
    const recordedGate = replyGate as GateDecision | null;
    if (recordedGate && replyEntity) {
      await supersedeAfterOwnerSend({
        userId: user.id,
        jobId: 'client_reply',
        entityId: replyEntity,
        decisionId: recordedGate.decisionId,
      });
    }

    /*
     * Remove the agent's draft once the answer has gone, or because the owner
     * threw it away. Non-blocking on a send: the client already has the reply,
     * and failing the request over a leftover draft would tell the owner their
     * answer did not go when it did. `delete_draft` treats an absent draft as
     * success.
     */
    if (draftId && (action === 'send' || action === 'discard')) {
      await executer
        .execute(user.id, provider, 'delete_draft', { draft_id: draftId })
        .catch(err => requestLogger.warn({ err, draftId }, 'Draft delete failed (non-blocking)'));
    }

    /*
     * ─────────────────────────────────────────────────────────────────────────
     * SENDING DOES NOT CLEAR THE ROW. ONLY THE OWNER DOES.
     *
     * The first version settled the card the moment a reply went, on the
     * reasoning that an answered client is a finished task. That is the
     * platform deciding a conversation is over on the owner's behalf, and it
     * is frequently wrong: a reply often opens the next question, and the row
     * is the only thing holding the thread in front of them. Clearing it put
     * the thread back into a mailbox they had just been given a reason not to
     * open.
     *
     * So `send` sends and stops. `discard` throws the draft away and stops.
     * `handled` is the only action that writes `reply_handled`, and it exists
     * for exactly this — the owner saying the thread is done.
     *
     * The agent can still settle a thread by itself on a later run, when it
     * reads the mailbox and concludes the client was answered. That is a
     * different claim with evidence behind it, and it writes the same row
     * through the same vocabulary.
     * ─────────────────────────────────────────────────────────────────────────
     */
    let settled = false;

    /*
     * The client is INJECTED; this repository has no default and constructing
     * it bare leaves `this.supabase` undefined. The repo then catches its own
     * throw and returns an error, so the route can answer 200 having written
     * nothing. Measured on 2026-11-10: a reply reached a real client and the
     * card went on asking for an answer that had already been given.
     */
    const activities = new CRMActivityRepository(supabaseServer);

    /*
     * ─────────────────────────────────────────────────────────────────────────
     * A SENT REPLY LEAVES A RECORD, EVEN THOUGH IT DOES NOT CLEAR THE ROW.
     *
     * These are two separate decisions and the first version conflated them.
     * Sending deliberately does not settle the card — a reply often opens the
     * next question, and the owner says when a thread is done. But writing
     * NOTHING meant the only evidence a reply had gone was a word in the
     * browser's memory: on reload the row rendered exactly as before, empty
     * box and all, with no sign the client had already been answered.
     *
     * That is how somebody answers the same person twice, and it is worse than
     * either of the designs it fell between.
     *
     * `reply_sent` rather than `reply_handled`: the gap excludes on the latter,
     * so using it here would clear the row and undo the decision above. This
     * one records the fact and changes nothing about whose move it is.
     * ─────────────────────────────────────────────────────────────────────────
     */
    /*
     * Sent as the agent drafted it, or changed first? The evidence the paused
     * act stage will be designed from, and only readable now: the draft was
     * just deleted from the mailbox. See `draftOutcome`.
     */
    let draftOutcome: DraftOutcome | undefined;
    let draftBody: string | null = null;
    if (action === 'send') {
      if (draftId) {
        const draft = await activities.findDraftBody(user.id, contactId, draftId);
        draftBody = draft.error ? null : draft.data;
      }
      draftOutcome = draftOutcomeOf(!!draftId, draftBody, plain);
    }

    if (action === 'send') {
      const { error: traceError } = await activities.create({
        user_id: user.id,
        contact_id: contactId,
        activity_type: 'reply_sent',
        title: subject || 'Reply sent',
        /* The plain half: a timeline entry is read, not rendered. */
        description: plain.slice(0, 2000),
        auto_logged: false,
        source_capability: 'needs_you_card',
        ...(threadId ? { source_thread_id: threadId } : {}),
        /* Which draft this answered, and what the agent had written, so
           "sent as drafted" can be re-checked from the rows themselves. */
        ...(draftId ? { source_draft_id: draftId } : {}),
        ...(draftBody ? { draft_body: draftBody } : {}),
      });

      if (traceError) {
        /*
         * NOT fatal, and not rolled back. The mail has left; telling the owner
         * their answer failed would be a lie about the only part the client
         * can see. What is lost is the card's memory of it, which is why this
         * is logged at error rather than swallowed.
         */
        requestLogger.error(
          { err: traceError, userId: user.id, contactId },
          'Reply sent but not recorded; the card will not show that it was answered'
        );
      }
    }

    /*
     * The note, on the client's timeline, tied to the invoice it was about.
     * An `email` activity, so the timeline already knows how to show it, and
     * `source_entity_id` so the pilot can ask whether a personal note was
     * followed by payment. Not `reply_sent`: that one answers a thread, and
     * a row without a thread would read as answering every conversation this
     * client has open (see `client_reply_waiting`).
     */
    if (action === 'write') {
      const { error: traceError } = await activities.create({
        user_id: user.id,
        contact_id: contactId,
        activity_type: 'email',
        title: writeSubject || 'Message sent',
        description: plain.slice(0, 2000),
        auto_logged: false,
        source_capability: 'needs_you_card',
        source_entity_id: writeInvoiceId ?? null,
      });
      if (traceError) {
        requestLogger.error(
          { err: traceError, userId: user.id, contactId },
          'Message sent but not recorded; the card will not show that it went'
        );
      }
    }

    if (action === 'handled') {
      const { error: logError } = await activities.create({
        user_id: user.id,
        contact_id: contactId,
        activity_type: 'reply_handled',
        title: subject || 'Reply handled',
        description: 'Marked handled by the owner.',
        auto_logged: false,
        source_capability: 'needs_you_card',
        ...(threadId ? { source_thread_id: threadId } : {}),
      } as Parameters<CRMActivityRepository['create']>[0]);

      if (logError) {
        requestLogger.error(
          { err: logError, userId: user.id, contactId },
          'Could not settle the row; the card will not clear'
        );
        return NextResponse.json(
          { success: false, error: 'Could not clear this from your list' },
          { status: 500 }
        );
      }
      settled = true;
    }

    /*
     * THE OWNER'S REACTION (Learning Loop Phase A slice 6, A1-R5, A1-R8, A1-R9),
     * recorded after every step above succeeded, and only for a press from a
     * Needs-you row (SR-9). A sent reply maps `draftOutcome` onto approved /
     * edited and keeps the outcome as detail; discarding the agent's draft is
     * `dismissed` / `draft_discarded`; "handled" is `approved`. The contact is
     * carried only when it is this owner's (a user-scoped read); the thread or
     * invoice is the one this request already acted on. Never changes the
     * answer below (A1-R10).
     */
    if (needsYou) {
      const { data: ownedContact } = await crmContactRepository.findById(contactId, user.id);
      await recordNeedsYouReaction({
        userId: user.id,
        context: needsYou,
        pressed:
          action === 'discard' ? 'discard_draft' : action === 'handled' ? 'reply_handled' : 'answer_client',
        entityType: action === 'write' ? 'payment_invoice' : 'mail_thread',
        entityId: action === 'write' ? (writeInvoiceId ?? null) : (threadId ?? null),
        contactId: ownedContact ? contactId : null,
        draftOutcome,
        logger: requestLogger,
      });
    }

    auditTrail
      .log({
        action:
          action === 'send'
            ? 'CLIENT_REPLY_SENT'
            : action === 'write'
              ? 'CLIENT_MESSAGE_SENT'
              : 'CLIENT_REPLY_CLOSED',
        entityType: 'crm_contact',
        entityId: contactId,
        userId: user.id,
        /* What the owner did with the agent's draft: kept, changed, thrown
           away, or closed without answering. No message text. */
        details: {
          outcome: action,
          hadDraft: !!draftId,
          ...(writeInvoiceId ? { invoiceId: writeInvoiceId } : {}),
          ...(draftOutcome ? { draftOutcome } : {}),
        },
        request,
      })
      .catch(err => requestLogger.error({ err }, 'Audit failed (non-blocking)'));

    return NextResponse.json({
      success: true,
      data: { action, sentMessageId, settled },
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { success: false, error: 'Invalid input', details: error.flatten() },
        { status: 400 }
      );
    }
    requestLogger.error({ err: error }, 'Gap reply request failed');
    return NextResponse.json(
      {
        success: false,
        error: 'Could not send the reply',
        details:
          process.env.NODE_ENV === 'development'
            ? error instanceof Error
              ? error.message
              : String(error)
            : undefined,
      },
      { status: 500 }
    );
  }
}
