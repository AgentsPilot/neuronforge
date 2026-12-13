// lib/business-os/issue-reports/issueReportHandling.ts
//
// Business OS "Report an issue", admin side: how a person on duty moves a
// report (workplan BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md B-5,
// D-10; requirement section 5.2, OQ-B19, RC-R7 b, c, e; SA RC-3, RC-4, RC-11).
//
// PURE AND CLIENT-SAFE. The status route refuses a move with this function
// before it writes, and the admin page enables only the buttons this function
// allows, so the screen and the server cannot disagree.
//
//   start_review   submitted -> in_review
//   set_category   submitted | in_review | classified -> classified; from
//                  classified only a DIFFERENT category (the same one is refused:
//                  no write, no audit). From submitted or in_review the stored
//                  category is allowed (a reopened report keeps it, SA CR-1)
//   resolve        classified -> resolved (in_review -> resolved is refused)
//   close          submitted | in_review | classified | actioned -> closed, with a reason
//   reopen         resolved | closed -> in_review; the reason is cleared, the category kept
//
// `actioned` is never produced (section 5.2, SA ruled): it stays in the
// database list only. The category words come from ONE map over
// ISSUE_REPORT_CATEGORY_HINTS (SA RC-4).

import {
  ISSUE_REPORT_CATEGORY_HINTS,
  ISSUE_REPORT_CLOSED_REASONS,
  type IssueReportCategoryHint,
  type IssueReportClosedReason,
  type IssueReportStatus,
} from './issueReportModel';

/** The five moves a person can make (RC-R7 e). `actioned` is not one of them. */
export const ISSUE_REPORT_HANDLING_ACTIONS = ['start_review', 'set_category', 'resolve', 'close', 'reopen'] as const;
export type IssueReportHandlingActionName = (typeof ISSUE_REPORT_HANDLING_ACTIONS)[number];

export type IssueReportHandlingAction =
  | { action: 'start_review' }
  | { action: 'set_category'; category: IssueReportCategoryHint }
  | { action: 'resolve' }
  | { action: 'close'; reason: IssueReportClosedReason }
  | { action: 'reopen' };

/** The three facts a move reads and writes. */
export interface IssueReportHandlingState {
  status: IssueReportStatus;
  category: IssueReportCategoryHint | null;
  closedReason: IssueReportClosedReason | null;
}

export type IssueReportTransitionResult =
  | { ok: true; next: IssueReportHandlingState }
  | { ok: false; code: 'move_not_allowed' | 'same_category' };

/** The statuses a report can be closed from ("any open status"). */
const CLOSABLE: ReadonlySet<IssueReportStatus> = new Set(['submitted', 'in_review', 'classified', 'actioned']);
const CATEGORISABLE: ReadonlySet<IssueReportStatus> = new Set(['submitted', 'in_review', 'classified']);
const REOPENABLE: ReadonlySet<IssueReportStatus> = new Set(['resolved', 'closed']);

/** The next state for one move, or the refusal. Exhaustive over the five actions. */
export function issueReportTransition(
  current: IssueReportHandlingState,
  move: IssueReportHandlingAction,
): IssueReportTransitionResult {
  const refuse = { ok: false, code: 'move_not_allowed' } as const;
  switch (move.action) {
    case 'start_review':
      return current.status === 'submitted'
        ? { ok: true, next: { status: 'in_review', category: current.category, closedReason: null } }
        : refuse;
    case 'set_category':
      if (!CATEGORISABLE.has(current.status)) return refuse;
      // SA CR-1: only a SORTED report re-picking its own category is a no-op. From
      // submitted or in_review (a reopened report keeps its category) picking the
      // stored category is a real move to classified, so it can then be resolved.
      if (current.status === 'classified' && current.category === move.category) return { ok: false, code: 'same_category' };
      return { ok: true, next: { status: 'classified', category: move.category, closedReason: null } };
    case 'resolve':
      return current.status === 'classified' && current.category !== null
        ? { ok: true, next: { status: 'resolved', category: current.category, closedReason: null } }
        : refuse;
    case 'close':
      return CLOSABLE.has(current.status)
        ? { ok: true, next: { status: 'closed', category: current.category, closedReason: move.reason } }
        : refuse;
    case 'reopen':
      return REOPENABLE.has(current.status)
        ? { ok: true, next: { status: 'in_review', category: current.category, closedReason: null } }
        : refuse;
    default: {
      const unreachable: never = move;
      throw new Error(`Unhandled issue report move: ${String(unreachable)}`);
    }
  }
}

/** Whether a move is offered from this state (the page disables the rest). */
export function isIssueReportMoveAllowed(current: IssueReportHandlingState, move: IssueReportHandlingAction): boolean {
  return issueReportTransition(current, move).ok;
}

/** SA RC-4: the one map from stored category to its word. `support` reads "Question", `feature` "Idea". */
export const ISSUE_REPORT_CATEGORY_WORDS = {
  bug: 'Bug',
  support: 'Question',
  feature: 'Idea',
} as const satisfies Record<IssueReportCategoryHint, string>;

/** The words of a close reason (requirement section 15.4: "No response", X-5). */
export const ISSUE_REPORT_CLOSED_REASON_WORDS = {
  duplicate: 'Duplicate',
  spam: 'Spam',
  no_response: 'No response',
} as const satisfies Record<IssueReportClosedReason, string>;

/** The admin's status words (mockup: New, In review, Sorted; `actioned` reads "In review", never written). */
export const ISSUE_REPORT_ADMIN_STATUS_WORDS = {
  submitted: 'New',
  in_review: 'In review',
  classified: 'Sorted',
  actioned: 'In review',
  resolved: 'Resolved',
  closed: 'Closed',
} as const satisfies Record<IssueReportStatus, string>;

/** Re-exported so the page and the route read the allowed values from one place. */
export const ISSUE_REPORT_HANDLING_CATEGORIES = ISSUE_REPORT_CATEGORY_HINTS;
export const ISSUE_REPORT_HANDLING_REASONS = ISSUE_REPORT_CLOSED_REASONS;

/**
 * The audit entry's action and entity type (D-11, SA RC-5). The entity type is
 * registered in lib/audit (types, ownerVisibility) by the "after apply" task,
 * once migration 20261163 hides it from owners.
 */
export const ISSUE_REPORT_STATUS_CHANGED_ACTION = 'BOS_ISSUE_REPORT_STATUS_CHANGED';
export const ISSUE_REPORT_ADMIN_ENTITY_TYPE = 'issue_report_admin';
