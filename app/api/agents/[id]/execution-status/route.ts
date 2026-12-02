// app/api/agents/[id]/execution-status/route.ts
// Whether an agent is running, its latest run and its next scheduled run.
//
// Identity comes from the session cookie only (identity sweep B1, U-2): the
// handler had no session check before. No header, query or body value is read
// as the caller's id.
//
// Service role on purpose: `agentRepository` and the execution helpers bypass
// RLS. The boundary is the ownership pre-check `findById(agentId, user.id)`,
// which runs before any `agent_executions` read.

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getUser } from '@/lib/auth';
import { createLogger } from '@/lib/logger';
import { agentRepository } from '@/lib/repositories';
import { getLatestExecution, getRunningExecutions } from '@/lib/database/executionHelpers';
import { calculateNextRun, formatNextRun } from '@/lib/utils/scheduleFormatter';

const logger = createLogger({ module: 'API', route: '/api/agents/[id]/execution-status' });

const paramsSchema = z.object({ id: z.string().uuid() });

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  let requestLogger = logger.child({ correlationId });

  try {
    const user = await getUser();
    if (!user) {
      requestLogger.warn('Unauthorized request - no session');
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const parsedParams = paramsSchema.safeParse(await params);
    if (!parsedParams.success) {
      requestLogger.warn({ userId: user.id }, 'Invalid agent id');
      return NextResponse.json({ success: false, error: 'Invalid agent id' }, { status: 400 });
    }
    requestLogger = requestLogger.child({ userId: user.id, agentId: parsedParams.data.id });

    // Ownership pre-check (tenant-isolation-guard Step 2). An error is treated
    // as not-owned, and a missing or not-owned agent get the same 404.
    const { data: agent, error: agentError } = await agentRepository.findById(parsedParams.data.id, user.id);
    if (agentError || !agent) {
      requestLogger.warn({ err: agentError }, 'Agent not found or not owned');
      return NextResponse.json({ success: false, error: 'Agent not found' }, { status: 404 });
    }

    // Check executions from agent_executions table (QStash-based system)
    const { data: runningExecutions, error: runningError } = await getRunningExecutions(agent.id);
    const { data: latestExecution, error: latestError } = await getLatestExecution(agent.id);

    // Non-blocking, as before: a failed read reports "not running" / no latest run.
    if (runningError) requestLogger.warn({ err: runningError }, 'Failed to read running executions');
    if (latestError) requestLogger.warn({ err: latestError }, 'Failed to read latest execution');

    // Determine if agent is actually running
    const isRunning = !!runningExecutions && runningExecutions.length > 0;

    // Calculate next run for scheduled agents
    let nextRun: Date | null = null;
    let nextRunFormatted = 'On demand';

    if (agent.mode === 'scheduled' && agent.schedule_cron) {
      nextRun = calculateNextRun(agent.schedule_cron, agent.timezone || 'UTC');
      nextRunFormatted = formatNextRun(nextRun, agent.timezone || 'UTC');
    }

    requestLogger.debug(
      { isRunning, runningCount: runningExecutions?.length || 0 },
      'Execution status computed'
    );

    return NextResponse.json({
      success: true,
      isRunning,
      latestExecution,
      runningExecutions: runningExecutions || [],
      nextRun: nextRun?.toISOString() || null,
      nextRunFormatted,
      agentMode: agent.mode,
      agentStatus: agent.status,
    });
  } catch (error) {
    requestLogger.error({ err: error }, 'Error getting execution status');
    return NextResponse.json(
      {
        success: false,
        error: 'Internal server error',
        details: process.env.NODE_ENV === 'development'
          ? (error instanceof Error ? error.message : String(error))
          : undefined,
      },
      { status: 500 }
    );
  }
}
