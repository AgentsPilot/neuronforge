// lib/repositories/AdminIssueReportsRepository.ts
// Cross-account reads and the one write for the admin "Issue reports" page
// (workplan BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md D-4, D-9, D-12;
// requirement 2.4a, 3.1; SA RC-3, RC-6, Q-S6).
//
// ADMIN-ONLY, CROSS-ACCOUNT BY DESIGN, in the AdminJobsQueuesRepository template
// (ADMIN_IDENTIFICATION_AND_ACCESS.md OI-9):
//   - SERVICE-ROLE CLIENT, ON PURPOSE. "Every report, newest first" has no
//     per-tenant answer, so CLAUDE.md rule 4 is replaced by the caller's gate.
//     The ONLY permitted callers are app/api/admin/** routes, after
//     `requireAdmin` (a source guard in the test enforces it).
//   - "AllAccounts" is in every method name; every method takes an
//     AdminReadContext FIRST and REQUIRED, and logs `adminUserId`, ids and
//     counts only: never a message, an email, a path or context.
//   - COLUMNS are explicit. `screenshot_path` is read only to answer "holds a
//     picture" and never leaves this file. The outbox's `error_message` is
//     never read.
//   - The one write (`setStatusAllAccounts`) is a compare-and-set on `id` +
//     the owner's `user_id` (read on the server, never from the request) +
//     the expected status and category, `count: 'exact'`. It never writes
//     `user_id` (tenant-isolation-guard Steps 2, 3, 6).
//   - Methods never throw: they return `{ data, error }`.
//
// The columns `category` and `status_changed_at` exist from migration 20261162.
// Until it is applied, the reads that name them answer an error, and the page
// shows its error state; no other code path calls this repository (SA RC-2).

import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseServer as defaultSupabase } from '@/lib/supabaseServer';
import { createLogger, type Logger } from '@/lib/logger';
import type { AdminReadContext } from './AdminTokenUsageAnalyticsRepository';
import type { AgentRepositoryResult as RepositoryResult } from './types';
import {
  ISSUE_REPORT_CATEGORY_HINTS,
  ISSUE_REPORT_REFERENCE_PATTERN,
  ISSUE_REPORT_STATUSES,
  type IssueReportCategoryHint,
  type IssueReportClosedReason,
  type IssueReportStatus,
} from '@/lib/business-os/issue-reports/issueReportModel';
import {
  ISSUE_REPORT_ADMIN_ENTITY_TYPE,
  ISSUE_REPORT_STATUS_CHANGED_ACTION,
} from '@/lib/business-os/issue-reports/issueReportHandling';

export type { AdminReadContext };

/** Rows per list page (D-5). */
export const ADMIN_ISSUE_REPORTS_PAGE_SIZE = 50;

/** The list's columns. `screenshot_path` is reduced to a yes or no below. */
export const ADMIN_ISSUE_REPORT_LIST_COLUMNS = 'id, user_id, reference, created_at, message, status, category, screenshot_path';

/** The detail's columns (D-7). Never `problem_id`. */
export const ADMIN_ISSUE_REPORT_DETAIL_COLUMNS =
  'id, user_id, reference, message, category_hint, page, area, environment, status, category, closed_reason, ' +
  'context, screenshot_path, screenshot_hidden, screenshot_drawn, screenshot_uploaded_at, screenshot_deleted_at, ' +
  'status_changed_at, created_at';

/** The outbox columns the "Emails sent" card needs. Never `error_message`, `idempotency_key` or `external_ref`. */
export const ADMIN_ISSUE_REPORT_OUTBOX_COLUMNS = 'kind, status, attempts, sent_at, skip_reason';

/** The audit columns the "by {name}" lines need (SA Q-S6). */
export const ADMIN_ISSUE_REPORT_AUDIT_COLUMNS = 'actor_id, created_at, action, details';

/** The two actions whose newest row names who did it. */
export const ADMIN_ISSUE_REPORT_HANDLING_AUDIT_ACTIONS = [
  ISSUE_REPORT_STATUS_CHANGED_ACTION,
  'BOS_ISSUE_REPORT_SCREENSHOT_DELETED',
] as const;

/** Both entity types: the screenshot deletion was written against `issue_report` before SA RC-5 moved it. */
const HANDLING_ENTITY_TYPES = [ISSUE_REPORT_ADMIN_ENTITY_TYPE, 'issue_report'] as const;

export type AdminIssueReportStatusFilter = 'all' | 'waiting' | Exclude<IssueReportStatus, 'actioned'>;
export type AdminIssueReportCategoryFilter = 'all' | 'none' | IssueReportCategoryHint;

export interface AdminIssueReportListQuery {
  status: AdminIssueReportStatusFilter;
  category: AdminIssueReportCategoryFilter;
  /** `yes` = only reports that still hold a picture (SA RC-R2). */
  picture: 'all' | 'yes';
  /** 1-based. */
  page: number;
}

export interface AdminIssueReportListRow {
  id: string;
  /** The owner, read here for the route's one batched name and email lookup (D-25). */
  user_id: string;
  reference: string;
  created_at: string;
  message: string;
  status: IssueReportStatus;
  category: IssueReportCategoryHint | null;
  hasPicture: boolean;
}

export interface AdminIssueReportDetailRow {
  id: string;
  user_id: string;
  reference: string;
  message: string;
  category_hint: IssueReportCategoryHint | null;
  page: string;
  area: string | null;
  environment: string;
  status: IssueReportStatus;
  category: IssueReportCategoryHint | null;
  closed_reason: IssueReportClosedReason | null;
  context: unknown;
  hasPicture: boolean;
  screenshot_hidden: boolean | null;
  screenshot_drawn: boolean | null;
  screenshot_uploaded_at: string | null;
  screenshot_deleted_at: string | null;
  status_changed_at: string | null;
  created_at: string;
}

export interface AdminIssueReportOutboxRow {
  kind: string;
  status: string;
  attempts: number;
  sent_at: string | null;
  skip_reason: string | null;
}

export interface AdminIssueReportAuditRow {
  actor_id: string | null;
  created_at: string;
  action: string;
  details: unknown;
}

export interface AdminIssueReportStatusWrite {
  reportId: string;
  ownerUserId: string;
  expected: { status: IssueReportStatus; category: IssueReportCategoryHint | null };
  next: { status: IssueReportStatus; category: IssueReportCategoryHint | null; closedReason: IssueReportClosedReason | null };
  /** ISO time; the same value goes to `status_changed_at` and `updated_at`. */
  at: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function asError(error: unknown): Error {
  if (error instanceof Error) return error;
  const record = error && typeof error === 'object' ? (error as Record<string, unknown>) : {};
  const out = new Error(typeof record.message === 'string' ? record.message : 'Database error') as Error & { code?: string };
  if (typeof record.code === 'string') out.code = record.code;
  return out;
}

function isStatus(value: unknown): value is IssueReportStatus {
  return typeof value === 'string' && (ISSUE_REPORT_STATUSES as readonly string[]).includes(value);
}

function asCategory(value: unknown): IssueReportCategoryHint | null {
  return typeof value === 'string' && (ISSUE_REPORT_CATEGORY_HINTS as readonly string[]).includes(value)
    ? (value as IssueReportCategoryHint)
    : null;
}

// Supabase's builder types differ per chain; the methods below use only these.
type Query = PromiseLike<{ data: unknown; error: unknown; count?: number | null }> & {
  eq: (column: string, value: unknown) => Query;
  is: (column: string, value: null) => Query;
  in: (column: string, values: readonly unknown[]) => Query;
  not: (column: string, operator: string, value: unknown) => Query;
  order: (column: string, options: { ascending: boolean }) => Query;
  range: (from: number, to: number) => Query;
  limit: (count: number) => Query;
  maybeSingle: () => Query;
};

export class AdminIssueReportsRepository {
  private supabase: SupabaseClient;
  private logger: Logger;

  constructor(supabaseClient?: SupabaseClient) {
    // Intentionally bypasses RLS: admin-only, cross-account (see header).
    this.supabase = supabaseClient || defaultSupabase;
    this.logger = createLogger({ service: 'AdminIssueReportsRepository' });
  }

  private requireContext(context: AdminReadContext | undefined): Error | null {
    if (!context || !context.correlationId || !context.adminId) {
      return new Error('An admin read context is required');
    }
    return null;
  }

  private from(table: string): Record<string, (...args: unknown[]) => Query> {
    return this.supabase.from(table) as unknown as Record<string, (...args: unknown[]) => Query>;
  }

  /** One page of reports, newest first, with the total for the filters (D-5). */
  async listReportsAllAccounts(
    context: AdminReadContext,
    query: AdminIssueReportListQuery,
  ): Promise<RepositoryResult<{ rows: AdminIssueReportListRow[]; total: number }>> {
    const missing = this.requireContext(context);
    if (missing) return { data: null, error: missing };
    try {
      const page = Number.isInteger(query.page) && query.page >= 1 ? query.page : 1;
      const start = (page - 1) * ADMIN_ISSUE_REPORTS_PAGE_SIZE;
      let builder = this.from('issue_reports').select(ADMIN_ISSUE_REPORT_LIST_COLUMNS, { count: 'exact' });
      if (query.status === 'waiting') builder = builder.in('status', ['submitted', 'in_review']);
      else if (query.status !== 'all') builder = builder.eq('status', query.status);
      if (query.category === 'none') builder = builder.is('category', null);
      else if (query.category !== 'all') builder = builder.eq('category', query.category);
      if (query.picture === 'yes') builder = builder.not('screenshot_path', 'is', null);
      builder = builder.order('created_at', { ascending: false }).range(start, start + ADMIN_ISSUE_REPORTS_PAGE_SIZE - 1);
      const { data, error, count } = await builder;
      if (error) {
        this.logger.warn({ correlationId: context.correlationId, adminUserId: context.adminId }, 'Issue report list read failed');
        return { data: null, error: asError(error) };
      }
      const rows: AdminIssueReportListRow[] = [];
      for (const raw of Array.isArray(data) ? (data as Record<string, unknown>[]) : []) {
        if (typeof raw.id !== 'string' || typeof raw.user_id !== 'string' || typeof raw.reference !== 'string' || !isStatus(raw.status)) continue;
        rows.push({
          id: raw.id,
          user_id: raw.user_id,
          reference: raw.reference,
          created_at: String(raw.created_at ?? ''),
          message: typeof raw.message === 'string' ? raw.message : '',
          status: raw.status,
          category: asCategory(raw.category),
          hasPicture: typeof raw.screenshot_path === 'string' && raw.screenshot_path.length > 0,
        });
      }
      const total = typeof count === 'number' ? count : rows.length;
      this.logger.info(
        { correlationId: context.correlationId, adminUserId: context.adminId, rows: rows.length, total },
        'Issue report list read (all accounts)',
      );
      return { data: { rows, total }, error: null };
    } catch (error) {
      return { data: null, error: asError(error) };
    }
  }

  /** "{n} waiting for a person": submitted or in review (D-6). */
  async countWaitingAllAccounts(context: AdminReadContext): Promise<RepositoryResult<number>> {
    const missing = this.requireContext(context);
    if (missing) return { data: null, error: missing };
    try {
      const { error, count } = await this.from('issue_reports')
        .select('id', { count: 'exact', head: true })
        .in('status', ['submitted', 'in_review']);
      if (error) return { data: null, error: asError(error) };
      return { data: typeof count === 'number' ? count : 0, error: null };
    } catch (error) {
      return { data: null, error: asError(error) };
    }
  }

  /** One report by reference, with its owner id read here (never from the request). Null when none. */
  async readReportByReferenceAllAccounts(
    context: AdminReadContext,
    reference: string,
  ): Promise<RepositoryResult<AdminIssueReportDetailRow | null>> {
    const missing = this.requireContext(context);
    if (missing) return { data: null, error: missing };
    if (!ISSUE_REPORT_REFERENCE_PATTERN.test(reference)) return { data: null, error: new Error('Invalid reference') };
    try {
      const { data, error } = await this.from('issue_reports')
        .select(ADMIN_ISSUE_REPORT_DETAIL_COLUMNS)
        .eq('reference', reference)
        .maybeSingle();
      if (error) {
        this.logger.warn({ correlationId: context.correlationId, adminUserId: context.adminId }, 'Issue report read failed');
        return { data: null, error: asError(error) };
      }
      if (!data) return { data: null, error: null };
      const raw = data as Record<string, unknown>;
      if (typeof raw.id !== 'string' || typeof raw.user_id !== 'string' || !UUID.test(raw.user_id) || !isStatus(raw.status)) {
        return { data: null, error: new Error('Issue report row has an unexpected shape') };
      }
      const str = (value: unknown): string | null => (typeof value === 'string' ? value : null);
      const bool = (value: unknown): boolean | null => (typeof value === 'boolean' ? value : null);
      const row: AdminIssueReportDetailRow = {
        id: raw.id,
        user_id: raw.user_id,
        reference: String(raw.reference),
        message: str(raw.message) ?? '',
        category_hint: asCategory(raw.category_hint),
        page: str(raw.page) ?? '',
        area: str(raw.area),
        environment: str(raw.environment) ?? '',
        status: raw.status,
        category: asCategory(raw.category),
        closed_reason: (str(raw.closed_reason) as IssueReportClosedReason | null) ?? null,
        context: raw.context ?? null,
        hasPicture: typeof raw.screenshot_path === 'string' && raw.screenshot_path.length > 0,
        screenshot_hidden: bool(raw.screenshot_hidden),
        screenshot_drawn: bool(raw.screenshot_drawn),
        screenshot_uploaded_at: str(raw.screenshot_uploaded_at),
        screenshot_deleted_at: str(raw.screenshot_deleted_at),
        status_changed_at: str(raw.status_changed_at),
        created_at: str(raw.created_at) ?? '',
      };
      this.logger.info({ correlationId: context.correlationId, adminUserId: context.adminId, reportId: row.id }, 'Issue report read (all accounts)');
      return { data: row, error: null };
    } catch (error) {
      return { data: null, error: asError(error) };
    }
  }

  /** The report's outbox rows, for "Emails sent" (fixed labels are made by the caller). */
  async listOutboxForReportAllAccounts(
    context: AdminReadContext,
    reportId: string,
    ownerUserId: string,
  ): Promise<RepositoryResult<AdminIssueReportOutboxRow[]>> {
    const missing = this.requireContext(context);
    if (missing) return { data: null, error: missing };
    if (!UUID.test(reportId) || !UUID.test(ownerUserId)) return { data: null, error: new Error('Invalid input') };
    try {
      const { data, error } = await this.from('issue_report_outbox')
        .select(ADMIN_ISSUE_REPORT_OUTBOX_COLUMNS)
        .eq('report_id', reportId)
        .eq('user_id', ownerUserId)
        .order('created_at', { ascending: true });
      if (error) return { data: null, error: asError(error) };
      const rows: AdminIssueReportOutboxRow[] = [];
      for (const raw of Array.isArray(data) ? (data as Record<string, unknown>[]) : []) {
        rows.push({
          kind: String(raw.kind ?? ''),
          status: String(raw.status ?? ''),
          attempts: typeof raw.attempts === 'number' ? raw.attempts : 0,
          sent_at: typeof raw.sent_at === 'string' ? raw.sent_at : null,
          skip_reason: typeof raw.skip_reason === 'string' ? raw.skip_reason : null,
        });
      }
      return { data: rows, error: null };
    } catch (error) {
      return { data: null, error: asError(error) };
    }
  }

  /**
   * The newest status change and the newest screenshot deletion for one report
   * (SA Q-S6, RC-6): filtered by entity id, both entity types and the two
   * actions, newest first. The caller keeps the first row per action.
   */
  async latestHandlingEventsAllAccounts(
    context: AdminReadContext,
    reportId: string,
  ): Promise<RepositoryResult<AdminIssueReportAuditRow[]>> {
    const missing = this.requireContext(context);
    if (missing) return { data: null, error: missing };
    if (!UUID.test(reportId)) return { data: null, error: new Error('Invalid input') };
    try {
      const { data, error } = await this.from('audit_trail')
        .select(ADMIN_ISSUE_REPORT_AUDIT_COLUMNS)
        .eq('entity_id', reportId)
        .in('entity_type', HANDLING_ENTITY_TYPES)
        .in('action', ADMIN_ISSUE_REPORT_HANDLING_AUDIT_ACTIONS)
        .order('created_at', { ascending: false })
        .limit(20);
      if (error) return { data: null, error: asError(error) };
      const newest = new Map<string, AdminIssueReportAuditRow>();
      for (const raw of Array.isArray(data) ? (data as Record<string, unknown>[]) : []) {
        const action = String(raw.action ?? '');
        if (newest.has(action)) continue;
        newest.set(action, {
          actor_id: typeof raw.actor_id === 'string' ? raw.actor_id : null,
          created_at: String(raw.created_at ?? ''),
          action,
          details: raw.details ?? null,
        });
      }
      return { data: [...newest.values()], error: null };
    } catch (error) {
      return { data: null, error: asError(error) };
    }
  }

  /**
   * The one write (D-9, SA RC-3). Won only when exactly one row still has the
   * expected status and category. `won: false` means it moved (or went away).
   */
  async setStatusAllAccounts(
    context: AdminReadContext,
    input: AdminIssueReportStatusWrite,
  ): Promise<RepositoryResult<{ won: boolean }>> {
    const missing = this.requireContext(context);
    if (missing) return { data: null, error: missing };
    if (!UUID.test(input.reportId) || !UUID.test(input.ownerUserId)) return { data: null, error: new Error('Invalid input') };
    try {
      const patch = {
        status: input.next.status,
        category: input.next.category,
        closed_reason: input.next.closedReason,
        status_changed_at: input.at,
        updated_at: input.at,
      };
      let builder = (this.supabase.from('issue_reports') as unknown as {
        update: (values: Record<string, unknown>, options: { count: 'exact' }) => Query;
      })
        .update(patch, { count: 'exact' })
        .eq('id', input.reportId)
        .eq('user_id', input.ownerUserId)
        .eq('status', input.expected.status);
      // SA RC-3: the builder has no IS NOT DISTINCT FROM.
      builder = input.expected.category === null ? builder.is('category', null) : builder.eq('category', input.expected.category);
      const { error, count } = await builder;
      if (error) {
        this.logger.error(
          { correlationId: context.correlationId, adminUserId: context.adminId, reportId: input.reportId },
          'Issue report status write failed',
        );
        return { data: null, error: asError(error) };
      }
      const won = count === 1;
      this.logger.info(
        { correlationId: context.correlationId, adminUserId: context.adminId, reportId: input.reportId, won, to: input.next.status },
        'Issue report status write (all accounts)',
      );
      return { data: { won }, error: null };
    } catch (error) {
      return { data: null, error: asError(error) };
    }
  }
}

export const adminIssueReportsRepository = new AdminIssueReportsRepository();
