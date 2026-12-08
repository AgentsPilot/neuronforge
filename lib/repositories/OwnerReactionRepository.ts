// lib/repositories/OwnerReactionRepository.ts
//
// The one selector and the one writer of `owner_insight_history`.
//
// ─────────────────────────────────────────────────────────────────────────────
// WHY THIS FILE EXISTS (learning loop Phase A, slice 1, requirement R-5 / F-6)
//
// The history had two readers that disagreed. `learn/attention.ts` read every
// row with no window and dropped snoozes; `InsightPrioritizer.loadOwnerHistory`
// read the newest 100 rows, ignored the query error and counted snoozes its own
// way. So the same owner had two different histories depending on which file
// asked, and a failed read in the prioritizer looked exactly like "she has
// never touched a card".
//
// Now this repository is the only `.from('owner_insight_history')` in product
// code (the A0 guard test, `learn/__tests__/oneReaderOfHistory.guard.test.ts`,
// fails on any other), and `learnAttention` is the only code that INTERPRETS
// what it returns. Selecting and interpreting are kept apart on purpose: the
// meaning of a snooze is decided once, in the interpreter, not in a query.
//
// `listActiveHides` is NOT here yet. It needs the `hidden_until` column, which
// arrives with M-2 in slice 6, and a method shipped ahead of its column would
// need a schema-ready flag (SA, SR-3).
//
// SERVER ONLY. Never import this from a 'use client' module (CLAUDE.md rule 1).
// ─────────────────────────────────────────────────────────────────────────────

import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseServer as defaultSupabase } from '@/lib/supabaseServer';
import { createLogger, type Logger } from '@/lib/logger';
import type {
  AgentRepositoryResult as RepositoryResult,
  LogInsightActionInput,
  OwnerReactionRow,
} from './types';

/**
 * Rows per page when reading a window.
 *
 * PostgREST caps a response at its `max-rows` setting (1000 on this project),
 * and it does so SILENTLY: a short page looks like the end of the data. A
 * window read in one request would therefore reintroduce the row limit R-5
 * removed, just at 1000 instead of 100. So the window is read in pages.
 */
const PAGE_SIZE = 1000;

/**
 * The most pages one window read will fetch.
 *
 * A guard against a runaway loop, not a sampling rule: 10,000 reactions in 90
 * days is far beyond any business on the platform. If it is ever reached the
 * read returns the NEWEST rows (the order is newest first) and says so at
 * `warn`, so the cut is visible rather than silent.
 */
const MAX_PAGES = 10;

export class OwnerReactionRepository {
  private supabase: SupabaseClient;
  private logger: Logger;

  constructor(supabaseClient?: SupabaseClient) {
    this.supabase = supabaseClient || defaultSupabase;
    this.logger = createLogger({ service: 'OwnerReactionRepository' });
  }

  // ============ Query Operations ============

  /**
   * Every history row for this owner created at or after `since`, newest first.
   *
   * The window is TIME, never a row count (A0-R5, 90 days per R-5; the caller
   * decides the date so the rule lives with the interpreter).
   *
   * Returns `{ data: null, error }` on any failed page. A partial read is not
   * returned as if it were whole: half a history would rank as "she ignored
   * the rest", which is the exact error A0-R3 forbids. The caller decides how
   * to log it (`learnAttention` logs at `error`), so this method does not, and
   * a failed read produces one log line, not two.
   */
  async listSince(userId: string, since: Date): Promise<RepositoryResult<OwnerReactionRow[]>> {
    try {
      const rows: OwnerReactionRow[] = [];

      for (let page = 0; page < MAX_PAGES; page++) {
        const from = page * PAGE_SIZE;
        const { data, error } = await this.supabase
          .from('owner_insight_history')
          .select('detector_id, action, created_at')
          .eq('user_id', userId) // mandatory: CLAUDE.md rule 4
          .gte('created_at', since.toISOString())
          .order('created_at', { ascending: false })
          /*
           * Tie-break on the primary key (SA code review). Offset paging needs
           * a TOTAL order: `created_at` defaults to the transaction time, so
           * rows written together share it, and without a unique second key
           * the database may order ties differently per request, so a row
           * straddling a page edge could be read twice or never.
           */
          .order('id', { ascending: false })
          .range(from, from + PAGE_SIZE - 1); // inclusive range: PAGE_SIZE rows

        if (error) throw error;

        const batch = (data ?? []) as OwnerReactionRow[];
        rows.push(...batch);

        if (batch.length < PAGE_SIZE) return { data: rows, error: null };
      }

      this.logger.warn(
        { method: 'listSince', userId, rows: rows.length, maxPages: MAX_PAGES },
        'Owner history window exceeded the page guard; using the newest rows only'
      );
      return { data: rows, error: null };
    } catch (error) {
      return { data: null, error: error as Error };
    }
  }

  // ============ Write Operations ============

  /**
   * Record what the owner did with one advisor card (A0-R9).
   *
   * The insert error is CHECKED. The code this replaces awaited the insert
   * inside a try/catch, but supabase-js does not throw on a database error: it
   * returns `{ error }`. So a rejected insert (a CHECK, a missing FK, RLS) was
   * dropped without a trace, and the learning signal simply had holes.
   *
   * Logged here exactly once, at `error`, with `{ err }`, and returned in the
   * result. Never throws: the caller's action (the owner's click) must not
   * depend on this write (SA, SR-4). The caller still awaits it, because an
   * un-awaited write can be dropped when the serverless function freezes after
   * the response, and this setup has no `waitUntil`.
   *
   * Built from an explicit allow-list, `user_id` from the caller's
   * authenticated context, never from a payload.
   */
  async logInsightAction(input: LogInsightActionInput): Promise<RepositoryResult<true>> {
    const methodLogger = this.logger.child({
      method: 'logInsightAction',
      userId: input.userId,
      insightId: input.insightId,
      action: input.action,
    });

    try {
      const { error } = await this.supabase.from('owner_insight_history').insert({
        insight_id: input.insightId,
        action: input.action,
        detector_id: input.detectorId,
        category: input.category,
        severity: input.severity,
        time_to_action_seconds: input.timeToActionSeconds,
        user_id: input.userId,
      });

      if (error) throw error;
      return { data: true, error: null };
    } catch (error) {
      methodLogger.error({ err: error }, 'Failed to record the owner action on an insight');
      return { data: null, error: error as Error };
    }
  }
}

// Singleton instance for convenience (service role; server-only callers).
export const ownerReactionRepository = new OwnerReactionRepository();
