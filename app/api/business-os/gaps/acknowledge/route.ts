/**
 * POST /api/business-os/gaps/acknowledge
 *
 * "Understood" on a late invoice the platform is still chasing, in Needs-you.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Needs-you lists every late invoice, including the ones the chaser or an
 * agent is working, each saying so. An owner who has read that does not need
 * to see the row every day. This records that they have, as a client activity
 * (the same way "keep the payment" records its decision), and the gaps route
 * reads it back and stops showing the row.
 *
 * Only while the platform is still chasing it. Once nobody is, the invoice is
 * the owner's to act on again and the row comes back, acknowledged or not:
 * hiding money that nothing is chasing is the one outcome this must not
 * produce. That rule lives in the gaps route, which is where "still chasing"
 * is known.
 *
 * Display only. The gap definition itself is untouched, because the chasing
 * agent builds its own work queue from it.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

import { getUser } from '@/lib/auth';
import { createLogger } from '@/lib/logger';
import { AuditTrailService } from '@/lib/services/AuditTrailService';
import { paymentInvoiceRepository } from '@/lib/repositories/PaymentRepository';
import { crmActivityRepository } from '@/lib/repositories/CRMActivityRepository';
import { businessProfileRepository } from '@/lib/repositories/BusinessProfileRepository';
import { activitySentence, INVOICE_CHASE_ACKNOWLEDGED } from '@/lib/business-os/activityText';
import { needsYouFieldSchema, recordNeedsYouReaction } from '@/lib/business-os/reactions/recordNeedsYouReaction';

const logger = createLogger({ module: 'API', service: 'AcknowledgeLateInvoice' });
const auditTrail = AuditTrailService.getInstance();

const bodySchema = z.object({
  invoiceId: z.string().uuid(),
  /* Learning Loop Phase A slice 6: the Needs-you row this press answers (SR-9). */
  ...needsYouFieldSchema,
});

export async function POST(request: NextRequest) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId });

  try {
    const user = await getUser();
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: 'Invalid request',
          details: process.env.NODE_ENV === 'development' ? parsed.error.flatten() : undefined,
        },
        { status: 400 }
      );
    }

    const { invoiceId, needsYou } = parsed.data;

    const { data: invoice, error: invoiceError } = await paymentInvoiceRepository.findById(
      invoiceId,
      user.id
    );

    if (invoiceError || !invoice) {
      return NextResponse.json({ success: false, error: 'Invoice not found' }, { status: 404 });
    }

    if (!invoice.contact_id) {
      /* An activity belongs to a client. With none there is nowhere to record
         the decision and nothing for the card to read back. */
      return NextResponse.json(
        { success: false, code: 'no_contact', error: 'This invoice has no client' },
        { status: 400 }
      );
    }

    /* Written in the owner's language: it is their own timeline. */
    const { data: language } = await businessProfileRepository.findLanguage(user.id);
    const ownerLocale = language || 'en';

    const activity = await crmActivityRepository.create({
      user_id: user.id,
      contact_id: invoice.contact_id,
      activity_type: INVOICE_CHASE_ACKNOWLEDGED,
      title: activitySentence(
        INVOICE_CHASE_ACKNOWLEDGED,
        { invoice: invoice.invoice_number || 'the invoice' },
        ownerLocale
      ),
      auto_logged: false,
      source_capability: 'payments',
      source_entity_id: invoiceId,
    });

    if (activity.error) {
      requestLogger.error({ err: activity.error, invoiceId }, 'Could not record the acknowledgement');
      return NextResponse.json(
        { success: false, error: 'Could not record that' },
        { status: 500 }
      );
    }

    auditTrail
      .log({
        action: 'LATE_INVOICE_ACKNOWLEDGED',
        entityType: 'payment_invoice',
        entityId: invoiceId,
        userId: user.id,
        severity: 'info',
        request,
      })
      .catch(err => requestLogger.error({ err }, 'Audit failed (non-blocking)'));

    /* The owner's reaction (A1-R5), after the acknowledgement; never changes this answer (A1-R10). */
    await recordNeedsYouReaction({
      userId: user.id,
      context: needsYou,
      pressed: 'acknowledge_chase',
      entityType: 'payment_invoice',
      entityId: invoiceId,
      contactId: invoice.contact_id,
      logger: requestLogger,
    });

    requestLogger.info({ invoiceId }, 'Late invoice acknowledged while the platform chases it');

    return NextResponse.json({ success: true });
  } catch (error) {
    requestLogger.error({ err: error }, 'Request failed');
    return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 });
  }
}
