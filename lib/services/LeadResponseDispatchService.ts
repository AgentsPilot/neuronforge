/**
 * Drain the queue of replies owed to people who got in touch.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE ORDER MATTERS
 *
 *   reap   → return rows whose runner died, dead-letter the hopeless ones
 *   claim  → take a batch, exclusively, with attempts incremented
 *   send   → one row at a time
 *   close  → sent, or skipped with a reason
 *
 * Reaping FIRST so a row stuck by a dead lambda is eligible in the same run
 * rather than the next one.
 *
 * ON A THROW, THE ROW IS LEFT `processing`.
 *
 * Not marked failed. The reaper owns that decision, because it is the only
 * thing that knows how many attempts have been made and whether the lease has
 * actually expired. Marking it failed here would dead-letter a row on its first
 * transient error.
 *
 * WHO IS NOT WRITTEN TO
 *
 *   already booked     the outcome happened; chasing now is embarrassing
 *   already replied to the owner answered by hand
 *   switched off       the business turned auto-send off after it was queued
 *
 * Each is checked at SEND time rather than at queue time, because all three can
 * become true in the fifteen minutes or two days in between. That window is the
 * whole point of the delay.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/services/LeadResponseDispatchService
 */

import { randomUUID } from 'crypto';
import { supabaseServer } from '@/lib/supabaseServer';
import { crmActivityRepository } from '@/lib/repositories/CRMActivityRepository';
import { activitySentence, activityMoment } from '@/lib/business-os/activityText';
import { createLogger, type Logger } from '@/lib/logger';
import { leadResponseRepository, type LeadResponse } from '@/lib/repositories/LeadResponseRepository';
import { schedulingBookingRepository } from '@/lib/repositories/SchedulingRepository';
import { sendBookingLink } from '@/lib/services/LeadBookingLinkService';
import { whenDue } from '@/lib/business-os/gaps/whenDue';
import { OPERATIONAL_AUTOMATIONS } from '@/lib/business-os/gaps/automations';
import { automationApplies } from '@/lib/business-os/gaps/automationApplies';
import { findGaps } from '@/lib/business-os/gaps/findGaps';
/* Work about a MEETING is queued and resolved per meeting (ClickUp 1gaepaw0wjg). */
import {
  legacyCompletionCoversMeeting,
  legacyReminderCoversMeeting,
  meetingGateKey,
} from '@/lib/business-os/gaps/meetingQueue';
import {
  answersThroughBooking,
  findQueuedMeeting,
  liveMeetings,
  meetingsToJudge,
  readMeetingsForBookings,
  type MeetingFact,
} from '@/lib/scheduling/meetingFacts';
import { sendInvoice } from '@/lib/services/InvoiceDeliveryService';
import { sendQuoteReminder } from '@/lib/services/ProposalSendService';
import { marketingGate } from '@/lib/consent/marketingGate';
import { BookingEmailService, getBusinessLocale } from '@/lib/services/BookingEmailService';
import {
  preSendGate,
  mayProceed,
  refusalReason,
  recordSendFailed,
  type GateDecision,
} from '@/lib/business-os/jobs/preSendGate';

const logger = createLogger({ service: 'LeadResponseDispatchService' });

/** Must exceed the cron route's maxDuration, or a live row gets reclaimed. */
const LEASE_SECONDS = 90;
const MAX_ATTEMPTS = 3;
const BATCH = 25;

/**
 * What happened to one queued row.
 *
 * `reason` is the small closed set you group by; `detail` is the sentence that
 * explains this one row, present only where there is something to say. See
 * `LeadResponseRepository.markSkipped`.
 */
interface DispatchOutcome {
  sent: boolean;
  reason?: string;
  detail?: string;
  /**
   * The pre-send gate could not tell who handles the job (Learning Loop Phase
   * A, J-R5 send half): the row goes back to wait, not closed, with the attempt
   * given back (SA SR-11).
   */
  deferred?: true;
}

/** How long a row waits after a gate deferral. Spaces retries; spends no attempt. */
const GATE_DEFER_MS = 15 * 60_000;

export interface DispatchResult {
  reaped: number;
  enqueued: number;
  claimed: number;
  sent: number;
  skipped: number;
}


export interface DispatchOptions {
  /**
   * How many rows to claim this run. Defaults to `BATCH`.
   *
   * The owner's "Send now" passes a small number so their click waits for a
   * few rows, not a full batch (BL-7a part 2). Anything that is not a whole
   * number in 1..BATCH falls back to `BATCH`, so no caller can widen a run.
   */
  batch?: number;
  /**
   * Whether to run the approved-chase sweep before claiming. Default true;
   * only an explicit `false` skips the chase sweep. The reaper always runs.
   *
   * The owner's "Send now" passes `false`: the sweep lists every approved
   * business, which is not this owner's work and would lengthen a click that
   * now waits. The cron sweeps every 5 minutes, so nothing relies on the click
   * to enqueue (CR-P2-2).
   */
  sweep?: boolean;
}

function batchSize(requested: number | undefined): number {
  return typeof requested === 'number' && Number.isInteger(requested) && requested >= 1 && requested <= BATCH
    ? requested
    : BATCH;
}

export async function dispatchLeadResponses(options: DispatchOptions = {}): Promise<DispatchResult> {
  const batch = batchSize(options.batch);
  const runnerId = randomUUID();
  const result: DispatchResult = { reaped: 0, enqueued: 0, claimed: 0, sent: 0, skipped: 0 };

  result.reaped = await leadResponseRepository.reapStale(LEASE_SECONDS, MAX_ATTEMPTS);

  /*
   * Queue the chases the owner has approved.
   *
   * Enqueue BEFORE claiming, so something that became due this minute goes out
   * on this run rather than the next. Nothing here sends — every row still has
   * to be claimed exclusively below, so a slow enqueue cannot produce a double
   * send.
   */
  if (options.sweep !== false) result.enqueued = await enqueueApprovedChases();

  const rows = await leadResponseRepository.claimDue(runnerId, batch);
  result.claimed = rows.length;
  let deferred = 0;

  for (const row of rows) {
    try {
      const outcome = await dispatchOne(row);
      if (outcome.deferred) {
        await leadResponseRepository.defer(row.id, row.attempts, new Date(Date.now() + GATE_DEFER_MS).toISOString());
        deferred += 1;
      } else if (outcome.sent) {
        await leadResponseRepository.markSent(row.id);
        result.sent += 1;
      } else {
        await leadResponseRepository.markSkipped(row.id, outcome.reason || 'unknown', outcome.detail);
        result.skipped += 1;
      }
    } catch (err) {
      // Deliberately left `processing`. See the module header.
      logger.error({ err, id: row.id, userId: row.user_id }, 'Lead response threw; leaving it to the reaper');
    }
  }

  /* Logged once per run, not once per row (SA SR-11). */
  if (deferred > 0) {
    logger.warn({ deferred }, 'Some lead responses wait: who handles them could not be read this run');
  }

  return result;
}

async function dispatchOne(row: LeadResponse): Promise<DispatchOutcome> {
  const log = logger.child({ id: row.id, userId: row.user_id, contactId: row.contact_id, kind: row.kind });

  /*
   * Does the owner still permit this KIND of work?
   *
   * Per row rather than once per run, and per kind rather than one switch: a
   * business can withdraw permission in the window between the queue and the
   * send, and "reply to my enquiries" is a different consent from "chase my
   * clients for money".
   */
  /*
   * Which consent covers this row.
   *
   * Read from the same map the enqueuer writes by, so a kind cannot be queued
   * under one automation and checked against another.
   */
  const automation = OPERATIONAL_AUTOMATIONS.find(entry => entry.covers.includes(row.kind));

  if (!automation) return { sent: false, reason: 'unknown_kind' };

  const { data: profile } = await supabaseServer
    .from('business_profiles')
    .select(automation.column)
    .eq('user_id', row.user_id)
    .maybeSingle();

  if (!(profile as Record<string, unknown> | null)?.[automation.column]) {
    return { sent: false, reason: 'not_approved' };
  }

  /*
   * And can it still be done at all?
   *
   * Asked here as well as at enqueue because this is the choke point: a row
   * queued while an intake form was published must not send after it has been
   * withdrawn, and the queue has no idea that happened. Permission and
   * possibility are two different questions and both are asked at the moment of
   * sending.
   */
  if (!(await automationApplies(row.user_id, automation))) {
    return { sent: false, reason: 'no_longer_applicable' };
  }

  if (row.kind === 'invoice_chase') return chaseInvoice(row, log);
  if (row.kind === 'intake_chase') return chaseIntake(row, log);
  if (row.kind === 'meeting_reminder') return remindAboutMeeting(row, log);
  if (row.kind === 'meeting_complete') return completeMeeting(row, log);
  if (row.kind === 'quote_chase') return chaseQuote(row, log);
  if (row.kind === 'quote_last_call') return chaseQuote(row, log, 'last_call');
  return inviteOrChaseLead(row, log);
}


/**
 * Mark a meeting that has already happened as completed.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE ONLY DISPATCH THAT SENDS NOTHING.
 *
 * Every other branch here writes to a client. This one changes a status the
 * owner would otherwise have clicked, which is why it is the lowest-risk
 * automation on the board: nobody receives anything, and the worst case is a
 * flag an owner flips back.
 *
 * It routes through `schedulingBookingRepository.complete()` rather than
 * updating the row directly, and that matters for two reasons:
 *
 *   1. `update()` makes the status change an ATOMIC CLAIM
 *      (`.neq('status', target)`), so a booking already completed matches zero
 *      rows. Two concurrent drains cannot both "complete" the same meeting, and
 *      a replayed queue row is a no-op rather than a second event.
 *   2. That same path emits `booking.completed` on the event rail. Writing the
 *      row here would mark the meeting and leave the rail silent, so the
 *      retention metrics would quietly stop seeing completions the moment this
 *      automation was switched on.
 * ─────────────────────────────────────────────────────────────────────────────
 */
/**
 * One reminder on a quote the client has not answered.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * EVERYTHING IS RE-CHECKED, and the window here is the widest of any kind in
 * this file: the gap waits 72 hours before it reports a quote at all, so three
 * days have already passed when this runs. In that time the client can have
 * accepted, declined, or let it expire, and the owner can have withdrawn it or
 * sent a revision.
 *
 * A nudge about a decision somebody has already made is the worst outcome
 * available here — worse than silence, because it tells them nobody was
 * paying attention.
 * ─────────────────────────────────────────────────────────────────────────────
 */
async function chaseQuote(
  row: LeadResponse,
  log: Logger,
  /* `last_call`: the day-before note. Same checks, its own words, and one
     more: it must still be the day before. */
  variant: 'reminder' | 'last_call' = 'reminder'
): Promise<DispatchOutcome> {
  if (!row.entity_id) return { sent: false, reason: 'no_proposal' };

  const { data: proposal } = await supabaseServer
    .from('proposals')
    .select('id, status, valid_until')
    .eq('id', row.entity_id)
    .eq('user_id', row.user_id)
    .maybeSingle();

  if (!proposal) return { sent: false, reason: 'proposal_gone' };

  /*
   * Only a quote still waiting. Every other status is an answer: `accepted`
   * and `declined` are the client's, `withdrawn` and `superseded` are the
   * owner's, `expired` is the calendar's.
   */
  const status = (proposal.status ?? '').toLowerCase();
  if (status !== 'sent' && status !== 'viewed') {
    return { sent: false, reason: 'already_answered' };
  }

  /*
   * And one that is still open.
   *
   * `expired` is written by whatever sweeps for it, which may not have run —
   * so the DATE is checked here rather than trusting the status to have caught
   * up. Reminding somebody about a quote that lapsed yesterday invites them to
   * act on a price the business is no longer offering.
   */
  if (proposal.valid_until) {
    const until = Date.parse(`${proposal.valid_until}T23:59:59Z`);
    if (Number.isFinite(until) && until < Date.now()) {
      return { sent: false, reason: 'quote_expired' };
    }
  }

  /*
   * A last call drained on the deadline day itself would say "runs out
   * tomorrow" about a quote that runs out tonight. The queue can sit for a
   * while (a stalled drain, a retry), so the day is checked at send.
   */
  if (variant === 'last_call' && proposal.valid_until) {
    const lastDay = Date.parse(`${proposal.valid_until}T00:00:00Z`);
    if (Number.isFinite(lastDay) && Date.now() >= lastDay) {
      return { sent: false, reason: 'too_late' };
    }
  }

  const outcome = await sendQuoteReminder(row.entity_id, row.user_id, {
    automated: true,
    variant,
    /* S-8: the quote chaser's queued row, through the one pre-send gate. */
    sender: 'chaser:chase_quotes',
    origin: { queue: 'lead_responses', rowId: row.id },
  });

  if (!outcome.ok && outcome.deferred) return { sent: false, deferred: true };

  if (!outcome.ok && outcome.skipped) {
    /* The gate stopped it: another sender owns the quote, or a nudge already
       went this week. Ordinary, like the reasons below, never a send failure. */
    return { sent: false, reason: outcome.reason };
  }

  if (!outcome.ok) {
    /* Two different things. The guards above are reasons NOT to send and are
       ordinary; a refusal from the sender is a send that was meant to happen
       and did not, and the reason travels with the row. */
    if (
      outcome.reason === 'already_answered' ||
      outcome.reason === 'no_email' ||
      outcome.reason === 'recently_extended' ||
      /* Somebody already reminded this quote this week (the owner, or the
         "open again" note on an extension). The job is done, not failed. */
      outcome.reason === 'already_reminded'
    ) {
      return { sent: false, reason: outcome.reason };
    }
    log.error({ error: outcome.reason, proposalId: row.entity_id }, 'Quote reminder not sent');
    return { sent: false, reason: 'send_failed', detail: outcome.reason };
  }

  return { sent: true };
}

/* `answeredThroughBooking` moved to `meetingFacts.answersThroughBooking` (SA B1)
   so the Needs-you rows and this dispatcher read one rule. */
/**
 * The meeting a BOOKING-keyed completion row answers, for rows queued before
 * completions were queued per meeting.
 *
 * The earliest unanswered meeting that has started: the one the old
 * `meeting_unmarked` row was asking about. `meetings: null` means no meeting
 * rows or a failed read, and the caller takes the booking path exactly as
 * before. `target: null` with meetings means nothing has started unanswered.
 */
async function legacyCompletionTarget(
  userId: string,
  bookingId: string
): Promise<{ meetings: MeetingFact[] | null; target: MeetingFact | null }> {
  const facts = await readMeetingsForBookings(supabaseServer, userId, [bookingId]);
  const meetings = meetingsToJudge({ id: bookingId }, facts);
  if (!meetings) return { meetings: null, target: null };
  /*
   * And only once the automation's own wait has passed for THAT meeting (SA
   * S4): `delayHours` after its end (its start where no end was recorded),
   * the same wait the sweep gives a meeting-keyed row. Without it an old row
   * could mark a session that started minutes ago, before the owner had the
   * evening the wait exists to give them.
   */
  const waitMs =
    (OPERATIONAL_AUTOMATIONS.find(entry => entry.id === 'auto_complete_meetings')?.delayHours ?? 12) *
    60 * 60 * 1000;
  const now = Date.now();
  const target =
    liveMeetings(meetings)
      .filter(m => m.status === null && Date.parse(m.end ?? m.start) + waitMs <= now)
      .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))[0] ?? null;
  return { meetings, target };
}

async function completeMeeting(
  row: LeadResponse,
  log: Logger
): Promise<DispatchOutcome> {
  if (!row.entity_id) return { sent: false, reason: 'no_booking' };

  /*
   * ── WHICH MEETING (ClickUp 1gaepaw0wjg) ──────────────────────────────────
   *
   * Rows queued since completions became per-meeting carry the MEETING id;
   * older rows carry the booking id. A miss on the meeting read is how an old
   * row is told apart. An unreadable meeting read waits for the next drain
   * rather than guessing: acting on a meeting id as if it were a booking id
   * would answer for the wrong thing.
   */
  const queued = await findQueuedMeeting(supabaseServer, row.user_id, row.entity_id);
  if (!queued.ok) return { sent: false, deferred: true };
  const bookingId = queued.meeting ? queued.meeting.bookingId : row.entity_id;

  const { data: booking } = await supabaseServer
    .from('scheduling_bookings')
    /* `contact_id` and `timezone` are for the marker written below, which a
       completion is not allowed to go ahead without. */
    .select('id, status, start_time, contact_id, timezone')
    .eq('id', bookingId)
    .eq('user_id', row.user_id)
    .maybeSingle();

  if (!booking) return { sent: false, reason: 'booking_gone' };

  /*
   * Only a meeting still waiting to be marked.
   *
   * The owner marking it themselves between queueing and draining is the
   * expected case, not an error -- the delay exists to give them that chance.
   * A cancelled meeting must never be completed: it did not happen.
   */
  const status = (booking.status ?? '').toLowerCase();
  if (status !== 'confirmed' && status !== 'pending') {
    return { sent: false, reason: 'already_resolved' };
  }

  /*
   * And only one that is genuinely in the past.
   *
   * `dueAt` already encodes the twelve-hour wait, but a queue row can be
   * drained late, replayed, or written against a booking that was later moved
   * FORWARD. Checking the MEETING's own clock here (the booking's, for a
   * booking with no meeting rows) means a rescheduled meeting is never
   * completed before it happens.
   *
   * The meeting this row answers, and its clock. A meeting-keyed row names it;
   * an old booking-keyed row on a booking with meetings answers its earliest
   * unanswered started meeting; a booking with no meeting rows (or an
   * unreadable read) is the booking's own clock, exactly as before.
   */
  let target: MeetingFact | null = queued.meeting;
  let allMeetings: MeetingFact[] | null = null;
  if (queued.meeting) {
    const facts = await readMeetingsForBookings(supabaseServer, row.user_id, [booking.id]);
    allMeetings = meetingsToJudge({ id: booking.id }, facts);
  } else {
    const legacy = await legacyCompletionTarget(row.user_id, booking.id);
    allMeetings = legacy.meetings;
    target = legacy.target;
    if (allMeetings && !target) return { sent: false, reason: 'not_yet_past' };
  }

  /* Moved, held, missed or called off since it was queued: answered already.
     A moved attempt in particular gave its hour back to its replacement. */
  if (target && target.status !== null) {
    return { sent: false, reason: 'already_resolved' };
  }

  const slotStart = target ? target.start : booking.start_time;
  const startedAt = slotStart ? Date.parse(slotStart) : NaN;
  if (Number.isNaN(startedAt) || startedAt > Date.now()) {
    return { sent: false, reason: 'not_yet_past' };
  }

  /*
   * The marker goes down BEFORE the status, and the order is the whole safety.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * `completed` is one of three answers — the others are no-show and cancelled
   * — and this can only ever give the first. So every completion it writes has
   * to stay answerable: the triage row on the dashboard reads this activity and
   * offers "was this a no-show?" for a week afterwards.
   *
   * Written first because of what the two failures cost. A marker with no
   * completion is harmless — the triage row requires the booking to actually
   * BE completed, so a stray one is never shown, and the meeting simply stays
   * on the Needs You card as it was. A completion with no marker is the thing
   * worth avoiding: the booking leaves `meeting_unmarked` (it is no longer
   * confirmed or pending), nothing is sent to anyone, and a no-show is silently
   * recorded as attendance with no surface left to correct it on.
   *
   * So a marker that cannot be written stops the completion. The owner keeps
   * the prompt they already had, which is exactly the behaviour before this
   * automation existed.
   * ───────────────────────────────────────────────────────────────────────────
   */
  if (booking.contact_id) {
    /* The owner's own language: this sentence is read in their CRM timeline,
       not by the client, and an English line in a Hebrew timeline is the kind
       of seam `activitySentence` exists to remove. */
    const locale = await getBusinessLocale(row.user_id);
    /* The hour actually closed, which on a make-up or a session is not the
       booking's first. */
    const when = activityMoment(slotStart, locale, booking.timezone || undefined) || '';
    const marker = await crmActivityRepository.create({
      user_id: row.user_id,
      contact_id: booking.contact_id as string,
      activity_type: 'booking_auto_completed',
      title: activitySentence('booking_auto_completed', { date: when }, locale),
      auto_logged: true,
      source_capability: 'scheduling',
      /* The booking this answers for — what the triage row matches on. */
      source_entity_id: booking.id,
    });

    if (marker.error) {
      log.warn(
        { err: marker.error, bookingId: booking.id },
        'Could not record the auto-completion; leaving the meeting for the owner to mark'
      );
      return { sent: false, reason: 'marker_failed' };
    }
  }

  /*
   * ONE MEETING, NEVER THE PACKAGE (ClickUp 1gaepaw0wjg). Anything that is not
   * the booking's own single appointment is answered on the meeting itself;
   * `setMeetingOutcome` refuses a meeting already answered (its own atomic
   * claim) and mirrors a session onto the booking. See
   * `answersThroughBooking` for why the ordinary appointment still goes
   * through the booking.
   */
  if (target && !answersThroughBooking(target, booking.start_time, allMeetings)) {
    const session = await schedulingBookingRepository.setMeetingOutcome(target.id, row.user_id, 'held', 'system');
    if (session.error) {
      log.warn({ err: session.error, bookingId: booking.id, meetingId: target.id }, 'Could not mark the session completed');
      return { sent: false, reason: 'complete_failed' };
    }
    /* Somebody answered it first: nothing to change. */
    if (!session.data) return { sent: false, reason: 'already_resolved' };
    log.info({ bookingId: booking.id, meetingId: target.id }, 'Session marked completed automatically');
    return { sent: true };
  }

  /* `system`: a lead replying auto-completes this. No person pressed anything,
     and recording the owner would attribute a decision they did not make. */
  const { data, error } = await schedulingBookingRepository.complete(
    booking.id,
    row.user_id,
    'system'
  );

  if (error) {
    log.warn({ err: error, bookingId: booking.id }, 'Could not mark the meeting completed');
    return { sent: false, reason: 'complete_failed' };
  }

  /*
   * A null row means the atomic claim found nothing to change: somebody else
   * completed it first. Not a failure, and not a second event either.
   */
  if (!data) return { sent: false, reason: 'already_resolved' };

  log.info({ bookingId: booking.id }, 'Meeting marked completed automatically');
  return { sent: true };
}

/**
 * The meeting a BOOKING-keyed reminder row is about, for rows queued before
 * reminders were queued per meeting (ClickUp 1gaepaw0wjg).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Such a row was queued for the booking's own hour. For an ordinary reschedule
 * the booking's clock moved with the meeting, so the live meeting AT that hour
 * is the one to remind about: kept working exactly as it did. If no live
 * unanswered meeting is at that hour, the hour was moved by the meeting alone
 * (a make-up) or answered, and the meeting-keyed row the sweep writes for the
 * real hour is the one to send. Sending this one would name an hour nobody
 * holds.
 *
 *   { meeting: null }      no meeting rows, or the read failed: the booking's
 *                          own clock, as before
 *   { meeting }            the live meeting at the booking's hour
 *   { skip }               nothing to send from this row
 *   { defer }              the meeting-row check could not be read: wait for
 *                          the next drain rather than risk a second send (SA S3)
 * ─────────────────────────────────────────────────────────────────────────────
 */
async function legacyReminderSlot(
  userId: string,
  contactId: string | null,
  booking: { id: string; start_time: string | null }
): Promise<{ meeting: MeetingFact | null; skip?: string; defer?: boolean }> {
  const facts = await readMeetingsForBookings(supabaseServer, userId, [booking.id]);
  const meetings = meetingsToJudge({ id: booking.id }, facts);
  if (!meetings) return { meeting: null };
  const at = booking.start_time ? Date.parse(booking.start_time) : NaN;
  const meeting =
    liveMeetings(meetings).find(m => m.status === null && Date.parse(m.start) === at) ?? null;
  if (!meeting) return { meeting: null, skip: 'meeting_moved' };
  /*
   * And not one the sweep has already queued per meeting. Whichever of the two
   * rows drains first, exactly one reminder goes: this one stands down for a
   * live meeting-keyed row, and that one stands down only for an old row that
   * actually SENT (see `remindAboutMeeting`).
   */
  if (contactId) {
    const own = await leadResponseRepository.findRowFor(userId, 'meeting_reminder', contactId, meeting.id);
    /* Unreadable: wait for the next drain rather than risk a second send (SA S3). */
    if (!own.ok) return { meeting: null, defer: true };
    const status = own.row?.status;
    if (status === 'pending' || status === 'processing' || status === 'sent') {
      return { meeting: null, skip: 'superseded_by_meeting_row' };
    }
  }
  return { meeting };
}

/**
 * One reminder before the appointment, to whoever the owner asked for.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Two audiences, two switches, and they fail independently: a client address
 * that bounces must not cost the owner their own heads-up, and an owner with no
 * email on file must not stop the client being reminded.
 *
 * EVERYTHING IS RE-CHECKED HERE
 *
 * The row was queued hours ago — a day, for the default lead time — and in that
 * window the appointment can be cancelled, moved, or simply have happened. A
 * reminder about a cancelled appointment is worse than no reminder, and one
 * that arrives after the meeting is noise with the business's name on it.
 * ─────────────────────────────────────────────────────────────────────────────
 */
async function remindAboutMeeting(
  row: LeadResponse,
  log: Logger
): Promise<DispatchOutcome> {
  if (!row.entity_id) return { sent: false, reason: 'no_booking' };

  /*
   * ── WHICH MEETING (ClickUp 1gaepaw0wjg) ──────────────────────────────────
   *
   * Rows queued since reminders became per-meeting carry the MEETING id; older
   * rows carry the booking id, and a miss on the meeting read is how they are
   * told apart. Read with the owner's id, like everything after the claim. An
   * unreadable read waits for the next drain rather than guess.
   */
  const queued = await findQueuedMeeting(supabaseServer, row.user_id, row.entity_id);
  if (!queued.ok) return { sent: false, deferred: true };
  const bookingId = queued.meeting ? queued.meeting.bookingId : row.entity_id;

  const { data: booking } = await supabaseServer
    .from('scheduling_bookings')
    .select('id, status, start_time, contact_id')
    .eq('id', bookingId)
    .eq('user_id', row.user_id)
    .maybeSingle();

  if (!booking) return { sent: false, reason: 'booking_gone' };
  if ((booking.status ?? '').toLowerCase() !== 'confirmed') {
    return { sent: false, reason: `booking_${booking.status}` };
  }

  let meeting: MeetingFact | null = queued.meeting;
  if (meeting) {
    /* Moved, held, missed or called off since it was queued. A moved attempt
       gave its hour to its replacement, which has a row of its own. */
    if (meeting.status !== null) return { sent: false, reason: `meeting_${meeting.status}` };
    /*
     * The hand-over: an old booking-keyed row that already SENT for this hour
     * speaks for it (`legacyReminderCoversMeeting`). A pending one does not
     * stop this row: that one stands down for this one instead, so the two
     * can never both wait on each other.
     */
    if (booking.contact_id) {
      const legacy = await leadResponseRepository.findRowFor(
        row.user_id,
        'meeting_reminder',
        booking.contact_id as string,
        booking.id
      );
      /* Unreadable: wait for the next drain rather than risk a second send (SA S3). */
      if (!legacy.ok) return { sent: false, deferred: true };
      if (legacy.row && legacy.row.status === 'sent') {
        /*
         * THIS MEETING'S own due moment (SA C1): its start minus the owner's
         * lead hours, by the sweep's own `whenDue`, never this row's
         * `next_attempt_at`. A row deferred or retried has a later
         * `next_attempt_at`, which made an old reminder sent on time for this
         * very hour look too early, and the client was reminded twice.
         * Unreadable lead time: wait for the next drain (as SA S3).
         */
        const automation = OPERATIONAL_AUTOMATIONS.find(entry => entry.id === 'remind_about_meeting');
        const { data: leadProfile, error: leadError } = await supabaseServer
          .from('business_profiles')
          .select('meeting_reminder_hours_before')
          .eq('user_id', row.user_id)
          .maybeSingle();
        const dueAt =
          automation && !leadError
            ? whenDue(automation, { since: meeting.start, eventAt: meeting.start }, (leadProfile ?? {}) as Record<string, unknown>)
            : null;
        if (!dueAt) return { sent: false, deferred: true };
        if (legacyReminderCoversMeeting(legacy.row, { start: meeting.start, dueAt })) {
          return { sent: false, reason: 'already_reminded' };
        }
      }
    }
  } else {
    const legacy = await legacyReminderSlot(
      row.user_id,
      (booking.contact_id as string | null) ?? null,
      { id: booking.id, start_time: (booking.start_time as string | null) ?? null }
    );
    if (legacy.defer) return { sent: false, deferred: true };
    if (legacy.skip) return { sent: false, reason: legacy.skip };
    meeting = legacy.meeting;
  }

  /* The meeting's own hour; the booking's for a booking with no meeting rows. */
  const slotStart = meeting ? meeting.start : booking.start_time;
  const startsAt = slotStart ? Date.parse(String(slotStart)) : NaN;
  if (Number.isNaN(startsAt)) return { sent: false, reason: 'no_start_time' };
  if (startsAt < Date.now()) return { sent: false, reason: 'appointment_passed' };

  /*
   * Who the owner asked to be reminded. Read at SEND time, like the approval
   * itself — somebody who switches the owner copy off after the row was queued
   * should not receive one more.
   */
  const { data: profile, error: profileError } = await supabaseServer
    .from('business_profiles')
    .select('meeting_reminder_notify_client, meeting_reminder_notify_owner')
    .eq('user_id', row.user_id)
    .maybeSingle();

  /*
   * Unreadable means both, and says so out loud.
   *
   * The error is bound rather than destructured away so this cannot become one
   * of the silent fall-throughs: where the columns have not been added yet the
   * whole select is rejected, and the defaults below would otherwise be reached
   * with nothing recorded about why. Both-on is the migration's own default and
   * the only safe reading — the owner switched this automation on, so sending
   * the reminder is what they asked for; who receives it is the part in doubt.
   */
  if (profileError) {
    log.warn({ err: profileError }, 'Reminder audience unreadable; reminding both');
  }

  const notifyOwner = (profile as Record<string, unknown> | null)?.meeting_reminder_notify_owner !== false;
  let notifyClient = (profile as Record<string, unknown> | null)?.meeting_reminder_notify_client !== false;

  if (!notifyClient && !notifyOwner) return { sent: false, reason: 'nobody_to_notify' };

  /*
   * THE ONE GATE, for the CLIENT's copy only (Learning Loop Phase A 5b, S-20).
   * The owner's own heads-up reaches no client and is not a job. Once per
   * booking across the reminder's senders: the advisor's reminder already
   * sent for this booking refuses it `duplicate_within:booking_reminder`. A
   * resent confirmation is its own job (`booking_confirmation`, SA CR5b-1)
   * and never refuses it. The booking was read
   * user-scoped above (SA SR-12).
   */
  let gate: GateDecision | null = null;
  if (notifyClient) {
    gate = await preSendGate({
      userId: row.user_id,
      jobId: 'booking_reminder',
      /* Once per APPOINTMENT for a meeting-keyed row (`meetingGateKey`): keyed
         on the booking, session two would be refused as a double of session
         one. An old booking-keyed row keeps the booking, as it was claimed. */
      entity: { type: 'booking', id: queued.meeting ? meetingGateKey(queued.meeting.id) : booking.id },
      contactId: (booking.contact_id as string | null) ?? null,
      sender: 'chaser:remind_about_meeting',
      origin: { queue: 'lead_responses', rowId: row.id },
    });
    /* Who handles it could not be read: the row waits, attempt given back. */
    if (gate.defer) return { sent: false, deferred: true };
    if (!mayProceed(gate)) {
      /* The client is not reminded; the owner's own copy still goes if asked for. */
      if (!notifyOwner) return { sent: false, reason: refusalReason(gate) };
      log.info({ reasons: gate.reasons, bookingId: booking.id }, 'Client reminder refused by the gate; owner copy only');
      notifyClient = false;
      gate = null;
    }
  }

  const outcome = await BookingEmailService.sendMeetingReminder(booking.id, row.user_id, {
    notifyClient,
    notifyOwner,
    /* The hour the email names: the meeting's, not the booking's first. */
    ...(meeting ? { meeting: { id: meeting.id, startTime: meeting.start, timezone: meeting.timezone } } : {}),
  });

  if (!outcome.sent) {
    /* Nothing reached the client: release the claim so it does not block a
       retry. `sendMeetingReminder` reports no provider detail, so this is the
       one sender that treats "not sent" as definite; it never threw. */
    if (gate) await recordSendFailed(gate, row.user_id);
    // An approved send that failed is an error, and the reason travels with
    // the row rather than being logged and discarded.
    log.error({ error: outcome.error, bookingId: booking.id }, 'Meeting reminder not sent');
    return { sent: false, reason: 'send_failed', detail: outcome.error };
  }

  return { sent: true };
}

/**
 * The lead conversation: send them somewhere they can book.
 *
 * Unchanged from before the other kinds existed — the checks here are about
 * whether this PERSON still needs an answer, which is a different question from
 * whether an invoice is still owed.
 */
async function inviteOrChaseLead(
  row: LeadResponse,
  log: Logger
): Promise<DispatchOutcome> {
  /*
   * Have they since booked?
   *
   * Every query below is scoped to `row.user_id`. The claim crossed tenants by
   * design; nothing after it is allowed to.
   */
  const { data: bookings } = await supabaseServer
    .from('scheduling_bookings')
    .select('id')
    .eq('user_id', row.user_id)
    .eq('contact_id', row.contact_id)
    .limit(1);

  if (bookings && bookings.length > 0) {
    return { sent: false, reason: 'already_booked' };
  }

  /*
   * Has the owner already answered this person themselves?
   *
   * The header above has always promised this check and never had it: only
   * `already_booked` was enforced. The gap is the likely case rather than the
   * exotic one — an attentive owner sees the alert, writes back within the
   * fifteen-minute window, and the platform then sends its own invitation on
   * top of a real reply the client has already had.
   *
   * `auto_logged = false` is what separates a person writing from the platform
   * writing: every automated touch this codebase makes sets it true, and the
   * manual activity endpoint sets it false.
   */
  const { data: ownerReplies } = await supabaseServer
    .from('crm_activities')
    .select('id')
    .eq('user_id', row.user_id)
    .eq('contact_id', row.contact_id)
    .eq('auto_logged', false)
    .gte('activity_date', row.created_at)
    .limit(1);

  if (ownerReplies && ownerReplies.length > 0) {
    return { sent: false, reason: 'already_replied' };
  }

  /*
   * A chase is only owed to somebody who got the first invitation and did
   * nothing with it. If the invitation never went out there is nothing to chase.
   */
  if (row.kind === 'chase') {
    const { data: invited } = await supabaseServer
      .from('crm_activities')
      .select('id')
      .eq('user_id', row.user_id)
      .eq('contact_id', row.contact_id)
      .eq('activity_type', 'booking_link_sent')
      .limit(1);

    if (!invited || invited.length === 0) {
      return { sent: false, reason: 'never_invited' };
    }
  }

  /*
   * The sentence the client reads, written when the enquiry arrived.
   *
   * On the INVITE only. A chase is a second message about a first one, and
   * opening it by acknowledging what they wrote two days ago reads as though
   * nobody noticed they never replied. The chase keeps the wording it has.
   *
   * Read defensively: rows queued before this existed carry no `opening`, and
   * an absent one simply means the invite reads as it always did.
   */
  const recommendation = (row.recommendation ?? {}) as { opening?: unknown };
  const opening =
    row.kind === 'invite' && typeof recommendation.opening === 'string'
      ? recommendation.opening
      : '';

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * HAS THIS PERSON SAID YES, AND NOT SINCE SAID NO?
   *
   * Asked HERE as well as at the transport, and the second check earns its
   * place for two reasons, neither of which is safety: `sendEmail` refuses an
   * unconsented marketing send whatever happens, so nothing was ever at risk
   * of going out.
   *
   * IT REFUSES LATE. By then this queue has read the contact, resolved the
   * business profile and its branding, picked a service, signed a booking
   * token and rendered a template — all of it thrown away.
   *
   * AND IT REFUSES AS A FAILURE. The row was settled `send_failed`, detail
   * "not sent: no_consent", and logged at error. Somebody unsubscribing
   * between the enquiry and the two-day chase is an ordinary outcome, not a
   * fault, and a queue whose error column fills with them is one nobody reads.
   *
   * So it is named as its own skip reason, with the gate's own verdict as the
   * detail. The gate remains the authority and still runs underneath.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const { data: contact } = await supabaseServer
    .from('crm_contacts')
    .select('email')
    .eq('id', row.contact_id)
    .eq('user_id', row.user_id)
    .maybeSingle();

  if (!contact?.email) return { sent: false, reason: 'no_contact_email' };

  const consent = await marketingGate.check(row.user_id, contact.email);

  if (!consent.allowed) {
    log.info({ reason: consent.reason, kind: row.kind }, 'Lead response not owed: no consent');
    return { sent: false, reason: 'no_consent', detail: consent.reason };
  }

  const outcome = await sendBookingLink(row.contact_id, row.user_id, {
    serviceId: row.service_id,
    reminder: row.kind === 'chase',
    // A queue sent this, not a person. Solicitation, so it needs consent.
    trigger: 'automated',
    /* S-13: the lead chaser's queued row, through the one pre-send gate. */
    sender: 'chaser:reply_to_enquiries',
    jobId: 'lead_enquiry',
    origin: { queue: 'lead_responses', rowId: row.id },
    ...(opening ? { opening } : {}),
  });

  /* Who handles it could not be read: the row waits, attempt given back (SR-11). */
  if (!outcome.ok && outcome.reason === 'gate_deferred') return { sent: false, deferred: true };

  if (!outcome.ok) {
    log.info({ reason: outcome.reason, detail: outcome.detail }, 'Lead response not sent');
    /* A gate refusal is closed with the gate's own reason (`owned_by:…`). */
    return outcome.reason === 'gate_refused'
      ? { sent: false, reason: outcome.detail ?? outcome.reason }
      : { sent: false, reason: outcome.reason };
  }

  /*
   * F-3 HONESTY (Learning Loop Phase A 5b). An invitation that had already
   * gone (the per-contact claim found one) sent nothing now, so the row is
   * closed as skipped, not sent: the team's weekly count reads `sent` rows.
   */
  if (outcome.alreadySent) return { sent: false, reason: 'already_sent' };

  /*
   * Queue the single chase, two days out.
   *
   * Only after the invitation actually went — a reminder for a message nobody
   * received reads as nonsense. The unique index makes this a no-op if one
   * already exists, which is what keeps "one chase" true.
   */
  if (row.kind === 'invite') {
    await leadResponseRepository.enqueue({
      userId: row.user_id,
      contactId: row.contact_id,
      kind: 'chase',
      dueAt: new Date(Date.now() + CHASE_AFTER_MS),
      serviceId: row.service_id,
    });
  }

  return { sent: true };
}

/**
 * One reminder for an invoice still unpaid.
 *
 * `sendInvoice` is the same service the owner's own Resend button uses, so a
 * chase is byte-for-byte the message they would have sent by hand — and it
 * refuses a paid or cancelled invoice itself, which is the check that matters
 * most here: money can arrive in the window between the queue and the send.
 */
async function chaseInvoice(
  row: LeadResponse,
  log: Logger
): Promise<DispatchOutcome> {
  if (!row.entity_id) return { sent: false, reason: 'no_invoice' };

  // Scoped re-read: the invoice must still be this business's and still owed.
  const { data: invoice } = await supabaseServer
    .from('payment_invoices')
    .select('id, status')
    .eq('id', row.entity_id)
    .eq('user_id', row.user_id)
    .maybeSingle();

  if (!invoice) return { sent: false, reason: 'invoice_gone' };
  if (!['sent', 'pending', 'overdue'].includes(invoice.status as string)) {
    return { sent: false, reason: 'already_settled' };
  }

  const { error } = await sendInvoice({
    invoiceId: row.entity_id,
    userId: row.user_id,
    /* The legacy `invoice_chase` kind re-sends the invoice itself; no row of it
       is queued any more (the sweep skips `carriedOutBy`). Recorded as what it
       is: a system send of the invoice-delivery job (`owner_only`). */
    sender: 'system:legacy_invoice_chase',
    origin: { queue: 'lead_responses', rowId: row.id },
  });
  if (error) {
    /*
     * `error`, not `info`. A chase the owner approved and the platform then
     * failed to deliver is not routine, and logging it at info put it below the
     * level production keeps.
     */
    log.error({ err: error, invoiceId: row.entity_id }, 'Invoice chase not sent');
    return { sent: false, reason: 'send_failed', detail: error.message };
  }

  return { sent: true };
}

/**
 * One reminder for an intake form still not returned.
 *
 * Refuses once the form is back or the appointment has passed — a request to
 * prepare for something that already happened is worse than saying nothing.
 */
async function chaseIntake(
  row: LeadResponse,
  log: Logger
): Promise<DispatchOutcome> {
  if (!row.entity_id) return { sent: false, reason: 'no_booking' };

  const { data: booking } = await supabaseServer
    .from('scheduling_bookings')
    .select('id, status, start_time, intake_completed_at')
    .eq('id', row.entity_id)
    .eq('user_id', row.user_id)
    .maybeSingle();

  if (!booking) return { sent: false, reason: 'booking_gone' };
  if (booking.intake_completed_at) return { sent: false, reason: 'already_returned' };
  if (booking.status !== 'confirmed') return { sent: false, reason: 'not_confirmed' };

  /*
   * The form prepares for the booking's NEXT unanswered meeting, not its first
   * hour (ClickUp 1gaepaw0wjg). Still one chase per booking: there is one form.
   * A booking with meetings and none still ahead has nothing to prepare for;
   * one with no meeting rows (or an unreadable read) keeps the old test.
   */
  const facts = await readMeetingsForBookings(supabaseServer, row.user_id, [booking.id]);
  const meetings = meetingsToJudge({ id: booking.id }, facts);
  let slot: { start: string; end: string | null; meetingId?: string | null } | null = null;
  if (meetings) {
    const next = liveMeetings(meetings)
      .filter(m => m.status === null && Date.parse(m.start) >= Date.now())
      .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))[0];
    if (!next) return { sent: false, reason: 'appointment_passed' };
    /* And which meeting, so the email's reschedule button moves THIS session (SA audit M4). */
    slot = { start: next.start, end: next.end, meetingId: next.id };
  } else if (Date.parse(booking.start_time as string) < Date.now()) {
    return { sent: false, reason: 'appointment_passed' };
  }

  const outcome = await BookingEmailService.sendIntakeFormRequest(row.entity_id, row.user_id, {
    reminder: true,
    /* The hour the email names, where the meetings say it is not the booking's. */
    ...(slot ? { slot } : {}),
    /* S-22: the intake chaser's queued row, through the one pre-send gate. */
    sender: 'chaser:chase_intake',
    origin: { queue: 'lead_responses', rowId: row.id },
  });

  /* Who handles it could not be read: the row waits, attempt given back (SR-11). */
  if (!outcome.sent && outcome.deferred) return { sent: false, deferred: true };
  /* The gate stopped it: the day-before reminder or the owner already asked
     today, or the chaser was switched off. Ordinary, never a send failure. */
  if (!outcome.sent && outcome.skipped) return { sent: false, reason: outcome.error ?? 'gate_refused' };

  if (!outcome.sent) {
    // Same as the invoice chase: an approved send that failed is an error, and
    // the reason it failed travels with the row.
    log.error({ error: outcome.error, bookingId: row.entity_id }, 'Intake chase not sent');
    return { sent: false, reason: 'send_failed', detail: outcome.error };
  }

  return { sent: true };
}

/**
 * Two days.
 *
 * FIVE days, not two.
 *
 * Two was too soon. By then the person has already had a welcome email and an
 * invitation, and a third message inside 48 hours reads as pressure from a
 * business they have spoken to once. Five leaves room for somebody who is
 * simply busy, and it spaces the whole sequence: enquiry and invitation on day
 * zero, chase on day five, and the insight nudge — if it comes at all — a week
 * after that rather than on its heels.
 *
 * Long enough that they have had a proper chance to act, short enough that the
 * business is still the one they wrote to. One chase, never a sequence: a
 * second reminder for something somebody has decided against reads as nagging,
 * and the owner can always write themselves. Same doctrine as
 * `IntakeReminderService`.
 */
export const CHASE_AFTER_MS = 5 * 24 * 60 * 60 * 1000;

/**
 * Find what the approved automations would act on, and queue it.
 *
 * ⟨unscoped-by-design⟩ on the first query only: it asks which businesses have
 * said yes, which necessarily crosses tenants. Everything after is scoped to
 * that business, and the gap registry is scoped by construction.
 *
 * Cheap because of the partial indexes: a business that has approved nothing is
 * never looked at.
 */
async function enqueueApprovedChases(): Promise<number> {
  let queued = 0;

  for (const automation of OPERATIONAL_AUTOMATIONS) {
    // Nothing for the sweep to queue: the lead invite is written by the alert
    // path at the moment the owner is told, so it has its own clock.
    if (!automation.sweepQueues) continue;

    /*
     * A switch that clears no gap has nothing to sweep (`gapId: null`, the two
     * OQ-15 entries). They carry no `sweepQueues` either, so the line above
     * already skips them; this one is what lets the code below read a plain
     * `GapId`, and keeps them skipped if someone ever adds a kind to one.
     * Written inline rather than with `hasGap` so the batch test's module
     * mock, which exports only the registry, keeps working.
     */
    if (automation.gapId === null) continue;

    /*
     * Somebody else sends this one.
     *
     * The invoice chase is carried out by `PaymentReminderService` on its own
     * schedule; this registry holds only the owner's answer. Queuing here as
     * well is what produced two emails on day three past due.
     */
    if (automation.carriedOutBy) continue;

    /*
     * The lead time travels with the approval.
     *
     * A `before_event` automation needs the owner's own number of hours, and
     * reading it per business inside the loop would be a query per account for
     * a value that arrives free with the row we are already selecting.
     */
    const columns = automation.leadHoursColumn
      ? `user_id, ${automation.leadHoursColumn}`
      : 'user_id';

    const { data: approved, error } = await supabaseServer
      .from('business_profiles')
      .select(columns)
      .eq(automation.column, true)
      .limit(SWEEP_BUSINESSES);

    if (error) {
      logger.warn({ err: error, automation: automation.id }, 'Could not list approved businesses');
      continue;
    }

    for (const row of (approved || []) as unknown as Array<Record<string, unknown>>) {
      const userId = row.user_id as string;

      try {
        /*
         * Said yes once is not the same as still able to.
         *
         * An owner can approve the intake chase and later unpublish the form,
         * and the column would still say yes. Asking again here means the
         * sweep stops writing to clients about a form that no longer reaches
         * them, without anyone having to remember to clear the column.
         */
        if (!(await automationApplies(userId, automation))) continue;

        const gaps = await findGaps(userId, {
          only: [automation.gapId, ...(automation.alsoGapIds ?? [])],
          named: SWEEP_PER_BUSINESS,
        });
        const items = gaps.flatMap(gap => gap.items);

        for (const item of items) {
          /*
           * A ROW THAT DOES ANOTHER JOB IS NOT THIS CHASER'S (Learning Loop
           * Phase A 5a-X, owner decision OQ-14).
           *
           * `enquiry_unanswered` also holds strangers who emailed in, and the
           * owner decided the platform never writes first to them. Their rows
           * carry `jobId: 'email_enquiry'`, which no chaser declares, so the
           * sweep never queues them. Generic on purpose: any row whose own job
           * differs from the chaser's job is skipped. The pre-send gate refuses
           * the same send again (`never_automatic`) if anything else reaches it.
           */
          if (item.jobId && item.jobId !== automation.jobId) continue;

          const dueAt = whenDue(automation, item, row);

          /*
           * Not yet. Two different "not yet"s, depending on the clock:
           *
           *   after_gap     it has not been stuck long enough, and the owner
           *                 still has their chance to handle it themselves
           *   before_event  the appointment is further away than the owner's
           *                 lead time, so the reminder would arrive early
           *
           * Either way the sweep runs again in five minutes and will pick it up
           * the moment it is due.
           */
          if (dueAt === null || dueAt.getTime() > Date.now()) continue;

          /*
           * A reminder whose moment has passed is not sent late.
           *
           * An appointment starting in ten minutes does not need a
           * twenty-four-hour reminder, and one that has already started needs
           * nothing at all. `after_gap` work has no equivalent — a chase is
           * still worth sending a week late.
           */
          if (automation.timing === 'before_event') {
            const eventAt = item.eventAt ? Date.parse(item.eventAt) : NaN;
            if (Number.isNaN(eventAt) || eventAt < Date.now()) continue;
          }

          /*
           * AND SOME WORK IS TOO OLD TO TAKE OVER AT ALL.
           *
           * ───────────────────────────────────────────────────────────────────
           * The comment above says a chase is still worth sending a week late,
           * and that is true of a chase. It is not true of
           * `auto_complete_meetings`, which does not send anything — it records
           * an answer. Recording that a meeting from two months ago went ahead
           * is not catching up, it is writing history the owner was never asked
           * about, and it includes every no-show nobody marked.
           *
           * That is exactly what used to happen the FIRST time the switch was
           * turned on: the gap behind it looks back ninety days, so saying yes
           * swept up to two hundred past meetings and closed every one.
           *
           * In steady state this changes nothing — the automation becomes due
           * twelve hours after a meeting and the sweep runs every five minutes,
           * so what it sees is always hours old, never days. All this excludes
           * is the backlog, which is the part nobody agreed to.
           *
           * A bound here rather than a column recording when the switch flipped:
           * the two answer the same question for this automation, and one of
           * them needs no migration and has no "enabled before we started
           * recording that" case to get wrong.
           * ───────────────────────────────────────────────────────────────────
           */
          if (automation.actsWithinHours !== undefined) {
            const lateBy = Date.now() - dueAt.getTime();
            if (lateBy > automation.actsWithinHours * 60 * 60 * 1000) continue;
          }

          // From the registry, which is also where the consent check reads it.
          const kind = automation.sweepQueues;

          /*
           * THE UNIT OF WORK. Per MEETING for the automations that say so
           * (`queuesPerMeeting`): a package's sessions and a make-up session
           * each get their own row, where per booking they collapsed into one
           * for ever (ClickUp 1gaepaw0wjg). A legacy booking with no meeting
           * rows has no `meetingId` and keeps the booking.
           */
          const perMeeting = Boolean(automation.queuesPerMeeting && item.meetingId);
          const queueEntity = perMeeting ? (item.meetingId as string) : item.entityId ?? null;

          // The unique index makes a repeat a no-op, but checking first keeps
          // the sweep from writing the same row on every five-minute run.
          if (await leadResponseRepository.hasRowFor(userId, kind, item.contactId, queueEntity)) {
            continue;
          }

          /*
           * THE HAND-OVER from rows queued per booking before this change. One
           * that already went out for this very hour, or is still to go, speaks
           * for the meeting; a second row would remind or complete it twice.
           * See `meetingQueue.ts` for exactly when an old row covers a meeting.
           */
          if (perMeeting && item.entityId) {
            const legacy = await leadResponseRepository.findRowFor(userId, kind, item.contactId, item.entityId);
            /* Fails OPEN here, deliberately (SA S3): an unreadable old row
               queues the meeting row, and the dispatcher re-checks both at send
               time, deferring when it cannot read them. */
            if (legacy.ok && legacy.row) {
              const covered =
                kind === 'meeting_reminder'
                  ? legacyReminderCoversMeeting(legacy.row, { start: item.eventAt ?? item.since, dueAt })
                  : legacyCompletionCoversMeeting(legacy.row);
              if (covered) continue;
            }
          }

          const { data } = await leadResponseRepository.enqueue({
            userId,
            contactId: item.contactId,
            kind,
            dueAt,
            entityId: queueEntity,
          });

          if (data) queued += 1;
        }

        /*
         * THE LAST CALL, where the automation has one (today: the quote
         * chaser's "runs out tomorrow").
         *
         * Due `hoursBefore` the start of the deadline day, so on the day
         * before. Queued only while it is still the day before: once the last
         * day has begun, "tomorrow" is false, and a last call is never sent
         * late. One row per item for its own kind, so it can never repeat, and
         * the dispatcher re-checks the quote and the weekly limit at send.
         */
        if (automation.lastCall) {
          const call = automation.lastCall;
          const due = await findGaps(userId, { only: [call.gapId], named: SWEEP_PER_BUSINESS });
          for (const item of due.flatMap(gap => gap.items)) {
            const day = item.eventAt ? Date.parse(`${item.eventAt.slice(0, 10)}T00:00:00Z`) : NaN;
            if (Number.isNaN(day)) continue;
            const dueAt = new Date(day - call.hoursBefore * 60 * 60 * 1000);
            if (dueAt.getTime() > Date.now() || Date.now() >= day) continue;

            if (await leadResponseRepository.hasRowFor(userId, call.kind, item.contactId, item.entityId ?? null)) {
              continue;
            }
            const { data } = await leadResponseRepository.enqueue({
              userId,
              contactId: item.contactId,
              kind: call.kind,
              dueAt,
              entityId: item.entityId ?? null,
            });
            if (data) queued += 1;
          }
        }
      } catch (err) {
        // One business failing must not stop the sweep for the rest.
        logger.warn({ err, userId, automation: automation.id }, 'Could not queue chases for a business');
      }
    }
  }

  return queued;
}

/** How many opted-in businesses one run looks at, and how deep into each. */
const SWEEP_BUSINESSES = 200;
const SWEEP_PER_BUSINESS = 20;
