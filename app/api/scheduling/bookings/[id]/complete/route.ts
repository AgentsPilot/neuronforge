/**
 * POST /api/scheduling/bookings/[id]/complete
 * Mark a booking as completed
 */

import { NextRequest, NextResponse } from 'next/server';
import { getUser } from '@/lib/auth';
import { createLogger } from '@/lib/logger';
import { AuditTrailService } from '@/lib/services/AuditTrailService';
import { schedulingBookingRepository } from '@/lib/repositories/SchedulingRepository';
import { crmContactRepository } from '@/lib/repositories/CRMContactRepository';
import { readNeedsYouContext, recordNeedsYouReaction } from '@/lib/business-os/reactions/recordNeedsYouReaction';

const logger = createLogger({ module: 'SchedulingBookingCompleteAPI' });
const auditTrail = AuditTrailService.getInstance();

export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId });

  try {
    // 1. Authenticate
    const user = await getUser();
    if (!user) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      );
    }

    const bookingId = params.id;

    /* Learning Loop Phase A slice 6: the Needs-you row this press answers, if any (SR-9). */
    const reacting = readNeedsYouContext(await request.json().catch(() => null));
    if (!reacting.ok) {
      return NextResponse.json({ success: false, error: 'Invalid input' }, { status: 400 });
    }

    requestLogger.info({ userId: user.id, bookingId }, 'Marking booking as completed');

    // 2. Complete booking
    const result = await schedulingBookingRepository.complete(bookingId, user.id);

    if (result.error) {
      requestLogger.error({ err: result.error, userId: user.id, bookingId }, 'Failed to complete booking');
      return NextResponse.json(
        { success: false, error: 'Failed to complete booking' },
        { status: 500 }
      );
    }

    if (!result.data) {
      return NextResponse.json(
        { success: false, error: 'Booking not found' },
        { status: 404 }
      );
    }

    /*
     * ───────────────────────────────────────────────────────────────────────
     * A PACKAGE SESSION BILLS ITSELF WHEN IT IS HELD.
     *
     * A block sold "after each meeting" is approved with nothing due: each
     * meeting carries a stage of its own, waiting. Marking the meeting held is
     * the event that bills it, and this is the only place that event exists on
     * the owner's side.
     *
     * Finds nothing on an ordinary booking, which is almost all of them. Never
     * fatal: the meeting IS marked held, and a stage left unbilled is visible
     * in the drawer and one button away.
     * ───────────────────────────────────────────────────────────────────────
     */
    const { billSessionOnCompletion } = await import('@/lib/payments/billSessionOnCompletion');
    const billed = await billSessionOnCompletion(bookingId, user.id);

    if (billed) {
      requestLogger.info(
        { userId: user.id, bookingId, stageId: billed.stageId, invoiceId: billed.invoiceId },
        'Held session billed on completion'
      );
    }

    // 3. Get contact name for audit log
    let contactName = 'Client';
    if (result.data.contact_id) {
      const contactResult = await crmContactRepository.findById(result.data.contact_id, user.id);
      if (contactResult.data) {
        contactName = `${contactResult.data.first_name || ''} ${contactResult.data.last_name || ''}`.trim() || 'Client';
      }
    }

    // 4. Audit log (non-blocking)
    auditTrail
      .log({
        action: 'SCHEDULING_BOOKING_COMPLETED',
        userId: user.id,
        entityType: 'scheduling_booking',
        entityId: bookingId,
        resourceName: `Booking for ${contactName}`,
        request
      })
      .catch(err => requestLogger.error({ err }, 'Audit failed'));

    /* The owner's reaction (A1-R5), after the work succeeded; never changes this answer (A1-R10). */
    await recordNeedsYouReaction({
      userId: user.id,
      context: reacting.context,
      pressed: 'mark_held',
      entityType: 'scheduling_booking',
      entityId: bookingId,
      contactId: result.data.contact_id ?? null,
      logger: requestLogger,
    });

    // 5. Return success
    requestLogger.info({ bookingId, userId: user.id }, 'Booking marked as completed');
    return NextResponse.json({
      success: true,
      booking: result.data
    });

  } catch (error) {
    requestLogger.error({ err: error }, 'Request failed');
    return NextResponse.json(
      {
        success: false,
        error: 'Internal server error',
        details: process.env.NODE_ENV === 'development' ? (error as Error).message : undefined
      },
      { status: 500 }
    );
  }
}
