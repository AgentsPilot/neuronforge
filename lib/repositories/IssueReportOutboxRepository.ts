// lib/repositories/IssueReportOutboxRepository.ts
//
// Issue reporting slice 1.3c (workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3_WORKPLAN.md
// §9.2 with SA RC-1, RC-8, RC-13; requirement OQ-S5, CR-6, SR-4, SR-5): the
// support-email outbox `public.issue_report_outbox` (migration 20261139), as
// the drain (`lib/business-os/issue-reports/issueReportOutboxDrain.ts`) uses it.
//
// SERVICE ROLE BY DESIGN (intentional RLS bypass). The table has RLS on, no
// policy and no client grant: only `service_role` can read or write it (SR-2),
// and the three functions grant EXECUTE to `service_role` alone.
//
// CROSS-TENANT BY DESIGN, and only here. `claimDue`, `hasDue` and `reapStale`
// are ⟨unscoped-by-design⟩: a queue runner has to cross every account (the
// `PluginConnectionRepository` precedent, durable-queue-drain step 9). The
// drain then scopes every read and effect to the CLAIMED row's own `user_id`
// (tenant-isolation-guard step 6).
//
// EVERY WRITE IS A COMPARE-AND-SET ON THE CLAIMED ROW: `id`, `claimed_by` =
// this run's runner id, and `status = 'processing'`, sent as
// `.update(patch, { count: 'exact' })` with NO `.select()` and NO `.or()` (the
// update + or + select defect cannot arise). One row changed is `true`; zero
// rows is `false` (the lease was lost: reaped and maybe re-claimed, or the row
// went with its report); any other count is an error.
//
// A BAD CODE NEVER BLOCKS A TERMINAL WRITE (RC-8). `error_message` holds codes
// only (a CHECK refuses anything else). A code that fails the shape is
// REPLACED by `send_failed: other` and the refusal is logged; the write still
// happens. Refusing it would leave the row `processing` until the reaper
// returns it, which means one more send.
//
// No method takes owner text, and nothing here reads a message, a page or an
// email address: the outbox has none. Logs carry ids, codes and counts only.
// Every method returns { data, error } and never throws. Server-only: never
// import this from a 'use client' module.
//
// No backslash escape appears in this file: lib/ is scanned by Tailwind.

import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { supabaseServer as defaultSupabase } from '@/lib/supabaseServer';
import { createLogger, type Logger } from '@/lib/logger';
import {
  ISSUE_REPORT_OUTBOX_DEAD_LETTER_MARKER,
  ISSUE_REPORT_OUTBOX_EXTERNAL_REF_MAX_LENGTH,
  ISSUE_REPORT_OUTBOX_KINDS,
  ISSUE_REPORT_OUTBOX_SKIP_REASONS,
  ISSUE_REPORT_OUTBOX_STATUSES,
  isIssueReportOutboxErrorCode,
  type IssueReportOutboxKind,
  type IssueReportOutboxSkipReason,
} from '@/lib/business-os/issue-reports/issueReportOutboxModel';
import type { AgentRepositoryResult as RepositoryResult, IssueReportOutboxRow } from './types';

/** Explicit columns, never `*`. Same order as the table (§4.1). */
export const ISSUE_REPORT_OUTBOX_COLUMNS =
  'id, report_id, user_id, kind, status, idempotency_key, attempts, claimed_by, claimed_at, ' +
  'next_attempt_at, error_message, skip_reason, external_ref, sent_at, created_at';

/** The claim function of migration 20261139 (§5.2): FOR UPDATE SKIP LOCKED, attempts + 1. */
export const ISSUE_REPORT_OUTBOX_CLAIM_FUNCTION = 'claim_due_issue_report_outbox';

/** The reaper of migration 20261139 (§5.3): returns the number of rows it touched. */
export const ISSUE_REPORT_OUTBOX_REAP_FUNCTION = 'reap_stale_issue_report_outbox';

/** What replaces a code that fails the `error_message` shape (RC-8). Fits the shape itself. */
export const ISSUE_REPORT_OUTBOX_FALLBACK_ERROR_CODE = 'send_failed: other';

/** The typed error codes callers branch on. */
export const ISSUE_REPORT_OUTBOX_ERROR = {
  INVALID: 'invalid_input',
  COUNT_UNCONFIRMED: 'count_unconfirmed',
} as const;

const uuid = z.string().uuid();
const timestamp = z.string().min(1).max(64);

/** One stored row, as PostgREST returns it, so a shape surprise is an error, not a wrong object. */
export const issueReportOutboxRowSchema = z.object({
  id: uuid,
  report_id: uuid,
  user_id: uuid,
  kind: z.enum(ISSUE_REPORT_OUTBOX_KINDS),
  status: z.enum(ISSUE_REPORT_OUTBOX_STATUSES),
  idempotency_key: z.string().min(1).max(256),
  attempts: z.number().int().min(0),
  claimed_by: uuid.nullable(),
  claimed_at: timestamp.nullable(),
  next_attempt_at: timestamp.nullable(),
  error_message: z.string().nullable(),
  skip_reason: z.enum(ISSUE_REPORT_OUTBOX_SKIP_REASONS).nullable(),
  external_ref: z.string().nullable(),
  sent_at: timestamp.nullable(),
  created_at: timestamp,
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

const isKindList = (kinds: unknown): kinds is IssueReportOutboxKind[] =>
  Array.isArray(kinds) &&
  kinds.length > 0 &&
  kinds.every((kind) => (ISSUE_REPORT_OUTBOX_KINDS as readonly string[]).includes(kind as string));

// Supabase's builder types differ per chain; this is the subset the compare-and-set uses.
interface UpdateQuery extends PromiseLike<{ error: unknown; count: number | null }> {
  eq(column: string, value: unknown): UpdateQuery;
}

export class IssueReportOutboxRepository {
  private supabase: SupabaseClient;
  private logger: Logger;

  /** @param supabaseClient injected for tests; defaults to the service role (header). */
  constructor(supabaseClient?: SupabaseClient) {
    // Service role on purpose: the table has no client grant (header).
    this.supabase = supabaseClient || defaultSupabase;
    this.logger = createLogger({ service: 'IssueReportOutboxRepository' });
  }

  /**
   * Claim up to `batch` due rows of the given kinds for `runnerId` (§5.2).
   * ⟨unscoped-by-design⟩: crosses every account, as a queue runner must. The
   * function bumps `attempts` and returns the claimed rows in one round trip.
   * A row that fails the row schema is logged by id and dropped: it stays
   * `processing` and the reaper returns it (O-1).
   */
  async claimDue(
    runnerId: string,
    batch: number,
    kinds: IssueReportOutboxKind[]
  ): Promise<RepositoryResult<IssueReportOutboxRow[]>> {
    const method = 'claimDue';
    if (!uuid.safeParse(runnerId).success || !Number.isInteger(batch) || batch < 1 || !isKindList(kinds)) {
      return { data: null, error: coded(ISSUE_REPORT_OUTBOX_ERROR.INVALID, 'Invalid input: claim') };
    }
    try {
      const { data, error } = await this.supabase.rpc(ISSUE_REPORT_OUTBOX_CLAIM_FUNCTION, {
        p_runner: runnerId,
        p_batch: batch,
        p_kinds: kinds,
      });
      if (error) throw error;
      const rows: IssueReportOutboxRow[] = [];
      for (const raw of Array.isArray(data) ? data : []) {
        const parsed = issueReportOutboxRowSchema.safeParse(raw);
        if (parsed.success) {
          rows.push(parsed.data);
          continue;
        }
        const id = raw && typeof raw === 'object' ? (raw as Record<string, unknown>).id : undefined;
        this.logger.error(
          { method, runnerId, outboxId: typeof id === 'string' ? id : null, code: 'row_shape_refused' },
          'Claimed issue report outbox row failed the row schema; left to the reaper'
        );
      }
      return { data: rows, error: null };
    } catch (err) {
      const safe = toError(err);
      this.logger.error({ err: safe, method, runnerId }, 'Failed to claim issue report outbox rows');
      return { data: null, error: safe };
    }
  }

  /**
   * True when at least one row of the given kinds is `pending` and due now
   * (RC-1). ⟨unscoped-by-design⟩. Used only when the configuration is not
   * ready, to decide whether the run is amber. "Due now" is two reads of one
   * explicit column with `limit 1` and no `.or()`: `next_attempt_at` NULL,
   * then not after `now`, stopping at the first hit (O-4).
   */
  async hasDue(kinds: IssueReportOutboxKind[], now: Date = new Date()): Promise<RepositoryResult<boolean>> {
    const method = 'hasDue';
    if (!isKindList(kinds) || !Number.isFinite(now.getTime())) {
      return { data: null, error: coded(ISSUE_REPORT_OUTBOX_ERROR.INVALID, 'Invalid input: due check') };
    }
    try {
      const dueAtOnce = await this.supabase
        .from('issue_report_outbox')
        .select('id')
        .eq('status', 'pending')
        .in('kind', kinds)
        .is('next_attempt_at', null)
        .limit(1);
      if (dueAtOnce.error) throw dueAtOnce.error;
      if (Array.isArray(dueAtOnce.data) && dueAtOnce.data.length > 0) return { data: true, error: null };

      const dueByNow = await this.supabase
        .from('issue_report_outbox')
        .select('id')
        .eq('status', 'pending')
        .in('kind', kinds)
        .lte('next_attempt_at', now.toISOString())
        .limit(1);
      if (dueByNow.error) throw dueByNow.error;
      return { data: Array.isArray(dueByNow.data) && dueByNow.data.length > 0, error: null };
    } catch (err) {
      const safe = toError(err);
      this.logger.error({ err: safe, method }, 'Failed to check for due issue report outbox rows');
      return { data: null, error: safe };
    }
  }

  /**
   * Return rows whose lease ran out to `pending` with a backoff, or
   * dead-letter them at `maxAttempts` (§5.3). ⟨unscoped-by-design⟩. Never
   * writes the idempotency key, so a reaped row is retried only with its key.
   * Returns the number of rows touched.
   */
  async reapStale(leaseSeconds: number, maxAttempts: number): Promise<RepositoryResult<number>> {
    const method = 'reapStale';
    if (!Number.isInteger(leaseSeconds) || !Number.isInteger(maxAttempts)) {
      return { data: null, error: coded(ISSUE_REPORT_OUTBOX_ERROR.INVALID, 'Invalid input: reap') };
    }
    try {
      const { data, error } = await this.supabase.rpc(ISSUE_REPORT_OUTBOX_REAP_FUNCTION, {
        p_lease_seconds: leaseSeconds,
        p_max_attempts: maxAttempts,
      });
      if (error) throw error;
      const touched = typeof data === 'number' && Number.isInteger(data) && data >= 0 ? data : 0;
      return { data: touched, error: null };
    } catch (err) {
      const safe = toError(err);
      this.logger.error({ err: safe, method }, 'Failed to reap stale issue report outbox rows');
      return { data: null, error: safe };
    }
  }

  /** Sent: `sent_at` now, the provider's message id (length-capped); the claim kept as the record. */
  async markSent(id: string, runnerId: string, externalRef: string | null): Promise<RepositoryResult<boolean>> {
    const ref =
      typeof externalRef === 'string' && externalRef.length > 0
        ? externalRef.slice(0, ISSUE_REPORT_OUTBOX_EXTERNAL_REF_MAX_LENGTH)
        : null;
    return this.compareAndSet('markSent', id, runnerId, {
      status: 'sent',
      sent_at: new Date().toISOString(),
      external_ref: ref,
    });
  }

  /** Back to `pending` for another try: the claim cleared, due at `nextAttemptAt`, a code only. */
  async markRetry(
    id: string,
    runnerId: string,
    errorCode: string,
    nextAttemptAt: string
  ): Promise<RepositoryResult<boolean>> {
    if (!Number.isFinite(Date.parse(nextAttemptAt))) {
      return { data: null, error: coded(ISSUE_REPORT_OUTBOX_ERROR.INVALID, 'Invalid input: next attempt time') };
    }
    return this.compareAndSet('markRetry', id, runnerId, {
      status: 'pending',
      claimed_by: null,
      claimed_at: null,
      next_attempt_at: nextAttemptAt,
      error_message: this.safeCode('markRetry', id, errorCode),
    });
  }

  /** Final `failed`: the claim cleared, a code or the dead-letter marker. */
  async markFailed(id: string, runnerId: string, errorCode: string): Promise<RepositoryResult<boolean>> {
    return this.compareAndSet('markFailed', id, runnerId, {
      status: 'failed',
      claimed_by: null,
      claimed_at: null,
      error_message: this.safeCode('markFailed', id, errorCode),
    });
  }

  /** Closed without a send, with its reason; the claim kept as the record, as `markSent` does (RC-13). */
  async markSkipped(
    id: string,
    runnerId: string,
    skipReason: IssueReportOutboxSkipReason
  ): Promise<RepositoryResult<boolean>> {
    if (!(ISSUE_REPORT_OUTBOX_SKIP_REASONS as readonly string[]).includes(skipReason)) {
      return { data: null, error: coded(ISSUE_REPORT_OUTBOX_ERROR.INVALID, 'Invalid input: skip reason') };
    }
    return this.compareAndSet('markSkipped', id, runnerId, { status: 'skipped', skip_reason: skipReason });
  }

  /**
   * RC-8: the marker is written verbatim; any other code must fit the column's
   * shape or it is replaced by the fallback. The refused value is never logged
   * (it is not known to be safe to log), only its length.
   */
  private safeCode(method: string, id: string, code: string): string {
    if (code === ISSUE_REPORT_OUTBOX_DEAD_LETTER_MARKER) return code;
    if (typeof code === 'string' && isIssueReportOutboxErrorCode(code)) return code;
    this.logger.warn(
      {
        method,
        outboxId: id,
        code: 'error_code_refused',
        refusedLength: typeof code === 'string' ? code.length : null,
      },
      'Outbox error code failed the column shape; the fallback code is written instead'
    );
    return ISSUE_REPORT_OUTBOX_FALLBACK_ERROR_CODE;
  }

  /** The one write path: a compare-and-set on the claimed row (header). */
  private async compareAndSet(
    method: string,
    id: string,
    runnerId: string,
    patch: Record<string, string | null>
  ): Promise<RepositoryResult<boolean>> {
    if (!uuid.safeParse(id).success || !uuid.safeParse(runnerId).success) {
      return { data: null, error: coded(ISSUE_REPORT_OUTBOX_ERROR.INVALID, 'Invalid input: id') };
    }
    try {
      const query = this.supabase
        .from('issue_report_outbox')
        .update(patch, { count: 'exact' })
        .eq('id', id)
        .eq('claimed_by', runnerId)
        .eq('status', 'processing') as unknown as UpdateQuery;
      const { error, count } = await query;
      if (error) throw error;
      if (count === 1) return { data: true, error: null };
      if (count === 0) return { data: false, error: null };
      // `null` (the count was not returned) or anything else: unknowable.
      this.logger.error({ method, outboxId: id, runnerId, code: ISSUE_REPORT_OUTBOX_ERROR.COUNT_UNCONFIRMED }, 'Outbox write count unconfirmed');
      return {
        data: null,
        error: coded(ISSUE_REPORT_OUTBOX_ERROR.COUNT_UNCONFIRMED, 'The update count could not be confirmed'),
      };
    } catch (err) {
      const safe = toError(err);
      this.logger.error({ err: safe, method, outboxId: id, runnerId }, 'Outbox write failed');
      return { data: null, error: safe };
    }
  }
}

// Singleton instance for convenience
export const issueReportOutboxRepository = new IssueReportOutboxRepository();
