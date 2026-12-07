// app/v2/agents/new/legacyV4AgentGeneration.ts
//
// DEPRECATED (flag NEXT_PUBLIC_USE_V6_AGENT_GENERATION retired 2026-12-06):
// legacy path, kept until removal.
//
// This is the V4 branch of `createAgent()` in ./page.tsx, moved here verbatim
// when the flag was retired. With the flag off, the page generated the agent
// through `/api/generate-agent-v4` (OpenAI 3-stage) instead of the V6
// IntentContract pipeline. The flag was on in every environment, so the page
// now always takes the V6 path and NOTHING CALLS THIS FUNCTION.
//
// The only changes from the inline original: the component's state and refs
// arrive as parameters, the result is returned instead of assigned to
// `agentData`, the "clarificationAnswers with IDs" object (which only this
// request sent) is built here instead of in the page, and the two
// `console.log` calls are Pino `clientLogger.debug` calls (CLAUDE.md rule 3 —
// a new file may not carry `console.*`).
//
// Delete this file (and, if nothing else needs them, `/api/generate-agent-v4`
// and `lib/agentkit/v4/`) when the legacy path is removed. See
// docs/workplans/retire-always-on-feature-flags-workplan.md, follow-up F-3.

import { clientLogger } from '@/lib/logger/client'
import type {
  GenerateAgentV2Response,
  CreateAgentData,
  CreateAgentConfig,
} from '@/components/agent-creation/types/generate-agent-v2'
import { isGenerateAgentV2Success } from '@/components/agent-creation/types/generate-agent-v2'
import { buildCreationModels } from './buildCreationModels'

/** Everything the inline V4 branch read from the page's closure. */
export interface LegacyV4AgentGenerationParams {
  userId: string
  sessionId: string
  agentId: string
  threadId: string | null
  /** true for the enhanced prompt, false for the original prompt. */
  useEnhanced: boolean
  initialPrompt: string | null
  /** The structured Phase 3 enhanced prompt (page state `enhancedPromptData`). */
  enhancedPromptData: unknown
  /** `builderState.enhancedPrompt`. */
  enhancedPromptText: string
  /** `builderState.clarificationAnswers`: stored in creation_metadata, and the
   *  base of the "with IDs" object sent to the API. */
  builderClarificationAnswers: Record<string, unknown>
  requiredServices: string[]
  connectedPlugins: string[]
  /** `enhancedPromptModelRef.current`. */
  enhancedPromptModel: { provider?: string; model?: string }
}

/**
 * @deprecated Legacy V4 agent generation for `/v2/agents/new`. Uncalled since
 * NEXT_PUBLIC_USE_V6_AGENT_GENERATION was retired on 2026-12-06; the page
 * always uses the V6 IntentContract pipeline. Kept until the legacy path is
 * removed — do not call it and do not extend it.
 */
export async function generateAgentDataViaLegacyV4(
  params: LegacyV4AgentGenerationParams
): Promise<CreateAgentData> {
  const {
    userId,
    sessionId,
    agentId,
    threadId,
    useEnhanced,
    initialPrompt,
    enhancedPromptData,
    enhancedPromptText,
    builderClarificationAnswers,
    requiredServices,
    connectedPlugins,
    enhancedPromptModel,
  } = params

  // Build clarificationAnswers with IDs (formerly "Step 1" of the page's
  // createAgent(); only this V4 request used it).
  const clarificationAnswers = {
    ...builderClarificationAnswers,
    agentId,
    sessionId,
    threadId,
    originalPrompt: initialPrompt,
    enhancedPrompt: enhancedPromptText,
    // Include plan_description for use as agent description
    plan_description: (enhancedPromptData as { plan_description?: unknown } | null | undefined)?.plan_description
  }

  // ================================================================
  // V4 FLOW: OpenAI 3-Stage Generation (Existing Flow)
  // ================================================================
  clientLogger.debug({ requiredServices }, 'Calling /api/generate-agent-v4 (OpenAI 3-Stage), passing services_involved for token optimization')
  const generateRes = await fetch('/api/generate-agent-v4', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-user-id': userId,
      'x-session-id': sessionId,
      'x-agent-id': agentId
    },
    body: JSON.stringify({
      // V4 expects 'enhancedPrompt' if we already have it, or 'prompt' for raw
      // Use enhancedPromptData (the structured object) if available, otherwise fallback
      ...(useEnhanced && enhancedPromptData
        ? {
            enhancedPrompt: typeof enhancedPromptData === 'string'
              ? enhancedPromptData
              : JSON.stringify(enhancedPromptData, null, 2)
          }
        : { prompt: initialPrompt }
      ),
      promptType: useEnhanced ? 'enhanced' : 'original',
      clarificationAnswers,
      userId,
      services_involved: requiredServices,  // Pass filtered plugins from Phase 3
      connectedPlugins: connectedPlugins  // Pass connected plugin keys for v4
    })
  })

  const generatedAgent: GenerateAgentV2Response = await generateRes.json()

  if (!isGenerateAgentV2Success(generatedAgent)) {
    throw new Error(generatedAgent.error || 'Failed to generate agent')
  }

  clientLogger.debug({ agentName: generatedAgent.agent.agent_name }, 'Agent generated')

  // Build agent_config metadata
  const agentConfig: CreateAgentConfig = {
    creation_metadata: {
      ai_generated_at: new Date().toISOString(),
      session_id: sessionId,
      agent_id: agentId,
      thread_id: threadId || '',
      prompt_type: useEnhanced ? 'enhanced' : 'original',
      clarification_answers: builderClarificationAnswers,
      version: '2.0',
      platform_version: 'v2.0',
      enhanced_prompt_data: enhancedPromptData, // Structured v9 data
      // Part B: enhanced-prompt provenance (Phase 3 thread). The V4 generator
      // does not expose its resolved model, so agent_generation stays null.
      models: buildCreationModels({
        enhancedPrompt: enhancedPromptModel,
        agentGeneration: null
      })
    },
    ai_context: {
      reasoning: generatedAgent.agent.ai_reasoning || '',
      confidence: generatedAgent.agent.ai_confidence || 0,
      original_prompt: initialPrompt || '',
      enhanced_prompt: enhancedPromptText || '',
      // `any`: verbatim from the original inline branch — the V4 response type
      // does not declare `generated_plan`, which some V4 generators add.
      generated_plan: (generatedAgent.agent as any).generated_plan || ''
    }
  }

  // Build initial agent data (schedule will be set later)
  return {
    ...generatedAgent.agent,
    agent_config: agentConfig,
    schedule_cron: null, // Will be set after scheduling step
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    mode: 'on_demand', // Will be updated if scheduled
    status: 'draft'
  }
}
