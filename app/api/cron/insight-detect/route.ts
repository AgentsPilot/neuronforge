/**
 * Insight Detection Cron Job
 *
 * Runs every detector for every active user, correlates what they return,
 * prioritises it, and stores the top insights plus a health summary.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * DAILY, AT 03:30 — AND WHY IT IS NOT EVERY 15 MINUTES
 *
 * It was `*​/15`: 96 runs a day, 31 detectors per user per run, roughly 64
 * database queries each. At a hundred businesses that is on the order of
 * 600,000 queries a day.
 *
 * Nothing those detectors measure can change in fifteen minutes. They compare
 * this week against last week, look back thirty days, ask for ninety days and
 * ten clients. `RetCancellationSpike` is a week-over-week ratio;
 * `CrmEngagementDecay` looks back a month. Re-asking a week-over-week question
 * ninety-six times a day returns the same answer ninety-five of those times,
 * and when it does change, the repository's dedup means the same insight row
 * comes back anyway.
 *
 * 03:30 rather than any other hour: `insight-metrics` rebuilds the metrics at
 * 03:00, so detection reads numbers computed half an hour earlier rather than
 * yesterday's.
 *
 * If something genuinely needs to be noticed within minutes — a payment that
 * failed, a booking cancelled this morning — that is an EVENT, and it belongs
 * on the event rail. It is not a reason to poll every business on the platform
 * ninety-six times a day.
 *
 * The token cost was never the main charge here: `generateLocalizedContent`
 * (gpt-4o-mini) is called only when an insight is genuinely NEW, because
 * `InsightRepository` finds an existing open insight for the same detector and
 * updates it instead. The database load was the real one.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Vercel Cron config: see vercel.json for schedule configuration
 *
 * @see docs/INSIGHT_SYSTEM_PLAN.md
 */

import { NextRequest, NextResponse } from 'next/server';
import { createLogger } from '@/lib/logger';
import { isAuthorizedCronRequest } from '@/lib/cron/cronAuth';
import { withCronRunRecord } from '@/lib/cron/cronRunRecorder';
import { supabaseServer } from '@/lib/supabaseServer';
import { DetectorEngine } from '@/lib/business-os/insight/detectors';
import { InsightPrioritizer } from '@/lib/business-os/insight/prioritizer';
import { InsightRepository } from '@/lib/business-os/insight/repository';
import { getCorrelationEngine } from '@/lib/business-os/insight/correlation';
import { CORRELATION_PATTERNS } from '@/lib/business-os/insight/correlation/patterns';
import { correlatedDetectorId } from '@/lib/business-os/insight/correlation/correlatedDetectorId';
import { coverageByBoth } from '@/lib/business-os/gaps/coverage';
import { coveredDetectorIds } from '@/lib/business-os/insight/coverage/coveredDetectors';
import { actingAgentCoverage } from '@/lib/business-os/jobs/whoHandles';
import {
  coveredToDayForDetector,
  coveringAgentNames,
} from '@/lib/business-os/insight/coverage/coveredDetectors';
import { coverageBandsFor } from '@/lib/business-os/insight/coverage/coverageBands';
import { teachingFactsFor, hasAnything } from '@/lib/business-os/insight/teach/teachingFacts';
import {
  partitionEntities,
  collidingEntityCount,
} from '@/lib/business-os/insight/visible/entityPartition';
import { buildBusinessState } from '@/lib/business-os/insight/state/buildBusinessState';
import { runAiAction } from '@/lib/business-os/llm/aiActionAudit';

export const runtime = 'nodejs';

/**
 * The longest this run may take.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * There was no `maxDuration` and no `functions` block in `vercel.json`, so this
 * ran on the platform default while doing, per business: a vector-maturity
 * lookup (~12 queries), forty detector evaluations, an N+1 cooldown check, and
 * an LLM call for every genuinely new insight plus one for the health summary.
 *
 * Serially, over every business on the platform. A kill at the default limit
 * loses every user after the cut, silently, with no cursor to resume from —
 * and the ones at the end of the list are the ones who never get insights.
 *
 * Five minutes plus a self-imposed budget below, which stops cleanly and says
 * how far it got rather than being killed mid-business.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export const maxDuration = 300;

/**
 * Stop starting new businesses after this long.
 *
 * Under `maxDuration` by a wide margin, because the check happens BETWEEN
 * businesses and one business can take a while. Finishing cleanly and
 * reporting `usersRemaining` beats being killed halfway through writing
 * somebody's insights.
 */
const RUN_BUDGET_MS = 240_000;

const logger = createLogger({ module: 'InsightDetectCron' });

/**
 * What this business actually bills in.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * This used to be a LANGUAGE_CURRENCY_MAP — en→USD, es→EUR, he→ILS — so the
 * currency on a correlated insight was decided by the interface language.
 * An Israeli therapist pricing a US client in dollars was shown shekels, and a
 * business that switched its interface to English had its money silently
 * redenominated.
 *
 * `scheduling_services.currency` is the authority for what a client is charged
 * (CLAUDE.md § Currency & Timezone), with the most recent invoice as the
 * fallback and USD only as a last resort. The same order `ImpactProjector`
 * already uses, so the two halves of a card cannot disagree.
 * ─────────────────────────────────────────────────────────────────────────────
 */
async function getBillingCurrency(userId: string): Promise<'USD' | 'EUR' | 'ILS'> {
  const asKnown = (value: unknown): 'USD' | 'EUR' | 'ILS' | null => {
    const code = String(value ?? '').toUpperCase();
    return code === 'USD' || code === 'EUR' || code === 'ILS' ? code : null;
  };

  try {
    const { data: service } = await supabaseServer
      .from('scheduling_services')
      .select('currency')
      .eq('user_id', userId)
      .not('currency', 'is', null)
      .limit(1)
      .maybeSingle();

    const fromService = asKnown(service?.currency);
    if (fromService) return fromService;

    const { data: invoice } = await supabaseServer
      .from('payment_invoices')
      .select('currency')
      .eq('user_id', userId)
      .not('currency', 'is', null)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const fromInvoice = asKnown(invoice?.currency);
    if (fromInvoice) return fromInvoice;
  } catch {
    // Unreadable: fall through to the default rather than fail the run.
  }

  return 'USD';
}

// Helper to get user's language and currency preference
async function getUserLocale(userId: string): Promise<{ language: 'en' | 'es' | 'he'; currency: 'USD' | 'EUR' | 'ILS' }> {
  try {
    // Try user_preferences first
    const { data: prefs } = await supabaseServer
      .from('user_preferences')
      .select('preferred_language')
      .eq('user_id', userId)
      .single();

    if (prefs?.preferred_language) {
      const lang = prefs.preferred_language as 'en' | 'es' | 'he';
      return { language: lang, currency: await getBillingCurrency(userId) };
    }

    // Fallback to business_profiles
    const { data: profile } = await supabaseServer
      .from('business_profiles')
      .select('language')
      .eq('user_id', userId)
      .single();

    if (profile?.language) {
      const lang = profile.language as 'en' | 'es' | 'he';
      return { language: lang, currency: await getBillingCurrency(userId) };
    }
  } catch {
    // Ignore errors, return default
  }

  return { language: 'en', currency: 'USD' };
}

// Cron auth: lib/cron/cronAuth.ts, fail-closed (PROD-1b, A5).

interface DetectionStats {
  usersProcessed: number;
  detectorsRun: number;
  detectionsFound: number;
  /** Open insights closed because their condition no longer holds. */
  insightsResolved: number;
  insightsCreated: number;
  correlatedInsightsCreated: number;
  healthSummariesCreated: number;
  patternsMatched: number;
  errors: number;
}

async function runJob(request: NextRequest) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId });

  // Verify authorization
  if (!isAuthorizedCronRequest(request, logger)) {
    requestLogger.warn('Unauthorized cron request');
    return NextResponse.json(
      { success: false, error: 'Unauthorized' },
      { status: 401 }
    );
  }

  const startTime = Date.now();
  const runId = crypto.randomUUID();

  try {
    requestLogger.info({ runId }, 'Starting insight detection cron job');

    const stats: DetectionStats = {
      usersProcessed: 0,
      detectorsRun: 0,
      detectionsFound: 0,
      insightsResolved: 0,
      insightsCreated: 0,
      correlatedInsightsCreated: 0,
      healthSummariesCreated: 0,
      patternsMatched: 0,
      errors: 0,
    };

    // Initialize services
    const detectorEngine = new DetectorEngine(supabaseServer);
    const prioritizer = new InsightPrioritizer(supabaseServer);
    const repository = new InsightRepository(supabaseServer);
    const correlationEngine = getCorrelationEngine();

    // Get all active users from multiple business tables
    // We check: payment_invoices, scheduling_bookings, crm_contacts
    const userIdSet = new Set<string>();

    // Users with invoices
    const { data: invoiceUsers } = await supabaseServer
      .from('payment_invoices')
      .select('user_id')
      .limit(500);
    invoiceUsers?.forEach((u) => u.user_id && userIdSet.add(u.user_id));

    // Users with bookings
    const { data: bookingUsers } = await supabaseServer
      .from('scheduling_bookings')
      .select('user_id')
      .limit(500);
    bookingUsers?.forEach((u) => u.user_id && userIdSet.add(u.user_id));

    // Users with CRM contacts
    const { data: crmUsers } = await supabaseServer
      .from('crm_contacts')
      .select('user_id')
      .limit(500);
    crmUsers?.forEach((u) => u.user_id && userIdSet.add(u.user_id));

    // Users with business events (if any)
    const { data: eventUsers } = await supabaseServer
      .from('business_events')
      .select('user_id')
      .gte('created_at', new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString())
      .limit(500);
    eventUsers?.forEach((u) => u.user_id && userIdSet.add(u.user_id));

    let userIds = [...userIdSet];

    /*
     * ─────────────────────────────────────────────────────────────────────────
     * ONE ACCOUNT, IN DEVELOPMENT ONLY — for looking at a card you just changed.
     *
     * This sweep is the ONLY thing that writes a card, and it is also the only
     * thing that attaches `process_parameters.coverage`, which is what lets a
     * card say "your chaser runs to day 60; two invoices are past it". So a
     * change to a detector or to the coverage split is invisible until it runs,
     * and running it means rewriting the cards of every business on the
     * platform and paying for an LLM narration per genuinely new one.
     *
     * `?userId=` narrows that to one account. Deliberately gated on
     * `NODE_ENV === 'development'`, matching the one other place this route
     * relaxes anything — `isAuthorizedCronRequest` returns true in development
     * with no Vercel environment, for the same reason.
     *
     * NOT honoured in production, and that is not caution for its own sake: one
     * cron secret covers every user on this platform, so a caller-supplied
     * `userId` on a secret-authed route is the shape
     * `POST /api/sentinel/webhook/[agentId]` is flagged for — "any holder can
     * trigger any user's agent". A filter that narrows a sweep looks harmless
     * and is one edit away from selecting somebody else's business.
     *
     * An id that is not in the sweep's own set is ignored rather than added, so
     * this can only ever narrow what the run would have done anyway.
     * ─────────────────────────────────────────────────────────────────────────
     */
    const onlyUser = new URL(request.url).searchParams.get('userId');
    if (onlyUser && process.env.NODE_ENV === 'development') {
      const narrowed = userIds.filter((id) => id === onlyUser);

      requestLogger.warn(
        { runId, onlyUser, matched: narrowed.length, of: userIds.length },
        'Development single-account run: narrowing the sweep'
      );

      userIds = narrowed;
    }

    /*
     * ─────────────────────────────────────────────────────────────────────────
     * REWRITE THE STORED PROSE, EVEN WHERE THE FINDING HAS NOT MOVED.
     *
     * `restateIfChanged` rewrites a card only when its own inputs moved, which
     * is correct: a run that happened is not a reason to re-narrate, and
     * re-narrating everything nightly would spend an LLM call per card per day
     * for no new information.
     *
     * It also means a COPY RULE added after the fact never reaches the rows
     * already written. Both vocabulary fixes landed in the prompt and then
     * changed nothing an owner could see: the top correlated card still read
     * "הצנרת שלך תקועה" (the plumbing word) and a contact card still read
     * "6 לקוחות תקועים" (clients, for people who are leads), because neither
     * finding's inputs had moved and so neither was rewritten. The prompt was
     * right and the stored text was old.
     *
     * DEVELOPMENT ONLY, and gated exactly like `?userId=` above for the same
     * reason: one cron secret covers every user on this platform, so a flag
     * that makes a secret-authed route spend an LLM call per card is one edit
     * away from doing it for every business at once. Pair it with `?userId=`.
     * ─────────────────────────────────────────────────────────────────────────
     */
    const renarrate =
      new URL(request.url).searchParams.get('renarrate') === '1' &&
      process.env.NODE_ENV === 'development';

    if (renarrate) {
      requestLogger.warn(
        { runId, users: userIds.length },
        'Development re-narration: every card will be rewritten even if its finding did not move'
      );
    }

    requestLogger.info(
      { runId, userCount: userIds.length },
      'Processing users for detection'
    );

    // Process each user
    const startedAt = Date.now();
    let usersRemaining = 0;

    for (const [index, userId] of userIds.entries()) {
      /*
       * Out of budget: stop starting new businesses.
       *
       * Deliberately not a partial-business abort — a business half processed
       * has insights written and no health summary, which reads worse than one
       * not processed at all. The next run picks these up, and the count is
       * logged so a growing tail is visible rather than silent.
       */
      if (Date.now() - startedAt > RUN_BUDGET_MS) {
        usersRemaining = userIds.length - index;
        requestLogger.warn(
          { runId, usersProcessed: stats.usersProcessed, usersRemaining },
          'Detection run out of budget; remaining businesses deferred to the next run'
        );
        break;
      }

      /*
       * ───────────────────────────────────────────────────────────────────
       * ONE AI GROUP PER BUSINESS PER RUN — minted HERE, inside the loop.
       *
       * One AI action per business per run (Layer 3, FR-10, D-3): this
       * business's insight, correlated-insight and health-summary calls share
       * THIS group and become ONE entry, on the platform actor, trigger
       * `scheduled`. A throw is recorded as that business's FAILED entry and
       * rethrown unchanged to the catch below, which logs it and moves on to
       * the next business (WC-8). A business with no detections makes no call
       * and writes no entry.
       *
       * WHY IT IS MINTED INSIDE THE LOOP (F-13)
       *
       * It used to be `runId` — one value per RUN, handed to every business.
       * The group id becomes the ledger's `token_usage.session_id` AND the
       * `ai_action` audit entry's `entity_id`, so one value spanned N tenants:
       * grouping AI spend by that id alone merged several businesses' cost into
       * one action, and `audit_trail` was not unique on
       * `(entity_type, entity_id)` across tenants. `validateIdentities` does not
       * catch it — a shared-but-valid UUID passes.
       *
       * The invariant to preserve on both sides: one group id ⇔ exactly one
       * (business, AI action). Shared WITHIN one business's run; never ACROSS
       * two. Fragmenting it per call would write three entries per business
       * instead of one, which is the opposite anti-goal.
       *
       * Declared OUTSIDE the try so the catch below can name it: a business
       * that failed is the one whose group you most want to look up.
       * ───────────────────────────────────────────────────────────────────
       */
      const businessGroupId = crypto.randomUUID();

      /*
       * Load-bearing, not a convenience.
       *
       * The group id is random, so THIS LINE is the only record tying a run to
       * the groups it produced — nothing derives one from the other, and
       * nothing stores them together. Without it a run cannot be reconstructed
       * from the ledger or the audit trail at all. A deterministic id was
       * considered and rejected (SA Q-1): it would make a business's insight
       * rows derivable from an admin row, which NFR-2 does not want.
       *
       * All three ids on ONE record, so a single log line correlates them.
       */
      requestLogger.info(
        { runId, userId, businessGroupId },
        'Business AI usage group for this detection run'
      );

      try {
        /*
         * Declared out here so the sweep below can see it. `detections` itself
         * lives inside the audited action, and the sweep deliberately does not
         * — a database cleanup is not AI work and must not mark the run's LLM
         * calls as failed.
         */
        let ranDetectorIds: string[] = [];
        /*
         * The composed cards this run actually produced, hoisted for the same
         * reason `ranDetectorIds` is: the sweep below runs OUTSIDE the audited
         * action, and a `let` declared inside the closure is not visible to it.
         *
         * `correlationEvaluated` is the other half. Correlation only runs when
         * at least one detector fired, so an empty `ranCorrelatedIds` means one
         * of two different things — "the patterns were checked and none matched"
         * or "the patterns were never checked at all" — and only the first is
         * evidence a composed card's condition has ended.
         */
        let ranCorrelatedIds: string[] = [];
        let correlationEvaluated = false;

        await runAiAction(
          { area: 'insights', actionType: 'insight_run', groupId: businessGroupId, trigger: 'scheduled', accountId: userId, correlationId },
          async () => {
            // Get user's locale preferences for localized content
            const userLocale = await getUserLocale(userId);

            // Run all detectors
            /*
             * ONE ASSEMBLED READ, BUILT BEFORE DETECTION AND SHARED.
             *
             * `buildBusinessState` was called further down for the money
             * coverage split alone, AFTER the detectors had already run —
             * so a detector wanting more than its own domain could not use
             * it and queried beside it instead. That is why the snapshot
             * existed with, in effect, no consumer.
             *
             * Built first and threaded in, it becomes the single read of the
             * business that the whole run shares.
             *
             * Failing to build it must not stop detection: every detector
             * that ignores the second argument is unaffected, and the one
             * that wants it falls back to reading for itself.
             */
            let state: Awaited<ReturnType<typeof buildBusinessState>> | undefined;
            try {
              state = await buildBusinessState(supabaseServer, userId, new Date());
            } catch (err) {
              requestLogger.warn(
                { err, userId, runId },
                'Could not assemble the business state; detectors will read for themselves'
              );
            }

            const detections = await detectorEngine.runForUser(userId, state);
            ranDetectorIds = detections.map(d => d.detectorId);
            // Detectors whose vector is dark are skipped, so count what ran.
            stats.detectorsRun += detectorEngine.getLastEvaluatedCount();

            if (detections.length > 0) {
              stats.detectionsFound += detections.length;

              // Set locale for this user before correlating
              correlationEngine.setLocale(userLocale);

              // Run correlation engine to find connected patterns
              const correlationSummary = correlationEngine.correlate(detections);
              stats.patternsMatched += correlationSummary.patternsMatched;
              correlationEvaluated = true;
              ranCorrelatedIds = correlationSummary.correlatedInsights.map(c =>
                correlatedDetectorId(c.patternId)
              );

              // Map to track detector -> insight ID for linking
              const detectorToInsightId = new Map<string, string>();

              /*
               * WHAT THE OWNER'S AGENTS ARE ALREADY DOING, read once per pass.
               *
               * The advisor has never known this. `agentCoverage` has existed
               * for the gaps registry all along — two queries, already batched —
               * and nothing in `lib/business-os/insight/**` ever called it. That
               * is why a card could tell an owner to chase sixteen invoices
               * while their own chaser was handling fourteen of them.
               *
               * Used here only to RANK: a covered finding is demoted, never
               * hidden. `gaps/coverage.ts` is explicit that hiding a gap because
               * an agent exists is the wrong answer, and suppression has a
               * second trap — the automation queue is built from the same
               * `findGaps` call, so hiding an item hides it from the thing meant
               * to act on it.
               *
               * Fails OPEN by construction: `agentCoverage` returns
               * `NO_COVERAGE` on an unreadable read, which resolves to an empty
               * set, which demotes nothing.
               */
              /*
               * BOTH VIEWS, ONE READ.
               *
               * `byAutomation` is the one the detector-side helpers need.
               * They used to take the gap-keyed map, and the two are both
               * `ReadonlyMap<string, number>` — so passing the wrong one
               * typechecks cleanly and silently covers nothing. Named
               * explicitly at every call below for that reason.
               */
              /*
               * FROM THE ONE "WHO HANDLES THIS" LOAD (SA ruling C4-2, Learning
               * Loop Phase A 5a). The snapshot already loaded the handler facts;
               * only agents that can actually act (live, not gated, not starved)
               * damp a card or are named as handling it. The cron's own read is
               * kept only for a run with no snapshot.
               */
              const coverage = state
                ? actingAgentCoverage(state.handlers)
                : (await coverageByBoth(userId)).byAutomation;
              const covered = coveredDetectorIds(
                detections.map(d => d.detectorId),
                coverage
              );

              /*
               * ─────────────────────────────────────────────────────────────
               * THE HAND-OFF, ATTACHED TO THE FINDINGS THAT HAVE ONE.
               *
               * One read of the business, then for every money finding: which
               * of its invoices an agent will reach again, and which are past
               * the day the owner's own chaser stops.
               *
               * Measured on the reporting account: 16 overdue invoices worth
               * ₪4,872, all sixteen reported as the owner's problem. Fourteen
               * were inside the chaser's window. The two that genuinely needed
               * a person sat at days 61 and 68 — exactly the two past its
               * reach — and nothing said so.
               *
               * ADDITIVE ONLY. The detection still reports all sixteen, and
               * `affectedCount` is untouched: it feeds the card title and
               * `restateIfChanged`, so changing it here would make the stored
               * figure disagree with the detection the next run compares
               * against. The bands sit beside it.
               * ─────────────────────────────────────────────────────────────
               */
              /* The same snapshot the detectors just used; see above. */
              if (!state) {
                requestLogger.warn(
                  { userId, runId },
                  'No business state; skipping the money coverage split this run'
                );
              }

              if (state && state.money.read.state !== 'unreadable') {
                for (const detection of detections) {
                  if (detection.affectedEntityType !== 'invoice') continue;

                  const bands = coverageBandsFor(
                    detection.affectedEntityIds,
                    state.money.outstanding,
                    coveredToDayForDetector(detection.detectorId, coverage)
                  );
                  if (!bands) continue;

                  detection.processParameters = {
                    ...(detection.processParameters ?? {}),
                    coverage: bands,
                  };

                  requestLogger.info(
                    {
                      userId,
                      runId,
                      detectorId: detection.detectorId,
                      coveredToDay: bands.covered_to_day,
                      needsYou: bands.needs_you.count,
                      beingChased: bands.being_chased.count,
                      pastTheAgent: bands.past_the_agent,
                    },
                    'Money finding split into what needs the owner and what an agent is chasing'
                  );
                }
              }

              if (covered.size > 0) {
                requestLogger.info(
                  { userId, runId, covered: [...covered] },
                  'Detections whose work an agent already handles; ranked below uncovered work'
                );
              }

              /*
               * ─────────────────────────────────────────────────────────────
               * WHAT THE PLATFORM IS ALREADY DOING ABOUT THIS, ON EVERY CARD.
               *
               * Reported as "if an insight card is covered by an agent or
               * chaser it shall say so and show it in the card".
               *
               * Coverage reached only INVOICE cards, because `coverageBandsFor`
               * splits a money set by the day an agent stops and needs
               * amounts to do it. Three of fourteen live cards carried it, and
               * a contact card an installed `rebook_quiet_clients` was already
               * working stayed silent.
               *
               * TWO DIFFERENT FACTS, AND ONLY ONE OF THEM NEEDS MONEY.
               *
               *   handled_by  an agent answers this detector at all, and its
               *               name. True or false for EVERY detector, from the
               *               same `agentCoverage` read the ranking uses.
               *
               *   coverage    the per-entity split by the agent's own
               *               `stop_after_days`. Money cards only, below.
               *
               * The stopped direction is the one that must never be silent:
               * `gaps/coverage.ts` records that an owner whose agent has
               * stalled or been switched off must be told, because nobody ever
               * discovers that on their own. `agentCoverage` reports a paused
               * or dead-lettered agent as not covering, so a card that loses
               * its `handled_by` between runs is the signal, not an absence.
               * ─────────────────────────────────────────────────────────────
               */
              for (const detection of detections) {
                if (!covered.has(detection.detectorId)) continue;

                let agents: string[] = [];
                try {
                  agents = await coveringAgentNames(
                    [detection.detectorId],
                    coverage,
                    userLocale.language
                  );
                } catch (err) {
                  /*
                   * A card that cannot name its agent is still a true card.
                   * Failing open here matches the coverage fail direction:
                   * the finding is shown either way, it just loses one line.
                   */
                  requestLogger.warn(
                    { err, userId, runId, detectorId: detection.detectorId },
                    'Could not resolve the covering agent name; card will omit the hand-off line'
                  );
                }
                if (agents.length === 0) continue;

                detection.processParameters = {
                  ...(detection.processParameters ?? {}),
                  handled_by: {
                    agents,
                    covered_to_day: coveredToDayForDetector(detection.detectorId, coverage),
                  },
                };
              }

              // Prioritize ALL detections (both correlated and standalone)
              /*
               * `state?.learned` is the ranking's only source of her history,
               * outcomes and concerns (learning loop slice 1, A0-R1/R2): the
               * prioritizer no longer queries them. Already built above, so
               * nothing is read twice. Undefined when the state failed to
               * build, which ranks neutral on all three, never negative.
               */
              const prioritized = await prioritizer.getTopInsights(
                userId,
                detections,
                10,
                covered,
                state?.learned
              );

              /*
               * ─────────────────────────────────────────────────────────────
               * WHAT WE LEARNED ABOUT HER, ON THE ONE CARD IT BELONGS TO
               *
               * The LEARN face knows her normals, her cycle times and what her
               * clients turn up for. The card is a client component reading
               * stored rows, so the facts travel on the row — the same path
               * `coverage` and `entity_partition` take.
               *
               * FIGURES ONLY. The sentence is authored copy in the three
               * dictionaries, taking these as parameters. No explanatory
               * string reaches an owner from a model.
               *
               * ⚠️ AFTER PRIORITISATION, AND DEDUPED BY RANK. Her cycle time
               * and her service rates are facts about the BUSINESS, not about
               * one finding, so several cards map to the same one: on the
               * reporting account `crm_cold_leads`, `conv_pipeline_stuck` and
               * `conv_no_next_step` all point at `enquiry_to_booking`. Left
               * alone, three cards would carry one identical sentence — which
               * is the "every card says the same thing" defect this module
               * was reported for, reintroduced in a new place. The
               * highest-ranked card keeps the fact and the rest go without,
               * exactly as `entityPartition` gives each entity one owner.
               *
               * The NORMAL comparison is never deduped: it is drawn from the
               * finding's own metric and value, so two cards cannot share one.
               * ─────────────────────────────────────────────────────────────
               */
              if (state && state.learned.read.state !== 'unreadable') {
                const hopClaimed = new Set<string>();
                let servicesClaimed = false;
                let taught = 0;

                for (const ranked of prioritized) {
                  const detection = ranked?.detection;
                  if (!detection) continue;

                  const facts = teachingFactsFor(
                    {
                      detectorId: detection.detectorId,
                      metricKey: detection.metricKey,
                      currentValue: detection.currentValue,
                    },
                    state.learned
                  );

                  /* One owner per shared fact, highest rank first. */
                  if (facts.yourCycle) {
                    if (hopClaimed.has(facts.yourCycle.hop)) delete facts.yourCycle;
                    else hopClaimed.add(facts.yourCycle.hop);
                  }
                  if (facts.yourServices) {
                    if (servicesClaimed) delete facts.yourServices;
                    else servicesClaimed = true;
                  }

                  /*
                   * `metricsNeverSeen` explains why a card has nothing to
                   * compare against, so it is pointless on a card that now
                   * carries something and repetitive on every card at once.
                   * Dropped unless this card has nothing else.
                   */
                  if (facts.metricsNeverSeen && Object.keys(facts).length > 1) {
                    delete facts.metricsNeverSeen;
                  }

                  if (!hasAnything(facts)) continue;

                  detection.processParameters = {
                    ...(detection.processParameters ?? {}),
                    learned: facts,
                  };
                  taught += 1;
                }

                requestLogger.info(
                  {
                    userId,
                    runId,
                    taught,
                    of: prioritized.length,
                    normals: state.learned.normals.byMetric?.length ?? null,
                    normalsFlat: state.learned.normals.flat ?? null,
                    cycleHops: state.learned.cycle.hops?.length ?? null,
                  },
                  'Findings carrying what we learned about this business'
                );
              }


              /*
               * INV-5: each entity contributes to at most one money total.
               *
               * Three money cards named the same 16 invoices and three contact
               * cards the same 7 people, each figure correct on its own, so an
               * owner reading down the deck and adding up what they were owed
               * arrived at more than twice the real number. No per-detector
               * test can see it: the defect is a property of the SET.
               *
               * This decides OWNERSHIP, never existence. Every card is still
               * stored and still shown (INV-6 — a card withheld here is a card
               * the run did not mention, and the next sweep would resolve a
               * finding that is still true). What each card gains is the fact
               * that its figure is or is not additive, so a narrator and a
               * renderer can stop presenting two figures as summable.
               */
              /*
               * Entries without a detection are skipped, not assumed.
               *
               * This read `p.detection.detectorId` straight off every entry,
               * so ONE malformed entry threw and took the whole per-business
               * block with it — detections, correlation, the lot — and the
               * only trace was "Failed to process user for detection". A
               * partition is a presentation nicety; it must never be able to
               * cost a business its entire run.
               */
              const partitionable = prioritized.filter(p => p?.detection?.detectorId);

              const partition = partitionEntities(
                partitionable.map(p => ({
                  detectorId: p.detection.detectorId,
                  score: p.score,
                  entityType: p.detection.affectedEntityType,
                  entityIds: p.detection.affectedEntityIds,
                }))
              );

              for (const p of partitionable) {
                const facts = partition.get(p.detection.detectorId);
                if (!facts) continue;
                p.detection.processParameters = {
                  ...(p.detection.processParameters ?? {}),
                  entity_partition: {
                    entities_named: facts.entitiesNamed,
                    entities_owned: facts.entitiesOwned,
                    entities_borrowed: facts.entitiesBorrowed,
                    shares_with: facts.sharesWith,
                    subset_of: facts.subsetOf,
                    figure_is_additive: facts.figureIsAdditive,
                  },
                };
              }

              const colliding = collidingEntityCount(
                partitionable.map(p => ({
                  detectorId: p.detection.detectorId,
                  score: p.score,
                  entityType: p.detection.affectedEntityType,
                  entityIds: p.detection.affectedEntityIds,
                }))
              );
              if (colliding > 0) {
                /*
                 * The plan's verification step 6 as a per-run instrument. It
                 * read 17 when the plan was written and 23 when the owner
                 * complained, and nothing anywhere reported the growth.
                 */
                requestLogger.info(
                  {
                    userId,
                    runId,
                    colliding,
                    subsets: [...partition.entries()]
                      .filter(([, f]) => f.subsetOf !== null)
                      .map(([detectorId, f]) => ({ detectorId, subsetOf: f.subsetOf })),
                  },
                  'Entities named by more than one visible card; their figures are not additive'
                );
              }

              // Store individual insights first
              const result = await repository.createBatch(userId, prioritized, { runId, groupId: businessGroupId }, renarrate);

              if (result.data) {
                stats.insightsCreated += result.data.length;

                // Build detector -> insight ID mapping
                for (const insight of result.data) {
                  detectorToInsightId.set(insight.detector_id, insight.id);
                }
              }

              // If we have correlated insights, save them with health summary
              if (correlationSummary.correlatedInsights.length > 0) {
                /*
                 * ─────────────────────────────────────────────────────────
                 * WHAT AN AGENT IS ALREADY DOING, HANDED TO THE NARRATOR.
                 *
                 * A correlated card fuses two findings and carries no paired
                 * process of its own, so it had no agent to name and its
                 * recommendation defaulted to "contact each of them". On the
                 * reporting account that reached an owner who has TWO agents
                 * answering `send_followup_nudge` — one chasing unanswered
                 * quotes, one rebooking quiet clients — doing the work the
                 * card was telling her to do by hand.
                 *
                 * Coverage has only ever changed rank. This is the other half
                 * the plan asks for: never tell the owner to do work the
                 * coverage face reports as covered. The prompt cannot honour
                 * that rule without the facts, so the facts go with it.
                 *
                 * Names, in the owner's language, resolved through the same
                 * dictionary the agent list uses, so both call an agent the
                 * same thing.
                 * ─────────────────────────────────────────────────────────
                 */
                let coveredBy: string[] = [];
                try {
                  /*
                   * A try/catch, not `.catch` on the promise.
                   *
                   * The first version built the detector list in the argument
                   * position, and a correlated insight with no
                   * `contributingInsights` makes `.map` throw SYNCHRONOUSLY
                   * inside `flatMap` — before `coveringAgentNames` is called,
                   * so the rejection handler never sees it and the business
                   * loses its whole run. Caught by an existing test whose
                   * fixture is exactly that shape, which is also the honest
                   * reading: a pattern match carrying no contributors is a
                   * thing this code must survive rather than assume away.
                   *
                   * Failing to NAME an agent must never cost a business its
                   * detection. Without the names the narrator writes what it
                   * wrote before: a worse card, not a broken one.
                   */
                  const contributing = correlationSummary.correlatedInsights.flatMap(
                    ci => (ci.contributingInsights ?? []).map(child => child.detectorId)
                  );

                  coveredBy = await coveringAgentNames(contributing, coverage, userLocale.language);
                } catch (err) {
                  requestLogger.warn(
                    { err, userId, runId },
                    'Could not name the covering agents; narrating without them'
                  );
                }

                const correlationResult = await repository.saveCorrelationResults(
                  userId,
                  correlationSummary,
                  detectorToInsightId,
                  { runId, groupId: businessGroupId },
                  coveredBy,
                  renarrate
                );

                if (correlationResult.data) {
                  stats.correlatedInsightsCreated += correlationResult.data.correlatedInsights.length;
                  if (correlationResult.data.healthSummary) {
                    stats.healthSummariesCreated++;
                  }
                }
              } else {
                /*
                 * No correlations, and the summary is written anyway.
                 *
                 * The `allInsights.length > 0` guard that used to sit here was a
                 * remnant of the insight-penalty health score; the six rates it
                 * now writes come from `resolveBusinessHealth`, which reads the
                 * module tables and never looks at an insight. See the matching
                 * comment in `InsightRepository.correlateAndSummarize`.
                 *
                 * A business with no insights is the case that most needs this
                 * row: nothing is wrong, so nothing else will ever write it.
                 */
                const { data: allInsights } = await repository.findActive(userId, 50);
                const healthResult = await repository.createOrUpdateHealthSummary(
                  userId,
                  correlationSummary,
                  allInsights ?? [],
                  { runId, groupId: businessGroupId }
                );
                if (healthResult.data) {
                  stats.healthSummariesCreated++;
                }
              }
            }

            stats.usersProcessed++;
          }
        );

        /*
         * Close what is no longer true.
         *
         * Runs for EVERY user, including those with no detections at all —
         * which is the case that matters most. A business whose last open
         * insight has just resolved produces an empty detection list, and if
         * the sweep sat inside `if (detections.length > 0)` that card would
         * stay on the dashboard for ever.
         *
         * After the insights are written, so a detector that fired again this
         * run has already refreshed its row and is not swept by its own pass.
         *
         * OUTSIDE the audited action, deliberately. `runAiAction` writes one
         * entry describing the AI work, and this is a database sweep with no
         * model call in it. Inside, a failed sweep would report the run's LLM
         * calls as FAILED when every one of them succeeded — an audit entry
         * that says the wrong thing about the thing it exists to describe.
         * The loop's own catch still counts an error here and carries on.
         */
        /*
         * A DETECTOR THAT NEVER SPOKE CANNOT CLOSE ITS OWN INSIGHT.
         *
         * `ranDetectorIds` is the detectors that FIRED, so every detector that
         * returned nothing was treated as saying the condition had ended. Three
         * kinds return nothing without having looked — a vector with too little
         * evidence, a cooldown, and a throw — and sweeping those closed insights
         * that were still true.
         *
         * The cooldown case is the one that was reported: a contact stuck in a
         * pipeline stage for 35 days had three insights raised and resolved
         * about a day apart, each one closed by a run inside the 48-hour
         * cooldown that the previous run had started. The card appeared, went,
         * came back and went again, while the contact never moved.
         */
        /*
         * A COMPOSED CARD CANNOT CLOSE ITSELF EITHER.
         *
         * `ranDetectorIds` comes from `detections.map(d => d.detectorId)`, and
         * no detector emits a `correlated_*` id — so every correlated card was
         * resolved at the end of the run that created it, and the next run
         * inserted a fresh one and paid for a fresh narration. Measured live on
         * 2026-12-03: 39 rows, every one born and closed inside one run, none
         * ever open.
         *
         * When correlation never ran, every composed id is protected rather
         * than swept: not checking is not the same as checking and finding
         * nothing.
         *
         * A THROW NO LONGER PROTECTS. `dark` and `cooldown` mean the detector
         * did not look, so its card must survive. A detector that FAILS knows
         * nothing either way, and treating that as protection pinned its card
         * open indefinitely — the condition could have ended months ago with
         * nothing on screen to say the detector had been broken since. The
         * failure is logged at `error` for an operator, which is where it
         * belongs.
         */
        const silences = detectorEngine.getLastSilences();
        const protectedBySilence = silences
          .filter(silence => silence.reason !== 'threw')
          .map(silence => silence.detectorId);

        const protectedCorrelated = correlationEvaluated
          ? ranCorrelatedIds
          : CORRELATION_PATTERNS.map(pattern => correlatedDetectorId(pattern.id));

        const resolved = await repository.resolveStaleInsights(userId, [
          ...ranDetectorIds,
          ...protectedBySilence,
          ...protectedCorrelated,
        ]);
        if (resolved.data) stats.insightsResolved += resolved.data;

        /*
         * What every detector did, recorded once per run.
         *
         * The only answer there has ever been to "why does this detector never
         * fire". 24 of 49 have written nothing platform-wide since 2026-09-14,
         * and `dark` and `quiet` are legitimate outcomes indistinguishable from
         * a bug without this line.
         */
        const outcomeCounts = detectorEngine.getLastOutcomes().reduce<Record<string, number>>(
          (counts, record) => {
            counts[record.outcome] = (counts[record.outcome] ?? 0) + 1;
            return counts;
          },
          {}
        );
        requestLogger.info(
          {
            userId,
            runId,
            outcomes: outcomeCounts,
            threw: silences.filter(s => s.reason === 'threw').map(s => s.detectorId),
            detectors: detectorEngine.getLastOutcomes(),
          },
          'Detector outcomes for this run'
        );

      } catch (error) {
        requestLogger.error(
          // `businessGroupId` too: this business's FAILED audit entry is keyed
          // on it, so the log and the entry can be matched up.
          { err: error, userId, runId, businessGroupId },
          'Failed to process user for detection'
        );
        stats.errors++;
      }
    }

    const duration = Date.now() - startTime;

    requestLogger.info(
      {
        runId,
        duration,
        stats,
      },
      'Insight detection cron job completed'
    );

    return NextResponse.json({
      success: true,
      data: {
        runId,
        duration,
        ...stats,
        // Non-zero when the run stopped on budget. A number that keeps growing
        // means the schedule can no longer keep up with the account count.
        usersRemaining,
      },
    });

  } catch (error) {
    const duration = Date.now() - startTime;
    requestLogger.error({ err: error, runId, duration }, 'Insight detection cron job failed');

    return NextResponse.json(
      {
        success: false,
        error: 'Cron job failed',
        details: process.env.NODE_ENV === 'development' ? String(error) : undefined,
      },
      { status: 500 }
    );
  }
}

/**
 * Every proven Vercel cron run is recorded (admin reorganisation slice 5): the
 * job body, its auth check and its response are unchanged; recording never
 * fails the job. See lib/cron/cronRunRecorder.ts.
 */
export const GET = withCronRunRecord('insight-detect', runJob);

// Also support POST for manual triggering in development
export async function POST(request: NextRequest) {
  if (process.env.NODE_ENV !== 'development') {
    return NextResponse.json(
      { success: false, error: 'POST only allowed in development' },
      { status: 405 }
    );
  }

  return GET(request);
}
