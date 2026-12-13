// lib/business-os/issue-reports/capture/issueReportCaptureMarks.ts
//
// Business OS "Report an issue", the screenshot: the two marking attributes
// the clone transform reads (user side workplan
// BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md D-14, D-15, G.5; SA RC-12,
// N-2; requirement SG-5, SG-8 as amended by RC-R4).
//
// SAFE_TO_SHOW: with "Hide my details" on, EVERYTHING in the picture is boxed
// except subtrees carrying this attribute (fail-closed, D-1). Set at launch on
// the header and the tabs only (in app/business-os/layout.tsx). Under
// fail-closed the safe mark is the only thing that can reveal content, so
// every file that carries it is pinned by
// `__tests__/issueReportCaptureMarks.guard.test.ts`: a new safe mark is a
// deliberate, reviewed diff.
//
// EXCLUDE: never in the picture at all (the "Taking a picture" overlay).
//
// PURE and client-safe: constants only, so the server layout can import it.

/** With hiding on, a subtree carrying this attribute is drawn as it is. */
export const ISSUE_REPORT_SAFE_TO_SHOW_ATTRIBUTE = 'data-bos-safe-to-show';

/** A node carrying this attribute is left out of the picture entirely. */
export const ISSUE_REPORT_EXCLUDE_ATTRIBUTE = 'data-issue-report-exclude';

/** Spread onto an element to mark it safe to show: `<div {...ISSUE_REPORT_SAFE_TO_SHOW}>`. */
export const ISSUE_REPORT_SAFE_TO_SHOW = { [ISSUE_REPORT_SAFE_TO_SHOW_ATTRIBUTE]: '' } as const;

/** Spread onto an element to keep it out of the picture. */
export const ISSUE_REPORT_EXCLUDE = { [ISSUE_REPORT_EXCLUDE_ATTRIBUTE]: '' } as const;
