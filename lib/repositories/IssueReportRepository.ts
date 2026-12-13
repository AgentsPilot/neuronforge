// lib/repositories/IssueReportRepository.ts
//
// Issue reporting slice 1.1b (workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_1_WORKPLAN.md
// §3, §7 with SA RC-7, RC-8 and Q5; requirement BUSINESS_OS_ISSUE_REPORTING_REQUIREMENT.md
// CR-1, CR-5, CR-7, SR-2): the problem reports of an account,
// public.issue_reports (migration 20261137).
//
// SERVICE ROLE BY DESIGN (intentional RLS bypass). `authenticated` holds
// SELECT only and there is no INSERT policy, so the write path must be the
// service role (SR-2). Reads use the same client so the 1.3 / 1.4 drains,
// which run with no user session, can read. The user_id filter on every
// method is the tenant boundary (CLAUDE.md rule 4, tenant-isolation-guard):
//
// - `createWithSupportEmail` (slice 1.3b; workplan
//   BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3_WORKPLAN.md §9.1, §5.1; CR-6) parses
//   an explicit allow-list with Zod and calls `public.issue_report_submit`
//   (migration 20261139, replaced in place by 20261141 in slice 1.4a, same
//   signature), which stores the report AND its outbox rows (support email
//   and acknowledgement) in one transaction: all rows or none (store first).
//   The method keeps its name on purpose (1.4 workplan D-10, SA Q-S6): a
//   rename is churn across the route, its tests and the 1.3 guards. The
//   RPC payload is built field by field (RC-8 of 1.1); `p_user_id` comes from
//   `input.userId`, which the caller takes from the session; an `id`,
//   `status`, `reference`, `context`, `screenshot_path`, `problem_id` or
//   timestamp in the input is dropped. The function's seven parameters are
//   themselves the allow-list (tenant-isolation-guard step 3).
// - User side workplan (BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md D-6,
//   SA RC-6): `createWithSupportEmail` also passes the M2 `context`, built and
//   size-checked by the route, as `p_context`, stored in the same transaction
//   by the function migration 20261159 replaces. The key is sent ONLY when a
//   context is present: a call without it resolves to the old function before
//   that migration is applied, and to the new one (DEFAULT NULL) after, so a
//   report never depends on the migration timing.
// - `findByIdForUser` takes (id, userId) and filters both, so another
//   account's id matches nothing (tenant-isolation-guard step 6).
//
// The 1.1b `create` (report only, no outbox row) is REMOVED (SA 1.3 Q4): a
// write path that stores a report without its email row would let a later
// caller skip the outbox. The reference retry moved with it, unchanged.
//
// Exactly two methods: the ones slices 1.2 to 1.5 call. Each later method
// arrives with the slice that calls it (workplan §7 "Not added").
//
// Logs carry ids, the reference, error codes and durations only, never the
// message, page or context (CR-7). Every method returns { data, error } and
// never throws. Server-only: never import this from a 'use client' module.
//
// No backslash escape appears in this file: lib/ is scanned by Tailwind.

import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { supabaseServer as defaultSupabase } from '@/lib/supabaseServer';
import { createLogger, type Logger } from '@/lib/logger';
import {
  ISSUE_REPORT_AREA_PATTERN,
  ISSUE_REPORT_CATEGORY_HINTS,
  ISSUE_REPORT_CLOSED_REASONS,
  ISSUE_REPORT_ENVIRONMENT_PATTERN,
  ISSUE_REPORT_MESSAGE_MAX_LENGTH,
  ISSUE_REPORT_PAGE_MAX_LENGTH,
  ISSUE_REPORT_REFERENCE_PATTERN,
  ISSUE_REPORT_STATUSES,
  generateIssueReportReference,
} from '@/lib/business-os/issue-reports/issueReportModel';
import type {
  AgentRepositoryResult as RepositoryResult,
  CreateIssueReportInput,
  IssueReport,
} from './types';

/**
 * Explicit columns, never `*`. `category` and `status_changed_at` arrived with
 * migration 20261162 (admin side, applied 2026-12-13): the person on duty's
 * category and the time of their last change.
 */
export const ISSUE_REPORT_COLUMNS =
  'id, user_id, reference, message, category_hint, page, area, environment, status, ' +
  'closed_reason, context, screenshot_path, problem_id, created_at, updated_at, category, status_changed_at';

/** My reports (3.2, SA RC-R8 d): exactly these columns, never more. */
export const ISSUE_REPORT_MY_REPORTS_COLUMNS = 'reference, created_at, message, status, category';

/** The most My reports shows (newest first). */
export const ISSUE_REPORT_MY_REPORTS_LIMIT = 50;

/** The UNIQUE constraint on `reference`; only a collision on it is retried (§3). */
export const ISSUE_REPORT_REFERENCE_CONSTRAINT = 'issue_reports_reference_key';

/** Attempts in total for one `createWithSupportEmail` when the reference collides (§3). */
export const ISSUE_REPORT_CREATE_MAX_ATTEMPTS = 3;

/**
 * The store-first function of migration 20261139 (slice 1.3 §5.1), replaced in
 * place by 20261141 (slice 1.4a, same signature): stores the report and its
 * outbox rows (support email and acknowledgement) in one transaction and
 * returns the stored report. EXECUTE is granted to `service_role` only.
 */
export const ISSUE_REPORT_SUBMIT_FUNCTION = 'issue_report_submit';

/** U+0000. Postgres `text` cannot hold it, so it is refused before the RPC (I-3). */
const NUL = String.fromCharCode(0);

/** The typed error codes callers branch on. */
export const ISSUE_REPORT_ERROR = {
  INVALID: 'invalid_input',
} as const;

const uuid = z.string().uuid();
const timestamp = z.string().min(1).max(64);

/** Length in code points, as Postgres `char_length` counts (not UTF-16 units). */
const codePoints = (value: string): number => Array.from(value).length;

/** One stored row, as PostgREST returns it, so a shape surprise is an error, not a wrong object. */
export const issueReportRowSchema = z.object({
  id: uuid,
  user_id: uuid,
  reference: z.string().regex(ISSUE_REPORT_REFERENCE_PATTERN),
  message: z.string(),
  category_hint: z.enum(ISSUE_REPORT_CATEGORY_HINTS).nullable(),
  page: z.string(),
  area: z.string().nullable(),
  environment: z.string(),
  status: z.enum(ISSUE_REPORT_STATUSES),
  closed_reason: z.enum(ISSUE_REPORT_CLOSED_REASONS).nullable(),
  context: z.record(z.unknown()).nullable(),
  screenshot_path: z.string().nullable(),
  problem_id: uuid.nullable(),
  created_at: timestamp,
  updated_at: timestamp,
  // Migration 20261162 (admin side). Optional so a row read before the column
  // existed still parses; the database answers null for an untouched report.
  category: z.enum(ISSUE_REPORT_CATEGORY_HINTS).nullable().optional(),
  status_changed_at: timestamp.nullable().optional(),
});

/** One My reports row, as PostgREST returns it. */
export const issueReportMyRowSchema = z.object({
  reference: z.string().regex(ISSUE_REPORT_REFERENCE_PATTERN),
  created_at: timestamp,
  message: z.string(),
  status: z.enum(ISSUE_REPORT_STATUSES),
  category: z.enum(ISSUE_REPORT_CATEGORY_HINTS).nullable(),
});
export type IssueReportMyRow = z.infer<typeof issueReportMyRowSchema>;

/**
 * The create allow-list (§7). The bounds mirror the table's CHECKs so a value
 * the database would refuse never reaches it. The product rules (the
 * 10-character minimum, the area map, the environment value set) are the 1.2
 * route's, so a change to them needs no change here.
 */
const createSchema = z.object({
  userId: uuid,
  // D-6: the route's stamped, redacted, size-checked context; an object or absent.
  context: z.record(z.unknown()).nullable().optional(),
  message: z
    .string()
    .refine(
      (value) =>
        !value.includes(NUL) && codePoints(value) >= 1 && codePoints(value) <= ISSUE_REPORT_MESSAGE_MAX_LENGTH,
    ),
  categoryHint: z.enum(ISSUE_REPORT_CATEGORY_HINTS).nullable().optional(),
  page: z
    .string()
    .refine(
      (value) =>
        value.startsWith('/') &&
        !value.includes('?') &&
        !value.includes('#') &&
        !value.includes(NUL) &&
        codePoints(value) <= ISSUE_REPORT_PAGE_MAX_LENGTH,
    ),
  // SA Q9 (slice 1.2b): the one copy of each CHECK pattern lives in the model module.
  area: z.string().regex(ISSUE_REPORT_AREA_PATTERN).nullable().optional(),
  environment: z.string().regex(ISSUE_REPORT_ENVIRONMENT_PATTERN),
});

/** A fresh Error carrying only code and message, so `details` never reaches a log. */
function toError(error: unknown): Error & { code?: string } {
  const record = error && typeof error === 'object' ? (error as Record<string, unknown>) : {};
  const out = new Error(typeof record.message === 'string' ? record.message : 'Unknown database error') as Error & {
    code?: string;
  };
  if (typeof record.code === 'string') out.code = record.code;
  return out;
}

function coded(code: string, message: string): Error & { code: string } {
  const out = new Error(message) as Error & { code: string };
  out.code = code;
  return out;
}

/**
 * True only for a unique violation on the reference constraint (§3). Any other
 * 23505 (since 1.3: the outbox keys) is not a reference collision and is not retried.
 * PostgREST names the constraint in `message`; `details` is checked too in case
 * a client puts it there. Neither is ever logged.
 */
function isReferenceCollision(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const record = error as Record<string, unknown>;
  if (record.code !== '23505') return false;
  const named = (value: unknown) => typeof value === 'string' && value.includes(ISSUE_REPORT_REFERENCE_CONSTRAINT);
  return named(record.message) || named(record.details);
}

export class IssueReportRepository {
  private supabase: SupabaseClient;
  private logger: Logger;
  private generateReference: () => string;

  /**
   * @param supabaseClient injected for tests; defaults to the service role (header).
   * @param generateReference injected for tests (the collision paths, §3); defaults
   *   to the Web Crypto generator of the model module (RC-7).
   */
  constructor(supabaseClient?: SupabaseClient, generateReference?: () => string) {
    // Service role on purpose: the write path has no client grant (header).
    this.supabase = supabaseClient || defaultSupabase;
    this.logger = createLogger({ service: 'IssueReportRepository' });
    this.generateReference = generateReference || (() => generateIssueReportReference());
  }

  /**
   * Store a new report with status `submitted` and a fresh reference, together
   * with its `pending` support-email outbox row, in one transaction (slice 1.3
   * §5.1, §9.1; CR-6). `input.userId` must be the session user. On a collision
   * on `issue_reports_reference_key` it retries with a fresh reference, up to
   * ISSUE_REPORT_CREATE_MAX_ATTEMPTS attempts in total; a 23505 on any other
   * constraint (an outbox key included) is not retried. Any other error, or
   * the last collision, returns { data: null, error }. Returns the stored report.
   */
  async createWithSupportEmail(input: CreateIssueReportInput): Promise<RepositoryResult<IssueReport>> {
    const method = 'createWithSupportEmail';
    const parsed = createSchema.safeParse(input);
    if (!parsed.success) {
      return { data: null, error: coded(ISSUE_REPORT_ERROR.INVALID, 'Invalid input: issue report') };
    }
    const value = parsed.data;
    const startTime = Date.now();

    // Every path of the body returns except a collision before the last
    // attempt, which continues; so the loop ends by ISSUE_REPORT_CREATE_MAX_ATTEMPTS.
    for (let attempt = 1; ; attempt += 1) {
      let reference: string;
      try {
        reference = this.generateReference();
      } catch (err) {
        const safe = toError(err);
        this.logger.error(
          { err: safe, method, userId: value.userId, attempt, duration: Date.now() - startTime },
          'Failed to generate an issue report reference',
        );
        return { data: null, error: safe };
      }

      try {
        // RC-8 of 1.1: built field by field from the parsed allow-list, in the
        // function's parameter order, never a spread. p_user_id is the session user.
        const { data, error } = await this.supabase
          .rpc(ISSUE_REPORT_SUBMIT_FUNCTION, {
            p_user_id: value.userId,
            p_reference: reference,
            p_message: value.message,
            p_category_hint: value.categoryHint ?? null,
            p_page: value.page,
            p_area: value.area ?? null,
            p_environment: value.environment,
            // D-6: only when present (header), so a context-free call is the
            // pre-migration call exactly.
            ...(value.context ? { p_context: value.context } : {}),
          })
          .single();

        if (error) {
          if (isReferenceCollision(error)) {
            if (attempt < ISSUE_REPORT_CREATE_MAX_ATTEMPTS) {
              this.logger.warn(
                { method, userId: value.userId, reference, attempt },
                'Issue report reference collided, retrying with a fresh one',
              );
              continue;
            }
            const safe = toError(error);
            this.logger.error(
              { err: safe, method, userId: value.userId, attempt, duration: Date.now() - startTime },
              'reference_collision_exhausted',
            );
            return { data: null, error: safe };
          }
          throw error;
        }

        const row: IssueReport = issueReportRowSchema.parse(data);
        this.logger.info(
          { method, id: row.id, userId: value.userId, reference: row.reference, attempt, duration: Date.now() - startTime },
          'Issue report stored with its support email',
        );
        return { data: row, error: null };
      } catch (err) {
        const safe = toError(err);
        this.logger.error(
          { err: safe, method, userId: value.userId, attempt, duration: Date.now() - startTime },
          'Failed to store the issue report',
        );
        return { data: null, error: safe };
      }
    }
  }

  /**
   * One report of the account, or null when it does not exist or belongs to
   * another account. Both ids are checked as uuids before any query.
   */
  async findByIdForUser(id: string, userId: string): Promise<RepositoryResult<IssueReport>> {
    if (!uuid.safeParse(id).success || !uuid.safeParse(userId).success) {
      return { data: null, error: coded(ISSUE_REPORT_ERROR.INVALID, 'Invalid input: id') };
    }
    try {
      const { data, error } = await this.supabase
        .from('issue_reports')
        .select(ISSUE_REPORT_COLUMNS)
        .eq('id', id)
        .eq('user_id', userId)
        .maybeSingle();
      if (error) throw error;
      const row: IssueReport | null = data ? issueReportRowSchema.parse(data) : null;
      return { data: row, error: null };
    } catch (err) {
      const safe = toError(err);
      this.logger.error({ err: safe, method: 'findByIdForUser', reportId: id, userId }, 'Failed to read the issue report');
      return { data: null, error: safe };
    }
  }

  /**
   * My reports (admin side workplan BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md
   * D-20, E.3; requirement 3.2, SA RC-R8 d): the account's own reports, newest
   * first, at most `limit`, selecting ONLY the five listed columns (never
   * context, the screenshot, the close reason or anything operator-side).
   * Scoped by `user_id` (CLAUDE.md rule 4). Never throws.
   */
  async listMyReportsForUser(userId: string, limit: number = ISSUE_REPORT_MY_REPORTS_LIMIT): Promise<RepositoryResult<IssueReportMyRow[]>> {
    if (!uuid.safeParse(userId).success || !Number.isInteger(limit) || limit < 1 || limit > ISSUE_REPORT_MY_REPORTS_LIMIT) {
      return { data: null, error: coded(ISSUE_REPORT_ERROR.INVALID, 'Invalid input: my reports') };
    }
    try {
      const { data, error } = await this.supabase
        .from('issue_reports')
        .select(ISSUE_REPORT_MY_REPORTS_COLUMNS)
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(limit);
      if (error) throw error;
      const rows = z.array(issueReportMyRowSchema).parse(data ?? []);
      this.logger.info({ method: 'listMyReportsForUser', userId, rows: rows.length }, 'My reports read');
      return { data: rows, error: null };
    } catch (err) {
      const safe = toError(err);
      this.logger.error({ err: safe, method: 'listMyReportsForUser', userId }, 'Failed to read my reports');
      return { data: null, error: safe };
    }
  }

  /**
   * User side workplan task I.1 (SA RC-13; requirement §4.5, slice 2.5): clear
   * the captured `context` of reports older than `cutoffIso`, at most `limit`
   * rows per call, oldest first. Returns how many rows were cleared.
   *
   * CROSS-ACCOUNT ON PURPOSE (`AllAccounts`): called only by the issue-reports
   * cron's daily branch, which has no session, so it runs with the service
   * role (tenant-isolation-guard: no caller-supplied id is acted on; the ids
   * updated are exactly the ids this method just selected). Screenshot columns
   * are never touched: screenshots are kept until an admin deletes them (B-20).
   *
   * Bounded as select-then-update, because PostgREST has no `UPDATE ... LIMIT`.
   * Idempotent: a cleared row no longer matches `context IS NOT NULL`.
   */
  async clearExpiredContextAllAccounts(cutoffIso: string, limit: number): Promise<RepositoryResult<number>> {
    const method = 'clearExpiredContextAllAccounts';
    if (!timestamp.safeParse(cutoffIso).success || Number.isNaN(Date.parse(cutoffIso)) || !Number.isInteger(limit) || limit < 1 || limit > 1000) {
      return { data: null, error: coded(ISSUE_REPORT_ERROR.INVALID, 'Invalid input: retention batch') };
    }
    try {
      const { data: rows, error: selectError } = await this.supabase
        .from('issue_reports')
        .select('id')
        .not('context', 'is', null)
        .lt('created_at', cutoffIso)
        .order('created_at', { ascending: true })
        .limit(limit);
      if (selectError) throw selectError;
      const ids = (rows ?? []).map((row: { id: string }) => row.id).filter((id: unknown) => uuid.safeParse(id).success);
      if (ids.length === 0) return { data: 0, error: null };

      const { data: updated, error: updateError } = await this.supabase
        .from('issue_reports')
        .update({ context: null })
        .in('id', ids)
        .not('context', 'is', null)
        .select('id');
      if (updateError) throw updateError;
      const cleared = (updated ?? []).length;
      this.logger.info({ method, selected: ids.length, cleared }, 'Expired issue report context cleared');
      return { data: cleared, error: null };
    } catch (err) {
      const safe = toError(err);
      this.logger.error({ err: safe, method }, 'Failed to clear expired issue report context');
      return { data: null, error: safe };
    }
  }

  // ── The screenshot (user side workplan F.3, F.8, D-19; migration 20261160) ──
  // These three read and write the 20261160 columns, so they are called only
  // once that migration is applied (the screenshot switch stays off until
  // then). They select their own column list on purpose: ISSUE_REPORT_COLUMNS
  // stays the 20261137 set, which the outbox drain reads on every run.

  /**
   * The account's report with this reference, created at or after `sinceIso`
   * (RC-8: within 15 minutes), with its screenshot state. Null when there is
   * none: another account's reference, an older report and a malformed
   * reference all look the same to the caller (404).
   */
  async findRecentByReferenceForUser(
    reference: string,
    userId: string,
    sinceIso: string,
  ): Promise<RepositoryResult<IssueReportScreenshotState>> {
    if (!ISSUE_REPORT_REFERENCE_PATTERN.test(reference) || !uuid.safeParse(userId).success || Number.isNaN(Date.parse(sinceIso))) {
      return { data: null, error: coded(ISSUE_REPORT_ERROR.INVALID, 'Invalid input: reference') };
    }
    try {
      const { data, error } = await this.supabase
        .from('issue_reports')
        .select(ISSUE_REPORT_SCREENSHOT_COLUMNS)
        .eq('reference', reference)
        .eq('user_id', userId)
        .gte('created_at', sinceIso)
        .maybeSingle();
      if (error) throw error;
      return { data: data ? screenshotStateSchema.parse(data) : null, error: null };
    } catch (err) {
      const out = toError(err);
      this.logger.error({ err: out, method: 'findRecentByReferenceForUser', userId, reference }, 'Failed to read the issue report for its screenshot');
      return { data: null, error: out };
    }
  }

  /** One report's screenshot state by id, scoped by `user_id`. Null when not the account's. */
  async findScreenshotStateForUser(reportId: string, userId: string): Promise<RepositoryResult<IssueReportScreenshotState>> {
    if (!uuid.safeParse(reportId).success || !uuid.safeParse(userId).success) {
      return { data: null, error: coded(ISSUE_REPORT_ERROR.INVALID, 'Invalid input: id') };
    }
    try {
      const { data, error } = await this.supabase
        .from('issue_reports')
        .select(ISSUE_REPORT_SCREENSHOT_COLUMNS)
        .eq('id', reportId)
        .eq('user_id', userId)
        .maybeSingle();
      if (error) throw error;
      return { data: data ? screenshotStateSchema.parse(data) : null, error: null };
    } catch (err) {
      const out = toError(err);
      this.logger.error({ err: out, method: 'findScreenshotStateForUser', reportId, userId }, 'Failed to read the issue report screenshot state');
      return { data: null, error: out };
    }
  }

  /**
   * Record the stored picture (D-19): ONE conditional update, matched only
   * while the report is the account's, has no picture and was never deleted.
   * `attached: false` means another request won (or an admin deleted one); the
   * caller then removes only the object IT wrote. `path` must be the path the
   * storage repository built from the same two ids.
   */
  async attachScreenshot(input: {
    reportId: string;
    userId: string;
    path: string;
    hidden: boolean;
    drawn: boolean;
  }): Promise<RepositoryResult<{ attached: boolean }>> {
    const { reportId, userId, path, hidden, drawn } = input;
    if (
      !uuid.safeParse(reportId).success ||
      !uuid.safeParse(userId).success ||
      typeof hidden !== 'boolean' ||
      typeof drawn !== 'boolean' ||
      path !== `${userId.toLowerCase()}/${reportId.toLowerCase()}/screenshot.jpg`
    ) {
      return { data: null, error: coded(ISSUE_REPORT_ERROR.INVALID, 'Invalid input: attach screenshot') };
    }
    try {
      const { data, error } = await this.supabase
        .from('issue_reports')
        .update({
          screenshot_path: path,
          screenshot_hidden: hidden,
          screenshot_drawn: drawn,
          screenshot_uploaded_at: new Date().toISOString(),
        })
        .eq('id', reportId)
        .eq('user_id', userId)
        .is('screenshot_path', null)
        .is('screenshot_deleted_at', null)
        .select('id');
      if (error) throw error;
      const attached = Array.isArray(data) && data.length === 1;
      this.logger.info({ method: 'attachScreenshot', reportId, userId, attached }, 'Issue report screenshot recorded');
      return { data: { attached }, error: null };
    } catch (err) {
      const out = toError(err);
      this.logger.error({ err: out, method: 'attachScreenshot', reportId, userId }, 'Failed to record the issue report screenshot');
      return { data: null, error: out };
    }
  }

  /**
   * Clear a deleted picture (F.8, RC-R8 e): ONE conditional update, matched only
   * while the row still holds exactly `path`. Nulls the path and its three
   * facts and stamps `screenshot_deleted_at`. `cleared: false` means there was
   * nothing to clear (already cleared, or another path).
   */
  async clearScreenshot(input: { reportId: string; userId: string; path: string }): Promise<RepositoryResult<{ cleared: boolean }>> {
    const { reportId, userId, path } = input;
    if (!uuid.safeParse(reportId).success || !uuid.safeParse(userId).success || typeof path !== 'string' || path === '') {
      return { data: null, error: coded(ISSUE_REPORT_ERROR.INVALID, 'Invalid input: clear screenshot') };
    }
    try {
      const { data, error } = await this.supabase
        .from('issue_reports')
        .update({
          screenshot_path: null,
          screenshot_hidden: null,
          screenshot_drawn: null,
          screenshot_uploaded_at: null,
          screenshot_deleted_at: new Date().toISOString(),
        })
        .eq('id', reportId)
        .eq('user_id', userId)
        .eq('screenshot_path', path)
        .select('id');
      if (error) throw error;
      const cleared = Array.isArray(data) && data.length === 1;
      this.logger.info({ method: 'clearScreenshot', reportId, userId, cleared }, 'Issue report screenshot cleared');
      return { data: { cleared }, error: null };
    } catch (err) {
      const out = toError(err);
      this.logger.error({ err: out, method: 'clearScreenshot', reportId, userId }, 'Failed to clear the issue report screenshot');
      return { data: null, error: out };
    }
  }
}

/** The columns the screenshot methods read (20261137 plus 20261160). */
export const ISSUE_REPORT_SCREENSHOT_COLUMNS = 'id, user_id, reference, created_at, screenshot_path, screenshot_deleted_at';

const screenshotStateSchema = z.object({
  id: uuid,
  user_id: uuid,
  reference: z.string().regex(ISSUE_REPORT_REFERENCE_PATTERN),
  created_at: timestamp,
  screenshot_path: z.string().nullable(),
  screenshot_deleted_at: timestamp.nullable(),
});

/** A report's screenshot state, as the screenshot methods return it. */
export type IssueReportScreenshotState = z.infer<typeof screenshotStateSchema>;

// Singleton instance for convenience
export const issueReportRepository = new IssueReportRepository();
