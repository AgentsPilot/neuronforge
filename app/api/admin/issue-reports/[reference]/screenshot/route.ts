/**
 * /api/admin/issue-reports/[reference]/screenshot — view and delete a report's
 * picture (workplan BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md D-13,
 * D-14; requirement 2.4a, SG-12, SG-14, D-3; SA RC-8, RC-10, Q-S5).
 *
 * Both handlers: `requireAdmin` first; the reference checked against the
 * pattern before any read; the report read by reference across accounts, so
 * the report id and its owner id come from the server, never the request.
 *
 * GET mints a signed URL living at most 300 s through the storage repository
 * and answers `{ url, expiresAt }`, `expiresAt` from the server clock.
 * `Cache-Control: no-store`. Not audited (SA Q-S5); one info line with the
 * admin, the report and the outcome. The URL is never logged or put in an
 * error body.
 *
 * DELETE calls `deleteIssueReportScreenshot` (storage object first, then the
 * row; idempotent). A picture already gone answers 200 `{ alreadyGone: true }`.
 * A storage or update failure answers 502 and leaves the path set, so a retry
 * works. The service's audit row goes through an awaited, bounded
 * `logAndFlush` passed in by this route (SA CR-4), so the drawer's re-read
 * names who deleted it; a failed flush is logged and the response is still
 * 200 (SA RC-10).
 */

import { NextRequest, NextResponse } from 'next/server';

import { requireAdmin } from '@/lib/admin/requireAdminRoute';
import { createLogger } from '@/lib/logger';
import { logAndFlush } from '@/lib/audit/boundedAuditFlush';
import { adminIssueReportsRepository } from '@/lib/repositories/AdminIssueReportsRepository';
import {
  ISSUE_REPORT_SCREENSHOT_SIGNED_URL_MAX_SECONDS,
  issueReportScreenshotStorageRepository,
} from '@/lib/repositories/IssueReportScreenshotStorageRepository';
import { deleteIssueReportScreenshot } from '@/lib/business-os/issue-reports/issueReportScreenshotService';
import {
  BAD_REFERENCE,
  NO_STORE,
  REPORT_NOT_FOUND,
  adminIssueReportError,
  referenceOf,
} from '@/lib/admin/issueReports/issueReportAdminRoute';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const logger = createLogger({ module: 'AdminIssueReportScreenshotAPI' });

export const NO_PICTURE = 'This report has no screenshot.';
export const DELETE_FAILED = 'Could not delete the screenshot. Try again.';

export async function GET(request: NextRequest, { params }: { params: { reference: string } }) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId });

  const gate = await requireAdmin(requestLogger);
  if (gate instanceof NextResponse) return gate;
  const adminId = gate.user.id;

  const reference = referenceOf(params?.reference);
  if (!reference) return adminIssueReportError(400, BAD_REFERENCE, 'invalid_reference');

  try {
    const read = await adminIssueReportsRepository.readReportByReferenceAllAccounts({ correlationId, adminId }, reference);
    if (read.error) return adminIssueReportError(500, 'Could not read this report. Try again in a moment.', 'read_failed');
    if (!read.data) return adminIssueReportError(404, REPORT_NOT_FOUND, 'not_found');
    if (!read.data.hasPicture) {
      requestLogger.info({ adminUserId: adminId, reportId: read.data.id, outcome: 'no_picture' }, 'Issue report screenshot link refused');
      return adminIssueReportError(404, NO_PICTURE, 'no_picture');
    }

    const signed = await issueReportScreenshotStorageRepository.createSignedUrl(
      read.data.user_id,
      read.data.id,
      ISSUE_REPORT_SCREENSHOT_SIGNED_URL_MAX_SECONDS,
    );
    if (signed.error || !signed.data) {
      requestLogger.warn({ adminUserId: adminId, reportId: read.data.id, outcome: 'sign_failed' }, 'Issue report screenshot link failed');
      return adminIssueReportError(502, 'Could not open the screenshot. Try again.', 'sign_failed');
    }
    const expiresAt = new Date(Date.now() + signed.data.expiresInSeconds * 1000).toISOString();
    // Q-S5: logged, not audited. Never the URL.
    requestLogger.info({ adminUserId: adminId, reportId: read.data.id, outcome: 'signed' }, 'Issue report screenshot link served');
    return NextResponse.json({ success: true, data: { url: signed.data.url, expiresAt } }, { headers: NO_STORE });
  } catch (err) {
    requestLogger.error({ err, adminUserId: adminId }, 'Issue report screenshot link threw');
    return adminIssueReportError(500, 'Could not open the screenshot. Try again.', 'sign_failed');
  }
}

export async function DELETE(request: NextRequest, { params }: { params: { reference: string } }) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId });

  const gate = await requireAdmin(requestLogger);
  if (gate instanceof NextResponse) return gate;
  const adminId = gate.user.id;

  const reference = referenceOf(params?.reference);
  if (!reference) return adminIssueReportError(400, BAD_REFERENCE, 'invalid_reference');

  try {
    const read = await adminIssueReportsRepository.readReportByReferenceAllAccounts({ correlationId, adminId }, reference);
    if (read.error) return adminIssueReportError(502, DELETE_FAILED, 'read_failed');
    if (!read.data) return adminIssueReportError(404, REPORT_NOT_FOUND, 'not_found');

    // SA CR-4: the service awaits this audit, so the "deleted by" row is
    // written (bounded flush) before the response; it never rejects.
    const result = await deleteIssueReportScreenshot(
      {
        reportId: read.data.id,
        ownerUserId: read.data.user_id,
        actorUserId: adminId,
      },
      {
        audit: (entry) =>
          logAndFlush(entry, requestLogger, { reason: 'issue report screenshot delete', continues: 'the delete stands' }),
      },
    );
    requestLogger.info({ adminUserId: adminId, reportId: read.data.id, outcome: result.outcome }, 'Issue report screenshot delete');

    switch (result.outcome) {
      case 'deleted':
        // SA RC-10 / CR-4: the audit row was flushed inside the service call above;
        // a failed flush was logged there and never fails the delete.
        return NextResponse.json({ success: true, data: { alreadyGone: false } }, { headers: NO_STORE });
      case 'not_attached':
        return NextResponse.json({ success: true, data: { alreadyGone: true } }, { headers: NO_STORE });
      case 'not_found':
        return adminIssueReportError(404, REPORT_NOT_FOUND, 'not_found');
      case 'invalid_input':
      case 'read_failed':
      case 'storage_failed':
      case 'update_failed':
        return adminIssueReportError(502, DELETE_FAILED, result.outcome);
      default: {
        const unreachable: never = result;
        throw new Error(`Unhandled screenshot delete outcome: ${String(unreachable)}`);
      }
    }
  } catch (err) {
    requestLogger.error({ err, adminUserId: adminId }, 'Issue report screenshot delete threw');
    return adminIssueReportError(502, DELETE_FAILED, 'delete_threw');
  }
}
