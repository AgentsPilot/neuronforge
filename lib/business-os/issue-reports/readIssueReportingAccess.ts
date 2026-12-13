// lib/business-os/issue-reports/readIssueReportingAccess.ts
//
// Business OS "Report an issue", user side (workplan
// BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md D-1, D-4; SA RC-2, Q-S2):
// the layout's one read for the header button, awaited in the layout's
// existing `Promise.all` and passed down as a prop.
//
// The guarantees:
//   1. Never rejects. Any failure is ISSUE_REPORTING_CLOSED, which draws no
//      button: the chrome of every page is the last place to show an error.
//   2. No extra round trip. With M1 switched off nothing is read at all. With
//      it on, `getUser` is the one the layout's other readers already called,
//      memoised per session (lib/auth.ts), and there is no database call
//      (SA Q-S2).
//   3. The session account only. No parameter.
//
// `canEmailCopy` uses the classifier the outbox drain uses for the "We got it"
// email (`issueReportAccountEmailState`), so the screen and the email skip
// always agree (G-6).
//
// SERVER-ONLY. No backslash escape appears in this file: lib/ is scanned by Tailwind.

import 'server-only';

import { getUser } from '@/lib/auth';
import { createLogger } from '@/lib/logger';
import { isIssueReportingEnabled } from '@/lib/utils/featureFlags';
import { issueReportAccountEmailState } from '@/lib/email/templates/issue-report-support';
import {
  isIssueReportContextOpenFor,
  isIssueReportMyReportsOpenFor,
  isIssueReportScreenshotOpenFor,
  isIssueReportingOpenFor,
} from '@/lib/business-os/issue-reports/issueReportAccess';
import {
  ISSUE_REPORTING_CLOSED,
  shortIssueReportAccountId,
  type IssueReportingAccess,
} from '@/lib/business-os/issue-reports/issueReportAccessView';

const logger = createLogger({ module: 'ReadIssueReportingAccess' });

export async function readIssueReportingAccess(): Promise<IssueReportingAccess> {
  try {
    // Off: no session read at all.
    if (!isIssueReportingEnabled()) return ISSUE_REPORTING_CLOSED;

    const user = await getUser();
    if (!user) return ISSUE_REPORTING_CLOSED;
    if (!isIssueReportingOpenFor(user.id)) return ISSUE_REPORTING_CLOSED;

    return {
      enabled: true,
      contextEnabled: isIssueReportContextOpenFor(user.id),
      screenshotEnabled: isIssueReportScreenshotOpenFor(user.id),
      myReportsEnabled: isIssueReportMyReportsOpenFor(user.id),
      // The classifier returns `{ kind }`; comparing the object itself with a
      // string was always false, so the form never promised the email copy
      // (found 2026-12-13 while adding My reports).
      canEmailCopy: issueReportAccountEmailState(user.email ?? null).kind === 'usable',
      accountIdShort: shortIssueReportAccountId(user.id),
    };
  } catch (error) {
    logger.warn({ err: error }, 'Issue reporting access unavailable; the header shows no Report an issue button');
    return ISSUE_REPORTING_CLOSED;
  }
}
