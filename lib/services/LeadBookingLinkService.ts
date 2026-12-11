/**
 * Send somebody who enquired a link they can book themselves in with.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS EXISTS
 *
 * A lead arrives, and the fastest useful reply is nearly always the same: here
 * is where you book. Today the owner does that by hand — read the enquiry, open
 * a mail client, find their own booking link, write a message — for every lead,
 * before any work can begin. The platform already holds all three pieces.
 *
 * WHAT IT REFUSES TO DO
 *
 * Send a link whose journey cannot run. `journeyGaps` answers whether a service
 * can actually be booked — working hours set, a payment processor connected
 * where money is taken — and a booking link that lands on a dead end is worse
 * than no reply at all: the client has now seen the business fail at the one
 * thing it asked them to do.
 *
 * CLAIM FIRST, THEN EVERYTHING VISIBLE
 *
 * `ProposalSendService`'s doctrine, for the same reason: the send is the thing
 * that cannot be taken back. Here the claim is an activity row written before
 * the mail goes out, so a double-click or a retried request cannot send the
 * same person two invitations.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/services/LeadBookingLinkService
 */

import { supabaseServer } from '@/lib/supabaseServer';
import { createLogger } from '@/lib/logger';
import { sendEmail } from '@/lib/notifications/emailTransport';
import { resolveEmailBranding } from '@/lib/email/branding';
import { resolveBookingUrl } from '@/lib/branding/platformSite';
import { generateBookingInviteEmail } from '@/lib/email/templates/booking-invite';
import { businessProfileRepository } from '@/lib/repositories/BusinessProfileRepository';
import { schedulingServiceRepository, type SchedulingService } from '@/lib/repositories/SchedulingRepository';
import { journeyGaps, describeJourneyGaps } from '@/lib/business-os/journeyReadiness';
import { isQuoted } from '@/lib/business-os/clientJourney';
import { isStrangerEmailEnquiry } from '@/lib/business-os/leads/emailEnquiry';
import { stillAStranger } from '@/lib/business-os/leads/stillAStranger';
import {
  preSendGate,
  mayProceed,
  refusalReason,
  recordSendFailed,
  isDefiniteRejection,
  supersedeAfterOwnerSend,
  type GateDecision,
  type SendOrigin,
} from '@/lib/business-os/jobs/preSendGate';
import type { GateSender, JobId } from '@/lib/business-os/jobs/jobs';
import type { HandlerFacts } from '@/lib/business-os/jobs/whoHandles';
import { activitySentence } from '@/lib/business-os/activityText';
import { defaultLocale, isValidLocale, type Locale } from '@/lib/i18n/config';
/* The stage TYPES that mean the relationship has an ending. Keys are invented
   per business; only the type carries the meaning. */
import { TERMINAL_STAGE_TYPES } from '@/lib/crm/StageTypeUtils';

const logger = createLogger({ service: 'LeadBookingLinkService' });

/** The activity type that records this send — and doubles as the claim. */
export const BOOKING_LINK_ACTIVITY = 'booking_link_sent';

export type SendBookingLinkOutcome =
  | { ok: true; alreadySent: boolean; bookingUrl: string; serviceName?: string }
  | {
      ok: false;
      reason:
        | 'not_found'
        | 'no_contact_email'
        | 'no_booking_url'
        | 'journey_not_ready'
        /* The owner filed this contact in a finished stage; nothing is sent. */
        | 'relationship_ended'
        | 'send_failed'
        /* A stranger who emailed in: only the owner answers (OQ-14, Phase A 5a-X). */
        | 'owner_only'
        /* The pre-send gate stopped it: another sender works this job, or the
           job's interval has not passed (Phase A 5b). `detail` is the gate's
           reason (`owned_by:…`, `duplicate_within:…`). Not a failure. */
        | 'gate_refused'
        /* The gate could not tell who handles the job. Nothing is wrong and
           nothing is closed: try again later (SA SR-11). */
        | 'gate_deferred';
      /** Something the owner can act on, where there is one. */
      detail?: string;
    };

export interface SendBookingLinkOptions {
  /** Point the link at one service. Ownership is checked here, never assumed. */
  serviceId?: string | null;
  /** The two-day chase rather than the first invitation. */
  reminder?: boolean;
  /**
   * Who decided to send this. Required, because the same email is two different
   * things depending on the answer.
   *
   * `owner` — a person clicked Send in the CRM, in reply to an enquiry. That is
   * a solicited response and it is transactional.
   *
   * `automated` — the lead-response queue sent it on a timer. Nobody asked for
   * it at the moment it went out, so it is a solicitation and needs consent.
   *
   * There is a real argument that an automated invite minutes after someone
   * submitted an enquiry is still a reply to THEM — they asked to be contacted.
   * The two-day chase to someone who ignored it is much weaker ground. Both are
   * gated here, which is the strict reading; loosening the invite is a
   * one-line change at the caller if that is ever the decision.
   */
  trigger: 'owner' | 'automated';
  /**
   * Who is sending, as the pre-send gate records it. REQUIRED, with no default
   * (Learning Loop Phase A 5b, OQ-12): the lead chaser's queue, the agent of the
   * run, or the owner.
   */
  sender: GateSender;
  /**
   * The job this invitation does (5b). The lead chaser and the follow-up agent
   * answer an enquiry (`lead_enquiry`); the quiet-client agents rebook
   * (`client_rebook`) or win back (`client_win_back`), each read from the
   * agent's own `jobId`. One claim per job per contact across every sender.
   */
  jobId: JobId;
  /** Where the send came from, stored on the decision. Ids only. */
  origin?: SendOrigin;
  /** One facts load per run, from a caller with many rows (`createHandlerFactsCache`). */
  facts?: HandlerFacts;

  /**
   * This invitation is about the same kind of work the person came for.
   *
   * Passed to the gate as the caller's half of soft opt-in, for somebody who
   * never answered the consent question. It does not reach anyone who refused,
   * and the gate verifies the sale or enquiry behind the address itself.
   *
   * The AGENT decides this, in its committed plan, because the claim is about
   * what the message is — and a plan is the one place an owner-facing legal
   * assertion can be read back months later.
   */
  softOptIn?: boolean;
  /**
   * One sentence to open with, acknowledging what this person actually wrote.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * Written when the enquiry ARRIVED, by the same model call that chose which
   * link to send (`LeadReplyRecommender`), and carried here on the queued row.
   * Not written at send time: one enquiry, one model call, one audit entry.
   *
   * Optional, and absent is the normal case — the model was off, it had
   * nothing specific to acknowledge, or the sentence failed its safety check.
   * The email then reads exactly as it has always read. Nothing about this
   * send depends on it.
   * ───────────────────────────────────────────────────────────────────────────
   */
  opening?: string;
}

function normaliseLocale(value: unknown): Locale | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  return isValidLocale(trimmed) ? (trimmed as Locale) : null;
}

export async function sendBookingLink(
  contactId: string,
  userId: string,
  // No default: `trigger` is the whole point, and a default would pick one of
  // the two answers on the caller's behalf.
  options: SendBookingLinkOptions
): Promise<SendBookingLinkOutcome> {
  const log = logger.child({ contactId, userId, reminder: Boolean(options.reminder) });

  /*
   * The contact, scoped to this business.
   *
   * `contactId` arrives from a request, so this read IS the ownership check —
   * `supabaseServer` bypasses RLS and would happily return somebody else's
   * contact. Fails closed on null.
   */
  const { data: contact } = await supabaseServer
    .from('crm_contacts')
    .select('id, first_name, last_name, email, stage, source, tags')
    .eq('id', contactId)
    .eq('user_id', userId)
    .maybeSingle();

  if (!contact) return { ok: false, reason: 'not_found' };
  if (!contact.email) return { ok: false, reason: 'no_contact_email' };

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * A STRANGER WHO EMAILED IN IS ANSWERED BY THE OWNER, OR NOT AT ALL.
   *
   * Owner decision OQ-14 (Learning Loop Phase A 5a-X). The receptionist files
   * somebody who wrote to the mailbox, and they now show on Needs-you with the
   * same Send booking link button as a website enquiry. The button is the owner
   * acting: recorded through the gate as an `owner` row, never held. Every
   * other caller of this function (the lead chaser's queue, the follow-up and
   * quiet-client agents through `contacts.invite`) is automatic, and the gate's
   * `email_enquiry` job refuses it whoever it is (`never_automatic`). The
   * contact was read user-scoped just above, so the gate gets a real entity
   * (SA SR-12).
   * ───────────────────────────────────────────────────────────────────────────
   */
  /*
   * ONLY WHILE THEY ARE STILL A STRANGER (SA CR5a-2). A tagged contact who has
   * since booked, paid or been written to is a client, and the rebook and
   * win-back agents keep writing to them as they do today. The owner's press is
   * always recorded through the gate as `owner`, stranger or not.
   */
  const emailEnquiry = isStrangerEmailEnquiry({ source: contact.source as string | null, tags: contact.tags as string[] | null });
  /* The email-enquiry answer, when this person is one: it IS the gate's
     decision for this send, so the job gate below is not asked a second time. */
  let enquiryDecision: GateDecision | null = null;
  if (emailEnquiry && (options.trigger === 'owner' || (await stillAStranger(userId, contact.id)))) {
    const decision = await preSendGate({
      userId,
      jobId: 'email_enquiry',
      entity: { type: 'contact', id: contact.id },
      contactId: contact.id,
      sender: options.sender,
      origin: { action: options.reminder ? 'booking_link_chase' : 'booking_link_sent', ...options.origin },
    });
    if (!mayProceed(decision)) {
      log.info({ reasons: decision.reasons }, 'Not inviting: a stranger who emailed in is answered by the owner only');
      return { ok: false, reason: 'owner_only' };
    }
    enquiryDecision = decision;
  }

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * A PERSON THE OWNER HAS FILED AS FINISHED IS NOT INVITED BACK BY A MACHINE.
   *
   * `past_client`, `lost` and `archived` are the stage TYPES that mean the
   * relationship has an ending. Both detectors behind these agents exclude them
   * for exactly that reason — `ConvNoNextStepDetector` says it outright: "a
   * past client or a lost lead has no next step BY DESIGN; reporting them would
   * make the card a list of everyone the business has ever finished with."
   *
   * The AGENTS could not honour it. Their find reads bookings and has no way to
   * ask about the stage: the stage KEY is invented per business (`completed`,
   * `finished`, `alumni`) and only `crm_pipeline_stages.stage_type` carries the
   * meaning, which the query grammar cannot reach from a contact. So a client
   * moved to "completed" with no appointment ahead still matched, and the one
   * thing the owner did to say "we are done here" was ignored.
   *
   * AUTOMATED SENDS ONLY. A person pressing Send in the CRM on a past client is
   * making a decision, and refusing it would be the platform overruling them.
   * This refuses the queue and the agents, which decided nothing.
   * ───────────────────────────────────────────────────────────────────────────
   */
  if (options.trigger === 'automated' && contact.stage) {
    const { data: stage } = await supabaseServer
      .from('crm_pipeline_stages')
      .select('stage_type')
      .eq('user_id', userId)
      .eq('stage_key', contact.stage)
      .maybeSingle();

    if (stage?.stage_type && TERMINAL_STAGE_TYPES.includes(stage.stage_type as never)) {
      log.info({ stage: contact.stage, type: stage.stage_type }, 'Not inviting: the owner has filed this one as finished');
      return { ok: false, reason: 'relationship_ended' };
    }
  }

  /*
   * The service, if one was named — also scoped.
   *
   * A repository scoped on the CONTACT does not protect the SERVICE: these are
   * two separate caller-supplied ids and each needs its own check.
   */
  let service: SchedulingService | null = null;
  if (options.serviceId) {
    const result = await schedulingServiceRepository.findById(options.serviceId, userId);
    if (!result.data) return { ok: false, reason: 'not_found' };
    service = result.data;
  }

  const profileResult = await businessProfileRepository.findByUserId(userId);
  const profile = profileResult.data;

  const bookingUrl = await resolveBookingUrl(userId, profile);
  if (!bookingUrl) {
    // No published site and no user_code — nothing bookable to point at.
    return { ok: false, reason: 'no_booking_url' };
  }

  /*
   * Does the journey this link starts actually run?
   *
   * Checked against the named service where there is one, and against every
   * bookable service otherwise — because a generic link offers all of them, and
   * a client who picks the one with no working hours behind it hits the same
   * dead end.
   */
  const servicesToCheck = service
    ? [service]
    : ((await schedulingServiceRepository.listAll(userId, true)).data ?? []);

  if (servicesToCheck.length > 0) {
    const gaps = await journeyGaps(userId, servicesToCheck);
    if (gaps.length > 0) {
      log.info({ gaps: gaps.map(g => g.kind) }, 'Refusing to send a booking link with a broken journey');
      return { ok: false, reason: 'journey_not_ready', detail: describeJourneyGaps(gaps) };
    }
  }

  /*
   * The claim.
   *
   * Written before the mail, so a retried request finds it and stops. A
   * reminder is allowed to pass an existing invitation — that is the point of a
   * chase — but never a second reminder.
   */
  const claimType = options.reminder ? 'booking_link_chase' : BOOKING_LINK_ACTIVITY;
  const { data: existing } = await supabaseServer
    .from('crm_activities')
    .select('id')
    .eq('user_id', userId)
    .eq('contact_id', contactId)
    .eq('activity_type', claimType)
    .limit(1)
    .maybeSingle();

  if (existing) {
    return { ok: true, alreadySent: true, bookingUrl, serviceName: service?.service_name };
  }

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * THE ONE GATE (Learning Loop Phase A 5b, S-13 to S-17, J-R2, J-R3).
   *
   * After every refusal of this function's own (the ever-claim above stays,
   * SA ruling W-Q9) and before the transport. The job's current owner sends;
   * any other automatic sender is refused `owned_by:<sender>`; inside the job's
   * interval a second message from ANY sender is refused
   * `duplicate_within:<job>`. The owner's press is recorded and never refused.
   * The contact was read user-scoped above (SA SR-12).
   * ───────────────────────────────────────────────────────────────────────────
   */
  const gate =
    enquiryDecision ??
    (await preSendGate({
      userId,
      jobId: options.jobId,
      entity: { type: 'contact', id: contact.id },
      contactId: contact.id,
      sender: options.sender,
      origin: { action: claimType, ...options.origin },
      ...(options.facts ? { facts: options.facts } : {}),
    }));
  if (gate.defer) {
    log.info({ reasons: gate.reasons }, 'Not inviting yet: who handles this job could not be read');
    return { ok: false, reason: 'gate_deferred', detail: refusalReason(gate) };
  }
  if (!mayProceed(gate)) {
    log.info({ reasons: gate.reasons }, 'Not inviting: the gate refused this send');
    return { ok: false, reason: 'gate_refused', detail: refusalReason(gate) };
  }

  /*
   * The RECIPIENT's language, which is the business's — they are writing to a
   * client, not to themselves. The owner-facing alert does the opposite.
   */
  const locale = normaliseLocale(profile?.language) ?? defaultLocale;
  const branding = await resolveEmailBranding(userId, locale, profile);

  const serviceUrl = service ? `${bookingUrl}?service=${encodeURIComponent(service.id)}` : bookingUrl;

  const { subject, html } = generateBookingInviteEmail({
    clientName: contact.first_name,
    businessName: branding.businessName,
    bookingUrl: serviceUrl,
    serviceName: service?.service_name,
    // Quoted work ends at a request, so the copy must not promise a booking.
    isQuote: isQuoted(service?.sale_mode),
    reminder: options.reminder,
    /* Empty or absent renders nothing at all; see the template. */
    personalLine: options.opening,
    branding,
    locale,
  });

  const result = await sendEmail({
    ...(options.trigger === 'automated'
      ? {
          kind: 'marketing' as const,
          ownerUserId: userId,
          contactId,
          softOptIn: options.softOptIn === true,
        }
      : { kind: 'transactional' as const, ownerUserId: userId }),
    to: [contact.email],
    subject,
    html,
  });

  /* A definite rejection releases the claim, so it does not block a retry
     inside the interval (W-Q5). An unknown outcome keeps it. */
  if (!result.sent && isDefiniteRejection(result)) await recordSendFailed(gate, userId);

  if (result.blocked) {
    // Not a failure to deliver. Nobody agreed to be solicited on a timer, and
    // trying again tomorrow gets the same answer.
    log.info({ blocked: result.blocked, contactId }, 'Automated booking link withheld');
    return { ok: false, reason: 'send_failed', detail: `not sent: ${result.blocked}` };
  }

  if (!result.sent) {
    log.warn({ error: result.error }, 'Booking link failed to send');
    return { ok: false, reason: 'send_failed', detail: result.error };
  }

  /*
   * Record it on the contact's own timeline. Unlike the owner alert, this email
   * genuinely went TO the client, so it belongs in their history.
   */
  await supabaseServer
    .from('crm_activities')
    .insert({
      user_id: userId,
      contact_id: contactId,
      activity_type: claimType,
      title: activitySentence(claimType, {}, locale),
      description: serviceUrl,
      activity_date: new Date().toISOString(),
      auto_logged: true,
      source_capability: 'website',
    })
    .then(({ error }) => {
      if (error) log.warn({ err: error }, 'Could not log the booking link send (non-blocking)');
    });

  /* The owner's press went: close what the automatic senders had queued for
     this person and job, as `sent_by_owner` (J-R8, SA SR-6). Only after the
     send succeeded, so a failed press leaves the automation owning the job. */
  if (options.sender === 'owner') {
    await supersedeAfterOwnerSend({
      userId,
      jobId: enquiryDecision ? 'email_enquiry' : options.jobId,
      entityId: contact.id,
      decisionId: gate.decisionId,
    });
  }

  log.info({ provider: result.provider, serviceId: service?.id }, 'Booking link sent');
  return { ok: true, alreadySent: false, bookingUrl: serviceUrl, serviceName: service?.service_name };
}
