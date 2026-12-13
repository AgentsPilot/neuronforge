/**
 * What the Issue reports routes answer (workplan
 * BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md D-5, D-7). The detail is
 * the server's `IssueReportDetailView`, imported as a type only, so no server
 * code reaches the browser.
 */

import type { IssueReportCategoryHint, IssueReportStatus } from '@/lib/business-os/issue-reports/issueReportModel';
export type { IssueReportDetailView } from '@/lib/admin/issueReports/issueReportDetailView';

export interface IssueReportListRow {
  id: string;
  reference: string;
  /** The reporter's profile name, or null ("No name"). */
  reporterName: string | null;
  /** The reporter's live login email, or null ("No email on record"). */
  reporterEmail: string | null;
  createdAt: string;
  excerpt: string;
  status: IssueReportStatus;
  category: IssueReportCategoryHint | null;
  hasPicture: boolean;
}

export interface IssueReportListPayload {
  rows: IssueReportListRow[];
  total: number;
  page: number;
  pageSize: number;
  waiting: number;
  /** SA CR-7: false when the email lookup failed for this page. */
  emailsRead: boolean;
}
