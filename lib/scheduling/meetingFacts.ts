/**
 * Which MEETING a chase is about.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS EXISTS (ClickUp 1gaepaw0wjg)
 *
 * A booking is the JOB; its appointments live in `scheduling_meetings`, one row
 * per attempt or session. `scheduling_bookings.start_time` is the FIRST hour
 * the job was made for, and a meeting-level move (`moveMeeting`, the make-up
 * path after a missed session, every package session) writes a new meeting and
 * stamps the old one `moved` without touching the booking's clock. The booking's
 * `meeting_status` is re-derived from the sessions (`mirrorSessionOutcome`), so
 * it reads null while anything is still to come.
 *
 * Read alone, the pair then says "an hour 13 days ago that nobody marked". The
 * Needs-you card asked "Did it happen?" about Nov 26 for a booking whose live
 * meeting was Dec 10, and the reminder for Dec 10 could never send because the
 * booking's hour had passed.
 *
 * Every chase that is about a meeting therefore asks THIS module which meeting,
 * so the card, the drawer and the senders cannot disagree about one hour.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE RULES, ONCE
 *
 *   moved        never a meeting. A superseded attempt gave its hour back; its
 *                replacement is on the table beside it.
 *   unanswered   `meeting_status` null. Held, no-show and cancelled ARE answers.
 *   legacy       a booking with NO meeting rows is still an appointment (26
 *                such bookings existed platform-wide when `appointmentFacts`
 *                was written). It falls back to the booking's own time and
 *                status, which is the behaviour every caller had before.
 *   read failed  the same fallback. A chase that cannot read the meetings must
 *                behave as it did before them, never hide a real question.
 *
 * Client injected, like `appointmentFacts`, so a caller decides which client
 * it reads with and a test can hand in a stub. Every read is scoped with
 * `.eq('user_id', userId)` (CLAUDE.md rule 4): these run on the service role.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/scheduling/meetingFacts
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { createLogger } from '@/lib/logger';
import { isPackageBooking } from '@/lib/business-os/bookingStatus';

const logger = createLogger({ module: 'meetingFacts' });

/** One appointment, as the chases need it. */
export interface MeetingFact {
  id: string;
  bookingId: string;
  start: string;
  end: string | null;
  status: string | null;
  sessionNumber: number | null;
  occurrenceNumber: number | null;
  outcomeBy: string | null;
  outcomeAt: string | null;
  /** The zone the appointment was agreed in, for display (20261073). */
  timezone: string | null;
  /**
   * The missed hour this make-up stands in for (20261097), so `isSeries` can
   * tell a single booking's make-ups from a package's sold sessions.
   * Optional: a fact built without it counts as sold (`isPackageBooking`).
   */
  replacesMeetingId?: string | null;
}

/** The hour a chase is about: a meeting, or (legacy) the booking's own time. */
export interface MeetingSlot {
  /** Null when the slot is the booking's own time (no meeting rows). */
  meetingId: string | null;
  start: string;
  end: string | null;
  sessionNumber: number | null;
  outcomeBy: string | null;
  outcomeAt: string | null;
}

/** The booking columns the fallback reads. */
export interface BookingClock {
  id: string;
  start_time?: string | null;
  end_time?: string | null;
  meeting_status?: string | null;
  outcome_by?: string | null;
  outcome_at?: string | null;
}

/**
 * Every meeting row for a set of bookings.
 *
 * `ok: false` means the read failed: callers fall back to the booking's own
 * clock for every booking, exactly as before meetings were read.
 */
export interface BookingMeetings {
  ok: boolean;
  /** All rows per booking, `moved` included, oldest first. */
  byBooking: Map<string, MeetingFact[]>;
}

/** One literal, so supabase-js can type the select. */
export const MEETING_FACT_COLUMNS =
  'id, booking_id, start_time, end_time, meeting_status, session_number, occurrence_number, outcome_by, outcome_at, timezone, replaces_meeting_id';

const CHUNK = 50;

function chunked(ids: readonly string[], size = CHUNK): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}

function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** A raw row to a fact, or null when it carries no usable time. */
export function toMeetingFact(row: Record<string, unknown>): MeetingFact | null {
  const id = textOrNull(row.id);
  const bookingId = textOrNull(row.booking_id);
  const start = textOrNull(row.start_time);
  if (!id || !bookingId || !start || Number.isNaN(Date.parse(start))) return null;
  return {
    id,
    bookingId,
    start,
    end: textOrNull(row.end_time),
    status: textOrNull(row.meeting_status),
    sessionNumber: numberOrNull(row.session_number),
    occurrenceNumber: numberOrNull(row.occurrence_number),
    outcomeBy: textOrNull(row.outcome_by),
    outcomeAt: textOrNull(row.outcome_at),
    timezone: textOrNull(row.timezone),
    replacesMeetingId: textOrNull(row.replaces_meeting_id),
  };
}

function byStart(a: { start: string }, b: { start: string }): number {
  return Date.parse(a.start) - Date.parse(b.start);
}

/**
 * Every meeting of these bookings, owner-scoped, chunked.
 *
 * Never throws: a failed read is `ok: false` with a warning, so one bad read
 * costs the caller its precision and nothing else.
 */
export async function readMeetingsForBookings(
  supabase: SupabaseClient,
  userId: string,
  bookingIds: readonly string[]
): Promise<BookingMeetings> {
  const byBooking = new Map<string, MeetingFact[]>();
  const ids = [...new Set(bookingIds.filter(Boolean))];
  if (ids.length === 0) return { ok: true, byBooking };

  try {
    for (const part of chunked(ids)) {
      const { data, error } = await supabase
        .from('scheduling_meetings')
        .select(MEETING_FACT_COLUMNS)
        .eq('user_id', userId)
        .in('booking_id', part);
      if (error) throw error;
      for (const row of (data || []) as Array<Record<string, unknown>>) {
        const fact = toMeetingFact(row);
        if (!fact) continue;
        const list = byBooking.get(fact.bookingId) ?? [];
        list.push(fact);
        byBooking.set(fact.bookingId, list);
      }
    }
  } catch (err) {
    logger.warn({ err, userId, bookings: ids.length }, 'Could not read meetings; falling back to the booking clock');
    return { ok: false, byBooking: new Map() };
  }

  for (const list of byBooking.values()) list.sort(byStart);
  return { ok: true, byBooking };
}

/**
 * This owner's UNANSWERED meetings in a window, for finding bookings whose own
 * clock says nothing about them (a package container has no `start_time`; a
 * series that began four months ago has a session last week).
 *
 * `moved` cannot appear: it is not null. `ok: false` on a failed read.
 */
export async function readUnansweredMeetingsBetween(
  supabase: SupabaseClient,
  userId: string,
  window: { from?: string; to?: string; limit: number; ascending: boolean }
): Promise<{ ok: boolean; meetings: MeetingFact[] }> {
  try {
    let query = supabase
      .from('scheduling_meetings')
      .select(MEETING_FACT_COLUMNS)
      .eq('user_id', userId)
      .is('meeting_status', null);
    if (window.from) query = query.gte('start_time', window.from);
    if (window.to) query = query.lt('start_time', window.to);
    const { data, error } = await query
      .order('start_time', { ascending: window.ascending })
      .limit(window.limit);
    if (error) throw error;
    const meetings = ((data || []) as Array<Record<string, unknown>>)
      .map(toMeetingFact)
      .filter((m): m is MeetingFact => m !== null);
    return { ok: true, meetings };
  } catch (err) {
    logger.warn({ err, userId }, 'Could not read unanswered meetings');
    return { ok: false, meetings: [] };
  }
}

/** Not `moved`. */
export function liveMeetings(rows: readonly MeetingFact[]): MeetingFact[] {
  return rows.filter(row => row.status !== 'moved');
}

function slotOf(meeting: MeetingFact): MeetingSlot {
  return {
    meetingId: meeting.id,
    start: meeting.start,
    end: meeting.end,
    sessionNumber: meeting.sessionNumber,
    outcomeBy: meeting.outcomeBy,
    outcomeAt: meeting.outcomeAt,
  };
}

function bookingSlot(booking: BookingClock): MeetingSlot | null {
  if (!booking.start_time || Number.isNaN(Date.parse(booking.start_time))) return null;
  return {
    meetingId: null,
    start: booking.start_time,
    end: booking.end_time ?? null,
    sessionNumber: null,
    outcomeBy: booking.outcome_by ?? null,
    outcomeAt: booking.outcome_at ?? null,
  };
}

/**
 * The meeting rows to judge this booking by, or null when the booking's own
 * clock is the answer (no rows, or the read failed).
 */
export function meetingsToJudge(booking: BookingClock, facts: BookingMeetings): MeetingFact[] | null {
  if (!facts.ok) return null;
  const rows = facts.byBooking.get(booking.id) ?? [];
  return rows.length > 0 ? rows : null;
}

/**
 * Every unanswered appointment of this booking, oldest first.
 *
 * Legacy: the booking's own time, if its own status is unanswered.
 */
export function unansweredSlots(booking: BookingClock, facts: BookingMeetings): MeetingSlot[] {
  const rows = meetingsToJudge(booking, facts);
  if (!rows) {
    const own = booking.meeting_status ? null : bookingSlot(booking);
    return own ? [own] : [];
  }
  return liveMeetings(rows)
    .filter(row => row.status === null)
    .sort(byStart)
    .map(slotOf);
}

/** Unanswered appointments that have STARTED, inside `[fromMs, nowMs)`. */
export function pastUnansweredSlots(
  booking: BookingClock,
  facts: BookingMeetings,
  nowMs: number,
  fromMs = Number.NEGATIVE_INFINITY
): MeetingSlot[] {
  return unansweredSlots(booking, facts).filter(slot => {
    const at = Date.parse(slot.start);
    return at < nowMs && at >= fromMs;
  });
}

/** Unanswered appointments still AHEAD (`start >= now`), soonest first. */
export function upcomingUnansweredSlots(
  booking: BookingClock,
  facts: BookingMeetings,
  nowMs: number
): MeetingSlot[] {
  return unansweredSlots(booking, facts).filter(slot => Date.parse(slot.start) >= nowMs);
}

/** The next unanswered appointment still ahead, or null. */
export function nextUpcomingSlot(
  booking: BookingClock,
  facts: BookingMeetings,
  nowMs: number
): MeetingSlot | null {
  return upcomingUnansweredSlots(booking, facts, nowMs)[0] ?? null;
}

/**
 * Meetings marked HELD, oldest first. Legacy: the booking's own time when its
 * own status is `held`.
 */
export function heldSlots(booking: BookingClock, facts: BookingMeetings): MeetingSlot[] {
  const rows = meetingsToJudge(booking, facts);
  if (!rows) {
    const own = booking.meeting_status === 'held' ? bookingSlot(booking) : null;
    return own ? [own] : [];
  }
  return liveMeetings(rows)
    .filter(row => row.status === 'held')
    .sort(byStart)
    .map(slotOf);
}

/**
 * Does this booking have more than one session? Decides whether a row names
 * "Session n": on a single appointment that was moved once, the number is true
 * and still noise.
 */
export function isSeries(booking: BookingClock, facts: BookingMeetings): boolean {
  const rows = meetingsToJudge(booking, facts);
  if (!rows) return false;
  const sessions = new Set(
    liveMeetings(rows)
      .map(row => row.sessionNumber)
      .filter((n): n is number => typeof n === 'number')
  );
  if (sessions.size <= 1) return false;
  /*
   * A single booking with two make-ups in a row also holds numbers 1 and 2
   * (`bookMakeUpSession` numbers every make-up), and was labelled "Session 2"
   * (ClickUp 1gaepaw15h5). The shared predicate the drawer and the routes ask
   * decides, over every row, so the card cannot call it a package when they
   * do not. A package always has a sold session, so it answers as before.
   */
  return isPackageBooking({
    meetings: rows.map(row => ({
      session_number: row.sessionNumber,
      replaces_meeting_id: row.replacesMeetingId,
    })),
  });
}

/**
 * Is answering this meeting through the BOOKING the same act as answering it
 * directly?
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * `complete(booking)` and `markNoShow(booking)` write the booking and then sync
 * its LATEST meeting at the BOOKING's time (`syncMeeting`). That is exactly
 * right for an ordinary single appointment, and it keeps the booking's own
 * `meeting_status`, which many readers still read, in step. It is wrong for
 * anything else (ClickUp 1gaepaw0wjg, SA B1):
 *
 *   a package session  the whole package reads held, or a no-show on the
 *                      booking takes every later session out of every chase
 *   a make-up off the  the sync `move_meeting`s the live attempt back to the
 *   booking's hour     booking's hour (122bde3a: Dec 10 back to Nov 26)
 *
 * Those are answered on the meeting itself (`setMeetingOutcome`, which mirrors
 * a session onto the booking). One rule, read by the auto-complete dispatcher
 * and by the Needs-you rows that decide whether the card may host the
 * booking-level buttons.
 *
 * True only when: no session number, the booking's own hour, and the ONE
 * latest attempt by `occurrence_number` (a tie means the sync could pick
 * another row).
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function answersThroughBooking(
  meeting: { id: string; start: string; sessionNumber: number | null },
  bookingStart: string | null | undefined,
  all: readonly MeetingFact[] | null
): boolean {
  if (meeting.sessionNumber !== null) return false;
  if (!bookingStart || Date.parse(bookingStart) !== Date.parse(meeting.start)) return false;
  if (!all || all.length === 0) return false;
  const top = Math.max(...all.map(m => m.occurrenceNumber ?? 1));
  const latest = all.filter(m => (m.occurrenceNumber ?? 1) === top);
  return latest.length === 1 && latest[0].id === meeting.id;
}

/**
 * The meeting a QUEUE ROW names, or null when the id is not a meeting.
 *
 * `meeting_reminder` and `meeting_complete` rows queued before this change
 * carry a BOOKING id in `entity_id` (a plain uuid column with no foreign key,
 * 20260916). A miss here is how a dispatcher knows to take the booking path,
 * so old rows keep working. `ok: false` on a failed read: the caller must not
 * then mistake a meeting id for a booking id and act on the wrong thing.
 */
export async function findQueuedMeeting(
  supabase: SupabaseClient,
  userId: string,
  entityId: string
): Promise<{ ok: boolean; meeting: MeetingFact | null }> {
  try {
    const { data, error } = await supabase
      .from('scheduling_meetings')
      .select(MEETING_FACT_COLUMNS)
      .eq('id', entityId)
      .eq('user_id', userId)
      .maybeSingle();
    if (error) throw error;
    return { ok: true, meeting: data ? toMeetingFact(data as Record<string, unknown>) : null };
  } catch (err) {
    logger.warn({ err, userId, entityId }, 'Could not read the queued meeting');
    return { ok: false, meeting: null };
  }
}
