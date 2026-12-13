// lib/business-os/issue-reports/issueReportAccessView.ts
//
// Business OS "Report an issue", user side (workplan
// BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md D-1, D-4; SA RC-2, Q-S2):
// what the server layout tells the header about this feature. Decided on the
// server, passed down as one prop, never read from a `NEXT_PUBLIC_` variable.
//
// PURE on purpose: no imports, so the client header can import the type and
// the closed value without pulling server code into the browser bundle.

/** The header's one prop for the feature. Every field false = no button. */
export interface IssueReportingAccess {
  /** M1 open for this account: draw the button and allow the form. */
  enabled: boolean;
  /** M2 open: gather and show the technical details. Never true when `enabled` is false. */
  contextEnabled: boolean;
  /** The screenshot open. Never true when `enabled` is false. */
  screenshotEnabled: boolean;
  /** My reports in Settings › Help (admin side E.2, SA Q-S4). Never true when `enabled` is false. */
  myReportsEnabled: boolean;
  /**
   * The account has a usable login email, so the "We got it" email will go
   * out (G-6). False for a phone-only or closed account: the form then makes
   * no email promise.
   */
  canEmailCopy: boolean;
  /**
   * The account's own id, shortened for the "Account ID" row ("3f9c…a12e",
   * mockup M-15). Empty when closed. The account's own id, so nothing new is
   * revealed to it.
   */
  accountIdShort: string;
}

/** The answer for no session, a failed read, or the switch off. */
export const ISSUE_REPORTING_CLOSED: IssueReportingAccess = Object.freeze({
  enabled: false,
  contextEnabled: false,
  screenshotEnabled: false,
  myReportsEnabled: false,
  canEmailCopy: false,
  accountIdShort: '',
});

/** "3f9c…a12e": the first and last four characters of an id. */
export function shortIssueReportAccountId(id: string): string {
  if (typeof id !== 'string' || id.length <= 9) return typeof id === 'string' ? id : '';
  return `${id.slice(0, 4)}…${id.slice(-4)}`;
}
