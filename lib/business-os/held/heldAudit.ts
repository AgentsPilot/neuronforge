/**
 * The audit line for a held send's fate (Learning Loop Phase A slice 7;
 * requirement, audit: approve, edit, reject and expire are logged without
 * blocking).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NON-BLOCKING, ALWAYS (CLAUDE.md, Audit Trail). The owner's decision has
 * already happened when this runs; an audit failure is one error line and
 * changes nothing the owner is told.
 *
 * WHAT IT CARRIES. The entity is the decision's own (the invoice, the
 * instalment, the quote), so the trail reads "the held reminder on INV-00059
 * was released". Details are ids, the job, the sender and the reason codes:
 * never the message, the owner's note or an address.
 *
 * SERVER ONLY.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/held/heldAudit
 */

import { AuditTrailService } from '@/lib/services/AuditTrailService';
import { AUDIT_EVENTS } from '@/lib/audit/events';
import type { EntityType } from '@/lib/audit/types';
import type { Logger } from '@/lib/logger';

export type HeldAuditEvent =
  | typeof AUDIT_EVENTS.BOS_HELD_SEND_RELEASED
  | typeof AUDIT_EVENTS.BOS_HELD_SEND_RELEASED_EDITED
  | typeof AUDIT_EVENTS.BOS_HELD_SEND_REJECTED
  | typeof AUDIT_EVENTS.BOS_HELD_SEND_EXPIRED;

export interface HeldAuditSubject {
  decisionId: string;
  userId: string;
  jobId: string;
  entityId: string;
  sender: string;
  reasons?: readonly string[];
}

/** The audit entity a decision is about. */
export function heldAuditEntity(jobId: string, entityId: string): { entityType: EntityType; entityId: string } {
  if (jobId === 'invoice_chase') {
    return entityId.startsWith('installment:')
      ? { entityType: 'payment_plan_installment', entityId: entityId.slice('installment:'.length) }
      : { entityType: 'payment_invoice', entityId };
  }
  if (jobId === 'quote_follow_up' || jobId === 'quote_first_send') return { entityType: 'proposal', entityId };
  return { entityType: 'system', entityId };
}

/** Fire the audit line. Returns the promise so a caller may await it; it never rejects. */
export function auditHeldSend(event: HeldAuditEvent, subject: HeldAuditSubject, logger: Logger): Promise<void> {
  const target = heldAuditEntity(subject.jobId, subject.entityId);
  return AuditTrailService.getInstance()
    .log({
      action: event,
      entityType: target.entityType,
      entityId: target.entityId,
      userId: subject.userId,
      details: {
        decision_id: subject.decisionId,
        job_id: subject.jobId,
        sender: subject.sender,
        ...(subject.reasons && subject.reasons.length > 0 ? { reasons: [...subject.reasons] } : {}),
      },
    })
    .catch(err => {
      logger.error({ err, event, decisionId: subject.decisionId }, 'Audit failed');
    });
}
