// lib/business-os/issue-reports/issueReportRetention.ts
//
// Business OS "Report an issue": the context retention batch (user side
// workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md Phase I, SA RC-13;
// requirement §4.5, slice 2.5; Offir 2026-12-11: context deleted after 90
// days, screenshots kept until an admin deletes them).
//
// Runs inside the existing every-5-minutes cron (`/api/cron/issue-reports`,
// no new cron, OQ-S12), only during one UTC hour a day: the "daily branch".
// Every run in that hour clears at most one batch, so a missed or failed run
// is made up by the next one, and a run with nothing to do costs one select.
//
// Never throws: the outbox drain is the cron's real job, and retention must
// never fail it. Logs counts only (no message, no context value).
//
// SERVER-ONLY. No backslash appears in this file: lib/ is scanned by Tailwind.

import 'server-only';

import type { Logger } from '@/lib/logger';
import { issueReportRepository } from '@/lib/repositories/IssueReportRepository';

/** Offir 2026-12-11 (P-3): the captured context of a report is kept 90 days. */
export const ISSUE_REPORT_CONTEXT_RETENTION_DAYS = 90;

/** Rows cleared per run at most (bounded, SA RC-13). */
export const ISSUE_REPORT_RETENTION_BATCH = 200;

/** The UTC hour of the daily branch. */
export const ISSUE_REPORT_RETENTION_HOUR_UTC = 3;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface IssueReportRetentionResult {
  ran: boolean;
  cleared: number;
  failed: boolean;
}

export interface IssueReportRetentionDeps {
  now?: () => Date;
  clear?: (cutoffIso: string, limit: number) => Promise<{ data: number | null; error: unknown }>;
}

/** True during the daily branch's hour. */
export function isIssueReportRetentionHour(now: Date): boolean {
  return now.getUTCHours() === ISSUE_REPORT_RETENTION_HOUR_UTC;
}

/** The newest `created_at` whose context is cleared. */
export function issueReportContextCutoff(now: Date): string {
  return new Date(now.getTime() - ISSUE_REPORT_CONTEXT_RETENTION_DAYS * DAY_MS).toISOString();
}

/** One bounded batch, during the daily hour only. Never throws. */
export async function runIssueReportContextRetention(logger: Logger, deps: IssueReportRetentionDeps = {}): Promise<IssueReportRetentionResult> {
  const now = (deps.now ?? (() => new Date()))();
  if (!isIssueReportRetentionHour(now)) return { ran: false, cleared: 0, failed: false };
  try {
    const clear = deps.clear ?? ((cutoff: string, limit: number) => issueReportRepository.clearExpiredContextAllAccounts(cutoff, limit));
    const result = await clear(issueReportContextCutoff(now), ISSUE_REPORT_RETENTION_BATCH);
    if (result.error) {
      logger.warn({ code: 'issue_report_retention_failed' }, 'Issue report context retention failed; the next run retries');
      return { ran: true, cleared: 0, failed: true };
    }
    const cleared = result.data ?? 0;
    logger.info({ cleared, batch: ISSUE_REPORT_RETENTION_BATCH }, 'Issue report context retention ran');
    return { ran: true, cleared, failed: false };
  } catch (error) {
    logger.warn({ err: error, code: 'issue_report_retention_failed' }, 'Issue report context retention failed; the next run retries');
    return { ran: true, cleared: 0, failed: true };
  }
}
