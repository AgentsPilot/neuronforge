// lib/business-os/issue-reports/issueReportScreenshotService.ts
//
// Business OS "Report an issue": delete a report's screenshot by report id,
// for the admin side to call (user side workplan
// BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md task F.8, B-20; SA RC-9,
// Q-S15; requirement RC-R8 e). Offir 2026-12-11: no job deletes pictures; an
// admin deletes them.
//
// NO ROUTE AND NO CALLER IN THIS WORKPLAN. The admin route (2.4a) wraps it:
// `requireAdmin` first, then an `...AllAccounts` read gives `ownerUserId` for
// the report (tenant-isolation-guard: the owner id is never a request field).
//
// Order (RC-9), so the row never points at nothing and never hides a live object:
//   1. read the row by id AND owner (`not_found` when it is not that owner's);
//   2. ALWAYS remove the fixed path, rebuilt from the two ids. A missing object
//      counts as removed, so an orphan left by a crashed upload is cleaned too.
//      A failed removal returns `storage_failed` and changes nothing else;
//   3. only if the row holds a picture: clear the path and its three facts and
//      stamp `screenshot_deleted_at`, matched on that exact path;
//   4. audit BOS_ISSUE_REPORT_SCREENSHOT_DELETED, non-blocking, details
//      { reference } only, only when a recorded picture was cleared. Entity
//      'issue_report_admin', user_id = the owner, actor = the admin (admin side
//      SA RC-5).
// The admin route DELETE /api/admin/issue-reports/[reference]/screenshot is the caller.
// Idempotent: a second call finds nothing recorded and returns `not_attached`
// (after the harmless storage attempt), with no audit.
//
// SERVER-ONLY. No backslash appears in this file: lib/ is scanned by Tailwind.

import 'server-only';

import { createLogger, type Logger } from '@/lib/logger';
import { AuditTrailService } from '@/lib/services/AuditTrailService';
import { AUDIT_EVENTS } from '@/lib/audit/events';
import { issueReportRepository } from '@/lib/repositories/IssueReportRepository';
import { issueReportScreenshotStorageRepository } from '@/lib/repositories/IssueReportScreenshotStorageRepository';
import { issueReportScreenshotPath } from '@/lib/business-os/issue-reports/issueReportScreenshotFile';

const defaultLogger = createLogger({ service: 'IssueReportScreenshotService' });

export type DeleteIssueReportScreenshotOutcome =
  | { outcome: 'deleted' }
  | { outcome: 'not_attached' }
  | { outcome: 'not_found' }
  | { outcome: 'invalid_input' }
  | { outcome: 'read_failed' }
  | { outcome: 'storage_failed' }
  | { outcome: 'update_failed' };

/** The seams, injectable for tests. */
export interface IssueReportScreenshotServiceDeps {
  reports?: Pick<typeof issueReportRepository, 'findScreenshotStateForUser' | 'clearScreenshot'>;
  storage?: Pick<typeof issueReportScreenshotStorageRepository, 'remove'>;
  audit?: (entry: Parameters<AuditTrailService['log']>[0]) => Promise<unknown>;
  logger?: Logger;
}

/** Delete one report's screenshot. Never throws. */
export async function deleteIssueReportScreenshot(
  input: { reportId: string; ownerUserId: string; actorUserId: string },
  deps: IssueReportScreenshotServiceDeps = {},
): Promise<DeleteIssueReportScreenshotOutcome> {
  const reports = deps.reports ?? issueReportRepository;
  const storage = deps.storage ?? issueReportScreenshotStorageRepository;
  const audit = deps.audit ?? ((entry) => AuditTrailService.getInstance().log(entry));
  const logger = deps.logger ?? defaultLogger;
  const { reportId, ownerUserId, actorUserId } = input;

  let path: string;
  try {
    path = issueReportScreenshotPath(ownerUserId, reportId);
  } catch {
    return { outcome: 'invalid_input' };
  }

  const read = await reports.findScreenshotStateForUser(reportId, ownerUserId);
  if (read.error) {
    logger.error({ reportId, ownerUserId, code: 'issue_report_screenshot_read_failed' }, 'Screenshot delete: the report could not be read');
    return { outcome: 'read_failed' };
  }
  if (!read.data) return { outcome: 'not_found' };
  const report = read.data;

  const removed = await storage.remove(ownerUserId, reportId);
  if (removed.error) {
    logger.error({ reportId, ownerUserId, code: 'issue_report_screenshot_storage_failed' }, 'Screenshot delete: the object could not be removed; the row is unchanged');
    return { outcome: 'storage_failed' };
  }

  if (report.screenshot_path === null) {
    logger.info({ reportId, ownerUserId, orphanRemoved: removed.data?.removed ?? false }, 'Screenshot delete: nothing recorded on the report');
    return { outcome: 'not_attached' };
  }

  const cleared = await reports.clearScreenshot({ reportId, userId: ownerUserId, path: report.screenshot_path });
  if (cleared.error) {
    logger.error({ reportId, ownerUserId, code: 'issue_report_screenshot_update_failed' }, 'Screenshot delete: the object is gone but the row could not be cleared');
    return { outcome: 'update_failed' };
  }
  if (!cleared.data?.cleared) return { outcome: 'not_attached' };

  if (report.screenshot_path !== path) {
    // The CHECK of 20261137 makes this unreachable; recorded if it ever happens.
    logger.warn({ reportId, ownerUserId, code: 'issue_report_screenshot_path_unexpected' }, 'Screenshot delete: the stored path was not the built one');
  }

  // SA CR-4: AWAITED, so a caller that passes a flushing audit (the admin route
  // passes `logAndFlush`) has the row written before it answers. A failure is
  // caught and logged; it never undoes or fails the delete.
  try {
    await Promise.resolve(
      audit({
        action: AUDIT_EVENTS.BOS_ISSUE_REPORT_SCREENSHOT_DELETED,
        // Admin side SA RC-5: the owner-hidden admin type (migration 20261163),
        // written against the owner's account with the admin as actor, so the row
        // goes with the account and matches the status-change entries.
        entityType: 'issue_report_admin',
        entityId: reportId,
        userId: ownerUserId,
        actorId: actorUserId,
        resourceName: report.reference,
        details: { reference: report.reference },
        severity: 'info',
      }),
    ).catch((err: unknown) => logger.error({ err, reportId }, 'Audit failed: screenshot deleted'));
  } catch (err) {
    // A synchronous throw from the audit must not break "never throws".
    logger.error({ err, reportId }, 'Audit failed: screenshot deleted');
  }

  logger.info({ reportId, ownerUserId, actorUserId, outcome: 'deleted' }, 'Issue report screenshot deleted');
  return { outcome: 'deleted' };
}
