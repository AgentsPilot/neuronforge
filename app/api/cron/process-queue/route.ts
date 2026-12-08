// /app/api/cron/process-queue/route.ts
// Worker endpoint called by Upstash QStash to process agent execution jobs
//
// Reachable without a session on purpose: QStash calls it, not a user. The
// `agent_id` and `user_id` come from the job body, which is trusted only
// because `verifySignatureAppRouter` checks the QStash signature. The wrapper
// is applied in EVERY environment (see the `POST` export at the end). Without
// both signing keys the library throws when this module loads, so the handler
// never runs unverified; CI's build sets placeholder keys for that reason.
//
// A signed job is still checked against its owner: the agent is looked up by
// `agent_id` AND `user_id` before anything is written, and every write below is
// scoped to that `user_id`.
//
// Refusal convention (SA-approved for QStash receivers only): a job that can
// never succeed (a malformed body, or no agent for this owner) answers 489 with
// the header `Upstash-NonRetryable-Error: true`. QStash then skips the
// remaining retries and moves the message to its Dead Letter Queue (Upstash
// docs: QStash > Features > Retry > "Non-Retryable Error"). Every other non-2xx
// reply is retried, so a transient failure answers 500.
//
// Identity sweep § D: reviewed public route. Changing how identity is derived
// here needs a new review.

import { NextRequest, NextResponse } from 'next/server';
import { verifySignatureAppRouter } from '@upstash/qstash/nextjs';
import { createServerClient } from '@supabase/ssr';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import parser from 'cron-parser';
import { runAgentWithContext } from '@/lib/utils/runAgentWithContext';
import { runAgentKit } from '@/lib/agentkit/runAgentKit'; // NEW: AgentKit execution
import { createLogger, type Logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const maxDuration = 60; // 60 seconds max (Vercel Pro limit)

const logger = createLogger({ module: 'ProcessQueueAPI' });

// Create Supabase client (service role: QStash has no user session). Moving the
// calls below to repositories is a recorded follow-up (CLAUDE.md rule 1).
const supabase = createServerClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  {
    cookies: {
      get: () => undefined,
      set: () => {},
      remove: () => {},
    },
  }
);

/**
 * The job body. Ids are UUIDs because the only sender is our own publisher;
 * a malformed id must be refused here rather than reach Postgres as a type
 * error, which would be classed as retryable. Unknown keys are stripped.
 */
const jobSchema = z.object({
  agent_id: z.string().uuid(),
  user_id: z.string().uuid(),
  execution_id: z.string().uuid(),
  execution_type: z.enum(['manual', 'scheduled']),
  use_agentkit: z.boolean().optional(),
  cron_expression: z.string().optional(),
  timezone: z.string().optional(),
  input_variables: z.record(z.unknown()).optional(),
  override_user_prompt: z.string().optional(),
});

type AgentJob = z.infer<typeof jobSchema>;

/** The agent columns this file reads. `select('*')` keeps the full row for the legacy runner. */
interface QueueAgentRow {
  id: string;
  user_id: string;
  status: string | null;
  agent_name: string;
  system_prompt?: string;
  enhanced_prompt?: string;
  user_prompt: string;
  plugins_required?: string[] | null;
  input_schema?: unknown;
  output_schema?: unknown;
  trigger_condintion?: unknown;
}

/** What the runners hand back; only these two fields are read here. */
type ExecutionOutcome = { success?: boolean; send_status?: string } & Record<string, unknown>;

const REFUSED_STATUS = 489;

/** The non-retryable refusal (see the header). Generic in every environment. */
function refuseJob(): NextResponse {
  return NextResponse.json(
    { success: false, error: 'Job refused' },
    { status: REFUSED_STATUS, headers: { 'Upstash-NonRetryable-Error': 'true' } }
  );
}

/**
 * Calculate the next run time for a cron expression
 */
function calculateNextRun(cronExpression: string, timezone: string, log: Logger): Date {
  try {
    const interval = parser.parseExpression(cronExpression, {
      tz: timezone,
      currentDate: new Date(),
    });
    return interval.next().toDate();
  } catch (error) {
    log.warn({ err: error }, 'Invalid cron expression; next run falls back to one hour');
    // Fallback: schedule for 1 hour from now
    return new Date(Date.now() + 60 * 60 * 1000);
  }
}

/**
 * Update the owner's agent_executions row with current status. A row that
 * does not exist for this owner is left alone: a scheduled message reuses one
 * execution_id on every tick, so no row is guaranteed.
 */
async function updateExecution(
  executionId: string,
  userId: string,
  updates: {
    status?: 'pending' | 'running' | 'completed' | 'failed';
    started_at?: string;
    completed_at?: string;
    result?: unknown;
    error_message?: string;
    execution_duration_ms?: number;
    progress?: number;
    retry_count?: number;
  },
  log: Logger
) {
  try {
    const { error } = await supabase
      .from('agent_executions')
      .update({
        ...updates,
        updated_at: new Date().toISOString(),
      })
      .eq('id', executionId)
      .eq('user_id', userId);

    if (error) {
      log.error({ err: error, executionId }, 'Failed to update execution');
    }
  } catch (error) {
    log.error({ err: error, executionId }, 'Error updating execution');
  }
}

/**
 * Insert execution log entry
 */
async function insertExecutionLog(
  executionId: string,
  agentId: string,
  userId: string,
  level: 'info' | 'error' | 'warning',
  message: string,
  phase: string,
  log: Logger
) {
  try {
    const { error } = await supabase.from('agent_execution_logs').insert({
      execution_id: executionId,
      agent_id: agentId,
      user_id: userId,
      timestamp: new Date().toISOString(),
      level,
      message,
      phase
    });

    if (error) {
      log.error({ err: error, executionId }, 'Failed to insert execution log');
    }
  } catch (error) {
    log.error({ err: error, executionId }, 'Error inserting execution log');
  }
}

/**
 * Update agent stats (legacy support)
 */
async function updateAgentStats(agentId: string, userId: string, success: boolean, log: Logger) {
  try {
    const { error } = await supabase.rpc('increment_agent_stats', {
      agent_id_input: agentId,
      user_id_input: userId,
      success,
    });

    if (error) {
      log.error({ err: error, agentId }, 'Failed to update agent stats');
    }
  } catch (error) {
    log.error({ err: error, agentId }, 'Error updating agent stats');
  }
}

/**
 * Update the owner's agents row with last_run and next_run
 */
async function updateAgentRunTimes(
  agentId: string,
  userId: string,
  lastRun: Date,
  cronExpression: string | undefined,
  timezone: string | undefined,
  log: Logger
) {
  try {
    const updates: { last_run: string; updated_at: string; next_run?: string } = {
      last_run: lastRun.toISOString(),
      updated_at: new Date().toISOString(),
    };

    // Calculate next_run for scheduled agents
    if (cronExpression) {
      updates.next_run = calculateNextRun(cronExpression, timezone || 'UTC', log).toISOString();
    }

    const { error } = await supabase
      .from('agents')
      .update(updates)
      .eq('id', agentId)
      .eq('user_id', userId);

    if (error) {
      log.error({ err: error, agentId }, 'Failed to update agent run times');
    }
  } catch (error) {
    log.error({ err: error, agentId }, 'Error updating agent run times');
  }
}

/**
 * The job's agent, if it belongs to the job's owner. `null` means no such
 * agent for this owner (a refusal); a database error throws, so the reply is a
 * retryable 500 rather than a refusal that would drop a legitimate job.
 */
async function findOwnedAgent(agentId: string, userId: string): Promise<QueueAgentRow | null> {
  const { data, error } = await supabase
    .from('agents')
    .select('*')
    .eq('id', agentId)
    .eq('user_id', userId)
    .maybeSingle();

  if (error) {
    throw new Error(`Agent lookup failed: ${error.message}`);
  }
  return (data as QueueAgentRow | null) ?? null;
}

/**
 * Main job processor function. Receives an agent already proven to belong to
 * the job's owner.
 */
async function processAgentJob(job: AgentJob, agent: QueueAgentRow, log: Logger) {
  const { agent_id, user_id, execution_id, execution_type, cron_expression, timezone } = job;
  const startTime = new Date();

  log.info({ agentId: agent_id, executionId: execution_id, userId: user_id, executionType: execution_type }, 'Job started');

  try {
    // 1. Mark execution as running
    await updateExecution(execution_id, user_id, {
      status: 'running',
      started_at: startTime.toISOString(),
      progress: 0,
    }, log);

    await insertExecutionLog(
      execution_id,
      agent_id,
      user_id,
      'info',
      `Starting ${execution_type} execution`,
      'initialization',
      log
    );

    // 2. Validate agent is still active
    if (agent.status === 'archived' || agent.status === 'inactive') {
      throw new Error(`Agent is ${agent.status} and cannot be executed`);
    }

    await insertExecutionLog(
      execution_id,
      agent_id,
      user_id,
      'info',
      `Executing agent: ${agent.agent_name}`,
      'execution',
      log
    );

    // 3. Execute the agent using AgentKit or legacy system
    const useAgentKit = job.use_agentkit || false;
    log.info({ agentId: agent_id, useAgentKit }, 'Executing agent');

    // Update progress before execution
    await updateExecution(execution_id, user_id, { progress: 25 }, log);

    let executionResult: ExecutionOutcome;

    if (useAgentKit) {
      // NEW: Execute with OpenAI AgentKit

      // Fetch agent_configurations for input values
      const { data: agentConfig } = await supabase
        .from('agent_configurations')
        .select('input_values, input_schema')
        .eq('agent_id', agent_id)
        .eq('user_id', user_id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      const userInput = job.override_user_prompt || agent.user_prompt;
      const inputValues = agentConfig?.input_values || {};

      log.debug({ inputCount: Object.keys(inputValues).length }, 'AgentKit input values loaded');

      // Generate session ID for analytics tracking (UUID format)
      const sessionId = uuidv4()

      const agentkitResult = await runAgentKit(
        user_id,
        {
          id: agent.id,
          agent_name: agent.agent_name,
          system_prompt: agent.system_prompt,
          enhanced_prompt: agent.enhanced_prompt,
          user_prompt: agent.user_prompt,
          plugins_required: agent.plugins_required || [],
          input_schema: agent.input_schema || agentConfig?.input_schema,
          output_schema: agent.output_schema,
          trigger_condintion: agent.trigger_condintion // Pass notification preference
        },
        userInput,
        inputValues, // Pass input values from agent_configurations
        sessionId // Pass session ID for analytics tracking
      );

      // Convert AgentKit result to legacy format for compatibility
      executionResult = {
        success: agentkitResult.success,
        message: agentkitResult.response,
        agentkit: true,
        iterations: agentkitResult.iterations,
        toolCalls: agentkitResult.toolCalls,
        tokensUsed: agentkitResult.tokensUsed,
        send_status: agentkitResult.success ? '✅ Completed' : '❌ Failed'
      };
    } else {
      // Legacy execution with runAgentWithContext
      executionResult = await runAgentWithContext({
        supabase,
        agent,
        userId: user_id,
        input_variables: job.input_variables || {},
        override_user_prompt: job.override_user_prompt,
      });
    }

    // Update progress after execution
    await updateExecution(execution_id, user_id, { progress: 75 }, log);

    // 4. Calculate execution duration
    const endTime = new Date();
    const executionDurationMs = endTime.getTime() - startTime.getTime();

    // 5. Mark execution as completed
    await updateExecution(execution_id, user_id, {
      status: 'completed',
      completed_at: endTime.toISOString(),
      result: executionResult,
      execution_duration_ms: executionDurationMs,
      progress: 100,
    }, log);

    await insertExecutionLog(
      execution_id,
      agent_id,
      user_id,
      'info',
      `Execution completed successfully in ${executionDurationMs}ms`,
      'completion',
      log
    );

    // 6. Update agent's last_run and next_run times
    await updateAgentRunTimes(agent_id, user_id, endTime, cron_expression, timezone, log);

    // 7. Update stats with proper success detection
    // Use AgentKit's success field if available, otherwise fall back to send_status
    const success = executionResult?.success !== undefined
      ? executionResult.success
      : (executionResult?.send_status?.startsWith('✅') ||
         executionResult?.send_status?.startsWith('📧') ||
         executionResult?.send_status?.startsWith('🚨')) === true;

    await updateAgentStats(agent_id, user_id, success, log);

    log.info({ agentId: agent_id, executionId: execution_id, durationMs: executionDurationMs }, 'Job completed');

    return {
      success: true,
      executionId: execution_id,
      duration: executionDurationMs,
      result: executionResult,
    };

  } catch (error) {
    const endTime = new Date();
    const executionDurationMs = endTime.getTime() - startTime.getTime();
    const errorMessage = error instanceof Error ? error.message : 'Unknown error occurred';

    log.error({ err: error, agentId: agent_id, executionId: execution_id, durationMs: executionDurationMs }, 'Job failed');

    // Update execution as failed
    await updateExecution(execution_id, user_id, {
      status: 'failed',
      completed_at: endTime.toISOString(),
      error_message: errorMessage,
      execution_duration_ms: executionDurationMs,
    }, log);

    await insertExecutionLog(
      execution_id,
      agent_id,
      user_id,
      'error',
      `Execution failed: ${errorMessage}`,
      'error',
      log
    );

    // Still update agent's last_run time even on failure
    await updateAgentRunTimes(agent_id, user_id, endTime, cron_expression, timezone, log);

    // Update stats for failed execution
    await updateAgentStats(agent_id, user_id, false, log);

    // Re-throw error for QStash retry handling
    throw error;
  }
}

/**
 * POST handler - Called by QStash to process a job
 */
async function handler(req: NextRequest) {
  const correlationId = req.headers.get('x-correlation-id') || crypto.randomUUID();
  const log = logger.child({
    correlationId,
    qstashMessageId: req.headers.get('upstash-message-id') ?? undefined,
  });

  // 1. Parse and validate the whole body. Neither failure reads the database,
  // and neither log line carries the body or the Zod issues (they echo values).
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    log.warn({ event: 'process_queue_job_refused', reason: 'invalid_body' }, 'Job refused');
    return refuseJob();
  }

  const parsed = jobSchema.safeParse(rawBody);
  if (!parsed.success) {
    log.warn({ event: 'process_queue_job_refused', reason: 'invalid_body' }, 'Job refused');
    return refuseJob();
  }
  const job = parsed.data;

  try {
    // Extract QStash retry count from headers
    const retryCount = parseInt(req.headers.get('upstash-retried') || '0', 10);
    const isRetry = retryCount > 0;

    log.info({
      agentId: job.agent_id,
      executionId: job.execution_id,
      executionType: job.execution_type,
      retryCount,
      isRetry,
    }, 'Job received');

    // 2. Ownership pre-check, before ANY write (retry bookkeeping included).
    const agent = await findOwnedAgent(job.agent_id, job.user_id);
    if (!agent) {
      log.warn(
        { event: 'process_queue_job_refused', reason: 'agent_not_found', agentId: job.agent_id, executionId: job.execution_id },
        'Job refused'
      );
      return refuseJob();
    }

    // 3. Update execution with retry count
    if (isRetry) {
      await updateExecution(job.execution_id, job.user_id, {
        retry_count: retryCount,
        status: 'running',
      }, log);

      await insertExecutionLog(
        job.execution_id,
        job.agent_id,
        job.user_id,
        'warning',
        `Retry attempt ${retryCount}/3 after previous failure`,
        'retry',
        log
      );
    }

    // 4. Process the job
    const result = await processAgentJob(job, agent, log);

    return NextResponse.json(result);

  } catch (error) {
    log.error({ err: error, agentId: job.agent_id, executionId: job.execution_id }, 'Job processing error');

    return NextResponse.json(
      {
        success: false,
        error: 'Failed to process job',
        details: process.env.NODE_ENV === 'development'
          ? (error instanceof Error ? error.message : 'Unknown error')
          : undefined,
      },
      { status: 500 } // Will trigger QStash retry
    );
  }
}

// Verify the QStash signature in every environment (see the header).
export const POST = verifySignatureAppRouter(handler);
