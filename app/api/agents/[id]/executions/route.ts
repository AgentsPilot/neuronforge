// app/api/agents/[id]/executions/route.ts
// Get executions for an agent with optional token enrichment
//
// Identity comes from the session cookie only (identity sweep B1). No header,
// query or body value is read as the caller's id.
//
// Service role on purpose: both repositories and the `execution_metrics` read
// use the service-role client, so RLS is bypassed. The boundary is the
// ownership pre-check `findById(agentId, user.id)`; every later read is by the
// owned agent's id or by the ids of its executions. The direct
// `execution_metrics` read is tracked for a repository move (FU-2).

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getUser } from '@/lib/auth';
import { createLogger } from '@/lib/logger';
import { AgentRepository, ExecutionRepository } from '@/lib/repositories';
import { supabaseServer } from '@/lib/supabaseServer';
import { booleanParam } from '@/lib/validation/booleanParam';

const logger = createLogger({ module: 'API', route: '/api/agents/[id]/executions' });

// Create repository instances with supabaseServer for server-side operations
const agentRepository = new AgentRepository(supabaseServer);
const executionRepository = new ExecutionRepository(supabaseServer);

const paramsSchema = z.object({ id: z.string().uuid() });

// Default (strip) mode: unknown parameters are ignored, never read.
const executionsQuerySchema = z.object({
  limit: z.coerce.number().int().positive().max(1000).optional(),
  includeTokens: booleanParam(false),
});

// GET /api/agents/[id]/executions - Get executions for agent
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const startTime = Date.now();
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

    const { searchParams } = new URL(request.url);
    const parsedQuery = executionsQuerySchema.safeParse({
      limit: searchParams.get('limit') ?? undefined,
      includeTokens: searchParams.get('includeTokens') ?? undefined,
    });
    if (!parsedQuery.success) {
      requestLogger.warn({ userId: user.id }, 'Invalid query parameters');
      return NextResponse.json(
        {
          success: false,
          error: 'Invalid query parameters',
          details: process.env.NODE_ENV === 'development' ? parsedQuery.error.flatten() : undefined,
        },
        { status: 400 }
      );
    }
    const { limit, includeTokens } = parsedQuery.data;

    requestLogger = requestLogger.child({ userId: user.id, agentId: parsedParams.data.id, includeTokens });
    requestLogger.info('Executions request received');

    // Ownership pre-check (tenant-isolation-guard Step 2). An error is treated
    // as not-owned, and a missing or not-owned agent get the same 404.
    const { data: agent, error: agentError } = await agentRepository.findById(parsedParams.data.id, user.id);

    if (agentError || !agent) {
      requestLogger.warn({ err: agentError }, 'Agent not found or not owned');
      return NextResponse.json({ success: false, error: 'Agent not found' }, { status: 404 });
    }
    const agentId = agent.id;

    // Get executions using repository
    const { data: executions, error: execError } = await executionRepository.findByAgentId(agentId, user.id);

    if (execError) {
      requestLogger.error({ err: execError }, 'Failed to fetch executions');
      return NextResponse.json(
        { success: false, error: 'Failed to fetch executions' },
        { status: 500 }
      );
    }

    let resultExecutions = executions || [];

    // Apply limit if provided (in memory, as before; see FU-6)
    if (limit) {
      resultExecutions = resultExecutions.slice(0, limit);
    }

    // Enrich with execution_metrics data (ROI: time_saved_seconds, total_items)
    if (resultExecutions.length > 0) {
      const executionIds = resultExecutions.map(e => e.id);
      const { data: metricsData, error: metricsError } = await supabaseServer
        .from('execution_metrics')
        .select('execution_id, total_items, time_saved_seconds, manual_time_per_item_seconds')
        .in('execution_id', executionIds);

      if (metricsError) {
        requestLogger.warn({ err: metricsError }, 'Failed to fetch execution_metrics (non-blocking)');
      } else if (metricsData && metricsData.length > 0) {
        // Build map for quick lookup
        const metricsMap = new Map(metricsData.map(m => [m.execution_id, m]));

        // Merge metrics into logs.metrics for backward compatibility with PerformanceTrends
        resultExecutions = resultExecutions.map(execution => {
          const metrics = metricsMap.get(execution.id);
          if (!metrics) return execution;

          const logs = (execution.logs || {}) as any;
          return {
            ...execution,
            logs: {
              ...logs,
              metrics: {
                ...(logs.metrics || {}),
                total_items: metrics.total_items,
                time_saved_seconds: metrics.time_saved_seconds,
                manual_time_per_item_seconds: metrics.manual_time_per_item_seconds,
              },
            },
          };
        });

        requestLogger.debug({ metricsCount: metricsData.length }, 'Execution metrics enrichment complete');
      }
    }

    // Enrich with token data if requested
    if (includeTokens && resultExecutions.length > 0) {
      requestLogger.debug('Enriching executions with token data');

      // Find executions missing token data
      const executionsNeedingTokenData = resultExecutions.filter(execution => {
        const logs = execution.logs as any;
        const hasCompleteTokenData =
          logs?.tokensUsed?.total &&
          logs?.tokensUsed?.prompt &&
          logs?.tokensUsed?.completion;
        return !hasCompleteTokenData;
      });

      if (executionsNeedingTokenData.length > 0) {
        const executionIds = executionsNeedingTokenData.map(e => e.id);

        // Batch fetch the caller's token data for these executions (via the repository)
        const { data: tokenData, error: tokenError } =
          await executionRepository.getTokenUsageByExecutionIds(executionIds, user.id);

        if (tokenError) {
          requestLogger.warn({ err: tokenError }, 'Failed to fetch token data (non-blocking)');
        } else if (tokenData) {
          // Build map of token data by execution ID
          const tokenDataByExecutionId = new Map<string, typeof tokenData>();
          tokenData.forEach((record) => {
            if (!tokenDataByExecutionId.has(record.execution_id)) {
              tokenDataByExecutionId.set(record.execution_id, []);
            }
            tokenDataByExecutionId.get(record.execution_id)!.push(record);
          });

          // Enrich executions with token data
          resultExecutions = resultExecutions.map(execution => {
            const logs = execution.logs as any;
            const hasCompleteTokenData =
              logs?.tokensUsed?.total &&
              logs?.tokensUsed?.prompt &&
              logs?.tokensUsed?.completion;

            if (hasCompleteTokenData) {
              return execution;
            }

            const tokenRecords = tokenDataByExecutionId.get(execution.id);
            if (tokenRecords && tokenRecords.length > 0) {
              const inputTokens = tokenRecords.reduce((sum, record) => sum + (record.input_tokens || 0), 0);
              const outputTokens = tokenRecords.reduce((sum, record) => sum + (record.output_tokens || 0), 0);
              const totalTokens = inputTokens + outputTokens;

              return {
                ...execution,
                logs: {
                  ...(logs || {}),
                  tokensUsed: {
                    ...(logs?.tokensUsed || {}),
                    prompt: logs?.tokensUsed?.prompt || inputTokens,
                    completion: logs?.tokensUsed?.completion || outputTokens,
                    total: logs?.tokensUsed?.total || totalTokens,
                    _source: logs?.tokensUsed?.adjusted ? 'agent_executions_with_fallback' : 'token_usage_table_batched'
                  }
                }
              };
            }

            return execution;
          });

          requestLogger.debug({ enrichedCount: executionsNeedingTokenData.length }, 'Token enrichment complete');
        }
      }
    }

    const duration = Date.now() - startTime;
    requestLogger.info({ duration, count: resultExecutions.length }, 'Executions request completed');

    return NextResponse.json({
      success: true,
      executions: resultExecutions,
    });
  } catch (error) {
    const duration = Date.now() - startTime;
    requestLogger.error({ err: error, duration }, 'Executions request failed');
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