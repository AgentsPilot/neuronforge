/**
 * POST /api/admin/issue-reports/[reference]/status — a person on duty sets a
 * report's status or category (workplan BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md
 * D-9, D-10, D-11; requirement 3.1, section 5.2, RC-R7 a to f; SA RC-3, RC-4,
 * RC-5, RC-10, RC-11).
 *
 * Order: `requireAdmin` (first statement) → the reference pattern (400) →
 * strict Zod, a discriminated union over the five moves, each with `expected:
 * { status, category }` (400; `actioned` is in no enum) → the report read by
 * reference across accounts (404), which gives the report id and its OWNER id
 * (never a request field) → `issueReportTransition` (400 move_not_allowed or
 * same_category; nothing written) → one compare-and-set on id + owner +
 * expected status + expected category (0 rows: re-read, 404 if gone, else 409
 * stale) → the audit row, then a bounded flush (a failed flush never fails the
 * 200, RC-10) → 200 with the new state.
 *
 * The audit row: BOS_ISSUE_REPORT_STATUS_CHANGED, entity 'issue_report_admin'
 * (owner-hidden, migration 20261163), id = the report, user = the owner, actor
 * = the admin, details { reference, from, to, category, reason } only.
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

import { requireAdmin } from '@/lib/admin/requireAdminRoute';
import { createLogger } from '@/lib/logger';
import { logAndFlush } from '@/lib/audit/boundedAuditFlush';
import { AUDIT_EVENTS } from '@/lib/audit/events';
import {
  ISSUE_REPORT_CATEGORY_HINTS,
  ISSUE_REPORT_CLOSED_REASONS,
  ISSUE_REPORT_STATUSES,
} from '@/lib/business-os/issue-reports/issueReportModel';
import {
  issueReportTransition,
  type IssueReportHandlingAction,
} from '@/lib/business-os/issue-reports/issueReportHandling';
import { adminIssueReportsRepository } from '@/lib/repositories/AdminIssueReportsRepository';
import {
  BAD_REFERENCE,
  NO_STORE,
  REPORT_NOT_FOUND,
  adminIssueReportError,
  referenceOf,
} from '@/lib/admin/issueReports/issueReportAdminRoute';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const logger = createLogger({ module: 'AdminIssueReportStatusAPI' });

export const STALE_REPORT = 'Someone else changed this report. Reload to see the latest.';
export const MOVE_NOT_ALLOWED = 'That change is not allowed from this status.';
export const SAME_CATEGORY = 'The report already has this category.';
export const INVALID_MOVE_BODY = 'This change is not valid.';
export const WRITE_FAILED = 'Could not save the change. Try again.';

const Expected = z
  .object({
    status: z.enum(ISSUE_REPORT_STATUSES),
    category: z.enum(ISSUE_REPORT_CATEGORY_HINTS).nullable(),
  })
  .strict();

/** RC-R7 e: five moves, no `actioned`; RC-4: categories and reasons from the model's own lists. */
export const StatusBodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start_review'), expected: Expected }).strict(),
  z.object({ action: z.literal('set_category'), category: z.enum(ISSUE_REPORT_CATEGORY_HINTS), expected: Expected }).strict(),
  z.object({ action: z.literal('resolve'), expected: Expected }).strict(),
  z.object({ action: z.literal('close'), reason: z.enum(ISSUE_REPORT_CLOSED_REASONS), expected: Expected }).strict(),
  z.object({ action: z.literal('reopen'), expected: Expected }).strict(),
]);

function moveOf(body: z.infer<typeof StatusBodySchema>): IssueReportHandlingAction {
  switch (body.action) {
    case 'set_category':
      return { action: 'set_category', category: body.category };
    case 'close':
      return { action: 'close', reason: body.reason };
    default:
      return { action: body.action };
  }
}

export async function POST(request: NextRequest, { params }: { params: { reference: string } }) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId });

  const gate = await requireAdmin(requestLogger);
  if (gate instanceof NextResponse) return gate;
  const adminId = gate.user.id;

  const reference = referenceOf(params?.reference);
  if (!reference) return adminIssueReportError(400, BAD_REFERENCE, 'invalid_reference');

  const raw: unknown = await request.json().catch(() => undefined);
  const parsed = StatusBodySchema.safeParse(raw);
  if (!parsed.success) {
    requestLogger.warn({ adminUserId: adminId }, 'Rejected an issue report status change with invalid input');
    return adminIssueReportError(400, INVALID_MOVE_BODY, 'invalid_input', parsed.error.issues[0]?.message);
  }
  const body = parsed.data;
  const context = { correlationId, adminId };

  try {
    const read = await adminIssueReportsRepository.readReportByReferenceAllAccounts(context, reference);
    if (read.error) return adminIssueReportError(500, WRITE_FAILED, 'read_failed', read.error.message);
    if (!read.data) return adminIssueReportError(404, REPORT_NOT_FOUND, 'not_found');
    const report = read.data;

    // The move is judged from what the PAGE saw; the write then proves it is still true.
    const transition = issueReportTransition(
      { status: body.expected.status, category: body.expected.category, closedReason: null },
      moveOf(body),
    );
    if (!transition.ok) {
      requestLogger.info({ adminUserId: adminId, reportId: report.id, code: transition.code }, 'Issue report move refused');
      return transition.code === 'same_category'
        ? adminIssueReportError(400, SAME_CATEGORY, 'same_category')
        : adminIssueReportError(400, MOVE_NOT_ALLOWED, 'move_not_allowed');
    }

    const at = new Date().toISOString();
    const write = await adminIssueReportsRepository.setStatusAllAccounts(context, {
      reportId: report.id,
      ownerUserId: report.user_id,
      expected: body.expected,
      next: transition.next,
      at,
    });
    if (write.error || !write.data) return adminIssueReportError(500, WRITE_FAILED, 'write_failed', write.error?.message);

    if (!write.data.won) {
      const again = await adminIssueReportsRepository.readReportByReferenceAllAccounts(context, reference);
      if (!again.error && !again.data) return adminIssueReportError(404, REPORT_NOT_FOUND, 'not_found');
      requestLogger.info({ adminUserId: adminId, reportId: report.id }, 'Issue report move lost to a newer change');
      return adminIssueReportError(409, STALE_REPORT, 'stale');
    }

    // CR-8, RC-R7 f, SA RC-5 / RC-10: never fails the change.
    try {
      await logAndFlush(
        {
          action: AUDIT_EVENTS.BOS_ISSUE_REPORT_STATUS_CHANGED,
          entityType: 'issue_report_admin',
          entityId: report.id,
          userId: report.user_id,
          actorId: adminId,
          resourceName: report.reference,
          details: {
            reference: report.reference,
            from: body.expected.status,
            to: transition.next.status,
            category: transition.next.category,
            reason: transition.next.closedReason,
          },
          severity: 'info',
        },
        requestLogger,
        { reason: 'issue report status change', continues: 'the change stands' },
      );
    } catch (err) {
      requestLogger.error({ err, adminUserId: adminId, reportId: report.id }, 'Audit failed: issue report status change');
    }

    requestLogger.info(
      { adminUserId: adminId, reportId: report.id, from: body.expected.status, to: transition.next.status },
      'Issue report status changed',
    );
    return NextResponse.json(
      {
        success: true,
        data: {
          status: transition.next.status,
          category: transition.next.category,
          closedReason: transition.next.closedReason,
          statusChangedAt: at,
        },
      },
      { headers: NO_STORE },
    );
  } catch (err) {
    requestLogger.error({ err, adminUserId: adminId }, 'Issue report status change threw');
    return adminIssueReportError(500, WRITE_FAILED, 'write_failed');
  }
}
