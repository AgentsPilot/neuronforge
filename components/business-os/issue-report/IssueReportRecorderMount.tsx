'use client';

/**
 * Installs the "Report an issue" recorder once per page (user side workplan
 * BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md task C.2; requirement 2.2:
 * "one read-only fetch observer installed once by the Business OS layout
 * behind the M2 flag").
 *
 * Rendered by the layout only when M2 is open for the account (server
 * decision, RC-2). Draws nothing. Installing is idempotent, so a StrictMode
 * double mount or a navigation that remounts it changes nothing. It is never
 * uninstalled: the layout stays mounted across navigation, and the buffer is
 * what lets a report explain an error from the page before.
 */

import { useEffect } from 'react';
import { installIssueReportRecorder } from '@/lib/business-os/issue-reports/issueReportRecorder';

export function IssueReportRecorderMount() {
  useEffect(() => {
    if (typeof window === 'undefined') return;
    installIssueReportRecorder(window);
  }, []);
  return null;
}
