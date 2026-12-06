/**
 * Insight Automations Cron Job — RETIRED LANE, kept as a no-op that says so.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS DID, AND WHY IT NO LONGER DOES IT
 *
 * It ran every five minutes (`vercel.json`), read `insight_automations`, ran
 * each due row's detector, and enqueued the resulting work — client messages —
 * with no person present at any point.
 *
 * `insight_automations` holds 0 rows and always has, so nothing was ever sent.
 * But an empty table is not a policy: one inserted row would have started
 * unapproved client messages on a five-minute cadence, and
 * `enqueue_insight_actions` is the single action `ACTION_CEILINGS` caps at
 * `act_on_approval` permanently, precisely because it writes to named people.
 *
 * The lane also duplicated one that IS adopted. The install route moved to
 * `installAutomation` and the owner's own agent estate, and recorded why: "two
 * standing rules for one press is how this product gets two senders for one
 * job." Running both is the duplicate-sender hazard this platform has produced
 * once already.
 *
 * `AutomationManager.runAutomation` now refuses by RUNG — see the note there —
 * so every due row is skipped with `beyond_autonomy_ceiling` and the run record
 * shows it. The endpoint, its auth, its run record and its stats stay exactly
 * as they were, which is what makes the refusal visible rather than silent.
 *
 * STILL SCHEDULED, deliberately for now. Removing the entry from `vercel.json`
 * is a deployment change and belongs to the env-change protocol, not to a code
 * edit; until then this answers honestly and cheaply against an empty table.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @see docs/INSIGHT_SYSTEM_PLAN.md
 * @see lib/business-os/insight/act/actionCeilings.ts
 */

import { NextRequest, NextResponse } from 'next/server';
import { createLogger } from '@/lib/logger';
import { isAuthorizedCronRequest } from '@/lib/cron/cronAuth';
import { withCronRunRecord } from '@/lib/cron/cronRunRecorder';
import { supabaseServer } from '@/lib/supabaseServer';
import { AutomationManager } from '@/lib/business-os/insight/automation';

const logger = createLogger({ module: 'InsightAutomationsCron' });

// Cron auth: lib/cron/cronAuth.ts, fail-closed (PROD-1b, A5).

interface AutomationStats {
  automationsChecked: number;
  automationsExecuted: number;
  automationsSkipped: number;
  automationsFailed: number;
  totalItemsProcessed: number;
  totalValueImpact: number;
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

  try {
    requestLogger.info('Starting insight automations cron job');

    const stats: AutomationStats = {
      automationsChecked: 0,
      automationsExecuted: 0,
      automationsSkipped: 0,
      automationsFailed: 0,
      totalItemsProcessed: 0,
      totalValueImpact: 0,
    };

    const manager = new AutomationManager(supabaseServer);

    // Get and run due automations
    const results = await manager.runDueAutomations();

    // Aggregate stats
    for (const result of results) {
      stats.automationsChecked++;

      switch (result.status) {
        case 'executed':
          stats.automationsExecuted++;
          stats.totalItemsProcessed += result.itemsProcessed || 0;
          stats.totalValueImpact += result.valueImpact || 0;
          break;
        case 'skipped':
          stats.automationsSkipped++;
          break;
        case 'failed':
          stats.automationsFailed++;
          break;
      }
    }

    const duration = Date.now() - startTime;

    requestLogger.info(
      {
        duration,
        stats,
      },
      'Insight automations cron job completed'
    );

    return NextResponse.json({
      success: true,
      data: {
        duration,
        ...stats,
      },
    });

  } catch (error) {
    const duration = Date.now() - startTime;
    requestLogger.error({ err: error, duration }, 'Insight automations cron job failed');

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
export const GET = withCronRunRecord('insight-automations', runJob);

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
