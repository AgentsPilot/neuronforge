/**
 * Sends the morning briefing to the businesses that asked for it.
 *
 * The hard part is not the email, it is "morning". One cron cannot fire at 7am
 * in every timezone, so it wakes hourly, and each run asks each opted-in
 * business what time it is where they are. Those inside their morning window
 * get a ledger row; UNIQUE(user_id, briefing_date) means the other twenty-three
 * wake-ups do nothing.
 *
 * Shape follows PaymentReminderService.processDueReminders — reap, enqueue,
 * claim, dispatch, mark terminal — per §8.1 of the event-driven migration plan.
 */

import { randomUUID } from 'crypto';
import { platformOrigin } from '@/lib/utils/origins';
import { supabaseServer } from '@/lib/supabaseServer';
import { createLogger } from '@/lib/logger';
import { dailyBriefingSendRepository } from '@/lib/repositories/DailyBriefingSendRepository';
import {
  businessDayFor,
  resolveBusinessTimezone,
  type BusinessDay,
} from '@/lib/business-os/businessDay';
import { buildBriefingFacts } from '@/lib/business-os/briefing/BriefingFactsService';
import { getBriefing } from '@/lib/business-os/briefing/BriefingStore';
import { briefingLines, type BriefingLanguage } from '@/lib/business-os/briefing/BriefingNarrator';
import { generateDailyBriefingEmail } from '@/lib/email/templates/daily-briefing';
import { resolveEmailBranding } from '@/lib/email/branding';
import { sendEmail } from '@/lib/notifications/emailTransport';
import { clientSendDecisionRepository } from '@/lib/repositories/ClientSendDecisionRepository';

const logger = createLogger({ service: 'DailyBriefingDispatchService' });

/**
 * A window, not an hour.
 *
 * Vercel crons drift and can be skipped entirely; an exact `hour === 7` test
 * silently loses a business its whole day. The unique constraint makes the
 * extra chances free — the second and third attempts find the row already
 * there and stop.
 */
const SEND_WINDOW_START = 7;
const SEND_WINDOW_END = 10;

/** Must exceed the cron route's maxDuration (60s) so a killed run is provably dead. */
const LEASE_SECONDS = 90;
const MAX_ATTEMPTS = 3;
const BATCH = 25;

export interface DispatchSummary {
  enqueued: number;
  sent: number;
  skipped: number;
  failed: number;
}

export async function processDueBriefings(now = new Date()): Promise<DispatchSummary> {
  const runnerId = randomUUID();
  const summary: DispatchSummary = { enqueued: 0, sent: 0, skipped: 0, failed: 0 };

  // 1. Recover anything a dead runner left claimed.
  const reaped = await dailyBriefingSendRepository.reapStale(LEASE_SECONDS, MAX_ATTEMPTS);
  if (reaped.data?.length) {
    logger.info({ count: reaped.data.length }, 'Reclaimed stale briefing sends');
  }

  // 2. Queue everyone whose local morning it is.
  summary.enqueued = await enqueueDueBusinesses(now);

  // 3. Take a batch and send.
  const claimed = await dailyBriefingSendRepository.claimDue(runnerId, BATCH);
  if (claimed.error || !claimed.data) return summary;

  for (const row of claimed.data) {
    try {
      /*
       * One business day per row, used for BOTH the check and the render.
       *
       * The claim has no date predicate, so a row left pending past the
       * business's midnight (a cron outage, a late retry) used to be rendered
       * with the NEXT day's content under the old date — and that day's own
       * row then sent as well. A row is sent only on its own date.
       *
       * The row's stored zone, not today's preference: `briefing_date` was
       * written in it, so a zone change mid-day cannot cause a false mismatch.
       * A future-dated row is closed the same way, which is fail-closed.
       *
       * If `markSkipped` fails the row stays `processing`; the reaper re-pends
       * it, this guard skips it again, and it dead-letters. It is never sent.
       */
      const day: BusinessDay = businessDayFor(now, row.timezone);
      if (row.briefing_date !== day.date) {
        await dailyBriefingSendRepository.markSkipped(row.id, 'stale_date');
        summary.skipped += 1;
        logger.warn(
          { rowId: row.id, userId: row.user_id, briefingDate: row.briefing_date, runDate: day.date },
          'Briefing row is not for the business day; closed without sending'
        );
        continue;
      }

      const outcome = await dispatchOne(row.user_id, day);

      if (outcome.sent) {
        await dailyBriefingSendRepository.markSent(row.id);
        summary.sent += 1;
      } else {
        await dailyBriefingSendRepository.markSkipped(row.id, outcome.reason);
        summary.skipped += 1;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.error({ err: error, userId: row.user_id }, 'Briefing send failed');

      /*
       * Left in `processing`, not marked failed. The reaper decides: back to
       * pending with backoff while attempts remain, dead-lettered after that.
       * Marking failed here would burn the day's only chance on one timeout.
       */
      if (row.attempts >= MAX_ATTEMPTS) {
        await dailyBriefingSendRepository.markFailed(row.id, message);
      }
      summary.failed += 1;
    }
  }

  return summary;
}

/* ------------------------------------------------------------------ queueing */

async function enqueueDueBusinesses(now: Date): Promise<number> {
  const { data, error } = await supabaseServer
    .from('business_profiles')
    .select('user_id')
    .eq('daily_briefing_email_enabled', true);

  if (error) {
    logger.error({ err: error }, 'Could not list businesses opted into the briefing');
    return 0;
  }

  const userIds = (data || []).map(row => row.user_id as string);
  if (userIds.length === 0) return 0;

  // One read for every subscriber's timezone rather than one per business.
  const { data: preferences } = await supabaseServer
    .from('user_preferences')
    .select('user_id, timezone')
    .in('user_id', userIds);

  const zoneByUser = new Map<string, string | null>(
    (preferences || []).map(row => [row.user_id as string, row.timezone as string | null])
  );

  let enqueued = 0;

  for (const userId of userIds) {
    const { timezone, source } = resolveBusinessTimezone({
      preferencesTimezone: zoneByUser.get(userId),
    });

    /*
     * No timezone means no morning. Defaulting to UTC would email a Los
     * Angeles business at midnight, which is worse than not emailing at all.
     * The switch on the briefing card is disabled for the same reason, so the
     * opt-in and this skip agree; a second, ungated switch in Settings used to
     * disagree with both and has been removed.
     */
    if (source === 'default') {
      logger.debug({ userId }, 'Skipping briefing: no timezone set');
      continue;
    }

    const day = businessDayFor(now, timezone);
    if (day.localHour < SEND_WINDOW_START || day.localHour > SEND_WINDOW_END) continue;

    const result = await dailyBriefingSendRepository.enqueue(userId, day.date, timezone);
    if (result.data) enqueued += 1;
  }

  return enqueued;
}

/* ---------------------------------------------------------------- dispatching */

interface DispatchOutcome {
  sent: boolean;
  reason: string;
}

/**
 * `day` is the one the caller already checked against the row's
 * `briefing_date`. It is taken rather than recomputed so the date that was
 * checked is, by construction, the date that is rendered.
 */
async function dispatchOne(userId: string, day: BusinessDay): Promise<DispatchOutcome> {
  const facts = await buildBriefingFacts(userId, day);

  /*
   * A quiet day is not emailed.
   *
   * "Nothing happened today" arriving every morning is the fastest route to an
   * unsubscribe, and it spends sending reputation that the booking
   * confirmations actually need. Terminal `skipped`, so the reaper leaves it.
   */
  if (facts.isQuiet) return { sent: false, reason: 'quiet_day' };

  const [profile, preferences, authUser] = await Promise.all([
    supabaseServer
      .from('business_profiles')
      /*
       * `business_profiles` has no `owner_name` and no `business_name`.
       *
       * Both were asked for here for as long as this file has existed, and
       * PostgREST rejects a whole select for one unknown column — so this read
       * has always returned nothing at all, taking `language` down with it and
       * quietly sending every briefing in English with no name on it. The
       * trading name is `company_name`; the owner's name is not on this table.
       */
      .select('language, company_name, vertical, sub_vertical')
      .eq('user_id', userId)
      .maybeSingle(),
    supabaseServer
      .from('user_preferences')
      .select('preferred_language')
      .eq('user_id', userId)
      .maybeSingle(),
    supabaseServer.auth.admin.getUserById(userId),
  ]);

  /*
   * The account's own address, not business_profiles.email — that column is the
   * PUBLIC address clients write to, and sending the owner's private briefing
   * there could put it in front of whoever staffs the inbox.
   */
  const ownerEmail = authUser.data?.user?.email;
  if (!ownerEmail) return { sent: false, reason: 'no_owner_email' };

  const language = normaliseLanguage(
    (preferences.data?.preferred_language as string | null) ??
      (profile.data?.language as string | null)
  );

  /*
   * The same business type the dashboard passes. Both callers must agree: the
   * type is part of the cache fingerprint, so a dispatcher that omitted it
   * would compute a different hash from the same facts, miss the row the
   * dashboard just wrote, and pay for a second narration of the same day.
   */
  const briefing = await getBriefing(userId, facts, language, 'scheduled', {
    vertical: profile.data?.vertical as string | null,
    subVertical: profile.data?.sub_vertical as string | null,
    name: profile.data?.company_name as string | null,
  });
  const lines = briefingLines(briefing.narrative);
  if (lines.length === 0) return { sent: false, reason: 'nothing_to_say' };

  const branding = await resolveEmailBranding(userId, language);
  const appUrl = platformOrigin();

  const { subject, html } = generateDailyBriefingEmail({
    lines,
    date: day.date,
    timezone: day.timezone,
    /*
     * From the auth account, since `business_profiles` carries no owner name.
     * The same source the dashboard greeting already falls back to, so the
     * email and the screen address the person by the same name.
     */
    ownerFirstName: (authUser.data?.user?.user_metadata?.full_name as string | undefined)?.split(' ')[0],
    dashboardUrl: `${appUrl}/business-os`,
    /*
     * The dashboard, where the briefing card carries the switch for this email.
     * The Settings row it used to point at is gone; that anchor now holds a
     * signpost, for briefings already delivered.
     */
    settingsUrl: `${appUrl}/business-os`,
    branding,
    locale: language,
  });

  const result = await sendEmail({
    kind: 'transactional',
    to: [ownerEmail],
    subject,
    html,
    // Presents the business as the sender rather than the platform.
    ownerUserId: userId,
    /*
     * The same page the footer's "Turn it off" link points at.
     *
     * This is recurring mail the owner switched on, so it earns the header —
     * unlike a booking confirmation, which a client cannot unsubscribe from.
     * Exchange quarantined this briefing as "High Confidence Phish" with all
     * three authentication checks passing, and an absent List-Unsubscribe is
     * one of the signals a filter reads as "not a sender who behaves properly".
     */
    unsubscribeUrl: `${appUrl}/business-os`,
  });

  /*
   * The result decides the outcome, not the fact that we reached this line.
   *
   * `sendEmail` never throws — it RETURNS `{ sent: false, error }` when no
   * transport delivered. So discarding it meant a failed briefing still logged
   * "sent", marked its queue row sent, and told nobody. The row's status was
   * evidence of an intention, not of a delivery.
   */
  if (!result.sent) {
    logger.error(
      { userId, date: day.date, error: result.error ?? result.blocked },
      'Morning briefing not sent'
    );
    return { sent: false, reason: result.error ?? 'send_failed' };
  }

  logger.info(
    { userId, date: day.date, lines: lines.length, provider: result.provider },
    'Morning briefing sent'
  );

  /*
   * THE BRIEFING HAS NAMED THE EXPIRED HELD MESSAGES (Learning Loop Phase A
   * slice 7, OQ-8): they leave the Needs-you card now. Only after the email
   * went, so a briefing that failed never hides them; at most a day either way
   * (the card stops reading them 24 hours after they expired). The repository
   * logs a failure once; the briefing's outcome does not change. The email has
   * already gone, so nothing here may throw: a throw would mark a sent
   * briefing failed and let it be sent again.
   */
  try {
    const expiredNamed = facts.outlook?.heldExpired?.decisionIds ?? [];
    if (expiredNamed.length > 0) {
      await clientSendDecisionRepository.markBriefed(userId, expiredNamed);
    }
  } catch (err) {
    logger.error({ err, userId, date: day.date }, 'Could not mark expired held sends as briefed');
  }

  return { sent: true, reason: 'sent' };
}

function normaliseLanguage(value: string | null | undefined): BriefingLanguage {
  const code = value?.toLowerCase().slice(0, 2);
  return code === 'he' || code === 'es' ? code : 'en';
}
