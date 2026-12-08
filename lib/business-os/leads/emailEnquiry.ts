/**
 * What makes a contact an enquiry, and which enquiries only the owner answers.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE DEFINITION OF "AN ENQUIRY" (Learning Loop Phase A slice 5a, owner fix 5a-X).
 *
 * Two kinds of person reach the `enquiry_unanswered` gap:
 *
 *   form     somebody who filled in the site's form, or whose form submission
 *            arrived by email and the inbox agent filed (`captureEnquiry`
 *            stamps both `website_form`). They asked, through a form, to be
 *            answered, and the `reply_to_enquiries` chaser may answer them.
 *   email    a stranger who wrote to the business's mailbox and the
 *            receptionist filed (`create_contacts` with the `email-enquiry`
 *            tag, plus an `enquiry_received` activity). The owner decided
 *            (OQ-14) the platform never writes first to them: only the owner
 *            answers, by pressing the button.
 *
 * The gap recognises both from what is already stored (no write, no backfill),
 * so a contact the receptionist filed before this change shows too. The email
 * kind carries its own job, `email_enquiry`, which no sender registry names, so
 * the sweep skips it, `whoHandles` answers `owner`, and the gate refuses every
 * automatic sender (`never_automatic`).
 *
 * PURE. No repository: the gaps, the sweep, the senders and the guards read it.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/leads/emailEnquiry
 */

import type { JobId } from '@/lib/business-os/jobs/jobs';

/** How the enquiry routes stamp somebody who filled a form (`crm_contacts.source`). */
export const ENQUIRY_FORM_SOURCES: readonly string[] = ['website_form', 'conversion_page'];

/**
 * The tag the receptionist's `step5d` writes on a stranger it files. Both
 * receptionist plans (Gmail and Outlook) write this exact string; a guard reads
 * the plans and fails if either drifts from it.
 */
export const EMAIL_ENQUIRY_TAG = 'email-enquiry';

/** The `via` key a Needs-you row carries for one, so the card can say where it came from. */
export const EMAIL_ENQUIRY_VIA = 'email_enquiry';

/** The PostgREST `or` filter that selects both kinds in one read. */
export const ENQUIRY_CONTACT_FILTER = `source.in.(${ENQUIRY_FORM_SOURCES.join(',')}),tags.cs.{${EMAIL_ENQUIRY_TAG}}`;

export interface EnquiryContactFacts {
  source?: string | null;
  tags?: readonly string[] | null;
}

/**
 * A stranger who emailed in and was filed by the receptionist, and did NOT
 * come through a form. A form lead who later also wrote stays a form lead:
 * they asked, through the form, to be answered.
 */
export function isStrangerEmailEnquiry(contact: EnquiryContactFacts): boolean {
  const fromForm = typeof contact.source === 'string' && ENQUIRY_FORM_SOURCES.includes(contact.source);
  if (fromForm) return false;
  return Array.isArray(contact.tags) && contact.tags.includes(EMAIL_ENQUIRY_TAG);
}

/** The job answering this contact's enquiry does. */
export function enquiryJobFor(contact: EnquiryContactFacts): Extract<JobId, 'lead_enquiry' | 'email_enquiry'> {
  return isStrangerEmailEnquiry(contact) ? 'email_enquiry' : 'lead_enquiry';
}
