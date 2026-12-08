/**
 * Tell the owner that somebody reached them.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE GAP THIS CLOSES
 *
 * Both contact routes claimed in their header docstring to *"trigger email
 * notification to the business owner"*. No such step existed. And every one of
 * the nine emails in `BookingEmailService` goes to the client, so a person
 * could book an hour and pay for it while the business heard nothing.
 *
 * THREE THINGS THAT ARE DIFFERENT ABOUT OWNER MAIL
 *
 *   the address   the ACCOUNT's own, from auth — never `business_profiles.email`,
 *                 which is the public address clients write to and may be
 *                 staffed by somebody who should not read the owner's alerts
 *   the language  the OWNER's, from `user_preferences` then the profile — not
 *                 the client's, which is what every client-facing send uses
 *   the log       none. `email_sends` requires a `contact_id` and its rows are
 *                 rendered in that CONTACT's email timeline, so an owner alert
 *                 recorded there would read as mail sent to the client
 *
 * All three follow `DailyBriefingDispatchService`, which is the only
 * owner-facing mail that existed before this.
 *
 * NEVER THROWS, NEVER BLOCKS
 *
 * Called non-blocking from public routes. A visitor's form submission must not
 * fail because a mail provider is slow, and an owner who misses one alert is
 * better off than a client who could not get through at all.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/services/LeadAlertService
 */

import { supabaseServer } from '@/lib/supabaseServer';
import { platformOrigin } from '@/lib/utils/origins';
import { createLogger } from '@/lib/logger';
import { sendEmail } from '@/lib/notifications/emailTransport';
import { resolveEmailBranding } from '@/lib/email/branding';
import { generateNewEnquiryEmail } from '@/lib/email/templates/new-enquiry';
import { formatEmailDate } from '@/lib/email/templates/base-template';
import { businessProfileRepository } from '@/lib/repositories/BusinessProfileRepository';
import { schedulingServiceRepository } from '@/lib/repositories/SchedulingRepository';
import { leadResponseRepository } from '@/lib/repositories/LeadResponseRepository';
import {
  crmActivityRepository,
  type LeadAlertChannel,
} from '@/lib/repositories/CRMActivityRepository';
import { resolveBookingUrl } from '@/lib/branding/platformSite';
import { buildLeadReplyCandidates } from '@/lib/business-os/leads/leadReplyCandidates';
import { recommendLeadReply } from '@/lib/business-os/leads/LeadReplyRecommender';
import { newBosGroupId } from '@/lib/business-os/llm/callCatalog';
import { runAiAction } from '@/lib/business-os/llm/aiActionAudit';
import { automationById } from '@/lib/business-os/gaps/automations';
import { businessEventService } from '@/lib/business-os/insight/events/BusinessEventService';
import { getCategoryForEventType, type BusinessEventType } from '@/lib/business-os/insight/events/types';
import { defaultLocale, isValidLocale, type Locale } from '@/lib/i18n/config';

const logger = createLogger({ service: 'LeadAlertService' });

export interface LeadAlertResult {
  sent: boolean;
  reason?: 'disabled' | 'no_owner_email' | 'send_failed' | 'threw';
}

export interface LeadAlertInput {
  ownerId: string;
  contactId: string;
  kind: 'enquiry' | 'quote' | 'cancelled' | 'moved';

  /**
   * Which door the lead came through. Absent means `website`, every caller
   * before Learning Loop Phase A.
   *
   * `email` is the ALERT-ONLY path (A4, SA C-9, owner decision OQ-14): the
   * mailbox agent filed a stranger's email as an enquiry. The owner gets the
   * same email with a source line saying so, and NOTHING else happens: no
   * recommendation is asked of a model and no `lead_responses` invite is
   * queued, because the platform never writes first to a stranger who emailed
   * in. Use `notifyOwnerOfEmailEnquiry`, which pins the kind as well.
   */
  channel?: LeadAlertChannel;

  contactName: string;
  contactEmail?: string | null;
  phone?: string | null;

  message?: string | null;
  serviceInterest?: string | null;
  referralSource?: string | null;
  pageUrl?: string | null;

  serviceName?: string | null;
  /** The ISO start time and the business's zone. Formatted here, not by callers. */
  startTime?: string | null;
  timezone?: string | null;
  /** A change only: where the appointment used to be. */
  previousStartTime?: string | null;
  /** A cancellation only: the reason the client gave, if any. */
  reason?: string | null;
  /**
   * A cancellation only: money still held for an appointment that is not
   * happening, as `cancelBooking` reports it.
   *
   * The supporting half of how the owner finds out. The dashboard gap is the
   * half that cannot be switched off — this alert can be, and covers only the
   * owner who acts from their inbox.
   */
  amountHeld?: number | null;
  heldCurrency?: string | null;
  /** A cancellation only: a payment plan still charging, reported never stopped. */
  planStillCharging?: boolean;
}

/**
 * The owner's own language.
 *
 * Their interface preference first, then the business's language. This is the
 * precedence `DailyBriefingDispatchService` implements inline and the one
 * `getUserLocale` documents — deliberately the opposite of a client-facing
 * send, which uses the business's language because the client is reading it.
 */
function normaliseLocale(value: unknown): Locale | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  return isValidLocale(trimmed) ? (trimmed as Locale) : null;
}

export async function notifyOwnerOfLead(input: LeadAlertInput): Promise<LeadAlertResult> {
  const channel: LeadAlertChannel = input.channel ?? 'website';
  /* The email door alerts and does nothing else. See `LeadAlertInput.channel`. */
  const alertOnly = channel === 'email';
  const log = logger.child({ ownerId: input.ownerId, contactId: input.contactId, kind: input.kind, channel });

  try {
    /*
     * The switch, read on its own.
     *
     * Postgres rejects an entire select for one unknown column, so folding a
     * freshly-migrated column into a wider read would take the alert down
     * everywhere the migration has not run yet. Its own read fails alone, and
     * an unreadable switch is treated as ON — the whole point of this feature
     * is that silence is the failure.
     */
    const { data: toggle } = await supabaseServer
      .from('business_profiles')
      .select('lead_alert_email_enabled')
      .eq('user_id', input.ownerId)
      .maybeSingle();

    if (toggle && toggle.lead_alert_email_enabled === false) {
      return { sent: false, reason: 'disabled' };
    }

    const [profileResult, preferencesResult, authUser] = await Promise.all([
      businessProfileRepository.findByUserId(input.ownerId),
      supabaseServer
        .from('user_preferences')
        .select('preferred_language')
        .eq('user_id', input.ownerId)
        .maybeSingle(),
      supabaseServer.auth.admin.getUserById(input.ownerId),
    ]);

    const ownerEmail = authUser.data?.user?.email;
    if (!ownerEmail) {
      log.warn('No account address for this owner; cannot send the alert');
      return { sent: false, reason: 'no_owner_email' };
    }

    const profile = profileResult.data;
    const locale =
      normaliseLocale(preferencesResult.data?.preferred_language) ??
      normaliseLocale(profile?.language) ??
      defaultLocale;

    const branding = await resolveEmailBranding(input.ownerId, locale, profile);

    const appUrl = platformOrigin();
    const { subject, html } = generateNewEnquiryEmail({
      kind: input.kind,
      channel,
      contactName: input.contactName,
      contactEmail: input.contactEmail,
      phone: input.phone,
      message: input.message,
      serviceInterest: input.serviceInterest,
      referralSource: input.referralSource,
      pageUrl: input.pageUrl,
      serviceName: input.serviceName,
      /*
       * Formatted here rather than in the route, because the right format
       * depends on the OWNER's locale — which the route has no reason to know
       * and this service has already resolved.
       */
      whenLocal:
        input.startTime
          ? formatEmailDate(new Date(input.startTime), input.timezone || 'UTC', {
              includeTime: true,
              locale,
            })
          : null,
      previousWhenLocal:
        input.previousStartTime
          ? formatEmailDate(new Date(input.previousStartTime), input.timezone || 'UTC', {
              includeTime: true,
              locale,
            })
          : null,
      reason: input.reason,
      amountHeld: input.amountHeld,
      heldCurrency: input.heldCurrency,
      planStillCharging: input.planStillCharging,
      contactUrl: `${appUrl}/business-os/crm?contact=${input.contactId}`,
      /*
       * The dashboard, where this alert's switch now lives.
       *
       * It pointed at `settings?section=preferences` while the switch was a row
       * in Settings. That row is gone: the switch sits on the "reply to new
       * enquiries" advisor card, beside the automation it belongs with. Settings
       * keeps a signpost at that anchor for alerts already in somebody's inbox,
       * which cannot be rewritten.
       */
      settingsUrl: `${appUrl}/business-os`,
      branding,
      locale,
    });

    /*
     * `ownerUserId` makes the business the visible sender. Harmless here — the
     * owner is also the recipient — but it keeps the From name consistent with
     * every other message the platform sends on their behalf, and it costs a
     * lookup that is already warm.
     */
    const result = await sendEmail({
      kind: 'transactional',
      to: [ownerEmail],
      subject,
      html,
      ownerUserId: input.ownerId,
    });

    if (!result.sent) {
      log.warn({ error: result.error, provider: result.provider }, 'Owner alert failed to send');
      return { sent: false, reason: 'send_failed' };
    }

    log.info({ provider: result.provider }, 'Owner alerted');

    /*
     * ALERT ONLY: stop here (A4, C-9, OQ-14).
     *
     * No reply queued (which would also have asked a model for a
     * recommendation) and no event-rail write: `form.submitted` is a website
     * fact, and the email door's claim was written by its caller before this
     * send, so there is nothing left to do but report.
     */
    if (alertOnly) {
      return { sent: true };
    }

    /*
     * The one-alert-per-person claim, written by this door too (SA W-Q7).
     *
     * A website lead who later emails in would otherwise get a second alert
     * from the mailbox agent, which checks this claim before it sends. Written
     * AFTER the send, as a record: the website alert itself is unchanged and
     * never waits on or depends on it. Awaited so a frozen function cannot drop
     * it; a failure is logged and changes nothing.
     */
    if (input.kind === 'enquiry' || input.kind === 'quote') {
      try {
        const { error: claimError } = await crmActivityRepository.claimLeadAlert({
          userId: input.ownerId,
          contactId: input.contactId,
          channel,
          locale: profile?.language ?? null,
        });
        if (claimError) log.warn({ err: claimError }, 'Could not record the lead alert claim (non-blocking)');
      } catch (err) {
        log.warn({ err }, 'Could not record the lead alert claim (non-blocking)');
      }
    }

    /*
     * Queue the reply, and start the owner's window HERE.
     *
     * Fifteen minutes measured from the moment they were actually told, not
     * from when the form arrived — a transport retry must not eat the window
     * they are supposed to have to change or cancel it.
     *
     * Only for an enquiry: a booking has already booked, so there is nothing
     * to invite them to.
     */
    if (input.kind === 'enquiry') {
      // Only an enquiry. A quote request is answered with a PRICE, which
      // nobody but the owner can write — sending them a booking link would
      // duck the question they actually asked.
      await queueLeadReply(input, profile, locale).catch(err =>
        log.warn({ err }, 'Could not queue the reply (non-blocking)')
      );
    }

    /*
     * Record it on the event rail.
     *
     * `business_events` has a schema, a service and four detectors reading it,
     * and — until this line — no producer anywhere in the codebase. Writing the
     * row costs almost nothing and makes the acquisition funnel real.
     *
     * Nothing DEPENDS on it. `BusinessEventService`'s subscribers live in a
     * module-global array, so on Vercel the lambda that handled the form is
     * never the one running a cron, and a feature built on in-process
     * subscription would work in development and silently never fire in
     * production. The durable queue above is the delivery mechanism; this is a
     * record. Swallowed entirely, because an unmigrated table must never cost a
     * visitor their submission.
     */
    /*
     * An enquiry is recorded TWICE, under two names, and deliberately so.
     *
     * `form.submitted` is the website fact — a form on a page was filled in —
     * and two acquisition detectors count it to judge how that page converts.
     * `enquiry.received` is the sales fact: somebody asked us something, by
     * whatever route. `SalesReplySlowDetector` reads the second and has never
     * matched a row, because only the first was ever written.
     *
     * They are different questions at different levels, no detector counts
     * both, and collapsing them would break whichever one lost its name.
     */
    if (input.kind === 'enquiry') {
      void businessEventService
        .emit(input.ownerId, {
          eventType: 'enquiry.received',
          category: 'sales',
          entityType: 'contact',
          entityId: input.contactId,
          contactId: input.contactId,
          sourceCapability: 'website',
        })
        .catch(err => log.debug({ err }, 'Enquiry event write skipped'));
    }

    /*
     * One entry per kind, and NO string interpolation.
     *
     * This was a ternary chain ending in `` `booking.${input.kind}` ``, cast
     * with `as Parameters<...>[1]` so the compiler never checked the result
     * against `BusinessEventType`. Two of the four kinds produced a name that
     * is not in that union:
     *
     *   kind 'quote'  -> 'quote.requested'   not in the union
     *   kind 'moved'  -> 'booking.moved'     not in the union
     *
     * `getCategoryForEventType` returned undefined for both, `emit` passes that
     * as `category`, the column is NOT NULL, and the insert failed into a
     * swallowed `.catch`. So a quote request and a reschedule emitted NOTHING,
     * silently, for as long as this service has existed. A map keyed by the
     * `kind` union means the compiler now rejects a name the taxonomy does not
     * have, which is the only reason this could hide.
     *
     * `cancelled` maps to null on purpose. The client cancel route calls
     * `cancelBooking()` -> `schedulingBookingRepository.cancel()` -> `update()`,
     * which already emits `booking.cancelled` off an atomic claim. Emitting
     * here as well made every client cancellation TWO events -- visible in live
     * data as one booking carrying five `booking.cancelled` rows.
     */
    const SECOND_EVENT: Record<LeadAlertInput['kind'], BusinessEventType | null> = {
      enquiry: 'form.submitted',
      quote: 'quote.requested',
      moved: 'booking.rescheduled',
      cancelled: null,
    };

    const secondEvent = SECOND_EVENT[input.kind];
    if (secondEvent) {
      void businessEventService
        .emit(input.ownerId, {
          eventType: secondEvent,
          category: getCategoryForEventType(secondEvent),
          entityType: 'contact',
          entityId: input.contactId,
          contactId: input.contactId,
          sourceCapability: 'website',
        })
        .catch(err => log.debug({ err }, 'Event rail write skipped'));
    }

    return { sent: true };
  } catch (err) {
    // Never surfaces to the visitor. See the module header.
    log.warn({ err }, 'Owner alert threw');
    return { sent: false, reason: 'threw' };
  }
}

/**
 * Tell the owner the mailbox agent filed a new email enquiry. ALERT ONLY.
 *
 * The same email as a website enquiry, with a "Source: Email enquiry" row, and
 * nothing after it: no model call, no queued invite (A4, SA C-9, owner decision
 * OQ-14). The caller (`alertOwnerOfEmailEnquiry`) has already checked the
 * contact's ownership and claimed the one alert this person gets.
 *
 * Same contract as `notifyOwnerOfLead`: never throws, respects
 * `lead_alert_email_enabled`.
 */
export async function notifyOwnerOfEmailEnquiry(
  input: Omit<LeadAlertInput, 'kind' | 'channel'>
): Promise<LeadAlertResult> {
  return notifyOwnerOfLead({ ...input, kind: 'enquiry', channel: 'email' });
}

/**
 * Work out what to send, write it down, and queue it.
 *
 * The recommendation is computed NOW rather than at send time, because the
 * whole point of the delay is that the owner can see what is about to go out
 * while there is still time to change it. Deciding at send time would make the
 * window useless.
 *
 * Queued regardless of whether automatic sending is on. With it off the row is
 * skipped at dispatch with `autosend_off` — which costs one cheap read and
 * means the dashboard can still show what WOULD have been sent, and the owner
 * can send it with one click.
 */
async function queueLeadReply(
  input: LeadAlertInput,
  profile: { vertical?: string | null; sub_vertical?: string | null; user_code?: string | null } | null,
  locale: Locale
): Promise<void> {
  /*
   * Every exit below says why.
   *
   * These three returns were silent, and the failure they produce is invisible
   * from both ends: the owner has approved "reply to new enquiries", no reply
   * is ever queued, and the dashboard shows the enquiry waiting for a reply
   * with nothing to explain it. A lead arrived, the platform decided not to
   * answer, and said so to nobody.
   *
   * `info`, not `debug`: this is a lead going unanswered, which is the thing
   * the whole feature exists to prevent — it should be findable in production
   * logs without turning debug on after the fact.
   */
  const log = logger.child({ ownerId: input.ownerId, contactId: input.contactId });

  const bookingUrl = await resolveBookingUrl(input.ownerId, profile);
  if (!bookingUrl) {
    // Nothing bookable to point anyone at: no live page, no smart link.
    log.info('No auto-reply queued: this business has no bookable link yet');
    return;
  }

  const services = (await schedulingServiceRepository.listAll(input.ownerId, true)).data ?? [];
  const candidates = buildLeadReplyCandidates({ services, bookingUrl });
  if (candidates.length === 0) {
    log.info(
      { activeServices: services.length },
      'No auto-reply queued: no reply candidate could be built from the active services'
    );
    return;
  }

  // One group per enquiry, not per contact: one person can send several.
  const groupId = newBosGroupId();
  log.debug({ groupId }, 'Lead reply recommendation group');

  // One enquiry, one AI action and audit entry (Layer 3, FR-13). The trigger is
  // the outside visitor, so the actor is the platform; nothing about the visitor
  // is recorded.
  const recommendation = await runAiAction(
    { area: 'leads', actionType: 'lead_reply_recommendation', groupId, trigger: 'external', accountId: input.ownerId },
    async (h) => {
      const recommended = await recommendLeadReply(
        candidates,
        {
          message: input.message,
          serviceInterest: input.serviceInterest,
          businessType: profile?.sub_vertical || profile?.vertical,
          language: locale,
        },
        input.ownerId,
        groupId
      );
      if (!recommended) h.markFailed('generation_failed');
      return recommended;
    }
  );

  if (!recommendation) {
    log.info(
      { candidates: candidates.length },
      'No auto-reply queued: the model returned no recommendation'
    );
    return;
  }

  await leadResponseRepository.enqueue({
    userId: input.ownerId,
    contactId: input.contactId,
    kind: 'invite',
    /*
     * The delay comes from the registry, which is also what the advisor shows
     * the owner when it asks permission. Defined here as well, it would drift —
     * and the product would describe a window it does not honour.
     */
    dueAt: new Date(Date.now() + replyDelayMs()),
    serviceId: recommendation.candidate.serviceId ?? null,
    recommendation: {
      label: recommendation.candidate.label,
      kind: recommendation.candidate.kind,
      reason: recommendation.reason,
      /*
       * The sentence the CLIENT reads, carried to the send fifteen minutes
       * from now. It travels on the row rather than being written at send
       * time because it is part of the same judgement that chose the link:
       * one enquiry, one model call, one audit entry. Empty is normal and
       * means the invite reads exactly as it does today.
       */
      opening: recommendation.opening,
      source: recommendation.source,
      fallbackReason: recommendation.fallbackReason,
    },
  });
}

/**
 * How long the owner has to change or cancel before the reply goes.
 *
 * Read from the operational registry rather than restated, so the number the
 * advisor promises and the number the queue honours cannot disagree.
 */
function replyDelayMs(): number {
  const automation = automationById('reply_to_enquiries');
  return (automation?.delayHours ?? 0.25) * 60 * 60 * 1000;
}
