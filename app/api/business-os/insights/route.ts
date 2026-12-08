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

const actionSchema = z.object({
  insightId: z.string().uuid(),
  action: z.enum(['run', 'automate', 'snooze', 'dismiss', 'view']),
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

    let insights;
    if (params.status) {
      const result = await repository.findByStatus(user.id, params.status, params.limit);
      insights = result.data || [];
    } else {
      const result = await repository.findActive(user.id, params.limit);
      insights = result.data || [];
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
      correlatedInsights = correlatedResult.data || [];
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
      myDayData = await workFeed.getMyDayData(user.id);
    }

    requestLogger.info(
      {
        userId: user.id,
        insightCount: insights.length,
        correlatedCount: correlatedInsights?.length || 0,
        hasHealthSummary: !!healthSummary,
        maturityLevel: vectorMaturity?.maturityLevel,
        litVectors: vectorMaturity?.litCount,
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

        await repository.snooze(insight.id, user.id, new Date(params.snoozeUntil));

        requestLogger.info(
          { userId: user.id, insightId: insight.id, until: params.snoozeUntil },
          'Insight snoozed'
        );

        return NextResponse.json({
          success: true,
          data: { status: 'snoozed', until: params.snoozeUntil },
        });
      }

      case 'dismiss': {
        await repository.dismiss(insight.id, user.id, params.dismissReason);

        requestLogger.info(
          { userId: user.id, insightId: insight.id, reason: params.dismissReason },
          'Insight dismissed'
        );

        return NextResponse.json({
          success: true,
          data: { status: 'dismissed' },
        });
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
