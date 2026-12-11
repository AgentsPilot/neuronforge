/**
 * StepExecutor - Execute individual workflow steps
 *
 * Responsibilities:
 * - Route step execution based on type (action, llm_decision, transform, etc.)
 * - Execute plugin actions via PluginExecuterV2
 * - Execute LLM decisions via AgentKit
 * - Handle data transformations
 * - Track execution metrics
 *
 * @module lib/orchestrator/StepExecutor
 */

import { SupabaseClient } from '@supabase/supabase-js';
import type {
  WorkflowStep,
  StepOutput,
  ActionStep,
  LLMDecisionStep,
  AIProcessingStep,
  TransformStep,
  DelayStep,
  SwitchStep,
  EnrichmentStep,
  ValidationStep,
  ComparisonStep,
  DeterministicExtractionStep,
  ParallelStep,
  IStateManager,
  IParallelExecutor,
} from './types';
import { ExecutionError, SchemaViolationError } from './types';
import { validateAIOutput, buildRepairPrompt, type AIOutputValidationResult } from './AIOutputValidator';
import { ExecutionContext } from './ExecutionContext';
import { ExecutionTracer } from './ExecutionTracer';
import { PluginExecuterV2 } from '@/lib/server/plugin-executer-v2';
import { runAgentKit } from '@/lib/agentkit/runAgentKit';
import { AuditTrailService } from '@/lib/services/AuditTrailService';
import { AUDIT_EVENTS } from '@/lib/audit/events';
import { ConditionalEvaluator } from './ConditionalEvaluator';
import { DataOperations } from './DataOperations';
import { StepCache } from './StepCache';
// W2 / WP-16: structured transform primitives. Pure functions, deliberately
// extracted into their own module so they can be unit-tested without dragging
// in StepExecutor's heavy import chain (OpenAI/uuid/runAgentKit).
import {
  transformWithFields as runWithFields,
  transformProjectColumn as runProjectColumn,
  transformSetDifference as runSetDifference,
  StructuredTransformError,
} from './transforms/StructuredTransforms';
// WP-SR: rows_to_objects extracted into a pure module for the same
// testability reason (no StepExecutor import chain in unit tests).
import { rowsToObjects } from './transforms/RowsToObjects';
import { AISConfigService } from '@/lib/services/AISConfigService';
import { createLogger } from '@/lib/logger';
import { schemaExtractor, analyzeOutputSchema } from './utils/SchemaAwareDataExtractor';
import { VisionContentBuilder } from './utils/VisionContentBuilder';
import { DeterministicExtractor } from '@/lib/extraction';
import { IssueCollector } from './shadow/IssueCollector';
import { FailureClassifier } from './shadow/FailureClassifier';
import { ExecutionSummaryCollector } from './shadow/ExecutionSummaryCollector';
import { systemConfigRepository } from '@/lib/repositories/SystemConfigRepository';
import { DataPreprocessor } from '@/lib/orchestration/preprocessing/DataPreprocessor';
import { getErrorPatternService } from '@/lib/services/ErrorPatternService';

// Create module-level logger for structured logging to dev.log
const logger = createLogger({ module: 'StepExecutor', service: 'workflow-pilot' });
// TODO: Implement these classes for per-step routing
// import { TaskComplexityAnalyzer } from './TaskComplexityAnalyzer';
// import { PerStepModelRouter } from './PerStepModelRouter';

/**
 * WP-25: convert an Excel-style column letter ("A", "B", ..., "Z", "AA", ...)
 * to a 0-indexed position. A=0, B=1, ..., Z=25, AA=26, AB=27, ...
 */
function letterToIndex(letters: string): number {
  let idx = 0;
  for (const c of letters) {
    idx = idx * 26 + (c.charCodeAt(0) - 'A'.charCodeAt(0) + 1);
  }
  return idx - 1;
}

/**
 * WP-23 / WP-25: parse a `field_mapping` target key as a positional column
 * identifier. Returns the 0-indexed column position, or null if the key
 * doesn't match any known positional pattern.
 *
 * Recognized patterns (all observed in LLM emissions for objects-to-2D-array):
 *   "0", "1", "42"               → numeric index
 *   "column_0", "column_1"       → numeric index from suffix
 *   "A", "B", ..., "Z", "AA"     → Excel letter
 *   "column_A", "column_B"       → Excel letter from suffix
 *
 * When `transformMap` Mode 0 sees a `field_mapping` whose target keys ALL
 * parse positional via this helper, it emits a 2D array per row instead of
 * an object. Otherwise it falls through to object-building (WP-4 behavior).
 */
/**
 * `config.mapping`, in whichever of its two shapes, as a `field_mapping` object.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * TWO SHAPES EXIST IN THIS CODEBASE AND BOTH ARE REAL
 *
 *   object   { email: 'D', first_name: 'B' }          ← committed plans emit this
 *   array    [{ source: 'D', target: 'email' }, …]    ← WorkflowValidator reads this
 *
 * Both say the same thing: which source field lands in which target field. The
 * object's VALUE is the source, matching `field_mapping`'s own direction
 * (`{ sender: 'from' }` = target `sender` ← source `from`), so it passes
 * through unchanged.
 *
 * Returns null for anything else, and the caller then leaves `config` alone:
 * a mapping that cannot be read must not become a half-applied one.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function normaliseMappingAlias(mapping: unknown): Record<string, string> | null {
  if (Array.isArray(mapping)) {
    const built: Record<string, string> = {};
    for (const entry of mapping) {
      const { source, target } = (entry ?? {}) as { source?: unknown; target?: unknown };
      if (typeof source === 'string' && typeof target === 'string') built[target] = source;
    }
    return Object.keys(built).length > 0 ? built : null;
  }

  if (mapping && typeof mapping === 'object') {
    const built: Record<string, string> = {};
    for (const [target, source] of Object.entries(mapping as Record<string, unknown>)) {
      /* Values must be field NAMES. A nested object or an array here is some
         other idea wearing the same key, and guessing at it is how a contact
         gets filed under somebody else's address. */
      if (typeof source === 'string') built[target] = source;
    }
    return Object.keys(built).length > 0 ? built : null;
  }

  return null;
}

function parsePositionalKey(key: string): number | null {
  if (/^\d+$/.test(key)) return parseInt(key, 10);
  let m = key.match(/^column_(\d+)$/);
  if (m) return parseInt(m[1], 10);
  if (/^[A-Z]+$/.test(key)) return letterToIndex(key);
  m = key.match(/^column_([A-Z]+)$/);
  if (m) return letterToIndex(m[1]);
  return null;
}

export class StepExecutor {
  private supabase: SupabaseClient;
  private auditTrail: AuditTrailService;
  private conditionalEvaluator: ConditionalEvaluator;
  private stateManager?: IStateManager; // Wave 7: Now properly typed
  private stepCache: StepCache;
  private parallelExecutor?: IParallelExecutor; // Wave 7: Now properly typed
  // Batch calibration services
  private issueCollector: IssueCollector;
  private failureClassifier: FailureClassifier;
  // private complexityAnalyzer: TaskComplexityAnalyzer;
  // private modelRouter: PerStepModelRouter;

  constructor(supabase: SupabaseClient, stateManager?: IStateManager, stepCache?: StepCache) {
    this.supabase = supabase;
    this.auditTrail = AuditTrailService.getInstance();
    this.conditionalEvaluator = new ConditionalEvaluator();
    this.stateManager = stateManager;
    this.stepCache = stepCache || new StepCache(false);
    this.issueCollector = new IssueCollector();
    this.failureClassifier = new FailureClassifier();
    // this.complexityAnalyzer = new TaskComplexityAnalyzer();
    // this.modelRouter = new PerStepModelRouter();
  }

  /**
   * Inject ParallelExecutor to handle nested scatter-gather steps
   * Called after construction to avoid circular dependency
   */
  setParallelExecutor(parallelExecutor: IParallelExecutor): void {
    this.parallelExecutor = parallelExecutor;
  }

  /**
   * Execute a single workflow step
   */
  async execute(
    step: WorkflowStep,
    context: ExecutionContext
  ): Promise<StepOutput> {
    const startTime = Date.now();

    logger.info({ stepId: step.id, stepName: step.name, stepType: step.type }, 'Executing step');

    /*
     * ─────────────────────────────────────────────────────────────────────────
     * `executeIf`, WHICH ONLY THE TOP LEVEL USED TO HONOUR.
     *
     * `WorkflowPilot.executeSingleStep` checks this on every step it runs. Steps
     * INSIDE a scatter or a loop do not go through it — `ParallelExecutor` hands
     * each one straight to this method — so a guard written on such a step was
     * read by nobody and the step ran unconditionally.
     *
     * Found the hard way. The spreadsheet importer marks each row it files, and
     * that write has to be optional: an owner who nominates no status column
     * must have their sheet left alone. Expressed as `executeIf`, the guard
     * vanished; expressed as a nested `conditional`, the wrapper was never
     * traversed inside the scatter either. Both attempts reported SUCCESS and
     * wrote nothing, which is the failure mode this whole plan exists to avoid.
     *
     * One check, in the one place every nested step passes through. A step with
     * no `executeIf` is unaffected, so nothing that runs today changes.
     * ─────────────────────────────────────────────────────────────────────────
     */
    const guard = (step as unknown as { executeIf?: unknown }).executeIf;
    if (guard) {
      const shouldExecute = this.conditionalEvaluator.evaluate(guard as never, context);

      if (!shouldExecute) {
        logger.info(
          { stepId: step.id, stepName: step.name },
          'Skipping step — its executeIf condition was not met'
        );
        /*
         * A REAL `StepOutput`, not a cast over a different shape.
         *
         * This returned `{stepId, success, data, executionTime}` and forced it
         * through with `as StepOutput` — a shape that type has never had, so
         * the cast was the compiler telling the truth and being overruled.
         * Everything downstream reads `metadata.success` (the step row writer,
         * the trace, the scatter's gather), and on a skipped step every one of
         * them found `undefined`: the skip recorded as neither success nor
         * failure. The skip is deliberate and successful, and now says so in
         * the fields the rest of the pilot actually reads.
         */
        return {
          stepId: step.id,
          plugin: (step as { plugin?: string }).plugin || 'system',
          action: (step as { action?: string }).action || step.type,
          data: { skipped: true, reason: 'executeIf condition not met' },
          metadata: {
            success: true,
            executedAt: new Date().toISOString(),
            executionTime: Date.now() - startTime,
            skipped: true,
            reason: 'executeIf condition not met',
          },
        };
      }
    }

    // === BATCH CALIBRATION: DEPENDENCY CHECK ===
    // In batch mode, check if dependencies failed with non-recoverable errors
    if (context.batchCalibrationMode) {
      const shouldSkip = this.shouldSkipDueToDependencies(step, context);
      if (shouldSkip) {
        logger.info({
          stepId: step.id,
          stepName: step.name,
          reason: 'dependency_failed'
        }, 'Skipping step due to failed dependency');

        // Skip this step to avoid cascading errors
        context.skippedSteps.push(step.id);

        // Log skipped step to database
        if (this.stateManager) {
          await this.stateManager.logStepExecution(
            context.executionId,
            step.id,
            step.name,
            step.type,
            'skipped',
            {
              skipped: true,
              reason: 'dependency_failed',
              message: 'Skipped because a required upstream step failed'
            }
          );
        }

        return {
          stepId: step.id,
          plugin: (step as any).plugin || 'system',
          action: (step as any).action || step.type,
          data: null,
          metadata: {
            success: false,
            executedAt: new Date().toISOString(),
            executionTime: 0,
            skipped: true,
            reason: 'dependency_failed',
            message: 'Skipped because a required upstream step failed'
          }
        };
      }
    }

    // === CACHING CHECK ===
    // Check cache before execution (for deterministic steps only)
    const cacheableTypes = ['action', 'transform', 'validation', 'comparison'];
    if (cacheableTypes.includes(step.type)) {
      const stepParams = (step as any).params || {};
      const cachedOutput = this.stepCache.get(step.id, step.type, stepParams);
      if (cachedOutput) {
        logger.debug({ stepId: step.id }, 'Cache hit - skipping execution');
        return cachedOutput;
      }
    }

    // === ORCHESTRATION INTEGRATION (Phase 4) ===
    // Check if step should use orchestration (only AI tasks, not deterministic plugin actions)
    const shouldUseOrchestration = this.shouldUseOrchestration(step);

    // WP-3: Skip orchestration for ALL ai_processing steps.
    // ai_processing steps use callLLMDirect (lightweight, no runAgentKit overhead).
    // Orchestration is only needed for llm_decision steps that require tool-calling.
    // Previously (D-B13) only skipped for ai_type=generate, now skips for all ai_processing.
    const skipOrchestrationForAIProcessing = step.type === 'ai_processing';

    if (shouldUseOrchestration && !skipOrchestrationForAIProcessing && context.orchestrator && context.orchestrator.isActive()) {
      logger.info({ stepId: step.id, stepType: step.type }, 'Using orchestration for AI task');

      try {
        // ✅ CRITICAL: Resolve variables BEFORE passing to orchestration
        // This ensures {{step1.data.emails}} is resolved to actual data for Step 2
        // For AI processing steps, check BOTH params AND input fields
        const stepAny = step as any;
        const stepParams = stepAny.params || {};

        // ✅ FIX: Include 'input' field if present (used by ai_processing steps)
        if (stepAny.input !== undefined) {
          stepParams.input = stepAny.input;
        }
        // Include 'prompt' field if present
        if (stepAny.prompt !== undefined) {
          stepParams.prompt = stepAny.prompt;
        }

        const resolvedParams = context.resolveAllVariables(stepParams);

        logger.debug({ stepId: step.id, paramsBefore: stepParams }, 'Orchestration step params BEFORE resolution');
        logger.debug({ stepId: step.id, paramsAfter: resolvedParams }, 'Orchestration step params AFTER resolution');

        // Execute via orchestration handlers
        const orchestrationResult = await context.orchestrator.executeStep(
          step.id,
          {
            step,
            params: resolvedParams,  // ✅ Use resolved params instead of raw params
            context: context.variables,  // Keep for backward compatibility
            executionContext: context,  // ✅ Pass full ExecutionContext for variable resolution
          },
          context.memoryContext,
          context.agent.plugins_required
        );

        if (orchestrationResult) {
          // Return orchestrated result
          logger.info({
            stepId: step.id,
            tokensUsed: orchestrationResult.tokensUsed.total,
            tokensSaved: orchestrationResult.tokensSaved
          }, 'Orchestration executed step successfully');

          return {
            stepId: step.id,
            plugin: (step as any).plugin || 'system',
            action: (step as any).action || step.type,
            data: orchestrationResult.output,
            metadata: {
              success: true,
              executedAt: new Date().toISOString(),
              executionTime: orchestrationResult.executionTime,
              tokensUsed: {
                input: orchestrationResult.tokensUsed.input ?? 0,
                output: orchestrationResult.tokensUsed.output ?? 0,
                total: orchestrationResult.tokensUsed.total,
              },
              // Orchestration-specific metadata
              compressionApplied: orchestrationResult.compressionApplied,
              tokensSaved: orchestrationResult.tokensSaved,
              routedModel: orchestrationResult.routedModel,
              orchestrated: true,
            },
          };
        }
      } catch (orchestrationError: any) {
        logger.warn({ err: orchestrationError, stepId: step.id }, 'Orchestration failed - falling back to normal execution');
        // Fall through to normal execution
      }
    } else if (!shouldUseOrchestration && context.orchestrator?.isActive()) {
      logger.debug({ stepId: step.id, stepType: step.type }, 'Skipping orchestration for deterministic step - executing plugin directly');
    }

    // === NORMAL EXECUTION (Fallback or when orchestration is disabled) ===

    // Log step execution start to workflow_step_executions table
    if (this.stateManager) {
      const metadata: any = {
        started_at: new Date().toISOString(),
        step_description: step.description,
      };

      // Include plugin info for action steps
      if (step.type === 'action') {
        if ((step as any).plugin) {
          metadata.plugin = (step as any).plugin;
        }
        if ((step as any).action) {
          metadata.action = (step as any).action;
        }
      }

      await this.stateManager.logStepExecution(
        context.executionId,
        step.id,
        step.name,
        step.type,
        'running',
        metadata
      );
    }

    try {
      // Resolve parameters with variable substitution
      // For action steps: resolve step.params
      // For other step types (transform, loop, etc.): resolve top-level fields
      let resolvedParams: any;

      if (step.type === 'action') {
        resolvedParams = context.resolveAllVariables(step.params || {});
      } else {
        // For non-action steps, only include fields that actually exist on the step
        const fieldsToResolve: any = {};
        const stepAny = step as any;

        if ('operation' in stepAny) fieldsToResolve.operation = stepAny.operation;
        /*
         * ───────────────────────────────────────────────────────────────────
         * `prompt`, WHICH THIS LIST FORGOT.
         *
         * An `ai_processing` step carries its instructions in `prompt`, and it
         * was the one field never resolved — so every `{{…}}` in it reached
         * the model verbatim. Captured from a live run of the refund agent:
         *
         *     a payment was found: {{money.row.found}}
         *     {{money.row.bookings}}
         *
         * The same prompt then tells the model "if `a payment was found` is
         * false, there is no payment recorded" — so it dutifully reported no
         * payment on a booking with $40 collected and $40 refundable, and the
         * owner got "we cannot decide this" instead of an answer. The step
         * reported SUCCESS every time, because a model given a template
         * answers it rather than refusing.
         *
         * Every `ai_processing` step in all six shipped automations uses this
         * field, so none of their prompts has ever been resolved.
         * ───────────────────────────────────────────────────────────────────
         */
        if ('prompt' in stepAny) fieldsToResolve.prompt = stepAny.prompt;
        if ('input' in stepAny) fieldsToResolve.input = stepAny.input;
        if ('config' in stepAny) fieldsToResolve.config = stepAny.config;
        if ('expression' in stepAny) fieldsToResolve.expression = stepAny.expression;
        if ('condition' in stepAny) fieldsToResolve.condition = stepAny.condition;
        if ('iterateOver' in stepAny) fieldsToResolve.iterateOver = stepAny.iterateOver;
        if ('maxIterations' in stepAny) fieldsToResolve.maxIterations = stepAny.maxIterations;
        if ('left' in stepAny) fieldsToResolve.left = stepAny.left;
        if ('right' in stepAny) fieldsToResolve.right = stepAny.right;
        if ('scatter' in stepAny) {
          // Only resolve scatter config, NOT the nested steps
          // Nested steps will be resolved during each scatter iteration
          fieldsToResolve.scatter = {
            input: stepAny.scatter.input,
            itemVariable: stepAny.scatter.itemVariable,
            maxConcurrency: stepAny.scatter.maxConcurrency
            // Deliberately exclude 'steps' - they contain loop variables not yet defined
          };
        }
        if ('gather' in stepAny) fieldsToResolve.gather = stepAny.gather;

        resolvedParams = context.resolveAllVariables(fieldsToResolve);
      }

      // Log variable resolution for debugging
      logger.debug({
        stepId: step.id,
        stepName: step.name,
        stepType: step.type,
        paramsBefore: step.type === 'action' ? (step as ActionStep).params : step,
      }, 'Step params BEFORE resolution');

      logger.debug({
        stepId: step.id,
        stepName: step.name,
        stepType: step.type,
        paramsAfter: resolvedParams,
      }, 'Step params AFTER resolution');

      let result: any;
      let tokensUsed: number | { total: number; prompt: number; completion: number } = 0;

      // Route to appropriate executor based on step type
      switch (step.type) {
        case 'action':
          // ✅ P0 FIX: Capture plugin tokens from executeAction return value
          const actionResult = await this.executeAction(step as ActionStep, resolvedParams, context);
          result = actionResult.data;
          tokensUsed = actionResult.pluginTokens || 0;
          logger.debug({ stepId: step.id, tokensUsed }, 'Plugin action returned tokens');
          break;

        case 'ai_processing':  // Smart Agent Builder uses this type
          // RUNTIME SAFETY: Auto-detect file inputs and use deterministic extraction
          // This prevents LLM from receiving binary file data even if workflow uses wrong step type
          if (this.shouldUseDeterministicExtraction(step, resolvedParams, context)) {
            logger.info({ stepId: step.id }, 'Auto-detected file input in ai_processing step - using deterministic extraction');
            result = await this.executeDeterministicExtraction(step as unknown as DeterministicExtractionStep, resolvedParams, context);
          } else {
            const llmResult = await this.executeLLMDecision(step as AIProcessingStep, resolvedParams, context);
            result = llmResult.data;
            tokensUsed = llmResult.tokensUsed;
          }
          break;

        case 'llm_decision':
          const llmResult = await this.executeLLMDecision(step as LLMDecisionStep, resolvedParams, context);
          result = llmResult.data;
          tokensUsed = llmResult.tokensUsed;
          break;

        case 'conditional':
          result = await this.executeConditional(step, context);
          break;

        case 'loop':
          // Loop execution is handled by ParallelExecutor
          throw new ExecutionError(
            'Loop steps should be executed by ParallelExecutor',
            'INVALID_STEP_TYPE',
            step.id
          );

        case 'transform':
          result = await this.executeTransform(step as TransformStep, resolvedParams, context);
          break;

        case 'delay':
          await this.executeDelay(step as DelayStep, resolvedParams);
          result = { delayed: true };
          break;

        case 'parallel_group':
          // Parallel groups are handled by ParallelExecutor
          throw new ExecutionError(
            'Parallel group steps should be executed by ParallelExecutor',
            'INVALID_STEP_TYPE',
            step.id
          );

        case 'parallel':
          // V6 Format: Parallel step with nested steps to run concurrently
          if (!this.parallelExecutor) {
            throw new ExecutionError(
              'Parallel steps require ParallelExecutor to be injected via setParallelExecutor()',
              'MISSING_PARALLEL_EXECUTOR',
              step.id
            );
          }
          logger.info({ stepId: step.id, nestedSteps: step.steps?.length }, 'Executing parallel step');
          result = await this.parallelExecutor.executeParallel(step.steps || [], context);
          // Convert Map to object for consistent output format
          if (result instanceof Map) {
            const resultObj: Record<string, any> = {};
            result.forEach((value, key) => {
              resultObj[key] = value?.data ?? value;
            });
            result = resultObj;
          }
          break;

        case 'switch':
          result = await this.executeSwitch(step as SwitchStep, context);
          break;

        case 'scatter_gather':
          // V4 Format: Nested scatter-gather steps are delegated to ParallelExecutor
          if (!this.parallelExecutor) {
            throw new ExecutionError(
              'Scatter-gather steps require ParallelExecutor to be injected via setParallelExecutor()',
              'MISSING_PARALLEL_EXECUTOR',
              step.id
            );
          }
          logger.info({ stepId: step.id }, 'Delegating scatter-gather step to ParallelExecutor');
          result = await this.parallelExecutor.executeScatterGather(step, context);
          break;

        case 'enrichment':
          result = await this.executeEnrichment(step as EnrichmentStep, context);
          break;

        case 'validation':
          result = await this.executeValidation(step as ValidationStep, context);
          break;

        case 'comparison':
          result = await this.executeComparison(step as ComparisonStep, context);
          break;

        case 'deterministic_extraction':
          result = await this.executeDeterministicExtraction(step, resolvedParams, context);
          break;

        default:
          throw new ExecutionError(
            `Unknown step type: ${(step as any).type}`,
            'UNKNOWN_STEP_TYPE',
            step.id
          );
      }

      const executionTime = Date.now() - startTime;

      // Calculate item count for business intelligence
      // Handles both direct arrays and nested array structures
      const itemCount = this.calculateItemCount(result);

      // 🔍 Extract field names for business intelligence (BEFORE building output)
      // This ensures field_names are included in output.metadata for WorkflowPilot
      let fieldNames: string[] = [];
      if (Array.isArray(result) && result.length > 0 && typeof result[0] === 'object' && result[0] !== null) {
        // Extract field names from first item (for UI preview)
        fieldNames = Object.keys(result[0]).slice(0, 10);
        console.log(`✅ [StepExecutor] Extracted ${fieldNames.length} field names from step ${step.id}:`, fieldNames);
      } else if (result && typeof result === 'object' && !Array.isArray(result)) {
        // For object results, get top-level keys
        fieldNames = Object.keys(result).slice(0, 10);
        console.log(`✅ [StepExecutor] Extracted ${fieldNames.length} fields from object result (step ${step.id}):`, fieldNames);
      } else if (itemCount != null && itemCount > 0) {
        // Log when we have items but no field extraction
        console.warn(`⚠️  [StepExecutor] Step ${step.id} (${step.name}) has ${itemCount} items but no field names extracted.`);
        console.warn(`    Result type: ${typeof result}, isArray: ${Array.isArray(result)}, hasData: ${result && 'data' in result}`);
      }

      // Build step output
      const output: StepOutput = {
        stepId: step.id,
        plugin: (step as any).plugin || 'system',
        action: (step as any).action || step.type,
        data: result,
        metadata: {
          success: true,
          executedAt: new Date().toISOString(),
          executionTime,
          itemCount,
          tokensUsed: tokensUsed || undefined,
          field_names: fieldNames.length > 0 ? fieldNames : undefined, // ✅ CRITICAL: Include field_names in output.metadata
        },
      };

      // 🔍 DEBUG: Log step output for debugging
      console.log(`🔍 [StepExecutor] Step ${step.id} completed:`, {
        stepId: step.id,
        stepType: step.type,
        operation: (step as any).operation,
        dataType: typeof result,
        dataIsArray: Array.isArray(result),
        dataLength: Array.isArray(result) ? result.length : undefined,
        dataPreview: Array.isArray(result)
          ? `array[${result.length}]${result.length > 0 ? ` first item: ${JSON.stringify(result[0])?.slice(0, 100) || 'undefined'}` : ' (empty)'}`
          : (JSON.stringify(result) || 'undefined').slice(0, 200)
      });

      // Cache step output in database for resume flow (privacy-first: temporary storage)
      // IMPORTANT: Must await to prevent race condition on resume
      try {
        const { executionOutputCache } = await import('./ExecutionOutputCache');
        await executionOutputCache.setStepOutput(
          context.executionId,
          step.id,
          result, // Full data (temporary in execution_trace.cached_outputs)
          {
            plugin: (step as any).plugin,
            action: (step as any).action,
            success: true,
            execution_time: executionTime,
            tokens_used: tokensUsed || undefined,
            item_count: itemCount, // ✅ Use calculated item count
          }
        );
      } catch (err) {
        console.warn(`[StepExecutor] Failed to cache step ${step.id} output (non-critical):`, err);
      }

      /*
       * ─────────────────────────────────────────────────────────────────────
       * CLOSE THE ROW HERE TOO, because for most steps nobody else will.
       *
       * This used to say only "WorkflowPilot will call updateStepExecution",
       * and for a top-level step that is true. WorkflowPilot walks the
       * top-level step list — it never sees the children of a scatter, a loop
       * or a conditional, which are driven by ParallelExecutor calling back
       * into this method. So those steps opened a row at `running` and nothing
       * ever closed it.
       *
       * The asymmetry made it worse and hid it: both `updateStepExecution`
       * calls on the failure path live in THIS method, so a nested step that
       * FAILED was recorded correctly while one that SUCCEEDED was not. A run
       * then read as "stopped at step 5" when step 5 had in fact passed dozens
       * of times. Measured on one agent: 225 step4 rows and 127 step5 rows, all
       * `running`, none of them stuck.
       *
       * WorkflowPilot still updates top-level steps afterwards with richer
       * metadata; this write is the same row and the same status, so that
       * overwrite is a no-op in effect and the two cannot disagree.
       * ─────────────────────────────────────────────────────────────────────
       */
      if (this.stateManager) {
        await this.stateManager.updateStepExecution(
          context.executionId,
          step.id,
          'completed',
          {
            success: true,
            execution_time: executionTime,
            itemCount: output.metadata?.itemCount,
            tokens_used: output.metadata?.tokensUsed,
          }
        );
      }

      // Audit trail
      await this.auditTrail.log({
        action: AUDIT_EVENTS.PILOT_STEP_EXECUTED,
        entityType: 'agent',
        entityId: context.executionId,
        userId: context.userId,
        resourceName: step.name,
        details: {
          stepId: step.id,
          stepType: step.type,
          executionTime,
          itemCount: output.metadata.itemCount,
          tokensUsed: output.metadata.tokensUsed,
        },
        severity: 'info',
      });

      logger.info({ stepId: step.id, executionTimeMs: executionTime }, 'Step completed successfully');

      // === CACHE STORAGE ===
      // Store in cache if step type is cacheable
      if (cacheableTypes.includes(step.type)) {
        const stepParams = (step as any).params || {};
        this.stepCache.set(step.id, step.type, stepParams, output);
        logger.debug({ stepId: step.id }, 'Cached step result');
      }

      // === EXECUTION TRACING ===
      // Record step execution for post-mortem analysis
      const tracer = ExecutionTracer.getInstance();
      if (tracer.isEnabled()) {
        const inputData = (step as any).params || (step as any).config || {};
        tracer.recordStepExecution(step, inputData, output);
      }

      return output;
    } catch (error: any) {
      const executionTime = Date.now() - startTime;

      logger.error({ err: error, stepId: step.id, executionTimeMs: executionTime }, 'Step execution failed');

      // === ERROR PATTERN CAPTURE (Memory System Phase 1) ===
      // Fire-and-forget: Capture error pattern for learning without blocking execution
      const stepPlugin = (step as any).plugin;
      if (stepPlugin) {
        const errorPatternService = getErrorPatternService(this.supabase);
        errorPatternService.captureError({
          userId: context.userId,
          agentId: context.agent?.id,
          executionId: context.executionId,
          plugin: stepPlugin,
          action: (step as any).action,
          stepType: step.type,
          errorCode: error.code || error.status || 'UNKNOWN',
          errorMessage: error.message,
        }).catch((captureErr) => {
          logger.debug({ err: captureErr }, 'Error pattern capture failed (non-blocking)');
        });
      }

      // === BATCH CALIBRATION: COLLECT ISSUE AND DECIDE CONTINUATION ===
      if (context.batchCalibrationMode) {
        // Collect the issue for later presentation to user
        const issue = this.issueCollector.collectFromError(
          error,
          step.id,
          step.name,
          step.type,
          context
        );
        context.collectedIssues.push(issue);

        // Mark step as failed
        context.failedSteps.push(step.id);

        // Classify error to decide if we should continue or stop
        const classification = this.failureClassifier.classify(
          {
            message: error.message,
            code: error.code
          },
          {
            stepId: step.id,
            stepName: step.name,
            stepType: step.type,
            plugin: (step as any).plugin,
            action: (step as any).action,
            availableVariableKeys: Object.keys(context.variables),
            completedSteps: context.completedSteps,
            retryCount: 0
          }
        );

        const shouldContinue = this.shouldContinueAfterError(classification);

        logger.info({
          stepId: step.id,
          category: classification.category,
          severity: classification.severity,
          shouldContinue
        }, 'Batch calibration: error classified');

        // Update step execution to failed in database
        if (this.stateManager) {
          await this.stateManager.updateStepExecution(
            context.executionId,
            step.id,
            'failed',
            {
              success: false,
              execution_time: executionTime,
              error: error.message,
              failed_at: new Date().toISOString(),
              failure_category: classification.category,
              failure_sub_type: classification.sub_type,
              // @ts-ignore - adding custom field for batch calibration
              recoverable: shouldContinue
            },
            error.message
          );
        }

        if (shouldContinue) {
          // Return empty output to allow downstream steps to attempt
          logger.info({ stepId: step.id }, 'Batch calibration: continuing despite error (recoverable)');

          return {
            stepId: step.id,
            plugin: (step as any).plugin || 'system',
            action: (step as any).action || step.type,
            data: null,
            metadata: {
              /*
               * `errorCode` below reads `details.error` FIRST, deliberately.
               *
               * A failed plugin result is rethrown as `ExecutionError`, whose
               * `.code` is always `EXECUTION_ERROR`; the plugin's real code —
               * `auth_failed`, `quota_exceeded` — travels in `details.error`.
               * Reading `.code` alone labelled every plugin failure
               * identically, so the owner-facing layer that turns a code into
               * a sentence in their own language could never match one, and
               * every failure stayed in English.
               */
              success: false,
              executedAt: new Date().toISOString(),
              executionTime,
              error: error.message,
              errorCode: (error as any)?.details?.error || error.code,
              failure_category: classification.category,
              // @ts-ignore - adding custom fields for batch calibration
              failed: true,
              // @ts-ignore
              issue: issue.id,
              // @ts-ignore
              recoverable: true
            }
          };
        } else {
          // Stop execution - this is a non-recoverable error
          logger.warn({ stepId: step.id, category: classification.category }, 'Batch calibration: stopping execution (fatal error)');

          throw new ExecutionError(
            `Calibration stopped at ${step.name}: ${error.message}. ` +
            `This error prevents downstream steps from executing. ` +
            `Fix this issue and retry calibration.`,
            error.code || 'FATAL_ERROR',
            step.id,
            // @ts-ignore - adding custom flag
            { cause: error, stopCalibration: true }
          );
        }
      }

      // === NORMAL MODE: Original error handling ===
      // Update step execution to failed in workflow_step_executions table
      if (this.stateManager) {
        await this.stateManager.updateStepExecution(
          context.executionId,
          step.id,
          'failed',
          {
            success: false,
            execution_time: executionTime,
            error: error.message,
            failed_at: new Date().toISOString(),
          },
          error.message
        );
      }

      // Audit trail
      await this.auditTrail.log({
        action: AUDIT_EVENTS.PILOT_STEP_FAILED,
        entityType: 'agent',
        entityId: context.executionId,
        userId: context.userId,
        resourceName: step.name,
        details: {
          stepId: step.id,
          stepType: step.type,
          error: error.message,
          errorCode: (error as any)?.details?.error || error.code,
          executionTime,
        },
        severity: 'warning',
      });

      // Build error output
      return {
        stepId: step.id,
        plugin: (step as any).plugin || 'system',
        action: (step as any).action || step.type,
        data: null,
        metadata: {
          success: false,
          executedAt: new Date().toISOString(),
          executionTime,
          error: error.message,
          errorCode: (error as any)?.details?.error || error.code,
        },
      };
    }
  }

  /**
   * Execute plugin action
   *
   * ✅ P0 FIX: Track execution time and cost for direct plugin actions
   * Even though plugins don't consume LLM tokens, we track execution metadata
   * for complete platform usage analytics and cost attribution
   */
  private async executeAction(
    step: ActionStep,
    params: any,
    context: ExecutionContext
  ): Promise<any> {
    if (!step.plugin || !step.action) {
      throw new ExecutionError(
        `Action step ${step.id} missing plugin or action`,
        'MISSING_PLUGIN_ACTION',
        step.id
      );
    }

    logger.info({ stepId: step.id, plugin: step.plugin, action: step.action }, 'Executing plugin action');

    const actionStartTime = Date.now();

    // ✅ SMART PARAMETER TRANSFORMATION
    // Auto-transform parameters to match plugin schema expectations
    const transformedParams = await this.transformParametersForPlugin(
      step.plugin,
      step.action,
      params,
      context
    );

    // Phase 6 — Tier 3 Fix #10: inject an idempotency key into the params.
    // Stable across retries of the same logical action invocation, distinct
    // across loop/scatter iterations. Plugin executors that want idempotent
    // retries can read `params._idempotency_key` and pass it to their API
    // (Stripe `Idempotency-Key` header, Slack `client_msg_id`, etc.).
    // Plugins that don't read it ignore it — zero behavior change.
    // See workplan: docs/workplans/idempotency-keys-per-plugin-action.md
    transformedParams._idempotency_key = this.deriveIdempotencyKey(context, step);

    // Phase 4 — calibration outbound-message marking. During calibration the
    // agent's real workflow runs (and re-runs), so side-effecting steps like
    // `send_email` actually fire, multiple times. Inject a meta marker (same
    // opt-in contract as `_idempotency_key`): messaging plugin executors read
    // `params._calibration` and prepend a round-numbered "this was a test run"
    // banner. Plugins that don't read it ignore it — zero behavior change. Never
    // injected in production.
    // See workplan: docs/workplans/v2-post-creation-calibration-prompt-workplan.md (Phase 4)
    if (context.runMode === 'calibration' || context.runMode === 'batch_calibration') {
      // Suppress outbound delivery when the run is degraded — i.e. an earlier
      // step genuinely FAILED. A messaging executor that honors this skips the
      // real send instead of delivering an empty/placeholder message (e.g. a
      // digest built on a "No data available." fallback after an upstream fetch
      // failed). Gated on real failures only: a step that legitimately produces
      // an empty result SUCCEEDS (0 rows ≠ failure), so a working "no results
      // today" agent still sends its message during calibration. Same opt-in
      // contract as redirectTo — executors that don't read it are unaffected.
      // Reads failures recorded so far; a sibling that fails in the SAME
      // parallel group (recorded on the parent only after the group resolves)
      // isn't seen — fail-open, fine for the sequential fetch→process→send
      // topology this targets.
      const suppressSend = context.failedSteps.length > 0;
      transformedParams._calibration = {
        isCalibration: true,
        round: context.calibrationRound,
        // Redirect target: messaging executors send to the owner instead of the
        // real (possibly third-party) recipients during a calibration test.
        redirectTo: context.calibrationOwnerEmail,
        suppressSend,
      };
      if (suppressSend) {
        logger.info(
          { stepId: step.id, plugin: step.plugin, action: step.action, failedSteps: context.failedSteps },
          'Calibration: run has failed steps — flagging outbound delivery for suppression (no empty/degraded send)'
        );
      }
    }

    // Log transformed params for debugging plugin execution
    logger.debug({
      stepId: step.id,
      plugin: step.plugin,
      action: step.action,
      transformedParams,
    }, 'Plugin action transformed params');

    // Execute via PluginExecuterV2 (use getInstance for singleton)
    const pluginExecuter = await PluginExecuterV2.getInstance();
    const result = await pluginExecuter.execute(
      context.userId,
      step.plugin,
      step.action,
      transformedParams,
      /* The run's own identity, the same for every plugin and read only by an
         executor that needs it (the business-os send gate, Learning Loop Phase A
         5a). Execution phase, not compilation: nothing about the plan changes. */
      { agentId: context.agentId, executionId: context.executionId }
    );

    const actionDuration = Date.now() - actionStartTime;

    if (!result.success) {
      logger.error({
        stepId: step.id,
        plugin: step.plugin,
        action: step.action,
        error: result.error,
        message: result.message
      }, 'Plugin execution failed');
      throw new ExecutionError(
        result.message || result.error || `Plugin execution failed: ${step.plugin}.${step.action}`,
        step.id,
        { plugin: step.plugin, action: step.action, error: result.error, message: result.message }
      );
    }

    // ✅ P0 FIX: Track plugin action execution in token_usage table
    // Plugin actions don't consume LLM tokens directly, but we track equivalent token cost
    // Fetches token pricing from ais_system_config.calculator_tokens_per_plugin (default: 400)
    let pluginTokens = 0;
    try {
      // Fetch plugin token cost from database
      pluginTokens = await AISConfigService.getSystemConfig(
        this.supabase,
        'calculator_tokens_per_plugin',
        400 // Fallback default
      );

      await this.supabase.from('token_usage').insert({
        user_id: context.userId,
        agent_id: context.agentId,
        execution_id: context.executionId,
        session_id: context.sessionId,
        input_tokens: pluginTokens,  // Plugin equivalent token cost
        output_tokens: 0,  // All cost attributed to input for simplicity
        cost_usd: 0,  // Cost calculated from tokens using model pricing
        feature: 'pilot',
        component: 'plugin_action',
        activity_type: 'plugin_call',
        model_name: `${step.plugin}.${step.action}`,
        provider: 'plugin_registry_v2',
        metadata: {
          plugin: step.plugin,
          action: step.action,
          execution_time_ms: actionDuration,
          step_id: step.id,
          step_name: step.name,
          success: true,
          plugin_tokens: pluginTokens,
        }
      });

      logger.debug({
        stepId: step.id,
        plugin: step.plugin,
        action: step.action,
        durationMs: actionDuration,
        pluginTokens
      }, 'Tracked plugin action execution');
    } catch (trackingError) {
      // Token tracking failures should NOT fail plugin execution
      logger.warn({ err: trackingError, stepId: step.id }, 'Failed to track plugin action (non-critical)');
    }

    // ✅ P0 FIX: Return plugin tokens so they flow through StepOutput → ExecutionContext
    // This ensures tokens are properly tracked via setStepOutput() which handles retries correctly
    //
    // ✅ SCHEMA-DRIVEN: Attach source plugin/action metadata for downstream transforms
    // This allows transform operations to use schema-aware data handling without hardcoding
    const outputData = result.data;
    if (outputData && typeof outputData === 'object') {
      // Attach source metadata as non-enumerable properties (won't appear in JSON serialization)
      Object.defineProperty(outputData, '_sourcePlugin', {
        value: step.plugin,
        enumerable: false,
        writable: false
      });
      Object.defineProperty(outputData, '_sourceAction', {
        value: step.action,
        enumerable: false,
        writable: false
      });
      // Also attach output_schema if provided by compiler (avoids runtime lookup)
      if (step.output_schema) {
        Object.defineProperty(outputData, '_outputSchema', {
          value: step.output_schema,
          enumerable: false,
          writable: false
        });
      }
    }

    return {
      data: outputData,
      pluginTokens: pluginTokens
    };
  }

  /**
   * Transform parameters to match plugin schema expectations (GENERIC)
   *
   * Intelligently transforms parameters based on plugin schema:
   * - Detects 2D array parameters (array of arrays) and converts objects to row format
   * - Provides sensible defaults for missing required parameters
   * - Works for ALL plugins, not hardcoded to specific ones
   */
  /**
   * True when a plugin param's declared schema says it can accept a whole object
   * (not just a scalar). Generic, schema-driven signal used by the Item 8 runtime
   * slice to avoid JSON-stringifying an object that the executor is designed to
   * read field-by-field. Recognises: an explicit object `type` (or a union type
   * array including 'object'), or an `x-input-mapping.accepts` entry naming an
   * object form (e.g. 'file_object'). No plugin-specific branches.
   */
  private paramAcceptsObject(def: any): boolean {
    if (!def || typeof def !== 'object') return false;
    const t = def.type;
    if (t === 'object') return true;
    if (Array.isArray(t) && t.includes('object')) return true;
    const accepts = def['x-input-mapping']?.accepts;
    if (Array.isArray(accepts) && accepts.some((a: unknown) => typeof a === 'string' && /(^|_)object$/i.test(a))) {
      return true;
    }
    return false;
  }

  private async transformParametersForPlugin(
    pluginName: string,
    actionName: string,
    params: any,
    context: ExecutionContext
  ): Promise<any> {
    logger.debug({ pluginName, actionName }, 'Transforming parameters for plugin action');

    try {
      // Fetch plugin definition from PluginManager
      const PluginManager = (await import('../server/plugin-manager-v2')).PluginManagerV2;
      const pluginManager = await PluginManager.getInstance();
      const pluginDef = pluginManager.getPluginDefinition(pluginName);

      if (!pluginDef || !pluginDef.actions || !pluginDef.actions[actionName]) {
        logger.warn({ pluginName, actionName }, 'No definition found - skipping transformation');
        return params;
      }

      const actionDef = pluginDef.actions[actionName];
      const paramSchema = actionDef.parameters;

      if (!paramSchema || !paramSchema.properties) {
        logger.debug({ pluginName, actionName }, 'No parameter schema found - skipping transformation');
        return params;
      }

      const transformed = { ...params };

      // Flatten 'fields' mapping into top-level params if present
      // The compiler may generate { fields: { "Column": "{{var.field}}" } } for append_rows,
      // but the plugin executor expects { values: [[...]] } at the top level
      // O27: Only flatten if fields is a plain object mapping — NOT an array
      // document-extractor uses fields as an array of field definitions, which must be preserved
      if (transformed.fields && typeof transformed.fields === 'object' && !Array.isArray(transformed.fields)) {
        // Check if fields looks like x-variable-mapping metadata (bare refs like "attachment.mime_type")
        // vs actual column mappings (values with {{}} or literal data)
        const fieldValues = Object.values(transformed.fields)
        const allBareRefs = fieldValues.every(v => typeof v === 'string' && v.includes('.') && !v.includes('{{'))
        if (allBareRefs) {
          // O27b: This is x-variable-mapping metadata from the compiler
          // We need to transform it to a values array for Google Sheets append_rows
          logger.debug({ fieldKeys: Object.keys(transformed.fields), pluginName, actionName },
            'Detected x-variable-mapping metadata — transforming fields to values array');

          // Check if this action expects a 2D values array (like Google Sheets append_rows)
          const valuesParam = paramSchema?.properties?.values;
          const is2DValuesArray = valuesParam?.type === 'array' &&
                                  valuesParam?.items?.type === 'array';

          if (is2DValuesArray && !transformed.values) {
            // Transform fields mapping to values array
            try {
              transformed.values = this.transformFieldsToValuesArray(transformed.fields, context);
              logger.debug({
                fieldKeys: Object.keys(transformed.fields),
                rowCount: transformed.values.length,
                columnCount: transformed.values[0]?.length || 0
              }, 'Transformed fields mapping to values array');
            } catch (error) {
              logger.warn({ err: error, fieldKeys: Object.keys(transformed.fields) },
                'Failed to transform fields to values array - will rely on default value');
            }
          }

          delete transformed.fields;
        } else {
          for (const [fieldKey, fieldValue] of Object.entries(transformed.fields)) {
            if (!(fieldKey in transformed)) {
              transformed[fieldKey] = fieldValue;
            }
          }
          delete transformed.fields;
          logger.debug({ flattenedKeys: Object.keys(transformed) }, 'Flattened fields mapping into params');
        }
      }

      // Iterate through each parameter in the schema
      for (const [paramName, paramDef] of Object.entries(paramSchema.properties)) {
        const def = paramDef as any;

        // ===================================================================
        // DETECT 2D ARRAY PARAMETERS
        // Schema: { type: "array", items: { type: "array", items: {...} } }
        // ===================================================================
        const is2DArray = def.type === 'array' &&
                         def.items &&
                         def.items.type === 'array';

        if (is2DArray && transformed[paramName]) {
          const value = transformed[paramName];

          // If value is an object (not already an array), convert to 2D array
          if (typeof value === 'object' && !Array.isArray(value)) {
            logger.debug({ paramName, pluginName, actionName }, 'Converting object to 2D array for parameter');

            // Extract values from object in consistent order
            // Convert nested arrays to strings (Google Sheets doesn't accept nested arrays)
            const row = Object.values(value).map(v => {
              if (Array.isArray(v)) {
                return JSON.stringify(v);  // Convert arrays to JSON strings
              }
              if (typeof v === 'object' && v !== null) {
                return JSON.stringify(v);  // Convert objects to JSON strings
              }
              return v;  // Primitives stay as-is
            });
            transformed[paramName] = [row];  // Wrap in array to make it 2D

            logger.debug({ paramName, fieldCount: row.length }, 'Converted object to 2D array');
          }
          // If value is a 1D array, wrap it to make it 2D
          else if (Array.isArray(value) && value.length > 0 && !Array.isArray(value[0])) {
            logger.debug({ paramName }, 'Wrapping 1D array to 2D for parameter');
            transformed[paramName] = [value];
          }
        }

        // ===================================================================
        // STRING PARAMETER TYPE COERCION
        // If schema expects a string but got object/array, convert to JSON
        // ===================================================================
        if (def.type === 'string' && transformed[paramName] !== undefined) {
          const value = transformed[paramName];

          // Convert objects to JSON strings
          if (typeof value === 'object' && value !== null) {
            // Item 8 (Finding 2, runtime slice): if the consumer param DECLARES it
            // can accept a whole object (schema-driven — an `x-input-mapping.accepts`
            // entry naming an object form, or an object `type`), pass the raw object
            // through UN-stringified so the plugin executor's object branch can read
            // its fields (e.g. .data / .mimeType / .filename). An object only
            // reaches here from a PURE whole-object placeholder (e.g.
            // `file_content:"{{attachment_content}}"`) — inline/concatenated
            // placeholders are already stringified upstream by resolveAllVariables —
            // so this never changes normal scalar interpolation. Zero plugin-name
            // branches (driven entirely by the param's declared schema).
            if (this.paramAcceptsObject(def)) {
              logger.debug({ paramName, pluginName, actionName, keys: Object.keys(value) },
                'Param declares object acceptance — passing whole object through un-stringified (Item 8)');
            } else {
              logger.debug({ paramName, valueType: Array.isArray(value) ? 'array' : 'object' }, 'Converting to string for parameter');

              // Check if parameter has a format hint in schema
              const formatHint = def.format || def['x-format'];

              if (formatHint === 'structured-message' || paramName.toLowerCase().includes('message')) {
                // Format as a structured, readable message
                transformed[paramName] = this.formatObjectAsMessage(value);
              } else {
                // Default: JSON with indentation
                transformed[paramName] = JSON.stringify(value, null, 2);
              }
            }
          }
          // Convert numbers/booleans to strings
          else if (typeof value !== 'string') {
            transformed[paramName] = String(value);
          }
        }

        // ===================================================================
        // ✅ FIX: NUMBER PARAMETER TYPE COERCION
        // If schema expects number but got string, convert if valid numeric string
        // Handles cases like Google Drive returning file size as "245821" (string)
        // ===================================================================
        if ((def.type === 'number' || def.type === 'integer') && transformed[paramName] !== undefined) {
          const value = transformed[paramName];

          // Convert numeric strings to numbers
          if (typeof value === 'string') {
            // Check if it's a valid numeric string
            if (/^-?\d+(\.\d+)?$/.test(value.trim())) {
              const numValue = def.type === 'integer' ? parseInt(value, 10) : parseFloat(value);
              if (!isNaN(numValue)) {
                transformed[paramName] = numValue;
                logger.debug({ paramName, original: value, converted: numValue }, 'Converted string to number for parameter');
              }
            }
          }
        }

        // ===================================================================
        // ✅ FIX: BOOLEAN PARAMETER TYPE COERCION
        // If schema expects boolean but got string, convert common patterns
        // ===================================================================
        if (def.type === 'boolean' && transformed[paramName] !== undefined) {
          const value = transformed[paramName];

          if (typeof value === 'string') {
            const lowerValue = value.toLowerCase().trim();
            if (lowerValue === 'true' || lowerValue === '1' || lowerValue === 'yes') {
              transformed[paramName] = true;
              logger.debug({ paramName, original: value, converted: true }, 'Converted string to boolean');
            } else if (lowerValue === 'false' || lowerValue === '0' || lowerValue === 'no') {
              transformed[paramName] = false;
              logger.debug({ paramName, original: value, converted: false }, 'Converted string to boolean');
            }
          } else if (typeof value === 'number') {
            transformed[paramName] = value !== 0;
          }
        }

        // ===================================================================
        // PROVIDE DEFAULTS FOR REQUIRED PARAMETERS
        // ===================================================================
        if (paramSchema.required &&
            paramSchema.required.includes(paramName) &&
            transformed[paramName] === undefined) {

          // Provide sensible defaults based on parameter name and type
          const defaultValue = this.getDefaultValueForParameter(paramName, def);
          if (defaultValue !== undefined) {
            transformed[paramName] = defaultValue;
            logger.debug({ paramName, defaultValue }, 'Added default value for parameter');
          }
        }
      }

      logger.debug({ pluginName, actionName, transformed }, 'Parameter transformation complete');
      return transformed;
    } catch (error) {
      logger.warn({ err: error, pluginName, actionName }, 'Parameter transformation failed (non-critical)');
      return params;  // Return original params if transformation fails
    }
  }

  /**
   * Derive a stable idempotency key for a plugin action invocation
   * (Phase 6 — Tier 3 Fix #10).
   *
   * Properties of the returned key:
   *   • **Stable across retries** — `ErrorRecovery.executeWithRetry` wraps the
   *     ENTIRE step execution and retries on transient failures. Within a
   *     single retry chain, this method is called multiple times with the same
   *     `context` and `step`, so the key is identical for every attempt.
   *   • **Unique across iterations** — when a step runs inside a loop or
   *     scatter-gather body, the iteration/scatter index is appended so each
   *     logical invocation has a distinct key.
   *   • **Debug-friendly** — the key contains the executionId and stepId, so
   *     logs and audit events can correlate to it.
   *
   * Key format:
   *   `${executionId}:${stepId}[:iter=N][:scatter=N]`
   *
   * Plugin executors that want idempotent retries can read
   * `params._idempotency_key` and use it as their API's idempotency
   * mechanism (Stripe `Idempotency-Key` header, Slack `client_msg_id`,
   * a UPSERT primary key, etc.). Strip the field from `params` before
   * forwarding to APIs that reject unknown keys.
   *
   * Plugins that don't read it ignore it — zero behavior change.
   */
  private deriveIdempotencyKey(context: ExecutionContext, step: ActionStep): string {
    const parts: string[] = [context.executionId, step.id];

    // Loop context: ParallelExecutor.executeLoopIteration sets
    //   variables.loop = { item, index, iteration }
    const loopVar = context.getVariable('loop');
    if (loopVar && typeof loopVar === 'object' && typeof loopVar.index === 'number') {
      parts.push(`iter=${loopVar.index}`);
    }

    // Scatter context: ParallelExecutor.executeScatterItem sets
    //   variables.index = <scatter item index>
    // (only when not inside a loop, since both write `index`; loop has
    //  precedence via the loop.index check above, but we add scatter
    //  separately to disambiguate.)
    if (!loopVar) {
      const scatterIndex = context.getVariable('index');
      if (typeof scatterIndex === 'number') {
        parts.push(`scatter=${scatterIndex}`);
      }
    }

    return parts.join(':');
  }

  /**
   * Format an object as a readable message (for messaging platforms)
   * Converts objects to nicely formatted, human-readable text
   */
  private formatObjectAsMessage(obj: any): string {
    if (Array.isArray(obj)) {
      return obj.map((item, idx) => `${idx + 1}. ${this.formatObjectAsMessage(item)}`).join('\n');
    }

    if (typeof obj !== 'object' || obj === null) {
      return String(obj);
    }

    // Format object as key-value pairs
    const lines: string[] = [];
    for (const [key, value] of Object.entries(obj)) {
      // Skip empty values
      if (value === null || value === undefined || value === '') continue;

      // Format key: make it readable
      const formattedKey = key
        .replace(/_/g, ' ')
        .replace(/([A-Z])/g, ' $1')
        .trim()
        .split(' ')
        .map(word => word.charAt(0).toUpperCase() + word.slice(1))
        .join(' ');

      // Format value based on type
      if (Array.isArray(value)) {
        if (value.length === 0) continue;
        if (value.length <= 3) {
          lines.push(`*${formattedKey}:* ${value.join(', ')}`);
        } else {
          lines.push(`*${formattedKey}:* ${value.slice(0, 3).join(', ')} (+${value.length - 3} more)`);
        }
      } else if (typeof value === 'object') {
        lines.push(`*${formattedKey}:*\n${this.formatObjectAsMessage(value).split('\n').map(l => '  ' + l).join('\n')}`);
      } else {
        lines.push(`*${formattedKey}:* ${value}`);
      }
    }

    return lines.join('\n');
  }

  /**
   * Transform fields mapping to 2D values array for Google Sheets
   *
   * Converts: { "Date": "items.date", "Amount": "items.amount" }
   * To: [["2026-01-15", 100], ["2026-01-16", 200]]
   *
   * @param fieldsMapping - Object mapping column names to variable paths
   * @param context - Execution context to resolve variable references
   * @returns 2D array of values
   */
  private transformFieldsToValuesArray(fieldsMapping: Record<string, string>, context: ExecutionContext): any[][] {
    // Extract the source variable name from the first field reference
    // e.g., "high_value_items.date" -> "high_value_items"
    const firstFieldRef = Object.values(fieldsMapping)[0];
    const sourceVarName = firstFieldRef?.split('.')[0];

    if (!sourceVarName) {
      logger.warn({ fieldsMapping }, 'Cannot determine source variable from fields mapping');
      return [];
    }

    // Get the source data from context
    const sourceData = context.getVariable(sourceVarName);

    if (!sourceData) {
      logger.warn({ sourceVarName }, 'Source variable not found in context');
      return [];
    }

    // Ensure sourceData is an array
    const dataArray = Array.isArray(sourceData) ? sourceData : [sourceData];

    // Map each item in the array to a row of values
    const rows: any[][] = dataArray.map(item => {
      const row: any[] = [];

      for (const [_columnName, fieldPath] of Object.entries(fieldsMapping)) {
        // Extract the field name from the path (e.g., "high_value_items.date" -> "date")
        const fieldName = fieldPath.split('.').slice(1).join('.');

        // Get the value from the item
        let value = item;
        for (const part of fieldName.split('.')) {
          value = value?.[part];
        }

        // Convert null/undefined to empty string, keep other values as-is
        row.push(value ?? '');
      }

      return row;
    });

    logger.debug({
      sourceVarName,
      itemCount: dataArray.length,
      columnCount: Object.keys(fieldsMapping).length,
      rowCount: rows.length
    }, 'Transformed fields mapping to 2D values array');

    return rows;
  }

  /**
   * Get sensible default value for a parameter based on name and type
   */
  private getDefaultValueForParameter(paramName: string, paramDef: any): any {
    // Range parameters default to sheet name
    if (paramName.toLowerCase().includes('range')) {
      return 'Sheet1';
    }

    // If parameter has a default in schema, use it
    if (paramDef.default !== undefined) {
      return paramDef.default;
    }

    // Type-based defaults
    if (paramDef.type === 'string') return '';
    if (paramDef.type === 'number') return 0;
    if (paramDef.type === 'boolean') return false;
    if (paramDef.type === 'array') return [];
    if (paramDef.type === 'object') return {};

    return undefined;
  }

  /**
   * Determine if a step should use orchestration
   * Only AI tasks (summarize, analyze, decide) need orchestration
   * Deterministic plugin actions should execute directly
   */
  private shouldUseOrchestration(step: WorkflowStep): boolean {
    // LLM-based steps that need intelligent routing through orchestration
    // These steps require:
    // - Token budgeting per intent
    // - Model routing based on AIS + complexity scores
    // - Per-step execution tracking
    // - Compression policies
    const llmStepTypes = [
      'ai_processing',   // AI processing tasks
      'llm_decision',    // LLM-based decisions
      'summarize',       // Content summarization
      'extract',         // Information extraction
      'generate'         // Content generation
      // NOTE: 'transform' removed - most transforms are deterministic (map, filter, group, etc.)
      // Only complex transforms with AI analysis should use ai_processing type
    ];

    if (llmStepTypes.includes(step.type)) {
      return true;
    }

    // Plugin action steps should NOT use orchestration
    // These are direct API calls to external services - no LLM needed
    if (step.type === 'action') {
      return false;
    }

    // Enrich, validation, comparison - default to false for efficiency
    // These are typically deterministic operations
    return false;
  }

  /**
   * Execute LLM decision step (uses AgentKit)
   * Also handles ai_processing steps from Smart Agent Builder
   */
  private async executeLLMDecision(
    step: LLMDecisionStep | AIProcessingStep,
    params: any,
    context: ExecutionContext
  ): Promise<{ data: any; tokensUsed: { total: number; prompt: number; completion: number } }> {
    logger.info({ stepId: step.id, stepName: step.name }, 'Executing LLM decision');

    const stepStartTime = Date.now();
    let selectedModel: string | undefined;
    let routingDecision: any;

    /*
     * ─────────────────────────────────────────────────────────────────────────
     * PER-STEP MODEL ROUTING — now asked for, rather than described.
     *
     * What was here: the whole block commented out behind
     * "TODO: Re-enable once TaskComplexityAnalyzer and PerStepModelRouter are
     * implemented". Neither class exists. So `selectedModel` was ALWAYS
     * undefined, every step fell through to the account-wide default, and the
     * admin toggle it checks first produced a log line and nothing else.
     *
     * Measured before this change: 0 routing decisions across 1,000 steps in 30
     * days, with "AIS Routing Enabled" switched on the whole time. The last
     * decision of any kind was 2026-03-29.
     *
     * The unimplemented routers were never needed. `RoutingService` exists,
     * works, and is what `WorkflowOrchestrator.executeStep` already uses — so
     * the pilot asks the orchestrator for a NAME through `routeModelFor` and
     * keeps its own lightweight direct call. That separation is the point: WP-3
     * was right that `runAgentKit` has no business inside a scatter, and wrong
     * only in that model selection went out with it.
     *
     * `null` whenever routing has no opinion, which leaves today's behaviour
     * exactly as it is.
     * ─────────────────────────────────────────────────────────────────────────
     */
    try {
      if (context.orchestrator?.routeModelFor) {
        selectedModel =
          (await context.orchestrator.routeModelFor(step, context)) ?? undefined;

        if (selectedModel) {
          logger.info({ stepId: step.id, selectedModel }, 'Per-step routing chose a model');
        } else {
          logger.debug({ stepId: step.id }, 'Per-step routing had no opinion; using the account default');
        }
      }
    } catch (routingError) {
      logger.error({ err: routingError, stepId: step.id }, 'Routing failed - falling back to agent default');
      // Continue with agent default model
    }

    /*
     * THE RESOLVED PROMPT, NOT THE TEMPLATE.
     *
     * This read `step.prompt` — the raw step as written in the plan — so every
     * `{{…}}` in it reached the model as literal text. `params` is what
     * `resolveAllVariables` produced for this step, so it carries the same
     * prompt with its references filled in. The raw step stays as the
     * fallback for a step whose prompt was never resolvable.
     */
    const prompt = params?.prompt || step.prompt || step.description || step.name;

    // FIX: Extract variable references from prompt and resolve them into params
    // This handles cases where Smart Agent Builder creates prompts like:
    // "Analyze the following emails: {{step1.data}}"
    // We need to extract step1.data and add it to params
    logger.debug({ stepId: step.id, params, prompt }, 'LLM decision original params and prompt');

    const enrichedParams = { ...params };

    // Extract all {{variable}} references from the prompt
    const variablePattern = /\{\{([^}]+)\}\}/g;
    const matches = prompt.match(variablePattern);

    if (matches && matches.length > 0) {
      logger.debug({ stepId: step.id, matches }, 'Found variable references in prompt');

      for (const match of matches) {
        try {
          const resolved = context.resolveVariable(match);

          // Extract the variable name for use as a key
          // e.g., "{{step1.data}}" -> "step1_data"
          const varName = match.replace(/\{\{|\}\}/g, '').replace(/\./g, '_');

          // Only add to params if it's not already there
          if (!enrichedParams[varName]) {
            enrichedParams[varName] = resolved;
            logger.debug({ stepId: step.id, varName, match }, 'Added variable to params from prompt');
          }
        } catch (error: any) {
          logger.warn({ err: error, stepId: step.id, match }, 'Could not resolve variable from prompt');
        }
      }
    }

    // If params are still empty after enrichment, try to get data from previous step
    if (Object.keys(enrichedParams).length === 0) {
      logger.debug({ stepId: step.id }, 'Params still empty - checking for previous step outputs');

      const allOutputs = context.getAllStepOutputs();
      if (allOutputs.size > 0) {
        // Get the last step's output
        const outputsArray = Array.from(allOutputs.entries());
        const [lastStepId, lastOutput] = outputsArray[outputsArray.length - 1];

        logger.debug({ stepId: step.id, lastStepId }, 'Using output from previous step as default params');
        enrichedParams.data = lastOutput.data;
      }
    }

    logger.debug({ stepId: step.id, enrichedParams }, 'LLM decision enriched params');

    // D-B8 fix: Classify-aware handling for ai_processing/classify steps
    // Classify steps need the input array included in the prompt and must return
    // a JSON array with the classification field appended to each item.
    const aiType = (step as any).config?.ai_type || (step as any).config?.type;
    if (aiType === 'classify') {
      const classifyResult = await this.executeClassifyStep(step, enrichedParams, context, selectedModel);
      if (classifyResult) {
        return classifyResult;
      }
      // Fall through to generic LLM path if classify handling couldn't resolve input
      logger.warn({ stepId: step.id }, 'Classify handler could not resolve input array, falling through to generic LLM path');
    }

    const contextSummary = this.buildContextSummary(context);

    // Preprocess data to reduce token usage before sending to LLM.
    // This strips large fields (e.g., full email bodies) that aren't needed for LLM analysis.
    // The original data remains in context for downstream steps that need complete content.
    let preprocessedParams = enrichedParams;
    if (step.type === 'ai_processing') {
      try {
        // Log input size before preprocessing
        const inputSize = JSON.stringify(enrichedParams).length;
        logger.info(
          { stepId: step.id, inputSizeChars: inputSize },
          '[Preprocessing] Input size before preprocessing'
        );

        const preprocessResult = await DataPreprocessor.preprocess(enrichedParams, {
          removeNoise: true,
          extractMetadata: false, // Skip metadata extraction for performance
          normalizeData: false,   // Skip normalization - we just want to strip large fields
          deduplicate: false,
        });
        if (preprocessResult.success) {
          preprocessedParams = preprocessResult.cleanedInput;
          const outputSize = JSON.stringify(preprocessedParams).length;
          const savings = inputSize - outputSize;
          const savingsPercent = inputSize > 0 ? ((savings / inputSize) * 100).toFixed(1) : '0';
          logger.info(
            { stepId: step.id, inputSizeChars: inputSize, outputSizeChars: outputSize, savingsChars: savings, savingsPercent },
            `[Preprocessing] Reduced input by ${savingsPercent}% (${savings} chars saved)`
          );
        }
      } catch (preprocessError) {
        // Non-fatal: continue with original params if preprocessing fails
        logger.warn({ err: preprocessError, stepId: step.id }, 'Data preprocessing failed, using original params');
      }
    }

    // WP-13: Guard ai_processing steps against hallucination when their input is
    // empty. Without this guard, an LLM asked to "create an HTML table of
    // delivery updates" will fabricate plausible rows when handed an empty
    // array — and the downstream notify step will deliver the fake data to
    // the user as if it were real.
    //
    // Layer 1: Short-circuit if the resolved input is empty. Return a
    //          deterministic "no data" payload — no LLM call, no fabrication.
    // Layer 2: If not empty, prepend an anti-hallucination system instruction
    //          to the prompt. Defence in depth for cases where the input is
    //          technically non-empty but contains no usable data.
    if (step.type === 'ai_processing') {
      const emptyCheck = this.detectEmptyAIProcessingInput(preprocessedParams, step);
      if (emptyCheck.isEmpty) {
        logger.warn(
          { stepId: step.id, reason: emptyCheck.reason },
          '[WP-13] ai_processing input is empty — returning deterministic no-data response (skipping LLM call to prevent hallucination)'
        );
        return {
          data: emptyCheck.noDataPayload,
          tokensUsed: { total: 0, prompt: 0, completion: 0 },
        };
      }
    }

    // Build prompt with vision support if images are present
    // Async to support PDF-to-image conversion
    const { fullPrompt, isVisionMode } = await this.buildLLMPrompt(
      prompt,
      contextSummary,
      preprocessedParams
    );

    // Vision mode warning: runAgentKit doesn't support multimodal content
    // Vision extraction should go through orchestration (ExtractHandler)
    if (isVisionMode) {
      logger.warn({ stepId: step.id }, 'Vision mode detected but runAgentKit fallback path. Vision requires orchestration to be enabled.');
    }

    // Convert to string for runAgentKit (vision is handled by orchestration)
    let promptString = typeof fullPrompt === 'string'
      ? fullPrompt
      : fullPrompt.find((p: any) => p.type === 'text')?.text || JSON.stringify(fullPrompt);

    // WP-13 Layer 2: Prepend anti-hallucination guardrail for ai_processing
    // generate/summarize steps. Cheap (~40 tokens), catches cases where input
    // is technically non-empty but has no usable content (e.g. object with
    // empty arrays, all-whitespace strings).
    if (step.type === 'ai_processing') {
      promptString =
        'IMPORTANT — DATA INTEGRITY RULE: If the input data provided below is empty, ' +
        'null, or contains no real items, respond with exactly "No data available." ' +
        'Do NOT invent, infer, or fabricate example values, names, IDs, dates, or ' +
        'any other content. Returning placeholder or example data is a critical failure.\n\n' +
        promptString;
    }

    // WP-43: Bridge the prompt-vs-data shape drift caused by upstream
    // auto-injected `rows_to_objects`. The Phase 3 IR-author LLM often
    // transcribes the user's column-letter wording verbatim (e.g. "Use column
    // A as task_name") into ai_processing.instruction, not knowing that
    // `rows_to_objects` will convert the 2D array into objects with header
    // keys before the AI step runs. Without help, the AI takes the
    // instruction's "2D array / column A" framing literally and either
    // fabricates or returns empty results despite the data being right there.
    //
    // Fix: when the runtime detects ai_processing input is an array of
    // objects, prepend a brief shape hint that maps positional column
    // letters → the actual named keys. ~50 tokens; only fires on
    // post-rows_to_objects shapes, so 2D-array and scalar inputs are
    // unaffected.
    /*
     * ─────────────────────────────────────────────────────────────────────────
     * THE VOLATILE PARTS GO LAST, SO THE STATIC PART CAN BE CACHED.
     *
     * A provider prompt cache matches on a PREFIX. These two blocks — the data
     * shape hint and today's date — both change: the first with the shape of
     * the data, the second every day. They used to be PREPENDED, which put two
     * moving blocks in front of the ~4,300 tokens that never move, so nothing
     * after them could ever be reused.
     *
     * Measured on production before this change: the receptionist's classifier
     * sends 4,871 input tokens to receive 37, 936 times in 40 hours, and only
     * 8% of those calls hit the cache. A hit costs $0.00207 against $0.00379
     * cold — the cache was working and almost never being reached.
     *
     * So they are collected here and appended AFTER the static instruction and
     * its output schema. Same text, same facts, same information available to
     * the model; only the order changes. The wording moved from "the
     * instruction below" to "above" because that is now where it sits.
     * ─────────────────────────────────────────────────────────────────────────
     */
    let volatilePreamble = '';
    if (step.type === 'ai_processing') {
      // DataPreprocessor may unwrap `{ input: [...] }` into the array itself,
      // so check both shapes: the unwrapped array OR `.input` nested inside a
      // wrapper. Fall back to `enrichedParams.input` (pre-preprocess) if both
      // miss — same data the prompt's "Data for Analysis" section will show.
      const aiInput = Array.isArray(preprocessedParams)
        ? preprocessedParams
        : (preprocessedParams?.input ?? enrichedParams?.input);
      let shapeHint = '';
      if (Array.isArray(aiInput) && aiInput.length > 0) {
        const firstObj = aiInput.find((it: any) => it && typeof it === 'object' && !Array.isArray(it));
        if (firstObj) {
          const keys = Object.keys(firstObj);
          if (keys.length > 0) {
            const positional = keys
              .slice(0, 26)
              .map((k, i) => `column ${String.fromCharCode(65 + i)} = ${JSON.stringify(k)}`)
              .join(', ');
            shapeHint =
              `INPUT DATA SHAPE: The input below is an array of ${aiInput.length} object(s) with these named keys: ${JSON.stringify(keys)}. ` +
              `If the instruction above references columns by letter or sheet position (e.g. "column A", "column G", or "2D array of rows"), ` +
              `treat them as positional aliases for these keys (${positional}). Use the named keys directly when extracting values.\n\n`;
          }
        }
      }
      // WP-43 part 2: Many ai_processing instructions reference temporal terms
      // ("now", "today", "the next 3 days"), but the prompt never anchored
      // those to a concrete date — the LLM has no reliable "today" reference
      // and conservatively returns nothing when asked to filter by date range.
      // Always inject the current date so date-relative reasoning has a basis.
      const today = new Date();
      const todayISO = today.toISOString().slice(0, 10);
      const todayHuman = today.toUTCString().slice(0, 16); // e.g. "Sun, 17 May 2026"
      const datePreamble =
        `CURRENT DATE: Today is ${todayISO} (${todayHuman}). When the instruction above references "today", "now", "the next N days", ` +
        `"this week", or any other temporal anchor, use this date as the reference point. Dates in the input data may use formats like DD/MM/YYYY or D/M/YYYY — interpret them in that locale unless explicitly told otherwise.\n\n`;
      volatilePreamble = shapeHint + datePreamble;
    }

    // I3: Append JSON output instruction when output_schema is defined
    // This tells the LLM to respond with structured JSON instead of free-form text
    const outputSchema = (step as any).config?.output_schema || (step as any).output_schema;
    if (outputSchema && outputSchema.properties) {
      const fields = Object.entries(outputSchema.properties).map(([name, prop]: [string, any]) =>
        `  - "${name}": ${prop.type || 'string'}${prop.description ? ` — ${prop.description}` : ''}`
      ).join('\n');
      promptString += `\n\nIMPORTANT: Respond with a valid JSON object containing these fields:\n${fields}\n\nRespond ONLY with the JSON object. No markdown code blocks, no text before or after. Ensure HTML content in string values is properly escaped.`;
    }

    /*
     * The moving parts, after everything fixed. Built above, appended here so
     * the cacheable prefix is the integrity rule, the step's own instruction
     * and its output schema — all three identical on every run of this step.
     * See the note above the shape hint for the measurement behind this.
     */
    if (volatilePreamble) {
      promptString += `\n\n${volatilePreamble}`;
    }

    // WP-3: Route ai_processing steps through callLLMDirect (lightweight, no runAgentKit overhead).
    // llm_decision steps still use runAgentKit (they need tools/plugins).
    const isAIProcessing = step.type === 'ai_processing';

    let result: { success: boolean; response: string; tokensUsed: any; error?: string; toolCalls?: any[] };

    if (isAIProcessing) {
      // Direct provider call — no memory, no plugins, no tool loop
      const directResult = await this.callLLMDirect(
        promptString,
        context,
        step.id,
        /*
         * ───────────────────────────────────────────────────────────────────
         * A STEP MAY NAME ITS OWN MODEL, AND IT OUTRANKS ROUTING.
         *
         * Routing picks one model for the whole agent's AIS, which is the
         * wrong grain when one plan holds two very different questions. The
         * mail agent's triage answers yes/no from a subject line and 200
         * characters, once per stranger; its decide step reasons over a
         * client's message, their history and the service list, a handful of
         * times a day. Routing sent both to `gpt-5`.
         *
         * Measured on one afternoon of testing: 150 model calls, $1.05, and
         * 146 of them were the triage. 97% of the spend went to asking a
         * reasoning model whether a shoe-shop newsletter was a sales enquiry.
         *
         * So the plan author, who knows which question a step asks, can say so.
         * Absent on a step, nothing changes: routing decides, then the account
         * default.
         * ───────────────────────────────────────────────────────────────────
         */
        (step as { model?: string }).model || selectedModel
      );
      result = {
        success: true,
        response: directResult.text,
        tokensUsed: { total: directResult.totalTokens, prompt: directResult.inputTokens, completion: directResult.outputTokens },
        toolCalls: [],
      };
    } else {
      // llm_decision: use runAgentKit for tool-calling capabilities
      const agentForExecution: any = {
        ...context.agent,
      };

      // IMPORTANT: Do NOT inject step.config.output_schema into agent.output_schema
      // - agent.output_schema = delivery instructions (array of {type: "EmailDraft", config: {...}})
      // - step.config.output_schema = JSON Schema for structured extraction (handled by orchestration)
      // Mixing these two causes "outputSchema.filter is not a function" error in runAgentKit

      if (selectedModel) {
        agentForExecution.model_preference = selectedModel;
      }

      result = await runAgentKit(
        context.userId,
        agentForExecution,
        promptString,
        {},
        context.sessionId,
        context.executionId  // Pass execution_id for BI token tracking
      );

      if (!result.success) {
        throw new ExecutionError(
          result.error || 'LLM decision failed',
          'LLM_DECISION_FAILED',
          step.id
        );
      }
    }

    // Update routing metrics if routing was used
    // TODO: Re-enable once PerStepModelRouter and RoutingMemoryService are implemented
    if (routingDecision) {
      const executionTimeMs = Date.now() - stepStartTime;
      const stepIndex = context.completedSteps.length;

      // await this.modelRouter.updateRoutingMetrics(
      //   context.executionId,
      //   stepIndex,
      //   result.tokensUsed.total,
      //   executionTimeMs,
      //   true,
      //   undefined  // Cost calculation can be added later
      // );

      // // === LEARN FROM THIS EXECUTION ===
      // // Feed the outcome back into routing memory for future optimization
      // const RoutingMemoryService = (await import('./RoutingMemoryService')).RoutingMemoryService;
      // const routingMemory = RoutingMemoryService.getInstance();

      // await routingMemory.learnFromExecution(
      //   context.agentId,
      //   context.userId,
      //   context.executionId,
      //   stepIndex,
      //   step.type,
      //   routingDecision.selectedModel.tier,
      //   true, // success (since we got here without error)
      //   result.tokensUsed.total,
      //   executionTimeMs,
      //   undefined // cost will be calculated in future
      // );
    }

    // Return AI processing result with multiple field aliases for flexibility
    // This allows users to reference the output semantically based on their use case:
    // - {{stepX.data.result}} - generic, always works
    // - {{stepX.data.summary}} - for summarization tasks
    // - {{stepX.data.analysis}} - for analysis tasks
    // - {{stepX.data.decision}} - for decision-making tasks
    // - {{stepX.data.response}} - raw response
    const aiResponse = result.response;

    // ✅ FIX: Clean summarization output to remove meta-commentary and narrative
    // Apply cleaning for summarization steps to prevent duplicate content in emails
    const shouldClean = step.name?.toLowerCase().includes('summarize') ||
                       step.prompt?.toLowerCase().includes('summarize') ||
                       step.description?.toLowerCase().includes('summarize');

    const cleanedResponse: string | Record<string, any> = shouldClean && typeof aiResponse === 'string'
      ? this.cleanSummaryOutput(aiResponse)
      : aiResponse;

    // I3 + Direction #2: If step has output_schema, extract structured JSON and validate.
    // Schema declaration opts in to enforcement — no silent alias-wrapper fallback.
    const stepOutputSchema = (step as any).config?.output_schema || (step as any).output_schema;
    const hasProperties = stepOutputSchema?.properties && typeof stepOutputSchema.properties === 'object';
    const hasFieldsArray = Array.isArray(stepOutputSchema?.fields);
    if (stepOutputSchema && (hasProperties || hasFieldsArray)) {
      return this.extractValidateAndReturn(
        cleanedResponse, stepOutputSchema, step, context, result.tokensUsed, 1,
      );
    }

    return {
      data: {
        // Generic aliases (always available)
        result: cleanedResponse,
        response: cleanedResponse,
        output: cleanedResponse,

        // Semantic aliases for common use cases
        summary: cleanedResponse,
        analysis: cleanedResponse,
        decision: cleanedResponse,
        reasoning: cleanedResponse,
        classification: cleanedResponse,

        // Additional metadata
        toolCalls: result.toolCalls,
      },
      tokensUsed: result.tokensUsed, // Return full breakdown {total, prompt, completion}
    };
  }

  /**
   * WP-3: Lightweight direct LLM call for ai_processing steps.
   *
   * Bypasses runAgentKit entirely — no memory loading, no plugin context,
   * no tool-calling loop, no session management. Follows the BaseHandler.callLLM()
   * pattern from the orchestration layer.
   *
   * Used for: classify, generate, summarize, extract — any AI step that
   * processes data without needing plugin tools.
   */
  private async callLLMDirect(
    prompt: string,
    context: ExecutionContext,
    stepId: string,
    modelOverride?: string
  ): Promise<{
    text: string;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
  }> {
    /*
     * ─────────────────────────────────────────────────────────────────────────
     * TWO SOURCES, NOT THREE. `model_preference` WAS NEVER ONE OF THEM.
     *
     * The middle rung read `agent.model_preference`, which WP-3 named as how an
     * ai_processing step would pick its model. That column does not exist on
     * `agents` — the read has always produced `undefined` on every agent, for
     * every run, and fallen through. It was not per-agent control that was
     * misconfigured; it was per-agent control that was never wired.
     *
     * Removed rather than implemented, because the gap it left is now filled
     * properly: the step's routing decision arrives as `modelOverride` (see the
     * caller), which is per-STEP and therefore strictly better than per-agent —
     * a triage on a snippet and a reply drafted from a client's history should
     * not be obliged to share a model just because one agent owns both.
     *
     * What remains: an explicit override, or the account-wide default.
     * ─────────────────────────────────────────────────────────────────────────
     */
    const modelPref = modelOverride || '';
    let provider: 'openai' | 'anthropic';
    let model: string;

    if (modelPref.includes(':')) {
      const [prov, mod] = modelPref.split(':');
      provider = prov as 'openai' | 'anthropic';
      model = mod;
    } else if (modelPref) {
      model = modelPref;
      // Detect provider from model name
      if (model.includes('claude') || model.includes('haiku') || model.includes('sonnet') || model.includes('opus')) {
        provider = 'anthropic';
      } else {
        provider = 'openai';
      }
    } else {
      // No override or agent preference — load from DB config (includes fallback defaults)
      const config = await systemConfigRepository.getAgentExecutionAIProcessingConfig();
      provider = config.provider as 'openai' | 'anthropic';
      model = config.model;
    }

    // Sanitize model name
    model = model.trim().replace(/^["']|["']$/g, '');

    logger.info({ stepId, model, provider }, 'WP-3: callLLMDirect — direct provider call (no runAgentKit)');

    // PD-3: Runtime token-budget warning. Estimate prompt tokens (~4 chars/token
    // rule of thumb) and warn when approaching 80% of the target model's TPM
    // budget. This surfaces token bloat early — before the provider returns a
    // 429. Operators can see the warning in logs and investigate scatter/merge
    // patterns feeding this step.
    const estimatedTokens = Math.ceil(prompt.length / 4);
    const tpmBudget = this.getModelTPMBudget(model);
    if (tpmBudget && estimatedTokens > tpmBudget * 0.8) {
      logger.warn(
        {
          stepId,
          model,
          estimatedTokens,
          tpmBudget,
          utilizationPct: Math.round((estimatedTokens / tpmBudget) * 100),
        },
        `[PD-3] LLM call estimated at ${estimatedTokens} tokens — exceeds 80% of ${tpmBudget} TPM budget for ${model}. Risk of 429. Investigate upstream scatter-gather or data inflation.`
      );
    }

    const { ProviderFactory } = await import('@/lib/ai/providerFactory');
    const { rejectsSamplingParameters } = await import('@/lib/ai/providers/openaiProvider');
    const aiProvider = ProviderFactory.getProvider(provider);
    const maxOutputTokens = aiProvider.getMaxOutputTokens(model);
    // Cap max_tokens to avoid Anthropic's streaming requirement for long operations.
    // ai_processing steps (classify, generate, extract) typically need < 8K output.
    const cappedMaxTokens = Math.min(maxOutputTokens, 16000);

    const response = await aiProvider.chatCompletion(
      {
        model,
        messages: [
          { role: 'system', content: 'You are a workflow step executor. Follow the instructions precisely. When asked to generate HTML, respond with well-formatted HTML. When asked for JSON, respond with valid JSON only. Do not add commentary or explanation unless asked.' },
          { role: 'user', content: prompt }
        ],
        /*
         * ───────────────────────────────────────────────────────────────────
         * TEMPERATURE ONLY WHERE THE MODEL ACCEPTS ONE.
         *
         * This sent `0.3` unconditionally. The reasoning families — `gpt-5*`,
         * `o1`, `o3`, `o4` — accept only their default sampling settings and
         * answer anything else with a plain 400:
         *
         *   Unsupported value: 'temperature' does not support 0.3 with this
         *   model. Only the default (1) is supported.
         *
         * It never surfaced while every ai_processing step ran on one
         * hardcoded Anthropic default. The moment per-step routing could
         * actually choose a model, a live run routed to `gpt-5` and every AI
         * step in the plan failed on this — a 400 that no model-fallback catches,
         * because the model is fine and the parameter is not.
         *
         * `rejectsSamplingParameters` already existed on the OpenAI provider,
         * already listed exactly these families, and was simply never asked
         * here. Omitting the key entirely is what those models want; sending
         * the default explicitly is also refused.
         * ───────────────────────────────────────────────────────────────────
         */
        ...(rejectsSamplingParameters(model) ? {} : { temperature: 0.3 }),
        max_tokens: cappedMaxTokens,
        /*
         * ───────────────────────────────────────────────────────────────────
         * ROUTE EVERY RUN OF THIS STEP AT THE SAME CACHE.
         *
         * The prefix of this prompt is now identical on every run of a given
         * step (see the reorder note above `volatilePreamble`), but a provider
         * cache is per machine and requests land wherever. This key asks for
         * them to be kept together, which is the difference between a cache
         * that exists and a cache that is reached.
         *
         * Measured before this: 8% of these calls hit the cache, and a hit
         * costs $0.00207 against $0.00379 cold. This one step was 81% of all
         * platform model spend.
         *
         * Keyed on the agent and the step, so two agents running the same
         * catalogue plan do not contend, and a step's own prompt change simply
         * stops matching — content is what the provider compares, so a stale
         * key can never return another step's answer.
         *
         * The precedent is the chat planner, which was the only call site in
         * the repo sending one of these.
         * ───────────────────────────────────────────────────────────────────
         */
        prompt_cache_key: `pilot-step-${context.agentId || 'noagent'}-${stepId}`,
      },
      {
        userId: context.userId,
        feature: 'ai_processing',
        component: 'step_executor_direct',
        category: 'workflow_execution',
        activity_type: 'llm_call',
        activity_name: `ai_processing_${stepId}`,
        workflow_step: stepId,
        agent_id: context.agentId,
        execution_id: context.executionId,
        // X-1 slice X1-0: the run's grouping id, so this call can be tied to
        // the run that caused it.
        sessionId: context.sessionId,
      }
    );

    const text = response.choices?.[0]?.message?.content || '';

    return {
      text,
      inputTokens: response.usage?.prompt_tokens || 0,
      outputTokens: response.usage?.completion_tokens || 0,
      totalTokens: response.usage?.total_tokens || 0,
    };
  }

  /**
   * Direction #2: Extract structured JSON from LLM response, validate against
   * output_schema, and optionally repair once on failure.
   *
   * Flow:
   *   1. Try to extract structured JSON from the response
   *   2. Validate extracted data against the declared schema
   *   3. If valid → return
   *   4. If invalid and attempt === 1 → re-prompt LLM with validation errors, recurse with attempt 2
   *   5. If invalid and attempt === 2 → throw SchemaViolationError (hard fail)
   *
   * Replaces the old I3 alias-wrapper fallback path for schema-declared steps.
   */
  private async extractValidateAndReturn(
    response: string | Record<string, any>,
    schema: any,
    step: any,
    context: ExecutionContext,
    tokensUsed: any,
    attempt: number,
  ): Promise<{ data: any; tokensUsed: any }> {
    const stepId = step.id || step.step_id

    // Step 1: Extract structured data from response
    let extracted: Record<string, any> | null = null

    if (typeof response === 'object' && response !== null && !Array.isArray(response)) {
      // Response is already an object — check if it's usable or garbage
      const isGarbage = 'memory_context' in response || 'agent_memory_context' in response || 'user_profile' in response
      if (isGarbage) {
        logger.warn({ stepId, keys: Object.keys(response).slice(0, 5) },
          '[Dir2] LLM returned memory context dump — treating as extraction failure')
        // Fall through to repair path with null extracted
      } else {
        extracted = response
      }
    } else if (typeof response === 'string') {
      // Try to parse JSON from string
      const jsonStr = this.extractBalancedJSON(response, '{')
      if (jsonStr) {
        try {
          extracted = JSON.parse(jsonStr)
        } catch {
          // Fall through to repair path
        }
      }
    }

    // Step 2: If extraction failed entirely, handle as schema failure
    if (!extracted) {
      return this.handleSchemaFailure(
        step, context, typeof response === 'string' ? response : JSON.stringify(response),
        schema, 'extraction_failed', attempt, null, tokensUsed,
      )
    }

    // Step 3: Validate extracted data against schema
    const validation = validateAIOutput(extracted, schema, stepId)

    if (validation.valid) {
      logger.info({ stepId, fields: Object.keys(extracted), attempt },
        '[Dir2] AI output validated successfully against schema')
      return { data: extracted, tokensUsed }
    }

    // Step 4: Validation failed — try repair or hard fail
    return this.handleSchemaFailure(
      step, context, typeof response === 'string' ? response : JSON.stringify(response),
      schema, 'validation_failed', attempt, validation, tokensUsed,
    )
  }

  /**
   * Direction #2: Handle schema validation failure with optional repair attempt.
   * Attempt 1 → re-prompt LLM with validation errors.
   * Attempt 2 → throw SchemaViolationError.
   */
  private async handleSchemaFailure(
    step: any,
    context: ExecutionContext,
    rawResponse: string,
    schema: any,
    reason: 'extraction_failed' | 'validation_failed',
    attempt: number,
    validation: AIOutputValidationResult | null,
    tokensUsed: any,
  ): Promise<{ data: any; tokensUsed: any }> {
    const stepId = step.id || step.step_id

    if (attempt === 1) {
      // One repair attempt: re-prompt with the validation feedback
      const originalPrompt = step.prompt || step.description || ''
      const repairPrompt = buildRepairPrompt({
        originalPrompt,
        previousResponse: rawResponse,
        schema,
        validation,
        reason,
      })

      logger.warn({ stepId, reason, errorCount: validation?.errors?.length ?? 0 },
        '[Dir2] AI output validation failed — attempting repair (attempt 1)')

      const repaired = await this.callLLMDirect(repairPrompt, context, stepId)

      // Recurse with attempt 2 — parse the repair response
      return this.extractValidateAndReturn(
        repaired.text, schema, step, context,
        { total: tokensUsed.total + repaired.totalTokens, prompt: tokensUsed.prompt + repaired.inputTokens, completion: tokensUsed.completion + repaired.outputTokens },
        2,
      )
    }

    // Attempt 2 failed — hard fail
    logger.error({ stepId, reason, errors: validation?.errors?.slice(0, 3) },
      '[Dir2] AI output validation failed after repair attempt — throwing SchemaViolationError')

    throw new SchemaViolationError({
      stepId,
      slotName: step.output_variable,
      expected: validation?.expectedShape ?? 'declared schema',
      actual: validation?.actualShape ?? 'unparseable response',
      errors: validation?.errors ?? [{ path: '', reason: reason, expected: 'valid JSON', actual: 'extraction failed' }],
      rawResponse: rawResponse.substring(0, 1000),
      repairAttempted: true,
    })
  }

  /**
   * D-B8: Execute ai_processing/classify step with structured array I/O.
   *
   * Classify steps receive an array of items and must return the same array
   * with a classification field appended to each item. This method:
   * 1. Resolves the input array from params or context variables
   * 2. Builds a prompt that includes the data and requests JSON array output
   * 3. Parses the LLM response as a JSON array
   * 4. Falls back to returning null if input can't be resolved (caller uses generic path)
   */
  private async executeClassifyStep(
    step: any,
    params: any,
    context: ExecutionContext,
    selectedModel?: string
  ): Promise<{ data: any; tokensUsed: any } | null> {
    // Resolve the input array
    let inputArray: any[] | null = null;

    // Try params.input first (already resolved by resolveAllVariables)
    if (Array.isArray(params.input)) {
      inputArray = params.input;
    } else if (typeof params.input === 'string' && params.input.startsWith('{{')) {
      // Still a template — try resolving it
      try {
        const resolved = context.resolveVariable(params.input);
        if (Array.isArray(resolved)) inputArray = resolved;
      } catch { /* fall through */ }
    }

    // Try resolving from step.input or step.config.input
    if (!inputArray) {
      const inputRef = step.config?.input || step.input;
      if (inputRef) {
        try {
          const ref = typeof inputRef === 'string' && !inputRef.includes('{{')
            ? `{{${inputRef}}}` : inputRef;
          const resolved = context.resolveVariable(ref);
          if (Array.isArray(resolved)) inputArray = resolved;
        } catch { /* fall through */ }
      }
    }

    if (!inputArray || inputArray.length === 0) {
      logger.warn({ stepId: step.id }, 'Classify step: could not resolve input array');
      return null;
    }

    const labels = step.config?.labels || ['positive', 'negative'];
    const classField = step.config?.output_schema?.fields?.[0]?.name || 'classification';
    const instruction = step.prompt || step.config?.instruction || step.description || '';

    logger.info({
      stepId: step.id,
      inputCount: inputArray.length,
      labels,
      classField,
    }, 'Executing classify step with resolved input array');

    // Build classify-specific prompt with data included
    // Truncate items to key fields to stay within token limits
    const truncatedItems = inputArray.map((item: any, idx: number) => {
      const summary: any = { _index: idx };
      // Include common text fields for classification
      for (const key of ['subject', 'snippet', 'from', 'to', 'date', 'name', 'title', 'text', 'body', 'content', 'description']) {
        if (item[key] !== undefined) summary[key] = typeof item[key] === 'string' ? item[key].substring(0, 500) : item[key];
      }
      // Include id for tracking
      if (item.id) summary.id = item.id;
      if (item.message_id) summary.message_id = item.message_id;
      return summary;
    });

    const classifyPrompt = `You are a classification engine. ${instruction}

LABELS: ${labels.join(', ')}

DATA (${truncatedItems.length} items):
${JSON.stringify(truncatedItems, null, 1)}

TASK: For each item, determine which label applies. Return a JSON array with ${truncatedItems.length} elements. Each element must be an object with:
- "_index": the item's index from the input
- "${classField}": one of ${labels.map((l: string) => `"${l}"`).join(', ')}

Respond ONLY with the JSON array. No markdown, no explanation, no code blocks.`;

    // WP-3: Use callLLMDirect instead of runAgentKit for classify
    const directResult = await this.callLLMDirect(classifyPrompt, context, step.id || step.step_id, selectedModel);

    if (!directResult.text) {
      throw new ExecutionError(
        'Classify LLM call returned empty response',
        'LLM_DECISION_FAILED',
        step.id
      );
    }

    // Parse the LLM response as JSON array
    const responseText = directResult.text || '';
    let classifications: any[] | null = null;

    try {
      // Try direct JSON parse first
      const parsed = JSON.parse(responseText);
      if (Array.isArray(parsed)) classifications = parsed;
    } catch {
      // Try extracting JSON array from response text
      const arrayMatch = responseText.match(/\[[\s\S]*\]/);
      if (arrayMatch) {
        try {
          const parsed = JSON.parse(arrayMatch[0]);
          if (Array.isArray(parsed)) classifications = parsed;
        } catch { /* fall through */ }
      }
    }

    if (!classifications) {
      logger.error({ stepId: step.id, responsePreview: responseText.substring(0, 200) },
        'Classify step: LLM did not return a valid JSON array');
      throw new ExecutionError(
        'Classify step: LLM response was not a valid JSON array',
        'CLASSIFY_PARSE_FAILED',
        step.id
      );
    }

    // Merge classifications back into original input items
    const classifiedArray = inputArray.map((item: any, idx: number) => {
      const classResult = classifications!.find((c: any) => c._index === idx) || classifications![idx];
      return {
        ...item,
        [classField]: classResult?.[classField] || labels[0],
      };
    });

    logger.info({
      stepId: step.id,
      classifiedCount: classifiedArray.length,
      labelDistribution: labels.map((l: string) => `${l}: ${classifiedArray.filter((c: any) => c[classField] === l).length}`),
    }, 'Classify step completed');

    return {
      data: classifiedArray,
      tokensUsed: { total: directResult.totalTokens, prompt: directResult.inputTokens, completion: directResult.outputTokens },
    };
  }

  /**
   * Execute conditional step
   * Supports two modes:
   * 1. Legacy: Only evaluates condition (routing handled by orchestrator)
   * 2. V4: Evaluates condition AND executes nested then_steps/else_steps
   */
  private async executeConditional(
    step: WorkflowStep,
    context: ExecutionContext
  ): Promise<any> {
    const conditionalStep = step as any;
    const stepCondition = conditionalStep.condition;

    if (!stepCondition) {
      throw new ExecutionError(
        `Conditional step ${step.id} missing condition`,
        'MISSING_CONDITION',
        step.id
      );
    }

    logger.debug({ stepId: step.id, condition: stepCondition }, 'Evaluating condition');

    const conditionResult = this.conditionalEvaluator.evaluate(stepCondition, context);

    logger.info({ stepId: step.id, conditionResult }, 'Condition evaluated');

    // V4 Format: Execute nested steps based on condition
    // NOTE: In production, WorkflowPilot.executeStep() handles conditional steps directly
    // (evaluates condition + executes nested branch steps) and never delegates to StepExecutor.
    // This code path is only reached if StepExecutor.execute() is called directly (e.g., Phase B/D test scripts).
    // Support all formats: steps (V6 compiler then-branch), then_steps/else_steps (legacy DSL), then/else (normalized)
    const hasV4Format = conditionalStep.steps || conditionalStep.then_steps || conditionalStep.else_steps || conditionalStep.then || conditionalStep.else;

    if (hasV4Format) {
      logger.debug({ stepId: step.id }, 'V4 conditional detected - executing nested steps');

      const branchToExecute = conditionResult ? (conditionalStep.steps || conditionalStep.then || conditionalStep.then_steps) : (conditionalStep.else_steps || conditionalStep.else);
      const branchName = conditionResult ? 'then' : 'else';

      if (branchToExecute && Array.isArray(branchToExecute) && branchToExecute.length > 0) {
        logger.info({ stepId: step.id, branchName, stepCount: branchToExecute.length }, 'Executing conditional branch');

        const branchResults: any[] = [];

        // Execute each step in the branch sequentially
        for (let i = 0; i < branchToExecute.length; i++) {
          const branchStep = branchToExecute[i];
          logger.debug({ stepId: step.id, branchName, index: i, branchStepId: branchStep.id, branchStepType: branchStep.type }, 'Executing branch step');

          try {
            const branchStepResult = await this.execute(branchStep, context);
            branchResults.push(branchStepResult);

            // Store the result in context so subsequent steps can reference it
            context.setStepOutput(branchStep.id, branchStepResult);

            // ✅ FIX: Register output_variable if specified (allows referencing by name)
            // This was missing - conditional branch steps could only be accessed by step ID, not by output_variable name
            const outputVariable = (branchStep as any).output_variable;
            if (outputVariable && branchStepResult) {
              // Extract the actual data from StepOutput format if needed
              const dataToRegister = branchStepResult.data !== undefined ? branchStepResult.data : branchStepResult;
              context.setVariable(outputVariable, dataToRegister);
              logger.debug({ stepId: branchStep.id, outputVariable }, 'Registered output variable for conditional branch step');
            }

            // Collect execution metadata for calibration summaries
            await this.collectExecutionMetadata(branchStep, branchStepResult, context);
          } catch (error: any) {
            logger.error({ err: error, stepId: step.id, branchName, branchStepId: branchStep.id }, 'Error executing branch step');

            // If continueOnError is set, log and continue
            if (branchStep.continueOnError) {
              logger.warn({ stepId: step.id, branchStepId: branchStep.id }, 'continueOnError=true - continuing despite error');
              branchResults.push({ error: error.message, stepId: branchStep.id });
            } else {
              throw error;
            }
          }
        }

        return {
          result: conditionResult,
          condition: stepCondition,
          branch: branchName,
          branchResults,
          executedSteps: branchToExecute.length,
        };
      } else {
        logger.debug({ stepId: step.id, branchName }, 'No steps to execute in branch');
        return {
          result: conditionResult,
          condition: stepCondition,
          branch: branchName,
          branchResults: [],
          executedSteps: 0,
        };
      }
    }

    // Legacy Format: Only evaluate condition (orchestrator handles routing)
    logger.debug({ stepId: step.id }, 'Legacy conditional - returning evaluation only');
    return {
      result: conditionResult,
      condition: stepCondition,
    };
  }

  /**
   * Execute switch/case conditional
   * Phase 2: Enhanced Conditionals
   */
  private async executeSwitch(
    step: SwitchStep,
    context: ExecutionContext
  ): Promise<any> {
    logger.info({ stepId: step.id }, 'Executing switch step');

    // Evaluate the switch expression
    const evaluatedValue = context.resolveVariable?.(step.evaluate) ?? step.evaluate;
    const valueStr = String(evaluatedValue);

    logger.debug({ stepId: step.id, expression: step.evaluate, evaluatedValue: valueStr }, 'Switch expression evaluated');

    // Find matching case
    let matchedSteps: string[] | undefined;

    if (step.cases[valueStr]) {
      matchedSteps = step.cases[valueStr];
      logger.info({ stepId: step.id, matchedCase: valueStr, matchedSteps }, 'Matched switch case');
    } else if (step.default) {
      matchedSteps = step.default;
      logger.warn({ stepId: step.id, defaultSteps: matchedSteps }, 'No match - using default case');
    } else {
      logger.warn({ stepId: step.id }, 'No match and no default case');
      matchedSteps = [];
    }

    // Store matched branch in context for routing
    context.setVariable?.(`${step.id}_branch`, matchedSteps);

    return {
      matchedCase: valueStr,
      matchedSteps,
      totalCases: Object.keys(step.cases).length,
      hasDefault: !!step.default,
    };
  }

  /**
   * Execute enrichment step
   * Phase 4: Data Operations
   */
  private async executeEnrichment(
    step: EnrichmentStep,
    context: ExecutionContext
  ): Promise<any> {
    logger.info({ stepId: step.id }, 'Executing enrichment step');

    // Resolve all sources
    const sources: Record<string, any> = {};
    for (const source of step.sources) {
      const value = context.resolveVariable?.(source.from) ?? null;
      sources[source.key] = value;
      logger.debug({ stepId: step.id, sourceKey: source.key, sourceFrom: source.from }, 'Source resolved');
    }

    // Enrich data using DataOperations
    const result = DataOperations.enrich(sources, step.strategy, {
      joinOn: step.joinOn,
      mergeArrays: step.mergeArrays,
    });

    logger.info({ stepId: step.id, strategy: step.strategy }, 'Enrichment complete');

    return result;
  }

  /**
   * Execute validation step
   * Phase 4: Data Operations
   */
  private async executeValidation(
    step: ValidationStep,
    context: ExecutionContext
  ): Promise<any> {
    logger.info({ stepId: step.id }, 'Executing validation step');

    // Resolve input data
    const data = context.resolveVariable?.(step.input);

    // Validate using DataOperations
    const validationResult = DataOperations.validate(data, step.schema, step.rules);

    logger.info({ stepId: step.id, valid: validationResult.valid, errorCount: validationResult.errors.length }, 'Validation complete');

    // Handle validation failure
    if (!validationResult.valid) {
      const onFail = step.onValidationFail || 'throw';

      if (onFail === 'throw') {
        throw new ExecutionError(
          `Validation failed: ${validationResult.errors.join(', ')}`,
          step.id,
          { errors: validationResult.errors }
        );
      } else if (onFail === 'skip') {
        logger.warn({ stepId: step.id, errors: validationResult.errors }, 'Validation failed - skipping step');
        context.markStepSkipped(step.id);
      }
      // If 'continue', just log and return result (don't mark as failed or skipped)
    }

    return {
      valid: validationResult.valid,
      errors: validationResult.errors,
      data,
    };
  }

  /**
   * Execute comparison step
   * Phase 4: Data Operations
   */
  private async executeComparison(
    step: ComparisonStep,
    context: ExecutionContext
  ): Promise<any> {
    logger.info({ stepId: step.id }, 'Executing comparison step');

    // Resolve left and right values
    const leftValue = context.resolveVariable?.(step.left);
    const rightValue = context.resolveVariable?.(step.right);

    logger.debug({ stepId: step.id, left: step.left, right: step.right, operation: step.operation }, 'Comparing values');

    // Compare using DataOperations
    const result = DataOperations.compare(
      leftValue,
      rightValue,
      step.operation,
      step.outputFormat || 'boolean'
    );

    logger.info({ stepId: step.id, operation: step.operation }, 'Comparison complete');

    return result;
  }

  /**
   * Execute data transformation
   */
  private async executeTransform(
    step: TransformStep,
    params: any,
    context: ExecutionContext
  ): Promise<any> {
    const { operation, input, config, expression } = params;

    if (!operation) {
      throw new ExecutionError(
        `Transform step ${step.id} missing operation`,
        'MISSING_OPERATION',
        step.id
      );
    }

    logger.info({ stepId: step.id, operation }, 'Executing transform');
    logger.debug({ stepId: step.id, params }, 'Transform params');

    // ✅ CRITICAL FIX: If expression is at root level (not in config), wrap it in config object
    // This handles the case where calibration creates transform steps with operation + expression at root level
    let effectiveConfig = config;
    if (expression && !config) {
      effectiveConfig = { expression };
      logger.debug({ stepId: step.id, expression }, 'Wrapped root-level expression in config object');
    } else if (expression && config && !config.expression) {
      // Expression at root level AND config exists - merge them
      effectiveConfig = { ...config, expression };
      logger.debug({ stepId: step.id, expression }, 'Merged root-level expression into config object');
    }

    // ✅ FIX: Input has already been resolved by resolveAllVariables (line 175-188)
    // Don't try to resolve again, just use it directly
    let data = input !== undefined ? input : params.data;

    // 🔍 DEBUG: Log what we're actually receiving
    // Note: JSON.stringify(undefined) returns undefined (not a string), so we need to handle this
    const inputValueForLog = input === undefined
      ? 'undefined'
      : Array.isArray(input)
        ? `array[${input.length}]`
        : (JSON.stringify(input) || 'null').slice(0, 200);
    logger.debug({
      stepId: step.id,
      operation,
      inputType: typeof input,
      inputIsArray: Array.isArray(input),
      inputValue: inputValueForLog,
      dataType: typeof data,
      dataIsArray: Array.isArray(data)
    }, '🔍 Transform input received');

    if (!data) {
      logger.error({
        stepId: step.id,
        availableVariables: Object.keys(context.variables),
        params
      }, 'Transform step has no input data');
      throw new ExecutionError(
        `Transform step ${step.id} has no input data. Available variables: ${Object.keys(context.variables).join(', ')}`,
        'MISSING_INPUT_DATA',
        step.id
      );
    }

    // Handle case where input resolves to a StepOutput object instead of direct data
    // This happens when using {{stepX}} instead of {{stepX.data}} or {{stepX.data.field}}
    // Similar to ParallelExecutor.executeScatterGather() auto-extraction logic
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      // Check if it's a StepOutput structure: {stepId, plugin, action, data, metadata}
      if (data.stepId && data.data !== undefined) {
        logger.debug({ stepId: step.id }, 'Detected StepOutput object, extracting data field');
        const extractedData = data.data;

        // Case 1: data is already an array (common for collect/reduce operations or previous transforms)
        if (Array.isArray(extractedData)) {
          logger.debug({ stepId: step.id, length: extractedData.length }, 'StepOutput.data is an array - using directly');
          data = extractedData;
        }
        // Case 2: data is an object - try to find the most appropriate field
        else if (extractedData && typeof extractedData === 'object') {
          // Use SchemaAwareDataExtractor for consistent array extraction
          // This replaces hardcoded field name lists with schema-driven detection
          const sourcePlugin = (extractedData as any)._sourcePlugin;
          const sourceAction = (extractedData as any)._sourceAction;

          const extractedArray = await schemaExtractor.extractArray(
            extractedData,
            sourcePlugin,
            sourceAction
          );

          if (extractedArray.length > 0 || Array.isArray(extractedArray)) {
            logger.debug({ stepId: step.id, length: extractedArray.length, sourcePlugin, sourceAction },
              'Schema-aware array extraction from StepOutput.data');
            data = extractedArray;
          } else {
            // No array fields found - for some operations (like 'set'), we might want the object itself
            // Only throw error for operations that explicitly require arrays
            if (['filter', 'map', 'reduce', 'sort', 'deduplicate', 'flatten', 'group', 'aggregate'].includes(operation)) {
              logger.error({ stepId: step.id, availableFields: Object.keys(extractedData) },
                'StepOutput.data has no array fields for array-requiring operation');
              throw new ExecutionError(
                `Transform step ${step.id} (operation: ${operation}): input resolved to StepOutput but data has no array fields. Available fields: ${Object.keys(extractedData).join(', ')}. Consider using {{input.data.FIELD}} to specify which field to use.`,
                step.id,
                { errorCode: 'INVALID_TRANSFORM_INPUT', availableFields: Object.keys(extractedData), operation }
              );
            }
            // For other operations, use the object as-is
            logger.debug({ stepId: step.id }, 'Using StepOutput.data object for non-array operation');
            data = extractedData;
          }
        }
        // Case 3: data is a primitive or null
        else {
          // For operations like 'set', primitives might be acceptable
          if (['filter', 'map', 'reduce', 'sort', 'deduplicate', 'flatten', 'group', 'aggregate'].includes(operation)) {
            throw new ExecutionError(
              `Transform step ${step.id} (operation: ${operation}): input resolved to StepOutput with non-object data (type: ${typeof extractedData}). This operation requires array input.`,
              step.id,
              { errorCode: 'INVALID_TRANSFORM_INPUT', dataType: typeof extractedData, operation }
            );
          }
          logger.debug({ stepId: step.id, dataType: typeof extractedData }, 'Using primitive from StepOutput.data');
          data = extractedData;
        }
      }
    }

    let result: any;

    switch (operation) {
      case 'set':
        // O26: When input is an object field mapping (from compiler O26 sheet column mapping),
        // ensure all declared keys are present (even if value is null) to preserve column order.
        // The field mapping object keys define the output column order.
        if (data && typeof data === 'object' && !Array.isArray(data)) {
          // Ensure all keys are present, including those that resolved to undefined
          const orderedResult: Record<string, any> = {};
          for (const key of Object.keys(data)) {
            orderedResult[key] = data[key] !== undefined ? data[key] : null;
          }
          result = orderedResult;
        } else {
          result = data;
        }
        break;

      case 'select':
        // WP-41: `select` constructs ONE wrapper object from named fields. It is
        // NOT a per-item transform like `map`. Field values are already resolved
        // by `resolveAllVariables` at step entry, so `effectiveConfig.fields` is
        // the post-resolution literal object — just shallow-clone it.
        if (effectiveConfig?.fields && typeof effectiveConfig.fields === 'object' && !Array.isArray(effectiveConfig.fields)) {
          result = { ...effectiveConfig.fields };
        } else {
          // No fields → identity passthrough of the input (lets downstream see
          // the source value, mirrors `case 'set'` shape).
          result = data;
        }
        break;

      case 'map':
      case 'select':  // 'select' is an alias for 'map' - commonly used for field extraction
        result = this.transformMap(data, effectiveConfig, context);
        break;

      case 'filter':
        result = this.transformFilter(data, effectiveConfig, context);
        break;

      case 'reduce':
        result = this.transformReduce(data, effectiveConfig);
        break;

      case 'sort':
        result = this.transformSort(data, effectiveConfig);
        break;

      case 'group':
        result = this.transformGroup(data, effectiveConfig);
        break;

      case 'aggregate':
        result = this.transformAggregate(data, effectiveConfig);
        break;

      case 'deduplicate':
        result = this.transformDeduplicate(data, effectiveConfig);
        break;

      case 'flatten':
        result = this.transformFlatten(data, effectiveConfig);
        break;

      case 'join':
        result = this.transformJoin(data, effectiveConfig);
        break;

      case 'pivot':
        result = this.transformPivot(data, effectiveConfig);
        break;

      case 'split':
        result = this.transformSplit(data, effectiveConfig);
        break;

      case 'expand':
        result = this.transformExpand(data, effectiveConfig);
        break;

      case 'rows_to_objects':
        result = this.transformRowsToObjects(data, effectiveConfig);
        break;

      case 'map_headers':
        result = this.transformMapHeaders(data, effectiveConfig);
        break;

      case 'partition':
        result = this.transformPartition(data, effectiveConfig);
        break;

      case 'group_by':
        // Alias for 'group' operation
        result = this.transformGroup(data, effectiveConfig);
        break;

      case 'dedupe':
        result = this.transformDedupe(data, effectiveConfig);
        break;

      // W2 / WP-16: structured primitives delegating to StructuredTransforms.
      // Wrap typed errors in ExecutionError to keep the existing error contract.
      case 'with_fields':
        try {
          result = runWithFields(data, effectiveConfig, context as any, this.conditionalEvaluator);
        } catch (e: any) {
          if (e instanceof StructuredTransformError) {
            throw new ExecutionError(e.message, e.code, step.id);
          }
          throw e;
        }
        break;

      case 'project_column':
        try {
          result = runProjectColumn(data, effectiveConfig);
        } catch (e: any) {
          if (e instanceof StructuredTransformError) {
            throw new ExecutionError(e.message, e.code, step.id);
          }
          throw e;
        }
        break;

      case 'set_difference':
        try {
          result = runSetDifference(data, effectiveConfig, context as any, logger);
        } catch (e: any) {
          if (e instanceof StructuredTransformError) {
            throw new ExecutionError(e.message, e.code, step.id);
          }
          throw e;
        }
        break;

      case 'render_table':
        result = this.transformRenderTable(data, effectiveConfig);
        break;

      case 'fetch_content':
        result = await this.transformFetchContent(data, effectiveConfig, context);
        break;

      default:
        throw new ExecutionError(
          `Unknown transform operation: ${operation}`,
          'UNKNOWN_TRANSFORM_OPERATION',
          step.id
        );
    }

    // O18: Empty results check after transform execution
    // Detects when a transform produces empty results from non-empty input
    const stepAny = step as any;
    const onEmpty = stepAny._on_empty || config?._on_empty;
    if (onEmpty && Array.isArray(result) && result.length === 0) {
      const inputLength = Array.isArray(data) ? data.length : (data ? 1 : 0);
      if (inputLength > 0) {
        const message =
          `Transform step ${step.id} (${operation}) produced 0 results from ${inputLength} input items. ` +
          `This may indicate a misconfigured field path or filter condition.`;

        if (onEmpty === 'throw') {
          throw new ExecutionError(
            message + ' Aborting because on_empty is set to "throw" (step feeds scatter-gather).',
            'EMPTY_TRANSFORM_RESULT',
            step.id
          );
        } else {
          // on_empty === 'warn' (default)
          logger.warn({ stepId: step.id, operation, inputLength, outputLength: 0 }, message);
        }
      }
    }

    return result;
  }

  /**
   * Map transformation
   * Supports converting array of objects to 2D array for Google Sheets
   */
  private transformMap(data: any[], config: any, context: ExecutionContext): any {
    logger.debug({
      dataType: typeof data,
      isArray: Array.isArray(data),
      length: Array.isArray(data) ? data.length : undefined
    }, 'transformMap received data');

    // Mode 0 (WP-4): field_mapping — explicit field rename/select from IntentContract
    // The LLM emits structured mappings: {sender: "from", subject: "subject", received_date: "date"}
    // This is the preferred mode — deterministic, no guessing, no alias tables.
    // Handles both array input (map each item) and single object input (inside scatter-gather).
    /*
     * ─────────────────────────────────────────────────────────────────────────
     * `mapping` IS `field_mapping`. THREE PARTS DISAGREED ABOUT ONE FIELD.
     *
     * A committed plan writes `config.mapping` as an object:
     *
     *   { operation: 'map', config: { mapping: { email: 'D', first_name: 'B' } } }
     *
     * `WorkflowValidator` (see its MAP OPERATIONS branch) reads `config.mapping`
     * as an ARRAY of `{ source, target }`. And this function matched neither:
     * it knew `field_mapping` and seven other shapes, and none of them is
     * `mapping`.
     *
     * What happened instead is worse than being ignored. The standard fallback
     * at the foot of this function does `const mapping = config || {}` — it
     * treats the WHOLE config object as the mapping template. So
     * `{ mapping: { email: 'D' } }` produces one output key, literally named
     * `mapping`, holding the unapplied spec:
     *
     *   { mapping: { email: 'D', phone: 'E', first_name: 'B' } }
     *
     * No `email` anywhere. A downstream "skip anyone with no address"
     * conditional then skips EVERY row, the scatter-gather collects nothing,
     * and the run reports `completed`. Nothing throws and nothing is logged.
     *
     * Measured on a live account: the spreadsheet importer ran daily from
     * 1 November, read the owner's sheet every time, and filed ZERO contacts
     * while reporting success on all three runs. The owner's columns were
     * correct, their data was correct, and nothing anywhere said otherwise.
     *
     * So the alias is normalised onto `field_mapping` here, once, and every
     * mode below works unchanged — positional keys, 2D-array detection, dotted
     * paths, all of it already built and tested. Adding a second
     * implementation for the same idea is how the three parts drifted apart in
     * the first place.
     * ─────────────────────────────────────────────────────────────────────────
     */
    if (config && !config.field_mapping && config.mapping) {
      const normalised = normaliseMappingAlias(config.mapping);
      if (normalised) {
        logger.info(
          { targets: Object.keys(normalised) },
          '[transformMap] config.mapping normalised onto field_mapping'
        );
        config = { ...config, field_mapping: normalised };
      }
    }

    if (config && config.field_mapping && typeof config.field_mapping === 'object') {
      const mapping = config.field_mapping as Record<string, string>;
      // WP-SR: support `column_N` source keys for positional access. The LLM
      // sometimes invents `field_mapping: {Date: "column_0", "Lead Name": "column_1"}`
      // for what semantically is a 2D-array → object conversion. By the time
      // this map step runs, the auto-injected `rows_to_objects` has already
      // converted the input to an array of objects with header keys (with
      // `preserve_case: true` — see ExecutionGraphCompiler.normalizeDataFormats).
      // Source-side positional handling lives in `applyMapping` below; it
      // recognizes all 4 patterns via `parsePositionalKey()` (WP-28, mirrors
      // WP-25 target-side). The alternative is silent empty objects → empty
      // filter → empty email.

      // WP-23 / WP-25: detect the "objects-to-2D-array" pattern. The LLM emits
      // `field_mapping` with positional target keys to express "convert each
      // object to an array where target N = sourceField". Multiple emission
      // styles observed in the wild — all four mean the same thing:
      //
      //   {"0": "sender_email", "1": "subject"}              ← numeric (WP-23)
      //   {"column_0": "sender_email", "column_1": "subject"} ← column_N
      //   {"A": "sender_email", "B": "subject"}              ← Excel letter (WP-25)
      //   {"column_A": "sender_email", "column_B": "subject"} ← column_letter (WP-25)
      //
      // `parsePositionalKey()` maps each pattern to its numeric index
      // (Excel-style letter conversion: A=0, B=1, ..., Z=25, AA=26). When ALL
      // target keys parse as positional, emit a 2D array per row; otherwise
      // fall through to existing object-building behavior.
      const targetKeys = Object.keys(mapping);
      const positions: Array<[string, number]> = [];
      let allPositional = targetKeys.length > 0;
      for (const k of targetKeys) {
        const idx = parsePositionalKey(k);
        if (idx === null) { allPositional = false; break; }
        positions.push([k, idx]);
      }

      // WP-FIX: Detect if input is a 2D array (each item is an array).
      // When target keys are positional AND input is 2D array, the correct
      // interpretation is "extract columns by position to create objects"
      // (e.g. {"A": "Task name", "D": "Status"} means extract column A as
      // "Task name" field). In this case, we invert the mapping: the
      // positional key becomes the SOURCE and the value becomes the TARGET.
      const inputIs2DArray = Array.isArray(data) && data.length > 0 && Array.isArray(data[0]);

      if (allPositional && inputIs2DArray) {
        // Special case: 2D array input with positional target keys
        // Invert the mapping: {"A": "Task name"} → extract column A as "Task name"
        logger.info({ mapping, itemCount: data.length }, '[transformMap] WP-FIX: 2D array input with positional keys → extract columns to objects');
        const apply2DToObject = (row: any[]) => {
          const obj: Record<string, any> = {};
          for (const [posKey, fieldName] of Object.entries(mapping)) {
            const colIdx = parsePositionalKey(posKey);
            if (colIdx !== null && colIdx < row.length) {
              // fieldName is the target field name, posKey is the source column position
              obj[fieldName as string] = row[colIdx];
            }
          }
          return obj;
        };
        return data.map((row: any) => Array.isArray(row) ? apply2DToObject(row) : row);
      }

      if (allPositional && !inputIs2DArray) {
        const len = Math.max(...positions.map(([, i]) => i)) + 1;
        const applyToArray = (item: any) => {
          const row = new Array(len).fill(null);
          for (const [target, idx] of positions) {
            const src = mapping[target];
            const value = item ? item[src] : undefined;
            row[idx] = value !== undefined ? value : null;
          }
          return row;
        };
        if (Array.isArray(data)) {
          logger.info({ mapping, itemCount: data.length, rowLength: len }, '[transformMap] WP-23/25: field_mapping with positional keys → 2D array');
          return data.map(applyToArray);
        }
        if (data && typeof data === 'object') {
          return applyToArray(data);
        }
      }

      // WP-28: extend source-side positional handling to all 4 patterns
      // (mirrors WP-25 target-side broadening). Previously only matched
      // `column_<digit>` via the COLUMN_N regex; now recognizes bare numeric
      // ("0"), `column_<digit>`, Excel letter ("A"), and `column_<letter>`
      // ("column_A") uniformly via parsePositionalKey().
      //
      // Important: when the literal property lookup would succeed (item has
      // a key matching the source string), that takes priority — only fall
      // back to positional access when the literal lookup is undefined AND
      // the source string parses as a positional pattern. This preserves
      // backward compat: if a real field happens to be named "0", the
      // literal lookup still wins.
      const applyMapping = (item: any) => {
        const mapped: Record<string, any> = {};
        for (const [targetField, sourceField] of Object.entries(mapping)) {
          let value: any = item && typeof item === 'object' && sourceField in (item as Record<string, any>)
            ? (item as Record<string, any>)[sourceField]
            : undefined;
          if (value === undefined && typeof sourceField === 'string') {
            const posIdx = parsePositionalKey(sourceField);
            if (posIdx !== null) {
              if (Array.isArray(item)) {
                value = item[posIdx];
              } else if (item && typeof item === 'object') {
                value = Object.values(item)[posIdx];
              }
            }
          }
          mapped[targetField] = value;
        }
        return mapped;
      };

      if (Array.isArray(data)) {
        logger.info({ mapping, itemCount: data.length }, '[transformMap] Using field_mapping on array (WP-4)');
        return data.map(applyMapping);
      } else if (data && typeof data === 'object') {
        // Single object input — common inside scatter-gather where each item is one object
        logger.info({ mapping }, '[transformMap] Using field_mapping on single object (WP-4, scatter context)');
        return applyMapping(data);
      }
    }

    if (!Array.isArray(data)) {
      throw new ExecutionError('Map operation requires array input', 'INVALID_INPUT_TYPE');
    }

    // O24: Structured extraction modes — deterministic, no expression eval needed

    // Mode 1: column_index — extract a positional element from each row (for 2D arrays)
    // Example: config.column_index = 4 → items.map(row => row[4])
    if (config && typeof config.column_index === 'number') {
      const idx = config.column_index;
      logger.info({ column_index: idx, itemCount: data.length }, '[transformMap] Using column_index extraction');
      return data.map(item => {
        if (Array.isArray(item) && idx < item.length) {
          return item[idx];
        }
        // If item is not an array (e.g., after rows_to_objects), try Object.values
        if (typeof item === 'object' && item !== null) {
          const values = Object.values(item);
          return idx < values.length ? values[idx] : undefined;
        }
        return undefined;
      }).filter(v => v !== undefined);
    }

    // Mode 2: field_path — extract a named field (supports dot-notation for nested)
    // Example: config.field_path = "nested.id" → items.map(item => item.nested.id)
    if (config && typeof config.field_path === 'string') {
      const path = config.field_path;
      logger.info({ field_path: path, itemCount: data.length }, '[transformMap] Using field_path extraction');
      return data.map(item => {
        const parts = path.split('.');
        let value: any = item;
        for (const part of parts) {
          if (value === null || value === undefined) return undefined;
          value = value[part];
        }
        return value;
      }).filter(v => v !== undefined);
    }

    // Mode 3: field — extract a top-level field from each object
    // Example: config.field = "email" → items.map(item => item["email"])
    if (config && typeof config.field === 'string' && !config.expression && !config.columns) {
      const field = config.field;
      logger.info({ field, itemCount: data.length }, '[transformMap] Using field extraction');
      return data.map(item => {
        if (typeof item === 'object' && item !== null) {
          return item[field];
        }
        return undefined;
      }).filter(v => v !== undefined);
    }

    // Mode 3b: fields — select multiple fields from each object (for 'select' operation)
    // Example: config.fields = ["name", "email", "date"] → items.map(item => {name: item.name, email: item.email, date: item.date})
    // Also handles config.fields as object wrapper: { rows: [...], range: "...", ... } → return the wrapper object
    if (config && config.fields !== undefined) {
      // If fields contains the actual data (e.g., from a compiled step that wrapped data in fields)
      if (Array.isArray(config.fields)) {
        // fields is an array of field names to select from each item in data
        const fieldNames = config.fields as string[];
        logger.info({ fields: fieldNames, itemCount: data.length }, '[transformMap] Using fields array selection');
        return data.map(item => {
          if (typeof item === 'object' && item !== null) {
            const selected: Record<string, any> = {};
            for (const field of fieldNames) {
              selected[field] = item[field];
            }
            return selected;
          }
          return item;
        });
      } else if (typeof config.fields === 'object' && config.fields !== null) {
        // fields is an object - this creates a wrapper with the resolved values
        // Example: { rows: "{{step2.data}}", range: "{{step1.range}}" }
        // After resolution: { rows: [...objects...], range: "A:G" }
        // The variables have already been resolved, so return the wrapper as-is

        const wrapper = config.fields as Record<string, any>;

        // ✅ AUTO-CONVERT: If wrapper.rows is a 2D array (from Google Sheets), convert to objects
        // Google Sheets returns [[header1, header2, ...], [val1, val2, ...], ...]
        // We need to convert to [{header1: val1, header2: val2, ...}, ...]
        if (Array.isArray(wrapper.rows) && wrapper.rows.length > 0 && Array.isArray(wrapper.rows[0])) {
          logger.info({
            headerCount: wrapper.rows[0].length,
            dataRowCount: wrapper.rows.length - 1
          }, '[transformMap] Detected 2D array in wrapper.rows - auto-converting to objects');

          const headers = wrapper.rows[0] as string[];
          const dataRows = wrapper.rows.slice(1);

          const convertedRows = dataRows.map((row: any[]) => {
            const obj: Record<string, any> = {};
            headers.forEach((header: string, index: number) => {
              // Normalize header names: trim whitespace, convert to lowercase for consistent key matching
              const key = (header || `column_${index}`).toString().trim().toLowerCase();
              obj[key] = row[index] !== undefined ? row[index] : null;
            });
            return obj;
          });

          // Return the full wrapper with converted rows
          logger.info({
            wrapperKeys: Object.keys(wrapper),
            rowCount: convertedRows.length
          }, '[transformMap] Returning wrapper object with converted rows');
          return { ...wrapper, rows: convertedRows };
        }

        // Return the wrapper object as-is (rows are already objects or no rows field)
        logger.info({
          wrapperKeys: Object.keys(wrapper),
          hasRows: Array.isArray(wrapper.rows),
          rowCount: Array.isArray(wrapper.rows) ? wrapper.rows.length : 0
        }, '[transformMap] Returning wrapper object');
        return wrapper;
      }
    }

    // Mode 4: output_schema with custom_code — auto-map fields by name matching
    // When custom_code is natural language (not executable) but output_schema defines
    // target fields, map input fields to output fields by matching names.
    // Example: output_schema has {sender, subject, received_date} and input has {from, subject, date}
    // → maps from→sender, subject→subject, date→received_date
    if (config && config.custom_code && config.output_schema?.items?.properties) {
      const targetFields = Object.keys(config.output_schema.items.properties);
      // Known field aliases: target → source candidates
      const fieldAliases: Record<string, string[]> = {
        sender: ['from', 'sender', 'sender_email', 'email_from'],
        received_date: ['date', 'received_date', 'received_at', 'timestamp', 'sent_date'],
        matched_keywords: ['matched_keywords', 'keywords', 'urgency_classification'],
      };

      const sampleItem = data[0];
      if (sampleItem && typeof sampleItem === 'object') {
        const inputFields = Object.keys(sampleItem);
        logger.info({ targetFields, inputFields, itemCount: data.length }, '[transformMap] Mode 4: auto-mapping custom_code with output_schema');

        return data.map(item => {
          const mapped: Record<string, any> = {};
          for (const target of targetFields) {
            // Direct match first
            if (item[target] !== undefined) {
              mapped[target] = item[target];
            } else {
              // Try aliases
              const aliases = fieldAliases[target] || [];
              const match = aliases.find(a => item[a] !== undefined);
              if (match) {
                mapped[target] = item[match];
              }
            }
          }
          return mapped;
        });
      }
    }

    // Check if config has an expression field (JavaScript expression to evaluate)
    if (config && config.expression && typeof config.expression === 'string') {
      // Evaluate JavaScript expression for the entire array
      // Expression should reference 'item' variable (e.g., "item.map(row => [row.a, row.b])")
      try {
        // ✅ CRITICAL FIX: Resolve all {{...}} variables in the expression before evaluation
        // The expression may reference other steps like {{step6.data}} which need to be resolved
        let resolvedExpression = config.expression;

        // Find all {{...}} patterns and resolve them
        const variablePattern = /\{\{([^}]+)\}\}/g;
        const matches = [...config.expression.matchAll(variablePattern)];

        for (const match of matches) {
          const fullMatch = match[0]; // e.g., "{{step6.data}}"
          const varPath = match[1];   // e.g., "step6.data"

          try {
            const resolvedValue = context.resolveVariable(fullMatch);

            // 🔍 DEBUG: Log what we resolved
            console.log(`🔍 [transformMap] Resolved ${fullMatch}:`, {
              type: typeof resolvedValue,
              isArray: Array.isArray(resolvedValue),
              value: Array.isArray(resolvedValue)
                ? `array[${resolvedValue.length}]`
                : JSON.stringify(resolvedValue).slice(0, 200)
            });

            // Replace the {{...}} with the resolved value
            // For arrays and objects, we need to inject them as JSON that will be parsed
            // ✅ CRITICAL: Check for array FIRST, before other type checks
            // Empty arrays [] would pass the truthiness check but String([]) returns "" - FIXED
            if (Array.isArray(resolvedValue)) {
              // Always use JSON.stringify for arrays (including empty arrays)
              resolvedExpression = resolvedExpression.replace(fullMatch, JSON.stringify(resolvedValue));
            } else if (typeof resolvedValue === 'object' && resolvedValue !== null) {
              // Non-array objects - serialize as JSON
              resolvedExpression = resolvedExpression.replace(fullMatch, JSON.stringify(resolvedValue));
            } else if (typeof resolvedValue === 'string') {
              // Strings need to be JSON-escaped to preserve quotes
              resolvedExpression = resolvedExpression.replace(fullMatch, JSON.stringify(resolvedValue));
            } else if (typeof resolvedValue === 'number' || typeof resolvedValue === 'boolean') {
              // Numbers and booleans can be inserted directly
              resolvedExpression = resolvedExpression.replace(fullMatch, String(resolvedValue));
            } else if (resolvedValue === undefined || resolvedValue === null) {
              // ✅ CRITICAL FIX: Handle null/undefined from empty lookup data sources
              // When a lookup sheet is empty, step6.data is null
              // For expressions using .includes(), treat null as empty array []
              // This prevents "Cannot read properties of null (reading 'includes')" errors

              logger.warn({
                variable: fullMatch,
                resolvedValue,
                expression: config.expression
              }, 'Variable resolved to null/undefined - checking for array operations');

              // Check if the expression is using array methods on this variable
              const afterVariable = config.expression.split(fullMatch)[1] || '';
              const usesArrayMethods = /^\s*\.(includes|indexOf|find|filter|map|some|every)\(/.test(afterVariable);

              // ✅ FIX: Also check for common null-safety patterns
              // Patterns like: ({{var}} || []).includes() or ({{var}}) || []
              const expressionStr = config.expression;
              const hasNullSafetyPattern =
                // Pattern: ({{var}} || []) - user already handles null
                expressionStr.includes(`(${fullMatch} || [])`) ||
                expressionStr.includes(`(${fullMatch}||[])`) ||
                // Pattern: {{var}} || [] - direct fallback
                new RegExp(`${fullMatch.replace(/[{}]/g, '\\$&')}\\s*\\|\\|\\s*\\[\\]`).test(expressionStr);

              if (usesArrayMethods) {
                // Replace with empty array for array method operations
                resolvedExpression = resolvedExpression.replace(fullMatch, '[]');
                logger.info({
                  variable: fullMatch,
                  replacedWith: '[]'
                }, 'Replaced null with [] for array operation');
              } else if (hasNullSafetyPattern) {
                // User already has null safety pattern - use null and let || [] handle it
                resolvedExpression = resolvedExpression.replace(fullMatch, 'null');
                logger.info({
                  variable: fullMatch,
                  replacedWith: 'null',
                  reason: 'null-safety pattern detected'
                }, 'Replaced with null - user has fallback pattern');
              } else {
                // Check context: is this variable likely to be used as array?
                // If entire expression structure suggests array usage, use []
                const looksLikeArrayUsage = expressionStr.includes('.map(') ||
                  expressionStr.includes('.filter(') ||
                  expressionStr.includes('.some(') ||
                  expressionStr.includes('.every(') ||
                  expressionStr.includes('.includes(') ||
                  expressionStr.includes('.indexOf(') ||
                  expressionStr.includes('.find(') ||
                  expressionStr.includes('.forEach(');

                if (looksLikeArrayUsage) {
                  resolvedExpression = resolvedExpression.replace(fullMatch, '[]');
                  logger.info({
                    variable: fullMatch,
                    replacedWith: '[]',
                    reason: 'expression uses array methods'
                  }, 'Replaced null with [] - expression uses array methods');
                } else {
                  // For non-array operations, use the literal null
                  resolvedExpression = resolvedExpression.replace(fullMatch, 'null');
                }
              }
            } else {
              resolvedExpression = resolvedExpression.replace(fullMatch, String(resolvedValue));
            }
          } catch (error: any) {
            console.error(`❌ [transformMap] Failed to resolve ${fullMatch}:`, error.message);
            logger.warn({
              variable: fullMatch,
              error: error.message
            }, 'Failed to resolve variable in map expression');
            // ✅ FIX: Replace failed variable with [] for array contexts
            if (config.expression.includes('.includes(') || config.expression.includes('.map(')) {
              resolvedExpression = resolvedExpression.replace(fullMatch, '[]');
              console.log(`✅ [transformMap] Replaced failed ${fullMatch} with []`);
            }
          }
        }

        // 🔍 DEBUG: Log the resolved expression before evaluation
        console.log(`🔍 [transformMap] Final expression:`, resolvedExpression.slice(0, 200));

        // ✅ FIX: Replace variable references with 'item' in map expressions
        // Map expressions should use 'item' to reference each element during iteration,
        // but sometimes they incorrectly reference other variable names
        // (e.g., 'high_value_items.date' instead of 'item.date')
        // This detects patterns like 'variable_name.field' and replaces with 'item.field'

        // Match any identifier followed by a dot (e.g., 'high_value_items.' or 'data.')
        // but NOT 'item.' since that's already correct
        const incorrectVarPattern = /\b(?!item\b)([a-zA-Z_][a-zA-Z0-9_]*)\./g;
        const incorrectVarMatches = resolvedExpression.match(incorrectVarPattern);

        if (incorrectVarMatches && incorrectVarMatches.length > 0) {
          // Extract unique variable names that need fixing
          const varsToFix = [...new Set(incorrectVarMatches.map((m: string) => m.slice(0, -1)))]; // Remove trailing dot
          const beforeFix = resolvedExpression;

          // Replace all occurrences of each variable with 'item'
          varsToFix.forEach(varName => {
            const varPattern = new RegExp(`\\b${varName}\\.`, 'g');
            resolvedExpression = resolvedExpression.replace(varPattern, 'item.');
          });

          console.log(`✅ [transformMap] Auto-fixed expression: replaced ${varsToFix.join(', ')} with 'item'`);
          logger.info({
            varsReplaced: varsToFix,
            beforeFix: beforeFix.slice(0, 100),
            afterFix: resolvedExpression.slice(0, 100)
          }, 'Auto-fixed map expression: replaced variable references with item');
        }

        // ✅ SMART TUPLE EXTRACTION DETECTION
        // If the expression is trying to extract `row[0]` from each item (tuple unwrap pattern),
        // but the data is already unwrapped (items are objects, not arrays), skip the expression
        // and return the data as-is. This handles cases where auto-unwrap already happened upstream.
        const isTupleUnwrapExpression = /item\.map\s*\(\s*\w+\s*=>\s*\w+\[0\]\s*\)/.test(resolvedExpression);
        if (isTupleUnwrapExpression && Array.isArray(data) && data.length > 0) {
          const firstItem = data[0];
          // Check if data is NOT tuples (i.e., items are objects, not arrays)
          const isAlreadyUnwrapped = firstItem && typeof firstItem === 'object' && !Array.isArray(firstItem);
          if (isAlreadyUnwrapped) {
            console.log(`✅ [transformMap] Detected tuple unwrap expression but data is already unwrapped objects - returning data as-is`);
            logger.info({
              expression: resolvedExpression.slice(0, 100),
              firstItemType: typeof firstItem,
              itemCount: data.length
            }, 'Skipping tuple unwrap - data already contains objects');
            return data;
          }
        }

        // ✅ CRITICAL FIX: Detect per-item literal expressions (object or array)
        // Expressions like { "Date": item[0], "Name": item[1] } or [item.date, item.type, item.amount]
        // are meant to be applied to EACH row, not the entire array.
        // Pattern: literal with item[n] or item.field references, NOT containing .map()
        const isPerItemObjectLiteral =
          /^\s*\{/.test(resolvedExpression) &&           // Starts with {
          /item\[\d+\]/.test(resolvedExpression) &&      // Contains item[n] references
          !resolvedExpression.includes('.map(') &&       // Doesn't already use .map()
          !resolvedExpression.includes('.filter(') &&    // Doesn't use other array methods
          !resolvedExpression.includes('.reduce(');

        const isPerItemArrayLiteral =
          /^\s*\[/.test(resolvedExpression) &&           // Starts with [
          /item\.[\w.]+/.test(resolvedExpression) &&     // Contains item.field references
          !resolvedExpression.includes('.map(') &&       // Doesn't already use .map()
          !resolvedExpression.includes('.filter(') &&    // Doesn't use other array methods
          !resolvedExpression.includes('.reduce(');

        if (isPerItemObjectLiteral || isPerItemArrayLiteral) {
          // Apply expression to each item individually
          const literalType = isPerItemArrayLiteral ? 'array' : 'object';
          console.log(`🔍 [transformMap] Detected per-item ${literalType} literal - applying to each row`);
          // Phase 6 — Eval Audit Phase A: tag this log as an eval-path use so
          // production telemetry can count how often the `expression` branch
          // is hit. See: docs/workplans/audit-new-function-eval-usage.md
          logger.info({
            mode: 'expression_per_item',
            eval_path: true,
            expression: resolvedExpression.slice(0, 200),
            itemCount: data.length,
            literalType
          }, `[transformMap] Using JS expression evaluation (per-item ${literalType} literal)`);

          return data.map(row => {
            const evalFn = new Function('item', `return ${resolvedExpression}`);
            return evalFn(row);
          });
        }

        // The expression operates on the whole array, so we evaluate it once
        // Phase 6 — Eval Audit Phase A: telemetry for the whole-array eval path
        // (previously had NO log, so production usage was invisible).
        logger.info({
          mode: 'expression_whole_array',
          eval_path: true,
          expression: resolvedExpression.slice(0, 200),
          dataIsArray: Array.isArray(data),
          dataLength: Array.isArray(data) ? data.length : undefined
        }, '[transformMap] Using JS expression evaluation (whole-array)');

        const evalFn = new Function('item', `return ${resolvedExpression}`);
        const result = evalFn(data);

        return result;
      } catch (error: any) {
        throw new ExecutionError(
          `Map expression evaluation failed: ${error.message}. Expression: ${config.expression}`,
          'EXPRESSION_EVAL_ERROR'
        );
      }
    }

    // Check if this is a Google Sheets format conversion (columns + add_headers)
    if (config && config.columns && Array.isArray(config.columns)) {
      const columns = config.columns;  // Data field names for extraction
      const headerNames = config.header_names || columns;  // Semantic names for display headers
      const result: any[][] = [];

      // ✅ CRITICAL FIX: Only add headers when there's actual data to append
      // This prevents adding empty header rows on every execution when no new items exist
      const hasData = data && data.length > 0;

      // Determine if we should add headers
      let shouldAddHeaders = false;
      if (config.add_headers && hasData) {
        // Check if add_headers_source is specified - only add if that source is empty
        // This allows: "add_headers": true, "add_headers_source": "{{step2.data.values}}"
        if (config.add_headers_source) {
          const sourceData = context.resolveVariable(config.add_headers_source);
          // Only add headers if the source sheet was empty
          shouldAddHeaders = !sourceData || (Array.isArray(sourceData) && sourceData.length === 0);
        } else {
          // No source specified - always add headers (legacy behavior, not recommended)
          shouldAddHeaders = true;
        }
      }

      // Add header row if conditions are met
      // Use semantic header_names for display if provided, otherwise use data field names
      if (shouldAddHeaders) {
        result.push(headerNames.map((col: string) => col));
      }

      // Convert each object to array row based on column order
      // Use findFieldValue for fuzzy matching of semantic column names to data fields
      data.forEach(item => {
        const row = columns.map((col: string, index: number) => {
          // Try the data column name first, then the semantic header name for fuzzy matching
          let value = this.findFieldValue(item, col, {});

          // If not found with data column, try semantic header name
          if (value === undefined && headerNames[index] && headerNames[index] !== col) {
            value = this.findFieldValue(item, headerNames[index], {});
          }

          return value !== undefined && value !== null ? String(value) : '';
        });
        result.push(row);
      });

      return result;
    }

    // Standard map operation with mapping configuration
    const mapping = config || {};
    return data.map(item => {
      const mapped: any = {};

      // Create temporary context with current item
      const tempContext = context.clone();
      tempContext.setVariable('item', item);

      for (const [key, valueExpr] of Object.entries(mapping)) {
        if (typeof valueExpr === 'string' && valueExpr.includes('{{')) {
          mapped[key] = tempContext.resolveVariable(valueExpr);
        } else {
          mapped[key] = valueExpr;
        }
      }

      return mapped;
    });
  }

  /**
   * Filter transformation
   *
   * Returns a structured object with backward compatibility:
   * - New workflows: use {{stepX.data.items}} or {{stepX.data.filtered}}
   * - Legacy workflows: array-like object with [index] access
   */
  private transformFilter(data: any[], config: any, context: ExecutionContext): any {
    if (!Array.isArray(data)) {
      const dataType = data === null ? 'null' : data === undefined ? 'undefined' : typeof data;
      const dataPreview = data && typeof data === 'object'
        ? `object with keys: ${Object.keys(data).join(', ')}`
        : String(data).substring(0, 100);
      throw new ExecutionError(
        `Filter operation requires array input, but received ${dataType}. Data: ${dataPreview}`,
        'INVALID_INPUT_TYPE'
      );
    }

    const originalCount = data.length;
    const conditionStr = typeof config.condition === 'string' ? config.condition : '';

    // ✅ Detect pre-computed boolean tuple pattern: item[1] == true/false
    // This pattern is used when complex filters can't be evaluated directly
    // The data contains [originalItem, booleanResult] tuples
    const isTupleFilterPattern = conditionStr.includes('item[1]') &&
      (conditionStr.includes('== true') || conditionStr.includes('== false') ||
       conditionStr.includes('=== true') || conditionStr.includes('=== false'));

    if (isTupleFilterPattern) {
      logger.debug({ condition: conditionStr }, 'Detected tuple filter pattern - will auto-unwrap results');
    }

    console.log(`🔍 [transformFilter] Filtering ${data.length} items with condition:`, JSON.stringify(config.condition).slice(0, 200));
    if (data.length > 0) {
      const sample = data[0];
      console.log(`🔍 [transformFilter] First item type:`, Array.isArray(sample) ? `array[${sample.length}]` : (sample && typeof sample === 'object' ? `object{${Object.keys(sample).slice(0, 5).join(',')}}` : typeof sample));
    }

    // Debug: Log the first item's fields and condition values for diagnosis
    if (data.length > 0) {
      const firstItem = data[0];
      const debugContext = context.clone();
      debugContext.setVariable('item', firstItem);

      // Try to resolve condition fields for debugging
      const conditionDebug: any = {
        firstItemFields: Object.keys(firstItem || {}).slice(0, 10),
        firstItemFull: JSON.stringify(firstItem).slice(0, 300)
      };
      try {
        // Check if days_until_due exists on the item
        conditionDebug.days_until_due = firstItem?.days_until_due;
        conditionDebug.days_until_due_type = typeof firstItem?.days_until_due;

        // Try to resolve input.days_ahead
        try {
          const daysAhead = debugContext.resolveVariable('{{input.days_ahead}}');
          conditionDebug.input_days_ahead = daysAhead;
          conditionDebug.input_days_ahead_type = typeof daysAhead;
        } catch (e: any) {
          conditionDebug.input_days_ahead_error = e.message;
        }
      } catch (e: any) {
        conditionDebug.error = e.message;
      }
      console.log(`🔍 [transformFilter] DEBUG condition values:`, JSON.stringify(conditionDebug));
    }

    const filtered = data.filter((item, idx) => {
      // Create temporary context with current item
      const tempContext = context.clone();
      tempContext.setVariable('item', item);

      const result = this.conditionalEvaluator.evaluate(config.condition, tempContext);

      // Debug: Log individual item evaluation for first few items
      if (idx < 3) {
        // Also evaluate sub-conditions separately if complex_and
        let subResults: any = {};
        if (config.condition?.conditionType === 'complex_and' && Array.isArray(config.condition?.conditions)) {
          config.condition.conditions.forEach((subCond: any, i: number) => {
            try {
              const subResult = this.conditionalEvaluator.evaluate(subCond, tempContext);
              subResults[`cond_${i}_${subCond.operator}`] = subResult;
            } catch (e: any) {
              subResults[`cond_${i}_error`] = e.message;
            }
          });
        }
        console.log(`🔍 [transformFilter] Item ${idx} eval:`, {
          days_until_due: item?.days_until_due,
          type: typeof item?.days_until_due,
          result,
          subResults
        });
      }

      return result;
    });

    // ✅ AUTO-UNWRAP: If this was a tuple filter pattern, extract the original items
    // This saves an extra map step and prevents [item, boolean] tuples from leaking
    let finalFiltered = filtered;
    if (isTupleFilterPattern && filtered.length > 0) {
      // Check if first item is actually a tuple (array with 2 elements)
      const firstItem = filtered[0];
      if (Array.isArray(firstItem) && firstItem.length === 2) {
        logger.info({
          originalCount: filtered.length
        }, 'Auto-unwrapping tuple filter results - extracting item[0] from each tuple');

        // Extract original items from tuples
        finalFiltered = filtered.map(tuple => tuple[0]);
      }
    }

    // ✅ CRITICAL FIX: Return actual array for proper array operations
    // The filtered array is the primary data - downstream steps expect Array.isArray() to be true
    // We add metadata properties directly to the array object for backward compatibility
    const result: any = finalFiltered;

    // Add metadata properties for backward compatibility with FilterHandler output
    result.items = finalFiltered;
    result.filtered = finalFiltered;
    result.removed = originalCount - finalFiltered.length;
    result.originalCount = originalCount;
    result.count = finalFiltered.length;

    return result;
  }

  /**
   * Reduce transformation
   */
  private transformReduce(data: any[] | Record<string, any>, config: any): any {
    if (!Array.isArray(data)) {
      // Handle group transform legacy output: {grouped, groups, keys, count}
      // For 'count' reducer, use the count/keys directly instead of requiring array
      if (data && typeof data === 'object') {
        const { reducer } = config;
        if (reducer === 'count') {
          if (typeof data.count === 'number') return data.count;
          if (Array.isArray(data.keys)) return data.keys.length;
          if (Array.isArray(data.groups)) return data.groups.length;
        }
        // Try to unwrap: find the first array field
        const arrayField = Object.values(data).find(v => Array.isArray(v));
        if (arrayField) {
          logger.debug({ reducer }, 'Reduce: unwrapped object to array field');
          data = arrayField as any;
        } else {
          throw new ExecutionError('Reduce operation requires array input, got object with keys: ' + Object.keys(data).join(', '), 'INVALID_INPUT_TYPE');
        }
      } else {
        throw new ExecutionError('Reduce operation requires array input', 'INVALID_INPUT_TYPE');
      }
    }

    // At this point data is guaranteed to be an array
    const arrayData = data as any[];
    const { reducer, initialValue } = config;

    // Simple reducers
    switch (reducer) {
      case 'sum':
        return arrayData.reduce((acc: number, item: any) => acc + (Number(item) || 0), initialValue || 0);

      case 'count':
        return arrayData.length;

      case 'concat':
        return arrayData.reduce((acc: any[], item: any) => acc.concat(item), initialValue || []);

      case 'merge':
        return arrayData.reduce((acc: Record<string, any>, item: any) => ({ ...acc, ...item }), initialValue || {});

      default:
        throw new ExecutionError(`Unknown reducer: ${reducer}`, 'UNKNOWN_REDUCER');
    }
  }

  /**
   * Sort transformation
   * Supports both single-field and multi-level sorting:
   * - Single: { sort_by: 'field', order: 'asc' }
   * - Multi: { sort_by: [{ field: 'Priority', direction: 'desc' }, { field: 'date', direction: 'asc' }] }
   *
   * Also supports legacy format:
   * - { field: 'fieldName', order: 'asc' }
   */
  /**
   * Deduplicate transformation — removes duplicate items from an array.
   * If config.field or config.dedupe_field is specified, deduplicates by that field's value.
   * Otherwise deduplicates by full object JSON hash.
   */
  private transformDedupe(data: any[], config: any): any[] {
    if (!Array.isArray(data)) {
      throw new ExecutionError('Dedupe operation requires array input', 'INVALID_INPUT_TYPE');
    }

    const field = config.field || config.dedupe_field || config.dedupe_by;
    const seen = new Set<string>();

    const result = data.filter(item => {
      const key = field
        ? String(item?.[field] ?? '')
        : JSON.stringify(item);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    logger.info({ field: field || '(full object)', inputCount: data.length, outputCount: result.length, removedCount: data.length - result.length }, 'Dedupe transform complete');
    return result;
  }

  private transformSort(data: any[], config: any): any[] {
    if (!Array.isArray(data)) {
      throw new ExecutionError('Sort operation requires array input', 'INVALID_INPUT_TYPE');
    }

    // Normalize config to multi-level sort format
    let sortCriteria: Array<{ field: string; direction: string; type?: string }> = [];

    if (Array.isArray(config.sort_by)) {
      // Multi-level sort: sort_by is array of { field, direction }
      sortCriteria = config.sort_by.map((s: any) => ({
        field: s.field,
        direction: s.direction || s.order || 'asc',
        type: s.type
      }));
    } else if (config.sort_by) {
      // Single sort with sort_by string
      sortCriteria = [{
        field: config.sort_by,
        direction: config.order || 'asc',
        type: config.type
      }];
    } else if (config.field) {
      // Legacy format: { field, order }
      sortCriteria = [{
        field: config.field,
        direction: config.order || 'asc',
        type: config.type
      }];
    }

    if (sortCriteria.length === 0) {
      return data; // No sort criteria, return as-is
    }

    return [...data].sort((a, b) => {
      // Apply each sort criterion in order until we find a difference
      for (const criterion of sortCriteria) {
        const result = this.compareByCriterion(a, b, criterion);
        if (result !== 0) {
          return result;
        }
      }
      return 0; // All criteria are equal
    });
  }

  /**
   * Compare two items by a single sort criterion
   */
  private compareByCriterion(
    a: any,
    b: any,
    criterion: { field: string; direction: string; type?: string }
  ): number {
    const { field, direction, type } = criterion;
    let aVal = field ? a[field] : a;
    let bVal = field ? b[field] : b;

    // Auto-detect and handle date values
    const isDateField = type === 'date' || type === 'datetime' ||
      (typeof aVal === 'string' && this.looksLikeDate(aVal)) ||
      (typeof bVal === 'string' && this.looksLikeDate(bVal));

    if (isDateField) {
      const aTime = this.parseToTimestamp(aVal);
      const bTime = this.parseToTimestamp(bVal);

      if (aTime !== null && bTime !== null) {
        aVal = aTime;
        bVal = bTime;
      }
    }

    // Handle numeric strings for proper numeric sorting
    const isNumericField = type === 'number' ||
      (typeof aVal === 'string' && /^-?\d+(\.\d+)?$/.test(aVal.trim())) ||
      (typeof bVal === 'string' && /^-?\d+(\.\d+)?$/.test(bVal?.trim() || ''));

    if (isNumericField && typeof aVal === 'string') {
      aVal = parseFloat(aVal);
      bVal = parseFloat(bVal);
    }

    // Handle null/undefined - sort them to end
    if (aVal === null || aVal === undefined) return direction === 'desc' ? -1 : 1;
    if (bVal === null || bVal === undefined) return direction === 'desc' ? 1 : -1;

    // Compare values
    if (direction === 'desc') {
      return bVal > aVal ? 1 : bVal < aVal ? -1 : 0;
    } else {
      return aVal > bVal ? 1 : aVal < bVal ? -1 : 0;
    }
  }

  /**
   * Helper: Check if a string looks like a date
   */
  private looksLikeDate(value: string): boolean {
    if (!value || typeof value !== 'string') return false;

    // ISO 8601: 2024-01-15T10:30:00Z or 2024-01-15
    if (/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2})?/.test(value)) return true;

    // Common date formats: 01/15/2024, 15/01/2024, Jan 15, 2024
    if (/^\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}$/.test(value)) return true;
    if (/^[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{2,4}$/.test(value)) return true;

    return false;
  }

  /**
   * Helper: Parse various date formats to Unix timestamp
   */
  private parseToTimestamp(value: any): number | null {
    if (value === null || value === undefined) return null;

    // Already a number (Unix timestamp)
    if (typeof value === 'number') return value;

    // Date object
    if (value instanceof Date) return value.getTime();

    // String - try parsing
    if (typeof value === 'string') {
      const date = new Date(value);
      if (!isNaN(date.getTime())) {
        return date.getTime();
      }
    }

    return null;
  }

  /**
   * Group transformation
   *
   * Returns a structured object with backward compatibility:
   * - New workflows: use {{stepX.data.groups}}, {{stepX.data.keys}}, or {{stepX.data.grouped}}
   * - Legacy workflows: direct key access via {{stepX.data['key']}} still works
   */
  /**
   * Group transformation - GENERIC for ALL data structure patterns
   *
   * Supports:
   * - 2D arrays: group by column name
   * - Arrays of objects: group by field name (including nested like "fields.Status")
   * - Arrays of primitives: group by value
   */
  private transformGroup(data: any[], config: any): any {
    // CRITICAL: Unwrap structured output from previous steps
    const unwrappedData = this.unwrapStructuredOutput(data);

    if (!Array.isArray(unwrappedData)) {
      throw new ExecutionError(
        `Group operation requires array input. Received: ${typeof unwrappedData}. ` +
        `If this is from a previous step, make sure to reference the array field (e.g., step1.values, step1.items, step1.records)`,
        'INVALID_INPUT_TYPE'
      );
    }

    const { field, groupBy, column, rules } = config;
    // Support all naming conventions: config.column, config.field, config.groupBy, config.group_by, config.rules.group_by
    const groupKey = column || field || groupBy || config.group_by || rules?.group_by;

    // Detect if 2D array pattern
    const is2DArray = Array.isArray(unwrappedData[0]);

    // Data-quality guard (WP-SR follow-up): when an item's key field is
    // missing/null/undefined/empty-string, we previously coerced it via
    // String(null) = "null" and grouped under that literal — which then
    // propagated downstream as a recipient string "null" in send_email
    // (observed in the leads-per-salesperson Phase E run on Lead 5, whose
    // sheet row was missing the Sales Person column).
    //
    // Default behavior: skip items with empty keys and log a single warning
    // with the count. Opt-in `config.include_null_keys: true` preserves the
    // legacy behavior for cases where the caller genuinely wants a "missing"
    // bucket (e.g., reporting on data completeness).
    const includeNullKeys = config.include_null_keys === true;
    let skippedNullKeys = 0;

    // Build grouped object using generic extractValueByKey
    const grouped = unwrappedData.reduce((acc, item, index) => {
      // Skip header row for 2D arrays
      if (is2DArray && index === 0) {
        return acc;
      }

      const rawKey = groupKey
        ? this.extractValueByKey(item, groupKey, unwrappedData)
        : item;

      // Treat null / undefined / empty-string as "missing key" by default.
      const isMissing = rawKey === null || rawKey === undefined || rawKey === '';
      if (isMissing && !includeNullKeys) {
        skippedNullKeys++;
        return acc;
      }

      const key = String(rawKey);

      if (!acc[key]) {
        acc[key] = [];
      }
      acc[key].push(item);
      return acc;
    }, {} as Record<string, any[]>);

    if (skippedNullKeys > 0) {
      logger.warn(
        { groupKey: groupKey || 'value', skippedNullKeys, totalItems: unwrappedData.length },
        `transformGroup: dropped ${skippedNullKeys} item(s) with empty/null group key. Set config.include_null_keys=true to preserve them.`
      );
    }

    logger.debug({ groupKey: groupKey || 'value', groupCount: Object.keys(grouped).length, is2DArray, skippedNullKeys }, 'Grouped data');

    // Return both grouped object and array of groups for iteration
    const groups = Object.entries(grouped).map(([key, items]) => ({
      key,
      items: items as any[],
      count: (items as any[]).length
    }));

    // WP-5: Explicit output format from compiler config (preferred).
    // The compiler emits output_format, key_field, items_field based on output_schema.
    if (config.output_format === 'array' && config.key_field && config.items_field) {
      logger.debug({ keyField: config.key_field, itemsField: config.items_field, groupCount: groups.length }, 'transformGroup: WP-5 explicit config → array');
      return groups.map(g => ({
        [config.key_field]: g.key,
        [config.items_field]: g.items,
      }));
    }

    // D-B12 fallback: Infer from output_schema if compiler didn't emit explicit config.
    // Handles older DSLs or IntentContracts without WP-5 compiler support.
    const outputSchema = config.output_schema;
    if (outputSchema?.type === 'array' && outputSchema.items?.properties) {
      const propEntries = Object.entries(outputSchema.items.properties) as Array<[string, any]>;
      const keyField = propEntries.find(([_, v]) => v.type === 'string')?.[0] || 'key';
      const itemsField = propEntries.find(([_, v]) => v.type === 'array')?.[0] || 'items';

      logger.debug({ keyField, itemsField, groupCount: groups.length }, 'transformGroup: D-B12 schema inference → array');
      return groups.map(g => ({
        [keyField]: g.key,
        [itemsField]: g.items,
      }));
    }

    // Legacy return format: object with grouped, groups, keys, count
    const result: any = {
      grouped,        // Original grouped object: { "Offir Omer": [...], "David Mor": [...] }
      groups,         // Array of groups for iteration: [{key: "Offir Omer", items: [...], count: 3}, ...]
      keys: Object.keys(grouped),  // Array of unique keys: ["Offir Omer", "David Mor"]
      count: groups.length         // Number of unique groups
    };

    // ✅ BACKWARD COMPATIBILITY: Add grouped keys directly to result
    // Allows {{stepX.data['key']}} to work like before
    Object.keys(grouped).forEach(key => {
      result[key] = grouped[key];
    });

    return result;
  }

  /**
   * Aggregate transformation
   * Supports two formats:
   * 1. New format: { aggregations: [{ field, operation, alias }] }
   * 2. Legacy format: { aggregation_type: 'sum', field: 'amount' }
   */
  private transformAggregate(data: any[], config: any): any {
    if (!Array.isArray(data)) {
      throw new ExecutionError('Aggregate operation requires array input', 'INVALID_INPUT_TYPE');
    }

    let { aggregations } = config;

    // Handle legacy format: { aggregation_type, field }
    if (!aggregations && config.aggregation_type) {
      aggregations = [{
        operation: config.aggregation_type,
        field: config.field || null,
        alias: config.alias || config.field || config.aggregation_type
      }];
    }

    if (!aggregations || !Array.isArray(aggregations)) {
      throw new ExecutionError('Aggregate operation requires aggregations config', 'MISSING_AGGREGATIONS');
    }

    const result: any = {};

    aggregations.forEach((agg: any) => {
      const { field, operation, alias } = agg;
      const key = alias || (field ? `${field}_${operation}` : operation);

      // For count without field, count all items; otherwise filter by field
      const values = field
        ? data.map(item => item[field]).filter(v => v !== undefined && v !== null)
        : data;

      switch (operation) {
        case 'sum':
          result[key] = values.reduce((acc, val) => acc + Number(val), 0);
          break;

        case 'avg':
          result[key] = values.length > 0
            ? values.reduce((acc, val) => acc + Number(val), 0) / values.length
            : 0;
          break;

        case 'min':
          result[key] = values.length > 0 ? Math.min(...values.map(Number)) : null;
          break;

        case 'max':
          result[key] = values.length > 0 ? Math.max(...values.map(Number)) : null;
          break;

        case 'count':
          result[key] = values.length;
          break;

        default:
          throw new ExecutionError(`Unknown aggregation operation: ${operation}`, 'UNKNOWN_AGGREGATION');
      }
    });

    return result;
  }

  /**
   * Rows-to-Objects transformation
   * Converts a 2D array (like Google Sheets data) to an array of objects
   * Uses the first row as headers/field names
   *
   * Input: [["id", "name", "email"], ["1", "John", "john@example.com"], ["2", "Jane", "jane@example.com"]]
   * Output: [{id: "1", name: "John", email: "john@example.com"}, {id: "2", name: "Jane", email: "jane@example.com"}]
   */
  private transformRowsToObjects(data: any[], config: any): any[] {
    // Delegate to the pure helper in lib/pilot/transforms/RowsToObjects.ts —
    // extracted so unit tests can import without pulling StepExecutor's heavy
    // import chain (same pattern as StructuredTransforms for W2).
    try {
      const result = rowsToObjects(data, config || {});
      logger.info({
        inputRows: data.length,
        outputObjects: result.length,
        preserveCase: config?.preserve_case === true,
        headerRow: config?.header_row || 1,
      }, 'rows_to_objects: Converted via pure helper');
      return result;
    } catch (e: any) {
      if (e?.name === 'RowsToObjectsError') {
        throw new ExecutionError(e.message, e.code);
      }
      throw e;
    }
  }

  /**
   * Map headers transformation
   * Normalizes or renames headers in a 2D array based on required_headers config
   */
  private transformMapHeaders(data: any[], config: any): any[] {
    if (!Array.isArray(data) || data.length === 0) {
      return data;
    }

    // If not a 2D array, return as-is
    if (!Array.isArray(data[0])) {
      logger.debug({}, 'map_headers: Input is not a 2D array, returning as-is');
      return data;
    }

    const { required_headers, header_mapping } = config || {};
    const headerRow = [...data[0]];
    const dataRows = data.slice(1);

    // If header_mapping provided, rename headers
    if (header_mapping && typeof header_mapping === 'object') {
      for (let i = 0; i < headerRow.length; i++) {
        const oldHeader = String(headerRow[i]).trim();
        if (header_mapping[oldHeader]) {
          headerRow[i] = header_mapping[oldHeader];
        }
      }
    }

    // Normalize headers (trim whitespace, lowercase)
    const normalizedHeaders = headerRow.map((h: any) =>
      String(h || '').trim()
    );

    logger.debug({
      originalHeaders: data[0].slice(0, 5),
      normalizedHeaders: normalizedHeaders.slice(0, 5),
      requiredHeaders: required_headers
    }, 'map_headers: Normalized headers');

    return [normalizedHeaders, ...dataRows];
  }

  /**
   * Partition transformation
   * Splits data into partitions based on a field value
   */
  private transformPartition(data: any[], config: any): any {
    if (!Array.isArray(data)) {
      return { assigned: [], unassigned: [] };
    }

    const { field, handle_empty = 'separate' } = config || {};

    if (!field) {
      logger.warn({}, 'partition: No field specified, returning all as assigned');
      return { assigned: data, unassigned: [] };
    }

    const partitions: Record<string, any[]> = {};
    const unassigned: any[] = [];

    for (const item of data) {
      const value = this.extractValueByKey(item, field, data);

      if (value === null || value === undefined || value === '') {
        if (handle_empty === 'separate') {
          unassigned.push(item);
        } else if (handle_empty === 'skip') {
          // Skip items with empty values
          continue;
        } else {
          // Default: treat as 'empty' partition
          const key = '__empty__';
          if (!partitions[key]) partitions[key] = [];
          partitions[key].push(item);
        }
      } else {
        const key = String(value);
        if (!partitions[key]) partitions[key] = [];
        partitions[key].push(item);
      }
    }

    logger.debug({
      field,
      partitionCount: Object.keys(partitions).length,
      unassignedCount: unassigned.length
    }, 'partition: Partitioned data');

    return {
      partitions,
      assigned: Object.values(partitions).flat(),
      unassigned
    };
  }

  // ============================================================
  // W2 / WP-16 — Structured primitives for deterministic operations.
  // Implementation lives in `./transforms/StructuredTransforms.ts` for testability.
  // The switch cases above delegate to those pure functions and re-wrap
  // `StructuredTransformError` as `ExecutionError`.
  // See: docs/v6/V6_WP16_INVENTORY.md.
  // ============================================================

  // (No inline implementations here — the switch cases above delegate to
  // pure functions in transforms/StructuredTransforms.ts. That module is
  // import-light and unit-tested directly.)


  /**
   * Render table transformation
   * Converts data to an HTML table or formatted string representation
   */
  private transformRenderTable(data: any, config: any): string {
    // ✅ SMART PASSTHROUGH: If input is already a formatted string, convert markdown to HTML
    // This handles cases where AI processing outputs pre-formatted content
    if (typeof data === 'string' && data.trim().length > 0) {
      logger.debug({ inputType: 'string', length: data.length }, 'render_table: Converting markdown to HTML');
      return this.markdownToHtml(data);
    }

    // ✅ SMART PASSTHROUGH: If input is an AI output object with result/output/response, extract it
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      const content = data.result || data.output || data.response || data.generated;
      if (typeof content === 'string' && content.trim().length > 0) {
        logger.debug({ inputType: 'ai_output', length: content.length }, 'render_table: Extracting and converting AI result');
        return this.markdownToHtml(content);
      }
    }

    // Use empty_message from config if provided
    const emptyMessage = config?.empty_message || 'No data';

    if (!Array.isArray(data) || data.length === 0) {
      return `<table><tbody><tr><td>${emptyMessage}</td></tr></tbody></table>`;
    }

    const { format = 'html', columns, max_rows = 100 } = config || {};
    const limitedData = data.slice(0, max_rows);

    // Detect if 2D array or object array
    const is2DArray = Array.isArray(data[0]);

    if (format === 'html') {
      // Modern, professional table styling for email clients
      const tableStyle = `
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
        border-collapse: collapse;
        width: 100%;
        max-width: 900px;
        margin: 20px 0;
        font-size: 14px;
        box-shadow: 0 1px 3px rgba(0,0,0,0.1);
      `.replace(/\s+/g, ' ').trim();

      const headerCellStyle = `
        background: linear-gradient(135deg, #f97316 0%, #ea580c 100%);
        background-color: #f97316;
        color: white;
        padding: 12px 16px;
        text-align: left;
        font-weight: 600;
        font-size: 13px;
        text-transform: uppercase;
        letter-spacing: 0.5px;
        border: none;
      `.replace(/\s+/g, ' ').trim();

      const cellStyle = `
        padding: 12px 16px;
        border-bottom: 1px solid #e8e8e8;
        color: #333;
        vertical-align: top;
      `.replace(/\s+/g, ' ').trim();

      const rowEvenStyle = 'background-color: #f8f9fa;';
      const rowOddStyle = 'background-color: #ffffff;';
      const rowHoverNote = '/* Hover styles not supported in email */';

      let html = `<table style="${tableStyle}">`;

      if (is2DArray) {
        // 2D array: first row is headers
        const headers = data[0];
        const rows = limitedData.slice(1);

        html += '<thead><tr>';
        for (const header of headers) {
          const displayHeader = this.formatColumnHeader(String(header || ''));
          html += `<th style="${headerCellStyle}">${this.escapeHtml(displayHeader)}</th>`;
        }
        html += '</tr></thead>';

        html += '<tbody>';
        rows.forEach((row, rowIndex) => {
          const rowStyle = rowIndex % 2 === 0 ? rowOddStyle : rowEvenStyle;
          html += `<tr style="${rowStyle}">`;
          for (const cell of row) {
            const cellValue = this.formatCellValue(cell);
            html += `<td style="${cellStyle}">${cellValue}</td>`;
          }
          html += '</tr>';
        });
        html += '</tbody>';
      } else {
        // Object array: extract keys as headers
        // Use columns for data extraction, header_names for display (if provided)
        const dataKeys = columns || [...new Set(limitedData.flatMap(item => Object.keys(item || {})))];
        const displayHeaders = config?.header_names || dataKeys;
        const columnMapping = config?.column_mapping || {};

        html += '<thead><tr>';
        for (let i = 0; i < dataKeys.length; i++) {
          // Use semantic header name if provided, otherwise format the data key
          const displayHeader = displayHeaders[i] || this.formatColumnHeader(String(dataKeys[i]));
          html += `<th style="${headerCellStyle}">${this.escapeHtml(displayHeader)}</th>`;
        }
        html += '</tr></thead>';

        html += '<tbody>';
        limitedData.forEach((item, rowIndex) => {
          const rowStyle = rowIndex % 2 === 0 ? rowOddStyle : rowEvenStyle;
          html += `<tr style="${rowStyle}">`;
          for (const key of dataKeys) {
            // Try to find the value using multiple strategies
            let value = this.findFieldValue(item, key, columnMapping);

            const cellValue = this.formatCellValue(value);
            html += `<td style="${cellStyle}">${cellValue}</td>`;
          }
          html += '</tr>';
        });
        html += '</tbody>';
      }

      html += '</table>';

      logger.debug({ rowCount: limitedData.length, format }, 'render_table: Generated styled HTML table');
      return html;
    }

    // Default: return JSON string
    return JSON.stringify(limitedData, null, 2);
  }

  /**
   * Escape HTML special characters
   */
  private escapeHtml(text: string): string {
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  /**
   * Format column header for display
   * Converts snake_case and camelCase to Title Case
   */
  private formatColumnHeader(header: string): string {
    return header
      // Handle snake_case: replace underscores with spaces
      .replace(/_/g, ' ')
      // Handle camelCase: add space before capitals
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      // Capitalize first letter of each word
      .replace(/\b\w/g, c => c.toUpperCase())
      .trim();
  }

  /**
   * Find field value in an item using multiple matching strategies
   * Handles semantic column names that may not match actual data field names
   * e.g., "CTA (what to do)" should match "cta", "Priority" should match "priority"
   */
  private findFieldValue(item: any, key: string, columnMapping: Record<string, string> = {}): any {
    if (!item || typeof item !== 'object') return undefined;

    // 1. Direct match (exact key)
    if (key in item) {
      return item[key];
    }

    // 2. Case-insensitive match
    const lowerKey = key.toLowerCase();
    for (const [field, value] of Object.entries(item)) {
      if (field.toLowerCase() === lowerKey) {
        return value;
      }
    }

    // 3. Check column_mapping (semantic → data field)
    const mappedField = columnMapping[key];
    if (mappedField && mappedField in item) {
      return item[mappedField];
    }

    // 4. Reverse lookup in columnMapping
    for (const [semanticName, dataField] of Object.entries(columnMapping)) {
      if (dataField === key && semanticName in item) {
        return item[semanticName];
      }
    }

    // 5. Normalize and fuzzy match
    // "CTA (what to do)" → "cta", "Due date (if mentioned)" → "due_date"
    const normalized = key
      .toLowerCase()
      .replace(/\s*\([^)]*\)\s*/g, '')  // Remove parenthetical text
      .replace(/[^a-z0-9]+/g, '_')       // Replace non-alphanumeric with underscore
      .replace(/^_+|_+$/g, '');          // Trim leading/trailing underscores

    for (const [field, value] of Object.entries(item)) {
      const normalizedField = field
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');

      if (normalizedField === normalized) {
        return value;
      }

      // Also check if one contains the other (e.g., "cta" in "cta_what_to_do")
      if (normalizedField.includes(normalized) || normalized.includes(normalizedField)) {
        return value;
      }
    }

    // 6. Word-based fuzzy match for semantic names
    // "Suggested reply text" should match "suggested_reply_text"
    const keyWords = key.toLowerCase().split(/[\s_-]+/).filter(w => w.length > 2);
    if (keyWords.length > 0) {
      for (const [field, value] of Object.entries(item)) {
        const fieldWords = field.toLowerCase().split(/[\s_-]+/).filter(w => w.length > 2);
        // Check if most key words appear in field name
        const matchCount = keyWords.filter(kw => fieldWords.some(fw => fw.includes(kw) || kw.includes(fw))).length;
        if (matchCount >= Math.ceil(keyWords.length * 0.6)) {
          return value;
        }
      }
    }

    return undefined;
  }

  /**
   * Format cell value for HTML display
   * Handles booleans, nulls, long text, etc.
   */
  private formatCellValue(value: any): string {
    if (value === null || value === undefined) {
      return '<span style="color: #999; font-style: italic;">—</span>';
    }

    if (typeof value === 'boolean') {
      return value
        ? '<span style="color: #22c55e; font-weight: 500;">✓ Yes</span>'
        : '<span style="color: #ef4444; font-weight: 500;">✗ No</span>';
    }

    const strValue = String(value);
    const escaped = this.escapeHtml(strValue);

    // Truncate long text and add tooltip-like behavior
    if (strValue.length > 150) {
      return `<span title="${escaped}">${escaped.substring(0, 147)}...</span>`;
    }

    return escaped;
  }

  /**
   * Convert markdown to HTML for email rendering
   * Handles common markdown patterns: headers, bold, horizontal rules, lists
   */
  private markdownToHtml(markdown: string): string {
    let html = markdown
      // Escape HTML first to prevent XSS
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      // Headers: ### Header -> <h3>Header</h3>
      .replace(/^### (.+)$/gm, '<h3 style="margin: 16px 0 8px 0; color: #333;">$1</h3>')
      .replace(/^## (.+)$/gm, '<h2 style="margin: 20px 0 10px 0; color: #333;">$1</h2>')
      .replace(/^# (.+)$/gm, '<h1 style="margin: 24px 0 12px 0; color: #333;">$1</h1>')
      // Bold: **text** -> <strong>text</strong>
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      // Italic: *text* -> <em>text</em> (but not if part of bold)
      .replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, '<em>$1</em>')
      // Horizontal rules: --- or *** -> <hr>
      .replace(/^[-*]{3,}$/gm, '<hr style="margin: 16px 0; border: none; border-top: 1px solid #ddd;">')
      // Code blocks: `code` -> <code>code</code>
      .replace(/`([^`]+)`/g, '<code style="background: #f4f4f4; padding: 2px 6px; border-radius: 3px; font-family: monospace;">$1</code>')
      // Line breaks: preserve double newlines as paragraph breaks
      .replace(/\n\n/g, '</p><p style="margin: 12px 0;">')
      // Single newlines to <br>
      .replace(/\n/g, '<br>');

    // Wrap in paragraph and add container styling
    html = `<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; font-size: 14px; line-height: 1.6; color: #333;"><p style="margin: 12px 0;">${html}</p></div>`;

    return html;
  }

  /**
   * Fetch Content transformation (Plugin-Agnostic, Schema-Driven)
   *
   * Takes file/attachment metadata and fetches the actual content by:
   * 1. Discovering the content fetch action from plugin schema (pattern matching)
   * 2. Auto-mapping metadata fields to action parameters using schema
   * 3. Executing the action and enriching items with content
   *
   * No hardcoded plugin mappings - works with any plugin that has a content fetch action.
   */
  private async transformFetchContent(
    data: any | any[],
    config: any,
    context: ExecutionContext
  ): Promise<any | any[]> {
    const items = Array.isArray(data) ? data : [data];
    const results: any[] = [];

    // Determine source plugin from config or item metadata
    const sourcePlugin = config?.source_plugin || items[0]?._sourcePlugin;

    if (!sourcePlugin) {
      logger.warn({}, 'fetch_content: No source plugin specified, returning items as-is');
      return data;
    }

    // Discover the content fetch action from plugin schema
    const fetchAction = await this.discoverContentFetchAction(sourcePlugin);

    if (!fetchAction) {
      logger.warn({ sourcePlugin }, 'fetch_content: No content fetch action found for plugin');
      return data;
    }

    logger.info({
      sourcePlugin,
      action: fetchAction.name,
      itemCount: items.length
    }, 'fetch_content: Fetching content using discovered action');

    // Get plugin executer instance
    const pluginExecuter = await PluginExecuterV2.getInstance();

    // Fetch content for each item
    for (const item of items) {
      try {
        // Auto-map item fields to action parameters using schema
        const params = this.mapMetadataToParams(item, fetchAction.parameters);

        // Execute the plugin action to get content
        const pluginResult = await pluginExecuter.execute(
          context.userId,
          sourcePlugin,
          fetchAction.name,
          params
        );

        // Merge original metadata with fetched content
        const contentData = pluginResult.data || pluginResult;
        const enrichedItem = {
          ...item,
          _content: contentData,
          _contentFetched: true,
          // Standard content fields for AI consumption
          content: contentData?.data || contentData,
          contentType: contentData?.mimeType || item.mimeType,
          extractedText: contentData?.extracted_text,
          isImage: contentData?.is_image || this.isImageMimeType(item.mimeType)
        };

        results.push(enrichedItem);
        logger.debug({ filename: item.filename, hasContent: !!enrichedItem.content }, 'fetch_content: Item enriched');

      } catch (error: any) {
        logger.error({ err: error, item }, 'fetch_content: Failed to fetch content for item');
        results.push({
          ...item,
          _contentFetched: false,
          _fetchError: error.message
        });
      }
    }

    return Array.isArray(data) ? results : results[0];
  }

  /**
   * Discover the content fetch action from plugin schema
   * Looks for actions matching patterns: get_*_attachment, get_*_content, download_*
   */
  private async discoverContentFetchAction(pluginName: string): Promise<{
    name: string;
    parameters: any;
  } | null> {
    try {
      const PluginManager = (await import('../server/plugin-manager-v2')).PluginManagerV2;
      const pluginManager = await PluginManager.getInstance();
      const plugin = pluginManager.getPluginDefinition(pluginName);

      if (!plugin?.actions) {
        logger.warn({ pluginName }, 'fetch_content: Plugin not found or has no actions');
        return null;
      }

      // Pattern matching for content fetch actions
      const contentFetchPatterns = [
        /^get_.*attachment$/i,
        /^get_.*content$/i,
        /^download_.*$/i,
        /^fetch_.*content$/i,
        /^get_file$/i
      ];

      for (const [actionName, actionDef] of Object.entries(plugin.actions as Record<string, any>)) {
        if (contentFetchPatterns.some(pattern => pattern.test(actionName))) {
          logger.info({ pluginName, actionName }, 'fetch_content: Discovered content fetch action');
          return {
            name: actionName,
            parameters: actionDef.parameters
          };
        }
      }

      logger.warn({ pluginName, availableActions: Object.keys(plugin.actions) }, 'fetch_content: No matching content fetch action found');
      return null;
    } catch (error) {
      logger.warn({ pluginName, error }, 'Failed to discover content fetch action');
      return null;
    }
  }

  /**
   * Auto-map item metadata fields to action parameters using schema
   * Uses field name similarity and type matching
   * Also checks _parentData for fields from parent items (e.g., email -> attachment)
   */
  private mapMetadataToParams(item: any, parameterSchema: any): Record<string, any> {
    const params: Record<string, any> = {};
    const properties = parameterSchema?.properties || {};

    for (const [paramName, paramDef] of Object.entries(properties as Record<string, any>)) {
      // Try exact match first
      if (item[paramName] !== undefined) {
        params[paramName] = item[paramName];
        continue;
      }

      // Try common field name mappings (camelCase <-> snake_case)
      const camelCase = paramName.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
      const snakeCase = paramName.replace(/([A-Z])/g, '_$1').toLowerCase();

      if (item[camelCase] !== undefined) {
        params[paramName] = item[camelCase];
      } else if (item[snakeCase] !== undefined) {
        params[paramName] = item[snakeCase];
      }
      // Try partial matches for ID fields (e.g., 'id' matches 'message_id', 'attachment_id')
      else if (paramName.endsWith('_id') || paramName.endsWith('Id')) {
        const baseName = paramName.replace(/_id$/i, '').replace(/Id$/i, '');
        // Look for 'id' field or base + 'Id'
        if (item.id !== undefined && (paramName === 'id' || baseName === '')) {
          params[paramName] = item.id;
        } else if (item[baseName + 'Id'] !== undefined) {
          params[paramName] = item[baseName + 'Id'];
        } else if (item[baseName + '_id'] !== undefined) {
          params[paramName] = item[baseName + '_id'];
        }
        // Check _parentData for parent item fields (e.g., messageId from parent email)
        else if (item._parentData) {
          const parentData = item._parentData;
          if (parentData[paramName] !== undefined) {
            params[paramName] = parentData[paramName];
          } else if (parentData[camelCase] !== undefined) {
            params[paramName] = parentData[camelCase];
          } else if (parentData[baseName + 'Id'] !== undefined) {
            params[paramName] = parentData[baseName + 'Id'];
          }
        }
      }
    }

    logger.debug({ itemKeys: Object.keys(item), mappedParams: params }, 'mapMetadataToParams result');
    return params;
  }

  /**
   * Check if a MIME type is an image or visual document
   * Includes PDFs since they can be processed visually by vision models
   */
  private isImageMimeType(mimeType?: string): boolean {
    if (!mimeType) return false;
    return mimeType.startsWith('image/') ||
           mimeType === 'application/pdf';
  }

  /**
   * ===================================================================
   * PLUGIN OUTPUT SCHEMA REGISTRY
   * ===================================================================
   * Provides runtime access to plugin output schemas for schema-driven
   * data transformation. This enables the transform layer to intelligently
   * handle data from ANY plugin without hardcoding plugin-specific logic.
   *
   * Designed to support 100+ plugins without modification.
   */

  /**
   * Get the output schema for a plugin action
   * @param pluginName - Name of the plugin (e.g., 'google_sheets', 'hubspot')
   * @param actionName - Name of the action (e.g., 'read_sheet', 'get_contacts')
   * @returns The output schema definition or undefined if not found
   */
  private async getActionOutputSchema(pluginName: string, actionName: string): Promise<any | undefined> {
    try {
      const PluginManager = (await import('../server/plugin-manager-v2')).PluginManagerV2;
      const pluginManager = await PluginManager.getInstance();
      const actionDef = pluginManager.getActionDefinition(pluginName, actionName);
      return actionDef?.output_schema;
    } catch (error) {
      logger.warn({ pluginName, actionName, error }, 'Failed to get action output schema');
      return undefined;
    }
  }

  /**
   * Analyze output schema to determine data structure characteristics
   * Delegates to SchemaAwareDataExtractor for consistent schema analysis
   * across the entire pipeline (uses 53 metadata field patterns vs old 9).
   */
  private analyzeOutputSchemaStructure(outputSchema: any): {
    primaryArrayField: string | null;
    is2DArray: boolean;
    hasNestedWrapper: 'fields' | 'properties' | 'data' | null;
    itemType: 'object' | 'array' | 'primitive' | 'unknown';
  } {
    const analysis = analyzeOutputSchema(outputSchema);

    return {
      primaryArrayField: analysis.primaryArrayField,
      is2DArray: analysis.is2DArray,
      hasNestedWrapper: analysis.nestedWrapper as 'fields' | 'properties' | 'data' | null,
      itemType: analysis.itemType as 'object' | 'array' | 'primitive' | 'unknown'
    };
  }

  /**
   * Get schema-aware unwrapping hints for data from a specific step
   * This allows transforms to intelligently handle data based on its source
   */
  private async getSchemaHintsForStep(
    stepId: string,
    context: ExecutionContext
  ): Promise<{
    primaryArrayField: string | null;
    is2DArray: boolean;
    hasNestedWrapper: 'fields' | 'properties' | 'data' | null;
    itemType: 'object' | 'array' | 'primitive' | 'unknown';
  } | null> {
    // Try to find the step definition in context to get plugin/action info
    const stepOutput = context.getStepOutput(stepId);
    if (!stepOutput) {
      return null;
    }

    // Check if we stored source info in the step output data
    const outputData = stepOutput.data;
    const sourcePlugin = outputData && typeof outputData === 'object' ? (outputData as any)._sourcePlugin : undefined;
    const sourceAction = outputData && typeof outputData === 'object' ? (outputData as any)._sourceAction : undefined;

    if (sourcePlugin && sourceAction) {
      const outputSchema = await this.getActionOutputSchema(sourcePlugin, sourceAction);
      if (outputSchema) {
        return this.analyzeOutputSchemaStructure(outputSchema);
      }
    }

    return null;
  }

  /**
   * Helper: Unwrap structured output from previous steps
   * Many transform operations return {items: [...], count: N, ...} format
   * This helper extracts the actual data array for chaining
   *
   * ✅ SCHEMA-DRIVEN: No hardcoded plugin names - uses generic patterns for ANY plugin
   * Designed to support 100+ plugins without modification
   *
   * Algorithm:
   * 1. Check for nested 'data' wrapper (common REST API pattern)
   * 2. Find all array fields, excluding metadata fields
   * 3. Use pattern-based priority selection for multiple arrays
   * 4. Fall back to largest array or single nested object
   */
  private unwrapStructuredOutput(data: any): any {
    // If it's already an array, return as-is
    if (Array.isArray(data)) {
      return data;
    }

    // If it's an object, use generic discovery algorithm
    if (data && typeof data === 'object') {
      // Define metadata field names that should NOT be treated as primary data
      // These are common pagination/status fields across all APIs
      const metadataFields = new Set([
        // Pagination metadata
        'count', 'total', 'total_count', 'totalCount', 'page', 'pages', 'per_page', 'perPage',
        'offset', 'limit', 'start', 'size', 'has_more', 'hasMore', 'next_page', 'nextPage',
        'next_page_token', 'nextPageToken', 'cursor', 'next_cursor', 'nextCursor',
        'previous_page', 'previousPage', 'prev_cursor', 'prevCursor',
        // Status/meta fields
        'pagination', 'paging', 'meta', 'metadata', '_metadata', '_meta',
        'success', 'error', 'errors', 'status', 'message', 'code',
        // Transform output metadata
        'removed', 'originalCount', 'original_count', 'length',
        // Common non-data array fields
        'warnings', 'info', 'debug', 'links', '_links'
      ]);

      // Step 1: Check for nested 'data' wrapper first (common REST API pattern)
      if (data.data !== undefined) {
        if (Array.isArray(data.data)) {
          return data.data;
        }
        // Recursively unwrap nested data object
        if (typeof data.data === 'object' && data.data !== null) {
          const nestedResult = this.unwrapStructuredOutput(data.data);
          if (Array.isArray(nestedResult)) {
            return nestedResult;
          }
        }
      }

      // Step 2: Find all array fields in the object, excluding metadata
      const arrayFields: [string, any[]][] = [];
      for (const [key, value] of Object.entries(data)) {
        if (Array.isArray(value) && !metadataFields.has(key) && !metadataFields.has(key.toLowerCase())) {
          arrayFields.push([key, value]);
        }
      }

      // Step 3: If exactly one non-metadata array field, use it
      if (arrayFields.length === 1) {
        return arrayFields[0][1];
      }

      // Step 4: If multiple array fields, use priority-based selection
      if (arrayFields.length > 1) {
        // Priority 1: Generic primary data patterns (NOT plugin-specific)
        const primaryPatterns = [
          /^items$/i, /^results?$/i, /^records?$/i, /^entries$/i, /^list$/i,
          /^rows?$/i, /^values$/i, /^objects?$/i, /^entities$/i, /^resources?$/i,
          /^elements$/i, /^content$/i, /^response$/i
        ];

        for (const pattern of primaryPatterns) {
          const match = arrayFields.find(([key]) => pattern.test(key));
          if (match) return match[1];
        }

        // Priority 2: Pluralized noun patterns (entity collections like emails, files, users)
        const pluralFields = arrayFields.filter(([key]) =>
          /^[a-z_]+s$/i.test(key) && key.length > 3 && !key.startsWith('_')
        );
        if (pluralFields.length === 1) {
          return pluralFields[0][1];
        }
        if (pluralFields.length > 1) {
          pluralFields.sort((a, b) => b[0].length - a[0].length);
          return pluralFields[0][1];
        }

        // Priority 3: Largest non-empty array
        const nonEmptyArrays = arrayFields.filter(([_, arr]) => arr.length > 0);
        if (nonEmptyArrays.length > 0) {
          nonEmptyArrays.sort((a, b) => b[1].length - a[1].length);
          return nonEmptyArrays[0][1];
        }

        // Priority 4: First array field as fallback
        return arrayFields[0][1];
      }

      // Step 5: No arrays - check for single nested object wrapper
      const objectFields = Object.entries(data).filter(([key, value]) =>
        typeof value === 'object' && value !== null && !Array.isArray(value) &&
        !metadataFields.has(key) && !key.startsWith('_')
      );

      if (objectFields.length === 1) {
        const nestedResult = this.unwrapStructuredOutput(objectFields[0][1]);
        if (Array.isArray(nestedResult)) {
          return nestedResult;
        }
      }
    }

    // If we can't unwrap, return the data as-is
    return data;
  }

  /**
   * GENERIC Helper: Get value from item based on key, supporting multiple data structure patterns
   * Works with: 2D arrays, arrays of objects, nested objects, primitives
   *
   * @param item - The item to extract value from (can be array, object, or primitive)
   * @param key - The key to access (can be column name, field name, or index)
   * @param allData - Optional full dataset for header row detection (2D array pattern)
   * @returns The extracted value
   */
  private extractValueByKey(item: any, key: string | number, allData?: any[]): any {
    // Pattern 1: If item is an array (row in 2D array or tuple)
    if (Array.isArray(item)) {
      // Check if key is numeric (direct index access)
      if (typeof key === 'number') {
        return item[key];
      }

      // Check if key is string number (convert to index)
      const numericKey = parseInt(String(key), 10);
      if (!isNaN(numericKey)) {
        return item[numericKey];
      }

      // Key is a column name - need to find index from header row
      if (allData && Array.isArray(allData) && allData.length > 0) {
        const headerRow = allData[0];
        if (Array.isArray(headerRow)) {
          // Case-sensitive exact match
          const exactIndex = headerRow.indexOf(key);
          if (exactIndex !== -1) {
            return item[exactIndex];
          }

          // Case-insensitive match
          const lowerKey = String(key).toLowerCase();
          const caseInsensitiveIndex = headerRow.findIndex(
            (h: any) => String(h).toLowerCase() === lowerKey
          );
          if (caseInsensitiveIndex !== -1) {
            return item[caseInsensitiveIndex];
          }
        }
      }

      // If no header found or not 2D array, return undefined
      return undefined;
    }

    // Pattern 2: If item is an object (record from CRM, API, etc.)
    if (typeof item === 'object' && item !== null) {
      // Direct property access (case-sensitive first)
      if (key in item) {
        return item[key];
      }

      // ✅ FIX: Case-insensitive fallback for object keys
      // rows_to_objects lowercases headers (Sales Person → sales person)
      // but partition/group_by may use original case from IR
      const lowerKey = String(key).toLowerCase();
      const matchingKey = Object.keys(item).find(k => k.toLowerCase() === lowerKey);
      if (matchingKey) {
        return item[matchingKey];
      }

      // ✅ FIX: Auto-detect nested 'fields' wrapper for CRM records (Airtable, HubSpot, etc.)
      // Many CRMs wrap record data in a 'fields' property: {id: "rec123", fields: {Name: "John"}}
      // User writes item.Name but data is in item.fields.Name
      if ('fields' in item && typeof item.fields === 'object' && item.fields !== null) {
        if (key in item.fields) {
          return item.fields[key];
        }
        // Case-insensitive fallback for fields
        const fieldsMatchingKey = Object.keys(item.fields).find(k => k.toLowerCase() === lowerKey);
        if (fieldsMatchingKey) {
          return item.fields[fieldsMatchingKey];
        }
      }

      // ✅ FIX: Auto-detect nested 'properties' wrapper for HubSpot-style records
      // HubSpot uses {properties: {firstname: "John", lastname: "Doe"}}
      if ('properties' in item && typeof item.properties === 'object' && item.properties !== null) {
        if (key in item.properties) {
          return item.properties[key];
        }
        // Case-insensitive fallback for properties
        const propsMatchingKey = Object.keys(item.properties).find(k => k.toLowerCase() === lowerKey);
        if (propsMatchingKey) {
          return item.properties[propsMatchingKey];
        }
      }

      // ✅ FIX: Auto-detect nested 'data' wrapper for generic API responses
      if ('data' in item && typeof item.data === 'object' && item.data !== null) {
        if (key in item.data) {
          return item.data[key];
        }
        // Case-insensitive fallback for data
        const dataMatchingKey = Object.keys(item.data).find(k => k.toLowerCase() === lowerKey);
        if (dataMatchingKey) {
          return item.data[dataMatchingKey];
        }
      }

      // Nested property access (e.g., "fields.Name" for explicit Airtable access)
      // ✅ FIX: Added case-insensitive fallback for nested access
      const keyParts = String(key).split('.');
      let value = item;
      for (const part of keyParts) {
        if (value && typeof value === 'object') {
          if (part in value) {
            value = value[part];
          } else {
            // Case-insensitive fallback
            const partLower = part.toLowerCase();
            const nestedMatchingKey = Object.keys(value).find(k => k.toLowerCase() === partLower);
            if (nestedMatchingKey) {
              value = value[nestedMatchingKey];
            } else {
              return undefined;
            }
          }
        } else {
          return undefined;
        }
      }
      return value;
    }

    // Pattern 3: Primitive value (string, number, etc.)
    // Can't extract a field from a primitive, return the value itself
    return item;
  }

  /**
   * Deduplicate transformation - GENERIC for ALL data structure patterns
   *
   * Supports:
   * - 2D arrays (Google Sheets): column name → finds header, deduplicates by column
   * - Arrays of objects (Airtable, CRMs): field name → deduplicates by field
   * - Arrays of primitives: deduplicates entire values
   * - Nested objects: supports dot notation (e.g., "fields.Name")
   *
   * Returns structured output compatible with filter and other transforms
   */
  private transformDeduplicate(data: any[], config: any): any {
    // CRITICAL: Unwrap structured output from previous steps
    // Previous steps may return {items: [...], count: N} or {values: [...]} format
    const unwrappedData = this.unwrapStructuredOutput(data);

    if (!Array.isArray(unwrappedData)) {
      throw new ExecutionError(
        `Deduplicate operation requires array input. Received: ${typeof unwrappedData}. ` +
        `If this is from a previous step, make sure to reference the array field (e.g., step1.values, step1.items, step1.records)`,
        'INVALID_INPUT_TYPE'
      );
    }

    const { field, key, column } = config || {};
    const deduplicateKey = column || field || key; // Support 'column', 'field', and 'key'
    const originalCount = unwrappedData.length;

    let deduplicated: any[];

    if (deduplicateKey) {
      // Deduplicate based on extracted value using generic helper
      const seen = new Set();

      // Detect if 2D array pattern (array of arrays)
      const is2DArray = Array.isArray(unwrappedData[0]);

      if (is2DArray) {
        // For 2D arrays, preserve header row and deduplicate data rows
        const headerRow = unwrappedData[0];
        const dataRows = unwrappedData.slice(1);

        const uniqueRows = dataRows.filter((row: any) => {
          const value = this.extractValueByKey(row, deduplicateKey, unwrappedData);
          if (seen.has(value)) {
            return false;
          }
          seen.add(value);
          return true;
        });

        deduplicated = [headerRow, ...uniqueRows];
        logger.debug({ deduplicateKey, removedCount: dataRows.length - uniqueRows.length, pattern: '2D array' }, 'Deduplicated rows');
      } else {
        // For objects or other patterns, deduplicate all items
        deduplicated = unwrappedData.filter(item => {
          const value = this.extractValueByKey(item, deduplicateKey, unwrappedData);
          if (seen.has(value)) {
            return false;
          }
          seen.add(value);
          return true;
        });
        logger.debug({ deduplicateKey, removedCount: unwrappedData.length - deduplicated.length, pattern: 'object/item' }, 'Deduplicated items');
      }
    } else {
      // Deduplicate based on entire object (using JSON stringification)
      const seen = new Set();
      deduplicated = unwrappedData.filter(item => {
        const serialized = JSON.stringify(item);
        if (seen.has(serialized)) {
          return false;
        }
        seen.add(serialized);
        return true;
      });
      logger.debug({ removedCount: unwrappedData.length - deduplicated.length, pattern: 'entire value' }, 'Deduplicated items');
    }

    // ✅ FIX: Return actual array with metadata properties attached
    // This ensures Array.isArray(result) === true for downstream operations
    // while still providing useful metadata
    const result: any[] = [...deduplicated];

    // Add metadata as non-enumerable properties so they don't affect array iteration
    Object.defineProperties(result, {
      items: { value: deduplicated, writable: false, enumerable: false },
      deduplicated: { value: deduplicated, writable: false, enumerable: false },
      removed: { value: originalCount - deduplicated.length, writable: false, enumerable: false },
      originalCount: { value: originalCount, writable: false, enumerable: false },
      count: { value: deduplicated.length, writable: false, enumerable: false },
    });

    return result;
  }

  /**
   * Flatten transformation - Flatten nested arrays
   * Config: {depth: number} (default: 1)
   */
  private transformFlatten(data: any, config: any): any {
    const depth = config?.depth || 1;
    const field = config?.field; // Optional: extract this field from each item before flattening

    // Track whether we already extracted the field at the top level
    // This prevents double-extraction when field exists at root
    let fieldAlreadyExtracted = false;

    // CRITICAL FIX: Handle two distinct use cases for field parameter:
    // 1. Top-level extraction: {emails: [...]} with field="emails" → extract emails array directly
    // 2. Per-item extraction: [{attachments: [...]}] with field="attachments" → extract from each item
    let unwrappedData: any;
    if (field) {
      // When field is specified, check if it exists at top level first
      if (Array.isArray(data)) {
        // Data is already an array - will need per-item extraction
        unwrappedData = data;
      } else if (data && typeof data === 'object') {
        // Check if the field exists at the top level (e.g., {emails: [...]})
        if (field in data && Array.isArray(data[field])) {
          // TOP-LEVEL EXTRACTION: Use the field array directly (already extracted)
          unwrappedData = data[field];
          fieldAlreadyExtracted = true; // Skip per-item extraction later
          logger.debug({ field, itemCount: unwrappedData.length }, 'Extracted field at top level');
        } else {
          // Field doesn't exist at top level, try unwrapping first
          unwrappedData = this.unwrapStructuredOutput(data);
          if (!Array.isArray(unwrappedData)) {
            throw new ExecutionError(`Flatten operation with field="${field}" requires array input, got ${typeof unwrappedData}`, 'INVALID_INPUT_TYPE');
          }
        }
      } else {
        throw new ExecutionError('Flatten operation requires array or object input', 'INVALID_INPUT_TYPE');
      }
    } else {
      // No field specified - use standard unwrap logic
      unwrappedData = this.unwrapStructuredOutput(data);
      if (!Array.isArray(unwrappedData)) {
        throw new ExecutionError('Flatten operation requires array input', 'INVALID_INPUT_TYPE');
      }
    }

    // If field is specified AND not already extracted, extract that field from each item
    // This is used for patterns like: emails -> extract attachments from each -> flatten into single list
    let dataToFlatten = unwrappedData;
    if (field && !fieldAlreadyExtracted) {
      // Item 9 (Finding 3, runtime slice): carry the PARENT object's fields
      // forward onto each flattened child so downstream references to flat names
      // (e.g. attachment_item.from / .subject / .date) resolve instead of coming
      // back blank. CHILD-PRECEDENCE: the child's own fields always win; parent
      // fields are only added where the child does not already define them
      // (additive, never clobbers a child field). This also carries `date`, which
      // the old code dropped entirely. Generic — no plugin/field-specific logic;
      // the extracted array key (`field`) is excluded so we never re-carry the
      // array we just flattened. `_parentId`/`_parentData` are kept for
      // backwards-compat (and `_parentData` now includes `date`).
      const buildParentCarry = (parent: any): Record<string, any> => {
        const carry: Record<string, any> = {};
        if (parent && typeof parent === 'object' && !Array.isArray(parent)) {
          for (const [k, v] of Object.entries(parent)) {
            if (k === field) continue; // don't re-carry the flattened array
            carry[k] = v;
          }
        }
        return carry;
      };

      // PER-ITEM EXTRACTION: Extract field from each item in the array
      dataToFlatten = unwrappedData.reduce((acc: any[], item: any) => {
        const fieldValue = item?.[field];
        const parentCarry = buildParentCarry(item);
        const parentMeta = {
          _parentId: item?.id || item?.messageId,
          _parentData: {
            id: item?.id,
            messageId: item?.messageId || item?.message_id,
            subject: item?.subject,
            from: item?.from,
            date: item?.date
          }
        };
        if (Array.isArray(fieldValue)) {
          // Preserve parent context on each extracted item for downstream operations
          // e.g., attachment needs parent email's from/subject/date for the report.
          const enrichedItems = fieldValue.map((child: any) => ({
            ...parentCarry, // parent fields (incl. date) — additive, child wins below
            ...child,       // CHILD-PRECEDENCE: the child's own fields override parent
            ...parentMeta
          }));
          acc.push(...enrichedItems);
        } else if (fieldValue !== undefined && fieldValue !== null) {
          acc.push({
            ...parentCarry,
            ...fieldValue,
            ...parentMeta
          });
        }
        return acc;
      }, []);
      logger.debug({ field, originalItems: unwrappedData.length, extractedItems: dataToFlatten.length }, 'Extracted field from each item before flattening (parent fields carried forward, child-precedence)');
    }

    const flattenArray = (arr: any[], currentDepth: number): any[] => {
      if (currentDepth === 0) return arr;

      return arr.reduce((acc, val) => {
        if (Array.isArray(val)) {
          acc.push(...flattenArray(val, currentDepth - 1));
        } else {
          acc.push(val);
        }
        return acc;
      }, []);
    };

    const flattened = flattenArray(dataToFlatten, depth);

    logger.debug({ originalCount: unwrappedData.length, flattenedCount: flattened.length, depth, field }, 'Flattened array');

    // ✅ FIX: Return actual array with metadata as non-enumerable properties
    // This ensures Array.isArray(result) === true for downstream operations
    const result: any[] = [...flattened];

    Object.defineProperties(result, {
      items: { value: flattened, writable: false, enumerable: false },
      count: { value: flattened.length, writable: false, enumerable: false },
      originalCount: { value: unwrappedData.length, writable: false, enumerable: false },
    });

    return result;
  }

  /**
   * Join transformation - Join two arrays by common key
   * Config: {leftKey: string, rightKey: string, joinType: 'inner'|'left'|'right'}
   */
  private transformJoin(data: any, config: any): any {
    if (!config?.leftKey || !config?.rightKey) {
      throw new ExecutionError('Join operation requires leftKey and rightKey config', 'MISSING_CONFIG');
    }

    // For now, this is a placeholder - full implementation would require two input arrays
    // This can be enhanced when we have a way to reference multiple step outputs
    throw new ExecutionError('Join operation not yet fully implemented', 'NOT_IMPLEMENTED');
  }

  /**
   * Pivot transformation - Convert rows to columns
   * Config: {rowKey: string, columnKey: string, valueKey: string}
   */
  private transformPivot(data: any, config: any): any {
    const unwrappedData = this.unwrapStructuredOutput(data);

    if (!Array.isArray(unwrappedData)) {
      throw new ExecutionError('Pivot operation requires array input', 'INVALID_INPUT_TYPE');
    }

    const { rowKey, columnKey, valueKey } = config || {};

    if (!rowKey || !columnKey || !valueKey) {
      throw new ExecutionError('Pivot requires rowKey, columnKey, and valueKey config', 'MISSING_CONFIG');
    }

    const pivotData: Record<string, Record<string, any>> = {};

    unwrappedData.forEach(item => {
      const row = this.extractValueByKey(item, rowKey, unwrappedData);
      const col = this.extractValueByKey(item, columnKey, unwrappedData);
      const val = this.extractValueByKey(item, valueKey, unwrappedData);

      if (!pivotData[row]) {
        pivotData[row] = {};
      }
      pivotData[row][col] = val;
    });

    // Convert to array format
    const items = Object.entries(pivotData).map(([row, cols]) => ({
      [rowKey]: row,
      ...cols
    }));

    logger.debug({ rowCount: items.length, rowKey, columnKey, valueKey }, 'Created pivot table');

    return {
      items,
      count: items.length,
      pivotData
    };
  }

  /**
   * Split transformation - Split array into chunks
   * Config: {size: number} or {count: number}
   */
  private transformSplit(data: any, config: any): any {
    const unwrappedData = this.unwrapStructuredOutput(data);

    if (!Array.isArray(unwrappedData)) {
      throw new ExecutionError('Split operation requires array input', 'INVALID_INPUT_TYPE');
    }

    const { size, count } = config || {};

    if (!size && !count) {
      throw new ExecutionError('Split requires either size or count config', 'MISSING_CONFIG');
    }

    let chunkSize: number;
    if (size) {
      chunkSize = size;
    } else {
      chunkSize = Math.ceil(unwrappedData.length / count);
    }

    const chunks: any[][] = [];
    for (let i = 0; i < unwrappedData.length; i += chunkSize) {
      chunks.push(unwrappedData.slice(i, i + chunkSize));
    }

    logger.debug({ originalCount: unwrappedData.length, chunkCount: chunks.length, chunkSize }, 'Split array');

    return {
      items: chunks,
      chunks,
      count: chunks.length,
      chunkSize
    };
  }

  /**
   * Expand transformation - Flatten nested objects to flat structure
   * Config: {delimiter: string} (default: '.')
   */
  private transformExpand(data: any, config: any): any {
    const unwrappedData = this.unwrapStructuredOutput(data);

    if (!Array.isArray(unwrappedData)) {
      throw new ExecutionError('Expand operation requires array input', 'INVALID_INPUT_TYPE');
    }

    const delimiter = config?.delimiter || '.';

    const expandObject = (obj: any, prefix = ''): any => {
      const result: any = {};

      for (const [key, value] of Object.entries(obj)) {
        const newKey = prefix ? `${prefix}${delimiter}${key}` : key;

        if (value && typeof value === 'object' && !Array.isArray(value)) {
          Object.assign(result, expandObject(value, newKey));
        } else {
          result[newKey] = value;
        }
      }

      return result;
    };

    const expanded = unwrappedData.map(item => {
      if (typeof item === 'object' && item !== null && !Array.isArray(item)) {
        return expandObject(item);
      }
      return item;
    });

    logger.debug({ count: unwrappedData.length, delimiter }, 'Expanded objects to flat structure');

    return {
      items: expanded,
      count: expanded.length
    };
  }

  /**
   * Execute delay step
   */
  private async executeDelay(step: DelayStep, params: any): Promise<void> {
    const { duration } = params;

    if (!duration || duration <= 0) {
      throw new ExecutionError(
        `Delay step ${step.id} has invalid duration: ${duration}`,
        'INVALID_DURATION',
        step.id
      );
    }

    logger.debug({ stepId: step.id, durationMs: duration }, 'Delaying execution');

    await new Promise(resolve => setTimeout(resolve, duration));
  }

  /**
   * Build context summary for LLM
   */
  private buildContextSummary(context: ExecutionContext): string {
    const completedSteps = context.completedSteps
      .map(stepId => {
        const output = context.getStepOutput(stepId);
        if (!output) return null;

        return `- ${stepId}: ${output.plugin}.${output.action} (${output.metadata.itemCount || 0} items)`;
      })
      .filter(Boolean)
      .join('\n');

    const inputValues = Object.entries(context.inputValues)
      .map(([key, value]) => `- ${key}: ${JSON.stringify(value)}`)
      .join('\n');

    return `
### Completed Steps:
${completedSteps || 'None'}

### Input Values:
${inputValues || 'None'}

### Progress:
- Completed: ${context.completedSteps.length}
- Failed: ${context.failedSteps.length}
- Skipped: ${context.skippedSteps.length}
    `.trim();
  }

  /**
   * Build LLM prompt with vision support if images are present
   *
   * This method is SAFE for non-image workflows:
   * - If no images found, returns standard text prompt
   * - Only switches to vision mode when data contains actual image content
   *   (items with isImage flag, image MIME types, and base64 content)
   *
   * @param prompt - The base prompt/instruction
   * @param contextSummary - Summary of execution context
   * @param params - Enriched parameters (may contain images)
   * @returns Object with fullPrompt (string or vision content) and isVisionMode flag
   */
  private async buildLLMPrompt(
    prompt: string,
    contextSummary: string,
    params: any
  ): Promise<{ fullPrompt: string | any[]; isVisionMode: boolean }> {
    // Check if data contains images for vision processing
    // This returns false for non-image workflows (safe fallback to text mode)
    const hasImages = VisionContentBuilder.hasImageContent(params);

    if (hasImages) {
      // Vision mode: Build multimodal content array for GPT-4o vision
      // Use async version to support PDF-to-image conversion
      const imageContent = await VisionContentBuilder.extractImageContentAsync(params);
      logger.info({ imageCount: imageContent.length }, 'Vision mode: Building multimodal prompt');

      // If no images after extraction (e.g., PDF conversion failed), fall back to text mode
      if (imageContent.length === 0) {
        logger.warn({}, 'Vision mode: No images extracted, falling back to text mode');
        const textPrompt = `
${prompt}

## Current Context:
${contextSummary}

## Data for Analysis:
${JSON.stringify(params, null, 2)}

Please analyze the above and provide your decision/response.
        `.trim();
        return { fullPrompt: textPrompt, isVisionMode: false };
      }

      // Extract non-image data for text context
      const textData = VisionContentBuilder.extractNonImageData(params);

      const textPrompt = `
${prompt}

## Current Context:
${contextSummary}

## Item Metadata:
${JSON.stringify(textData, null, 2)}

Please analyze the image(s) above and extract the requested information.
      `.trim();

      // Build multimodal content: images first, then text
      // Use 'low' detail to minimize token usage - 'low' uses 85 tokens per image
      // vs 'high' which can use thousands of tokens based on image resolution
      // For receipt/document extraction, 'low' is typically sufficient
      const visionContent = VisionContentBuilder.buildVisionContent(textPrompt, imageContent, 'low');

      return { fullPrompt: visionContent, isVisionMode: true };
    }

    // Standard text mode (default for non-image workflows)
    const textPrompt = `
${prompt}

## Current Context:
${contextSummary}

## Data for Analysis:
${JSON.stringify(params, null, 2)}

Please analyze the above and provide your decision/response.
    `.trim();

    return { fullPrompt: textPrompt, isVisionMode: false };
  }

  /**
   * PD-3: Approximate per-model TPM (tokens-per-minute) budget for the 80%
   * warning threshold. Values are conservative defaults matching typical
   * OpenAI/Anthropic free/low tier limits. Operators on higher tiers can
   * tolerate these warnings (they're advisory only).
   */
  private getModelTPMBudget(model: string): number | null {
    const m = (model || '').toLowerCase();
    // OpenAI — typical Tier-1 limits
    if (m.includes('gpt-4o-mini')) return 200000;
    if (m.includes('gpt-4o')) return 30000;
    if (m.includes('gpt-4-turbo')) return 30000;
    if (m.includes('gpt-4')) return 10000;
    if (m.includes('gpt-3.5')) return 60000;
    // Anthropic — typical Tier-1 limits
    if (m.includes('haiku')) return 50000;
    if (m.includes('sonnet')) return 40000;
    if (m.includes('opus')) return 20000;
    // Unknown — skip check
    return null;
  }

  /**
   * WP-13: Detect whether an ai_processing step's input is effectively empty
   * so we can short-circuit the LLM call and return a deterministic "no data"
   * response instead of risking hallucinated output.
   *
   * Treats as empty:
   *   - Missing / null / undefined input
   *   - Empty array
   *   - Array whose entries are all null/undefined/empty-string
   *   - Object with no keys
   *   - String that is empty or whitespace-only
   *
   * Returns a noDataPayload shaped to match common downstream expectations:
   *   - If step has output_schema defining a single html/text field → string
   *   - Otherwise → { message: "No data available." }
   */
  private detectEmptyAIProcessingInput(
    enrichedParams: any,
    step: any
  ): { isEmpty: boolean; reason: string; noDataPayload: any } {
    // Find the primary input the LLM will operate on. For ai_processing the
    // convention (per DSL) is step.input → resolved into enrichedParams.input,
    // but the resolver also stashes the raw variable under a derived key.
    const primaryInput = enrichedParams?.input

    // If primaryInput is missing but there are other resolved variables,
    // pick the first non-scalar value as the candidate (matches runtime behaviour).
    let candidate = primaryInput
    if (candidate === undefined || candidate === null) {
      for (const [k, v] of Object.entries(enrichedParams || {})) {
        if (k === 'input') continue
        if (v !== null && v !== undefined && typeof v !== 'function') {
          candidate = v
          break
        }
      }
    }

    const isEmpty = (() => {
      if (candidate === null || candidate === undefined) return true
      if (Array.isArray(candidate)) {
        if (candidate.length === 0) return true
        // All entries empty-ish
        return candidate.every(
          v =>
            v === null ||
            v === undefined ||
            (typeof v === 'string' && v.trim() === '') ||
            (typeof v === 'object' && Object.keys(v).length === 0)
        )
      }
      if (typeof candidate === 'string') return candidate.trim() === ''
      if (typeof candidate === 'object') return Object.keys(candidate).length === 0
      return false
    })()

    if (!isEmpty) {
      return { isEmpty: false, reason: '', noDataPayload: null }
    }

    // Build a no-data payload shaped to the step's output_schema (if any)
    const outputSchema = step?.config?.output_schema || step?.output_schema
    const NO_DATA_MESSAGE = 'No data available.'
    let noDataPayload: any = { message: NO_DATA_MESSAGE }
    if (outputSchema?.properties) {
      noDataPayload = {}
      for (const [fieldName, fieldDef] of Object.entries(outputSchema.properties) as any[]) {
        const t = fieldDef?.type
        if (t === 'string') {
          // HTML table / body fields → wrap in a minimal HTML fragment so
          // downstream email/notify steps deliver something sensible.
          if (/html|body|table/i.test(fieldName)) {
            noDataPayload[fieldName] = `<p>${NO_DATA_MESSAGE}</p>`
          } else {
            noDataPayload[fieldName] = NO_DATA_MESSAGE
          }
        } else if (t === 'array') {
          noDataPayload[fieldName] = []
        } else if (t === 'number') {
          noDataPayload[fieldName] = 0
        } else if (t === 'boolean') {
          noDataPayload[fieldName] = false
        } else {
          noDataPayload[fieldName] = null
        }
      }
    }

    const reason = Array.isArray(candidate)
      ? `input is empty/empty-entry array (length=${candidate.length})`
      : candidate === null || candidate === undefined
        ? 'input is null/undefined'
        : typeof candidate === 'string'
          ? 'input is empty/whitespace string'
          : 'input is empty object'

    return { isEmpty: true, reason, noDataPayload }
  }

  /**
   * Clean summary output by removing meta-commentary and narrative
   * Same logic as SummarizeHandler to ensure consistency across orchestrated and fallback paths
   * @private
   */
  private cleanSummaryOutput(output: string): string {
    let cleaned = output;

    // Remove leading meta-commentary patterns (from start of text)
    const leadingPatterns = [
      /^I will (now )?analyze[^\n]*(\n\n|\n)/i,
      /^I will (now )?summarize[^\n]*(\n\n|\n)/i,
      /^Let me (now )?analyze[^\n]*(\n\n|\n)/i,
      /^Let me (now )?summarize[^\n]*(\n\n|\n)/i,
      /^Now,? I will send[^\n]*(\n\n|\n)/i,
      /^I will (now )?send[^\n]*(\n\n|\n)/i,
      /^Executing[^\n]*(\n\n|\n)/i,
      /^Processing[^\n]*(\n\n|\n)/i,
    ];

    for (const pattern of leadingPatterns) {
      cleaned = cleaned.replace(pattern, '');
    }

    // Remove trailing meta-commentary patterns (from end of text)
    const sections = cleaned.split(/\n\n+/);
    const cleanedSections = sections.filter(section => {
      const lower = section.toLowerCase().trim();
      // Remove sections that are purely narrative about sending
      if (lower.startsWith('now,') && lower.includes('send')) return false;
      if (lower.startsWith('i will') && lower.includes('send')) return false;
      if (lower.startsWith('let me send')) return false;
      if (lower.startsWith('### sending')) return false;
      if (lower.startsWith('---') && lower.includes('send')) return false;
      return true;
    });

    cleaned = cleanedSections.join('\n\n');
    cleaned = cleaned.trim();

    // If the cleaning removed too much (less than 50 chars), return original
    if (cleaned.length < 50) {
      logger.warn({ cleanedLength: cleaned.length, originalLength: output.length }, 'Cleaned summary too short - using original');
      return output;
    }

    logger.debug({ cleanedLength: cleaned.length, originalLength: output.length }, 'Cleaned summary output');
    return cleaned;
  }

  /**
   * Runtime safety check: Detect if ai_processing step input contains file data
   * If so, it should use deterministic extraction instead of sending binary data to LLM
   */
  private shouldUseDeterministicExtraction(
    step: WorkflowStep,
    params: any,
    context: ExecutionContext
  ): boolean {
    // Only check ai_processing steps
    if (step.type !== 'ai_processing') {
      return false;
    }

    // Check if step has an input field (like deterministic_extraction would)
    const inputField = (step as any).input || (step as any).config?.input;
    if (!inputField) {
      return false;
    }

    // Try to resolve the input variable
    let inputData: any;
    try {
      if (typeof inputField === 'string' && inputField.includes('{{')) {
        // Variable reference like "{{attachment_data}}"
        inputData = context.resolveVariable(inputField);
      } else {
        // Direct value or from params
        inputData = params.input || params[inputField];
      }
    } catch (err) {
      logger.debug({ stepId: step.id, inputField, err }, 'Could not resolve input for file detection');
      return false;
    }

    if (!inputData) {
      return false;
    }

    // Check if input looks like file data (has data + mimeType fields)
    const isFileData =
      typeof inputData === 'object' &&
      inputData !== null &&
      (inputData.data || inputData.content) &&  // Has binary/base64 data
      (inputData.mimeType || inputData.mime_type || inputData.contentType); // Has MIME type

    if (isFileData) {
      // WP-14 refinement: Distinguish between binary file data (needs OCR/parsing)
      // and already-extracted text content (LLM can read directly).
      //
      // Route to deterministic extraction ONLY when `content` is actual base64
      // binary data. If `content` is plain readable text (regardless of source
      // MIME type), the upstream step already extracted it and the LLM should
      // process it directly.
      //
      // Heuristic for "already text":
      //   - MIME type starts with text/ or is JSON/XML/RTF
      //   - OR `export_format` is text/plain (Google Drive read_file convention)
      //   - OR `content` is a string but NOT base64-shaped (contains spaces,
      //     punctuation, or printable chars that don't fit base64 alphabet)
      const mime = (inputData.mimeType || inputData.mime_type || inputData.contentType || '').toLowerCase();
      const content = inputData.content ?? inputData.data;
      const looksLikeBase64 =
        typeof content === 'string' &&
        content.length > 100 &&
        /^[A-Za-z0-9+/=\s]+$/.test(content) &&
        !/\s{2,}/.test(content.slice(0, 200));
      const isAlreadyTextContent =
        mime.startsWith('text/') ||
        mime === 'application/json' ||
        mime === 'application/xml' ||
        mime === 'application/rtf' ||
        (typeof inputData.content === 'string' && inputData.export_format === 'text/plain') ||
        (typeof content === 'string' && !looksLikeBase64);

      if (isAlreadyTextContent) {
        logger.info({
          stepId: step.id,
          mimeType: mime,
          exportFormat: inputData.export_format,
          looksLikeBase64,
        }, '[WP-14] Input has file-like shape but content is already text — skipping deterministic extraction, using AI processing');
        return false;
      }

      logger.info({
        stepId: step.id,
        mimeType: inputData.mimeType || inputData.mime_type || inputData.contentType,
        hasFilename: !!(inputData.filename || inputData.fileName)
      }, '🔒 RUNTIME SAFETY: Detected file input in ai_processing step - will use deterministic extraction');
      return true;
    }

    return false;
  }

  /**
   * Execute deterministic extraction step
   * Extracts text from document (FREE via OCR), then uses LLM to extract structured fields
   */
  private async executeDeterministicExtraction(
    step: DeterministicExtractionStep,
    params: any,
    context: ExecutionContext
  ): Promise<any> {
    logger.info({ stepId: step.id, documentType: step.document_type }, 'Executing deterministic extraction step');

    // Resolve input data - should contain document content
    const inputData = params.input || context.resolveVariable?.(step.input);

    if (!inputData) {
      throw new ExecutionError(
        `Deterministic extraction step ${step.id} has no input data`,
        'MISSING_INPUT',
        step.id
      );
    }

    // Extract document content, mime type, and context fields
    let content: string;
    let mimeType: string;
    let inputContext: Record<string, any> = {};

    // Log input data structure for debugging
    logger.info({
      stepId: step.id,
      inputDataKeys: typeof inputData === 'object' && inputData !== null ? Object.keys(inputData).slice(0, 20) : typeof inputData,
      hasParentData: typeof inputData === 'object' && inputData !== null && '_parentData' in inputData,
      hasContent: typeof inputData === 'object' && inputData !== null && 'content' in inputData,
      filename: typeof inputData === 'object' && inputData !== null ? inputData.filename : undefined,
    }, 'Deterministic extraction input data structure');

    if (typeof inputData === 'string') {
      // Assume base64 PDF content
      content = inputData;
      mimeType = 'application/pdf';
    } else if (inputData.content && inputData.mimeType) {
      // Structured input with content and mimeType
      content = inputData.content;
      mimeType = inputData.mimeType;

      // Extract context fields (e.g., email subject, attachment filename, parent data)
      // Spread _parentData first, then override with specific fields
      inputContext = {
        ...(inputData._parentData || {}),
        filename: inputData.filename,
        attachment_filename: inputData.filename,
        subject: inputData.subject || inputData._parentData?.subject,
        email_subject: inputData._parentData?.subject || inputData.subject,
      };
    } else if (inputData.base64 || inputData.data) {
      // Alternative field names for base64 content
      content = inputData.base64 || inputData.data;
      mimeType = inputData.mimeType || inputData.mime_type || 'application/pdf';

      // Extract context fields
      inputContext = {
        ...(inputData._parentData || {}),
        filename: inputData.filename,
        attachment_filename: inputData.filename,
        subject: inputData.subject || inputData._parentData?.subject,
        email_subject: inputData._parentData?.subject || inputData.subject,
      };
    } else if (Array.isArray(inputData) && inputData.length > 0) {
      // Array of items - process first item (or could be modified to process all)
      const firstItem = inputData[0];
      content = firstItem.content || firstItem.base64 || firstItem.data;
      mimeType = firstItem.mimeType || firstItem.mime_type || 'application/pdf';

      // Extract context fields
      inputContext = {
        ...(firstItem._parentData || {}),
        filename: firstItem.filename,
        attachment_filename: firstItem.filename,
        subject: firstItem.subject || firstItem._parentData?.subject,
        email_subject: firstItem._parentData?.subject || firstItem.subject,
      };
    } else {
      throw new ExecutionError(
        `Deterministic extraction step ${step.id}: Cannot extract document content from input`,
        'INVALID_INPUT_FORMAT',
        step.id
      );
    }

    // Filter out undefined/null values from context
    inputContext = Object.fromEntries(
      Object.entries(inputContext).filter(([_, value]) => value !== undefined && value !== null && value !== '')
    );

    logger.info({
      stepId: step.id,
      hasInputContext: Object.keys(inputContext).length > 0,
      contextKeys: Object.keys(inputContext),
      contextSample: Object.keys(inputContext).slice(0, 5).reduce((acc, key) => {
        acc[key] = typeof inputContext[key] === 'string' && inputContext[key].length > 50
          ? inputContext[key].substring(0, 50) + '...'
          : inputContext[key];
        return acc;
      }, {} as Record<string, any>),
    }, 'Extraction input context extracted');

    // Build output schema from step definition (preserving type for flexible output)
    const outputSchema = step.output_schema ? {
      type: step.output_schema.type || 'object',
      fields: step.output_schema.fields?.map(f => ({
        name: f.name,
        type: f.type,
        required: f.required,
        description: f.description,
      })),
      items: step.output_schema.items ? {
        fields: step.output_schema.items.fields.map(f => ({
          name: f.name,
          type: f.type,
          required: f.required,
          description: f.description,
        }))
      } : undefined,
      description: step.output_schema.description,
    } : undefined;

    // Create extractor and run text extraction (FREE - OCR only, no LLM)
    const ocrEnabled = step.ocr_fallback !== false;
    const extractor = new DeterministicExtractor(ocrEnabled);

    const result = await extractor.extract({
      content,
      mimeType,
      filename: inputContext.filename,
      inputContext, // Pass context fields (email subject, filename, etc.) for field extraction
      config: {
        documentType: step.document_type || 'auto',
        outputSchema: outputSchema ? { fields: outputSchema.fields || outputSchema.items?.fields || [] } : undefined,
        ocrFallback: ocrEnabled,
      }
    });

    logger.info({
      stepId: step.id,
      confidence: result.confidence,
      outputType: outputSchema?.type || 'object',
      hasRawText: !!result.rawText,
      extractionMethod: result.metadata?.extractionMethod,
    }, 'Deterministic extraction complete');

    // CRITICAL: NEVER use LLM for file extraction
    // Always use deterministic extraction results (PDF parser + AWS Textract)
    // Even if confidence is low, return what was found - NO LLM FALLBACK
    logger.info({
      stepId: step.id,
      confidence: result.confidence,
      fieldsExtracted: result.metadata?.fieldsExtracted,
      method: result.metadata?.extractionMethod,
      success: result.success,
    }, 'Using deterministic extraction result (NO LLM fallback for file data)');

    return {
      data: result.data,
      confidence: result.confidence,
      needsLlmFallback: false,
      metadata: {
        ...result.metadata,
        llmTokensUsed: 0, // No LLM ever used for file extraction!
        outputType: outputSchema?.type || 'object',
        extractionMethod: result.metadata?.extractionMethod,
      },
    };
  }

  /**
   * Extract structured data from document text using LLM
   * Supports flexible output formats based on user intent:
   * - object: Single record per document (default)
   * - array: Multiple items per document (e.g., line items from receipt)
   * - string: Summary or unstructured text output
   */
  private async extractFieldsWithLLM(
    stepId: string,
    outputSchema: {
      type?: 'object' | 'array' | 'string';
      fields?: Array<{ name: string; type: string; required?: boolean; description?: string }>;
      items?: { fields: Array<{ name: string; type: string; required?: boolean; description?: string }> };
      description?: string;
    } | undefined,
    rawText: string,
    instruction: string | undefined,
    context: ExecutionContext,
    inputContext?: Record<string, any>
  ): Promise<{ data: any; confidence: number; tokensUsed: number }> {
    const outputType = outputSchema?.type || 'object';
    const fields = outputType === 'array' ? outputSchema?.items?.fields : outputSchema?.fields;

    // Truncate raw text if too long
    const truncatedText = rawText.length > 8000
      ? rawText.substring(0, 8000) + '... [truncated]'
      : rawText;

    // Build prompt based on output type
    const prompt = this.buildExtractionPrompt(outputType, fields, outputSchema?.description, instruction, truncatedText, inputContext);

    try {
      const result = await runAgentKit(
        context.userId,
        {
          ...context.agent,
          plugins_required: [], // No tools needed for extraction
        },
        prompt,
        {},
        context.sessionId,
        context.executionId  // Pass execution_id for BI token tracking
      );

      if (result.success && result.response) {
        const parsed = this.parseLLMExtractionResponse(result.response, outputType, fields);
        const confidence = this.calculateExtractionConfidence(parsed, outputType, fields);

        logger.info({
          stepId,
          outputType,
          confidence,
          tokensUsed: result.tokensUsed?.total || 0,
        }, 'LLM field extraction complete');

        return {
          data: parsed,
          confidence,
          tokensUsed: result.tokensUsed?.total || 0,
        };
      }

      logger.warn({ stepId }, 'LLM extraction returned no response');
      return { data: outputType === 'array' ? [] : outputType === 'string' ? '' : {}, confidence: 0, tokensUsed: 0 };
    } catch (error: any) {
      logger.error({ err: error, stepId }, 'LLM field extraction failed');
      return { data: outputType === 'array' ? [] : outputType === 'string' ? '' : {}, confidence: 0, tokensUsed: 0 };
    }
  }

  /**
   * Build extraction prompt based on output type
   */
  private buildExtractionPrompt(
    outputType: 'object' | 'array' | 'string',
    fields: Array<{ name: string; type: string; required?: boolean; description?: string }> | undefined,
    schemaDescription: string | undefined,
    instruction: string | undefined,
    documentText: string,
    inputContext?: Record<string, any>
  ): string {
    const baseInstruction = instruction || schemaDescription || 'Extract the requested information from this document.';

    // Build context section if available
    let contextSection = '';
    if (inputContext && Object.keys(inputContext).length > 0) {
      const contextFields = Object.entries(inputContext)
        .filter(([_, value]) => value !== undefined && value !== null && value !== '')
        .map(([key, value]) => `- ${key}: ${JSON.stringify(value)}`)
        .join('\n');

      if (contextFields) {
        contextSection = `\nContext:\n${contextFields}\n`;
      }
    }

    if (outputType === 'string') {
      return `${baseInstruction}
${contextSection}
Document text:
${documentText}

Respond with your answer as plain text.`;
    }

    if (!fields || fields.length === 0) {
      return `${baseInstruction}
${contextSection}
Document text:
${documentText}

Respond with a JSON ${outputType === 'array' ? 'array' : 'object'} containing the extracted information.`;
    }

    const fieldDescriptions = fields.map(f =>
      `- ${f.name} (${f.type}${f.required ? ', required' : ''}): ${f.description || 'No description'}`
    ).join('\n');

    if (outputType === 'array') {
      // Build context instruction for array output
      let contextInstruction = '';
      if (inputContext && Object.keys(inputContext).length > 0) {
        const contextFieldNames = Object.keys(inputContext)
          .filter(key => fields.some(f => f.name === key))
          .join(', ');

        if (contextFieldNames) {
          contextInstruction = `\n\nIMPORTANT: For fields ${contextFieldNames}, use the SAME values from the context below for ALL items extracted from this document:`;
        }
      }

      return `${baseInstruction}

Fields to extract for EACH item:
${fieldDescriptions}${contextInstruction}
${contextSection}
Document text:
${documentText}

Respond with a JSON array where each element is an object with the fields above.${contextInstruction ? '\nRemember: Context fields should have the SAME value for ALL items in the array.' : ''}`;
    }

    // Default: object type
    return `${baseInstruction}

Fields to extract:
${fieldDescriptions}
${contextSection}
Document text:
${documentText}

Respond with a JSON object containing the extracted field values.`;
  }

  /**
   * Parse LLM extraction response based on expected output type
   */
  private parseLLMExtractionResponse(
    output: string,
    outputType: 'object' | 'array' | 'string',
    expectedFields?: Array<{ name: string; type: string }>
  ): any {
    // String type: return as-is (trimmed)
    if (outputType === 'string') {
      return output.trim();
    }

    try {
      if (outputType === 'array') {
        // Try to extract JSON array from the response using balanced-bracket extraction (D-B5 fix)
        const extracted = this.extractBalancedJSON(output, '[');
        if (extracted) {
          const parsed = JSON.parse(extracted);
          if (Array.isArray(parsed)) {
            // Apply type coercion to each item
            return parsed.map(item => this.coerceFieldTypes(item, expectedFields));
          }
        }
        return [];
      }

      // Object type (default)
      // Use balanced-brace extraction instead of greedy regex to handle
      // HTML/CSS content with { } inside JSON string values (D-B5 fix)
      const extracted = this.extractBalancedJSON(output, '{');
      if (extracted) {
        const parsed = JSON.parse(extracted);
        return this.coerceFieldTypes(parsed, expectedFields);
      }
    } catch (error: any) {
      logger.warn({ err: error, output: output?.slice(0, 500), outputType }, 'Failed to parse LLM extraction response as JSON');

      // Fallback for object type: try to extract values from text response
      if (outputType === 'object' && expectedFields) {
        const result: Record<string, any> = {};
        for (const field of expectedFields) {
          const pattern = new RegExp(`${field.name}[:\\s]+["']?([^"',\\n]+)["']?`, 'i');
          const match = output.match(pattern);
          result[field.name] = match ? match[1].trim() : null;
        }
        return result;
      }
    }

    return outputType === 'array' ? [] : {};
  }

  /**
   * Extract a balanced JSON object or array from text (D-B5 fix).
   *
   * The greedy regex /\{[\s\S]*\}/ fails when JSON string values contain { } chars
   * (e.g., HTML with CSS: <td style="font-family: Arial; {color: red}">).
   * This method uses a character-by-character scan that respects JSON string boundaries:
   * - Tracks nesting depth of { } or [ ]
   * - Ignores braces inside JSON strings (between unescaped quotes)
   * - Returns the first valid balanced JSON substring
   * - Falls back to greedy regex if balanced extraction fails
   */
  private extractBalancedJSON(text: string, openChar: '{' | '['): string | null {
    const closeChar = openChar === '{' ? '}' : ']';
    const startIdx = text.indexOf(openChar);
    if (startIdx === -1) return null;

    let depth = 0;
    let inString = false;
    let escape = false;

    for (let i = startIdx; i < text.length; i++) {
      const ch = text[i];

      if (escape) {
        escape = false;
        continue;
      }

      if (ch === '\\' && inString) {
        escape = true;
        continue;
      }

      if (ch === '"') {
        inString = !inString;
        continue;
      }

      if (inString) continue;

      if (ch === openChar) depth++;
      if (ch === closeChar) depth--;

      if (depth === 0) {
        const candidate = text.slice(startIdx, i + 1);
        try {
          JSON.parse(candidate); // Validate it's actual JSON
          return candidate;
        } catch {
          // Balanced but not valid JSON — try next occurrence
          const nextStart = text.indexOf(openChar, startIdx + 1);
          if (nextStart !== -1) {
            return this.extractBalancedJSON(text.slice(nextStart), openChar);
          }
          return null;
        }
      }
    }

    // Unbalanced — fall back to greedy regex as last resort
    const regex = openChar === '{' ? /\{[\s\S]*\}/ : /\[[\s\S]*\]/;
    const match = text.match(regex);
    return match ? match[0] : null;
  }

  /**
   * Apply type coercion to extracted fields
   */
  private coerceFieldTypes(
    data: Record<string, any>,
    expectedFields?: Array<{ name: string; type: string }>
  ): Record<string, any> {
    if (!expectedFields) return data;

    const result: Record<string, any> = {};
    for (const field of expectedFields) {
      if (field.name in data) {
        let value = data[field.name];

        // Type coercion based on field type
        if (field.type === 'number' && typeof value === 'string') {
          const parsed = parseFloat(value.replace(/[^0-9.-]/g, ''));
          value = isNaN(parsed) ? null : parsed;
        } else if (field.type === 'boolean' && typeof value === 'string') {
          value = ['true', 'yes', '1'].includes(value.toLowerCase());
        }

        result[field.name] = value;
      } else {
        result[field.name] = null;
      }
    }
    return result;
  }

  /**
   * Calculate confidence score based on extraction results
   */
  private calculateExtractionConfidence(
    data: any,
    outputType: 'object' | 'array' | 'string',
    expectedFields?: Array<{ name: string; type: string }>
  ): number {
    if (outputType === 'string') {
      return data && data.length > 0 ? 1.0 : 0;
    }

    if (outputType === 'array') {
      if (!Array.isArray(data) || data.length === 0) return 0;
      if (!expectedFields || expectedFields.length === 0) return 1.0;

      // Average confidence across all items
      const itemConfidences = data.map((item: Record<string, any>) => {
        const extractedCount = Object.values(item).filter(v => v !== null && v !== undefined).length;
        return expectedFields.length > 0 ? extractedCount / expectedFields.length : 1.0;
      });
      return itemConfidences.reduce((a: number, b: number) => a + b, 0) / itemConfidences.length;
    }

    // Object type
    if (!expectedFields || expectedFields.length === 0) return 1.0;
    const extractedCount = Object.values(data).filter(v => v !== null && v !== undefined).length;
    return expectedFields.length > 0 ? extractedCount / expectedFields.length : 1.0;
  }

  // ============================================================================
  // BATCH CALIBRATION HELPER METHODS
  // ============================================================================

  /**
   * Check if step should be skipped due to failed dependencies
   * Used in batch calibration mode to avoid cascading errors
   */
  private shouldSkipDueToDependencies(
    step: WorkflowStep,
    context: ExecutionContext
  ): boolean {
    const dependencies = step.dependencies || [];

    // Check if any dependency failed with non-recoverable error
    for (const depId of dependencies) {
      if (context.failedSteps.includes(depId)) {
        // Check if the failure was recoverable
        const failedOutput = context.getStepOutput(depId);
        if (!failedOutput || !(failedOutput.metadata as any).recoverable) {
          logger.debug({
            stepId: step.id,
            dependencyId: depId,
            reason: 'non_recoverable_dependency_failure'
          }, 'Step will be skipped due to failed dependency');
          return true; // Skip this step
        }
      }
    }

    return false;
  }

  /**
   * Determine if execution should continue after error (batch calibration mode)
   *
   * CONTINUE for:
   * - Parameter errors (e.g., "range not found") - other steps might have different errors
   * - Data shape mismatches - RepairEngine can fix these
   * - Data unavailable (empty results) - not a fatal error
   *
   * STOP for:
   * - Auth errors - no point continuing without API access
   * - Connection errors - API unavailable
   * - Logic errors with null data - downstream will cascade
   */
  private shouldContinueAfterError(
    classification: import('./shadow/types').FailureClassification
  ): boolean {
    const category = classification.category;
    const subType = classification.sub_type;

    // Diagnostic logging to help debug error classification
    console.log(`[BatchCalibration] Error classification: ${category}${subType ? ` (sub_type: ${subType})` : ''}`);

    // Always continue for parameter errors
    // (Other steps might have different parameter errors we want to catch)
    if (category === 'execution_error') {
      // Stop for auth errors specifically
      if (subType === 'auth') {
        console.log('[BatchCalibration] ❌ Stopping execution - auth error requires user intervention');
        return false;
      }
      // Continue for other execution errors (timeout, rate limit, parameter errors, etc.)
      console.log('[BatchCalibration] ✅ Continuing after execution error - collecting issues');
      return true;
    }

    // Continue for data shape mismatches (RepairEngine can help)
    if (category === 'data_shape_mismatch') {
      console.log('[BatchCalibration] ✅ Continuing after data shape mismatch - collecting issues');
      return true;
    }

    // Continue for data unavailable (empty results)
    if (category === 'data_unavailable') {
      console.log('[BatchCalibration] ✅ Continuing after data unavailable - collecting issues');
      return true;
    }

    // Stop for logic errors (null references, etc.)
    if (category === 'logic_error') {
      console.log('[BatchCalibration] ❌ Stopping execution - logic error may cause cascading failures');
      return false;
    }

    // Stop for capability mismatch (wrong plugin/action)
    if (category === 'capability_mismatch') {
      console.log('[BatchCalibration] ❌ Stopping execution - capability mismatch cannot be auto-fixed');
      return false;
    }

    // Stop for missing steps
    if (category === 'missing_step') {
      console.log('[BatchCalibration] ❌ Stopping execution - missing step breaks workflow');
      return false;
    }

    // Stop for invalid step order
    if (category === 'invalid_step_order') {
      console.log('[BatchCalibration] ❌ Stopping execution - invalid step order breaks dependencies');
      return false;
    }

    // Default: continue to be safe (collect as many issues as possible)
    // We can adjust this later based on real-world testing
    console.log('[BatchCalibration] ✅ Continuing after unknown error category - collecting issues (safe default)');
    return true;
  }

  /**
   * Calculate item count from step result for business intelligence
   *
   * Handles multiple output formats:
   * - Direct arrays: [item1, item2, ...] → count = length
   * - Nested arrays: {emails: [...], total: 20} → count = emails.length
   * - Count field: {count: 20, ...} → count = 20
   * - Single object: {id: 1, ...} → count = 1
   *
   * @private
   */
  private calculateItemCount(result: any): number | undefined {
    if (!result) {
      return undefined;
    }

    // Direct array
    if (Array.isArray(result)) {
      return result.length;
    }

    // Object with nested arrays or count fields
    if (typeof result === 'object') {
      // Look for nested array fields (e.g., {emails: [...], total_found: 20})
      const arrayFields = Object.entries(result).filter(
        ([key, value]) => Array.isArray(value) && (value as any[]).length > 0
      );

      if (arrayFields.length > 0) {
        // Use the first array field's length
        const [fieldName, arrayValue] = arrayFields[0];
        logger.debug({
          fieldName,
          count: (arrayValue as any[]).length,
        }, 'Calculated item count from nested array field');
        return (arrayValue as any[]).length;
      }

      // Look for explicit count/total fields
      const countFields = ['count', 'total', 'total_found', 'total_count', 'length'];
      for (const field of countFields) {
        if (typeof result[field] === 'number') {
          logger.debug({
            field,
            count: result[field],
          }, 'Calculated item count from count field');
          return result[field];
        }
      }

      // Single object result (not an array container)
      return 1;
    }

    // Primitive values
    return undefined;
  }

  /**
   * Collect execution metadata for calibration summaries from nested steps
   * (steps inside conditionals, loops, etc.)
   */
  private async collectExecutionMetadata(
    step: WorkflowStep,
    output: StepOutput,
    context: ExecutionContext
  ): Promise<void> {
    logger.debug({ stepId: step.id, stepType: step.type, success: output.metadata.success }, 'collectExecutionMetadata called');

    // Only collect if we're in batch calibration mode
    if (!context.batchCalibrationMode) {
      logger.debug({ batchCalibrationMode: context.batchCalibrationMode }, 'Skipping metadata collection - not in batch calibration mode');
      return;
    }

    // Only collect from successful action steps
    if (step.type !== 'action' || !output.metadata.success) {
      logger.debug({ stepType: step.type, success: output.metadata.success }, 'Skipping metadata collection - non-action or unsuccessful step');
      return;
    }

    // Get the execution summary collector from the pilot instance (if available)
    // Phase 6 — Tier 1 Fix #3: lives on context.scope (no more `as any` cast)
    const collector = context.scope.executionSummaryCollector;
    logger.debug({ collectorAvailable: !!collector }, 'Checked for execution summary collector');
    if (!collector) {
      logger.debug('No execution summary collector found on context');
      return;
    }

    const actionStep = step as ActionStep;
    const pluginName = actionStep.plugin;
    const actionName = actionStep.action;

    try {
      // Load plugin definition to get metadata
      const fs = await import('fs');
      const path = await import('path');
      const definitionsDir = path.join(process.cwd(), 'lib', 'plugins', 'definitions');
      const fileName = `${pluginName}-plugin-v2.json`;
      const filePath = path.join(definitionsDir, fileName);
      const fileContent = await fs.promises.readFile(filePath, 'utf-8');
      const pluginDef = JSON.parse(fileContent);
      const actionDef = pluginDef?.actions?.[actionName];

      if (!actionDef) {
        return;
      }

      // Extract count from output schema
      const itemCount = this.extractItemCount(output.data, actionDef.output_schema);

      // Record plugin operation with its capability (unified tracking)
      // This captures every plugin operation with its actual capability from the plugin definition
      logger.debug({ pluginName, actionName, itemCount }, 'Recording plugin operation');
      await collector.recordPluginOperation(pluginName, actionName, itemCount);

      // Track items processed for overall metrics
      if (itemCount > 0) {
        collector.recordItemsProcessed(itemCount);
      }
    } catch (error) {
      logger.warn({ err: error, pluginName, actionName }, 'Could not collect execution metadata');
    }
  }

  /**
   * Extract item count from output data using schema as a guide
   */
  private extractItemCount(data: any, schema: any): number {
    if (!data || !schema) return 0;
    if (Array.isArray(data)) return data.length;

    // Walk the schema to find count fields
    if (schema.properties) {
      for (const [fieldName, fieldSchema] of Object.entries(schema.properties)) {
        const field = fieldSchema as any;

        // Array field
        if (field.type === 'array' && data[fieldName]) {
          if (Array.isArray(data[fieldName])) {
            return data[fieldName].length;
          }
        }

        // Count field
        if (field.type === 'integer' && data[fieldName] !== undefined) {
          const desc = field.description?.toLowerCase() || '';
          if (desc.includes('count') || desc.includes('number of') || fieldName.includes('count')) {
            return data[fieldName];
          }
        }
      }
    }

    return typeof data === 'object' ? 1 : 0;
  }
}
