// lib/repositories/AdvisorQuietStateRepository.ts
//
// The one reader and the one writer of `advisor_quiet_state` (Learning Loop
// Phase B, slice B-4, migration 20261152).
//
// ─────────────────────────────────────────────────────────────────────────────
// WHAT THE TABLE HOLDS (SA ruling SB-1)
//
// One row per owner and advisor recommendation type: whether cards of that
// type are quiet, until when, and from when the next run of dismissals counts.
// State on its own row, the event in the reaction store: a spell, an answer
// and an undo are audited, never written to `owner_insight_history`, so a
// quiet-state change can never count as a reaction (measure 3, SB-3).
//
// WHO CALLS WHAT
//
//   listForUser   only `insight/learn/attention.ts` (the one interpreter of
//                 quiet state too; one-reader guard rule 7)
//   startSpell    the advisor press (B-5), after `learnQuiet` counted the run
//   answer        the owner's answer to the question (B-5)
//   showAgain     the undo route (B-6)
//
// No delete method, on purpose: a whole-account Reset or Purge removes rows
// through the purge descriptor, and nothing else ever should.
//
// THE CALL SHAPES ARE PINNED (SA WR-1). An UPDATE with `.or()` and `.select()`
// fails with 42703 in production (`supabase-ops` section 7). So every update
// here is `.update(patch, { count: 'exact' })` with no `.or()` and no
// `.select()`, and the outcome is read from `count`.
//
// SERVICE ROLE, ON PURPOSE. The table has one owner SELECT policy and no write
// grant to `authenticated`, so writes must use the service role. Every query is
// still `.eq('user_id', userId)` (CLAUDE.md rule 4), and `userId` always comes
// from the authenticated session, never from a request body. The type a press
// or an answer acts on comes from the caller's own insight row, found first
// with `findById(insightId, userId)` (tenant-isolation-guard, workplan 3.5).
//
// SERVER ONLY. Never import this from a 'use client' module (CLAUDE.md rule 1).
// ─────────────────────────────────────────────────────────────────────────────

import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseServer as defaultSupabase } from '@/lib/supabaseServer';
import { createLogger, type Logger } from '@/lib/logger';
import type {
  AdvisorQuietAnswer,
  AdvisorQuietState,
  AdvisorQuietStateRow,
  AgentRepositoryResult as RepositoryResult,
} from './types';

/** What `listForUser` reads: the state and its dates, nothing else. */
const QUIET_STATE_COLUMNS = 'recommendation_type, state, hidden_until, run_from, insight_id, updated_at';

/**
 * The most rows one owner can have. Types are bounded by the detector catalog
 * plus the correlation patterns (about 60 today), so 1,000 is far above any
 * real owner and keeps the read inside PostgREST's page (rangeCap R2).
 */
const MAX_ROWS = 1000;

/** How long an unanswered or Not now spell lasts (OB-6: 30 days). */
export const QUIET_SPELL_DAYS = 30;

const DAY_MS = 86_400_000;

/** Postgres unique_violation: a row for this owner and type already exists. */
const UNIQUE_VIOLATION = '23505';

/** The states a spell can restart from once their date has passed. */
const DATED_QUIET_STATES: readonly AdvisorQuietState[] = ['quiet_not_now', 'quiet_unanswered'];

/** Every state Show again can end (anything but `shown`). */
const QUIET_STATES: readonly AdvisorQuietState[] = ['quiet_not_now', 'quiet_not_relevant', 'quiet_unanswered'];

export class AdvisorQuietStateRepository {
  private supabase: SupabaseClient;
  private logger: Logger;

  constructor(supabaseClient?: SupabaseClient) {
    // Intentionally the service role by default: the table grants no write to
    // `authenticated` (20261152), and every statement below is user-scoped.
    this.supabase = supabaseClient || defaultSupabase;
    this.logger = createLogger({ service: 'AdvisorQuietStateRepository' });
  }

  // ============ Query Operations ============

  /**
   * Every quiet-state row of this owner, one per type.
   *
   * Its only caller is `learn/attention.ts`, which decides what is quiet at a
   * given moment. This method gives no row a meaning. An error is returned,
   * never swallowed and never turned into "no rows": the caller fails open
   * (nothing hidden) and says so in its part.
   */
  async listForUser(userId: string): Promise<RepositoryResult<AdvisorQuietStateRow[]>> {
    try {
      const { data, error } = await this.supabase
        .from('advisor_quiet_state')
        .select(QUIET_STATE_COLUMNS)
        .eq('user_id', userId) // mandatory: CLAUDE.md rule 4
        .order('recommendation_type', { ascending: true })
        .limit(MAX_ROWS);

      if (error) throw error;
      return { data: (data ?? []) as AdvisorQuietStateRow[], error: null };
    } catch (error) {
      return { data: null, error: error as Error };
    }
  }

  // ============ Write Operations ============

  /**
   * Start a spell for one type: `quiet_unanswered` for 30 days.
   *
   * `runEndsAt` is the database `created_at` of the newest reaction counted in
   * the run (WR-2), as `learnQuiet` read it back, so the triggering press can
   * never count toward the next run whatever the app clock says. Passed
   * through as read, never re-serialised.
   *
   * INSERT FIRST (WR-1). Only on a unique violation is the existing row
   * updated, and only where it is NOT quiet now: first a `shown` row, then a
   * dated quiet row whose date has passed. A row that is quiet now (any
   * `quiet_not_relevant`, or a dated one still in its 30 days) is never
   * touched, so "asked once per spell" is a database fact, and two presses
   * racing each other start at most one spell: the loser's insert hits the
   * unique key and its updates match no row.
   *
   * `started` is true only when this call wrote the spell.
   */
  async startSpell(
    userId: string,
    recommendationType: string,
    insightId: string | null,
    runEndsAt: string,
    now: Date
  ): Promise<RepositoryResult<{ started: boolean }>> {
    const methodLogger = this.logger.child({ method: 'startSpell', userId, recommendationType });

    if (Number.isNaN(Date.parse(runEndsAt))) {
      const error = new Error('startSpell: runEndsAt is not a timestamp');
      methodLogger.error({ err: error }, 'Refused to start a quiet spell without a run end');
      return { data: null, error };
    }

    const nowIso = now.toISOString();
    const spell = {
      state: 'quiet_unanswered' as const,
      hidden_until: new Date(now.getTime() + QUIET_SPELL_DAYS * DAY_MS).toISOString(),
      run_from: runEndsAt,
      insight_id: insightId,
      updated_at: nowIso,
    };

    try {
      const inserted = await this.supabase
        .from('advisor_quiet_state')
        .insert({ user_id: userId, recommendation_type: recommendationType, ...spell });

      if (!inserted.error) {
        methodLogger.info({ hiddenUntil: spell.hidden_until }, 'Quiet spell started');
        return { data: { started: true }, error: null };
      }
      if (inserted.error.code !== UNIQUE_VIOLATION) throw inserted.error;

      // A row exists. Restart it only when it is not quiet now.
      const fromShown = await this.supabase
        .from('advisor_quiet_state')
        .update(spell, { count: 'exact' })
        .eq('user_id', userId) // mandatory: CLAUDE.md rule 4
        .eq('recommendation_type', recommendationType)
        .eq('state', 'shown');

      if (fromShown.error) throw fromShown.error;
      if (fromShown.count === 1) {
        methodLogger.info({ hiddenUntil: spell.hidden_until, from: 'shown' }, 'Quiet spell started');
        return { data: { started: true }, error: null };
      }

      const fromLapsed = await this.supabase
        .from('advisor_quiet_state')
        .update(spell, { count: 'exact' })
        .eq('user_id', userId) // mandatory: CLAUDE.md rule 4
        .eq('recommendation_type', recommendationType)
        .in('state', [...DATED_QUIET_STATES])
        .lt('hidden_until', nowIso);

      if (fromLapsed.error) throw fromLapsed.error;
      const started = fromLapsed.count === 1;
      methodLogger.info(
        started ? { hiddenUntil: spell.hidden_until, from: 'lapsed' } : { reason: 'quiet_now' },
        started ? 'Quiet spell started' : 'Quiet spell not started: the type is quiet now'
      );
      return { data: { started }, error: null };
    } catch (error) {
      methodLogger.error({ err: error }, 'Failed to start a quiet spell');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Record the owner's answer to an open question.
   *
   * Only a `quiet_unanswered` row still inside its date changes: `not_now`
   * becomes `quiet_not_now` and keeps its date; `not_relevant` becomes
   * `quiet_not_relevant` with no date (until the owner brings it back).
   * `answered` is false when there was no open question: never asked, already
   * answered, or the 30 days ran out.
   */
  async answer(
    userId: string,
    recommendationType: string,
    answer: AdvisorQuietAnswer,
    now: Date
  ): Promise<RepositoryResult<{ answered: boolean }>> {
    const methodLogger = this.logger.child({ method: 'answer', userId, recommendationType, answer });
    const nowIso = now.toISOString();
    const patch =
      answer === 'not_relevant'
        ? { state: 'quiet_not_relevant' as const, hidden_until: null, updated_at: nowIso }
        : { state: 'quiet_not_now' as const, updated_at: nowIso };

    try {
      const { error, count } = await this.supabase
        .from('advisor_quiet_state')
        .update(patch, { count: 'exact' })
        .eq('user_id', userId) // mandatory: CLAUDE.md rule 4
        .eq('recommendation_type', recommendationType)
        .eq('state', 'quiet_unanswered')
        .gt('hidden_until', nowIso);

      if (error) throw error;
      const answered = count === 1;
      methodLogger.info({ answered }, answered ? 'Quiet question answered' : 'No open quiet question to answer');
      return { data: { answered }, error: null };
    } catch (error) {
      methodLogger.error({ err: error }, 'Failed to record the quiet answer');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Show a type again (the undo, B-6): `shown`, no date, and the next run
   * counts from now. The app clock is acceptable here (WR-2): no card of the
   * type is on screen between the undo and the next load, so no press can
   * fall between the two clocks.
   *
   * Matches only this owner's row for the type, so another owner's type is
   * `found: false` and nothing is written (the route answers 404).
   *
   * A row already `shown` is left alone (SA B-4 suggestion, taken in B-6): a
   * second press from a stale tab must not move `run_from` (that would reset
   * a run in progress) and must not be audited twice. The update matches only
   * a quiet state; when it matches nothing, one head-only count tells "already
   * shown" (`found: true, changed: false`) from "no row" (`found: false`).
   */
  async showAgain(
    userId: string,
    recommendationType: string,
    now: Date
  ): Promise<RepositoryResult<{ found: boolean; changed: boolean }>> {
    const methodLogger = this.logger.child({ method: 'showAgain', userId, recommendationType });
    const nowIso = now.toISOString();

    try {
      const { error, count } = await this.supabase
        .from('advisor_quiet_state')
        .update({ state: 'shown' as const, hidden_until: null, run_from: nowIso, updated_at: nowIso }, { count: 'exact' })
        .eq('user_id', userId) // mandatory: CLAUDE.md rule 4
        .eq('recommendation_type', recommendationType)
        .in('state', [...QUIET_STATES]);

      if (error) throw error;
      if ((count ?? 0) > 0) {
        methodLogger.info({ found: true, changed: true }, 'Advisor type shown again');
        return { data: { found: true, changed: true }, error: null };
      }

      // Nothing quiet matched: is there a row at all (already shown)?
      const existing = await this.supabase
        .from('advisor_quiet_state')
        .select('recommendation_type', { count: 'exact', head: true })
        .eq('user_id', userId) // mandatory: CLAUDE.md rule 4
        .eq('recommendation_type', recommendationType);

      if (existing.error) throw existing.error;
      const found = (existing.count ?? 0) > 0;
      methodLogger.info(
        { found, changed: false },
        found ? 'Advisor type already shown; nothing changed' : 'No quiet state for this type'
      );
      return { data: { found, changed: false }, error: null };
    } catch (error) {
      methodLogger.error({ err: error }, 'Failed to show the advisor type again');
      return { data: null, error: error as Error };
    }
  }
}

// Singleton instance for convenience
export const advisorQuietStateRepository = new AdvisorQuietStateRepository();
