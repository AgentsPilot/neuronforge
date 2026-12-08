/**
 * The expiry step of the lead-response cron (Learning Loop Phase A slice 7,
 * A2-R6, D-4; SA ruling R-4; `durable-queue-drain`).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * SILENCE NEVER MEANS YES.
 *
 * A held send nobody answered for three days expires: nothing is sent, and
 * exactly one `ignored` reaction is recorded. All of that happens inside one
 * claim RPC (`expire_held_sends`, 20261149): due holds are claimed with
 * `FOR UPDATE SKIP LOCKED`, so two overlapping runs never take the same row,
 * and the reaction's partial UNIQUE makes a second run a no-op.
 *
 * Here: batches until the queue is empty or the time budget is spent (the cron
 * has 60 s and the drain ran first), then one audit line per expired item,
 * awaited so a frozen function cannot drop it (they never reject). No new
 * `vercel.json` entry: this rides the existing `*\/5` lead-response cron.
 *
 * Never throws; a failure is one error line and the next run tries again.
 * SERVER ONLY.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/held/expireHeldSends
 */

import type { Logger } from '@/lib/logger';
import { AUDIT_EVENTS } from '@/lib/audit/events';
import { clientSendDecisionRepository } from '@/lib/repositories/ClientSendDecisionRepository';
import { auditHeldSend } from './heldAudit';

/** Holds claimed per RPC call. The RPC caps it at 500 itself. */
export const EXPIRY_BATCH = 100;
/** Calls per run, so one run cannot spin; the rest waits five minutes. */
export const EXPIRY_MAX_BATCHES = 5;

export interface ExpiryResult {
  expired: number;
  batches: number;
  failed: boolean;
}

export async function expireHeldSends(options: { deadlineMs: number; logger: Logger }): Promise<ExpiryResult> {
  const { deadlineMs, logger } = options;
  const result: ExpiryResult = { expired: 0, batches: 0, failed: false };

  while (result.batches < EXPIRY_MAX_BATCHES && Date.now() < deadlineMs) {
    const { data: expired, error } = await clientSendDecisionRepository.expireDue(EXPIRY_BATCH);
    result.batches += 1;
    if (error || !expired) {
      /* The repository logged it; nothing was expired, nothing was sent. */
      result.failed = true;
      break;
    }

    result.expired += expired.length;
    /* Awaited after the work (SR-4 shape); `auditHeldSend` never rejects. */
    await Promise.all(
      expired.map(row =>
        auditHeldSend(
          AUDIT_EVENTS.BOS_HELD_SEND_EXPIRED,
          {
            decisionId: row.id,
            /* The held row's own user, never a caller's (tenant-isolation-guard). */
            userId: row.userId,
            jobId: row.jobId,
            entityId: row.entityId,
            sender: row.sender,
          },
          logger
        )
      )
    );

    if (expired.length < EXPIRY_BATCH) break;
  }

  if (result.expired > 0) logger.info({ expired: result.expired, batches: result.batches }, 'Held sends expired; nothing was sent');
  return result;
}
