/**
 * GET /api/business-os/issue-reports/mine — the owner's "My reports"
 * (admin side workplan BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md
 * D-20, E.4; requirement 3.2, section 7, section 15.6; SA RC-R8 d, RC-R9, Q-S4).
 *
 * Order (the user side D-3 order): switch off → 404 before the session; no
 * session → 401; off the pilot list → 404; any query key → 400. Then the
 * account's own reports, newest first, at most 50, read through a repository
 * that selects only reference, created_at, message, status and category,
 * scoped by the session's user id. Each row goes out with its customer label
 * id from the one mapping function (RC-R9), the message cut to 120 code
 * points, and the account's time zone for the dates (null = the browser's,
 * display only). No close reason, no who-changed-it, no screenshot, no context.
 * Logs carry the account id and a count; never a message.
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

import { getUser } from '@/lib/auth';
import { createLogger } from '@/lib/logger';
import { isIssueReportingEnabled, isIssueReportMyReportsEnabled } from '@/lib/utils/featureFlags';
import { isIssueReportMyReportsOpenFor } from '@/lib/business-os/issue-reports/issueReportAccess';
import { issueReportCustomerStatus } from '@/lib/business-os/issue-reports/issueReportModel';
import { issueReportRepository } from '@/lib/repositories/IssueReportRepository';
import { userPreferencesRepository } from '@/lib/repositories/UserPreferencesRepository';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const logger = createLogger({ module: 'IssueReportMyReportsAPI' });

/** Code points of each message shown in the list (one line, cut with an ellipsis). */
export const MY_REPORTS_EXCERPT_LENGTH = 120;

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

/** No options: any key is refused. */
const MineQuerySchema = z.object({}).strict();

function notFound() {
  return NextResponse.json({ success: false, error: 'Not found' }, { status: 404, headers: NO_STORE });
}

function excerpt(message: string): string {
  const points = Array.from(message.replace(/\s+/g, ' ').trim());
  return points.length > MY_REPORTS_EXCERPT_LENGTH ? `${points.slice(0, MY_REPORTS_EXCERPT_LENGTH).join('')}…` : points.join('');
}

export async function GET(request: NextRequest) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId });

  // Off: the same 404 to everyone, before the session (SA Q-S3 order).
  if (!isIssueReportingEnabled() || !isIssueReportMyReportsEnabled()) return notFound();

  let user: Awaited<ReturnType<typeof getUser>> = null;
  try {
    user = await getUser();
  } catch (err) {
    requestLogger.warn({ err }, 'My reports: the session could not be read');
  }
  if (!user) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401, headers: NO_STORE });
  }
  if (!isIssueReportMyReportsOpenFor(user.id)) return notFound();

  // The query takes nothing (CLAUDE.md rule 2, SA CR-9): a strict empty object.
  if (!MineQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams.entries())).success) {
    return NextResponse.json({ success: false, error: 'This request takes no options.' }, { status: 400, headers: NO_STORE });
  }

  try {
    const [reports, zone] = await Promise.all([
      issueReportRepository.listMyReportsForUser(user.id),
      userPreferencesRepository.findTimezone(user.id),
    ]);
    if (reports.error || !reports.data) {
      requestLogger.error({ userId: user.id, err: reports.error }, 'My reports read failed');
      return NextResponse.json(
        {
          success: false,
          error: 'We could not load your reports. Try again.',
          details: process.env.NODE_ENV === 'development' ? reports.error?.message : undefined,
        },
        { status: 500, headers: NO_STORE },
      );
    }
    const rows = reports.data.map((row) => ({
      reference: row.reference,
      createdAt: row.created_at,
      excerpt: excerpt(row.message),
      statusLabel: issueReportCustomerStatus(row.status, row.category),
    }));
    requestLogger.info({ userId: user.id, rows: rows.length }, 'My reports served');
    return NextResponse.json(
      { success: true, data: { rows, timezone: zone.error ? null : zone.data ?? null } },
      { headers: NO_STORE },
    );
  } catch (err) {
    requestLogger.error({ err, userId: user.id }, 'My reports read threw');
    return NextResponse.json({ success: false, error: 'We could not load your reports. Try again.' }, { status: 500, headers: NO_STORE });
  }
}
