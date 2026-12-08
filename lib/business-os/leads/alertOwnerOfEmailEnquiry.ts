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
import { notifyOwnerOfEmailEnquiry } from '@/lib/services/LeadAlertService';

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

/** Outcomes of the send that certainly sent nothing, so the claim is released. */
const DEFINITELY_NOT_SENT = new Set(['disabled', 'no_owner_email', 'send_failed']);

export async function alertOwnerOfEmailEnquiry(input: {
  userId: string;
  contactId: unknown;
}): Promise<EmailEnquiryAlertOutcome> {
  try {
    return await alertOnce(input);
  } catch (err) {
    /* Never an error to the run (see the header). Logged loudly instead. */
    logger.error({ err, userId: input.userId }, 'Email enquiry alert threw');
    return skip('threw');
  }
}

async function alertOnce(input: {
  userId: string;
  contactId: unknown;
}): Promise<EmailEnquiryAlertOutcome> {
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

  const reason = (result.reason ?? 'threw') as EmailEnquiryAlertReason;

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
