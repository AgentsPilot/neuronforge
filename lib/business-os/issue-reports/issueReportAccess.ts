// lib/business-os/issue-reports/issueReportAccess.ts
//
// Business OS "Report an issue", user side (workplan
// BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md D-2, D-3; SA Q-S3, Q-S4;
// requirement §1.2 Flags row, CR-14): who may use each part of the feature.
//
// Three switches, three pilot allow-lists, ONE parser:
//
//   - M1, the form:      BUSINESS_OS_ISSUE_REPORTING_ENABLED
//                        + BUSINESS_OS_ISSUE_REPORTING_PILOT_ACCOUNTS
//   - M2, the context:   BUSINESS_OS_ISSUE_REPORT_CONTEXT_ENABLED
//                        + BUSINESS_OS_ISSUE_REPORT_CONTEXT_PILOT_ACCOUNTS
//   - the screenshot:    BUSINESS_OS_ISSUE_REPORT_SCREENSHOT_ENABLED
//                        + BUSINESS_OS_ISSUE_REPORT_SCREENSHOT_PILOT_ACCOUNTS
//   - My reports (3.2):  BUSINESS_OS_ISSUE_REPORT_MY_REPORTS_ENABLED
//                        + BUSINESS_OS_ISSUE_REPORT_MY_REPORTS_PILOT_ACCOUNTS
//                        (admin side workplan E.1, SA RC-R8 d)
//
// A list that is unset or blank lets every account through once its switch is
// on. A list that is set always restricts: with no valid account id it lets
// nobody through (the boost precedent, `parseBoostTestAccounts`, SA CR-2 of
// that slice). Context and screenshot are the INTERSECTION with M1: each is
// open only when M1 is open for the same account (SA Q-S4).
//
// The routes call these after the session read (D-3), so an account outside a
// list gets the same 404 a switched-off feature gives. The layout calls them
// to decide whether to draw the button at all (RC-2). Nothing here is ever
// read by the browser.
//
// SERVER-ONLY. No backslash escape appears in this file: lib/ is scanned by Tailwind.

import 'server-only';

import { parseBoostTestAccounts } from '@/lib/business-os/boost/boostCheckoutAccess';
import {
  isIssueReportContextEnabled,
  isIssueReportMyReportsEnabled,
  isIssueReportScreenshotEnabled,
  isIssueReportingEnabled,
} from '@/lib/utils/featureFlags';

/** The allow-list variable of each switch. Typed constants, never built from input. */
export const ISSUE_REPORT_PILOT_LIST_VARIABLES = {
  reporting: 'BUSINESS_OS_ISSUE_REPORTING_PILOT_ACCOUNTS',
  context: 'BUSINESS_OS_ISSUE_REPORT_CONTEXT_PILOT_ACCOUNTS',
  screenshot: 'BUSINESS_OS_ISSUE_REPORT_SCREENSHOT_PILOT_ACCOUNTS',
  myReports: 'BUSINESS_OS_ISSUE_REPORT_MY_REPORTS_PILOT_ACCOUNTS',
} as const;

export type IssueReportFeature = keyof typeof ISSUE_REPORT_PILOT_LIST_VARIABLES;

/**
 * Is this account on the list for `feature`? True when the list is unset or
 * blank; false for a malformed account id. Uses the boost parser as is: the
 * same rule (valid lower-case uuids only) and no logger, so its once-only
 * warning state is not touched.
 */
/**
 * The raw list of one feature. Each variable is read by its literal name, so
 * the environment catalogue's drift guard can see the read (QA S-11).
 */
function rawPilotList(feature: IssueReportFeature): string | undefined {
  switch (feature) {
    case 'reporting':
      return process.env.BUSINESS_OS_ISSUE_REPORTING_PILOT_ACCOUNTS;
    case 'context':
      return process.env.BUSINESS_OS_ISSUE_REPORT_CONTEXT_PILOT_ACCOUNTS;
    case 'screenshot':
      return process.env.BUSINESS_OS_ISSUE_REPORT_SCREENSHOT_PILOT_ACCOUNTS;
    case 'myReports':
      return process.env.BUSINESS_OS_ISSUE_REPORT_MY_REPORTS_PILOT_ACCOUNTS;
    default: {
      const unreachable: never = feature;
      throw new Error(`Unknown issue report feature: ${String(unreachable)}`);
    }
  }
}

export function isOnIssueReportPilotList(feature: IssueReportFeature, accountId: string): boolean {
  const list = parseBoostTestAccounts(rawPilotList(feature));
  if (list === null) return true;
  return typeof accountId === 'string' && list.has(accountId.toLowerCase());
}

/** M1: the switch is on AND the account is on its list. */
export function isIssueReportingOpenFor(accountId: string): boolean {
  return isIssueReportingEnabled() && isOnIssueReportPilotList('reporting', accountId);
}

/** M2: open only where M1 is open too (intersection, SA Q-S4). */
export function isIssueReportContextOpenFor(accountId: string): boolean {
  return (
    isIssueReportingOpenFor(accountId) &&
    isIssueReportContextEnabled() &&
    isOnIssueReportPilotList('context', accountId)
  );
}

/** My reports (3.2): open only where M1 is open too (intersection, SA RC-R8 d). */
export function isIssueReportMyReportsOpenFor(accountId: string): boolean {
  return (
    isIssueReportingOpenFor(accountId) &&
    isIssueReportMyReportsEnabled() &&
    isOnIssueReportPilotList('myReports', accountId)
  );
}

/** The screenshot: open only where M1 is open too (intersection, SA Q-S4). */
export function isIssueReportScreenshotOpenFor(accountId: string): boolean {
  return (
    isIssueReportingOpenFor(accountId) &&
    isIssueReportScreenshotEnabled() &&
    isOnIssueReportPilotList('screenshot', accountId)
  );
}
