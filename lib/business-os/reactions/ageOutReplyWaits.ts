/**
 * Silent drops become records: a client reply that leaves the Needs-you card
 * by age, unanswered, is recorded as `expired` (Learning Loop Phase A slice 7,
 * A1-R11; SA ruling SR-5).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT "AGED OUT" MEANS
 *
 * `client_reply_waiting` shows a client's waiting reply for
 * `CLIENT_REPLY_WAITING_DAYS` (14) from the message, then stops reading it.
 * Nobody answered and nobody closed it: the owner simply never got to it. That
 * used to vanish without a trace, so Phase B could not tell "she ignores these"
 * from "there were none". Now each one writes one `expired` reaction with the
 * sub-reason `aged_out`, keyed on the conversation (the thread, else the
 * activity), at most once (partial UNIQUE, 20261147).
 *
 * A row has NOT aged out when:
 *   - a `reply_handled` closed its thread (or, for a row with no thread, its
 *     contact): the owner answered it;
 *   - a newer raised row on the same conversation is still inside the window:
 *     the card still shows that person, so nothing left it.
 *
 * ONE DEFINITION OF THE FOURTEEN DAYS. The window is the gap's own exported
 * constant, never a copy (SR-5); that is why this is TypeScript and not part
 * of the expiry RPC.
 *
 * Runs in the lead-response cron after the drain and the held-send expiry,
 * batched, with a time check. Every read and write after the first sweep is
 * scoped to the row's own `user_id` (`tenant-isolation-guard`); the first
 * sweep is unscoped by design, read-only.
 *
 * The SA ruled on the other gaps that drop rows by age (S7-D10):
 * `enquiry_unanswered` is recorded the same way (`ageOutEnquiries.ts`);
 * `meeting_unmarked` and `meeting_auto_completed` are not (a bookkeeping
 * drop and a system answer, not a recommendation declined).
 *
 * SERVER ONLY (the step); `agedOutReplies` is pure.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/reactions/ageOutReplyWaits
 */

import type { Logger } from '@/lib/logger';
import { CLIENT_REPLY_WAITING_DAYS } from '@/lib/business-os/gaps/definitions';
import { needsYouRecommendationType } from '@/lib/business-os/gaps/actions';
import { crmActivityRepository, type RaisedReplyRow } from '@/lib/repositories/CRMActivityRepository';
import { ownerReactionRepository } from '@/lib/repositories/OwnerReactionRepository';
import type { AgedOutInput } from '@/lib/repositories/types';

const DAY_MS = 86_400_000;

/**
 * How far behind the window's edge the sweep looks. A cron that missed a day
 * (an outage, a deploy) still records what left the card meanwhile; the
 * UNIQUE keeps a re-read from writing twice.
 */
export const AGE_OUT_LOOKBACK_DAYS = 3;

/** Rows one run sweeps. The cron runs every five minutes, so the rest waits for the next run. */
export const AGE_OUT_BATCH = 500;

/** The conversation a raised row belongs to: its thread, else the row itself. */
function conversationOf(row: Pick<RaisedReplyRow, 'id' | 'source_thread_id'>): { type: 'mail_thread' | 'crm_activity'; id: string } {
  return row.source_thread_id ? { type: 'mail_thread', id: row.source_thread_id } : { type: 'crm_activity', id: row.id };
}

/**
 * The rows of ONE business that left the card unanswered, as records. Pure.
 *
 * `candidates` crossed the window's edge; `closures` are its `reply_handled`
 * rows; `stillShown` its raised rows still inside the window.
 */
export function agedOutReplies(
  candidates: readonly RaisedReplyRow[],
  closures: ReadonlyArray<{ contact_id: string; source_thread_id: string | null }>,
  stillShown: readonly RaisedReplyRow[]
): AgedOutInput[] {
  const closedThreads = new Set(closures.map(row => row.source_thread_id).filter((id): id is string => Boolean(id)));
  const closedContacts = new Set(closures.filter(row => !row.source_thread_id).map(row => row.contact_id));
  const liveThreads = new Set(stillShown.map(row => row.source_thread_id).filter((id): id is string => Boolean(id)));
  const liveThreadlessContacts = new Set(stillShown.filter(row => !row.source_thread_id).map(row => row.contact_id));

  /* The row's own recommendation type, the same one its exposure and every press carry (A1-R2, CR6-1). */
  const typed = needsYouRecommendationType('client_reply_waiting', 'answer_client');

  const out = new Map<string, AgedOutInput>();
  for (const row of candidates) {
    if (closedContacts.has(row.contact_id)) continue;
    if (row.source_thread_id && closedThreads.has(row.source_thread_id)) continue;
    if (row.source_thread_id ? liveThreads.has(row.source_thread_id) : liveThreadlessContacts.has(row.contact_id)) continue;

    const conversation = conversationOf(row);
    if (out.has(conversation.id)) continue;
    out.set(conversation.id, {
      gapId: 'client_reply_waiting',
      recommendationType: typed.recommendationType,
      jobId: typed.jobId === 'none' ? null : typed.jobId,
      actionId: null,
      entityType: conversation.type,
      entityId: conversation.id,
      contactId: row.contact_id,
      /* Who put it on the list (A1-R6): the receptionist's draft, or the gap finder. */
      createdBySender:
        row.activity_type === 'reply_drafted'
          ? (row.source_capability ?? '').includes('outlook')
            ? 'agent:draft_client_replies_outlook'
            : 'agent:draft_client_replies'
          : 'system:needs_you',
    });
  }
  return [...out.values()];
}

export interface AgeOutResult {
  swept: number;
  recorded: number;
  /** Businesses whose reads or write failed this run; they are retried by the lookback. */
  failed: number;
}

/**
 * The cron step. Never throws; every failure is one log line and the next run
 * retries (the lookback window and the UNIQUE make that safe).
 */
export async function ageOutReplyWaits(options: { now: Date; deadlineMs: number; logger: Logger }): Promise<AgeOutResult> {
  const { now, deadlineMs, logger } = options;
  const result: AgeOutResult = { swept: 0, recorded: 0, failed: 0 };

  const edge = new Date(now.getTime() - CLIENT_REPLY_WAITING_DAYS * DAY_MS);
  const from = new Date(edge.getTime() - AGE_OUT_LOOKBACK_DAYS * DAY_MS);

  const { data: crossed, error } = await crmActivityRepository.listRaisedRepliesBetween(from, edge, AGE_OUT_BATCH);
  if (error || !crossed) {
    logger.error({ err: error }, 'Client-reply age-out: could not read what left the card; nothing recorded this run');
    return { ...result, failed: 1 };
  }
  result.swept = crossed.length;

  const byUser = new Map<string, RaisedReplyRow[]>();
  for (const row of crossed) {
    if (!row.user_id || !row.contact_id) continue;
    byUser.set(row.user_id, [...(byUser.get(row.user_id) ?? []), row]);
  }

  for (const [userId, rows] of byUser) {
    if (Date.now() >= deadlineMs) break;
    const contactIds = [...new Set(rows.map(row => row.contact_id))];
    const [closures, stillShown] = await Promise.all([
      crmActivityRepository.listReplyClosures(userId, contactIds),
      crmActivityRepository.listRaisedRepliesSince(userId, contactIds, edge),
    ]);
    if (closures.error || stillShown.error || !closures.data || !stillShown.data) {
      /* Could not tell whether they were answered: record nothing rather than a false "ignored". */
      result.failed += 1;
      continue;
    }

    const records = agedOutReplies(rows, closures.data, stillShown.data);
    if (records.length === 0) continue;

    /* `userId` is the processed rows' own, never a caller's (tenant-isolation-guard). */
    const written = await ownerReactionRepository.recordAgedOut(userId, records);
    if (written.error) result.failed += 1;
    else result.recorded += written.data ?? 0;
  }

  if (result.failed > 0) {
    logger.error({ failed: result.failed }, 'Client-reply age-out: some businesses could not be recorded this run');
  }
  return result;
}
