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
// Slice 6 (A1, M-2 = migration 20261147) widened the table into the ONE
// reaction store (SA ruling R-1): advisor actions and Needs-you reactions live
// side by side, told apart by `insight_id` / `gap_id` / `send_decision_id`
// (a CHECK requires one of them). This file gained the write methods
// (`recordReaction`, `recordExposures`) and the second read R-5 allows,
// `listActiveHides`, which only FILTERS rows the owner put away with "Not
// now"; it gives no reaction a meaning (`learnAttention` still does that).
// The method arrives together with its column, so there is no schema-ready
// flag (SA, SR-3): migration 20261147 is applied before this code merges.
//
// SERVER ONLY. Never import this from a 'use client' module (CLAUDE.md rule 1).
// ─────────────────────────────────────────────────────────────────────────────

import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseServer as defaultSupabase } from '@/lib/supabaseServer';
import { createLogger, type Logger } from '@/lib/logger';
import { readAllPages } from './adminPagedRead';
import type {
  ActiveHideRow,
  AdminReactionRow,
  AgedOutInput,
  AgentRepositoryResult as RepositoryResult,
  LogInsightActionInput,
  NeedsYouExposureInput,
  OwnerReactionRow,
  RecordReactionInput,
} from './types';

/**
 * What `listSince` reads. The reaction columns arrived with 20261147 (slice
 * 6); `learnAttention` maps legacy advisor rows (action only) and new reaction
 * rows through one vocabulary (A1-R1, OQ-4: no backfill, mapped at read time).
 */
const HISTORY_COLUMNS =
  'detector_id, action, created_at, reaction, sub_reason, recommendation_type, job_id, gap_id, action_id, draft_outcome, created_by_sender, surface';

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

/**
 * What the learning loop's admin measures read (Phase B, B2-R10, SA SB-4).
 * Keys, times and the reaction vocabulary only: no `title`, no free text.
 * Pinned by `__tests__/adminReadMethods.guard.test.ts`.
 */
export const ADMIN_REACTION_COLUMNS =
  'id, created_at, reaction, action, sub_reason, recommendation_type, detector_id, insight_id, gap_id, job_id, draft_outcome, exposure_day, surface';

/** Postgres unique_violation: the aged-out record already exists. */
const UNIQUE_VIOLATION = '23505';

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
          .select(HISTORY_COLUMNS)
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

  /**
   * ⟨unscoped by design, admin only⟩ Every reaction and exposure row of ONE
   * admin-selected account created in `[since, until)`, oldest first (learning
   * loop Phase B, B2-R10, SA ruling SB-4).
   *
   * Its only caller is the admin learning-loop measures route, behind
   * `requireAdmin` (pinned by `adminReadMethods.guard.test.ts` and the
   * one-reader guard, rule 5). It SELECTS; it gives no row a meaning: the
   * measures read every row through `insight/learn/reactionMeaning.ts`, the
   * same rules `learnAttention` uses.
   *
   * Paged at 1,000 under a total order (time, then id). At the ceiling it
   * returns an ERROR, never the rows so far: a rate from a cut list is a wrong
   * number that looks right. Logs carry the account id and counts only.
   */
  async listAdminReactionsForAccount(
    accountId: string,
    window: { since: Date; until: Date }
  ): Promise<RepositoryResult<AdminReactionRow[]>> {
    const result = await readAllPages<AdminReactionRow>('listAdminReactionsForAccount', (from, to) =>
      this.supabase
        .from('owner_insight_history')
        .select(ADMIN_REACTION_COLUMNS)
        .eq('user_id', accountId) // one admin-selected account (B2-R10)
        .gte('created_at', window.since.toISOString())
        .lt('created_at', window.until.toISOString())
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to)
        .then(answer => ({ data: answer.data as AdminReactionRow[] | null, error: answer.error }))
    );
    if (result.error || !result.data) {
      this.logger.error({ err: result.error, method: 'listAdminReactionsForAccount', accountId }, 'Admin reaction read failed');
      return { data: null, error: result.error };
    }
    this.logger.info(
      { method: 'listAdminReactionsForAccount', accountId, rows: result.data.rows.length },
      'Admin read an account\'s reactions'
    );
    return { data: result.data.rows, error: null };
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

  /**
   * Record one owner reaction to a Needs-you item or a held send (A1-R3 to
   * A1-R10, slice 6).
   *
   * Same contract as `logInsightAction` (A0-R9, SA SR-4): the insert error is
   * CHECKED, logged here exactly once at `error` with `{ err }`, and returned;
   * the method never throws. The caller awaits it AFTER its action succeeded
   * and never lets the result change its response: a reaction is the learning
   * record of an act, never a condition of it (A1-R10).
   *
   * Built from an explicit allow-list. `user_id` is set last, from the
   * caller's authenticated context (or the processed row's own `user_id` in a
   * cron), never from a payload (`tenant-isolation-guard`).
   */
  async recordReaction(input: RecordReactionInput): Promise<RepositoryResult<true>> {
    const methodLogger = this.logger.child({
      method: 'recordReaction',
      userId: input.userId,
      gapId: input.gapId,
      reaction: input.reaction,
      recommendationType: input.recommendationType,
    });

    try {
      const row = {
        reaction: input.reaction,
        recommendation_type: input.recommendationType,
        gap_id: input.gapId,
        surface: input.surface,
        job_id: input.jobId ?? null,
        action_id: input.actionId ?? null,
        sub_reason: input.subReason ?? null,
        entity_type: input.entityType ?? null,
        entity_id: input.entityId ?? null,
        contact_id: input.contactId ?? null,
        created_by_sender: input.createdBySender ?? null,
        draft_outcome: input.draftOutcome ?? null,
        send_decision_id: input.sendDecisionId ?? null,
        hidden_until: input.hiddenUntil ?? null,
        user_id: input.userId, // last, from the authenticated context (tenant-isolation-guard)
      };

      const { error } = await this.supabase.from('owner_insight_history').insert(row);

      if (error) throw error;
      return { data: true, error: null };
    } catch (error) {
      methodLogger.error({ err: error }, 'Failed to record the owner reaction');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Record that these Needs-you rows were shown today (SA ruling W-Q10).
   *
   * ONE batched insert per request. A row already recorded for the same
   * (user, gap, entity, business-local day) is skipped by the database
   * (`ignoreDuplicates` against the UNIQUE index on those four columns), so a
   * dashboard reloaded twenty times writes one row per item per day. These
   * rows are `action = 'viewed'` with no reaction: exposure only (A1-R1).
   *
   * Never throws; a failure is logged once and returned. The gaps route awaits
   * it after the payload is built and never lets it fail the GET.
   */
  async recordExposures(
    userId: string,
    exposureDay: string,
    rows: NeedsYouExposureInput[]
  ): Promise<RepositoryResult<number>> {
    if (rows.length === 0) return { data: 0, error: null };

    try {
      const payload = rows.map(row => ({
        action: 'viewed',
        surface: 'needs_you',
        exposure_day: exposureDay,
        gap_id: row.gapId,
        recommendation_type: row.recommendationType,
        job_id: row.jobId,
        action_id: row.actionId,
        entity_type: row.entityType,
        entity_id: row.entityId,
        contact_id: row.contactId,
        created_by_sender: row.createdBySender,
        user_id: userId, // last, from the authenticated context
      }));

      const { error } = await this.supabase.from('owner_insight_history').upsert(payload, {
        onConflict: 'user_id,gap_id,entity_id,exposure_day',
        ignoreDuplicates: true,
      });

      if (error) throw error;
      return { data: payload.length, error: null };
    } catch (error) {
      this.logger.error(
        { err: error, method: 'recordExposures', userId, rows: rows.length },
        'Failed to record which Needs-you rows were shown'
      );
      return { data: null, error: error as Error };
    }
  }

  /**
   * Record that these Needs-you rows LEFT the card by age, unanswered
   * (A1-R11, slice 7): one `expired` reaction with sub-reason `aged_out` per
   * (gap, entity), written by the lead-response cron with the row's own
   * `user_id` (never a caller's).
   *
   * At most once each: the partial UNIQUE `(user_id, gap_id, entity_id) WHERE
   * sub_reason = 'aged_out'` (20261147) holds it. PostgREST cannot name a
   * partial index as a conflict target (S6-D1), so the keys already recorded
   * are read first and only the new ones inserted; a race that still meets the
   * index (23505) falls back to one insert per row, each duplicate skipped.
   * Returns how many were new. Never throws; a failure is logged once.
   */
  async recordAgedOut(userId: string, rows: AgedOutInput[]): Promise<RepositoryResult<number>> {
    if (rows.length === 0) return { data: 0, error: null };
    const methodLogger = this.logger.child({ method: 'recordAgedOut', userId, rows: rows.length });

    try {
      const gapIds = [...new Set(rows.map(row => row.gapId))];
      const entityIds = [...new Set(rows.map(row => row.entityId))];
      const { data: existing, error: readError } = await this.supabase
        .from('owner_insight_history')
        .select('gap_id, entity_id')
        .eq('user_id', userId) // mandatory: CLAUDE.md rule 4
        .eq('sub_reason', 'aged_out')
        .in('gap_id', gapIds)
        .in('entity_id', entityIds)
        .limit(PAGE_SIZE);
      if (readError) throw readError;

      const seen = new Set((existing ?? []).map(row => `${row.gap_id}|${row.entity_id}`));
      const fresh = rows.filter((row, index, all) => {
        const key = `${row.gapId}|${row.entityId}`;
        return !seen.has(key) && all.findIndex(other => `${other.gapId}|${other.entityId}` === key) === index;
      });
      if (fresh.length === 0) return { data: 0, error: null };

      const payload = fresh.map(row => ({
        reaction: 'expired',
        sub_reason: 'aged_out',
        surface: 'system',
        gap_id: row.gapId,
        recommendation_type: row.recommendationType,
        job_id: row.jobId,
        action_id: row.actionId,
        entity_type: row.entityType,
        entity_id: row.entityId,
        contact_id: row.contactId,
        created_by_sender: row.createdBySender,
        user_id: userId, // last, from the processed row (tenant-isolation-guard)
      }));

      const { error } = await this.supabase.from('owner_insight_history').insert(payload);
      if (!error) return { data: payload.length, error: null };
      if ((error as { code?: string }).code !== UNIQUE_VIOLATION) throw error;

      /* Another run recorded some of them between the read and the write. */
      let written = 0;
      for (const one of payload) {
        const { error: oneError } = await this.supabase.from('owner_insight_history').insert(one);
        if (!oneError) written += 1;
        else if ((oneError as { code?: string }).code !== UNIQUE_VIOLATION) throw oneError;
      }
      return { data: written, error: null };
    } catch (error) {
      methodLogger.error({ err: error }, 'Failed to record the rows that aged out');
      return { data: null, error: error as Error };
    }
  }

  /**
   * The rows this owner put away with "Not now" that are still hidden at `now`
   * (A1-R7, R-5's second read).
   *
   * It FILTERS, it does not interpret: the gaps route drops these rows from
   * Needs-you until `hidden_until`, and nothing ranks on them. User-scoped,
   * paged like `listSince` (a single read is never wider than 1000 rows).
   * Returns `{ data: null, error }` on a failed page and does not log: the
   * caller logs once and shows every row (failing open, never hiding work).
   */
  async listActiveHides(userId: string, now: Date): Promise<RepositoryResult<ActiveHideRow[]>> {
    try {
      const rows: ActiveHideRow[] = [];

      for (let page = 0; page < MAX_PAGES; page++) {
        const from = page * PAGE_SIZE;
        const { data, error } = await this.supabase
          .from('owner_insight_history')
          .select('gap_id, entity_id, contact_id, hidden_until')
          .eq('user_id', userId) // mandatory: CLAUDE.md rule 4
          .gt('hidden_until', now.toISOString())
          .order('hidden_until', { ascending: false })
          .order('id', { ascending: false }) // a total order for offset paging (slice 1 CR-1)
          .range(from, from + PAGE_SIZE - 1);

        if (error) throw error;

        const batch = (data ?? []) as ActiveHideRow[];
        rows.push(...batch);

        if (batch.length < PAGE_SIZE) return { data: rows, error: null };
      }

      this.logger.warn(
        { method: 'listActiveHides', userId, rows: rows.length, maxPages: MAX_PAGES },
        'Active hides exceeded the page guard; using the latest ones only'
      );
      return { data: rows, error: null };
    } catch (error) {
      return { data: null, error: error as Error };
    }
  }
}

// Singleton instance for convenience (service role; server-only callers).
export const ownerReactionRepository = new OwnerReactionRepository();
