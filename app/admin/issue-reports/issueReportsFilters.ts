/**
 * The Issue reports filter state in the URL (workplan
 * BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md D-2, D-5; layout standard
 * §5.6; SA RC-7).
 *
 * `status`, `category`, `picture` and `page` are written to the URL, defaults
 * omitted, unknown values ignored (U-3, U-4). `report` is a ONE-SHOT inbound
 * key from the support email's "Open this report" link: page-only, accepted
 * only when it matches the reference pattern, removed by the hook's first
 * write and never written back (U-10, second recorded exception, SA RC-7).
 *
 * Module level, so the hook sees a stable spec.
 */

import { textFilter, type AdminFilterSpec } from '@/app/admin/components/layout/useAdminFilters';
import { ISSUE_REPORT_CATEGORY_HINTS, ISSUE_REPORT_REFERENCE_PATTERN } from '@/lib/business-os/issue-reports/issueReportModel';
import { ISSUE_REPORT_CATEGORY_WORDS } from '@/lib/business-os/issue-reports/issueReportHandling';

export const ISSUE_REPORT_STATUS_FILTERS = ['all', 'waiting', 'submitted', 'in_review', 'classified', 'resolved', 'closed'] as const;
// SA CR-8: built from the one category list, so a new category cannot be missed here.
export const ISSUE_REPORT_CATEGORY_FILTERS = ['all', 'none', ...ISSUE_REPORT_CATEGORY_HINTS] as const;
export const ISSUE_REPORT_PICTURE_FILTERS = ['all', 'yes'] as const;

export interface IssueReportsFilters {
  status: string;
  category: string;
  picture: string;
  page: string;
  /** One-shot: a reference to open once on arrival ('' = none). Page-only, never written. */
  report: string;
}

const oneOf = (values: readonly string[]) => (raw: string) => values.includes(raw);

export const ISSUE_REPORTS_FILTER_SPEC: AdminFilterSpec<IssueReportsFilters> = {
  status: textFilter({ key: 'status', defaultValue: 'all', isValid: oneOf(ISSUE_REPORT_STATUS_FILTERS) }),
  category: textFilter({ key: 'category', defaultValue: 'all', isValid: oneOf(ISSUE_REPORT_CATEGORY_FILTERS) }),
  picture: textFilter({ key: 'picture', defaultValue: 'all', isValid: oneOf(ISSUE_REPORT_PICTURE_FILTERS) }),
  page: textFilter({ key: 'page', defaultValue: '1', isValid: (raw) => /^[1-9][0-9]{0,3}$/.test(raw) }),
  report: textFilter({ key: 'report', defaultValue: '', pageOnly: true, isValid: (raw) => ISSUE_REPORT_REFERENCE_PATTERN.test(raw) }),
};

/** Noun phrase for the bar, the loading line and the fixed error copy. */
export const ISSUE_REPORTS_WHAT = 'issue reports';

export const STATUS_FILTER_WORDS: Record<(typeof ISSUE_REPORT_STATUS_FILTERS)[number], string> = {
  all: 'All',
  waiting: 'Waiting for a person',
  submitted: 'New',
  in_review: 'In review',
  classified: 'Sorted',
  resolved: 'Resolved',
  closed: 'Closed',
};

export const CATEGORY_FILTER_WORDS: Record<(typeof ISSUE_REPORT_CATEGORY_FILTERS)[number], string> = {
  all: 'All',
  none: 'Not set',
  ...ISSUE_REPORT_CATEGORY_WORDS,
};

/** The fixed words shown when an action fails (§5.10 shape). */
export const DELETE_SCREENSHOT_FAILED = 'Could not delete the screenshot. Try again.';
export const STATUS_CHANGE_FAILED = 'Could not save the change. Try again.';
export const DEEP_LINK_NOT_FOUND = 'The report in the link was not found. It may have been deleted with its account.';
