/**
 * POST /api/scheduling/bookings
 * GET /api/scheduling/bookings
 * Scheduling bookings endpoints - create and list bookings
 */

import { NextRequest, NextResponse } from 'next/server';
import { BOOKING_STATUSES } from '@/lib/business-os/bookingStatus';
import type { BookingStatus } from '@/lib/business-os/bookingStatus';
import { getUser } from '@/lib/auth';
import { createLogger } from '@/lib/logger';
import { schedulingBookingRepository } from '@/lib/repositories/SchedulingRepository';
import { crmContactRepository } from '@/lib/repositories/CRMContactRepository';
import { crmPipelineStagesRepository } from '@/lib/repositories/CRMPipelineStagesRepository';
import {
  createBooking,
  BookingSlotUnavailableError,
  BookingOnClosedDayError
} from '@/lib/services/BookingLifecycleService';
import { z } from 'zod';
import { supabaseServer } from '@/lib/supabaseServer';
import {
  journeyGaps,
  isBlockingGap,
  describeJourneyGap,
  describeJourneyGaps,
} from '@/lib/business-os/journeyReadiness';
import { safeTimezone } from '@/lib/scheduling/businessTime';
import { journeySteps } from '@/lib/business-os/clientJourney';

const logger = createLogger({ module: 'SchedulingBookingsAPI' });

// Validation schemas
// Contact can be provided directly OR created from client_* fields
const createBookingSchema = z.object({
  service_id: z.string().uuid(),
  /*
   * Optional, because not every service has a time.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * A course, a product, a deliverable — `is_scheduled: false` — is bought
   * rather than booked into a slot, and its client journey has no scheduling
   * step. The PUBLIC booking route has always allowed this and written nulls;
   * this one demanded a datetime, so the same course booked from the CRM drawer
   * asked the owner to pick an hour that means nothing and that no client ever
   * saw a picker for.
   *
   * Both or neither: a start with no end is not a booking, and the service
   * layer treats "no time" as a single state rather than two half-known ones.
   * ───────────────────────────────────────────────────────────────────────────
   */
  start_time: z.string().datetime().optional(),
  end_time: z.string().datetime().optional(),
  timezone: z.string().optional(),
  notes: z.string().optional(),
  booking_source: z.string().optional(),
  // Contact - either provide contact_id OR client_* fields to create/find contact
  contact_id: z.string().uuid().optional(),
  // Client fields for creating/finding contact (used if contact_id not provided)
  client_first_name: z.string().optional(),
  client_last_name: z.string().optional(),
  client_email: z.string().email().optional(),
  client_phone: z.string().optional(),
  // Payment options
  create_invoice: z.boolean().optional().default(true),
  payment_plan_id: z.string().uuid().optional(),
  // Intake form option
  send_intake_form: z.boolean().optional().default(false),
  /*
   * The owner was shown "you are closed that day" and said book it anyway.
   *
   * Never defaulted true, and never sent by a surface that did not ask: the bug
   * this exists for was a client confirmed into a closed day with nobody having
   * decided that.
   */
  allow_closed_day: z.boolean().optional().default(false)
}).refine(
  data => data.contact_id || (data.client_first_name && data.client_email),
  { message: 'Either contact_id or (client_first_name + client_email) is required' }
);

const listBookingsSchema = z.object({
  service_id: z.string().uuid().optional(),
  contact_id: z.string().uuid().optional(),
  status: z.enum(BOOKING_STATUSES).optional(),
  // Use .refine for date validation to accept ISO strings with any valid format
  start_date: z.string().refine(val => !isNaN(Date.parse(val)), { message: 'Invalid date format' }).optional(),
  end_date: z.string().refine(val => !isNaN(Date.parse(val)), { message: 'Invalid date format' }).optional(),
  limit: z.number().min(1).max(500).optional(), // Increased max to 500 for calendar views
  offset: z.number().min(0).optional(),
  /*
   * Attach each booking's meeting ATTEMPTS — see `listAttempts`.
   *
   * Opt-in because it costs a second query and only the contact drawer's
   * journey draws them. The calendar, the chat and the plugin executor all
   * call this route and none of them should pay for it.
   */
  include_attempts: z.boolean().optional(),
  /*
   * A DIARY WINDOW, measured on the appointments rather than on the job.
   *
   * `start_date`/`end_date` above filter the booking's own `start_time`, which
   * is NULL on every package — its hours live on its sessions. A calendar
   * asking for a week through those two gets every package silently dropped,
   * which is the exact failure that had the grid offering hours the booking
   * engine then refused.
   *
   * A calendar passes these instead. Everything else keeps the old two.
   */
  meetings_from: z
    .string()
    .refine(val => !isNaN(Date.parse(val)), { message: 'Invalid date format' })
    .optional(),
  meetings_to: z
    .string()
    .refine(val => !isNaN(Date.parse(val)), { message: 'Invalid date format' })
    .optional()
});

export async function POST(request: NextRequest) {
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

    // 2. Validate input
    const body = await request.json();
    const validated = createBookingSchema.parse(body);

    /*
     * Whether this service has a time at all, decided by the service — not by
     * whether the caller happened to send one.
     *
     * ─────────────────────────────────────────────────────────────────────────
     * `journeySteps` is the resolver every booking surface answers with, so the
     * question "does this involve picking a time" has one answer across the
     * public dialog, the smart link, the wizard and this route.
     *
     * FAILS CLOSED. A service that cannot be read is treated as scheduled, so a
     * missing time is refused rather than quietly saved as an appointment with
     * no hour. And a time sent for a service that has no date step is dropped
     * rather than honoured: the journey is the authority, not the payload.
     * ─────────────────────────────────────────────────────────────────────────
     */
    const { data: journeyService } = await supabaseServer
      .from('scheduling_services')
      .select('is_scheduled, collection, price, sale_mode')
      .eq('id', validated.service_id)
      .eq('user_id', user.id)
      .maybeSingle();

    const serviceNeedsSchedule = journeyService
      ? journeySteps(journeyService).includes('datetime')
      : true;

    if (serviceNeedsSchedule && !(validated.start_time && validated.end_time)) {
      return NextResponse.json(
        {
          success: false,
          code: 'time_required',
          error: 'This service is booked into a time, so a start and end are required',
        },
        { status: 400 }
      );
    }

    const startTime = serviceNeedsSchedule ? validated.start_time : undefined;
    const endTime = serviceNeedsSchedule ? validated.end_time : undefined;

    requestLogger.info(
      { userId: user.id, serviceId: validated.service_id, contactId: validated.contact_id, clientEmail: validated.client_email },
      'Creating booking'
    );

    // 3. Resolve contact_id - create or find contact if not provided
    let contactId = validated.contact_id;
    let contactName = '';
    let contactEmail: string | null = null;

    if (!contactId && validated.client_email) {
      // Try to find existing contact by email
      const existingContactResult = await crmContactRepository.findByEmail(
        validated.client_email,
        user.id
      );

      if (existingContactResult.data) {
        contactId = existingContactResult.data.id;
        contactName = `${existingContactResult.data.first_name || ''} ${existingContactResult.data.last_name || ''}`.trim();
        contactEmail = existingContactResult.data.email || null;
        requestLogger.debug({ contactId, email: validated.client_email }, 'Found existing contact');
      } else {
        // Create new contact - get user's first pipeline stage
        // `list` returns them ordered by position, so [0] is the entry stage.
        const { data: firstStage } = await crmPipelineStagesRepository.firstStageKey(user.id);

        const newContactResult = await crmContactRepository.create({
          user_id: user.id,
          first_name: validated.client_first_name || '',
          last_name: validated.client_last_name || null,
          email: validated.client_email,
          phone: validated.client_phone || null,
          ...(firstStage ? { stage: firstStage } : {}),
          tags: [],
          source: 'booking'
        });

        if (newContactResult.error) {
          requestLogger.error({ err: newContactResult.error }, 'Failed to create contact for booking');
          return NextResponse.json(
            { success: false, error: 'Failed to create contact' },
            { status: 500 }
          );
        }

        contactId = newContactResult.data!.id;
        contactName = `${validated.client_first_name || ''} ${validated.client_last_name || ''}`.trim();
        contactEmail = validated.client_email;
        requestLogger.info({ contactId, email: validated.client_email, stage: firstStage }, 'Created new contact for booking');
      }
    } else if (contactId) {
      // Fetch contact name and email for logging/invoicing
      const contactResult = await crmContactRepository.findById(contactId, user.id);
      if (contactResult.data) {
        contactName = `${contactResult.data.first_name || ''} ${contactResult.data.last_name || ''}`.trim();
        // Use client_email from request if provided, otherwise fall back to database email
        contactEmail = validated.client_email || contactResult.data.email || null;
      }
    }

    if (!contactId) {
      return NextResponse.json(
        { success: false, error: 'Contact is required for booking' },
        { status: 400 }
      );
    }

    /*
     * ───────────────────────────────────────────────────────────────────────
     * CAN THIS SERVICE ACTUALLY BE HONOURED?
     *
     * The booking dialog asks the same question before it lets Save through,
     * but a client-side gate is a convenience and this is the authority: the
     * chat creates bookings through `MutateExecutor` with no gate at all, and
     * anything holding an auth cookie can POST here directly.
     *
     * Per SERVICE, because the answer differs inside one catalogue — a free
     * intro needs only a time, a paid programme needs the invoice details
     * behind it. `isBlockingGap` keeps the processor out of it: a booking with
     * no card processor falls back to an invoice and is perfectly valid.
     *
     * Fails OPEN. `journeyGaps` reaches the database three times, and an
     * outage there must not stop a business recording work it has agreed. The
     * refusal below only fires on a gap we positively found.
     * ───────────────────────────────────────────────────────────────────────
     */
    try {
      const { data: gateService } = await supabaseServer
        .from('scheduling_services')
        .select('service_name, is_scheduled, collection, price, sale_mode')
        .eq('id', validated.service_id)
        .eq('user_id', user.id)
        .maybeSingle();

      if (gateService) {
        const blocking = (
          await journeyGaps(user.id, [
            {
              name: gateService.service_name,
              is_scheduled: gateService.is_scheduled,
              collection: gateService.collection,
              /* A quote ends in an invoice too — see `JourneyReadinessService.sale_mode`. */
              sale_mode: gateService.sale_mode,
              price: gateService.price,
            },
          ])
        ).filter(isBlockingGap);

        if (blocking.length > 0) {
          requestLogger.info(
            { userId: user.id, serviceId: validated.service_id, gaps: blocking.map(g => g.kind) },
            'Booking refused: the service is not ready to be honoured'
          );
          return NextResponse.json(
            {
              success: false,
              error: describeJourneyGaps(blocking),
              reason: blocking[0].kind,
              gaps: blocking.map(gap => ({ kind: gap.kind, message: describeJourneyGap(gap) })),
            },
            { status: 400 }
          );
        }
      }
    } catch (gateError) {
      requestLogger.warn({ err: gateError }, 'Readiness check failed; allowing the booking');
    }

    // 4. Create the booking — conflict checks, calendar, invoice, confirmation.
    //
    // The whole sequence lives in BookingLifecycleService so the chat creates a
    // booking the same way this route does. Doing it here meant an appointment
    // booked any other way skipped the overlap check, the calendar and the
    // client's confirmation.
    /*
     * ─────────────────────────────────────────────────────────────────────────
     * THE BUSINESS'S ZONE, RESOLVED HERE RATHER THAN TRUSTED FROM THE CLIENT.
     *
     * `validated.timezone` is whatever the caller sent, and the booking dialog
     * sent nothing — so bookings were stamped with an empty zone or with the
     * browser's, and the client's confirmation email, which formats against
     * that column, printed a time nobody had chosen. One appointment read
     * 12:00 AM in the drawer, 4:00 AM in the email and 7:00 AM where the work
     * actually happens.
     *
     * Read from `user_preferences`, the same column the public booking page
     * uses, so a booking taken by the owner and one taken by a client carry the
     * same clock. A caller may still pass one explicitly — an importer moving
     * historical bookings needs to — but nothing is inferred from the browser.
     */
    const { data: ownerPrefs } = await supabaseServer
      .from('user_preferences')
      .select('timezone')
      .eq('user_id', user.id)
      .maybeSingle();

    const result = await createBooking({
      userId: user.id,
      /* The owner's booking dialog (Phase A 5b): its intake request is an owner send. */
      sender: 'owner',
      serviceId: validated.service_id,
      contactId,
      startTime,
      endTime,
      timezone: validated.timezone || safeTimezone(ownerPrefs?.timezone),
      notes: validated.notes,
      bookingSource: validated.booking_source,
      createInvoice: validated.create_invoice,
      sendIntakeForm: validated.send_intake_form,
      allowClosedDay: validated.allow_closed_day,
      contactName,
      contactEmail,
      request,
      logger: requestLogger
    });

    if (result.error) {
      /*
       * A day the owner closed is a question, not a conflict.
       *
       * Reported apart from the slot conflicts below because the remedy is
       * different: nobody else has the hour, and the dialog's answer is to ask
       * the owner and send `allow_closed_day` if they mean it. `code` is what
       * the dialog switches on — the message is for a human reading a log.
       */
      if (result.error instanceof BookingOnClosedDayError) {
        return NextResponse.json(
          {
            success: false,
            code: 'closed_day',
            error: result.error.message,
            closed: {
              kind: result.error.kind,
              date: result.error.dateKey,
              reason: result.error.closedReason,
              hours: result.error.hours ?? null
            }
          },
          { status: 409 }
        );
      }

      // A taken slot is not a failure of the system — it is an answer, and the
      // client needs the conflicting booking to choose another time.
      if (result.error instanceof BookingSlotUnavailableError) {
        return NextResponse.json(
          {
            success: false,
            error: result.error.reason === 'overlap' ? 'Time slot conflict' : 'Time slot blocked',
            message: result.error.message,
            conflicting_booking: result.error.conflictingBooking
          },
          { status: 409 }
        );
      }

      requestLogger.error({ err: result.error, userId: user.id }, 'Failed to create booking');
      return NextResponse.json(
        { success: false, error: 'Failed to create booking' },
        { status: 500 }
      );
    }

    // 5. Return success
    return NextResponse.json({
      success: true,
      booking: result.data!.booking,
      invoice: result.data!.invoice
    });

  } catch (error) {
    if (error instanceof z.ZodError) {
      requestLogger.warn({ err: error }, 'Validation error');
      return NextResponse.json(
        {
          success: false,
          error: 'Invalid input',
          details: process.env.NODE_ENV === 'development' ? error.errors : undefined
        },
        { status: 400 }
      );
    }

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

export async function GET(request: NextRequest) {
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

    // 2. Parse query parameters
    const { searchParams } = new URL(request.url);
    const queryParams = {
      service_id: searchParams.get('service_id') || undefined,
      contact_id: searchParams.get('contact_id') || undefined,
      status: (searchParams.get('status') || undefined) as BookingStatus | undefined,
      start_date: searchParams.get('start_date') || undefined,
      end_date: searchParams.get('end_date') || undefined,
      limit: searchParams.get('limit') ? parseInt(searchParams.get('limit')!) : undefined,
      offset: searchParams.get('offset') ? parseInt(searchParams.get('offset')!) : undefined,
      include_attempts: searchParams.get('include_attempts') === 'true' || undefined,
      /*
       * READ THEM, or the window never reaches the database.
       *
       * This object is hand-built from a fixed list, so a parameter added to
       * the schema but not to this list is dropped before validation — Zod
       * sees a key that was never set and treats it as absent. The calendar
       * asked for one week and silently received every booking the account has
       * ever had: measured in the browser, 138 bookings expanding to 255
       * appointments to draw a week holding 62.
       */
      meetings_from: searchParams.get('meetings_from') || undefined,
      meetings_to: searchParams.get('meetings_to') || undefined
    };

    // Validate
    const validated = listBookingsSchema.parse(queryParams);

    requestLogger.info({ userId: user.id, params: validated }, 'Listing bookings');

    // 3. Get bookings
    const result = await schedulingBookingRepository.list(user.id, {
      serviceId: validated.service_id,
      contactId: validated.contact_id,
      status: validated.status,
      startDate: validated.start_date,
      endDate: validated.end_date,
      meetingsFrom: validated.meetings_from,
      meetingsTo: validated.meetings_to,
      limit: validated.limit,
      offset: validated.offset
    });

    if (result.error) {
      requestLogger.error({ err: result.error, userId: user.id }, 'Failed to list bookings');
      return NextResponse.json(
        { success: false, error: 'Failed to list bookings' },
        { status: 500 }
      );
    }

    // 4. Return success
    requestLogger.info({
      userId: user.id,
      bookingsCount: result.data?.length || 0,
      bookings: result.data?.map(b => ({
        id: b.id.substring(0, 8),
        start: b.start_time,
        status: b.status,
        contact_id: b.contact_id
      }))
    }, 'Returning bookings');

    /*
     * The ATTEMPTS at each booking, when they were asked for.
     *
     * Attached under `attempts` rather than merged into the row, so a booking
     * with one attempt — which is every booking that has never been
     * rescheduled after an outcome — is shaped exactly as it was before. The
     * journey falls back to its single meeting node for those, and nothing it
     * already drew changes.
     *
     * `listAttempts` returns `{}` on failure rather than throwing: a journey
     * that cannot read its attempts should draw what it drew yesterday, not
     * fail the whole booking list.
     */
    let bookings = result.data;

    if (validated.include_attempts && bookings?.length) {
      const attempts = await schedulingBookingRepository.listAttempts(
        user.id,
        bookings.map(b => b.id)
      );

      bookings = bookings.map(booking => ({
        ...booking,
        attempts: attempts[booking.id] ?? [],
      }));
    }

    return NextResponse.json({
      success: true,
      bookings,
      limit: validated.limit || 50,
      offset: validated.offset || 0
    });

  } catch (error) {
    if (error instanceof z.ZodError) {
      requestLogger.warn({ err: error }, 'Validation error');
      return NextResponse.json(
        {
          success: false,
          error: 'Invalid parameters',
          details: process.env.NODE_ENV === 'development' ? error.errors : undefined
        },
        { status: 400 }
      );
    }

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
