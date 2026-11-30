// lib/repositories/ExecutionRepository.ts
// Repository for managing agent executions and token usage

import { SupabaseClient } from '@supabase/supabase-js';
import { createLogger, Logger } from '@/lib/logger';
import type {
  Execution,
  CreateExecutionInput,
  ExecutionStatusRecord,
  TokenUsage,
  AgentRepositoryResult,
} from './types';

/** The columns a status poll needs. Kept narrow: the poll runs every 10 s. */
const STATUS_COLUMNS =
  'id, agent_id, execution_type, status, progress, scheduled_at, started_at, completed_at, error_message, execution_duration_ms, retry_count';

export class ExecutionRepository {
  private supabase: SupabaseClient;
  private logger: Logger;

  /**
   * The client is required (RLS slice 2c-1, SA R-8). The old default was the
   * browser client, which on the server runs as `anon`: every server caller
   * must say whose rights it reads with (the caller's cookie client, or the
   * service role where that is intended and documented).
   */
  constructor(supabaseClient: SupabaseClient) {
    this.supabase = supabaseClient;
    this.logger = createLogger({ service: 'ExecutionRepository' });
  }

  /**
   * Find all executions for an agent
   * By default, excludes calibration runs (run_mode = 'calibration')
   */
  async findByAgentId(
    agentId: string,
    options?: { limit?: number; offset?: number; orderBy?: 'started_at' | 'completed_at'; ascending?: boolean; includeCalibration?: boolean }
  ): Promise<AgentRepositoryResult<Execution[]>> {
    const methodLogger = this.logger.child({ method: 'findByAgentId', agentId });
    const startTime = Date.now();

    try {
      let query = this.supabase
        .from('agent_executions')
        .select('*')
        .eq('agent_id', agentId)
        .order(options?.orderBy || 'started_at', { ascending: options?.ascending ?? false });

      // Exclude calibration runs by default (only show production runs)
      if (!options?.includeCalibration) {
        query = query.neq('run_mode', 'calibration');
      }

      if (options?.limit) {
        query = query.limit(options.limit);
      }
      if (options?.offset) {
        query = query.range(options.offset, options.offset + (options.limit || 10) - 1);
      }

      const { data, error } = await query;
      if (error) throw error;

      const duration = Date.now() - startTime;
      methodLogger.debug({ count: data?.length || 0, duration }, 'Fetched executions');

      return { data: data || [], error: null };
    } catch (error) {
      const duration = Date.now() - startTime;
      methodLogger.error({ err: error, duration }, 'Failed to fetch executions');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Find a single execution by ID
   */
  async findById(id: string): Promise<AgentRepositoryResult<Execution>> {
    try {
      const { data, error } = await this.supabase
        .from('agent_executions')
        .select('*')
        .eq('id', id)
        .single();

      if (error) throw error;
      return { data, error: null };
    } catch (error) {
      return { data: null, error: error as Error };
    }
  }

  /**
   * Count executions for an agent
   */
  async countByAgentId(agentId: string): Promise<AgentRepositoryResult<number>> {
    try {
      const { count, error } = await this.supabase
        .from('agent_executions')
        .select('*', { count: 'exact', head: true })
        .eq('agent_id', agentId);

      if (error) throw error;
      return { data: count || 0, error: null };
    } catch (error) {
      return { data: 0, error: error as Error };
    }
  }

  /**
   * Batch fetch token usage for multiple executions
   */
  async getTokenUsageByExecutionIds(executionIds: string[]): Promise<AgentRepositoryResult<TokenUsage[]>> {
    const methodLogger = this.logger.child({ method: 'getTokenUsageByExecutionIds' });
    const startTime = Date.now();

    try {
      if (executionIds.length === 0) {
        return { data: [], error: null };
      }

      methodLogger.debug({ executionCount: executionIds.length }, 'Fetching token usage');

      const { data, error } = await this.supabase
        .from('token_usage')
        .select('id, execution_id, input_tokens, output_tokens, activity_type')
        .in('execution_id', executionIds);

      if (error) throw error;

      const duration = Date.now() - startTime;
      methodLogger.debug({ recordCount: data?.length || 0, executionCount: executionIds.length, duration }, 'Token usage fetched');

      return { data: data || [], error: null };
    } catch (error) {
      const duration = Date.now() - startTime;
      methodLogger.error({ err: error, executionCount: executionIds.length, duration }, 'Failed to fetch token usage');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Get token usage grouped by execution ID
   * Returns a Map for easy lookup
   */
  async getTokenUsageMapByExecutionIds(executionIds: string[]): Promise<AgentRepositoryResult<Map<string, TokenUsage[]>>> {
    const { data, error } = await this.getTokenUsageByExecutionIds(executionIds);

    if (error || !data) {
      return { data: null, error };
    }

    const tokenMap = new Map<string, TokenUsage[]>();
    data.forEach(record => {
      if (!tokenMap.has(record.execution_id)) {
        tokenMap.set(record.execution_id, []);
      }
      tokenMap.get(record.execution_id)!.push(record);
    });

    return { data: tokenMap, error: null };
  }

  /**
   * Get recent executions for an agent with status filter
   */
  async findRecentByAgentId(
    agentId: string,
    options?: { limit?: number; status?: Execution['status'] }
  ): Promise<AgentRepositoryResult<Execution[]>> {
    try {
      let query = this.supabase
        .from('agent_executions')
        .select('*')
        .eq('agent_id', agentId)
        .order('started_at', { ascending: false });

      if (options?.status) {
        query = query.eq('status', options.status);
      }

      if (options?.limit) {
        query = query.limit(options.limit);
      }

      const { data, error } = await query;
      if (error) throw error;
      return { data: data || [], error: null };
    } catch (error) {
      return { data: null, error: error as Error };
    }
  }

  /**
   * Update execution logs with additional metadata
   * Used to update token usage, execution metadata, and other fields after execution completes
   */
  async updateLogs(executionId: string, logs: Partial<Execution>): Promise<AgentRepositoryResult<Execution>> {
    const methodLogger = this.logger.child({ method: 'updateLogs', executionId });
    const startTime = Date.now();

    try {
      methodLogger.debug({ logs }, 'Updating execution logs');

      const { data, error } = await this.supabase
        .from('agent_executions')
        .update(logs)
        .eq('id', executionId)
        .select()
        .single();

      if (error) throw error;

      const duration = Date.now() - startTime;
      methodLogger.debug({ duration }, 'Execution logs updated successfully');

      return { data, error: null };
    } catch (error) {
      const duration = Date.now() - startTime;
      methodLogger.error({ err: error, duration }, 'Failed to update execution logs');
      return { data: null, error: error as Error };
    }
  }

  /*
   * PROD-1c F8-3. The three methods below were removed in `eb223116` while
   * `app/api/run-agent/route.ts` still called them. They are restored here
   * with a `user_id` scope the originals did not have (CLAUDE.md rule 4). The
   * route's guard `runAgentBoundary.guard.test.ts` (B-7) pins that every
   * method the route calls exists on this class.
   */

  /**
   * Create an execution record owned by `input.user_id`.
   * An empty `user_id` is refused before any query: the row must have an owner.
   */
  async create(input: CreateExecutionInput): Promise<AgentRepositoryResult<Execution>> {
    const methodLogger = this.logger.child({
      method: 'create',
      agentId: input.agent_id,
      userId: input.user_id,
      executionType: input.execution_type,
    });
    const startTime = Date.now();

    if (!input.user_id) {
      methodLogger.warn('Refused an execution record with no user_id');
      return { data: null, error: new Error('user_id is required') };
    }

    try {
      const { data, error } = await this.supabase
        .from('agent_executions')
        .insert({
          agent_id: input.agent_id,
          user_id: input.user_id,
          execution_type: input.execution_type,
          status: input.status,
          scheduled_at: input.scheduled_at,
          started_at: input.started_at,
          completed_at: input.completed_at,
          execution_duration_ms: input.execution_duration_ms,
          error_message: input.error_message ?? null,
          logs: input.logs ?? null,
          cron_expression: input.cron_expression ?? null,
          progress: input.progress ?? 0,
        })
        .select('*')
        .single();

      if (error) throw error;

      methodLogger.info({ executionId: data.id, duration: Date.now() - startTime }, 'Execution record created');
      return { data, error: null };
    } catch (error) {
      methodLogger.error({ err: error, duration: Date.now() - startTime }, 'Failed to create execution record');
      return { data: null, error: error as Error };
    }
  }

  /**
   * The caller's pending or running executions of one agent.
   */
  async findRunningByAgentId(agentId: string, userId: string): Promise<AgentRepositoryResult<Execution[]>> {
    const methodLogger = this.logger.child({ method: 'findRunningByAgentId', agentId, userId });

    try {
      const { data, error } = await this.supabase
        .from('agent_executions')
        .select('*')
        .eq('agent_id', agentId)
        .eq('user_id', userId)
        .in('status', ['pending', 'running'])
        .limit(5);

      if (error) throw error;

      methodLogger.debug({ count: data?.length || 0 }, 'Found running executions');
      return { data: data || [], error: null };
    } catch (error) {
      methodLogger.error({ err: error }, 'Failed to find running executions');
      return { data: null, error: error as Error };
    }
  }

  /**
   * The caller's executions for a status poll: one by id, or the latest of one
   * agent. With neither id it returns nothing rather than listing every row the
   * client can see.
   */
  async findForStatusQuery(options: {
    userId: string;
    executionId?: string;
    agentId?: string;
    limit?: number;
  }): Promise<AgentRepositoryResult<ExecutionStatusRecord[]>> {
    const { userId, executionId, agentId, limit } = options;
    const methodLogger = this.logger.child({ method: 'findForStatusQuery', userId, executionId, agentId });

    if (!userId || (!executionId && !agentId)) {
      methodLogger.debug('No user or no id given, nothing to fetch');
      return { data: [], error: null };
    }

    try {
      let query = this.supabase
        .from('agent_executions')
        .select(STATUS_COLUMNS)
        .eq('user_id', userId)
        .order('created_at', { ascending: false });

      if (executionId) {
        query = query.eq('id', executionId);
      } else if (agentId) {
        query = query.eq('agent_id', agentId).limit(limit || 5);
      }

      const { data, error } = await query;
      if (error) throw error;

      methodLogger.debug({ count: data?.length || 0 }, 'Fetched execution status');
      return { data: (data || []) as ExecutionStatusRecord[], error: null };
    } catch (error) {
      methodLogger.error({ err: error }, 'Failed to fetch execution status');
      return { data: null, error: error as Error };
    }
  }
}
