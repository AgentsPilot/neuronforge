// lib/repositories/AgentRepository.ts
// Repository for managing agent persistence and status transitions

import { SupabaseClient } from '@supabase/supabase-js';
import { supabaseServer as defaultSupabase } from '@/lib/supabaseServer';
import { createLogger, Logger } from '@/lib/logger';
import type {
  Agent,
  AgentStatus,
  CalibrationGateStatus,
  CreateAgentInput,
  UpdateAgentInput,
  UpdateAgentDetailsInput,
  AgentRepositoryResult,
} from './types';
import { STATUS_TRANSITIONS } from './types';

/**
 * Lean agent projection for the surfaces that report where a TAGGED agent
 * stands — see `findStateByTag`.
 */
export interface TaggedAgentState {
  id: string;
  status: AgentStatus;
  agent_config: Record<string, unknown> | null;
  /**
   * When the scheduled runner last CLAIMED this agent. Not `updated_at`, which
   * every edit touches, so a channel that has never run would report having run
   * the moment its owner renamed it. Null means it genuinely has not run.
   *
   * Declared here because the shared `Agent` interface does not carry it,
   * though the column is real — `install.ts` reads it through a cast three
   * times over.
   */
  last_run: string | null;
}

/**
 * Lean projection of an installed Business OS automation agent, for the
 * operator plan-refresh script (cross-user). Carries exactly what the refresh
 * needs to map a row to its OWN catalogue entry and write it back user-scoped.
 */
export interface InstalledAutomationAgentRow {
  id: string;
  user_id: string;
  tags: string[] | null;
  agent_config: Record<string, unknown> | null;
}

/** Lean agent projection for admin operator pickers (cross-user). */
export interface AdminAgentListItem {
  id: string;
  agent_name: string | null;
  user_id: string;
  calibration_status: string | null;
  is_calibrated: boolean | null;
  production_ready: boolean | null;
  status: string | null;
  updated_at: string | null;
}

export class AgentRepository {
  private supabase: SupabaseClient;
  private logger: Logger;

  constructor(supabaseClient?: SupabaseClient) {
    this.supabase = supabaseClient || defaultSupabase;
    this.logger = createLogger({ service: 'AgentRepository' });
  }

  // ============ Query Operations ============

  /**
   * Find an agent by ID (excludes deleted)
   */
  async findById(id: string, userId: string): Promise<AgentRepositoryResult<Agent>> {
    try {
      const { data, error } = await this.supabase
        .from('agents')
        .select('*')
        .eq('id', id)
        .eq('user_id', userId)
        .neq('status', 'deleted')
        .single();

      if (error) throw error;
      return { data, error: null };
    } catch (error) {
      return { data: null, error: error as Error };
    }
  }

  /**
   * Find all agents for a user (excludes deleted and inactive by default)
   * @param userId - The user ID
   * @param options.status - Filter by specific status (overrides includeInactive)
   * @param options.includeInactive - Include inactive agents (default: false)
   * @param options.limit - Limit number of results
   * @param options.offset - Offset for pagination
   */
  async findAllByUser(
    userId: string,
    options?: { status?: AgentStatus; includeInactive?: boolean; limit?: number; offset?: number }
  ): Promise<AgentRepositoryResult<Agent[]>> {
    try {
      let query = this.supabase
        .from('agents')
        .select('*')
        .eq('user_id', userId)
        .neq('status', 'deleted')
        .order('created_at', { ascending: false });

      // If specific status is requested, use that
      if (options?.status) {
        query = query.eq('status', options.status);
      } else if (!options?.includeInactive) {
        // By default, exclude inactive agents unless includeInactive is true
        query = query.neq('status', 'inactive');
      }

      if (options?.limit) {
        query = query.limit(options.limit);
      }
      if (options?.offset) {
        query = query.range(options.offset, options.offset + (options.limit || 10) - 1);
      }

      const { data, error } = await query;
      if (error) throw error;

      // Fetch execution counts for all agents
      if (data && data.length > 0) {
        const agentIds = data.map(agent => agent.id);
        const { data: execCounts } = await this.supabase
          .from('agent_executions')
          .select('agent_id')
          .in('agent_id', agentIds);

        // Count executions per agent
        const countMap = new Map<string, number>();
        if (execCounts) {
          execCounts.forEach((exec: any) => {
            const count = countMap.get(exec.agent_id) || 0;
            countMap.set(exec.agent_id, count + 1);
          });
        }

        // Add total_runs to each agent
        const agentsWithRuns = data.map(agent => ({
          ...agent,
          total_runs: countMap.get(agent.id) || 0
        }));

        return { data: agentsWithRuns, error: null };
      }

      return { data: data || [], error: null };
    } catch (error) {
      return { data: null, error: error as Error };
    }
  }

  /**
   * ADMIN-ONLY: list agents across ALL users for admin operator surfaces (e.g.
   * the calibration test trigger). Intentionally NOT scoped by `user_id` — this
   * bypasses the per-user rule BY DESIGN and must only be called behind an
   * `AdminAccessService` gate. Relies on the service-role client (the repository
   * default). Returns a lean projection for a picker (not full agents).
   */
  async findAllForAdmin(
    options?: { search?: string; limit?: number }
  ): Promise<AgentRepositoryResult<AdminAgentListItem[]>> {
    try {
      let query = this.supabase
        .from('agents')
        .select('id, agent_name, user_id, calibration_status, is_calibrated, production_ready, status, updated_at')
        .neq('status', 'deleted')
        .order('updated_at', { ascending: false });

      const search = options?.search?.trim();
      if (search) {
        // Match on name, agent id, or owner id (admin disambiguation).
        query = query.or(`agent_name.ilike.%${search}%,id.ilike.%${search}%,user_id.ilike.%${search}%`);
      }
      query = query.limit(options?.limit ?? 100);

      const { data, error } = await query;
      if (error) throw error;
      return { data: (data as AdminAgentListItem[]) || [], error: null };
    } catch (error) {
      this.logger.error({ err: error }, 'findAllForAdmin failed');
      return { data: null, error: error as Error };
    }
  }

  /**
   * OPERATOR-ONLY, ⟨unscoped-by-design⟩: every live agent carrying a tag, across
   * ALL users unless `userId` narrows it to one.
   *
   * For `scripts/refresh-installed-agent-plans.ts` only (Learning Loop Phase A,
   * slice 3, workplan §2.5): an installed automation keeps its own copy of its
   * plan in `pilot_steps`, and a corrected plan reaches it only when that
   * owner next opens the agents list. The script finds every install that is
   * behind. It runs from an operator shell holding the service key; no route,
   * page or product path may call this. Each row carries its `user_id` so
   * every write that follows stays user-scoped (`updatePilotSteps`, `update`).
   *
   * Paged, because PostgREST silently caps a single read: a short page ends it.
   */
  async findLiveByTagForOperator(
    tag: string,
    options?: { userId?: string }
  ): Promise<AgentRepositoryResult<InstalledAutomationAgentRow[]>> {
    const PAGE = 1000;
    const rows: InstalledAutomationAgentRow[] = [];

    try {
      for (let from = 0; ; from += PAGE) {
        let query = this.supabase
          .from('agents')
          .select('id, user_id, tags, agent_config')
          .contains('tags', [tag])
          .is('deleted_at', null)
          .neq('status', 'deleted');

        if (options?.userId) query = query.eq('user_id', options.userId);

        // eslint-disable-next-line no-await-in-loop -- pages are read in order on purpose
        const { data, error } = await query
          .order('created_at', { ascending: true })
          .order('id', { ascending: true })
          .range(from, from + PAGE - 1);

        if (error) throw error;
        const page = (data ?? []) as InstalledAutomationAgentRow[];
        rows.push(...page);
        if (page.length < PAGE) break;
      }

      return { data: rows, error: null };
    } catch (error) {
      this.logger.error({ err: error, tag }, 'findLiveByTagForOperator failed');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Find inactive (paused) agents for a user (for admin/recovery purposes)
   */
  /**
   * Every live agent of this business carrying a tag.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * Tags are how the platform finds agents it created itself rather than ones
   * the owner wrote: the mailbox channel is found by `inbox-enquiries`, and a
   * Business OS automation by `business-os-automation`. Both had been reaching
   * past this repository to ask, which is the direct-Supabase-in-a-service
   * pattern CLAUDE.md rule 1 exists to stop.
   *
   * `deleted_at` is excluded here rather than left to the caller. A removed
   * automation that still answers "are you installed?" would refuse to
   * reinstall, and the owner would have no way to get it back.
   * ───────────────────────────────────────────────────────────────────────────
   */
  /**
   * Every agent this owner has put on a schedule.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * SELECTED BY THE SCHEDULING CONTRACT, NOT BY A TAG.
   *
   * `mode = 'scheduled'` is what the platform scheduler itself selects on, so
   * this answers exactly "which of my agents does the platform run on a
   * clock" — the question the agents list exists to answer.
   *
   * It replaced a tag read, which showed only the agents adopted from an
   * insight and left the mailbox channel invisible: an agent by every measure,
   * scheduled and running, absent from the one screen that says what is
   * working. A tag names a FAMILY; the contract names the behaviour.
   *
   * Paused agents are included deliberately. "Nothing is running" and "six
   * things are paused" are different states and the list has to tell them
   * apart; the scheduler is what filters on `status`.
   * ───────────────────────────────────────────────────────────────────────────
   */
  async findScheduled(userId: string): Promise<AgentRepositoryResult<Agent[]>> {
    try {
      const { data, error } = await this.supabase
        .from('agents')
        .select('*')
        .eq('user_id', userId)
        .eq('mode', 'scheduled')
        .is('deleted_at', null)
        .order('created_at', { ascending: true });

      if (error) throw error;
      return { data: data || [], error: null };
    } catch (error) {
      return { data: null, error: error as Error };
    }
  }

  async findByTag(userId: string, tag: string): Promise<AgentRepositoryResult<Agent[]>> {
    try {
      const { data, error } = await this.supabase
        .from('agents')
        .select('*')
        .eq('user_id', userId)
        .contains('tags', [tag])
        .is('deleted_at', null)
        .order('created_at', { ascending: true });

      if (error) throw error;
      return { data: data || [], error: null };
    } catch (error) {
      return { data: null, error: error as Error };
    }
  }

  /**
   * The same agents as `findByTag`, with only the four columns a surface needs
   * to say where each one stands.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * WHY A SECOND TAG READ RATHER THAN NARROWING `findByTag`.
   *
   * `findByTag` cannot narrow: `install.ts` hands its whole `Agent` back to its
   * own callers. And `*` is expensive HERE specifically — a mailbox channel
   * agent carries its ~11 KB plan in BOTH `workflow_steps` and `pilot_steps`,
   * so `inboxChannelStatus` was fetching ~22 KB per mailbox to read four small
   * fields, on four surfaces, every dashboard load.
   *
   * Same shape as `getLeadAutosendEnabled` beside `getInvoiceSettings`, and
   * `findByUserAndPlugins` beside `findAllByUser`: a caller that needs a few
   * fields should not pay for the rest.
   *
   * `tags` is deliberately NOT selected. The read this replaced carried it and
   * nothing ever looked at it.
   *
   * No logging, matching `findByTag`. The caller logs every failed read with
   * the owner it was reading for, so a log here would duplicate it without
   * adding context.
   * ───────────────────────────────────────────────────────────────────────────
   */
  async findStateByTag(
    userId: string,
    tag: string
  ): Promise<AgentRepositoryResult<TaggedAgentState[]>> {
    try {
      const { data, error } = await this.supabase
        .from('agents')
        .select('id, status, agent_config, last_run')
        .eq('user_id', userId)
        .contains('tags', [tag])
        .is('deleted_at', null)
        /* Oldest first, like `findByTag`: a surface that keeps the FIRST of a
           duplicated provider keeps the one the owner has been living with. */
        .order('created_at', { ascending: true });

      if (error) throw error;
      return { data: (data ?? []) as TaggedAgentState[], error: null };
    } catch (error) {
      return { data: null, error: error as Error };
    }
  }

  async findInactive(userId: string): Promise<AgentRepositoryResult<Agent[]>> {
    try {
      const { data, error } = await this.supabase
        .from('agents')
        .select('*')
        .eq('user_id', userId)
        .eq('status', 'inactive')
        .order('updated_at', { ascending: false });

      if (error) throw error;
      return { data: data || [], error: null };
    } catch (error) {
      return { data: null, error: error as Error };
    }
  }

  /**
   * Find deleted agents (for recovery/admin purposes)
   */
  async findDeleted(userId: string): Promise<AgentRepositoryResult<Agent[]>> {
    try {
      const { data, error } = await this.supabase
        .from('agents')
        .select('*')
        .eq('user_id', userId)
        .eq('status', 'deleted')
        .order('deleted_at', { ascending: false });

      if (error) throw error;
      return { data: data || [], error: null };
    } catch (error) {
      return { data: null, error: error as Error };
    }
  }

  /**
   * Does this user have a live agent carrying `tag`?
   *
   * For the callers that identify an agent by TAG rather than by id — a channel
   * whose connection is the agent itself, so a renamed agent must stay findable.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * RETURNS `{ data, error }`, NOT a bare boolean, and the distinction is the
   * point of the method.
   *
   * `false` would collapse "no such agent" into "the question could not be
   * asked", and the caller most in need of this is one that treats not-knowing
   * as not-having. Keeping them apart is what lets a test assert that a failed
   * read still produces the right answer, rather than asserting on a `false`
   * that could have come from either.
   *
   * `deleted_at IS NULL` rather than `status != 'deleted'`: both columns exist
   * and the two filters are not equivalent — a soft-deleted row is what this
   * must exclude.
   * ───────────────────────────────────────────────────────────────────────────
   */
  async existsWithTag(userId: string, tag: string): Promise<AgentRepositoryResult<boolean>> {
    try {
      const { count, error } = await this.supabase
        .from('agents')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId)
        .contains('tags', [tag])
        .is('deleted_at', null);

      if (error) throw error;
      return { data: (count ?? 0) > 0, error: null };
    } catch (error) {
      return { data: null, error: error as Error };
    }
  }

  /**
   * Check if agent exists and belongs to user (excludes deleted)
   */
  async exists(id: string, userId: string): Promise<boolean> {
    const { data } = await this.supabase
      .from('agents')
      .select('id')
      .eq('id', id)
      .eq('user_id', userId)
      .neq('status', 'deleted')
      .single();

    return !!data;
  }

  // ============ CRUD Operations ============

  /**
   * Create a new agent.
   *
   * `created_at` and `updated_at` are stamped here so all callers get
   * correct timestamps regardless of any column-level DB defaults — and so
   * the two values match exactly on creation (the DB default would compute
   * them at insert time but could yield slightly different timestamps
   * across columns under load). This mirrors the explicit `updated_at`
   * stamping already done by `update()`, `updateStatus()`, etc.
   */
  async create(input: CreateAgentInput): Promise<AgentRepositoryResult<Agent>> {
    const methodLogger = this.logger.child({ method: 'create', userId: input.user_id });
    const startTime = Date.now();

    try {
      methodLogger.debug({ agentName: input.agent_name }, 'Creating agent');

      const now = new Date().toISOString();
      const { data, error } = await this.supabase
        .from('agents')
        .insert({
          ...input,
          status: input.status || 'draft',
          created_at: now,
          updated_at: now,
        })
        .select()
        .single();

      if (error) throw error;

      const duration = Date.now() - startTime;
      methodLogger.info({ agentId: data.id, duration }, 'Agent created');

      return { data, error: null };
    } catch (error) {
      const duration = Date.now() - startTime;
      methodLogger.error({ err: error, duration }, 'Failed to create agent');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Update an agent (does not change status - use status methods for that)
   */
  async update(
    id: string,
    userId: string,
    input: UpdateAgentInput
  ): Promise<AgentRepositoryResult<Agent>> {
    try {
      const { data, error } = await this.supabase
        .from('agents')
        .update({
          ...input,
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)
        .eq('user_id', userId)
        .neq('status', 'deleted')
        .select()
        .single();

      if (error) throw error;
      return { data, error: null };
    } catch (error) {
      return { data: null, error: error as Error };
    }
  }

  /**
   * Record the user's response to the post-creation calibration prompt.
   *
   * Distinct from calibration OUTCOME (is_calibrated / calibration_history):
   * this captures whether the user accepted or declined when offered calibration
   * right after creation. The decided-at timestamp is stamped server-side.
   *
   * Also seeds the calibration GATE (Phase 2): accepting starts a background run
   * ('running'); declining defers it ('skipped'). Both leave the agent gated
   * until a clean pass.
   */
  async recordCalibrationPromptDecision(
    id: string,
    userId: string,
    decision: 'accepted' | 'declined'
  ): Promise<AgentRepositoryResult<Agent>> {
    try {
      const { data, error } = await this.supabase
        .from('agents')
        .update({
          calibration_prompt_decision: decision,
          calibration_prompt_decided_at: new Date().toISOString(),
          calibration_status: decision === 'accepted' ? 'running' : 'skipped',
        })
        .eq('id', id)
        .eq('user_id', userId)
        .select()
        .single();

      if (error) throw error;
      return { data, error: null };
    } catch (error) {
      return { data: null, error: error as Error };
    }
  }

  /**
   * Set the post-creation calibration GATE status (Phase 2).
   *
   * Used by the background calibration run to record its outcome
   * ('passed' / 'failed'), and anywhere the gate state must be updated.
   * User-scoped; does not touch the prompt-decision columns.
   */
  async setCalibrationStatus(
    id: string,
    userId: string,
    status: CalibrationGateStatus
  ): Promise<AgentRepositoryResult<Agent>> {
    try {
      const { data, error } = await this.supabase
        .from('agents')
        .update({ calibration_status: status })
        .eq('id', id)
        .eq('user_id', userId)
        .select()
        .single();

      if (error) throw error;
      return { data, error: null };
    } catch (error) {
      return { data: null, error: error as Error };
    }
  }

  /**
   * Replace an agent's compiled workflow steps (`pilot_steps`). User-scoped.
   *
   * Used by the calibration in-place field-fidelity corrector (Item 7), which
   * deterministically rewrites a stored workflow's wrong field name to the
   * plugin's real one during calibration. Kept on the repository layer so the
   * service-role write stays owner-scoped (mandatory `.eq('user_id', userId)`).
   */
  async updatePilotSteps(
    id: string,
    userId: string,
    pilotSteps: unknown
  ): Promise<AgentRepositoryResult<Agent>> {
    try {
      const { data, error } = await this.supabase
        .from('agents')
        .update({ pilot_steps: pilotSteps, updated_at: new Date().toISOString() })
        .eq('id', id)
        .eq('user_id', userId)
        .select()
        .single();

      if (error) throw error;
      return { data, error: null };
    } catch (error) {
      return { data: null, error: error as Error };
    }
  }

  /**
   * Mark an agent production-ready after a passing calibration. User-scoped.
   *
   * Sets `is_calibrated` + `production_ready` and (optionally) records the
   * workflow hash and the last successful calibration id. Columns are only
   * written when supplied, preserving the prior "omit when undefined" behaviour.
   */
  async setProductionReady(
    id: string,
    userId: string,
    input: { workflowHash?: string; lastSuccessfulCalibrationId?: string | null }
  ): Promise<AgentRepositoryResult<Agent>> {
    try {
      const update: Record<string, unknown> = {
        is_calibrated: true,
        production_ready: true,
        updated_at: new Date().toISOString(),
      };
      if (input.workflowHash !== undefined) update.workflow_hash = input.workflowHash;
      if (input.lastSuccessfulCalibrationId !== undefined) {
        update.last_successful_calibration_id = input.lastSuccessfulCalibrationId;
      }

      const { data, error } = await this.supabase
        .from('agents')
        .update(update)
        .eq('id', id)
        .eq('user_id', userId)
        .select()
        .single();

      if (error) throw error;
      return { data, error: null };
    } catch (error) {
      return { data: null, error: error as Error };
    }
  }

  // ============ Status Management ============

  /**
   * Update agent status with validation
   */
  async updateStatus(
    id: string,
    userId: string,
    newStatus: AgentStatus,
    reason?: string
  ): Promise<AgentRepositoryResult<Agent>> {
    const methodLogger = this.logger.child({ method: 'updateStatus', agentId: id, userId });

    try {
      // Get current agent to validate transition
      const { data: current, error: fetchError } = await this.findById(id, userId);
      if (fetchError) throw fetchError;
      if (!current) throw new Error('Agent not found');

      methodLogger.debug({ currentStatus: current.status, newStatus }, 'Validating status transition');

      // Validate status transition
      const allowedTransitions = STATUS_TRANSITIONS[current.status];
      if (!allowedTransitions.includes(newStatus)) {
        const errorMsg = `Invalid status transition: ${current.status} → ${newStatus}. ` +
          `Allowed transitions from '${current.status}': ${allowedTransitions.join(', ') || 'none'}`;
        methodLogger.warn({ currentStatus: current.status, newStatus }, errorMsg);
        throw new Error(errorMsg);
      }

      const updateData: Record<string, unknown> = {
        status: newStatus,
        updated_at: new Date().toISOString(),
      };

      // Add deactivation reason when pausing
      if (newStatus === 'inactive' && reason) {
        updateData.deactivation_reason = reason;
      }

      // Clear deactivation reason when reactivating
      if (newStatus === 'active') {
        updateData.deactivation_reason = null;
      }

      const { data, error } = await this.supabase
        .from('agents')
        .update(updateData)
        .eq('id', id)
        .eq('user_id', userId)
        .select()
        .single();

      if (error) throw error;

      methodLogger.info({ previousStatus: current.status, newStatus }, 'Agent status updated');

      return { data, error: null };
    } catch (error) {
      methodLogger.error({ err: error, newStatus }, 'Failed to update agent status');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Activate an agent (draft → active, or inactive → active)
   */
  async activate(id: string, userId: string): Promise<AgentRepositoryResult<Agent>> {
    return this.updateStatus(id, userId, 'active');
  }

  /**
   * Pause/deactivate an agent (active → inactive)
   */
  async pause(id: string, userId: string, reason?: string): Promise<AgentRepositoryResult<Agent>> {
    return this.updateStatus(id, userId, 'inactive', reason);
  }

  /**
   * Get current status of an agent
   */
  async getStatus(id: string, userId: string): Promise<AgentRepositoryResult<AgentStatus>> {
    const { data, error } = await this.findById(id, userId);
    if (error) return { data: null, error };
    if (!data) return { data: null, error: new Error('Agent not found') };
    return { data: data.status, error: null };
  }

  // ============ Delete Operations ============

  /**
   * Soft delete - marks agent as deleted but keeps data for potential recovery
   */
  async softDelete(id: string, userId: string): Promise<AgentRepositoryResult<boolean>> {
    const methodLogger = this.logger.child({ method: 'softDelete', agentId: id, userId });

    try {
      methodLogger.debug('Soft deleting agent');

      const { error } = await this.supabase
        .from('agents')
        .update({
          deleted_at: new Date().toISOString(),
          status: 'deleted',
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)
        .eq('user_id', userId)
        .neq('status', 'deleted');

      if (error) throw error;

      methodLogger.info('Agent soft deleted');
      return { data: true, error: null };
    } catch (error) {
      methodLogger.error({ err: error }, 'Failed to soft delete agent');
      return { data: false, error: error as Error };
    }
  }

  /**
   * Hard delete - permanently removes agent from database
   * Use with caution - this cannot be undone
   */
  async hardDelete(id: string, userId: string): Promise<AgentRepositoryResult<boolean>> {
    const methodLogger = this.logger.child({ method: 'hardDelete', agentId: id, userId });

    try {
      methodLogger.warn('Hard deleting agent - this cannot be undone');

      const { error } = await this.supabase
        .from('agents')
        .delete()
        .eq('id', id)
        .eq('user_id', userId);

      if (error) throw error;

      methodLogger.info('Agent permanently deleted');
      return { data: true, error: null };
    } catch (error) {
      methodLogger.error({ err: error }, 'Failed to hard delete agent');
      return { data: false, error: error as Error };
    }
  }

  /**
   * Restore a deleted agent
   */
  async restore(id: string, userId: string): Promise<AgentRepositoryResult<Agent>> {
    const methodLogger = this.logger.child({ method: 'restore', agentId: id, userId });

    try {
      methodLogger.debug('Restoring deleted agent');

      const { data, error } = await this.supabase
        .from('agents')
        .update({
          deleted_at: null,
          status: 'draft', // Restore to draft status for safety
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)
        .eq('user_id', userId)
        .eq('status', 'deleted')
        .select()
        .single();

      if (error) throw error;

      methodLogger.info('Agent restored to draft status');
      return { data, error: null };
    } catch (error) {
      methodLogger.error({ err: error }, 'Failed to restore agent');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Permanently delete all deleted agents older than specified days
   * Useful for cleanup jobs
   */
  async purgeDeleted(userId: string, olderThanDays: number = 30): Promise<AgentRepositoryResult<number>> {
    try {
      const cutoffDate = new Date();
      cutoffDate.setDate(cutoffDate.getDate() - olderThanDays);

      const { data, error } = await this.supabase
        .from('agents')
        .delete()
        .eq('user_id', userId)
        .eq('status', 'deleted')
        .lt('deleted_at', cutoffDate.toISOString())
        .select('id');

      if (error) throw error;
      return { data: data?.length || 0, error: null };
    } catch (error) {
      return { data: 0, error: error as Error };
    }
  }

  // ============ Additional Operations ============

  /**
   * Duplicate an agent with "(Copy)" suffix and draft status
   */
  async duplicate(agentId: string, userId: string): Promise<AgentRepositoryResult<Agent>> {
    const methodLogger = this.logger.child({ method: 'duplicate', agentId, userId });
    const startTime = Date.now();

    try {
      methodLogger.debug('Duplicating agent');

      // First fetch the original agent
      const { data: original, error: fetchError } = await this.findById(agentId, userId);
      if (fetchError) throw fetchError;
      if (!original) throw new Error('Agent not found');

      // Create a copy with modified name and draft status
      const { data, error } = await this.supabase
        .from('agents')
        .insert({
          user_id: userId,
          agent_name: `${original.agent_name} (Copy)`,
          description: original.description,
          config: original.config,
          schedule_cron: original.schedule_cron,
          timezone: original.timezone,
          status: 'draft',
        })
        .select()
        .single();

      if (error) throw error;

      const duration = Date.now() - startTime;
      methodLogger.info({ newAgentId: data.id, originalName: original.agent_name, duration }, 'Agent duplicated');

      return { data, error: null };
    } catch (error) {
      const duration = Date.now() - startTime;
      methodLogger.error({ err: error, duration }, 'Failed to duplicate agent');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Update agent details (name, description, schedule, mode, timezone)
   */
  async updateDetails(
    id: string,
    userId: string,
    input: UpdateAgentDetailsInput
  ): Promise<AgentRepositoryResult<Agent>> {
    const methodLogger = this.logger.child({ method: 'updateDetails', agentId: id, userId });

    try {
      methodLogger.debug({ fields: Object.keys(input) }, 'Updating agent details');

      const { data, error } = await this.supabase
        .from('agents')
        .update({
          ...input,
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)
        .eq('user_id', userId)
        .neq('status', 'deleted')
        .select()
        .single();

      if (error) throw error;

      methodLogger.info({ updatedFields: Object.keys(input) }, 'Agent details updated');

      return { data, error: null };
    } catch (error) {
      methodLogger.error({ err: error }, 'Failed to update agent details');
      return { data: null, error: error as Error };
    }
  }
}

// Export singleton instance for convenience
export const agentRepository = new AgentRepository();