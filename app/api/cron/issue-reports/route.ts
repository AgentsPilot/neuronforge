/**
 * Drain the support-email outbox of Business OS problem reports (issue
 * reporting slice 1.3c; workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3_WORKPLAN.md
 * §11, §12, §16; requirement CR-2, CR-6, CR-18).
 *
 * Every 5 minutes (`vercel.json`, registered in `lib/cron/bosCronJobs.ts`).
 * Each stored report already has a `pending` support-email row, written in the
 * same transaction as the report (store first); this sends it to the
 * configured support mailbox. The work is `drainIssueReportOutbox`, which Drain
 * now on the admin Jobs & queues page also calls.
 *
 * FAIL CLOSED: `isAuthorizedCronRequest` refuses before any work, including
 * when `CRON_SECRET` is unset. `maxDuration` 60 s sits under the drain's 90 s
 * lease, so a run the platform kills is provably dead when its rows are reaped
 * (RC-6).
 *
 * The response and the log carry counts only. A throw is a 500 with a fixed
 * message and no details.
 *
 * Daily branch (issue reporting user side, workplan Phase I, SA RC-13): after
 * the drain, during one UTC hour a day, one bounded batch clears the captured
 * context of reports older than 90 days. It never throws and never changes
 * the response, so the drain's answer is unchanged. Screenshots are never
 * touched (kept until an admin deletes them).
 */

import { NextRequest, NextResponse } from 'next/server';
import { createLogger } from '@/lib/logger';
import { isAuthorizedCronRequest } from '@/lib/cron/cronAuth';
import { withCronRunRecord } from '@/lib/cron/cronRunRecorder';
import { drainIssueReportOutbox } from '@/lib/business-os/issue-reports/issueReportOutboxDrain';
import { runIssueReportContextRetention } from '@/lib/business-os/issue-reports/issueReportRetention';

const logger = createLogger({ module: 'IssueReportsCron' });

export const runtime = 'nodejs';
export const maxDuration = 60;

async function runJob(request: NextRequest) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId });

  if (!isAuthorizedCronRequest(request, logger)) {
    requestLogger.warn('Unauthorized issue reports cron request');
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }

  const startTime = Date.now();
  try {
    const result = await drainIssueReportOutbox();

    // Logged at info even when nothing happened: a queue that silently stops
    // draining looks identical to a queue with nothing in it.
    requestLogger.info({ ...result, durationMs: Date.now() - startTime }, 'Issue report outbox drained');

    // Daily branch: never throws, never changes the response.
    await runIssueReportContextRetention(requestLogger);
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    requestLogger.error({ err: error, durationMs: Date.now() - startTime }, 'Issue report outbox drain failed');
    return NextResponse.json({ success: false, error: 'Issue report outbox drain failed' }, { status: 500 });
  }
}

/**
 * Every proven Vercel cron run is recorded (admin reorganisation slice 5): the
 * counts of `BOS_CRON_JOBS['issue-reports']` are kept; recording never fails
 * the job. See lib/cron/cronRunRecorder.ts.
 */
export const GET = withCronRunRecord('issue-reports', runJob);
