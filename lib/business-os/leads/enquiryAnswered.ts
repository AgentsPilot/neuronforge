/**
 * When an enquiry has been answered, and when it has stopped being one.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE DEFINITION FOR THREE READERS (owner decisions OD-9, OD-10, OD-11,
 * 2026-12-10; Advisor Freshness F-2a)
 *
 * The same question, "has this person who wrote in heard back?", was answered
 * in three places:
 *
 *   - the Needs-you gap `enquiry_unanswered` (`gaps/definitions.ts`)
 *   - the nightly age-out that records an enquiry leaving that card unanswered
 *     (`reactions/ageOutEnquiries.ts`)
 *   - the advisor detector `sales_stalled`
 *
 * They used to share only the list `['booking_link_sent', 'booking_link_chase']`
 * (the detector held a literal copy of it). So an owner who rang the person,
 * emailed them or sent a quote was still told the enquiry was waiting, on both
 * surfaces. The owner's rule (OD-6): when an issue raised a card and the owner
 * fixed it, it must not alert them again.
 *
 * WHAT COUNTS AS AN ANSWER (OD-9). Any of these, after the enquiry arrived:
 *
 *   an email sent to the person   `email`, `email_sent`, `reply_sent`,
 *                                 `booking_link_sent`, `booking_link_chase`
 *   a call logged                 `call`
 *   a meeting booked              any `scheduling_bookings` row for the
 *                                 person, or a logged `meeting`
 *   a quote sent                  `proposal_sent`
 *
 * WHAT NEVER COUNTS: the rows written when the enquiry ARRIVES
 * (`enquiry_received`, `lead_alert_sent`, `contact_created`, `quote_requested`).
 * Counting any of them would mark every enquiry answered the moment it landed,
 * and the card would go silent for good. `ENQUIRY_ARRIVAL_ACTIVITIES` names
 * them so a test can prove the two lists never meet.
 *
 * "AFTER IT ARRIVED" is read from the activity's `activity_date`, the one time
 * every reader can see (BizQL exposes no `created_at` on activities). An
 * activity with no date still counts, as it always has: refusing it would
 * re-open enquiries that were answered yesterday. A booking counts whatever
 * its time, because a booking cannot belong to a person before that person
 * exists, and the arrival IS the contact row being created.
 *
 * WHEN IT STOPS BEING AN ENQUIRY (OD-10). A person the owner moved to a stage
 * of type `client`, `lost` or `archived` is not waiting on a reply: the owner
 * has decided what they are. `past_client` is deliberately not on the owner's
 * list, so a past client who writes in again is still somebody to answer.
 *
 * HOW LONG IT IS AN ENQUIRY (OD-11). Fourteen days on both surfaces, the
 * window Needs-you already used. Older than that it has aged out (and the
 * age-out records it), so the advisor stops counting it too.
 *
 * No imports: the gaps layer, the age-out cron and a detector all read this,
 * and none of them should pull another's dependencies in to ask a list.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/leads/enquiryAnswered
 */

/** Activities that mean the person heard back from the business (OD-9). */
export const ENQUIRY_ANSWER_ACTIVITIES: readonly string[] = [
  // An email sent to the person.
  'email',
  'email_sent',
  'reply_sent',
  'booking_link_sent',
  'booking_link_chase',
  // A call logged.
  'call',
  // A meeting held or logged (a booking is read from its own table).
  'meeting',
  // A quote sent.
  'proposal_sent',
];

/**
 * Activities written when an enquiry ARRIVES. Never an answer.
 *
 * Kept as strings rather than imported from `CRMActivityRepository`, so this
 * module stays import-free; a test pins them to the repository's constants.
 */
export const ENQUIRY_ARRIVAL_ACTIVITIES: readonly string[] = [
  'enquiry_received',
  'lead_alert_sent',
  'contact_created',
  'quote_requested',
];

/** Stage types that mean the owner has already decided what this person is (OD-10). */
export const ENQUIRY_CLOSED_STAGE_TYPES: readonly string[] = ['client', 'lost', 'archived'];

/** How long an unanswered enquiry is counted, on every surface (OD-11). */
export const ENQUIRY_WINDOW_DAYS = 14;

/**
 * How far before the arrival an answer may be stamped and still count.
 *
 * `activity_date` can be written on the app's clock while the contact's
 * `created_at` is the database's. An automatic booking link sent a second after
 * the enquiry must not read as sent before it.
 */
export const ENQUIRY_ANSWER_CLOCK_SKEW_MS = 5 * 60 * 1000;

export interface EnquiryArrival {
  id: string;
  created_at: string | null;
}

export interface EnquiryAnswerActivity {
  contact_id: string | null;
  activity_type: string | null;
  activity_date: string | null;
}

/**
 * Which of these enquiries have been answered. Pure.
 *
 * `activities` may hold any types; only `ENQUIRY_ANSWER_ACTIVITIES` count, so
 * an arrival row can never answer an enquiry whatever a reader passes in.
 * `bookedContactIds` are people with any booking.
 */
export function answeredEnquiryIds(
  enquiries: ReadonlyArray<EnquiryArrival>,
  activities: ReadonlyArray<EnquiryAnswerActivity>,
  bookedContactIds: Iterable<string>
): Set<string> {
  const arrivedAt = new Map<string, number | null>();
  for (const e of enquiries) {
    const at = e.created_at ? Date.parse(e.created_at) : NaN;
    arrivedAt.set(e.id, Number.isFinite(at) ? at : null);
  }

  const answered = new Set<string>();
  for (const id of bookedContactIds) if (arrivedAt.has(id)) answered.add(id);

  const answerTypes = new Set(ENQUIRY_ANSWER_ACTIVITIES);
  for (const a of activities) {
    if (!a.contact_id || !arrivedAt.has(a.contact_id)) continue;
    if (!a.activity_type || !answerTypes.has(a.activity_type)) continue;

    const arrived = arrivedAt.get(a.contact_id) ?? null;
    const at = a.activity_date ? Date.parse(a.activity_date) : NaN;
    /* An undated answer, or an enquiry with no arrival time, counts. */
    if (arrived === null || !Number.isFinite(at) || at >= arrived - ENQUIRY_ANSWER_CLOCK_SKEW_MS) {
      answered.add(a.contact_id);
    }
  }
  return answered;
}

/**
 * Whether a contact's stage closes the enquiry (OD-10). Pure.
 *
 * `closedStageKeys` are this owner's stage keys whose type is in
 * `ENQUIRY_CLOSED_STAGE_TYPES`. Stage keys are invented per account, so the
 * type is what carries the meaning.
 */
export function enquiryClosedByStage(stage: string | null | undefined, closedStageKeys: ReadonlySet<string>): boolean {
  return Boolean(stage) && closedStageKeys.has(String(stage));
}
