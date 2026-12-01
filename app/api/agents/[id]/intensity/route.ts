// app/api/agents/[id]/intensity/route.ts
// API endpoint to get agent intensity breakdown
//
// Identity comes from the session cookie only (identity sweep B1). No header,
// query or body value is read as the caller's id.
//
// Service role on purpose: `supabaseServer` and `agentRepository` bypass RLS.
// The boundary is the ownership pre-check `findById(agentId, user.id)`, which
// runs before any metrics read, the metrics insert and the breakdown. The
// direct `agent_intensity_metrics` and `token_usage` reads are tracked for a
// repository move (FU-2).

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getUser } from '@/lib/auth';
import { createLogger } from '@/lib/logger';
import { agentRepository } from '@/lib/repositories';
import { supabaseServer } from '@/lib/supabaseServer';
import {
  calculateCreationMultiplier,
  calculateExecutionMultiplier,
  calculateCombinedMultiplier,
  DEFAULT_INTENSITY_METRICS,
} from '@/lib/types/intensity';
// Phase 6: Removed EXECUTION_WEIGHTS import - now using database-driven weights
import type {
  IntensityBreakdown,
  IntensityComponentScores,
  CreationComponentScores,
  AgentIntensityMetrics,
} from '@/lib/types/intensity';
import { AISConfigService } from '@/lib/services/AISConfigService';
import { SystemConfigService } from '@/lib/services/SystemConfigService';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Logger } from '@/lib/logger';

const logger = createLogger({ module: 'API', route: '/api/agents/[id]/intensity' });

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
    // as not-owned, and a missing or not-owned agent get the same 404. It also
    // loads the design data the breakdown needs.
    const { data: agent, error: agentError } = await agentRepository.findById(parsedParams.data.id, user.id);

    if (agentError || !agent) {
      requestLogger.warn({ err: agentError }, 'Agent not found or not owned');
      return NextResponse.json({ success: false, error: 'Agent not found' }, { status: 404 });
    }

    // Run metrics and routing config queries in parallel (both independent after agent check)
    const [metricsResult, routingConfig] = await Promise.all([
      supabaseServer
        .from('agent_intensity_metrics')
        .select('*')
        .eq('agent_id', agent.id)
        .single(),
      SystemConfigService.getRoutingConfig(supabaseServer),
    ]);

    const { data: metrics, error: metricsError } = metricsResult;

    if (metricsError || !metrics) {
      // Initialize metrics if they don't exist. Identity goes AFTER the spread
      // so a default can never overwrite it; `agent_id` is the checked row's id.
      const { data: newMetrics, error: insertError } = await supabaseServer
        .from('agent_intensity_metrics')
        .insert({
          ...DEFAULT_INTENSITY_METRICS,
          agent_id: agent.id,
          user_id: user.id,
        })
        .select()
        .single();

      if (insertError || !newMetrics) {
        requestLogger.error({ err: insertError }, 'Unable to initialize intensity metrics');
        return NextResponse.json(
          { success: false, error: 'Unable to initialize intensity metrics' },
          { status: 500 }
        );
      }

      // Use newly created metrics
      const breakdown = await buildIntensityBreakdown(
        supabaseServer,
        newMetrics as AgentIntensityMetrics,
        agent,
        requestLogger
      );

      return NextResponse.json({
        ...breakdown,
        routing_config: {
          lowThreshold: routingConfig.lowThreshold,
          mediumThreshold: routingConfig.mediumThreshold,
          anthropicEnabled: routingConfig.anthropicEnabled,
        }
      });
    }

    // Build and return breakdown with routing config (already fetched in parallel above)
    const breakdown = await buildIntensityBreakdown(
      supabaseServer,
      metrics as AgentIntensityMetrics,
      agent,
      requestLogger
    );

    return NextResponse.json({
      ...breakdown,
      routing_config: {
        lowThreshold: routingConfig.lowThreshold,
        mediumThreshold: routingConfig.mediumThreshold,
        anthropicEnabled: routingConfig.anthropicEnabled,
      }
    });

  } catch (error) {
    requestLogger.error({ err: error }, 'Error fetching agent intensity');
    // No `details` on this body: the success payload has its own `details`
    // object, which the agent page reads without checking `ok`.
    return NextResponse.json(
      { success: false, error: 'Internal server error' },
      { status: 500 }
    );
  }
}

/**
 * Build intensity breakdown from metrics
 */
async function buildIntensityBreakdown(
  supabase: SupabaseClient,
  metrics: AgentIntensityMetrics,
  // `any`: the agent row is read with `select('*')` and its design columns are
  // JSON that may arrive as a string or parsed; each is narrowed below.
  agent: any,
  log: Logger
): Promise<IntensityBreakdown> {
  // CRITICAL FIX: Get creation tokens from token_usage table
  // agent_intensity_metrics.total_tokens_used only includes execution tokens
  // We need to add creation tokens for accurate total

  // Phase 6: Run all independent queries in parallel for performance
  const [creationTokenResult, executionWeights, creationWeights, ranges] = await Promise.all([
    // ✅ FIX: Fetch ALL creation token records and sum them (not just one with .maybeSingle())
    supabase
      .from('token_usage')
      .select('input_tokens, output_tokens')
      .eq('agent_id', agent.id)
      .eq('activity_type', 'agent_creation'),
    // Load weights from database (no more hardcoded constants!)
    AISConfigService.getExecutionWeights(supabase),
    AISConfigService.getCreationWeights(supabase),
    AISConfigService.getRanges(supabase),
  ]);

  const { data: creationTokenRecords, error: creationError } = creationTokenResult;

  // Sum ALL creation token records
  const creationTokens = creationTokenRecords
    ? creationTokenRecords.reduce((sum, record) => sum + (record.input_tokens || 0) + (record.output_tokens || 0), 0)
    : 0;

  if (creationError) {
    log.warn({ err: creationError }, 'Could not fetch creation tokens');
  } else {
    log.debug(
      { creationTokenRecordCount: creationTokenRecords?.length || 0, creationTokens },
      'Creation tokens summed'
    );
  }

  // Parse agent design data
  const workflowSteps = typeof agent.workflow_steps === 'string'
    ? JSON.parse(agent.workflow_steps)
    : (agent.workflow_steps || []);
  const connectedPlugins = typeof agent.connected_plugins === 'string'
    ? JSON.parse(agent.connected_plugins)
    : (agent.connected_plugins || []);
  const inputSchema = typeof agent.input_schema === 'string'
    ? JSON.parse(agent.input_schema)
    : (agent.input_schema || []);
  const outputSchema = typeof agent.output_schema === 'string'
    ? JSON.parse(agent.output_schema)
    : (agent.output_schema || []);
  const triggerConditions = typeof agent.trigger_conditions === 'string'
    ? JSON.parse(agent.trigger_conditions)
    : (agent.trigger_conditions || {});

  // Note: AIS ranges already fetched in parallel above

  // Calculate design dimension scores using database-driven ranges
  const workflowScore = AISConfigService.normalize(workflowSteps.length, ranges.creation_workflow_steps);
  const pluginScore = AISConfigService.normalize(connectedPlugins.length, ranges.creation_plugins);
  const ioFieldCount = inputSchema.length + outputSchema.length;
  const ioScore = AISConfigService.normalize(ioFieldCount, ranges.creation_io_fields);

  let triggerBonus = 0;
  let triggerType = 'on-demand';
  if (triggerConditions.schedule_cron) {
    triggerBonus = 1;
    triggerType = 'scheduled';
  }
  if (triggerConditions.event_triggers && triggerConditions.event_triggers.length > 0) {
    triggerBonus = 2;
    triggerType = 'event-based';
  }

  // Handle null values for agents created before three-score migration
  const creation_score = metrics.creation_score ?? 5.0;
  const creation_complexity_score = metrics.creation_complexity_score ?? 5.0;
  const creation_token_efficiency_score = metrics.creation_token_efficiency_score ?? 5.0;
  const execution_score = metrics.execution_score ?? metrics.intensity_score; // Fallback to old score
  const combined_score = metrics.combined_score ?? metrics.intensity_score; // Fallback to old score

  // Creation component scores (4 dimensions) - Phase 6: Database-driven weights
  const creationComponents: CreationComponentScores = {
    workflow_structure: {
      score: workflowScore,
      weight: creationWeights.workflow,
      weighted_score: workflowScore * creationWeights.workflow,
    },
    plugin_diversity: {
      score: pluginScore,
      weight: creationWeights.plugins,
      weighted_score: pluginScore * creationWeights.plugins,
    },
    io_schema: {
      score: ioScore,
      weight: creationWeights.io_schema,
      weighted_score: ioScore * creationWeights.io_schema,
    },
    trigger_type: {
      score: triggerBonus,
      weight: 0.0, // Bonus, not weighted
      weighted_score: 0,
    },
  };

  // Execution component scores (5 components - includes memory) - Phase 6: Database-driven weights
  const executionComponents: IntensityComponentScores = {
    token_complexity: {
      score: metrics.token_complexity_score,
      weight: executionWeights.tokens,
      weighted_score: metrics.token_complexity_score * executionWeights.tokens,
    },
    execution_complexity: {
      score: metrics.execution_complexity_score,
      weight: executionWeights.execution,
      weighted_score: metrics.execution_complexity_score * executionWeights.execution,
    },
    plugin_complexity: {
      score: metrics.plugin_complexity_score,
      weight: executionWeights.plugins,
      weighted_score: metrics.plugin_complexity_score * executionWeights.plugins,
    },
    workflow_complexity: {
      score: metrics.workflow_complexity_score,
      weight: executionWeights.workflow,
      weighted_score: metrics.workflow_complexity_score * executionWeights.workflow,
    },
    memory_complexity: {
      score: metrics.memory_complexity_score ?? 0,
      weight: executionWeights.memory,
      weighted_score: (metrics.memory_complexity_score ?? 0) * executionWeights.memory,
    },
  };

  return {
    // === THREE SCORES ===
    creation_score: creation_score,
    execution_score: execution_score,
    combined_score: combined_score,

    creation_multiplier: calculateCreationMultiplier(creation_score),
    execution_multiplier: calculateExecutionMultiplier(execution_score),
    combined_multiplier: calculateCombinedMultiplier(combined_score),

    // DEPRECATED: Keep for backward compatibility
    overall_score: combined_score,
    pricing_multiplier: calculateCombinedMultiplier(combined_score),

    // === COMPONENT BREAKDOWNS ===
    creation_components: creationComponents,
    execution_components: executionComponents,

    details: {
      creation_stats: {
        creation_tokens_used: metrics.creation_tokens_used || 0,
        total_creation_cost_usd: metrics.total_creation_cost_usd || 0,
        creation_complexity_score: creation_complexity_score,
        creation_efficiency_score: creation_token_efficiency_score,
      },
      design_stats: {
        workflow_steps: workflowSteps.length,
        connected_plugins: connectedPlugins.length,
        input_fields: inputSchema.length,
        output_fields: outputSchema.length,
        trigger_type: triggerType,
      },
      token_stats: {
        avg_tokens_per_run: metrics.avg_tokens_per_run,
        peak_tokens: metrics.peak_tokens_single_run,
        total_tokens_execution_only: metrics.total_tokens_used, // Execution tokens only (old field)
        total_tokens_creation: creationTokens, // Creation tokens from token_usage table
        total_tokens: metrics.total_tokens_used + creationTokens, // ACCURATE TOTAL (execution + creation)
        input_output_ratio: metrics.input_output_ratio,
      },
      execution_stats: {
        total_executions: metrics.total_executions,
        success_rate: metrics.success_rate,
        avg_duration_ms: metrics.avg_execution_duration_ms,
        avg_iterations: metrics.avg_iterations_per_run,
      },
      plugin_stats: {
        unique_plugins: metrics.unique_plugins_used,
        avg_plugins_per_run: metrics.avg_plugins_per_run,
        total_calls: metrics.total_plugin_calls,
        orchestration_overhead_ms: metrics.tool_orchestration_overhead_ms,
      },
      workflow_stats: {
        workflow_steps: metrics.workflow_steps_count,
        branches: metrics.conditional_branches_count,
        loops: metrics.loop_iterations_count,
        parallel_executions: metrics.parallel_execution_count,
      },
      memory_stats: {
        avg_memory_tokens_per_run: metrics.avg_memory_tokens_per_run ?? 0,
        memory_token_ratio: metrics.memory_token_ratio ?? 0,
        memory_entry_count: metrics.memory_entry_count ?? 0,
        memory_type_diversity: metrics.memory_type_diversity ?? 0,
      },
    },
  };
}
