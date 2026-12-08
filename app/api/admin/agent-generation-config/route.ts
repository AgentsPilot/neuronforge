// app/api/admin/agent-generation-config/route.ts
// Admin API for managing agent generation configuration

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

import { requireAdmin } from '@/lib/admin/requireAdminRoute';
import { createLogger } from '@/lib/logger';
import { ANTHROPIC_MODELS } from '@/lib/ai/providers/anthropicProvider';

const logger = createLogger({ module: 'AgentGenerationConfigAdminAPI' });
const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

// Disable caching
export const dynamic = 'force-dynamic';
export const revalidate = 0;

/**
 * GET /api/admin/agent-generation-config
 *
 * Fetch agent generation configuration settings
 */
export async function GET() {
  // No request object on this handler, so the correlation id is generated
  // rather than propagated.
  const requestLogger = logger.child({ correlationId: crypto.randomUUID() });

  try {
    // Admin gate. Nothing above this line may touch a request body,
    // the database, a job queue, or an outbound message (FR-5).
    const gate = await requireAdmin(requestLogger);
    if (gate instanceof NextResponse) return gate;

    // Fetch configuration from system_settings_config
    const { data: settings, error } = await supabase
      .from('system_settings_config')
      .select('key, value')
      .like('key', 'agent_generation_%');

    if (error) {
      requestLogger.error({ err: error }, 'Error fetching agent generation config');
      return NextResponse.json(
        { success: false, error: 'Failed to fetch configuration' },
        { status: 500 }
      );
    }

    // Fetch available models from ai_model_pricing
    const { data: pricedModels, error: modelsError } = await supabase
      .from('ai_model_pricing')
      .select('provider, model_name, input_cost_per_token, output_cost_per_token')
      .is('retired_date', null)
      .order('provider')
      .order('model_name');

    if (modelsError) {
      requestLogger.error({ err: modelsError }, 'Error fetching available models');
    }

    // `ai_model_pricing` keeps retired Claude rows with `retired_date` unset so
    // the cost of past calls can still be looked up, but a retired id answers
    // 404 on every request — offering one lets an admin save a dead model into
    // live V6 generation settings. `ANTHROPIC_MODELS` is the provider's list of
    // callable ids, so for Anthropic only priced rows that are also in it are
    // offered. Every other provider is unchanged. Same rule as
    // /api/admin/orchestration-config (RETIRED_CLAUDE_MODELS_WORKPLAN R-2).
    const callableAnthropicModels = new Set<string>(Object.values(ANTHROPIC_MODELS));
    const models = (pricedModels ?? []).filter(
      (m) => m.provider !== 'anthropic' || callableAnthropicModels.has(m.model_name)
    );

    // Parse settings into structured config with defaults
    const config = {
      requirements: {
        provider: 'openai',
        model: 'gpt-4o-mini',
        temperature: 0.0
      },
      semantic: {
        provider: 'anthropic',
        model: 'claude-opus-4-6',
        temperature: 0.3
      },
      formalization: {
        provider: 'anthropic',
        model: 'claude-opus-4-6',
        temperature: 0.0
      }
    };

    // Override defaults with database values if they exist
    if (settings && settings.length > 0) {
      settings.forEach((setting) => {
        const { key, value } = setting;

        // Parse JSON values (model names are stored as JSON strings)
        let parsedValue;
        try {
          parsedValue = JSON.parse(value);
        } catch {
          // If not JSON, use as-is (for numbers)
          parsedValue = isNaN(Number(value)) ? value : Number(value);
        }

        // Map database keys to config structure
        if (key === 'agent_generation_phase_requirements_provider') config.requirements.provider = parsedValue;
        if (key === 'agent_generation_phase_requirements_model') config.requirements.model = parsedValue;
        if (key === 'agent_generation_phase_requirements_temperature') config.requirements.temperature = Number(parsedValue);

        if (key === 'agent_generation_phase_semantic_provider') config.semantic.provider = parsedValue;
        if (key === 'agent_generation_phase_semantic_model') config.semantic.model = parsedValue;
        if (key === 'agent_generation_phase_semantic_temperature') config.semantic.temperature = Number(parsedValue);

        if (key === 'agent_generation_phase_formalization_provider') config.formalization.provider = parsedValue;
        if (key === 'agent_generation_phase_formalization_model') config.formalization.model = parsedValue;
        if (key === 'agent_generation_phase_formalization_temperature') config.formalization.temperature = Number(parsedValue);
      });
    }

    return NextResponse.json({
      success: true,
      config,
      available_models: models
    });
  } catch (error) {
    requestLogger.error({ err: error }, 'Failed to fetch agent generation configuration');
    return NextResponse.json(
      { success: false, error: 'Internal server error' },
      { status: 500 }
    );
  }
}

/**
 * PUT /api/admin/agent-generation-config
 *
 * Update agent generation configuration settings
 */
export async function PUT(request: NextRequest) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId });

  try {
    // Admin gate. Nothing above this line may touch a request body,
    // the database, a job queue, or an outbound message (FR-5).
    const gate = await requireAdmin(requestLogger);
    if (gate instanceof NextResponse) return gate;

    const body = await request.json();
    const { config } = body;

    if (!config) {
      return NextResponse.json(
        { success: false, error: 'Missing config in request body' },
        { status: 400 }
      );
    }

    // Prepare settings to update
    const settingsToUpdate = [
      // Phase 0: Requirements
      {
        key: 'agent_generation_phase_requirements_provider',
        value: JSON.stringify(config.requirements.provider),
        category: 'agent_generation',
        description: 'LLM provider for requirements extraction phase (openai or anthropic)'
      },
      {
        key: 'agent_generation_phase_requirements_model',
        value: JSON.stringify(config.requirements.model),
        category: 'agent_generation',
        description: 'LLM model for requirements extraction phase'
      },
      {
        key: 'agent_generation_phase_requirements_temperature',
        value: config.requirements.temperature.toString(),
        category: 'agent_generation',
        description: 'Temperature for requirements extraction (0.0 = deterministic)'
      },

      // Phase 1: Semantic
      {
        key: 'agent_generation_phase_semantic_provider',
        value: JSON.stringify(config.semantic.provider),
        category: 'agent_generation',
        description: 'LLM provider for semantic planning phase (openai or anthropic)'
      },
      {
        key: 'agent_generation_phase_semantic_model',
        value: JSON.stringify(config.semantic.model),
        category: 'agent_generation',
        description: 'LLM model for semantic planning phase'
      },
      {
        key: 'agent_generation_phase_semantic_temperature',
        value: config.semantic.temperature.toString(),
        category: 'agent_generation',
        description: 'Temperature for semantic planning (higher for reasoning)'
      },

      // Phase 3: Formalization
      {
        key: 'agent_generation_phase_formalization_provider',
        value: JSON.stringify(config.formalization.provider),
        category: 'agent_generation',
        description: 'LLM provider for IR formalization phase (openai or anthropic)'
      },
      {
        key: 'agent_generation_phase_formalization_model',
        value: JSON.stringify(config.formalization.model),
        category: 'agent_generation',
        description: 'LLM model for IR formalization phase'
      },
      {
        key: 'agent_generation_phase_formalization_temperature',
        value: config.formalization.temperature.toString(),
        category: 'agent_generation',
        description: 'Temperature for IR formalization (0.0 = mechanical precision)'
      }
    ];

    // Update each setting in database
    for (const setting of settingsToUpdate) {
      const { error } = await supabase
        .from('system_settings_config')
        .upsert(
          {
            key: setting.key,
            value: setting.value,
            category: setting.category,
            description: setting.description,
            updated_at: new Date().toISOString()
          },
          { onConflict: 'key' }
        );

      if (error) {
        requestLogger.error({ err: error, settingKey: setting.key }, 'Failed to update agent generation setting');
        return NextResponse.json(
          { success: false, error: `Failed to update ${setting.key}` },
          { status: 500 }
        );
      }
    }

    return NextResponse.json({ success: true, message: 'Configuration updated successfully' });
  } catch (error) {
    requestLogger.error({ err: error }, 'Failed to update agent generation configuration');
    return NextResponse.json(
      { success: false, error: 'Internal server error' },
      { status: 500 }
    );
  }
}
