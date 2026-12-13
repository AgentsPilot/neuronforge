'use client';

/**
 * The server-evaluated "Report an issue" access, made readable to Business OS
 * pages (admin side workplan BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md
 * D-19, E.2; SA Q-S4: approved as an extension of the layout's existing
 * provider pattern, like `LanguageProvider initial`).
 *
 * The conditions SA set: it carries only the access booleans the layout
 * already decided on the server (never a `NEXT_PUBLIC_` reader); with no
 * provider it answers the closed value (all false); it has no setter, so a
 * page can never turn a switch on; and every route behind it checks its own
 * switch again (the My reports route answers 404 when off).
 */

import { createContext, useContext, type ReactNode } from 'react';

import {
  ISSUE_REPORTING_CLOSED,
  type IssueReportingAccess,
} from '@/lib/business-os/issue-reports/issueReportAccessView';

const IssueReportingAccessContext = createContext<IssueReportingAccess>(ISSUE_REPORTING_CLOSED);

export function IssueReportingAccessProvider({ value, children }: { value: IssueReportingAccess; children: ReactNode }) {
  return <IssueReportingAccessContext.Provider value={value}>{children}</IssueReportingAccessContext.Provider>;
}

/** The access the layout decided for this session; closed outside the provider. */
export function useIssueReportingAccess(): IssueReportingAccess {
  return useContext(IssueReportingAccessContext);
}
