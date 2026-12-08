/**
 * POST /api/business-os/held-sends/[id]
 *
 * The owner answers a client message the pre-send gate held for her OK
 * (Learning Loop Phase A slice 7, A2-R5, A2-R8, A2-R9; SA rulings R-4, SR-6).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THREE ANSWERS, ONE PATH FOR EVERY SENDER (A2-R2)
 *
 *   send           `approved`  the message goes out as the owner
 *   edit_and_send  `edited`    the same, with her note above the fixed copy
 *   dont_send      `dismissed` nothing is sent; the item closes as rejected
 *
 * In the app only (D-2): this route is the only way a held send is released,
 * and it needs a signed-in owner. No link in an email can do it.
 *
 * THE ORDER (SR-6, R-4)
 *   1. `getUser`, Zod, then `findById(id, user.id)`: a decision that is not
 *      this owner's is a 404 before anything else happens (A2-R9).
 *   2. Send: `startRelease` (held → released, conditional, so it wins or
 *      loses the race with the expiry), then `isStillOpen` (A2-R5: an invoice
 *      paid or a quote answered meanwhile sends nothing and says why), then the
 *      job's own send function with `sender: 'owner'` (`releaseHeldSend.ts`).
 *      A definite failure goes back on hold if the three days are not over.
 *   3. Don't send: `reject`, conditional on `held`.
 *   4. One reaction (`recordNeedsYouReaction`, the decision's own job and
 *      sender, gap `held_for_approval`, SR-2), awaited after the work and never
 *      changing the answer (SR-4); one audit line, never blocking.
 *
 * TENANT ISOLATION. The user id is `getUser()`'s; the decision is read
 * user-scoped first; every later write names the user; the entity is re-read
 * user-scoped by the release (`tenant-isolation-guard`).
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

import { getUser } from '@/lib/auth';
import { createLogger } from '@/lib/logger';
import { AUDIT_EVENTS } from '@/lib/audit/events';
import { clientSendDecisionRepository } from '@/lib/repositories/ClientSendDecisionRepository';
import { needsYouFieldSchema, recordNeedsYouReaction } from '@/lib/business-os/reactions/recordNeedsYouReaction';
import { canEdit, canRelease, OWNER_NOTE_MAX } from '@/lib/business-os/held/heldItem';
import { isStillOpen, sendHeldAsOwner } from '@/lib/business-os/held/releaseHeldSend';
import { auditHeldSend } from '@/lib/business-os/held/heldAudit';

const logger = createLogger({ module: 'HeldSendsAPI' });

const paramsSchema = z.object({ id: z.string().uuid() });

const bodySchema = z
  .object({
    action: z.enum(['send', 'edit_and_send', 'dont_send']),
    /* Plain text above the template's fixed copy (section 2.3); escaped by the template. */
    ownerNote: z.string().trim().min(1).max(OWNER_NOTE_MAX).optional(),
    ...needsYouFieldSchema,
  })
  .strict()
  .refine(body => body.action !== 'edit_and_send' || Boolean(body.ownerNote), {
    message: 'Edit and send needs a note',
    path: ['ownerNote'],
  })
  .refine(body => body.action === 'edit_and_send' || body.ownerNote === undefined, {
    message: 'Only Edit and send takes a note',
    path: ['ownerNote'],
  });

type Pressed = 'send_held' | 'edit_and_send_held' | 'dont_send_held';
const PRESSED: Record<z.infer<typeof bodySchema>['action'], Pressed> = {
  send: 'send_held',
  edit_and_send: 'edit_and_send_held',
  dont_send: 'dont_send_held',
};

function refused(status: number, code: string, error: string, details?: unknown) {
  return NextResponse.json(
    {
      success: false,
      code,
      error,
      details: process.env.NODE_ENV === 'development' ? details : undefined,
    },
    { status }
  );
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId });

  try {
    const user = await getUser();
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const parsedParams = paramsSchema.safeParse(await params);
    const parsedBody = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsedParams.success || !parsedBody.success) {
      return refused(400, 'invalid_input', 'Invalid request', {
        params: parsedParams.success ? undefined : parsedParams.error.flatten(),
        body: parsedBody.success ? undefined : parsedBody.error.flatten(),
      });
    }

    const decisionId = parsedParams.data.id;
    const { action, ownerNote, needsYou } = parsedBody.data;

    /* 1. Ownership before anything else (A2-R9, tenant-isolation-guard). */
    const found = await clientSendDecisionRepository.findById(decisionId, user.id);
    if (found.error) {
      requestLogger.error({ err: found.error, userId: user.id, decisionId }, 'Could not read the held send');
      return refused(500, 'unreadable', 'Could not read this message', found.error.message);
    }
    const decision = found.data;
    if (!decision || decision.decision !== 'hold') {
      return refused(404, 'access_denied', 'Not found');
    }
    if (decision.hold_status !== 'held') {
      /* Already answered, expired, or sent another way. The card refetches. */
      return refused(409, `not_held:${decision.hold_status ?? 'none'}`, 'This message is no longer waiting for you');
    }

    const subject = {
      decisionId: decision.id,
      userId: user.id,
      jobId: decision.job_id,
      entityId: decision.entity_id,
      sender: decision.sender,
      reasons: decision.reasons,
    };
    const react = () =>
      recordNeedsYouReaction({
        userId: user.id,
        /* The card always names the row; a press without it is still the owner's
           answer to her own held item, so it is recorded with the held gap. */
        context: needsYou ?? { surface: 'needs_you', gapId: 'held_for_approval' },
        pressed: PRESSED[action],
        entityType: decision.entity_type,
        entityId: decision.entity_id,
        contactId: decision.contact_id,
        heldSend: { decisionId: decision.id, jobId: decision.job_id, sender: decision.sender },
        logger: requestLogger,
      });

    /* 3. Don't send. */
    if (action === 'dont_send') {
      const moved = await clientSendDecisionRepository.reject(decision.id, user.id);
      if (moved.error) {
        return refused(500, 'unwritable', 'Could not record your answer', moved.error.message);
      }
      if (!moved.data) {
        return refused(409, 'not_held:raced', 'This message is no longer waiting for you');
      }
      await react();
      void auditHeldSend(AUDIT_EVENTS.BOS_HELD_SEND_REJECTED, subject, requestLogger);
      requestLogger.info({ userId: user.id, decisionId, job: decision.job_id }, 'Held send not sent, by the owner');
      return NextResponse.json({ success: true, data: { sent: false, state: 'rejected' } });
    }

    /* 2. Send, or edit and send. Only where the job has a release path. */
    const channel = typeof decision.message?.channel === 'string' ? decision.message.channel : null;
    if (!canRelease(decision.job_id)) {
      return refused(409, 'not_releasable', 'This message cannot be sent from here');
    }
    if (action === 'edit_and_send' && !canEdit(decision.job_id, channel)) {
      return refused(409, 'not_editable', 'This message cannot take a note');
    }

    const edited = action === 'edit_and_send';
    const started = await clientSendDecisionRepository.startRelease(decision.id, user.id, edited);
    if (started.error) {
      return refused(500, 'unwritable', 'Could not send this message', started.error.message);
    }
    if (!started.data) {
      /* The expiry got there first, or a second press did. Nothing is sent. */
      return refused(409, 'not_held:raced', 'This message is no longer waiting for you');
    }

    /*
     * From here the row is `released`. Every step that can throw before the
     * send is inside this try, and a throw there puts it back on hold, so no
     * row is left released with nothing sent (SA CR7-2). Once the send was
     * asked, nothing is reverted: it may have gone (CR7-1).
     */
    let sendAsked = false;
    try {
      /* A2-R5: still open? If not, nothing is sent and the owner is told why. */
      const open = await isStillOpen(decision, user.id);
      if (open.open === 'unknown') {
        /* A read that failed is not "no longer open" (CR7-2): back on hold, nothing sent. */
        await clientSendDecisionRepository.revertRelease(decision.id, user.id);
        requestLogger.error({ userId: user.id, decisionId, job: decision.job_id }, 'Held send: could not re-check it is still open; back on hold');
        return refused(503, 'unreadable', 'Could not check this just now. Nothing was sent.');
      }
      if (!open.open) {
        const closed = await clientSendDecisionRepository.closeNotOpen(decision.id, user.id);
        await react();
        requestLogger.info(
          { userId: user.id, decisionId, reason: open.reason, closed: closed.data === true },
          'Held send not sent: no longer open'
        );
        return NextResponse.json(
          { success: false, skipped: true, code: `not_open:${open.reason}`, error: 'Not sent: this is no longer open' },
          { status: 409 }
        );
      }

      sendAsked = true;
      const outcome = await sendHeldAsOwner(decision, user.id, edited ? ownerNote : undefined);

      if (outcome.kind === 'sent') {
        await react();
        void auditHeldSend(
          edited ? AUDIT_EVENTS.BOS_HELD_SEND_RELEASED_EDITED : AUDIT_EVENTS.BOS_HELD_SEND_RELEASED,
          subject,
          requestLogger
        );
        requestLogger.info({ userId: user.id, decisionId, job: decision.job_id, edited }, 'Held send released by the owner');
        return NextResponse.json({ success: true, data: { sent: true, state: edited ? 'released_edited' : 'released' } });
      }

      if (outcome.kind === 'not_open') {
        const closed = await clientSendDecisionRepository.closeNotOpen(decision.id, user.id);
        await react();
        requestLogger.info(
          { userId: user.id, decisionId, reason: outcome.reason, closed: closed.data === true },
          'Held send not sent: no longer open'
        );
        return NextResponse.json(
          { success: false, skipped: true, code: `not_open:${outcome.reason}`, error: 'Not sent: this is no longer open' },
          { status: 409 }
        );
      }

      if (!outcome.definite) {
        /*
         * MAY HAVE GONE (CR7-1). The row stays `released`, so it leaves the card
         * and is never offered again: a second press could send it twice. No
         * reaction (her answer may or may not have been carried out); the owner
         * is told to check before sending it another way.
         */
        requestLogger.error(
          { userId: user.id, decisionId, job: decision.job_id, reason: outcome.reason },
          'A released held send has no confirmed outcome; left released, not re-offered'
        );
        return refused(502, 'not_confirmed', 'We could not confirm the message was sent', outcome.reason);
      }

      /* Definitely not sent. Back on hold if its three days are not over (SR-6);
         no reaction: her answer was not carried out, and she may press again. */
      const reverted = await clientSendDecisionRepository.revertRelease(decision.id, user.id);
      requestLogger.error(
        { userId: user.id, decisionId, job: decision.job_id, reason: outcome.reason, backOnHold: reverted.data === true },
        'A released held send was not sent'
      );
      return refused(502, 'not_sent', 'The message was not sent', outcome.reason);
    } catch (stepError) {
      if (!sendAsked) {
        await clientSendDecisionRepository.revertRelease(decision.id, user.id);
      }
      requestLogger.error(
        { err: stepError, userId: user.id, decisionId, backOnHold: !sendAsked },
        'Held send release step failed'
      );
      return sendAsked
        ? refused(502, 'not_confirmed', 'We could not confirm the message was sent')
        : refused(503, 'unreadable', 'Could not check this just now. Nothing was sent.');
    }
  } catch (error) {
    requestLogger.error({ err: error }, 'Held send request failed');
    return refused(500, 'internal', 'Internal server error', error instanceof Error ? error.message : String(error));
  }
}
