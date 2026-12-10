/**
 * The queue unit for work about a MEETING, and the hand-over from the old one.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THE UNIT CHANGED (ClickUp 1gaepaw0wjg)
 *
 * `meeting_reminder` and `meeting_complete` rows were keyed on the BOOKING, and
 * `hasRowFor` allows one row per (kind, contact, entity) for ever. So a booking
 * got one reminder in its life: a package's sessions after the first got none,
 * a make-up session after a missed one got none (booking 122bde3a: reminded
 * Nov 25 for Nov 26, nothing could ever send for the Dec 10 make-up), and any
 * reschedule after a reminder had been queued got none. The completion was
 * worse: it closed the whole BOOKING, so one session would close a package.
 *
 * Both kinds now queue one row per MEETING (`entity_id` = the meeting id). Pure
 * here so the sweep and the dispatcher read one rule and a test can hold it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE HAND-OVER
 *
 * Rows already queued carry a booking id, and some of them have already sent
 * a reminder for an hour that a new meeting-keyed row would describe again.
 * Sending twice for one appointment is the one outcome worse than the bug, so
 * a booking-keyed row COVERS a meeting when it went (or will go) out inside
 * that meeting's own reminder window. Only rows written before this change can
 * match; new rows never carry a booking id for these two kinds.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/gaps/meetingQueue
 */

/*
 * No slack before the due moment (SA S5). A drain never runs before a row's
 * due time, so a reminder sent for THIS hour went out at or after this
 * meeting's due moment. One sent earlier was for an earlier hour, which means
 * the meeting has since moved LATER, and the client was told the old time.
 */

/** The fields of a queue row this rule reads. */
export interface QueuedRowFacts {
  status: string;
  sent_at?: string | null;
  next_attempt_at?: string | null;
  created_at?: string | null;
}

/**
 * Does a booking-keyed `meeting_reminder` row already speak for this meeting?
 *
 *   pending / processing  yes: it has not gone yet, and its dispatcher now
 *                         resolves the booking's live meeting itself. The next
 *                         sweep decides again once it has settled.
 *   sent                  only with a real `sent_at` between this meeting's
 *                         own due moment and its start. A reminder sent a day
 *                         before 07:00 does not cover the same client's
 *                         meeting moved to 09:00, nor 10:00 moved to 10:30:
 *                         they were told the wrong hour and are owed the right
 *                         one (SA S5).
 *   skipped / failed      NEVER (SA S1). Nothing reached the client; a row
 *                         skipped `meeting_moved` for the very meeting that
 *                         moved must not stop the moved meeting's reminder.
 *
 * The one case this can get wrong is an owner SHORTENING the lead time between
 * the old send and now (48h to 24h), which reads the old send as too early and
 * reminds again. Rare, transition-only, and noted in the workplan.
 */
export function legacyReminderCoversMeeting(
  legacy: QueuedRowFacts,
  meeting: { start: string; dueAt: Date }
): boolean {
  if (legacy.status === 'pending' || legacy.status === 'processing') return true;
  if (legacy.status !== 'sent') return false;
  const went = Date.parse(legacy.sent_at ?? '');
  const start = Date.parse(meeting.start);
  if (!Number.isFinite(went) || !Number.isFinite(start)) return false;
  return went >= meeting.dueAt.getTime() && went <= start;
}

/**
 * Does a booking-keyed `meeting_complete` row already speak for this meeting?
 *
 * Only while it is still to run: its dispatcher now resolves the booking's
 * earliest unanswered past meeting and answers THAT one, so a second row for
 * the same meeting would find it answered anyway. Once it has run, a meeting
 * still unanswered is one it did not touch.
 */
export function legacyCompletionCoversMeeting(legacy: QueuedRowFacts): boolean {
  return legacy.status === 'pending' || legacy.status === 'processing';
}

/**
 * The gate entity for a meeting-keyed reminder.
 *
 * `booking_reminder` is once per entity (`jobs.ts`), so keying the claim on the
 * booking would refuse session two as a duplicate of session one. Namespaced,
 * as `installment:<id>` is for an invoice chase, so a decision row can never be
 * mistaken for a booking id (`client_send_decisions.entity_id` is text).
 */
export function meetingGateKey(meetingId: string): string {
  return `meeting:${meetingId}`;
}
