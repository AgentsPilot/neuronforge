/**
 * Compile Workflow API Endpoint
 *
 * Converts Logical IR → PILOT_DSL Workflow (deterministic compilation)
 *
 * Flow:
 * 1. Receive Logical IR from client (after user approves plan)
 * 2. Compile IR using LogicalIRCompiler (deterministic, no LLM)
 * 3. Return PILOT_DSL workflow ready for execution
 *
 * This is called AFTER the user approves the workflow plan.
 *
 * Identity: the caller must be signed in, and the user id handed to the
 * compiler is the session user's. A `userId` in the request body is ignored
 * (identity sweep row 17, SA Q2).
 */

import { NextRequest, NextResponse } from 'next/server'
import { createCompiler } from '@/lib/agentkit/v6/compiler/LogicalIRCompiler'
import type { ExtendedLogicalIR } from '@/lib/agentkit/v6/logical-ir/schemas/extended-ir-types'
import type { CompilationResult } from '@/lib/agentkit/v6/compiler/LogicalIRCompiler'
// The type the compiler itself returns. The old `lib/agentkit/v4/types/`
// path no longer exists, which left this import unresolved.
import type { WorkflowStep } from '@/lib/pilot/types/pilot-dsl-types'
import { PluginManagerV2 } from '@/lib/server/plugin-manager-v2'
import { getUser } from '@/lib/auth'
import { createLogger } from '@/lib/logger'

const logger = createLogger({ module: 'V6', route: '/api/v6/compile-workflow' })

// ============================================================================
// Types
// ============================================================================

interface CompileWorkflowRequest {
  ir: ExtendedLogicalIR
  agentId?: string
  availablePlugins?: string[]
}

interface CompileWorkflowResponse {
  success: boolean
  workflow?: {
    workflow_steps: WorkflowStep[]
    metadata: {
      ir_version: string
      goal: string
      compiled_at: string
      compiler_version: string
    }
  }
  errors?: string[]
  warnings?: string[]
  details?: string
  metadata?: {
    compilation_time_ms: number
    rule_used: string
    step_count: number
    deterministic_step_percentage: number
  }
}

// ============================================================================
// POST Handler
// ============================================================================

export async function POST(request: NextRequest) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID()
  const requestLogger = logger.child({ correlationId })
  const startTime = Date.now()

  try {
    const user = await getUser()
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
    }

    requestLogger.info({ userId: user.id }, 'Compile workflow request received')

    const body: CompileWorkflowRequest = await request.json()

    // Validate request
    if (!body.ir) {
      requestLogger.warn({ userId: user.id }, 'Missing IR')
      return NextResponse.json(
        {
          success: false,
          errors: ['Logical IR is required']
        } as CompileWorkflowResponse,
        { status: 400 }
      )
    }

    // Validate IR structure
    if (!body.ir.ir_version || !body.ir.goal || !body.ir.data_sources || !body.ir.delivery) {
      requestLogger.warn({ userId: user.id }, 'Invalid IR structure')
      return NextResponse.json(
        {
          success: false,
          errors: ['Invalid IR structure - missing required fields']
        } as CompileWorkflowResponse,
        { status: 400 }
      )
    }

    // STEP 1: Get PluginManagerV2 instance
    const pluginManager = await PluginManagerV2.getInstance()
    requestLogger.debug(
      { pluginCount: Object.keys(pluginManager.getAvailablePlugins()).length },
      'PluginManager initialized'
    )

    // STEP 2: Create compiler with rules and plugin manager
    const compiler = await createCompiler(pluginManager)
    requestLogger.debug({ ruleCount: compiler.getRules().length }, 'Compiler created')

    // STEP 3: Pre-compilation validation
    const validation = await compiler.validateBeforeCompilation(body.ir)

    if (!validation.valid) {
      requestLogger.warn(
        { errorCount: validation.errors.length, warningCount: validation.warnings.length },
        'Pre-compilation validation failed'
      )
      return NextResponse.json(
        {
          success: false,
          errors: validation.errors,
          warnings: validation.warnings
        } as CompileWorkflowResponse,
        { status: 400 }
      )
    }

    if (validation.warnings.length > 0) {
      requestLogger.warn({ warningCount: validation.warnings.length }, 'Pre-compilation validation warnings')
    }

    // STEP 4: Compile IR to workflow

    // Get available plugin names from PluginManager if not provided
    const availablePlugins = body.availablePlugins || Object.keys(pluginManager.getAvailablePlugins())

    const compilationResult: CompilationResult = await compiler.compile(body.ir, {
      available_plugins: availablePlugins,
      plugin_manager: pluginManager,
      // The session user, never a request-supplied id.
      user_id: user.id,
      agent_id: body.agentId
    })

    if (!compilationResult.success || !compilationResult.workflow) {
      requestLogger.warn(
        { errorCount: compilationResult.errors?.length ?? 0 },
        'Compilation failed'
      )
      return NextResponse.json(
        {
          success: false,
          errors: compilationResult.errors || ['Compilation failed'],
          warnings: compilationResult.warnings
        } as CompileWorkflowResponse,
        { status: 500 }
      )
    }

    // Calculate total time
    const totalTime = Date.now() - startTime

    // Return success response
    const response: CompileWorkflowResponse = {
      success: true,
      workflow: compilationResult.workflow,
      warnings: [...(validation.warnings || []), ...(compilationResult.warnings || [])],
      metadata: compilationResult.metadata
    }

    requestLogger.info(
      {
        userId: user.id,
        agentId: body.agentId,
        ruleUsed: compilationResult.metadata?.rule_used,
        stepCount: compilationResult.metadata?.step_count,
        deterministicStepPercentage: compilationResult.metadata?.deterministic_step_percentage,
        duration: totalTime
      },
      'Workflow compiled'
    )

    return NextResponse.json(response, { status: 200 })
  } catch (error) {
    requestLogger.error({ err: error, duration: Date.now() - startTime }, 'Error compiling workflow')

    return NextResponse.json(
      {
        success: false,
        errors: ['Internal server error'],
        details: process.env.NODE_ENV === 'development'
          ? (error instanceof Error ? error.message : String(error))
          : undefined
      } as CompileWorkflowResponse,
      { status: 500 }
    )
  }
}

// ============================================================================
// OPTIONS Handler (for CORS)
// ============================================================================

export async function OPTIONS(request: NextRequest) {
  return new NextResponse(null, {
    status: 200,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization'
    }
  })
}
