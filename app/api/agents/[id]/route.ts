// app/api/agents/[id]/route.ts - FIXED with timezone-safe schedule updates
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { createAuthenticatedServerClient } from '@/lib/supabaseServerAuth';
import { auditLog } from '@/lib/services/AuditTrailService';
import { generateDiff } from '@/lib/audit/diff';
import { preparePluginTokens } from '@/lib/services/PluginTokenService';
import { createLogger } from '@/lib/logger';

const logger = createLogger({ module: 'API', route: '/api/agents/[id]' });

// Initialize Supabase client with Service Role Key
const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

// GET /api/agents/[id] - Retrieve a specific agent
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  let requestLogger = logger.child({ correlationId, method: 'GET' });

  try {
    const { id } = await params;
    requestLogger.debug({ agentId: id }, 'Fetching agent');

    // Use createAuthenticatedServerClient for consistent auth
    const supabase = await createAuthenticatedServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();

    if (authError || !user) {
      requestLogger.warn('Unauthorized request - no session');
      return NextResponse.json(
        {
          success: false,
          error: 'Unauthorized - Please authenticate',
        },
        { status: 401 }
      );
    }

    const agentId = id;
    const userId = user.id;

    if (!agentId) {
      return NextResponse.json(
        { success: false, error: 'Agent ID is required' },
        { status: 400 }
      );
    }

    requestLogger = requestLogger.child({ agentId, userId });

    // Query the agent from Supabase
    const { data: agent, error } = await supabase
      .from('agents')
      .select('*')
      .eq('id', agentId)
      .eq('user_id', userId)
      .maybeSingle();

    if (error) {
      requestLogger.error({ err: error }, 'Agent query failed');
      return NextResponse.json(
        { 
          success: false, 
          error: 'Database query failed',
          details: process.env.NODE_ENV === 'development' ? {
            message: error.message,
            details: error.details,
            hint: error.hint,
            code: error.code
          } : 'Database query failed'
        },
        { status: 500 }
      );
    }

    if (!agent) {
      requestLogger.info('Agent not found or not owned');
      return NextResponse.json(
        { success: false, error: 'Agent not found or access denied' },
        { status: 404 }
      );
    }

    // Auto-refresh plugin tokens for this agent's required plugins
    let pluginRefreshResults: {
      ready: string[];
      failed: string[];
    } | null = null;

    if (agent.plugins_required && Array.isArray(agent.plugins_required) && agent.plugins_required.length > 0) {
      requestLogger.debug({ plugins: agent.plugins_required }, 'Preparing plugin tokens');

      try {
        pluginRefreshResults = await preparePluginTokens(userId, agent.plugins_required);
        requestLogger.debug(
          { ready: pluginRefreshResults.ready, failed: pluginRefreshResults.failed },
          'Plugin token preparation complete'
        );
      } catch (refreshError) {
        requestLogger.warn({ err: refreshError }, 'Plugin token preparation failed (non-blocking)');
      }
    }

    requestLogger.info('Agent fetched');

    return NextResponse.json({
      success: true,
      agent: agent,
      pluginRefresh: pluginRefreshResults
    });

  } catch (error) {
    requestLogger.error({ err: error }, 'Unexpected error in GET /api/agents/[id]');
    
    return NextResponse.json(
      { 
        success: false, 
        error: 'Internal server error',
        details: process.env.NODE_ENV === 'development' ? {
          message: error instanceof Error ? error.message : String(error),
          stack: error instanceof Error ? error.stack : undefined
        } : 'An unexpected error occurred'
      },
      { status: 500 }
    );
  }
}

// PUT /api/agents/[id] - Update a specific agent with TIMEZONE-SAFE schedule updates
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  let requestLogger = logger.child({ correlationId, method: 'PUT' });

  try {
    const { id } = await params;
    requestLogger.debug({ agentId: id }, 'Updating agent');

    // Use createAuthenticatedServerClient for consistent auth
    const authSupabase = await createAuthenticatedServerClient();
    const { data: { user }, error: authError } = await authSupabase.auth.getUser();

    if (authError || !user) {
      requestLogger.warn('Unauthorized request - no session');
      return NextResponse.json(
        {
          success: false,
          error: 'Unauthorized - Please authenticate',
        },
        { status: 401 }
      );
    }

    const agentId = id;
    const userId = user.id;
    const body = await request.json();
    const { agent: agentData } = body;

    if (!agentId) {
      return NextResponse.json(
        { success: false, error: 'Agent ID is required' },
        { status: 400 }
      );
    }

    if (!agentData) {
      return NextResponse.json(
        { success: false, error: 'Agent data is required' },
        { status: 400 }
      );
    }

    requestLogger = requestLogger.child({ agentId, userId });
    requestLogger.debug(
      {
        scheduleCron: agentData.schedule_cron,
        mode: agentData.mode,
        insightsEnabled: agentData.insights_enabled,
      },
      'Agent update received'
    );

    // Verify the agent exists and user owns it
    const { data: existingAgent, error: fetchError } = await supabase
      .from('agents')
      .select('*')
      .eq('id', agentId)
      .eq('user_id', userId)
      .maybeSingle();
    
    if (fetchError) {
      requestLogger.error({ err: fetchError }, 'Failed to read existing agent');
      return NextResponse.json(
        { success: false, error: 'Database error' },
        { status: 500 }
      );
    }

    if (!existingAgent) {
      return NextResponse.json(
        { success: false, error: 'Agent not found or access denied' },
        { status: 404 }
      );
    }

    // Convert ai_reasoning array to string if it exists
    const aiReasoning = agentData.ai_reasoning 
      ? Array.isArray(agentData.ai_reasoning) 
        ? agentData.ai_reasoning.join('\n')
        : agentData.ai_reasoning
      : null;

    // CRITICAL FIX: Handle schedule updates with timezone safety
    let scheduleUpdateResult = null;
    const hasScheduleChanges = (
      agentData.schedule_cron !== existingAgent.schedule_cron ||
      agentData.mode !== existingAgent.mode ||
      (agentData.timezone || 'UTC') !== (existingAgent.timezone || 'UTC')
    );

    if (hasScheduleChanges && agentData.mode === 'scheduled' && agentData.schedule_cron) {
      requestLogger.info(
        {
          oldScheduleCron: existingAgent.schedule_cron,
          newScheduleCron: agentData.schedule_cron,
          oldTimezone: existingAgent.timezone,
          newTimezone: agentData.timezone || 'UTC',
        },
        'Schedule changes detected - using timezone-safe update'
      );
      
      // Use our timezone-safe function for schedule updates
      const { data: scheduleResult, error: scheduleError } = await supabase
        .rpc('update_agent_schedule_safe', {
          agent_uuid: agentId,
          new_cron: agentData.schedule_cron,
          new_timezone: agentData.timezone || 'UTC'
        });

      if (scheduleError) {
        requestLogger.error({ err: scheduleError }, 'Schedule update failed');
        return NextResponse.json(
          { 
            success: false, 
            error: 'Failed to update schedule with timezone conversion',
            details: scheduleError.message
          },
          { status: 500 }
        );
      }

      scheduleUpdateResult = scheduleResult;
      requestLogger.info({ scheduleResult }, 'Timezone-safe schedule update completed');
    }

    // Prepare update data for non-schedule fields
    // Only include fields that are explicitly provided in agentData
    const updateData: any = {};

    if (agentData.agent_name !== undefined) updateData.agent_name = agentData.agent_name;
    if (agentData.description !== undefined) updateData.description = agentData.description;
    if (agentData.system_prompt !== undefined) updateData.system_prompt = agentData.system_prompt;
    if (agentData.user_prompt !== undefined) updateData.user_prompt = agentData.user_prompt;
    if (agentData.input_schema !== undefined) updateData.input_schema = agentData.input_schema;
    if (agentData.output_schema !== undefined) updateData.output_schema = agentData.output_schema;
    if (agentData.connected_plugins !== undefined) updateData.connected_plugins = agentData.connected_plugins;
    if (agentData.plugins_required !== undefined) updateData.plugins_required = agentData.plugins_required;
    if (agentData.workflow_steps !== undefined) updateData.workflow_steps = agentData.workflow_steps;
    if (agentData.generated_plan !== undefined) updateData.generated_plan = agentData.generated_plan;
    if (agentData.detected_categories !== undefined) updateData.detected_categories = agentData.detected_categories;
    if (agentData.trigger_conditions !== undefined) updateData.trigger_conditions = agentData.trigger_conditions;
    if (agentData.ai_reasoning !== undefined) updateData.ai_reasoning = Array.isArray(agentData.ai_reasoning) ? agentData.ai_reasoning.join('\n') : agentData.ai_reasoning;
    if (agentData.ai_confidence !== undefined) updateData.ai_confidence = agentData.ai_confidence;
    if (agentData.created_from_prompt !== undefined) updateData.created_from_prompt = agentData.created_from_prompt;
    if (agentData.ai_generated_at !== undefined) updateData.ai_generated_at = new Date(agentData.ai_generated_at).toISOString();
    if (agentData.status !== undefined) updateData.status = agentData.status;
    if (agentData.agent_config !== undefined) updateData.agent_config = agentData.agent_config || null;
    if (agentData.insights_enabled !== undefined) updateData.insights_enabled = agentData.insights_enabled;
    if (agentData.production_ready !== undefined) updateData.production_ready = agentData.production_ready;
    if (agentData.hourly_rate_usd !== undefined) updateData.hourly_rate_usd = agentData.hourly_rate_usd;

    // CRITICAL FIX: Only include mode field if explicitly provided
    // The timezone-safe function only updates schedule_cron, timezone, and next_run
    // We must separately update the mode field if it's being changed
    if (agentData.mode !== undefined) {
      updateData.mode = agentData.mode;
    }

    // Only include schedule_cron and timezone if we didn't use the safe function
    // (because the safe function already updated those fields)
    if (!scheduleUpdateResult) {
      if (agentData.schedule_cron !== undefined) updateData.schedule_cron = agentData.schedule_cron;
      if (agentData.timezone !== undefined) updateData.timezone = agentData.timezone;
    }

    requestLogger.debug({ fields: Object.keys(updateData) }, 'Update data prepared');

    // Update the agent with non-schedule fields
    const { data: updatedAgent, error: updateError } = await supabase
      .from('agents')
      .update(updateData)
      .eq('id', agentId)
      .eq('user_id', userId)
      .select('*')
      .single();

    if (updateError) {
      requestLogger.error({ err: updateError }, 'Failed to update agent');
      return NextResponse.json(
        { 
          success: false, 
          error: 'Failed to update agent',
          details: process.env.NODE_ENV === 'development' ? {
            message: updateError.message,
            details: updateError.details,
            hint: updateError.hint,
            code: updateError.code
          } : 'Database update failed'
        },
        { status: 500 }
      );
    }

    requestLogger.info(
      {
        scheduleCron: updatedAgent.schedule_cron,
        mode: updatedAgent.mode,
        nextRun: updatedAgent.next_run,
        timezone: updatedAgent.timezone,
        usedScheduleFunction: !!scheduleUpdateResult,
      },
      'Agent updated'
    );

    // 📚 Memory System Phase 7: Store intent example on production approval
    // When an agent is approved for production, store its intent as a few-shot example
    if (agentData.production_ready === true && !existingAgent.production_ready) {
      try {
        const { getIntentExampleRepository } = await import('@/lib/repositories/IntentExampleRepository');
        const { supabaseServer } = await import('@/lib/supabaseServer');

        // Extract intent contract from agent_config if available
        const intentContract = updatedAgent.agent_config?.ai_context?.intent_contract;
        const pluginsUsed = updatedAgent.connected_plugins || [];
        const userPrompt = updatedAgent.user_prompt || updatedAgent.created_from_prompt || '';

        if (intentContract && pluginsUsed.length > 0 && userPrompt) {
          const intentExampleRepo = getIntentExampleRepository(supabaseServer);

          // Normalize user input (remove PII-like content)
          const normalizedPrompt = userPrompt
            .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/g, '[EMAIL]')
            .replace(/\b\d{3}[-.]?\d{3}[-.]?\d{4}\b/g, '[PHONE]')
            .substring(0, 500); // Limit length

          // Detect category from plugins
          let category: string | undefined;
          const pluginList = pluginsUsed.map((p: string) => p.toLowerCase());
          if (pluginList.some((p: string) => ['hubspot', 'salesforce', 'pipedrive'].includes(p))) {
            category = 'crm';
          } else if (pluginList.some((p: string) => ['slack', 'discord', 'teams'].includes(p))) {
            category = 'notification';
          } else if (pluginList.some((p: string) => ['gmail', 'outlook'].includes(p))) {
            category = 'email';
          } else if (pluginList.some((p: string) => ['google-sheets', 'airtable', 'notion'].includes(p))) {
            category = 'data-sync';
          }

          // Get calibration iterations from history if available
          const calibrationIterations = updatedAgent.agent_config?.calibration_iterations || 1;

          intentExampleRepo.upsert({
            userInputNormalized: normalizedPrompt,
            intentContract,
            pluginSet: pluginsUsed,
            calibrationIterations,
            category,
          }).then(({ data, error }) => {
            if (error) {
              requestLogger.debug({ err: error }, 'Intent example storage failed (non-blocking)');
            } else {
              requestLogger.debug({ intentExample: data }, 'Intent example stored');
            }
          });
        }
      } catch (intentError) {
        // Non-blocking
        requestLogger.debug({ err: intentError }, 'Intent example extraction failed (non-blocking)');
      }
    }

    // 📝 Audit Trail: Log agent update with change tracking (non-blocking)
    try {
      const changes = generateDiff(existingAgent, updatedAgent);

      if (changes && Object.keys(changes).length > 0) {
        auditLog({
          action: 'AGENT_UPDATED',
          entityType: 'agent',
          entityId: agentId,
          userId: userId,
          resourceName: updatedAgent.agent_name || 'Unnamed Agent',
          changes,
          details: {
            fields_changed: Object.keys(changes).length,
            critical_change: !!(changes.status || changes.schedule_cron || changes.mode),
            status_changed: !!changes.status,
            schedule_changed: !!changes.schedule_cron,
            mode_changed: !!changes.mode
          },
          severity: (changes.status || changes.mode) ? 'warning' : 'info',
          request
        }).catch(err => {
          requestLogger.error({ err }, 'Audit log failed (non-blocking)');
        });
      }
    } catch (auditError) {
      requestLogger.error({ err: auditError }, 'Audit trail error (non-blocking)');
    }

    return NextResponse.json({
      success: true,
      agent: updatedAgent,
      message: 'Agent updated successfully',
      scheduleUpdate: scheduleUpdateResult
    });

  } catch (error) {
    requestLogger.error({ err: error }, 'Error in PUT /api/agents/[id]');
    return NextResponse.json(
      { 
        success: false, 
        error: 'Internal server error',
        details: process.env.NODE_ENV === 'development' ? error instanceof Error ? error.message : String(error) : undefined
      },
      { status: 500 }
    );
  }
}

// DELETE /api/agents/[id] - Delete a specific agent
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  let requestLogger = logger.child({ correlationId, method: 'DELETE' });

  try {
    const { id } = await params;
    requestLogger.debug({ agentId: id }, 'Deleting agent');

    // Use createAuthenticatedServerClient for consistent auth
    const authSupabase = await createAuthenticatedServerClient();
    const { data: { user }, error: authError } = await authSupabase.auth.getUser();

    if (authError || !user) {
      requestLogger.warn('Unauthorized request - no session');
      return NextResponse.json(
        {
          success: false,
          error: 'Unauthorized - Please authenticate',
        },
        { status: 401 }
      );
    }

    const agentId = id;
    const userId = user.id;

    if (!agentId) {
      return NextResponse.json(
        { success: false, error: 'Agent ID is required' },
        { status: 400 }
      );
    }

    requestLogger = requestLogger.child({ agentId, userId });

    // Verify the agent exists and user owns it - fetch more details for audit trail
    const { data: existingAgent, error: fetchError } = await supabase
      .from('agents')
      .select('id, user_id, agent_name, mode, status, created_at')
      .eq('id', agentId)
      .eq('user_id', userId)
      .maybeSingle();
    
    if (fetchError) {
      requestLogger.error({ err: fetchError }, 'Failed to read existing agent');
      return NextResponse.json(
        { success: false, error: 'Database error' },
        { status: 500 }
      );
    }

    if (!existingAgent) {
      return NextResponse.json(
        { success: false, error: 'Agent not found or access denied' },
        { status: 404 }
      );
    }

    // Get execution stats before deletion (for audit trail)
    const { count: executionCount } = await supabase
      .from('agent_executions')
      .select('*', { count: 'exact', head: true })
      .eq('agent_id', agentId);

    // Delete the agent
    const { error: deleteError } = await supabase
      .from('agents')
      .delete()
      .eq('id', agentId)
      .eq('user_id', userId);

    if (deleteError) {
      requestLogger.error({ err: deleteError }, 'Failed to delete agent');
      return NextResponse.json(
        { success: false, error: 'Failed to delete agent' },
        { status: 500 }
      );
    }

    requestLogger.info('Agent deleted');

    // 📝 Audit Trail: Log agent deletion (non-blocking)
    auditLog({
      action: 'AGENT_DELETED',
      entityType: 'agent',
      entityId: agentId,
      userId: userId,
      resourceName: existingAgent.agent_name || 'Unnamed Agent',
      details: {
        mode: existingAgent.mode,
        status: existingAgent.status,
        total_executions: executionCount || 0,
        created_at: existingAgent.created_at,
        permanently_deleted: true
      },
      severity: 'warning', // Deletion is always a warning-level event
      request
    }).catch(err => {
      requestLogger.error({ err }, 'Audit log failed (non-blocking)');
    });

    return NextResponse.json({
      success: true,
      message: 'Agent deleted successfully'
    });

  } catch (error) {
    requestLogger.error({ err: error }, 'Error in DELETE /api/agents/[id]');
    return NextResponse.json(
      { 
        success: false, 
        error: 'Internal server error',
        details: process.env.NODE_ENV === 'development' ? error instanceof Error ? error.message : String(error) : undefined
      },
      { status: 500 }
    );
  }
}