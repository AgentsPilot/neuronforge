/**
 * Silent drops become records, for enquiries: an enquiry that leaves the
 * Needs-you card by age, never answered, is recorded as `expired`
 * (Learning Loop Phase A slice 7, A1-R11; SA ruling on S7-D10: `enquiry_unanswered`
 * yes, `meeting_unmarked` and `meeting_auto_completed` no).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * `enquiry_unanswered` shows somebody who got in touch for
 * `ENQUIRY_UNANSWERED_DAYS` (14) from when they did, then stops reading them.
 * If nobody answered them (an email, a call, a meeting or a quote after they
 * wrote, OD-9) and the owner did not move them to a client, lost or archived
 * stage (OD-10), that is the clearest "ignored" signal the card has. One `expired` reaction,
 * sub-reason `aged_out`, keyed on the contact (the same key the row's daily
 * exposure uses), at most once (partial UNIQUE, 20261147).
 *
 * The rule is the gap's own: the same enquiry filter, the same "answered"
 * activities, the same window constant, all imported, never copied (SR-5).
 *
 * Every read and write after the first sweep is scoped to the row's own
 * `user_id` (`tenant-isolation-guard`); the sweep is unscoped by design and
 * read-only. Never throws.
 *
 * SERVER ONLY (the step); `agedOutEnquiries` is pure.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/reactions/ageOutEnquiries
 */

import type { Logger } from '@/lib/logger';
import { ANSWERED_ACTIVITIES, ENQUIRY_UNANSWERED_DAYS } from '@/lib/business-os/gaps/definitions';
import {
  ENQUIRY_CLOSED_STAGE_TYPES,
  answeredEnquiryIds,
  enquiryClosedByStage,
} from '@/lib/business-os/leads/enquiryAnswered';
import { crmPipelineStagesRepository } from '@/lib/repositories/CRMPipelineStagesRepository';
import { ENQUIRY_CONTACT_FILTER } from '@/lib/business-os/leads/emailEnquiry';
import { needsYouRecommendationType, rowActionFor } from '@/lib/business-os/gaps/actions';
import { crmContactRepository } from '@/lib/repositories/CRMContactRepository';
import { crmActivityRepository, ANSWER_ACTIVITIES_PAGE } from '@/lib/repositories/CRMActivityRepository';
import { schedulingBookingRepository } from '@/lib/repositories/SchedulingRepository';
import { ownerReactionRepository } from '@/lib/repositories/OwnerReactionRepository';
import type { AgedOutInput } from '@/lib/repositories/types';
import { AGE_OUT_BATCH, AGE_OUT_LOOKBACK_DAYS, type AgeOutResult } from './ageOutReplyWaits';

const DAY_MS = 86_400_000;

/** The enquiries of ONE business that left the card unanswered, as records. Pure. */
export function agedOutEnquiries(
  candidates: ReadonlyArray<{ id: string }>,
  answeredOrBooked: ReadonlySet<string>
): AgedOutInput[] {
  /* The row's own type: the same one its exposure and every press carry (A1-R2, CR6-1). */
  const typed = needsYouRecommendationType(
    'enquiry_unanswered',
    rowActionFor('enquiry_unanswered', 'send_booking_link', {}) ?? undefined
  );
  const seen = new Set<string>();
  const out: AgedOutInput[] = [];
  for (const contact of candidates) {
    if (answeredOrBooked.has(contact.id) || seen.has(contact.id)) continue;
    seen.add(contact.id);
    out.push({
      gapId: 'enquiry_unanswered',
      recommendationType: typed.recommendationType,
      jobId: typed.jobId === 'none' ? null : typed.jobId,
      actionId: null,
      entityType: 'contact',
      entityId: contact.id,
      contactId: contact.id,
      createdBySender: 'system:needs_you',
    });
  }
  return out;
}

export async function ageOutEnquiries(options: { now: Date; deadlineMs: number; logger: Logger }): Promise<AgeOutResult> {
  const { now, deadlineMs, logger } = options;
  const result: AgeOutResult = { swept: 0, recorded: 0, failed: 0 };

  const edge = new Date(now.getTime() - ENQUIRY_UNANSWERED_DAYS * DAY_MS);
  const from = new Date(edge.getTime() - AGE_OUT_LOOKBACK_DAYS * DAY_MS);

  const { data: crossed, error } = await crmContactRepository.listEnquiriesCreatedBetween(
    ENQUIRY_CONTACT_FILTER,
    from,
    edge,
    AGE_OUT_BATCH
  );
  if (error || !crossed) {
    logger.error({ err: error }, 'Enquiry age-out: could not read what left the card; nothing recorded this run');
    return { ...result, failed: 1 };
  }
  result.swept = crossed.length;

  const byUser = new Map<string, Array<{ id: string; created_at: string | null; stage: string | null }>>();
  for (const row of crossed) {
    if (!row.user_id || !row.id) continue;
    byUser.set(row.user_id, [
      ...(byUser.get(row.user_id) ?? []),
      { id: row.id, created_at: row.created_at ?? null, stage: row.stage ?? null },
    ]);
  }

  for (const [userId, rows] of byUser) {
    if (Date.now() >= deadlineMs) break;
    const ids = rows.map(row => row.id);
    const [answers, booked, stages] = await Promise.all([
      crmActivityRepository.answerActivitiesFor(userId, ids, ANSWERED_ACTIVITIES),
      schedulingBookingRepository.contactIdsWithBookings(userId, ids),
      crmPipelineStagesRepository.list(userId),
    ]);
    if (answers.error || booked.error || stages.error || !answers.data || !booked.data || !stages.data) {
      /* Could not tell whether they were answered: record nothing rather than a false "ignored". */
      result.failed += 1;
      continue;
    }
    /*
     * A full page may be a truncated one, and the answer that was cut off is
     * exactly what would make "ignored" false. Could not tell, so nothing is
     * recorded for this business this run (SA F-2a comment 1).
     */
    if (answers.data.length >= ANSWER_ACTIVITIES_PAGE) {
      logger.warn(
        { userId, rows: answers.data.length, page: ANSWER_ACTIVITIES_PAGE },
        'Enquiry age-out: answers read hit its page cap; recording nothing for this business'
      );
      result.failed += 1;
      continue;
    }

    /* The gap's own verdicts (OD-9, OD-10), so the record and the card agree. */
    const answered = answeredEnquiryIds(rows, answers.data, booked.data);
    const closedTypes = new Set(ENQUIRY_CLOSED_STAGE_TYPES);
    const closedStages = new Set(
      stages.data.filter(s => closedTypes.has(String(s.stage_type))).map(s => String(s.stage_key))
    );
    for (const row of rows) if (enquiryClosedByStage(row.stage, closedStages)) answered.add(row.id);

    const records = agedOutEnquiries(rows, answered);
    if (records.length === 0) continue;

    /* `userId` is the processed rows' own, never a caller's (tenant-isolation-guard). */
    const written = await ownerReactionRepository.recordAgedOut(userId, records);
    if (written.error) result.failed += 1;
    else result.recorded += written.data ?? 0;
  }

  if (result.failed > 0) {
    logger.error({ failed: result.failed }, 'Enquiry age-out: some businesses could not be recorded this run');
  }
  return result;
}
