/**
 * Is a contact who emailed in still a stranger? (SA CR5a-2, Learning Loop
 * Phase A 5a-X, owner decision OQ-14.)
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * OQ-14 is about a STRANGER: the platform never writes first to somebody who
 * emailed in. The `email-enquiry` tag lasts for ever, but strangeness does not.
 * Once the person has booked, paid, or been written to by this business, they
 * are a client like any other, and the rebook and win-back agents that write to
 * clients today keep writing to them.
 *
 * "Known" is the receptionist's own test, widened by the two facts that make a
 * client unambiguous:
 *
 *   written to   an `email_sends` row for the contact that actually went out
 *                (`sent_at` set; a failed attempt is not contact). This is the
 *                receptionist's step 4: a sender is known when this business
 *                has written to them.
 *   booked       any `scheduling_bookings` row for the contact
 *   paid         a `payment_invoices` row for the contact with status `paid`
 *
 * Any one of them makes the contact known. Columns checked against the
 * migrations (`email_sends.sent_at`, `scheduling_bookings.contact_id`,
 * `payment_invoices.contact_id` / `status`); every read is user-scoped through
 * its repository.
 *
 * FAILS TO "STRANGER". A read that cannot be answered keeps OQ-14 absolute: the
 * automatic send is refused, which sends less, never more. Only automatic
 * senders ask this; the owner's press never does.
 *
 * SERVER ONLY: reads through repositories. The pure rule (`isStrangerEmailEnquiry`)
 * stays in `emailEnquiry.ts`, which the gap, the card and the guards read.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/leads/stillAStranger
 */

import { createLogger } from '@/lib/logger';
import { emailSendRepository } from '@/lib/repositories/EmailAutomationRepository';
import { schedulingBookingRepository } from '@/lib/repositories/SchedulingRepository';
import { paymentInvoiceRepository } from '@/lib/repositories/PaymentRepository';

const logger = createLogger({ module: 'BusinessOS', service: 'StillAStranger' });

/** How many sends to read: one that went out is enough, failures are skipped. */
const SENDS_READ = 20;

export async function stillAStranger(userId: string, contactId: string): Promise<boolean> {
  try {
    const [sends, bookings, paid] = await Promise.all([
      emailSendRepository.list(userId, { contact_id: contactId, limit: SENDS_READ }),
      schedulingBookingRepository.getForContact(contactId, userId),
      paymentInvoiceRepository.list(userId, { contactId, status: 'paid', limit: 1 }),
    ]);

    if (sends.error || bookings.error || paid.error) {
      logger.error(
        { err: sends.error ?? bookings.error ?? paid.error, userId, contactId },
        'Could not tell whether an email enquiry is still a stranger; treating them as one'
      );
      return true;
    }

    const writtenTo = (sends.data ?? []).some(send => Boolean(send.sent_at));
    const booked = (bookings.data ?? []).length > 0;
    const hasPaid = (paid.data ?? []).length > 0;
    return !(writtenTo || booked || hasPaid);
  } catch (err) {
    logger.error({ err, userId, contactId }, 'Stranger check threw; treating them as one');
    return true;
  }
}
