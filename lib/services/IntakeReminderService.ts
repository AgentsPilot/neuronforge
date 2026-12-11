/**
 * Chase a client who has not filled in their intake form.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The form is emailed when the booking is made, which for an appointment three
 * weeks out means it arrives three weeks early and is forgotten. The owner then
 * discovers it on the day, with a client in front of them and nothing to have
 * read beforehand — which is the whole point of collecting it.
 *
 * So: ONE reminder, a day before, and only while it can still be acted on.
 *
 * ONE, not a sequence. A second chase for a form somebody has already decided
 * not to fill in reads as nagging, and the owner can simply ask in the session.
 * The single stamp on the booking is what makes it one — it is set as the mail
 * goes out, so the next run finds nothing.
 *
 * WHO IS NOT CHASED
 *
 *   answered already          `intake_completed_at`
 *   cancelled, or done        anything but `confirmed`
 *   never asked               no `intake_sent_at` — nothing to remind them of
 *   nothing to prepare for    a quote request, or a service with no slot
 *   the business turned it off `intakeReachesClient` says so now
 *   the owner said no         `intake_reminder_enabled` is off, or the
 *                             business has no profile row (OQ-15, 20261144)
 *
 * The intake one is asked per booking rather than once per run, because a
 * business can switch intake off between the booking and the meeting, and the
 * client should not then be chased for a form nobody is waiting on.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/services/IntakeReminderService
 */

import { createLogger } from '@/lib/logger';
import { supabaseServer } from '@/lib/supabaseServer';
import { BookingEmailService } from '@/lib/services/BookingEmailService';
import { intakeAppliesToService } from '@/lib/business-os/intakeReach';
import { businessProfileRepository } from '@/lib/repositories/BusinessProfileRepository';
import { createHandlerFactsCache } from '@/lib/business-os/jobs/loadHandlerFacts';
/* Which meeting the form prepares for (ClickUp 1gaepaw0wjg). */
import { nextUpcomingSlot, readMeetingsForBookings } from '@/lib/scheduling/meetingFacts';

const logger = createLogger({ service: 'IntakeReminderService' });

/**
 * Businesses per bookings read. Each id is ~37 characters in the request URL,
 * so a chunk keeps the URL short however many businesses have the switch on
 * (the same reason `findAdminIdentitiesByUserIds` chunks).
 */
const CONSENT_CHUNK = 200;

/**
 * How long before the meeting to chase.
 *
 * A day: long enough that the client has an evening to do it, short enough that
 * the meeting is real to them. The cron runs hourly, so the window below is a
 * band rather than an instant — a booking is chased on the first run that finds
 * it inside the band, and the stamp keeps it from being chased again.
 */
const HOURS_BEFORE = 24;

/** Bookings sooner than this are left alone: a reminder they cannot act on is noise. */
const MIN_HOURS_BEFORE = 2;

export interface IntakeReminderResult {
  considered: number;
  sent: number;
  skipped: number;
  failed: number;
}

interface DueBooking {
  id: string;
  user_id: string;
  start_time: string;
  service: { sale_mode: string | null; is_scheduled: boolean | null } | null;
  /**
   * The appointment the form prepares for: the booking's next unanswered
   * meeting, or its own time when it has no meeting rows. Set by
   * `judgeByMeetings`; the email names this hour.
   */
  slot?: { start: string; end: string | null; meetingId?: string | null };
}

export class IntakeReminderService {
  /**
   * Send the reminders that are due right now.
   *
   * Sequential rather than parallel: these are emails on a shared transport,
   * and a burst is the fastest way to be rate limited. The volume is one per
   * meeting per day, so there is nothing to gain by hurrying.
   */
  async sendDue(limit = 200): Promise<IntakeReminderResult> {
    const now = Date.now();
    const from = new Date(now + MIN_HOURS_BEFORE * 3600 * 1000).toISOString();
    const to = new Date(now + HOURS_BEFORE * 3600 * 1000).toISOString();

    /*
     * ─────────────────────────────────────────────────────────────────────────
     * ONLY BUSINESSES THAT SAID YES (OQ-15, Learning Loop Phase A, SA SR-7).
     *
     * This reminder went to every business's clients with no switch anywhere.
     * `intake_reminder_enabled` (migration 20261144) is that switch: existing
     * businesses keep it on, new ones start off.
     *
     * Read ONCE per run, before any booking, and the bookings are then asked
     * for only those businesses. Asking per booking would be a query per row;
     * filtering after a capped read would let switched-off businesses fill the
     * cap and starve the ones that are on.
     *
     *   no profile row  not listed, so off (the sweep's answer)
     *   unreadable      nothing is sent this run, logged at `error`, and no
     *                   booking is stamped, so the next hourly run tries again
     * ─────────────────────────────────────────────────────────────────────────
     */
    const consent = await businessProfileRepository.listUserIdsWithSwitchOn('intake_reminder_enabled');
    if (consent.error || !consent.data) {
      logger.error(
        { err: consent.error },
        'Intake reminder switch unreadable; sending nothing this run'
      );
      return { considered: 0, sent: 0, skipped: 0, failed: 0 };
    }
    if (consent.data.length === 0) {
      logger.info('No business has the intake reminder switched on');
      return { considered: 0, sent: 0, skipped: 0, failed: 0 };
    }

    const candidates: DueBooking[] = [];
    for (let i = 0; i < consent.data.length && candidates.length < limit; i += CONSENT_CHUNK) {
      const businesses = consent.data.slice(i, i + CONSENT_CHUNK);
      const { data, error } = await this.findDue(businesses, from, to, limit - candidates.length);

      if (error) {
        logger.error({ err: error }, 'Could not read bookings due an intake reminder');
        return { considered: 0, sent: 0, skipped: 0, failed: 0 };
      }
      candidates.push(...data);

      /*
       * And the bookings whose MEETING is due though their own clock is not: a
       * make-up moved to tomorrow on a booking made for last week, or a
       * package session (the container has no hour). Never fatal: a failed
       * read leaves the booking-clock rows above, which is the old behaviour.
       */
      const byMeeting = await this.findDueByMeeting(
        businesses,
        from,
        to,
        limit,
        new Set(candidates.map(row => row.id))
      );
      candidates.push(...byMeeting);
    }

    const rows = await this.judgeByMeetings(candidates, from, to);

    /* Soonest first across every chunk, as the single read used to order them. */
    rows.sort((a, b) => Date.parse(a.slot?.start ?? a.start_time) - Date.parse(b.slot?.start ?? b.start_time));

    return this.sendEach(rows.slice(0, limit));
  }

  /**
   * The bookings due a reminder now, for these businesses only.
   *
   * The query is the one this service always ran, with one added line: the
   * `user_id` filter that keeps it to businesses whose switch is on.
   */
  private async findDue(
    businesses: string[],
    from: string,
    to: string,
    limit: number
  ): Promise<{ data: DueBooking[]; error: unknown }> {
    const { data, error } = await supabaseServer
      .from('scheduling_bookings')
      .select('id, user_id, start_time, service:scheduling_services(sale_mode, is_scheduled)')
      .in('user_id', businesses)
      .eq('status', 'confirmed')
      /*
       * And nobody has said what happened at the appointment yet.
       *
       * `status = 'confirmed'` used to carry this on its own, because an
       * outcome overwrote it. It no longer does — `markNoShow()` writes
       * `meeting_status` and leaves the status alone — so without this line the
       * reminder chases a client to fill in a preparation form for a meeting
       * they have already missed, or that was held days ago.
       *
       * `.is(null)` rather than excluding the settled values: in SQL
       * `NULL NOT IN (…)` is NULL, not true, so a NOT IN would drop every
       * unmarked booking and the reminder would never send at all.
       */
      .is('meeting_status', null)
      .is('intake_completed_at', null)
      .is('intake_reminded_at', null)
      .not('intake_sent_at', 'is', null)
      .gte('start_time', from)
      .lte('start_time', to)
      .order('start_time', { ascending: true })
      .limit(limit);

    if (error) return { data: [], error };
    return { data: (data || []) as unknown as DueBooking[], error: null };
  }

  /**
   * Bookings due by a MEETING in the window rather than by their own clock.
   *
   * Cross-tenant by design, like `findDue`: limited to the businesses whose
   * switch is on, and every booking is matched back to the meeting's own
   * `user_id`, so one business's meeting can never name another's booking.
   */
  private async findDueByMeeting(
    businesses: string[],
    from: string,
    to: string,
    limit: number,
    already: Set<string>
  ): Promise<DueBooking[]> {
    try {
      const { data: meetings, error } = await supabaseServer
        .from('scheduling_meetings')
        .select('booking_id, user_id')
        .in('user_id', businesses)
        .is('meeting_status', null)
        .gte('start_time', from)
        .lte('start_time', to)
        .limit(limit);
      if (error) throw error;

      const ownerOf = new Map<string, string>();
      for (const row of (meetings || []) as Array<{ booking_id: string | null; user_id: string | null }>) {
        if (row.booking_id && row.user_id && !already.has(row.booking_id)) ownerOf.set(row.booking_id, row.user_id);
      }
      if (ownerOf.size === 0) return [];

      const { data, error: bookingError } = await supabaseServer
        .from('scheduling_bookings')
        .select('id, user_id, start_time, service:scheduling_services(sale_mode, is_scheduled)')
        .in('user_id', businesses)
        .in('id', [...ownerOf.keys()])
        .eq('status', 'confirmed')
        /* Same reasons as `findDue`: still unanswered, form out, not back,
           not yet reminded. */
        .is('meeting_status', null)
        .is('intake_completed_at', null)
        .is('intake_reminded_at', null)
        .not('intake_sent_at', 'is', null);
      if (bookingError) throw bookingError;

      return ((data || []) as unknown as DueBooking[]).filter(
        booking => ownerOf.get(booking.id) === booking.user_id
      );
    } catch (err) {
      logger.warn({ err }, 'Could not read bookings due by meeting; using the booking clock only');
      return [];
    }
  }

  /**
   * Keep only the bookings whose NEXT unanswered meeting is in the window, and
   * attach that hour (ClickUp 1gaepaw0wjg).
   *
   * A booking moved by its meeting out of tomorrow is no longer due (it was
   * reminded a day before an hour nobody holds); one moved into tomorrow is.
   * Meetings are read per business with its own `user_id`. No meeting rows, or
   * a failed read: the booking's own time, exactly as `findDue` selected it.
   */
  private async judgeByMeetings(candidates: DueBooking[], from: string, to: string): Promise<DueBooking[]> {
    const fromMs = Date.parse(from);
    const toMs = Date.parse(to);
    const byUser = new Map<string, DueBooking[]>();
    for (const booking of candidates) {
      const list = byUser.get(booking.user_id) ?? [];
      list.push(booking);
      byUser.set(booking.user_id, list);
    }

    const due: DueBooking[] = [];
    for (const [userId, bookings] of byUser) {
      const facts = await readMeetingsForBookings(supabaseServer, userId, bookings.map(b => b.id));
      for (const booking of bookings) {
        const slot = nextUpcomingSlot(
          { id: booking.id, start_time: booking.start_time, meeting_status: null },
          facts,
          fromMs
        );
        if (!slot) continue;
        const at = Date.parse(slot.start);
        if (at < fromMs || at > toMs) continue;
        due.push({ ...booking, slot: { start: slot.start, end: slot.end, meetingId: slot.meetingId } });
      }
    }
    return due;
  }

  /** Send to each booking, one at a time. Unchanged from the single-read version. */
  private async sendEach(due: DueBooking[]): Promise<IntakeReminderResult> {
    const result: IntakeReminderResult = { considered: due.length, sent: 0, skipped: 0, failed: 0 };
    /* One resolver load per business per run (SA R-3). */
    const factsFor = createHandlerFactsCache();
    let deferred = 0;

    for (const booking of due) {
      /*
       * A quote request or a product has no meeting to prepare for. The send
       * path refuses these anyway; asking here keeps a pointless email attempt
       * — and its log line — out of the run entirely.
       */
      if (!intakeAppliesToService(booking.service)) {
        result.skipped++;
        continue;
      }

      try {
        /*
         * `manual: false` — this is the platform chasing on the business's
         * behalf, so it is the automatic path, and it inherits every check that
         * path makes: intake still switched on, a form still published.
         */
        const email = await BookingEmailService.sendIntakeFormRequest(booking.id, booking.user_id, {
          reminder: true,
          /* The meeting the form prepares for; the email names its hour. */
          ...(booking.slot ? { slot: booking.slot } : {}),
          /*
           * S-23 (Learning Loop Phase A 5b), and F-5: the gate's claim row is
           * written before the send, so two overlapping hourly runs cannot
           * both pass, and the intake chaser and the owner's press count
           * against the same one-a-day claim.
           */
          sender: 'chaser:intake_reminder',
          origin: { action: 'intake_reminder' },
          facts: await factsFor(booking.user_id),
        });

        /*
         * Who handles it could not be read: NOT stamped, so the next hourly
         * run asks again while the meeting is still ahead (SA SR-11).
         */
        if (email.deferred) {
          deferred++;
          continue;
        }

        if (email.sent) {
          result.sent++;
        } else {
          // Refused rather than broken — intake switched off since the booking,
          // or the form unpublished. Not a failure, and not worth retrying.
          result.skipped++;
          logger.info(
            { bookingId: booking.id, reason: email.error },
            'Intake reminder not applicable'
          );
        }

        /*
         * Stamped either way.
         *
         * A booking that was skipped must not be reconsidered on the next run:
         * the answer will be the same, and an hourly cron would ask it until
         * the meeting. The stamp records that this booking has had its one
         * chance at a reminder, which is what it means.
         */
        await this.stamp(booking.id, booking.user_id);
      } catch (err) {
        result.failed++;
        logger.error({ err, bookingId: booking.id }, 'Intake reminder failed');
        // Deliberately NOT stamped: a thrown error is a transport problem, and
        // the next run should try again while the meeting is still ahead.
      }
    }

    /* Logged once per run, not once per booking (SA SR-11). */
    if (deferred > 0) logger.warn({ deferred }, 'Some intake reminders wait: who handles them could not be read this run');

    logger.info(result, 'Intake reminders processed');
    return result;
  }

  private async stamp(bookingId: string, userId: string): Promise<void> {
    const { error } = await supabaseServer
      .from('scheduling_bookings')
      .update({ intake_reminded_at: new Date().toISOString() })
      .eq('id', bookingId)
      .eq('user_id', userId);

    if (error) {
      // Worth a warning: without the stamp this booking is chased again next
      // hour, which is the one failure mode this service must not have.
      logger.warn({ err: error, bookingId }, 'Could not stamp intake_reminded_at');
    }
  }
}

export const intakeReminderService = new IntakeReminderService();
