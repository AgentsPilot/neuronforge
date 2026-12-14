/**
 * Send one contact a link they can book themselves in with.
 *
 * The one-click reply behind the Incoming enquiries card. All of the judgement
 * — is there a bookable link, does its journey actually run, has this person
 * already been written to — lives in `LeadBookingLinkService`, so the chase in
 * a later phase reaches exactly the same decisions from a cron rather than
 * re-implementing them.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getUser } from '@/lib/auth';
import { createLogger } from '@/lib/logger';
import { sendBookingLink } from '@/lib/services/LeadBookingLinkService';
import { jobForNeedsYouAction } from '@/lib/business-os/gaps/actions';
import { z } from 'zod';
import { needsYouFieldSchema, recordNeedsYouReaction } from '@/lib/business-os/reactions/recordNeedsYouReaction';

const logger = createLogger({ module: 'SendBookingLinkAPI' });

/*
 * A service id and nothing else.
 *
 * Deliberately no URL: the caller says WHICH of the business's own services to
 * point at, never where to send somebody. The service is then re-read scoped to
 * this user inside the service layer, so a foreign id is refused rather than
 * turned into a link. No `user_id` field, and no `.passthrough()`.
 */
const SendSchema = z.object({
  service_id: z.string().uuid().nullish(),
  /*
   * The one reminder, for somebody who already has the invitation. The
   * service's own claim allows exactly one (`booking_link_chase`), so a second
   * press cannot send a second reminder. Pressed from the journey card, after
   * the owner has seen the reminder's wording.
   */
  reminder: z.boolean().optional(),
  /* Learning Loop Phase A slice 6: the Needs-you row this press answers, if any (SR-9). */
  ...needsYouFieldSchema,
});

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  const { id: contactId } = await params;
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId, contactId });

  try {
    const user = await getUser();
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const validated = SendSchema.parse(body);

    const outcome = await sendBookingLink(contactId, user.id, {
      serviceId: validated.service_id ?? null,
      reminder: validated.reminder === true,
      // A person clicked Send, in reply to an enquiry. Transactional.
      trigger: 'owner',
      /* S-17 (Learning Loop Phase A 5b): the owner acting, recorded through
         the gate as an `owner` row, never held or refused; after it went, the
         queued invite and chase for this person close `sent_by_owner`. The
         job is read from the one Needs-you action map (S4-D1). A stranger who
         emailed in is recorded as `email_enquiry` inside the service. */
      sender: 'owner',
      jobId: jobForNeedsYouAction('send_booking_link') ?? 'lead_enquiry',
      origin: { route: 'crm/contacts/send-booking-link' },
    });

    if (!outcome.ok) {
      /*
       * A refusal is reported as 200 with a reason, not as an error.
       *
       * Every one of these is a thing the OWNER can fix — set your working
       * hours, this person left no email address — and the card renders the
       * reason as a next step. A 4xx would put it in a generic error toast that
       * says nothing useful.
       */
      requestLogger.info({ reason: outcome.reason }, 'Booking link not sent');
      return NextResponse.json({
        success: false,
        reason: outcome.reason,
        detail: outcome.detail,
      });
    }

    /*
     * The owner's reaction (A1-R5), after the service said yes: the contact is
     * one it read user-scoped. Never changes this answer (A1-R10).
     */
    await recordNeedsYouReaction({
      userId: user.id,
      context: validated.needsYou,
      pressed: 'send_booking_link',
      entityType: 'crm_contact',
      entityId: contactId,
      contactId,
      logger: requestLogger,
    });

    return NextResponse.json({
      success: true,
      alreadySent: outcome.alreadySent,
      bookingUrl: outcome.bookingUrl,
      serviceName: outcome.serviceName,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ success: false, error: 'Invalid request' }, { status: 400 });
    }
    requestLogger.error({ err: error }, 'Failed to send booking link');
    return NextResponse.json(
      { success: false, error: 'Failed to send the booking link' },
      { status: 500 }
    );
  }
}
