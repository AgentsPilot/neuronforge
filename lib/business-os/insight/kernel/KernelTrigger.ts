/**
 * ⚠️ UNREACHABLE. DO NOT WIRE THIS TO ANYTHING.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * 411 lines whose only terminal path is a throw: `trigger()` ends at
 * "Kernel process is not implemented" for every one of the four processes.
 *
 * `InsightActionEnqueuer` replaced it and says so in its own header.
 * `AutomationManager` already enqueues instead — and until 2026-12-04 it also
 * carried an import, a private field and a `new KernelTrigger(supabase)` in its
 * constructor, all three of which were never used. Those are gone; this file is
 * now referenced by nothing but its barrel export and a handful of comments
 * explaining that it was replaced.
 *
 * KEPT RATHER THAN DELETED, deliberately, so the removal stays reversible and
 * the diff stays small. If you are reading this because you want to trigger a
 * process: the live path is
 * `lib/business-os/insight/automation/InsightActionEnqueuer.ts`, which queues
 * real work into `insight_actions` with dedupe, caps and quiet hours. Nothing
 * here sends anything.
 * ─────────────────────────────────────────────────────────────────────────────
 */
/**
 * Kernel Trigger
 *
 * Triggers existing kernel processes from insights.
 * Does NOT build a new executor - uses existing pilot infrastructure.
 *
 * @see docs/INSIGHT_SYSTEM_PLAN.md Section 5
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { createLogger } from '@/lib/logger';
import { TRIGGERABLE_PROCESSES, getProcessForDetector } from './TriggerableProcesses';
import type { Guardrail } from '../detectors/types';

const logger = createLogger({ module: 'KernelTrigger' });

// ===========================
// Types
// ===========================

export interface KernelTriggerRequest {
  /** Which kernel process to run */
  processId: string;

  /** User ID */
  userId: string;

  /** What triggered this */
  triggeredBy: 'insight' | 'automation' | 'user_command';

  /** Link back to triggering insight */
  insightId?: string;

  /** User-set or default parameters */
  parameters: Record<string, unknown>;

  /** Entity IDs to process */
  entityIds?: string[];
}

export interface KernelTriggerResult {
  /** Execution ID for tracking */
  executionId: string;

  /** Current status */
  status: 'queued' | 'running' | 'completed' | 'failed';

  /** Human-readable summary */
  summary?: string;

  /** Items processed */
  itemsProcessed?: number;

  /** Items that succeeded */
  itemsSucceeded?: number;

  /** Items that failed */
  itemsFailed?: number;

  /** Value impact (e.g., $680 collected) */
  valueImpact?: number;

  /** Error message if failed */
  error?: string;
}

export interface GuardrailCheckResult {
  passed: boolean;
  blockedReason?: string;
  blockedEntityIds?: string[];
}

// ===========================
// KernelTrigger
// ===========================

export class KernelTrigger {
  private supabase: SupabaseClient;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  /**
   * Trigger a kernel process
   */
  async trigger(request: KernelTriggerRequest): Promise<KernelTriggerResult> {
    const { processId, userId, triggeredBy, insightId, parameters, entityIds } = request;

    logger.info(
      { processId, userId, triggeredBy, insightId, entityCount: entityIds?.length },
      'Triggering kernel process'
    );

    // 1. Validate process exists
    const process = TRIGGERABLE_PROCESSES[processId];
    if (!process) {
      logger.warn({ processId }, 'Process not found');
      return {
        executionId: '',
        status: 'failed',
        error: `Process ${processId} not found`,
      };
    }

    // 2. Check guardrails
    const guardrailResult = await this.checkGuardrails(
      userId,
      process.guardrails,
      entityIds || []
    );

    if (!guardrailResult.passed) {
      logger.warn(
        { processId, userId, reason: guardrailResult.blockedReason },
        'Guardrail blocked execution'
      );
      return {
        executionId: '',
        status: 'failed',
        error: guardrailResult.blockedReason,
      };
    }

    // 3. Filter out blocked entities
    const allowedEntityIds = entityIds?.filter(
      (id) => !guardrailResult.blockedEntityIds?.includes(id)
    ) || [];

    if (entityIds && entityIds.length > 0 && allowedEntityIds.length === 0) {
      return {
        executionId: '',
        status: 'failed',
        error: 'All entities blocked by guardrails',
      };
    }

    // 4. Create execution record
    const executionId = crypto.randomUUID();

    const { error: insertError } = await this.supabase
      .from('kernel_executions')
      .insert({
        id: executionId,
        user_id: userId,
        process_id: processId,
        triggered_by: triggeredBy,
        insight_id: insightId,
        parameters,
        entity_ids: allowedEntityIds,
        status: 'queued',
        created_at: new Date().toISOString(),
      });

    if (insertError) {
      // Table might not exist yet - log but continue
      logger.warn({ err: insertError }, 'Failed to create execution record (table may not exist)');
    }

    // 5. Execute the process (in production, this would queue to a worker)
    // For now, we'll execute inline
    try {
      const result = await this.executeProcess(
        processId,
        userId,
        parameters,
        allowedEntityIds
      );

      // Update execution record
      await this.supabase
        .from('kernel_executions')
        .update({
          status: 'completed',
          items_processed: result.itemsProcessed,
          items_succeeded: result.itemsSucceeded,
          items_failed: result.itemsFailed,
          value_impact: result.valueImpact,
          summary: result.summary,
          completed_at: new Date().toISOString(),
        })
        .eq('id', executionId);

      // Log to action log for MyDaySection
      await this.logAction(userId, executionId, processId, triggeredBy, insightId, result);

      return {
        executionId,
        status: 'completed',
        ...result,
      };

    } catch (error) {
      logger.error({ err: error, processId, executionId }, 'Process execution failed');

      await this.supabase
        .from('kernel_executions')
        .update({
          status: 'failed',
          error: String(error),
          completed_at: new Date().toISOString(),
        })
        .eq('id', executionId);

      return {
        executionId,
        status: 'failed',
        error: String(error),
      };
    }
  }

  /**
   * Check all guardrails for an execution
   */
  private async checkGuardrails(
    userId: string,
    guardrails: Guardrail[],
    entityIds: string[]
  ): Promise<GuardrailCheckResult> {
    const blockedEntityIds: string[] = [];

    for (const guardrail of guardrails) {
      switch (guardrail.type) {
        case 'rate_limit': {
          const { entity, max, period_days, period_hours } = guardrail.config as {
            entity: string;
            max: number;
            period_days?: number;
            period_hours?: number;
          };

          const periodMs = (period_days || 0) * 24 * 60 * 60 * 1000 +
                          (period_hours || 0) * 60 * 60 * 1000;
          const cutoff = new Date(Date.now() - periodMs);

          // Check each entity
          for (const entityId of entityIds) {
            const { count } = await this.supabase
              .from('kernel_action_log')
              .select('id', { count: 'exact' })
              .eq('user_id', userId)
              .eq('entity_id', entityId)
              .gte('created_at', cutoff.toISOString());

            if ((count || 0) >= max) {
              blockedEntityIds.push(entityId);
            }
          }
          break;
        }

        case 'max_per_run': {
          const { max } = guardrail.config as { max: number };
          if (entityIds.length > max) {
            // Don't block, just truncate
            logger.info(
              { max, actual: entityIds.length },
              'Truncating entities to max per run'
            );
          }
          break;
        }

        case 'quiet_hours': {
          const { start_hour, end_hour } = guardrail.config as {
            start_hour: number;
            end_hour: number;
          };
          const now = new Date();
          const hour = now.getHours();

          if (hour >= start_hour || hour < end_hour) {
            return {
              passed: false,
              blockedReason: `Quiet hours (${start_hour}:00 - ${end_hour}:00)`,
            };
          }
          break;
        }

        case 'sanity_check': {
          // Re-fetch entity state before executing
          // This would be process-specific
          break;
        }
      }
    }

    return {
      passed: true,
      blockedEntityIds: blockedEntityIds.length > 0 ? blockedEntityIds : undefined,
    };
  }

  /**
   * Execute a process.
   *
   * ─────────────────────────────────────────────────────────────────────────
   * NOT IMPLEMENTED — AND IT MUST FAIL RATHER THAN PRETEND.
   *
   * This function used to return fabricated results. `chase_overdue_invoices`
   * reported `Sent N payment reminders`, invented a 70% success rate, and
   * computed `valueImpact = itemsSucceeded * 400 * 0.3` — an average invoice
   * value and a collection rate, both constants, neither measured. No email was
   * ever sent.
   *
   * Those numbers did not stay here. `trigger()` writes them to
   * `kernel_executions` and `logAction()` copies them into `kernel_action_log`,
   * which `AutonomousWorkFeed` and `ImpactProjector` render as the money this
   * product recovered for the user. The product was reporting invented revenue
   * from work it had not done.
   *
   * This is the same bug that started the Business OS chat rewrite: chat-v3's
   * `email.send` returned `success: true` without sending, and the chat told
   * users it had emailed people it never emailed. The rule established then
   * applies here: AN UNIMPLEMENTED ACTION FAILS LOUDLY. NEVER RETURN SUCCESS FOR
   * A NO-OP. `MutateExecutor` already enforces exactly this for the two catalog
   * actions that are declared but unwired.
   *
   * Throwing is safe and correct here: `trigger()` catches, marks the execution
   * `failed`, records the reason, and — importantly — does NOT call
   * `logAction()`, so nothing fabricated reaches the user's feed.
   *
   * The real actuator is BizQL: `ForEachExecutor` sends real email through
   * `lib/notifications/emailTransport.ts`, with `allowBulk`/`maxFanout` caps,
   * per-user daily quotas and DB-enforced idempotency. Wiring these processes to
   * it is Increment 2 of the automations plan. Until then this refuses.
   * ─────────────────────────────────────────────────────────────────────────
   */
  private async executeProcess(
    processId: string,
    _userId: string,
    _parameters: Record<string, unknown>,
    entityIds: string[]
  ): Promise<Omit<KernelTriggerResult, 'executionId' | 'status'>> {
    const process = TRIGGERABLE_PROCESSES[processId];

    logger.error(
      { processId, entityCount: entityIds.length },
      'Kernel process is not implemented; refusing rather than reporting fabricated work'
    );

    throw new Error(
      `'${process?.processName ?? processId}' is not implemented yet. ` +
        `Nothing was sent and nothing was changed. ` +
        `(This previously reported invented results — see the note above executeProcess.)`
    );
  }

  /**
   * Log action to kernel_action_log for MyDaySection feed
   */
  private async logAction(
    userId: string,
    executionId: string,
    processId: string,
    triggeredBy: string,
    insightId: string | undefined,
    result: Omit<KernelTriggerResult, 'executionId' | 'status'>
  ): Promise<void> {
    try {
      await this.supabase.from('kernel_action_log').insert({
        user_id: userId,
        execution_id: executionId,
        process_id: processId,
        triggered_by: triggeredBy,
        insight_id: insightId,
        summary: result.summary,
        items_processed: result.itemsProcessed,
        items_succeeded: result.itemsSucceeded,
        items_failed: result.itemsFailed,
        value_impact: result.valueImpact,
        created_at: new Date().toISOString(),
      });
    } catch (error) {
      // Table might not exist yet
      logger.warn({ err: error }, 'Failed to log action (table may not exist)');
    }
  }

  /**
   * Trigger a process from a detector ID
   */
  async triggerFromDetector(
    detectorId: string,
    userId: string,
    insightId: string,
    parameters: Record<string, unknown>,
    entityIds?: string[]
  ): Promise<KernelTriggerResult> {
    const process = getProcessForDetector(detectorId);

    if (!process) {
      return {
        executionId: '',
        status: 'failed',
        error: `No process mapped for detector ${detectorId}`,
      };
    }

    return this.trigger({
      processId: process.processId,
      userId,
      triggeredBy: 'insight',
      insightId,
      parameters,
      entityIds,
    });
  }
}
