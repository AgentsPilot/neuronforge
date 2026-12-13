/**
 * GET /api/admin/issue-reports/[reference] — one report for the admin drawer
 * (workplan BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md D-3, D-7, D-8,
 * D-12, D-24; requirement 2.4a, section 15.5; SA RC-6, RC-8).
 *
 * `requireAdmin` first. The reference is checked against the pattern before any
 * read (400). The report is read by reference across accounts; its owner id
 * comes from that read and drives the outbox read and the live email lookup.
 * The payload is built by `buildIssueReportDetailView`: never the storage path,
 * a signed URL, the outbox error text or raw context. `Cache-Control: no-store`.
 * Logs carry ids and outcomes, never the message, the email or context.
 */

import { NextRequest, NextResponse } from 'next/server';

import { requireAdmin } from '@/lib/admin/requireAdminRoute';
import { createLogger } from '@/lib/logger';
import { adminIssueReportsRepository } from '@/lib/repositories/AdminIssueReportsRepository';
import { authAccountRepository } from '@/lib/repositories/AuthAccountRepository';
import { userProfileRepository } from '@/lib/repositories/UserProfileRepository';
import { issueReportAccountEmailState } from '@/lib/email/templates/issue-report-support';
import {
  actorIdsOf,
  buildIssueReportDetailView,
  type AccountEmailState,
} from '@/lib/admin/issueReports/issueReportDetailView';
import {
  BAD_REFERENCE,
  NO_STORE,
  REPORT_NOT_FOUND,
  adminIssueReportError,
  namesForActors,
  referenceOf,
} from '@/lib/admin/issueReports/issueReportAdminRoute';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const logger = createLogger({ module: 'AdminIssueReportDetailAPI' });

export async function GET(request: NextRequest, { params }: { params: { reference: string } }) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId });

  const gate = await requireAdmin(requestLogger);
  if (gate instanceof NextResponse) return gate;
  const adminId = gate.user.id;

  const reference = referenceOf(params?.reference);
  if (!reference) return adminIssueReportError(400, BAD_REFERENCE, 'invalid_reference');

  try {
    const context = { correlationId, adminId };
    const read = await adminIssueReportsRepository.readReportByReferenceAllAccounts(context, reference);
    if (read.error) {
      requestLogger.error({ adminUserId: adminId, err: read.error }, 'Issue report detail read failed');
      return adminIssueReportError(500, 'Could not read this report. Try again in a moment.', 'read_failed', read.error.message);
    }
    if (!read.data) return adminIssueReportError(404, REPORT_NOT_FOUND, 'not_found');
    const row = read.data;

    const [identity, outbox, audit] = await Promise.all([
      authAccountRepository.findUserIdentity(row.user_id),
      adminIssueReportsRepository.listOutboxForReportAllAccounts(context, row.id, row.user_id),
      adminIssueReportsRepository.latestHandlingEventsAllAccounts(context, row.id),
    ]);

    let accountEmail: string | null = null;
    let accountEmailState: AccountEmailState = 'unread';
    if (!identity.error) {
      accountEmail = identity.data?.email ?? null;
      accountEmailState = issueReportAccountEmailState(accountEmail).kind;
    }
    const auditRows = audit.error ? [] : audit.data ?? [];
    // One batched profile read for the reporter and the people named in the audit rows (SA RC-6, D-25).
    const names = await namesForActors([row.user_id, ...actorIdsOf(auditRows)], (ids) => userProfileRepository.findAdminNamesByIds(ids));

    const view = buildIssueReportDetailView({
      row,
      accountName: names.get(row.user_id) ?? null,
      accountEmail,
      accountEmailState,
      outbox: outbox.error ? null : outbox.data ?? [],
      audit: auditRows,
      names,
    });

    requestLogger.info(
      {
        adminUserId: adminId,
        reportId: row.id,
        identityRead: !identity.error,
        outboxRead: !outbox.error,
        auditRead: !audit.error,
      },
      'Issue report detail served',
    );
    return NextResponse.json({ success: true, data: view }, { headers: NO_STORE });
  } catch (err) {
    requestLogger.error({ err, adminUserId: adminId }, 'Issue report detail read threw');
    return adminIssueReportError(500, 'Could not read this report. Try again in a moment.', 'read_failed');
  }
}
