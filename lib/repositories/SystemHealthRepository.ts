/**
 * The database ping behind the readiness probe `GET /api/health` (R7).
 *
 * One method, one query: a HEAD select of `config_key` on `ais_system_config`,
 * limited to one row and with no count. HEAD means PostgREST returns status
 * only, so no row and no value ever leaves the database; the answer is simply
 * "the database answered" or not.
 *
 * Service role on purpose (R7-SA2/SA3). The anon key was rejected: a policy
 * refusal would come back as an answer and the probe would "pass" on a
 * permission error. A dedicated `health_ping()` RPC was rejected too: a
 * migration for no gain.
 *
 * No `user_id` filter, and that is not an exception to CLAUDE.md rule 4 (the
 * `RateLimitRepository` precedent): no tenant row is read — the table holds
 * platform configuration — HEAD returns nothing, and no caller input reaches
 * the query.
 *
 * Never throws. PostgREST reports a failed request, including a failed or
 * aborted fetch, as a plain `{ message, code, … }` object rather than an
 * exception; it is turned into an `Error` here so callers get the standard
 * `{ data, error }` shape. Failures are logged at debug only: the route owns
 * the single error log (R7-SA9), so one outage is not logged twice.
 *
 * @module lib/repositories/SystemHealthRepository
 */

import type { SupabaseClient } from '@supabase/supabase-js';

import { createLogger, type Logger } from '@/lib/logger';
import { supabaseServer as defaultSupabase } from '@/lib/supabaseServer';
import type { AgentRepositoryResult as RepositoryResult } from './types';

/** A PostgREST error as returned in `{ error }`: a plain object, not an `Error`. */
interface PostgrestErrorLike {
  message?: string;
  code?: string;
}

/**
 * The PostgREST `code` (e.g. `42P01`, `PGRST301`, or the abort's code) is kept
 * so the route's one error log can tell the causes apart. It goes to the
 * server log only; the route's response bodies are constants.
 */
export type DatabasePingError = Error & { code?: string };

function toError(error: unknown): DatabasePingError {
  if (error instanceof Error) return error;
  const like = (error ?? {}) as PostgrestErrorLike;
  const converted: DatabasePingError = new Error(like.message || 'Database ping failed');
  converted.name = 'PostgrestError';
  if (like.code) converted.code = like.code;
  return converted;
}

export class SystemHealthRepository {
  private supabase: SupabaseClient;
  private logger: Logger;

  constructor(supabaseClient?: SupabaseClient) {
    this.supabase = supabaseClient || defaultSupabase;
    this.logger = createLogger({ service: 'SystemHealthRepository' });
  }

  /**
   * True when the database answered a trivial read. The caller owns the
   * deadline and passes its signal, so a timed-out ping stops the request,
   * not only the wait.
   */
  async pingDatabase(signal: AbortSignal): Promise<RepositoryResult<true>> {
    try {
      const { error } = await this.supabase
        .from('ais_system_config')
        .select('config_key', { head: true })
        .limit(1)
        .abortSignal(signal);

      if (error) {
        const err = toError(error);
        this.logger.debug({ err }, 'Database ping returned an error');
        return { data: null, error: err };
      }
      return { data: true, error: null };
    } catch (error) {
      const err = toError(error);
      this.logger.debug({ err }, 'Database ping threw');
      return { data: null, error: err };
    }
  }
}

// Singleton instance for convenience
export const systemHealthRepository = new SystemHealthRepository();
