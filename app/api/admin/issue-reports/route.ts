/**
 * GET /api/admin/issue-reports — the admin "Issue reports" list
 * (workplan BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md D-3, D-5, D-6;
 * requirement 2.4a, 3.1).
 *
 * `requireAdmin` is the first statement: nothing is read before it. A
 * deliberate cross-account read through `AdminIssueReportsRepository`. Strict
 * Zod over the query: `status`, `category`, `picture`, `page`. Returns one
 * page (50 rows, newest first) with the total and the "waiting for a person"
 * count. Each row's message is cut to 120 code points on the server; the
 * storage path never leaves the server (a yes or no only). Logs carry counts.
 *
 * Who reported it (Offir 2026-12-13, D-25): the reporter's name (profiles,
 * the admin Users page's source) and live login email, read in ONE batched
 * lookup each for the owners of the rows on this page, never one per row. A
 * missing name is null ("No name"); no email or a closed account is null
 * ("No email on record"). A failed lookup leaves both null for the page and is
 * logged. Names and emails are never logged.
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

import { requireAdmin } from '@/lib/admin/requireAdminRoute';
import { createLogger } from '@/lib/logger';
import { ISSUE_REPORT_CATEGORY_HINTS } from '@/lib/business-os/issue-reports/issueReportModel';
import {
  ADMIN_ISSUE_REPORTS_PAGE_SIZE,
  adminIssueReportsRepository,
} from '@/lib/repositories/AdminIssueReportsRepository';
import { adminAccountEmailsRepository } from '@/lib/repositories/AdminAccountEmailsRepository';
import { userProfileRepository } from '@/lib/repositories/UserProfileRepository';
import { namesForActors, shownAccountEmail } from '@/lib/admin/issueReports/issueReportAdminRoute';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const logger = createLogger({ module: 'AdminIssueReportsListAPI' });

/** Code points kept of each message in the list (D-5). */
export const ADMIN_ISSUE_REPORT_EXCERPT_LENGTH = 120;

const STATUS_FILTERS = ['all', 'waiting', 'submitted', 'in_review', 'classified', 'resolved', 'closed'] as const;

const QuerySchema = z
  .object({
    status: z.enum(STATUS_FILTERS).default('all'),
    category: z.enum(['all', 'none', ...ISSUE_REPORT_CATEGORY_HINTS] as const).default('all'),
    picture: z.enum(['all', 'yes']).default('all'),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
  })
  .strict();

function excerpt(message: string): string {
  const points = Array.from(message.replace(/\s+/g, ' ').trim());
  return points.length > ADMIN_ISSUE_REPORT_EXCERPT_LENGTH
    ? `${points.slice(0, ADMIN_ISSUE_REPORT_EXCERPT_LENGTH).join('')}…`
    : points.join('');
}

export async function GET(request: NextRequest) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId });

  const gate = await requireAdmin(requestLogger);
  if (gate instanceof NextResponse) return gate;
  const adminId = gate.user.id;

  const params = Object.fromEntries(request.nextUrl.searchParams.entries());
  const parsed = QuerySchema.safeParse(params);
  if (!parsed.success) {
    requestLogger.warn({ adminUserId: adminId }, 'Rejected an issue report list read with invalid input');
    return NextResponse.json(
      {
        success: false,
        error: 'These filters are not valid.',
        details: process.env.NODE_ENV === 'development' ? parsed.error.issues[0]?.message : undefined,
      },
      { status: 400 },
    );
  }

  try {
    const context = { correlationId, adminId };
    const query = parsed.data;
    const [list, waiting] = await Promise.all([
      adminIssueReportsRepository.listReportsAllAccounts(context, query),
      adminIssueReportsRepository.countWaitingAllAccounts(context),
    ]);
    if (list.error || !list.data || waiting.error || waiting.data === null) {
      requestLogger.error({ adminUserId: adminId, err: list.error ?? waiting.error }, 'Issue report list read failed');
      return NextResponse.json(
        {
          success: false,
          error: 'Could not read issue reports. Try again in a moment.',
          details: process.env.NODE_ENV === 'development' ? (list.error ?? waiting.error)?.message : undefined,
        },
        { status: 500 },
      );
    }

    const owners = [...new Set(list.data.rows.map((row) => row.user_id))];
    const [names, emails] = await Promise.all([
      namesForActors(owners, (ids) => userProfileRepository.findAdminNamesByIds(ids)),
      adminAccountEmailsRepository.findEmailsByIdsAllAccounts(context, owners),
    ]);
    if (emails.error) requestLogger.warn({ adminUserId: adminId, owners: owners.length }, 'Reporter email lookup failed; the list shows no emails');

    const rows = list.data.rows.map((row) => ({
      id: row.id,
      reference: row.reference,
      reporterName: names.get(row.user_id) ?? null,
      reporterEmail: emails.data ? shownAccountEmail(emails.data.get(row.user_id)) : null,
      createdAt: row.created_at,
      excerpt: excerpt(row.message),
      status: row.status,
      category: row.category,
      hasPicture: row.hasPicture,
    }));
    requestLogger.info({ adminUserId: adminId, rows: rows.length, total: list.data.total }, 'Issue report list served');
    return NextResponse.json(
      {
        success: true,
        data: {
          rows,
          total: list.data.total,
          page: query.page,
          pageSize: ADMIN_ISSUE_REPORTS_PAGE_SIZE,
          waiting: waiting.data,
          // SA CR-7: false when the email lookup failed, so the page says so.
          emailsRead: !emails.error,
        },
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    requestLogger.error({ err, adminUserId: adminId }, 'Issue report list read threw');
    return NextResponse.json({ success: false, error: 'Could not read issue reports. Try again in a moment.' }, { status: 500 });
  }
}
