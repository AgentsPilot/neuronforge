// lib/business-os/issue-reports/issueReportArea.ts
//
// Issue reporting slice 1.2b (workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_2_WORKPLAN.md
// §5, SA Q4 option A; requirement SR-7, §4.1): the fixed map from a Business OS
// page to its lifecycle `area:*` label (DEVELOPMENT_LIFECYCLE §8.3).
//
// Only the decided labels are used, never a made-up one (SR-7). A page that no
// listed label fits gets NO area (null), which the column allows. New labels
// are a lifecycle decision, taken when M3 or M4 needs them. The value is the
// label without its `area:` prefix, as the `issue_reports_area_shape` CHECK
// expects.
//
// PURE on purpose: no imports, so a client component can read it too.
// No backslash escape appears in this file: lib/ is scanned by Tailwind.

/**
 * First path segment under `/business-os/` -> lifecycle area label.
 * `scheduling` has no page of its own today, so nothing maps to it yet.
 */
export const ISSUE_REPORT_AREA_BY_SEGMENT = Object.freeze({
  crm: 'crm',
  money: 'payments',
  // The older orders page: still reachable, and linked from outside the app.
  orders: 'payments',
  reports: 'insights',
} as const);

/** Every area this map can give; M3's triage enum can be built from it. */
export type IssueReportArea = (typeof ISSUE_REPORT_AREA_BY_SEGMENT)[keyof typeof ISSUE_REPORT_AREA_BY_SEGMENT];

/** The Business OS root segment a page must start with to get an area. */
const BUSINESS_OS_SEGMENT = 'business-os';

/**
 * The area of a page, or null when no listed label fits.
 *
 * Segment 1 must be `business-os` exactly and segment 2 a key of the map
 * exactly: case-sensitive, no prefix matching, so `/business-os/crmx` and
 * `/business-os-crm` are null. Deeper segments do not matter, and a trailing
 * slash is tolerated.
 */
export function issueReportAreaOf(page: string): IssueReportArea | null {
  if (typeof page !== 'string' || !page.startsWith('/')) return null;
  const segments = page.split('/');
  // ['', 'business-os', '<segment>', ...]
  if (segments[1] !== BUSINESS_OS_SEGMENT) return null;
  const segment = segments[2];
  if (!segment || !Object.prototype.hasOwnProperty.call(ISSUE_REPORT_AREA_BY_SEGMENT, segment)) return null;
  return ISSUE_REPORT_AREA_BY_SEGMENT[segment as keyof typeof ISSUE_REPORT_AREA_BY_SEGMENT];
}
