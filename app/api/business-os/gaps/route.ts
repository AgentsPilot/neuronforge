/**
 * What is stuck, and whose move it is.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * REPLACES /api/business-os/leads/incoming
 *
 * That route asked one question — who filled a form and got no reply — with its
 * own hand-written definition of "unanswered". The registry behind this asks
 * the same question about six different things and the briefing reads the same
 * definitions, so the card and the morning summary can no longer disagree about
 * what counts as outstanding.
 *
 * ONLY WHAT THE OWNER IS BLOCKING
 *
 * `blocksOn: 'owner'` is the filter. A quote sitting with a client who has not
 * answered is genuinely outstanding and genuinely NOT the owner's move, so it
 * belongs in the briefing and not on a card headed "needs you" — a list that
 * includes things you cannot do teaches people to stop reading the list.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE AUTOMATIONS COME BACK WITH THEM, FROM THE SAME PASS
 *
 * `GET /api/business-os/automations/operational` used to answer separately, and
 * it opened with `findGaps` of its own — because the advisor asks "three
 * invoices are past due, shall I chase them from now on?" and that sentence
 * needs the counts. The dashboard fired both requests at once, so the six gap
 * definitions and their eleven queries ran TWICE, concurrently, for the same
 * answer.
 *
 * The client could not do the join itself: `reply_to_enquiries` maps to an
 * owner-blocked gap, but `chase_invoices` and `chase_intake` map to
 * client-blocked ones, which `ownerGaps` deliberately strips out of the response
 * below. So the counts had to be taken here, off the unfiltered list, before
 * that filter is applied.
 *
 * The PUT stays where it was: deciding is a write about automations, not a read
 * about gaps.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { NextRequest, NextResponse } from 'next/server';
import { getUser } from '@/lib/auth';
import { createLogger } from '@/lib/logger';
import { supabaseServer } from '@/lib/supabaseServer';
import { findGaps, ownerGaps } from '@/lib/business-os/gaps/findGaps';
import { crmActivityRepository } from '@/lib/repositories/CRMActivityRepository';
import { INVOICE_CHASE_ACKNOWLEDGED } from '@/lib/business-os/activityText';
import { OPERATIONAL_AUTOMATIONS, offerIsEarned } from '@/lib/business-os/gaps/automations';
import { unmannedGapIds } from '@/lib/business-os/gaps/unmanned';
import { overdueMilestones } from '@/lib/payments/overdueMilestones';
import { businessProfileRepository } from '@/lib/repositories/BusinessProfileRepository';
import { applicableAutomations, automationEvidence } from '@/lib/business-os/gaps/automationApplies';
import { leadResponseRepository } from '@/lib/repositories/LeadResponseRepository';
import { loadHandlerFacts } from '@/lib/business-os/jobs/loadHandlerFacts';
import { jobHandlers, whoHandles } from '@/lib/business-os/jobs/whoHandles';
// Learning Loop Phase A slice 6 (A1): "Not now", the creating sender, and what was shown.
import { ownerReactionRepository } from '@/lib/repositories/OwnerReactionRepository';
import { userPreferencesRepository } from '@/lib/repositories/UserPreferencesRepository';
import { exposureDayFor, hideKey } from '@/lib/business-os/reactions/notNow';
import { createdBySenderFor } from '@/lib/business-os/gaps/reactionContext';
import { heldRecommendationType, needsYouRecommendationType, rowActionFor } from '@/lib/business-os/gaps/actions';

const logger = createLogger({ module: 'BusinessGapsAPI' });

/** Enough rows to act on; the rest live in the CRM. */
const NAMED_PER_GAP = 5;

/**
 * How many late invoices the card lists. All of them in practice: the
 * definition reads at most 50, so this only states that the card does not cut
 * the list short the way it does for every other gap.
 */
const LATE_INVOICES_LISTED = 50;

/**
 * What the platform has permission to do, and how many are waiting on each.
 *
 * `all` is the UNFILTERED gap list — two of the three automations clear a
 * client-blocked gap, which never reaches the owner-facing list.
 *
 * The approvals are read on their own and a failure is swallowed: Postgres
 * rejects an entire select for one unknown column, so folding these into a
 * wider profile read would take the advisor down everywhere the migration has
 * not run. Unreadable means "not approved", which fails towards NOT acting on
 * somebody's behalf.
 */
async function operationalAutomations(
  userId: string,
  all: Awaited<ReturnType<typeof findGaps>>,
  log: { warn: (ctx: Record<string, unknown>, msg: string) => void }
) {
  const wanted = [...OPERATIONAL_AUTOMATIONS.map(a => a.column), 'automations_declined'];

  /*
   * ONE COLUMN THAT DOES NOT EXIST YET MUST NOT SWITCH OFF EVERY AUTOMATION.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * WHAT HAPPENED. A `chase_quotes` automation was added to the registry and
   * merged with its migration. The migration had not been run on the database,
   * so `chase_quotes_enabled` did not exist — and PostgREST rejects the WHOLE
   * select for one unknown name. The read failed, the catch below reported
   * every automation as not approved, and an owner whose lead autosend, invoice
   * chasing, intake chasing and meeting reminders were all `true` in the
   * database opened My Advisor and found the lot switched off. Nothing warned
   * them, because from the card's side "not approved" is a normal state.
   *
   * The blast radius is the problem, not the missing column. Code reaching a
   * database that has not caught up is ordinary between a merge and a
   * migration; a registry entry being ahead of the schema should cost THAT
   * automation and nothing else.
   *
   * So a column PostgREST names as absent is dropped and the read retried.
   * Bounded by the number of columns asked for — each pass removes exactly one,
   * and the loop stops the moment a read succeeds or an error is about
   * something else. A dropped column is simply absent from `approvals`, which
   * reads as "never approved" for that one automation: the same answer as
   * before, now confined to the automation whose column is missing.
   * ───────────────────────────────────────────────────────────────────────────
   */
  let approvals: Record<string, unknown> = {};
  let remaining = [...wanted];
  const absent: string[] = [];

  try {
    for (let attempt = 0; attempt <= wanted.length && remaining.length > 0; attempt += 1) {
      const { data, error } = await supabaseServer
        .from('business_profiles')
        .select(remaining.join(', '))
        .eq('user_id', userId)
        .maybeSingle();

      if (!error) {
        approvals = (data ?? {}) as unknown as Record<string, unknown>;
        break;
      }

      /* PostgREST names one missing column at a time: "column
         business_profiles.chase_quotes_enabled does not exist". */
      const named = String(error.message ?? '').match(
        /column\s+\S*?\.?(\w+)\s+does not exist/i
      )?.[1];

      if (!named || !remaining.includes(named)) {
        log.warn({ err: error }, 'Automation permissions unreadable; reporting all as not approved');
        break;
      }

      absent.push(named);
      remaining = remaining.filter(column => column !== named);
    }

    if (absent.length > 0) {
      /* Loud, because this means a migration has not been run. The feature is
         degraded rather than broken, which is exactly the state nobody notices
         without being told. */
      log.warn(
        { absent, userId },
        'Automation columns missing from business_profiles; those automations report as not approved. A migration is probably pending.'
      );
    }
  } catch (err) {
    log.warn({ err }, 'Automation permissions unreadable; reporting all as not approved');
  }

  /*
   * Three states, not two.
   *
   * A boolean cannot tell "said no" from "never asked", so a decline is kept in
   * its own list. The advisor asks about anything in neither — approved ones are
   * a setting now, declined ones were answered.
   */
  const declined = new Set(
    Array.isArray(approvals.automations_declined)
      ? (approvals.automations_declined as string[])
      : []
  );

  /*
   * The reminder's settings, read SEPARATELY and allowed to fail.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * They were briefly folded into the select above, which is the mistake the
   * comment on that read exists to prevent: Postgres rejects an ENTIRE select
   * for one unknown column, so on a database where this migration has not run
   * the approvals came back empty and every automation on the card — including
   * the three that predate this one — reported itself as not approved. An owner
   * with all four running was asked to switch all four on.
   *
   * One extra round trip is the price of a card that cannot be taken down by a
   * column that is not there yet. Unreadable means the defaults, which are the
   * same defaults the migration writes.
   * ───────────────────────────────────────────────────────────────────────────
   */
  let reminderSettings = {
    hoursBefore: 24,
    notifyClient: true,
    notifyOwner: true,
    /*
     * The tightest change deadline across the business's bookable services.
     *
     * The card needs it to say what a lead time COSTS: the reminder invites the
     * client to reschedule, and the reschedule route refuses anything inside the
     * service's `min_notice_hours`. With the default 24 and the choices the card
     * offers ([1, 2, 3, 24, 48]) four of the five produce a link the client
     * cannot use — so the owner is choosing that blind.
     *
     * The SHORTEST, because the lead time is per business and the window is per
     * service: a practice with a 24-hour and a 48-hour service cannot satisfy
     * both with one number, and the warning should be the one that is true most
     * often. The send-time check in `sendMeetingReminder` still decides per
     * booking, correctly, whatever this says.
     */
    noticeHours: 24,
  };
  try {
    const { data, error } = await supabaseServer
      .from('business_profiles')
      .select('meeting_reminder_hours_before, meeting_reminder_notify_client, meeting_reminder_notify_owner')
      .eq('user_id', userId)
      .maybeSingle();

    if (error) throw error;
    const row = (data ?? {}) as Record<string, unknown>;

    /*
     * Its own read, like every other block here: one unknown column takes the
     * whole select down, and a missing notice window must not be able to make
     * the reminder settings report themselves as defaults.
     */
    let noticeHours = 24;
    const { data: services } = await supabaseServer
      .from('scheduling_services')
      .select('min_notice_hours')
      .eq('user_id', userId)
      .eq('is_active', true)
      .eq('status', 'active')
      .eq('is_scheduled', true);

    const windows = (services ?? [])
      .map(svc => Number((svc as { min_notice_hours?: number | null }).min_notice_hours ?? 24))
      .filter(n => Number.isFinite(n) && n >= 0);
    if (windows.length > 0) noticeHours = Math.min(...windows);

    reminderSettings = {
      hoursBefore: Number(row.meeting_reminder_hours_before ?? 24),
      notifyClient: row.meeting_reminder_notify_client !== false,
      notifyOwner: row.meeting_reminder_notify_owner !== false,
      noticeHours,
    };
  } catch (err) {
    log.warn({ err }, 'Meeting reminder settings unreadable; showing the defaults');
  }

  /*
   * The owner alert, read SEPARATELY for the same reason the reminder's settings
   * are: one unknown column takes the whole select down with it, and this must
   * not be able to make four automations report themselves unapproved.
   *
   * Unreadable means ON, matching `LeadAlertService`, which treats a switch it
   * cannot read as on because silence is this feature's failure mode. A card
   * that guessed OFF would invite an owner to enable something already running.
   */
  let alertOwner = true;
  try {
    const { data, error } = await supabaseServer
      .from('business_profiles')
      .select('lead_alert_email_enabled')
      .eq('user_id', userId)
      .maybeSingle();

    if (error) throw error;
    alertOwner = (data as { lead_alert_email_enabled?: boolean } | null)
      ?.lead_alert_email_enabled !== false;
  } catch (err) {
    log.warn({ err }, 'Owner alert switch unreadable; showing it as on');
  }

  /*
   * The invoice chaser's late-reminder days, so its card can state the
   * schedule rather than describe it (OQ-13 b, Learning Loop Phase A slice 2).
   *
   * Its own read, like the two above: one unknown column takes a select down.
   * Through the repository (CLAUDE.md rule 1), not the direct reads this
   * function already holds. `overdueMilestones` owns the default when the
   * column is empty. Unreadable means the card shows the hint alone, which
   * describes the schedule in words and claims no days it cannot know.
   */
  let chaseOverdueDays: number[] | undefined;
  const reminderDays = await businessProfileRepository.getOverdueReminderDays(userId);
  if (reminderDays.error) {
    log.warn({ err: reminderDays.error }, 'Invoice reminder days unreadable; the card shows the hint alone');
  } else {
    chaseOverdueDays = overdueMilestones(reminderDays.data);
  }

  const waitingByGap = new Map(all.map(gap => [gap.id, gap.count]));

  /*
   * Only what this business could use.
   *
   * "Remind clients about their form" was being offered to businesses with no
   * published form, where saying yes would have produced nothing — a request
   * for permission to do something that cannot happen. See `automationApplies`.
   */
  const applicable = await applicableAutomations(userId, OPERATIONAL_AUTOMATIONS);

  /*
   * And only what this owner has earned the offer of.
   *
   * `applicableAutomations` answers "could this business use it". This answers
   * "has this owner shown they do it by hand" — the gate `auto_complete_meetings`
   * carries, because saying yes to that one records an answer the platform
   * cannot verify on up to ninety days of past meetings. An automation already
   * switched ON is never hidden: it has to stay reachable to switch off.
   */
  const evidence = await automationEvidence(userId, applicable);
  const offered = applicable.filter(automation =>
    offerIsEarned(automation, {
      enabled: Boolean(approvals[automation.column]),
      evidence: evidence.get(automation.id) ?? 0,
    })
  );

  return offered.map(automation => ({
    id: automation.id,
    enabled: Boolean(approvals[automation.column]),
    declined: declined.has(automation.id),
    /* A switch that clears no gap (`gapId: null`) has nothing waiting. */
    waiting: automation.gapId === null ? 0 : waitingByGap.get(automation.gapId) ?? 0,
    labelKey: automation.labelKey,
    hintKey: automation.hintKey,
    /* The owner's own late-reminder days, for the invoice chaser only. */
    schedule:
      automation.id === 'chase_invoices' && chaseOverdueDays && chaseOverdueDays.length > 0
        ? { overdueDays: chaseOverdueDays }
        : undefined,
    /*
     * Present only for the automation that has settings. The card renders its
     * extra controls off the presence of this object, so the other three keep
     * their one-line shape.
     */
    settings: automation.id === 'remind_about_meeting' ? reminderSettings : undefined,
    /*
     * Driven off the registry rather than off the id, so declaring
     * `ownerAlertColumn` on the next automation is the whole change.
     */
    notifications: automation.ownerAlertColumn ? { alertOwner } : undefined,
  }));
}

export async function GET(request: NextRequest) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId });

  try {
    const user = await getUser();
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    /*
     * ───────────────────────────────────────────────────────────────────────
     * WHAT AN AGENT IS ALREADY DOING IS NOT THE OWNER'S ERRAND.
     *
     * This is the owner-facing read — the Needs-you cards and the advisor's
     * "three invoices are past due, shall I chase them?" — so it asks for
     * agent-covered items to be left out. Both audiences want the same answer:
     * a row telling somebody to chase an invoice a robot is chasing is noise,
     * and offering to switch a chaser ON for work already covered is the same
     * noise wearing a different hat.
     *
     * The automation SWEEP does not pass this and must never start:
     * `LeadResponseDispatchService` builds its queue from `findGaps`, so
     * hiding items there would starve the chaser of the work this flag claims
     * it is doing. See `hideWhatAgentsHandle`.
     * ───────────────────────────────────────────────────────────────────────
     */
    /*
     * ───────────────────────────────────────────────────────────────────────
     * WHO HANDLES EACH JOB, READ ONCE FOR THE WHOLE REQUEST (J-R4).
     *
     * The switches, the live agents and their stop rules, in one batched load.
     * `findGaps` takes its coverage from it, each late invoice's handler is
     * resolved from it below, and the advisor card receives every job's answer
     * from it (`handlers` in the payload), so the three cannot disagree.
     * Unreadable means `unknown`, and unknown means the owner sees the item.
     * ───────────────────────────────────────────────────────────────────────
     */
    const handlerFacts = await loadHandlerFacts(user.id);

    const all = await findGaps(user.id, {
      named: NAMED_PER_GAP,
      /* Every late invoice is listed, not the first few. See `LATE_INVOICES_LISTED`. */
      namedFor: { invoice_unpaid: LATE_INVOICES_LISTED },
      hideWhatAgentsHandle: true,
      handlerFacts,
    });
    const mine = ownerGaps(all);

    /*
     * Started here, awaited at the end, so its one profile read overlaps the
     * queued-replies read below rather than following it.
     */
    const automationsPromise = operationalAutomations(user.id, all, requestLogger);

    /*
     * What is already queued to go out on its own.
     *
     * Only enquiries have an automatic reply, so only their rows carry this —
     * and only while it is still PENDING, because a reply the runner has
     * claimed cannot be stopped and offering a Cancel button for it would
     * promise something the database refuses a second later.
     */
    const queuedFor = mine
      .filter(gap => gap.id === 'enquiry_unanswered' || gap.id === 'meeting_unmarked')
      .flatMap(gap => gap.items.map(item => item.contactId));

    const queued = await leadResponseRepository.listForContacts(user.id, queuedFor);
    const pendingByContact = new Map(
      queued
        .filter(row => row.kind === 'invite' && row.status === 'pending')
        .map(row => [row.contact_id, row])
    );

    /*
     * ───────────────────────────────────────────────────────────────────────
     * AND WHAT THE PLATFORM IS ABOUT TO DO WITHOUT BEING ASKED AGAIN.
     *
     * `auto_complete_meetings` marks a meeting completed twelve hours after it
     * was due. The unmarked gap claims the same meeting after two. So for ten
     * hours the card asked the owner to answer a question the platform was
     * about to answer for them, said nothing about it, and then the row
     * vanished when the automation ran.
     *
     * Nothing was broken. The row simply never mentioned it, and a task
     * disappearing with no explanation is how an owner stops trusting the list.
     *
     * KEYED BY BOOKING, not by contact. One client can have three unmarked
     * meetings and the queue carries one row per booking — keying this the way
     * the enquiry map above is keyed would put the wrong time on two of them.
     * That difference is why this is a second map rather than a widening of
     * the first.
     *
     * No button. The seven-day triage row already lets the owner correct an
     * auto-completed meeting, so a Cancel here would buy ten hours of
     * prevention on top of a week of cure. What was missing is the sentence.
     * ───────────────────────────────────────────────────────────────────────
     */
    const closingByBooking = new Map(
      queued
        .filter(row => row.kind === 'meeting_complete' && row.status === 'pending')
        .map(row => [row.entity_id, row])
    );

    /*
     * ───────────────────────────────────────────────────────────────────────
     * AN ENQUIRY THE CHASER HAS IN HAND IS NOT THE OWNER'S MOVE.
     *
     * `reply_to_enquiries` waits fifteen minutes before sending, so that an
     * owner who wants to answer personally can get in first. The row was shown
     * for that whole window carrying a `queued` block — "we will reply at
     * 14:32, cancel?" — which is an honest thing to say and still the wrong
     * thing to put on a card headed NEEDS YOU. Nothing is needed: the reply is
     * written, scheduled and about to go.
     *
     * So a queued enquiry leaves the card, and the COUNT with it. A number on
     * that card is a promise about how much is waiting on the owner, and
     * counting work the platform has already taken makes the promise false.
     *
     * SELF-CORRECTING, which is what makes this safe to hide. The map holds
     * only rows that are still `pending`: the moment a send fails, is claimed
     * and abandoned, or is cancelled, the row stops being pending and the
     * enquiry comes straight back onto the card. Hiding it is therefore "the
     * chaser has this", never "the chaser silently dropped this".
     *
     * ONLY ENQUIRIES. `meeting_unmarked` has an automation too, and it stays
     * visible on purpose — `auto_complete_meetings` can only ever answer
     * "held", which is a judgement about a room it was not in, so the owner
     * still wants the chance to say no-show. Its row carries `closingAt` as a
     * deadline rather than a reassurance, and that difference is the reason
     * these two are not treated alike.
     * ───────────────────────────────────────────────────────────────────────
     */
    /*
     * IS THE CHASER ON AT ALL — not merely "has it queued this one yet".
     *
     * `pendingByContact` only knows about enquiries the sweep has already
     * picked up, and `enqueueApprovedChases` runs on a cron every five
     * minutes. So for the first few minutes of an enquiry's life there is
     * nothing pending to recognise, and the card showed it to an owner whose
     * chaser was going to answer it without them — the exact nagging this
     * suppression exists to stop, during the one window where the enquiry is
     * newest and most tempting to act on.
     */
    const automations = await automationsPromise;
    /* From the resolver (J-R4): the lead chaser is the one able to act on this
       job. Unknown facts mean it is not, so the enquiry stays on the card. */
    const autoReplyOn =
      whoHandles('lead_enquiry', {}, handlerFacts).automatic.chaser === 'reply_to_enquiries';

    /*
     * ───────────────────────────────────────────────────────────────────────
     * A ROBOT THAT IS SWITCHED OFF IS NOT DOING THE WORK.
     *
     * `ownerGaps` filters on `blocksOn`, and four gaps are marked as blocking
     * on the CLIENT: an unpaid invoice, an unreturned form, a quote sitting
     * unanswered, a meeting coming up. The reasoning was sound — a list that
     * includes things you cannot do teaches people to stop reading it — and it
     * held because each of those four has a chaser that handles it.
     *
     * But the chaser is a SWITCH, and the filter never looked at it. Turn
     * `chase_invoices` off and nobody chases: not the platform, because it is
     * off, and not the owner, because the row was filtered out before it could
     * tell them. The work does not move and nothing says so. That is the worst
     * of the three possible states, and it was the one the owner chose by
     * hand.
     *
     * So visibility follows the automation rather than `blocksOn`: a
     * chaser-owned gap comes back to the card exactly when its chaser is not
     * going to deal with it. The actions are already built and correct —
     * `chase_payment`, `chase_intake`, `chase_quote` all have endpoints and
     * labels, and have been unreachable from this card since it shipped.
     *
     * Only gaps a chaser OWNS are eligible. One with no automation behind it
     * is client-blocked for its own reasons and stays where it is.
     * ───────────────────────────────────────────────────────────────────────
     */
    /* Computed in `unmannedGapIds` (moved there so it can be tested; it skips
       the switch-only entries with no gap, SA ruling W-Q2 / SR-8). */
    /*
     * ONE ANSWER TO "IS THE CHASER ON" (SA carry C4-3, Learning Loop Phase A 5a).
     *
     * `unmanned` and `autoReplyOn` now read the same facts the resolver and the
     * send gate read (`getChaserSwitches`, the column). Applicability is decided
     * once, by the list `operationalAutomations` already built: an automation
     * this business is not offered is absent from it, so it counts as off here,
     * exactly as before. A switch whose column is on for an automation not
     * offered sends nothing anyway: every sender re-asks `automationApplies` at
     * dispatch. `operationalAutomations` keeps its own read only for the team
     * card's payload (its declined state and per-column retry).
     */
    const automationAnswers =
      handlerFacts.readState === 'ok'
        ? automations.map(automation => ({
            id: automation.id,
            enabled: (handlerFacts.chasersOn as readonly string[]).includes(automation.id),
          }))
        : automations;
    const unmanned = unmannedGapIds(OPERATIONAL_AUTOMATIONS, automationAnswers);
    /* When the resolver could not read who handles what, no chaser is assumed
       to be on, so every chaser-owned gap comes back to the owner (J-R5:
       display fails open). Otherwise the owner's own answers, as before. */
    if (handlerFacts.readState !== 'ok') {
      for (const gapId of unmannedGapIds(OPERATIONAL_AUTOMATIONS, [])) unmanned.add(gapId);
    }

    /*
     * AND THE ONES THE CHASER HAS FINISHED WITH.
     *
     * A switch that is ON is not the same as work still happening. A chaser
     * runs a finite schedule — the owner's three days past due — and then it
     * is done; the invoice is no less unpaid for that, it simply has nobody
     * left working it.
     *
     * So an item carrying `chaserDone` comes back even under a live chaser,
     * and only that item does: its neighbours on the same invoice list may
     * still have reminders queued, and those stay with the robot. The gap is
     * rebuilt around the subset rather than admitted whole.
     */
    const spent = all
      .filter(gap => gap.id !== 'invoice_unpaid')
      .filter(gap => gap.blocksOn !== 'owner' && Boolean(gap.action))
      .map(gap => ({ ...gap, items: gap.items.filter(item => item.chaserDone) }))
      .filter(gap => gap.items.length > 0 && !unmanned.has(gap.id));

    const abandoned = all.filter(
      gap =>
        gap.id !== 'invoice_unpaid' &&
        gap.blocksOn !== 'owner' &&
        unmanned.has(gap.id) &&
        gap.items.length > 0 &&
        /*
         * A ROW WITH NO BUTTON IS NOT A TASK.
         *
         * `meeting_upcoming` has no action — it is a heads-up the reminder
         * robot acts on, not something the owner does — and no sentence or
         * label of its own either, because nothing has ever rendered it. Let
         * it through and the card draws a raw translation key with nothing to
         * press beside it.
         *
         * Tested on the gap rather than listed by id, so any future
         * notification-shaped gap is excluded for the same reason without
         * anyone having to remember this.
         */
        Boolean(gap.action)
    );

    if (abandoned.length > 0) {
      requestLogger.info(
        { gaps: abandoned.map(gap => gap.id) },
        'Chaser is off, so its gap goes to the owner'
      );
    }

    if (spent.length > 0) {
      requestLogger.info(
        { gaps: spent.map(gap => ({ id: gap.id, items: gap.items.length })) },
        'Chaser has finished with these, so they go to the owner'
      );
    }

    /*
     * ───────────────────────────────────────────────────────────────────────
     * EVERY LATE INVOICE, CHASER OR NOT.
     *
     * Unpaid invoices used to follow the rule above: hidden while the chaser
     * or an agent was working them, back once it was off or finished. The
     * owner asked to see every late invoice regardless, with the ones the
     * platform is still chasing SAYING so, so that nothing owed is out of
     * sight and nothing being handled reads as a task.
     *
     * So the gap is always shown, whole. `handledBy` marks the rows someone
     * is working, and the card draws them as handled. A chaser that is
     * switched off is not working anything, whatever its queue says, so its
     * claim is dropped here and those rows read as the owner's.
     * ───────────────────────────────────────────────────────────────────────
     */
    const invoiceGap = all.find(gap => gap.id === 'invoice_unpaid');
    /*
     * EACH ROW'S HANDLER FROM THE RESOLVER (J-R4, Learning Loop Phase A
     * slice 4). The gap's own `handledBy` is the input: it says which sender
     * still has work on this invoice (queued reminders, the milestone
     * schedule, the agent's window). The resolver says whether that sender
     * can act: a chaser switched off cannot (as before), and an agent installed
     * while `chase_invoices` is off cannot either, because `sendInvoiceChase`
     * refuses (SA carry S2-D9). Either way the row reads as the owner's.
     */
    const invoiceItems = (invoiceGap?.items ?? []).map(item => {
      /* `entityId`: an invoice whose chase is held for the owner's OK is hers (slice 7). */
      const who = whoHandles(
        'invoice_chase',
        { claim: item.handledBy ?? null, ...(item.entityId ? { entityId: item.entityId } : {}) },
        handlerFacts
      );
      const handledBy = who.handler === 'chaser' || who.handler === 'agent' ? who.handler : undefined;
      return handledBy === item.handledBy ? item : { ...item, handledBy };
    });

    /*
     * "UNDERSTOOD", READ BACK — AND ONLY WHILE SOMEONE IS STILL CHASING.
     *
     * The owner can mark a platform-chased row as seen (`gaps/acknowledge`).
     * That hides it here for as long as `handledBy` holds. Once the chaser and
     * the agent are both done the row has no `handledBy`, the acknowledgement
     * no longer applies, and it comes back: money nothing is chasing is never
     * hidden. Unreadable reads as "none acknowledged", so a failed read shows
     * rows rather than hiding them.
     *
     * Applied here, to the card's copy only. The gap itself is what the
     * chasing agent queues from, and must keep every row.
     */
    const { data: acknowledged } = await crmActivityRepository.findEntitiesWithActivity(
      user.id,
      INVOICE_CHASE_ACKNOWLEDGED,
      invoiceItems
        .filter(item => item.handledBy && item.entityId)
        .map(item => item.entityId as string)
    );
    const shownInvoices = invoiceItems.filter(
      item => !(item.handledBy && item.entityId && acknowledged?.has(item.entityId))
    );

    const lateInvoices = invoiceGap && shownInvoices.length > 0
      ? [
          {
            ...invoiceGap,
            /* The count follows the rows: every late invoice is named here,
               so the rows ARE the count. */
            count: shownInvoices.length,
            items: [
              ...shownInvoices.filter(item => !item.handledBy),
              ...shownInvoices.filter(item => item.handledBy),
            ],
          },
        ]
      : [];

    const listed = [...mine, ...abandoned, ...spent, ...lateInvoices].map(gap => {
      if (gap.id !== 'enquiry_unanswered') return gap;

      /*
       * Long enough to cover the cron's own interval (5 min) plus the reply's
       * deliberate delay (15 min), with room for a late run. Past it, an
       * enquiry still sitting here means the chaser did NOT deal with it —
       * and that is the moment the owner most needs to be told, so the row
       * comes back rather than being hidden for ever on the strength of a
       * setting.
       */
      const GRACE_MS = 30 * 60 * 1000;
      const now = Date.now();

      const items = gap.items.filter(item => {
        if (pendingByContact.has(item.contactId)) return false;
        if (!autoReplyOn) return true;
        /* A row with its own job asks the resolver about THAT job. An email
           enquiry (`email_enquiry`, OQ-14) has no automatic sender, so it is
           never hidden behind the lead chaser's grace window: nobody but the
           owner will answer it (Learning Loop Phase A 5a-X). */
        if (item.jobId && item.jobId !== 'lead_enquiry' && whoHandles(item.jobId, {}, handlerFacts).handler === 'owner') {
          return true;
        }

        const age = now - new Date(item.since).getTime();
        return !(Number.isFinite(age) && age >= 0 && age < GRACE_MS);
      });
      const removed = gap.items.length - items.length;

      /*
       * The count follows the rows it describes.
       *
       * Only as exact as it can be: `findGaps` names at most `NAMED_PER_GAP`,
       * and the queue was read for those contacts alone — so an enquiry beyond
       * the fifth could be queued and still counted. The error is therefore
       * always UPWARD, which is the safe direction: the card may say one more
       * is waiting than truly is, and will never say one fewer and hide work.
       */
      return { ...gap, items, count: Math.max(items.length, gap.count - removed) };
    })
      /*
       * A gap with a count and no rows is worse than no gap: the card shows a
       * number with nothing under it and no way to reach what it refers to. If
       * every enquiry we could name is in the chaser's hands, the card has
       * nothing to say.
       */
      .filter(gap => gap.items.length > 0);

    /*
     * ───────────────────────────────────────────────────────────────────────
     * "NOT NOW" (Learning Loop Phase A slice 6, A1-R7, SA ruling R-6).
     *
     * A row the owner put away is left out until the start of her next
     * business day (24 hours when no timezone was set), then comes back on its
     * own. This is the ONLY way reactions touch this list: Needs-you is never
     * re-ranked or hidden by reaction stats (R-6 scope; `coverage.ts`, never
     * hide work). The count follows the rows, as for queued enquiries above.
     *
     * Fails OPEN: an unreadable hide list shows every row (one error line),
     * because a lost "Not now" costs a glance and a lost row costs work.
     * ───────────────────────────────────────────────────────────────────────
     */
    const shownAt = new Date();
    const [hides, ownerZone] = await Promise.all([
      ownerReactionRepository.listActiveHides(user.id, shownAt),
      userPreferencesRepository.findTimezone(user.id),
    ]);
    if (hides.error) {
      requestLogger.error({ err: hides.error, userId: user.id }, 'Could not read Not now answers; showing every row');
    }
    const hiddenKeys = new Set((hides.data ?? []).map(row => hideKey(row.gap_id, row.contact_id, row.entity_id)));
    const visible =
      hiddenKeys.size === 0
        ? listed
        : listed
            .map(gap => {
              const items = gap.items.filter(item => !hiddenKeys.has(hideKey(gap.id, item.contactId, item.entityId)));
              const removed = gap.items.length - items.length;
              return removed === 0 ? gap : { ...gap, items, count: Math.max(items.length, gap.count - removed) };
            })
            .filter(gap => gap.items.length > 0);

    /*
     * ───────────────────────────────────────────────────────────────────────
     * THE CLIENT'S EMAIL, ON EVERY CARD, FROM ONE QUERY.
     *
     * Reported from a live account: the email shows on a refund and nowhere
     * else. Exactly right — ONE of the twenty definitions looks it up
     * (`refund_requested`, which needed it for its reply box), so every other
     * card drew a header with the name and an empty space beside it. Two cards
     * about the same person did not look like the same card.
     *
     * Resolved HERE rather than in each `find()`: it is one lookup for the
     * whole response instead of twenty, it cannot drift between types, and a
     * gap type added later gets the header right without knowing to ask.
     *
     * `item.contactEmail` still wins where a definition already resolved it:
     * `refund_requested` reads the same table and there is no reason to make
     * its value worse, and a future type may legitimately know a better
     * address than the contact record (the one a thread actually came from).
     * ───────────────────────────────────────────────────────────────────────
     */
    const emailFor = new Map<string, string>();
    /* The client history the card shows in its footer, for EVERY gap rather
       than refunds alone — same reasoning as the email above. */
    const sinceFor = new Map<string, string>();
    const bookingsFor = new Map<string, number>();
    const everyContact = Array.from(
      new Set(
        visible.flatMap(gap => gap.items.map(item => item.contactId).filter(Boolean))
      )
    ) as string[];
    if (everyContact.length > 0) {
      /* Chunked for the same reason every other `.in()` here is: a busy
         account's Needs-you card can name more contacts than one URL holds. */
      for (let i = 0; i < everyContact.length; i += 100) {
        const { data: people } = await supabaseServer
          .from('crm_contacts')
          /* `created_at` is "client since". One column on a read already being
             made, rather than a query of its own. */
          .select('id, email, created_at')
          /* CLAUDE.md rule 4 — this is a service-role client. `user.id`, which
             is what this handler calls it; `userId` is the PARAMETER name the
             helpers above take, and writing it here threw a ReferenceError on
             every request to this route. */
          .eq('user_id', user.id)
          .in('id', everyContact.slice(i, i + 100));
        for (const person of people || []) {
          const email = typeof person.email === 'string' ? person.email.trim() : '';
          if (email) emailFor.set(person.id as string, email);
          if (person.created_at) sinceFor.set(person.id as string, String(person.created_at));
        }
      }

      /*
       * HOW MANY TIMES THEY HAVE BOOKED, which is the other half of the
       * footer. Counted the way `refund_requested` counts it, so one client
       * does not read as two different clients on two different cards.
       *
       * Fails soft: an unreadable count costs the footer a phrase, never the
       * card. Wrapped on its own so a failure here cannot take the emails
       * down with it.
       */
      try {
        const { data: theirBookings } = await supabaseServer
          .from('scheduling_bookings')
          .select('contact_id')
          .eq('user_id', user.id)
          .in('contact_id', everyContact);
        for (const row of theirBookings || []) {
          const cid = row.contact_id as string | null;
          if (!cid) continue;
          bookingsFor.set(cid, (bookingsFor.get(cid) ?? 0) + 1);
        }
      } catch {
        /* Left empty on purpose — see above. */
      }
    }

    const gaps = visible.map(gap => ({
      id: gap.id,
      action: gap.action,
      count: gap.count,
      items: gap.items.map(item => {
        /*
         * An OLD booking-keyed completion answers only the booking's earliest
         * started unanswered meeting (`legacyCompletionTarget`), so its closing
         * time belongs on that one row, not on every session row of the
         * booking (SA nit, ClickUp 1gaepaw0wjg). Rows without a meeting are
         * the booking itself and keep it.
         */
        const earliestOfBooking =
          !item.meetingId ||
          !gap.items.some(
            other =>
              other !== item &&
              other.entityId === item.entityId &&
              Boolean(other.meetingId) &&
              Date.parse(other.since) < Date.parse(item.since)
          );
        const pending = pendingByContact.get(item.contactId);
        const recommendation = (pending?.recommendation ?? null) as
          | { label?: string; reason?: string; source?: string }
          | null;

        return {
          contactId: item.contactId,
          name: item.name,
          note: item.note ?? null,
          /*
           * A note that is a KEY, resolved in the reader's language by the
           * card. Named here because this list is written out field by field,
           * and an unnamed field is dropped in silence — which is exactly what
           * happened to this one and to `requestId` below: the reason vanished
           * from the card and the decline button never rendered.
           */
          noteKey: item.noteKey ?? null,
          /* Who is still working this row, so the card can say "handled".
             Named here or it is dropped in silence, like every field here. */
          handledBy: item.handledBy ?? null,
          /*
           * What is wrong with this client, as keys and counts. Named here for
           * the reason this list keeps repeating: an unnamed field is dropped
           * in silence, and without it `client_needs_a_word` would render a
           * name with no reason under it — the one row that must never do
           * that, because it is the only one making a claim about a person.
           */
          concerns: item.concerns ?? null,
          /* Named for the same reason as everything else here. */
          score: item.score ?? null,
          band: item.band ?? null,
          /* The refund request this row is about, so declining can settle it.
             Kept apart from `entityId`, which the refund dialog opens ON. */
          requestId: item.requestId ?? null,
          /* What the refund agent concluded. Named here for the same reason as
             everything else in this list: an unnamed field is dropped. */
          refundRecommendation: item.refundRecommendation ?? null,
          refundRecommendedAmount: item.refundRecommendedAmount ?? null,
          refundReasoning: item.refundReasoning ?? null,
          /* The drafted reply. Named here or it is dropped in silence, which
             is what kept the reply box empty under a finished recommendation. */
          refundClientDraft: item.refundClientDraft ?? null,
          /* What the business's own diary says happened, and when — so the
             owner can answer without going to look for the booking. Named
             here because an unnamed field is dropped in silence. */
          bookingOutcomeKey: item.bookingOutcomeKey ?? null,
          bookingWhen: item.bookingWhen ?? null,
          bookingContradicts: item.bookingContradicts ?? null,
          /* What the one-click button is allowed to be. Named here, like
             everything else in this list, or it is dropped in silence. */
          refundableAmount: item.refundableAmount ?? null,
          refundViaProcessor: item.refundViaProcessor ?? null,
          refundPaymentsCount: item.refundPaymentsCount ?? null,
          /* The payment the client named. Listed explicitly like every other
             field here: this serializer is a whitelist, so a field added to
             the gap and not to this list never reaches the card. */
          refundChosenTransactionId: item.refundChosenTransactionId ?? null,
          refundChosenInvoice: item.refundChosenInvoice ?? null,
          refundChosenAmount: item.refundChosenAmount ?? null,
          refundChosenPaidAt: item.refundChosenPaidAt ?? null,
          refundChosenMethod: item.refundChosenMethod ?? null,
          /* The booking a refund is about, and who is asking. Named here one
             by one like everything else in this list — an unnamed field is
             dropped in silence, which is how the drafted reply reached the
             card as an empty box. */
          paidAmount: item.paidAmount ?? null,
          paidAt: item.paidAt ?? null,
          paidMethod: item.paidMethod ?? null,
          /* The mail a refund came in, where it came in one. Named here like
             everything else in this list, or it is dropped in silence. */
          sourceThreadId: item.sourceThreadId ?? null,
          sourceThreadProvider: item.sourceThreadProvider ?? null,
          bookedAt: item.bookedAt ?? null,
          serviceMinutes: item.serviceMinutes ?? null,
          servicePrice: item.servicePrice ?? null,
          /* The definition's own value first, then the one query above. See
             `emailFor`: without the fallback this was refunds only. */
          contactEmail: item.contactEmail ?? emailFor.get(item.contactId) ?? null,
          /* The definition's own value first, then the shared lookup above —
             the same precedence as `contactEmail`. */
          clientSince: item.clientSince ?? sinceFor.get(item.contactId) ?? null,
          refundsBefore: item.refundsBefore ?? null,
          bookingsWithYou: item.bookingsWithYou ?? bookingsFor.get(item.contactId) ?? null,
          /* The subject of the message that started this row, on the mail gaps.
             Named here because this list is written out field by field — see the
             note below, which this field is the second instance of. */
          subject: item.subject ?? null,
          /* The client's own words. Named here for the same reason. */
          quote: item.quote ?? null,
          /* The conversation to open, and to answer inside. Same reason. */
          threadId: item.threadId ?? null,
          /* The agent's proposed reply, and the draft it became. */
          draftBody: item.draftBody ?? null,
          draftId: item.draftId ?? null,
          /*
           * Whether the agent ANSWERED (wrote the draft) or handed it over.
           * Missing from this list, so every drafted reply read "The agent
           * could not answer this one" and the owner had no sign a draft was
           * waiting (ClickUp 1gaepaw148e).
           */
          agentDrafted: item.agentDrafted ?? null,
          /* The client's whole message, and when the agent acted on it.
             Same reason: a field left off this list never reaches the card. */
          clientMessage: item.clientMessage ?? null,
          agentActedAt: item.agentActedAt ?? null,
          /* When they were last answered from the card. */
          answeredAt: item.answeredAt ?? null,
          /* How many conversations this person has open, when more than one. */
          openThreads: item.openThreads ?? null,
          /*
           * WHETHER THE PLATFORM HAS ALREADY RUN OUT OF MOVES ON THIS ONE.
           *
           * Computed in `find()` and used right here in this route — see the
           * chaser filter above — but never passed on, so the card could not
           * say it. An invoice the chaser has finished with and one it is
           * still working read identically to the owner, which is the one
           * thing they need to tell apart before chasing it themselves.
           */
          chaserDone: item.chaserDone ?? null,
          agentStoppedAfterDays: item.agentStoppedAfterDays ?? null,
          overdueDays: item.overdueDays ?? null,
          /* The invoice, in enough detail to decide without opening it. See
             `GapItem.invoiceNumber`. */
          invoiceNumber: item.invoiceNumber ?? null,
          raisedAt: item.raisedAt ?? null,
          paymentTerms: item.paymentTerms ?? null,
          remindersSent: item.remindersSent ?? null,
          ownerReminders: item.ownerReminders ?? null,
          lastOwnerReminderAt: item.lastOwnerReminderAt ?? null,
          reminderDates: item.reminderDates ?? null,
          nextReminderAt: item.nextReminderAt ?? null,
          chaseDays: item.chaseDays ?? null,
          offerAgent: item.offerAgent ?? null,
          since: item.since,
          entityId: item.entityId ?? null,
          /* Who put this row on the list (A1-R6), echoed back on a press so the
             reaction carries it. A label, never an authorisation input. */
          createdBy: createdBySenderFor(gap.id, item),
          /* A held send (slice 7): the decision's own facts, so the card can
             offer Send, Edit and send, Don't send, or show it expired. Named
             here for the reason below: this list is field by field. */
          held: item.held ?? null,
          /*
           * The booking the row's button opens, where that is not `entityId`.
           *
           * This list is written out field by field rather than spread, which
           * is deliberate — the card should only receive what it needs — but it
           * does mean a new field is dropped in silence unless it is named
           * here. `bill_stage` is the one gap that needs it: its `entityId` is
           * a payment stage, and the card was passing that to `&booking=`.
           */
          bookingId: item.bookingId ?? null,
          /* The one meeting a row is about, where one booking is several rows:
             the card's row key and its "Open the booking" read it. Named here
             for the reason above: this list is field by field. */
          meetingId: item.meetingId ?? null,
          /* Whether the card may host the booking-level meeting buttons on
             this row (SA B1). Named for the same reason as the rest. */
          answersThroughBooking: item.answersThroughBooking ?? null,
          /*
           * Which session of a package, so two rows about one job can be told
           * apart. Named here for the reason the comment above gives: this list
           * is field by field, and a new one is dropped in silence otherwise.
           */
          sessionNumber: item.sessionNumber ?? null,
          /* Whether a clock, rather than a person, said this hour happened.
             Decides whether the row explains itself and whether its button
             charges or confirms. Named here for the reason above: this list is
             field by field, so a new one is dropped in silence. */
          autoHeld: item.autoHeld ?? false,
          /* Which channel brought the lead. Named here for the reason above:
             this list is field by field, so a new one is dropped in silence. */
          via: item.via ?? null,
          viaProvider: item.viaProvider ?? null,
          /*
           * What is held on it, where money is involved.
           *
           * The card needs this to decide which button a row gets: a cancelled
           * booking with money on it is a refund, and the same gap with nothing
           * paid is a freed hour to refill. One gap, two moves, and the amount
           * is what tells them apart.
           */
          /* The one-clause story behind the row, as a key the card translates. */
          contextKey: item.contextKey ?? null,
          value: item.value ?? null,
          currency: item.currency ?? null,
          /*
           * A plan still charging this client. Carried through because it is
           * the row's whole urgency: the appointment is off and the card is
           * debited again next period until the owner decides otherwise.
           */
          planLive: item.planLive ?? false,
          queued: pending
            ? {
                label: recommendation?.label ?? null,
                chosenBy: recommendation?.source ?? null,
                dueAt: pending.next_attempt_at,
              }
            : null,
          /*
           * When the platform will answer this one itself, if the owner does
           * not. A time and nothing else: no label, no buttons, nothing to
           * press. See the note where `closingByBooking` is built.
           */
          /* Keyed by MEETING for completions queued since they became
             per-meeting, by booking for older rows (ClickUp 1gaepaw0wjg). */
          closingAt:
            (item.meetingId ? closingByBooking.get(item.meetingId)?.next_attempt_at : undefined) ??
            (item.entityId && earliestOfBooking
              ? closingByBooking.get(item.entityId)?.next_attempt_at ?? null
              : null),
          /*
           * When THIS one's moment is: a quote's `valid_until`, an
           * appointment's start.
           *
           * Computed by the gaps for as long as they have existed and dropped
           * here, so the card could say "9 days since you sent it" and never
           * "open until the 14th" — the half that decides what to do first.
           * `mostUrgent` ranks on it.
           */
          eventAt: item.eventAt ?? null,
          /*
           * PASS 2: what each card states about a row, read after `find()`
           * decided the row exists. Named one by one for the reason this list
           * keeps giving: it is a whitelist, and an unnamed field is dropped in
           * silence. Every one is null where it could not be read.
           */
          staleFrom: item.staleFrom ?? null,
          paidCurrency: item.paidCurrency ?? null,
          clientPaidTotal: item.clientPaidTotal ?? null,
          clientPaidCurrency: item.clientPaidCurrency ?? null,
          clientPaidJobs: item.clientPaidJobs ?? null,
          lastPaymentAmount: item.lastPaymentAmount ?? null,
          lastPaymentAt: item.lastPaymentAt ?? null,
          lastPaymentCurrency: item.lastPaymentCurrency ?? null,
          workDoneAt: item.workDoneAt ?? null,
          heldAt: item.heldAt ?? null,
          validUntil: item.validUntil ?? null,
          viewedAt: item.viewedAt ?? null,
          sentAt: item.sentAt ?? null,
          chaseDates: item.chaseDates ?? null,
          extendedFrom: item.extendedFrom ?? null,
          lastQuoteStatus: item.lastQuoteStatus ?? null,
          lastQuoteTotal: item.lastQuoteTotal ?? null,
          lastQuoteCurrency: item.lastQuoteCurrency ?? null,
          lastQuoteAt: item.lastQuoteAt ?? null,
          reminderDayBeforeSent: item.reminderDayBeforeSent ?? null,
          reminderHoursBeforeSent: item.reminderHoursBeforeSent ?? null,
          intakeSentAt: item.intakeSentAt ?? null,
          intakeRemindedAt: item.intakeRemindedAt ?? null,
          intakeReturnedAt: item.intakeReturnedAt ?? null,
          refundedAmount: item.refundedAmount ?? null,
          refundedAt: item.refundedAt ?? null,
          refundReasonKey: item.refundReasonKey ?? null,
          cancelReasonKey: item.cancelReasonKey ?? null,
          cancelNote: item.cancelNote ?? null,
          heldFirst: item.heldFirst ?? null,
          waitingOn: item.waitingOn ?? null,
          invoiceRaised: item.invoiceRaised ?? null,
          invoiceStatus: item.invoiceStatus ?? null,
          planTotal: item.planTotal ?? null,
          planStages: item.planStages ?? null,
          stageNumber: item.stageNumber ?? null,
          priorStages: item.priorStages ?? null,
          cardOnFile: item.cardOnFile ?? null,
          openMoney: item.openMoney ?? null,
          openMoneyCurrency: item.openMoneyCurrency ?? null,
          openInvoiceNumber: item.openInvoiceNumber ?? null,
          openInvoiceDueDate: item.openInvoiceDueDate ?? null,
          serviceInterest: item.serviceInterest ?? null,
          enquiryMessage: item.enquiryMessage ?? null,
          clientRefunds: item.clientRefunds ?? null,
          clientCancellations: item.clientCancellations ?? null,
          lastCancellationAt: item.lastCancellationAt ?? null,
          clientUpcoming: item.clientUpcoming ?? null,
          upcomingDates: item.upcomingDates ?? null,
        };
      }),
    }));

    /*
     * WHAT WAS SHOWN TODAY (SA ruling W-Q10): the denominator of every Needs-you
     * rate Phase B will read. One batched insert, one row per (gap, item,
     * business-local day), duplicates skipped by the database, so a reload
     * writes nothing new. Rows hidden by "Not now" are already out of `gaps`.
     * Awaited (SR-4) after the payload is built; its failure is one error line
     * from the repository and never fails this read.
     */
    /*
     * Built inside a try (SA CR6-1): the shown-rows record is a learning write,
     * and a fault in building it must never cost the owner her list. One error
     * line, then the payload goes out as it would have.
     */
    try {
      await ownerReactionRepository.recordExposures(
        user.id,
        exposureDayFor(shownAt, ownerZone.data ?? null),
        gaps.flatMap(gap =>
          gap.items.map(item => {
            /*
             * The row's OWN action, by the same rule the card presses with
             * (`rowActionFor`), so this exposure and every reaction to the row
             * carry one type (A1-R2): a cancelled booking holding no money is
             * `send_booking_link`, not the gap's `refund`.
             */
            const rowAction = rowActionFor(gap.id, gap.action, { value: item.value, planLive: item.planLive });
            const typed = needsYouRecommendationType(gap.id, rowAction ?? undefined);
            /* A held send is typed `<job>:<sender>` (A1-R2), the same as the
               owner's answer to it and its expiry (slice 7). */
            const held = item.held;
            return {
              gapId: gap.id,
              recommendationType: held ? heldRecommendationType(held.jobId, held.sender) : typed.recommendationType,
              jobId: held ? held.jobId : typed.jobId === 'none' ? null : typed.jobId,
              actionId: rowAction ?? null,
              entityType: item.entityId ? 'needs_you_item' : 'contact',
              entityId: item.entityId ?? item.contactId,
              contactId: item.contactId,
              createdBySender: item.createdBy,
            };
          })
        )
      );
    } catch (err) {
      requestLogger.error({ err, userId: user.id }, 'Could not record which Needs-you rows were shown');
    }

    /*
     * Every job's answer, for the advisor card (J-R6): it offers no send where
     * a chaser or an agent owns the job, and names who does. From the same
     * facts as the rows above, so the two cards cannot disagree.
     */
    return NextResponse.json({ success: true, gaps, automations, handlers: jobHandlers(handlerFacts) });
  } catch (error) {
    requestLogger.error({ err: error }, 'Failed to read business gaps');
    return NextResponse.json(
      { success: false, error: 'Failed to load what needs you' },
      { status: 500 }
    );
  }
}
