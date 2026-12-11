/**
 * Business OS Insights API
 *
 * Endpoints for managing insights:
 * - GET: Fetch active insights for a user
 * - POST: Trigger an action on an insight
 * - PATCH: Update insight status (view, snooze, dismiss)
 *
 * @see docs/INSIGHT_SYSTEM_PLAN.md
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getUser } from '@/lib/auth';
import { createLogger } from '@/lib/logger';
import { supabaseServer } from '@/lib/supabaseServer';
import { InsightRepository } from '@/lib/business-os/insight/repository';
import { enqueueInsightActions } from '@/lib/business-os/insight/automation/InsightActionEnqueuer';
/*
 * The rung check `AutomationManager.standingRuleWouldRun` wraps, imported from
 * its pure home: importing the manager would pull the whole detector engine
 * into this route for one boolean.
 */
import { standingRulesMayRun } from '@/lib/business-os/insight/act/actionCeilings';
import { TRIGGERABLE_PROCESSES } from '@/lib/business-os/insight/kernel/TriggerableProcesses';
import { ImpactProjector } from '@/lib/business-os/insight/projection';
import { AutonomousWorkFeed } from '@/lib/business-os/insight/reporting';
/* NOT `z.coerce.boolean()`: it calls `Boolean(value)`, and `Boolean('false')`
   is true — so every flag below read `=false` as ON. See the module. */
import { booleanParam } from '@/lib/validation/booleanParam';
/*
 * Learning loop Phase B, slice B-5: quieting a kind of advice. All of it is
 * behind `isAdvisorQuietingEnabled()` (platform-wide, server-only, absent =
 * off, OB-4); with the flag off nothing below reads or writes quiet state.
 */
import { isAdvisorQuietingEnabled } from '@/lib/utils/featureFlags';
import { learnQuiet } from '@/lib/business-os/insight/learn/attention';
import type { QuietPart, QuietType } from '@/lib/business-os/insight/learn/types';
import { withoutQuiet } from '@/lib/business-os/insight/visible/quietFilter';
import {
  hasStaticDetectorLabel,
  QUIET_TYPE_MAX_LENGTH,
  QUIET_TYPE_PATTERN,
} from '@/lib/business-os/insight/visible/quietType';
import { AdvisorQuietStateRepository } from '@/lib/repositories/AdvisorQuietStateRepository';
import { AuditTrailService } from '@/lib/services/AuditTrailService';
import { AUDIT_EVENTS } from '@/lib/audit/events';

const logger = createLogger({ module: 'InsightsAPI' });

// ===========================
// Schemas
// ===========================

const getInsightsSchema = z.object({
  status: z.enum(['new', 'viewed', 'snoozed', 'dismissed', 'acted', 'automated']).optional(),
  limit: z.coerce.number().min(1).max(50).optional().default(10),
  includeProjection: booleanParam(false),
  includeCorrelated: booleanParam(true),
  includeHealthSummary: booleanParam(true),
  includeVectorMaturity: booleanParam(true),
  /*
   * The My Day feed, which used to be the one piece a caller could not decline.
   *
   * Every other section here is behind a flag, and the dashboard turns three of
   * them off when it wants a single insight cheaply — then got the whole work
   * feed anyway, because this ran unconditionally at the end of the handler. A
   * request that says "one insight, nothing else" should cost one insight.
   *
   * Defaults TRUE so no existing caller changes: the dashboard reads
   * `myDayData` from this response today and would lose it silently otherwise.
   */
  includeMyDay: booleanParam(true),
});

/**
 * The furthest ahead a card may be hidden. "Not now" on the card asks for a
 * week; a month is the outer bound (SA ruling OQ-3, Learning Loop Phase A).
 * Not exported: a route file may export only its handlers.
 */
const SNOOZE_MAX_DAYS = 30;

/**
 * The most cards the default GET asks for once quiet types are left out
 * (SA W-Q8): `limit + activeQuietCount`, never more than the schema's own
 * ceiling, so a quiet type does not shrink the carousel.
 */
const MAX_FETCH_WITH_QUIET = 50;

/** How many Dismiss / Not now presses in a row start a quiet spell (B1-R4). */
const QUIET_RUN_THRESHOLD = 3;

const actionSchema = z.object({
  insightId: z.string().uuid(),
  action: z.enum(['run', 'automate', 'snooze', 'dismiss', 'view', 'quiet_answer']),
  /*
   * The owner's answer to the one-time question (B-5, OB-3): exactly two.
   * Required for `quiet_answer` only (the refinement below), so the shape of
   * every other action is unchanged.
   */
  quietAnswer: z.enum(['not_relevant', 'not_now']).optional(),
  parameters: z.record(z.unknown()).optional(),
  /*
   * ───────────────────────────────────────────────────────────────────────────
   * BOUNDED, BECAUSE IT IS CLIENT INPUT (SA ruling OQ-3).
   *
   * It was any datetime at all: a date in the past un-hid nothing and still
   * wrote a `snoozed` row, and a date years ahead buried a card about money for
   * good under a label that promised a deferral. Now it must lie in the future
   * and at most `SNOOZE_MAX_DAYS` ahead, checked when the request arrives.
   * ───────────────────────────────────────────────────────────────────────────
   */
  snoozeUntil: z
    .string()
    .datetime()
    .refine(value => Date.parse(value) > Date.now(), {
      message: 'snoozeUntil must be in the future',
    })
    .refine(value => Date.parse(value) <= Date.now() + SNOOZE_MAX_DAYS * 86_400_000, {
      message: `snoozeUntil must be at most ${SNOOZE_MAX_DAYS} days ahead`,
    })
    .optional(),
  dismissReason: z.string().optional(),
}).superRefine((value, ctx) => {
  if (value.action === 'quiet_answer' && !value.quietAnswer) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['quietAnswer'],
      message: 'quietAnswer is required for quiet_answer',
    });
  }
});

// ===========================
// GET - Fetch insights
// ===========================

export async function GET(request: NextRequest) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId });

  try {
    const user = await getUser();
    if (!user) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      );
    }

    const searchParams = Object.fromEntries(request.nextUrl.searchParams);
    const params = getInsightsSchema.parse(searchParams);

    const repository = new InsightRepository(supabaseServer);

    /*
     * ─────────────────────────────────────────────────────────────────────────
     * QUIET ADVISOR TYPES (learning loop Phase B, B-5; SB-5, WR-4, W-Q8).
     *
     * Read ONCE per request, and only with the flag on: the quiet state alone,
     * never the history (`runs: false`), through the one interpreter. A read
     * that fails gives `active: null`, which hides nothing (B1-R10, fails
     * open); `learnQuiet` has already logged it once.
     *
     * Display only: the cards stay in the database, are still detected and
     * measured; only this response leaves them out.
     * ─────────────────────────────────────────────────────────────────────────
     */
    const quietEnabled = isAdvisorQuietingEnabled();
    let quietPart: QuietPart | null = null;
    if (quietEnabled) {
      try {
        quietPart = await learnQuiet(supabaseServer, user.id, new Date(), { runs: false }, {
          quietState: new AdvisorQuietStateRepository(supabaseServer),
        });
      } catch (err) {
        /* `learnQuiet` never rejects; this is belt and braces, and still fails open. */
        requestLogger.error({ err, userId: user.id }, 'Could not read the advisor quiet state; nothing is hidden');
      }
    }
    const activeQuiet = quietPart?.active ?? [];
    const quietTypes: ReadonlySet<string> = new Set(activeQuiet.map(q => q.recommendationType));
    /* B-6: each quiet type carries the title of HER card that started it (the hidden list's label). */
    const quietTypesForList = await withFallbackTitles(activeQuiet, repository, user.id, requestLogger);

    let insights;
    if (params.status) {
      const result = await repository.findByStatus(user.id, params.status, params.limit);
      insights = result.data || [];
    } else {
      /*
       * W-Q8: ask for as many more cards as there are quiet types, so leaving
       * them out does not shrink the carousel. A best effort: several cards of
       * one quiet type can still leave fewer (SA: acceptable). With nothing
       * quiet the request is exactly what it was.
       */
      const fetchLimit = quietTypes.size > 0
        ? Math.min(params.limit + quietTypes.size, MAX_FETCH_WITH_QUIET)
        : params.limit;
      const result = await repository.findActive(user.id, fetchLimit);
      /* Before projections, outcomes and the surfaced mark: a hidden card was not shown. */
      insights = withoutQuiet(result.data || [], quietTypes);
    }

    // Include projections if requested
    let insightsWithProjections = insights;
    if (params.includeProjection && insights.length > 0) {
      const projector = new ImpactProjector(supabaseServer);
      insightsWithProjections = await Promise.all(
        insights.map(async (insight) => {
          const projection = await projector.project(insight);
          return { ...insight, projection };
        })
      );
    }

    /*
     * WHAT ACTUALLY HAPPENED, for a card that is being asked to explain itself.
     *
     * ─────────────────────────────────────────────────────────────────────────
     * A closed card could say only that it was closed. It could not say whether
     * anything had been SENT, because the outcome lives in `insight_actions` and
     * never reached the dashboard — so "you asked me to handle this" was as far
     * as it could go, and an owner who pressed the button days ago had no way to
     * learn whether three emails went out or none did.
     *
     * It matters that this is read rather than assumed. Of the seven rows on the
     * reporting account three `chase_invoice` are `sent` with timestamps, and
     * three `followup_nudge` are `skipped` and never left. A card that inferred
     * "handled, therefore sent" would have been wrong about nearly half of them.
     *
     * ONE query for the whole page, keyed by `insight_id`, not one per card.
     * ─────────────────────────────────────────────────────────────────────────
     */
    /*
     * ─────────────────────────────────────────────────────────────────────────
     * WHAT HAPPENED LAST TIME THIS CARD WAS ACTED ON.
     *
     * `insight_measurements` has been recording verdicts correctly for weeks
     * and nothing read them back, so a card could tell an owner to chase
     * overdue invoices for the third time without mentioning that the last two
     * attempts left the figure higher than it started.
     *
     * One query for the whole page, keyed by detector rather than by insight:
     * the row that was measured has usually been resolved and replaced by the
     * time the next one is raised, and what the owner remembers is the
     * SUBJECT, not the row id.
     *
     * Failures are silent by design — see `lastVerdicts`.
     * ─────────────────────────────────────────────────────────────────────────
     */
    try {
      const detectorIds = insightsWithProjections
        .map(row => (row as { detector_id?: string | null }).detector_id)
        .filter((id): id is string => typeof id === 'string');

      if (detectorIds.length > 0) {
        const { MeasurementRepository } = await import(
          '@/lib/business-os/insight/outcome/MeasurementRepository'
        );
        const verdicts = await new MeasurementRepository(supabaseServer).lastVerdicts(
          user.id,
          detectorIds
        );

        if (verdicts.size > 0) {
          insightsWithProjections = insightsWithProjections.map(row => {
            const id = (row as { detector_id?: string | null }).detector_id;
            const last = typeof id === 'string' ? verdicts.get(id) : undefined;
            return last ? { ...row, lastOutcome: last } : row;
          });
        }
      }
    } catch (err) {
      logger.warn({ err, userId: user.id }, 'Could not attach past outcomes to the cards');
    }

    const insightIds = insightsWithProjections.map(row => row.id).filter(Boolean);
    if (insightIds.length > 0) {
      const { data: actionRows } = await supabaseServer
        .from('insight_actions')
        .select('insight_id, status, sent_at')
        .eq('user_id', user.id)
        .in('insight_id', insightIds);

      if (actionRows?.length) {
        const byInsight = new Map<string, { sent: number; skipped: number; failed: number; pending: number; lastSentAt: string | null }>();

        for (const row of actionRows as Array<{ insight_id: string; status: string; sent_at: string | null }>) {
          const tally = byInsight.get(row.insight_id)
            ?? { sent: 0, skipped: 0, failed: 0, pending: 0, lastSentAt: null };

          if (row.status === 'sent') tally.sent += 1;
          else if (row.status === 'skipped') tally.skipped += 1;
          else if (row.status === 'failed') tally.failed += 1;
          else tally.pending += 1;

          // The most recent one that actually left, for the date on the card.
          if (row.sent_at && (!tally.lastSentAt || row.sent_at > tally.lastSentAt)) {
            tally.lastSentAt = row.sent_at;
          }

          byInsight.set(row.insight_id, tally);
        }

        insightsWithProjections = insightsWithProjections.map(insight => {
          const outcome = byInsight.get(insight.id);
          return outcome ? { ...insight, outcome } : insight;
        });
      }
    }

    // Get correlated insights (unified story-driven insights)
    let correlatedInsights: Awaited<ReturnType<typeof repository.getCorrelatedInsights>>['data'] = [];
    if (params.includeCorrelated) {
      const correlatedResult = await repository.getCorrelatedInsights(user.id);
      /*
       * Default path only (not `?status=`). A story card is its own type,
       * `correlated_<patternId>` (SB-5), so only its own quiet hides it.
       */
      correlatedInsights = params.status
        ? correlatedResult.data || []
        : withoutQuiet(correlatedResult.data || [], quietTypes);
    }

    // Get business health summary
    let healthSummary: Awaited<ReturnType<typeof repository.getLatestHealthSummary>>['data'] = null;
    if (params.includeHealthSummary) {
      const healthResult = await repository.getLatestHealthSummary(user.id);
      healthSummary = healthResult.data;
    }

    // Get vector maturity data (progressive data revelation)
    let vectorMaturity: Awaited<ReturnType<typeof repository.getVectorMaturity>>['data'] = null;
    if (params.includeVectorMaturity) {
      const vectorResult = await repository.getVectorMaturity(user.id);
      vectorMaturity = vectorResult.data;
    }

    /*
     * Returning an insight to the dashboard is the moment it reaches the owner,
     * so it counts as surfaced.
     *
     * ⚠️ This no longer drives cooldowns. It used to, and the comment here said
     * so: `isOnCooldown` read `last_surfaced_at`, so listing a card pushed its
     * window a week further out and the card was never corrected. Both cooldown
     * paths now measure from `detected_at` through one shared rule.
     *
     * What this call does is record the impression, debounced inside the
     * repository so a refresh does not count twice — the counter reached 400 to
     * 600 in days on the live account, which measured page loads rather than
     * showings.
     */
    if (insights.length > 0) {
      await repository.markManySurfaced(insights, user.id);
    }

    /*
     * The autonomous work feed, now declinable like everything else above it.
     *
     * Two bounded queries (20 action-log rows, 5 pending insights), so this is
     * not where a slow response comes from — but it is work a caller explicitly
     * asked not to do, and it ran anyway.
     */
    let myDayData: Awaited<ReturnType<AutonomousWorkFeed['getMyDayData']>> | null = null;
    if (params.includeMyDay) {
      const workFeed = new AutonomousWorkFeed(supabaseServer);
      /*
       * With the flag off the call is exactly what it was. With it on, the
       * quiet types are passed in and My Day leaves them out in memory (WR-4);
       * it reads no quiet state itself.
       */
      myDayData = quietEnabled
        ? await workFeed.getMyDayData(user.id, { excludeTypes: quietTypes })
        : await workFeed.getMyDayData(user.id);
    }

    requestLogger.info(
      {
        userId: user.id,
        insightCount: insights.length,
        correlatedCount: correlatedInsights?.length || 0,
        hasHealthSummary: !!healthSummary,
        maturityLevel: vectorMaturity?.maturityLevel,
        litVectors: vectorMaturity?.litCount,
        quietTypeCount: quietTypes.size,
      },
      'Fetched insights'
    );

    return NextResponse.json({
      success: true,
      data: {
        // Vector maturity (progressive data revelation - which vectors are active)
        vectorMaturity,
        // Correlated insights first (the "WOW" story-driven insights)
        correlatedInsights,
        // Health summary (executive overview)
        healthSummary,
        // Individual insights (non-correlated)
        insights: insightsWithProjections,
        /*
         * Autonomous work done by the system.
         *
         * An EMPTY feed rather than an absent key when `includeMyDay` is off:
         * the dashboard reads `autonomousWork` and `stats` without checking,
         * and a caller that declined the work should get "nothing to show"
         * rather than a crash in a component that never asked about the flag.
         */
        autonomousWork: myDayData?.completedWork ?? [],
        stats: myDayData?.stats ?? {
          totalActionsToday: 0,
          totalValueImpact: 0,
          pendingInsightCount: 0,
          criticalInsightCount: 0,
        },
        /*
         * The quiet advisor types (B-5; B-6's hidden list reads them, each
         * with `fallbackTitle`). Off: `enabled: false`, no types. On with an
         * unreadable state: no types, so nothing is listed as hidden because
         * nothing was hidden.
         */
        quiet: {
          enabled: quietEnabled,
          types: quietTypesForList,
        },
      },
    });

  } catch (error) {
    requestLogger.error({ err: error }, 'Failed to fetch insights');

    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { success: false, error: 'Invalid parameters', details: error.errors },
        { status: 400 }
      );
    }

    return NextResponse.json(
      {
        success: false,
        error: 'Failed to fetch insights',
        details: process.env.NODE_ENV === 'development' ? String(error) : undefined,
      },
      { status: 500 }
    );
  }
}

// ===========================
// Quiet spell at the press (learning loop Phase B, B-5)
// ===========================

/* Only the three levels the helpers use. `ReturnType<typeof logger.child>`
   resolves the child's generic to `string`, which the actual
   `logger.child({ correlationId })` (custom levels `never`) does not satisfy. */
type RequestLogger = Pick<typeof logger, 'info' | 'warn' | 'error'>;

/**
 * The hidden list's fallback label (B-6, SA condition 1, WR-12): the title of
 * the owner's own card that started each spell, in ONE batched, user-scoped
 * read (`findTitlesByIds(userId, ids)`, tenant-isolation-guard: the state
 * row's insight id is never trusted to be hers). Only read when something is
 * quiet; with nothing quiet (or the flag off) nothing is read.
 *
 * Fails open: an unreadable title read logs once and every type keeps
 * `fallbackTitle: null`, so the list still shows, by static label or type id.
 * A type with no static label and no title (W-Q7) logs one `warn`; the list
 * then shows the type id made readable, with no new copy key.
 */
async function withFallbackTitles(
  active: QuietType[],
  repository: InsightRepository,
  userId: string,
  requestLogger: RequestLogger
): Promise<Array<QuietType & { fallbackTitle: string | null }>> {
  if (active.length === 0) return [];

  const titles = new Map<string, string>();
  const ids = active.map(q => q.insightId).filter((id): id is string => typeof id === 'string' && id.length > 0);
  if (ids.length > 0) {
    try {
      const read = await repository.findTitlesByIds(userId, ids);
      if (read.error || !read.data) {
        requestLogger.error({ err: read.error, userId }, 'Could not read the hidden list titles; labels fall back');
      } else {
        for (const row of read.data) {
          if (typeof row.title === 'string' && row.title.trim()) titles.set(row.id, row.title);
        }
      }
    } catch (err) {
      requestLogger.error({ err, userId }, 'Could not read the hidden list titles; labels fall back');
    }
  }

  return active.map(q => {
    const fallbackTitle = q.insightId ? titles.get(q.insightId) ?? null : null;
    if (!fallbackTitle && !hasStaticDetectorLabel(q.recommendationType)) {
      requestLogger.warn(
        { userId, recommendationType: q.recommendationType },
        'Hidden advice type has no label and no card title; showing its type id (W-Q7)'
      );
    }
    return { ...q, fallbackTitle };
  });
}

/**
 * After a Dismiss or Not now on an advisor card: start a quiet spell when this
 * press brought the type's run to 3, and say whether to ask the question
 * (SA §2.2, SB-2). Returns true only when THIS press started the spell.
 *
 * - Flag off: returns false at once. Nothing is read and nothing is written.
 * - Runs only after the press's own write succeeded: a failed write answers
 *   500 before this is reached (`pressNotSaved`, SA B-5 ruling 1), so the run
 *   is never counted without this press.
 * - The run is counted by the one interpreter (`learnQuiet`, with the
 *   history: one paged 90-day read per press while the flag is on, W-Q9),
 *   over advisor rows only (OB-1: Needs-you and held never quiet).
 * - `run_from` is the database `created_at` of the triggering press as read
 *   back (`runEndsAt`, WR-2), never the app clock.
 * - Any failure is logged once and the press answers as before, with no
 *   question (fails open: nothing is hidden she did not agree to).
 *
 * WR-13: `updateStatus` discards `logHistory`'s error, so a failed history
 * write means the run read misses that press. No spell is started then, which
 * is the conservative direction. B-5 does not change `updateStatus`.
 *
 * The insight is the caller's own row, found with `findById(insightId,
 * userId)` before this runs (tenant-isolation-guard): its id and type are
 * never taken from the request body.
 */
async function quietSpellAfterPress(
  insight: { id: string; detector_id: string },
  userId: string,
  request: NextRequest,
  requestLogger: RequestLogger
): Promise<boolean> {
  if (!isAdvisorQuietingEnabled()) return false;

  const type = insight.detector_id;
  /*
   * SA CR-B6-2: never hide a type Show again could not bring back. The undo
   * route accepts only `QUIET_TYPE_PATTERN` up to `QUIET_TYPE_MAX_LENGTH`, so a
   * type outside that shape starts no spell (fails open: it stays shown).
   */
  if (!QUIET_TYPE_PATTERN.test(type) || type.length > QUIET_TYPE_MAX_LENGTH) {
    requestLogger.warn(
      { userId, insightId: insight.id, recommendationType: type },
      'Advice type has a shape Show again cannot reach; no quiet spell'
    );
    return false;
  }
  try {
    const now = new Date();
    const quietRepo = new AdvisorQuietStateRepository(supabaseServer);
    const quiet = await learnQuiet(supabaseServer, userId, now, { runsFor: type }, { quietState: quietRepo });

    /* Unreadable state or history: `learnQuiet` logged it once; fail open. */
    if (quiet.active === null || quiet.runByType === null || quiet.runEndsAt === null) return false;
    if (quiet.active.some(q => q.recommendationType === type)) return false;

    const run = quiet.runByType[type] ?? 0;
    const runEndsAt = quiet.runEndsAt[type];
    if (run < QUIET_RUN_THRESHOLD || !runEndsAt) return false;

    const spell = await quietRepo.startSpell(userId, type, insight.id, runEndsAt, now);
    if (spell.error || !spell.data) {
      /* The repository logged the cause; this line ties it to the request. */
      requestLogger.warn({ userId, insightId: insight.id, recommendationType: type }, 'Quiet spell not started');
      return false;
    }
    if (!spell.data.started) return false;

    auditQuiet(AUDIT_EVENTS.BOS_ADVISOR_QUIET_STARTED, userId, insight.id, request, requestLogger, {
      recommendationType: type,
    });
    requestLogger.info({ userId, insightId: insight.id, recommendationType: type, run }, 'Quiet spell started at the press');
    return true;
  } catch (err) {
    requestLogger.error(
      { err, userId, insightId: insight.id, recommendationType: type },
      'Quiet spell check failed; the press stands and nothing is hidden'
    );
    return false;
  }
}

/**
 * One non-blocking audit row for a quiet-state change. Ids and the type only:
 * never a title, a client name or an amount. `settings` because quiet is the
 * owner's own display choice; the entity id is her insight that triggered it.
 */
function auditQuiet(
  action: string,
  userId: string,
  insightId: string,
  request: NextRequest,
  requestLogger: RequestLogger,
  details: Record<string, string>
): void {
  Promise.resolve()
    .then(() =>
      AuditTrailService.getInstance().log({
        action,
        entityType: 'settings',
        entityId: insightId,
        userId,
        details: { ...details, insightId },
        request,
      })
    )
    .catch(err => requestLogger.error({ err, userId, action }, 'Audit failed (non-blocking)'));
}

/**
 * The answer when a Dismiss / Not now / Got it status write did not save (SA
 * B-5 ruling 1, the Phase B finalize round).
 *
 * It used to answer 200: the card left the carousel, and the next load
 * brought it back with no word to the owner. Now it is a 500, so the card's
 * own failure path runs and the card stays. The same with the quiet flag on
 * or off: no quiet spell is considered (the press is not in the history), and
 * this is the one log line for the failure. `details` only in development.
 */
function pressNotSaved(
  action: 'dismiss' | 'snooze',
  writeError: Error,
  userId: string,
  insightId: string,
  requestLogger: RequestLogger
): NextResponse {
  requestLogger.error({ err: writeError, userId, insightId, action }, 'The press was not saved');
  return NextResponse.json(
    {
      success: false,
      error: 'Could not save that. Please try again.',
      details: process.env.NODE_ENV === 'development' ? String(writeError) : undefined,
    },
    { status: 500 }
  );
}

// ===========================
// POST - Take action on insight
// ===========================

export async function POST(request: NextRequest) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId });

  try {
    const user = await getUser();
    if (!user) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      );
    }

    const body = await request.json();
    const params = actionSchema.parse(body);

    const repository = new InsightRepository(supabaseServer);

    // Get the insight
    const insightResult = await repository.findById(params.insightId, user.id);
    if (!insightResult.data) {
      return NextResponse.json(
        { success: false, error: 'Insight not found' },
        { status: 404 }
      );
    }

    const insight = insightResult.data;

    switch (params.action) {
      case 'run': {
        /*
         * Queue the work, do not call the kernel.
         *
         * This used to call `KernelTrigger.trigger()`, which ends at a throw —
         * 'Kernel process is not implemented; refusing rather than reporting
         * fabricated work'. The standing-automation path was moved onto the
         * durable queue; this manual button was left behind, so "Handle it for
         * me" returned an error every time it was pressed.
         *
         * Scope is unchanged and deliberate: THESE entities, from this insight,
         * once. A standing rule is the `automate` action below.
         */
        if (!insight.paired_process_id) {
          return NextResponse.json(
            { success: false, error: 'No action available for this insight' },
            { status: 400 }
          );
        }

        const queued = await enqueueInsightActions({
          userId: user.id,
          processId: insight.paired_process_id,
          detectorId: insight.detector_id,
          insightId: insight.id,
          detection: {
            affectedEntityType: insight.affected_entity_type,
            affectedEntityIds: insight.affected_entity_ids ?? [],
          } as never,
          parameters: params.parameters || insight.process_parameters || {},
        });

        if (queued.skipped) {
          /*
           * A refusal the owner should see rather than a silent success. The
           * enqueuer declines when a detector is wired to a process it cannot
           * target, which is a wiring fault, not a quiet day.
           */
          requestLogger.warn(
            { userId: user.id, insightId: insight.id, reason: queued.skipped },
            'Insight action could not be queued'
          );
          return NextResponse.json({ success: false, error: queued.skipped }, { status: 400 });
        }

        await repository.markActed(insight.id, user.id);

        requestLogger.info(
          { userId: user.id, insightId: insight.id, queued: queued.queued, duplicates: queued.duplicates },
          'Insight action queued'
        );

        return NextResponse.json({
          success: true,
          data: {
            /*
             * Reported as QUEUED, never as done. Nothing has been sent yet, and
             * the dispatcher re-checks every row before it sends — an invoice
             * paid in the meantime is skipped. Saying "sent" here would be the
             * same invention this module has already had to remove once.
             */
            queued: queued.queued,
            alreadyQueued: queued.duplicates,
            status: 'queued',
          },
        });
      }

      case 'automate': {
        /*
         * A standing rule, rather than one run over today's entities.
         *
         * Previously a placeholder that answered "coming in Phase 4" with
         * success: true, so the UI showed the automation as created and nothing
         * existed. `AutomationManager.runDueAutomations` already drains this
         * table, and `journeyAnchors.runningAutomations` already counts it — the
         * row was the only missing piece.
         */
        /*
         * ─────────────────────────────────────────────────────────────────────
         * REFUSED BEFORE ANYTHING IS WRITTEN (Learning Loop Phase A, A0-R8).
         *
         * `AutomationManager.runAutomation` skips every standing rule by rung
         * (`standingRulesMayRun`, the check `standingRuleWouldRun` wraps):
         * a rule acts with nobody watching, and the act stage is paused at
         * `act_on_approval`. So a row written here could never run, and the
         * card then said "I'll keep an eye on this" over it. Ask first; on a
         * refusal, 409 with no `insight_automations` row and no status change.
         * ─────────────────────────────────────────────────────────────────────
         */
        if (!standingRulesMayRun()) {
          requestLogger.info(
            { userId: user.id, insightId: insight.id },
            'Standing automation refused: automatic handling is paused at this rung'
          );
          return NextResponse.json(
            {
              success: false,
              error: 'Automatic handling is paused for now, so nothing was set up.',
              code: 'automation_paused',
            },
            { status: 409 }
          );
        }

        if (!insight.paired_process_id) {
          return NextResponse.json(
            { success: false, error: 'This insight has no process to automate' },
            { status: 400 }
          );
        }

        /*
         * Having a process is not the same as that process being automatable.
         *
         * `AutomationManager.createFromInsight` checks this and is not on the
         * API path, so this branch would happily create a standing automation
         * for a process marked `eligibleForAutomation: false` — one that then
         * runs every hour forever, produces no work, and tells nobody.
         *
         * Read from the process registry rather than the insight's own column:
         * whether a KIND of work may run unattended is a property of the work,
         * not of the row that happened to surface it.
         */
        const process = TRIGGERABLE_PROCESSES[insight.paired_process_id];

        if (!process?.eligibleForAutomation) {
          return NextResponse.json(
            { success: false, error: 'This one cannot be set up to run on its own' },
            { status: 400 }
          );
        }

        const created = await repository.createAutomation({
          userId: user.id,
          detectorId: insight.detector_id,
          processId: insight.paired_process_id,
          parameters: params.parameters || insight.process_parameters || {},
          insightId: insight.id,
        });

        if (created.error) {
          requestLogger.error(
            { err: created.error, userId: user.id, insightId: insight.id },
            'Could not create the standing automation'
          );
          return NextResponse.json(
            { success: false, error: 'Could not turn this on' },
            { status: 500 }
          );
        }

        await repository.markAutomated(insight.id, user.id);

        requestLogger.info(
          { userId: user.id, insightId: insight.id, detectorId: insight.detector_id },
          'Standing automation created'
        );

        return NextResponse.json({ success: true, data: { automationId: created.data?.id } });
      }

      case 'snooze': {
        if (!params.snoozeUntil) {
          return NextResponse.json(
            { success: false, error: 'snoozeUntil is required for snooze action' },
            { status: 400 }
          );
        }

        const snoozed = await repository.snooze(insight.id, user.id, new Date(params.snoozeUntil));
        if (snoozed.error) {
          return pressNotSaved('snooze', snoozed.error, user.id, insight.id, requestLogger);
        }

        requestLogger.info(
          { userId: user.id, insightId: insight.id, until: params.snoozeUntil },
          'Insight snoozed'
        );

        const askQuiet = await quietSpellAfterPress(insight, user.id, request, requestLogger);

        return NextResponse.json({
          success: true,
          data: {
            status: 'snoozed',
            until: params.snoozeUntil,
            ...(askQuiet ? { askQuiet: true, recommendationType: insight.detector_id } : {}),
          },
        });
      }

      case 'dismiss': {
        /* "Got it" on a resolved card is this same action. */
        const dismissed = await repository.dismiss(insight.id, user.id, params.dismissReason);
        if (dismissed.error) {
          return pressNotSaved('dismiss', dismissed.error, user.id, insight.id, requestLogger);
        }

        requestLogger.info(
          { userId: user.id, insightId: insight.id, reason: params.dismissReason },
          'Insight dismissed'
        );

        const askQuiet = await quietSpellAfterPress(insight, user.id, request, requestLogger);

        return NextResponse.json({
          success: true,
          data: {
            status: 'dismissed',
            ...(askQuiet ? { askQuiet: true, recommendationType: insight.detector_id } : {}),
          },
        });
      }

      case 'quiet_answer': {
        /*
         * The owner's answer to the one-time question (B-5, SB-2). Ordered so
         * nothing is written for a card that is not hers: auth, Zod, then her
         * own insight row (404 above, `findById(insightId, user.id)`), and only
         * then the flag and the write. The type comes from HER row, never from
         * the request body (tenant-isolation-guard).
         */
        if (!isAdvisorQuietingEnabled()) {
          return NextResponse.json(
            { success: false, error: 'Quieting advice is not switched on.', code: 'quieting_off' },
            { status: 409 }
          );
        }

        /* Guaranteed by the schema's refinement; narrowed here for the type. */
        const answer = params.quietAnswer;
        if (!answer) {
          return NextResponse.json({ success: false, error: 'quietAnswer is required' }, { status: 400 });
        }

        const quietRepo = new AdvisorQuietStateRepository(supabaseServer);
        const answered = await quietRepo.answer(user.id, insight.detector_id, answer, new Date());

        if (answered.error || !answered.data) {
          /* B1-R10: reported to the owner, and nothing more is hidden than before. */
          requestLogger.error(
            { err: answered.error, userId: user.id, insightId: insight.id, recommendationType: insight.detector_id },
            'Could not save the quiet answer'
          );
          return NextResponse.json(
            {
              success: false,
              error: 'Could not save the answer',
              details: process.env.NODE_ENV === 'development' ? String(answered.error) : undefined,
            },
            { status: 500 }
          );
        }

        if (!answered.data.answered) {
          return NextResponse.json(
            { success: false, error: 'There is no open question for this kind of advice.', code: 'no_open_question' },
            { status: 409 }
          );
        }

        const state = answer === 'not_relevant' ? 'quiet_not_relevant' : 'quiet_not_now';

        auditQuiet(AUDIT_EVENTS.BOS_ADVISOR_QUIET_ANSWERED, user.id, insight.id, request, requestLogger, {
          recommendationType: insight.detector_id,
          answer,
        });

        requestLogger.info(
          { userId: user.id, insightId: insight.id, recommendationType: insight.detector_id, state },
          'Quiet question answered'
        );

        /*
         * `{ state }` only (SA ruling on B-4 point 6): both done lines are fixed
         * copy, and the date reaches the client through the next GET's `quiet`.
         */
        return NextResponse.json({ success: true, data: { state } });
      }

      case 'view': {
        /*
         * Two different questions, answered differently.
         *
         * HOW MANY TIMES has this been put in front of the owner — every time,
         * because that is what the number means and what the card's "first time
         * I've seen this" line reads. Detector cooldowns depend on it too.
         *
         * HAS IT BEEN SEEN AT ALL — once. `updateStatus` writes a row into
         * `owner_insight_history`, and repeating that on every dashboard load
         * would bury the actions worth counting (acted, dismissed, snoozed)
         * under a view entry per page load. That history is the only thing that
         * can ever answer "does anyone do anything about what we surface", so
         * it must not be filled with noise.
         */
        await repository.markSurfaced(insight.id, user.id);

        if (insight.status === 'new') {
          await repository.updateStatus(insight.id, user.id, 'viewed');
        }

        return NextResponse.json({
          success: true,
          data: { status: 'viewed' },
        });
      }

      default:
        return NextResponse.json(
          { success: false, error: 'Unknown action' },
          { status: 400 }
        );
    }

  } catch (error) {
    requestLogger.error({ err: error }, 'Failed to process insight action');

    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { success: false, error: 'Invalid parameters', details: error.errors },
        { status: 400 }
      );
    }

    return NextResponse.json(
      {
        success: false,
        error: 'Failed to process action',
        details: process.env.NODE_ENV === 'development' ? String(error) : undefined,
      },
      { status: 500 }
    );
  }
}
