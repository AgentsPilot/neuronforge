/**
 * Tell the owner about a new email enquiry the mailbox agent just filed.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS EXISTS (Learning Loop Phase A, A4)
 *
 * The receptionist (`draftClientReplies*.steps.json`) files a stranger's email
 * as a contact plus an `enquiry_received` flag and, by the owner's decision,
 * never drafts to them. Website leads email the owner an alert; email leads
 * did not, so a stranger who wrote in waited until the owner happened to open
 * the CRM. This closes that, and does nothing else:
 *
 *   · ALERT ONLY. No model call and no queued booking-link invite (SA C-9,
 *     owner decision OQ-14): the platform never writes first to a stranger who
 *     emailed in. The alert goes through `notifyOwnerOfEmailEnquiry`, the same
 *     service and email as website leads, so there is still one alert service.
 *   · ONE ALERT PER PERSON. Claimed first, as a `lead_alert_sent` activity,
 *     across every contact row with the same address (A4-R3, SA W-Q7). Two
 *     runs over one email, or a website lead who later emails in, are one
 *     alert.
 *   · ONLY FOR A CONTACT THIS RUN FILED (SA R-8). `create_contacts` always
 *     inserts (there is no unique address on `crm_contacts`), so it cannot say
 *     "created" versus "found". Per the W-Q7 fallback, a contact that already
 *     carries any activity other than its own creation, the enquiry and the
 *     alert is a known contact and is not alerted on.
 *
 * TENANT ISOLATION (`tenant-isolation-guard`). This runs on the service role
 * from an agent plan, with a contact id the plan supplied. The id is checked
 * with a user-scoped `findById` before anything is read about it, claimed or
 * sent, and a miss is `access_denied` with no effect.
 *
 * NEVER AN ERROR. Every outcome is data (`alerted`, or `skipped` with a
 * reason), so a declined alert never reads as a failed agent run. Requirement:
 * docs/requirements/BUSINESS_OS_LEARNING_LOOP_PHASE_A_REQUIREMENT.md §10.
 *
 * EVERY NON-ALERT IS RECORDED (Learning Loop Phase B, G-1, SA ruling SB-6).
 * A run that did not alert writes one `BOS_LEAD_ALERT_NOT_SENT` audit row with
 * its reason, so the admin "lead alert reach" measure can tell a legitimate
 * skip (switched off, known contact, nowhere to send, already alerted) from a
 * miss (send failed, unreadable, claim failed, threw). The claim activity is
 * untouched by it: the timeline stays as honest as before (S3-8). The row
 * carries the reason only, never a name, address or subject, and its entity is
 * the contact only once that contact was proven to be this business's (SA
 * WR-6), so a refused or unparsable id never lands in the trail.
 *
 * The row is measurement data, so it is written with the bounded flush
 * (`logAndFlush`, SA CR-1), not a bare queued `log()`: on a serverless run
 * nothing else flushes the audit queue, and a row lost there would turn a
 * legitimate skip into an unexplained enquiry. The flush waits at most
 * AUDIT_FLUSH_TIMEOUT_MS, never throws, and never changes the outcome.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { z } from 'zod';
import { createLogger } from '@/lib/logger';
import { crmContactRepository } from '@/lib/repositories/CRMContactRepository';
import {
  crmActivityRepository,
  LEAD_ALERT_SENT_ACTIVITY,
} from '@/lib/repositories/CRMActivityRepository';
import { businessProfileRepository } from '@/lib/repositories/BusinessProfileRepository';
import { notifyOwnerOfEmailEnquiry, type LeadAlertResult } from '@/lib/services/LeadAlertService';
import { AuditTrailService } from '@/lib/services/AuditTrailService';
import { AUDIT_EVENTS } from '@/lib/audit/events';
import { logAndFlush, type AuditFlushContext } from '@/lib/audit/boundedAuditFlush';

const logger = createLogger({ module: 'BusinessOS', service: 'AlertOwnerOfEmailEnquiry' });

/** The flag `step5e` writes. The alert step runs after it, in the same branch. */
const ENQUIRY_ACTIVITY = 'enquiry_received';

/**
 * Activities a contact filed by this very run carries. Anything else means the
 * person was already known to the business, so this is not a new enquiry.
 */
const FILED_THIS_RUN = new Set(['contact_created', ENQUIRY_ACTIVITY, LEAD_ALERT_SENT_ACTIVITY]);

/** How many of a contact's activities are read to decide; a new one has two. */
const ACTIVITY_READ_LIMIT = 20;

export type EmailEnquiryAlertReason =
  | 'no_contact'
  | 'access_denied'
  | 'unreadable'
  | 'no_enquiry'
  | 'known_contact'
  | 'already_alerted'
  | 'claim_failed'
  | 'disabled'
  | 'no_owner_email'
  | 'send_failed'
  | 'threw';

export interface EmailEnquiryAlertOutcome {
  alerted: boolean;
  skipped: boolean;
  reason: EmailEnquiryAlertReason | null;
}

const inputSchema = z.object({
  userId: z.string().uuid(),
  contactId: z.string().uuid(),
});

/**
 * A plan reference that did not substitute arrives as its literal text, which
 * is the absence it stands for. Same rule as the `capture_enquiry` handler.
 */
function resolved(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || /^\{\{[^}]*\}\}$/.test(trimmed)) return null;
  return trimmed;
}

const skip = (reason: EmailEnquiryAlertReason): EmailEnquiryAlertOutcome => ({
  alerted: false,
  skipped: true,
  reason,
});

/**
 * Each reason the alert service can answer, as this function's own reason
 * (Phase B, B-0 QA note). A checked map rather than a cast: a reason the
 * service gains later fails to compile here until it is mapped, so it can
 * never reach the G-1 record, or the admin measure's reason table
 * (`learning-loop/weeklyMeasures.ts` `LEAD_ALERT_REASON_CLASS`), unclassed.
 */
const SERVICE_REASON: Readonly<Record<NonNullable<LeadAlertResult['reason']>, EmailEnquiryAlertReason>> = {
  disabled: 'disabled',
  no_owner_email: 'no_owner_email',
  send_failed: 'send_failed',
  threw: 'threw',
};

/** Outcomes of the send that certainly sent nothing, so the claim is released. */
const DEFINITELY_NOT_SENT = new Set(['disabled', 'no_owner_email', 'send_failed']);

/**
 * What `alertOnce` had proven by the time it returned or threw. Filled in after
 * the ownership read (step 1), so the outer function knows, even on a throw,
 * whether the contact id may be named in the audit row (SA WR-6).
 */
interface AlertProof {
  /** The contact id, set only once it was read as this user's. */
  ownedContactId: string | null;
}

export async function alertOwnerOfEmailEnquiry(input: {
  userId: string;
  contactId: unknown;
}): Promise<EmailEnquiryAlertOutcome> {
  const proof: AlertProof = { ownedContactId: null };
  let outcome: EmailEnquiryAlertOutcome;
  try {
    outcome = await alertOnce(input, proof);
  } catch (err) {
    /* Never an error to the run (see the header). Logged loudly instead. */
    logger.error({ err, userId: input.userId }, 'Email enquiry alert threw');
    outcome = skip('threw');
  }

  if (!outcome.alerted && outcome.reason) {
    await auditNotSent(input.userId, outcome.reason, proof.ownedContactId);
  }
  return outcome;
}

/** What the bounded flush's two log lines say (SA CR-1). */
const NOT_SENT_FLUSH_CONTEXT: AuditFlushContext = {
  reason: 'email enquiry alert not sent',
  continues: 'the run outcome is unaffected',
};

/**
 * The G-1 row (SB-6). Awaited and bounded: `logAndFlush` writes it before the
 * run moves on, within AUDIT_FLUSH_TIMEOUT_MS, and logs its own timeout or
 * failure. The `Promise.resolve().then` wrapper catches what happens before
 * the helper runs (a synchronous `getInstance()` throw), with the same line.
 * Either way the outcome the run sees never changes.
 */
async function auditNotSent(
  userId: string,
  reason: EmailEnquiryAlertReason,
  ownedContactId: string | null
): Promise<void> {
  const action = AUDIT_EVENTS.BOS_LEAD_ALERT_NOT_SENT;
  await Promise.resolve()
    .then(() =>
      logAndFlush(
        {
          action,
          entityType: 'crm_contact',
          entityId: ownedContactId,
          userId,
          /* The reason only: never a name, an address or the subject (SB-6). */
          details: { reason },
        },
        logger,
        NOT_SENT_FLUSH_CONTEXT,
        /* The instance as the sink: the same singleton in production, and the
           seam the tests mock. */
        AuditTrailService.getInstance()
      )
    )
    .catch(err => {
      logger.error(
        { err, userId, action },
        `Audit flush on ${NOT_SENT_FLUSH_CONTEXT.reason} failed; ${NOT_SENT_FLUSH_CONTEXT.continues}`
      );
    });
}

async function alertOnce(
  input: {
    userId: string;
    contactId: unknown;
  },
  proof: AlertProof
): Promise<EmailEnquiryAlertOutcome> {
  const contactIdText = resolved(input.contactId);
  if (!contactIdText) return skip('no_contact');

  const parsed = inputSchema.safeParse({ userId: input.userId, contactId: contactIdText });
  if (!parsed.success) {
    /* Not a contact id at all: nothing this business owns can match it. */
    logger.warn({ userId: input.userId }, 'Email enquiry alert refused: the contact id is not an id');
    return skip('access_denied');
  }

  const { userId, contactId } = parsed.data;
  const log = logger.child({ userId, contactId });

  /* 1. Ownership, before anything else is read, claimed or sent. */
  const { data: contact } = await crmContactRepository.findById(contactId, userId);
  if (!contact) {
    log.warn('Email enquiry alert refused: the contact is not this business\'s');
    return skip('access_denied');
  }
  proof.ownedContactId = contactId;

  /* 2. Is this a contact this run filed, with its enquiry flag? */
  const { data: activities, error: activityError } = await crmActivityRepository.list(userId, {
    contact_id: contactId,
    limit: ACTIVITY_READ_LIMIT,
    orderBy: 'created_at',
    orderDirection: 'asc',
  });
  if (activityError || !activities) {
    log.error({ err: activityError }, 'Email enquiry alert skipped: could not read the contact\'s activity');
    return skip('unreadable');
  }

  const enquiries = activities.filter(a => a.activity_type === ENQUIRY_ACTIVITY);
  if (enquiries.length === 0) {
    log.info('Email enquiry alert skipped: the contact carries no enquiry flag');
    return skip('no_enquiry');
  }
  if (activities.some(a => !FILED_THIS_RUN.has(a.activity_type))) {
    log.info('Email enquiry alert skipped: the contact was already known to the business');
    return skip('known_contact');
  }

  /* 3. Every row of the same person, so one person is one alert. */
  let personContactIds: string[] = [];
  const address = resolved(contact.email);
  if (address) {
    const { data: ids, error: idsError } = await crmContactRepository.findIdsByEmail(address, userId);
    if (idsError || !ids) {
      log.error({ err: idsError }, 'Email enquiry alert skipped: could not read the person\'s other contacts');
      return skip('unreadable');
    }
    personContactIds = ids;
  }

  /* 4. Claim first. A failed or uncertain claim sends nothing. */
  const { data: profile } = await businessProfileRepository.findByUserId(userId);
  const { data: claim, error: claimError } = await crmActivityRepository.claimLeadAlert({
    userId,
    contactId,
    personContactIds,
    channel: 'email',
    locale: profile?.language ?? null,
  });
  if (claimError || !claim) {
    log.error({ err: claimError }, 'Email enquiry alert skipped: the one-alert claim could not be made');
    return skip('claim_failed');
  }
  if (!claim.claimed) {
    log.info('Email enquiry alert skipped: this person was already alerted on');
    return skip('already_alerted');
  }

  /* 5. The alert itself: the website lead email, with the email source row. */
  const latestEnquiry = enquiries[enquiries.length - 1];
  const name = [resolved(contact.first_name), resolved(contact.last_name)].filter(Boolean).join(' ');

  const result = await notifyOwnerOfEmailEnquiry({
    ownerId: userId,
    contactId,
    contactName: name,
    contactEmail: address,
    phone: resolved(contact.phone),
    /* The subject line the agent filed it under: the only words of theirs the
       agent read, and enough for the owner to judge it from the inbox. */
    message: resolved(latestEnquiry.title),
  });

  if (result.sent) {
    log.info('Owner alerted about a new email enquiry');
    return { alerted: true, skipped: false, reason: null };
  }

  /* No reason (or, at run time, one outside the type) is an unknown outcome:
     read as `threw`, which keeps the claim. */
  const reason: EmailEnquiryAlertReason = (result.reason && SERVICE_REASON[result.reason]) || 'threw';

  /*
   * Release the claim when nothing certainly went, so the timeline never says
   * the owner was told when they were not. An unknown outcome (`threw`) keeps
   * it: a missed alert is better than a repeated one.
   */
  if (DEFINITELY_NOT_SENT.has(reason) && claim.activityId) {
    const { error: releaseError } = await crmActivityRepository.delete(claim.activityId, userId);
    if (releaseError) log.warn({ err: releaseError }, 'Could not release the lead alert claim');
  }

  log.info({ reason }, 'Email enquiry alert not sent');
  return skip(reason);
}
