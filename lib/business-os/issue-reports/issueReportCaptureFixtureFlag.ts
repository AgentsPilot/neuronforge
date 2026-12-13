/**
 * The server switch for the screenshot trial's fixture page (TEST ONLY; user
 * side workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md task E.1,
 * SA RC-10, N-5).
 *
 * `/business-os/dev/capture-fixture` answers 404 unless BOTH hold:
 *   - the deployment is not Production (`VERCEL_ENV !== 'production'`), and
 *   - `BUSINESS_OS_ISSUE_REPORT_CAPTURE_FIXTURE_ENABLED` is on.
 * The phones test it on a Preview deployment with the switch set, never on
 * localhost (localhost runs against the live database; the page itself reads
 * nothing from any database either way).
 *
 * **Default: off.** Server-only: no `NEXT_PUBLIC_` prefix. Imports only the
 * zero-import flag parser (the `upgradeModalDemoFlag.ts` precedent).
 *
 * TEST ONLY: remove with the fixture page once the screenshot is signed off.
 *
 * @module lib/business-os/issue-reports/issueReportCaptureFixtureFlag
 */

import { parseBooleanFlag } from '@/lib/utils/parseBooleanFlag';

/** True when the capture fixture page may render. Off by default, and always off on Production. */
export function isIssueReportCaptureFixtureEnabled(): boolean {
  if (process.env.VERCEL_ENV === 'production') return false;
  return parseBooleanFlag(process.env.BUSINESS_OS_ISSUE_REPORT_CAPTURE_FIXTURE_ENABLED, false);
}
