// lib/business-os/issue-reports/issueReportPayload.ts
//
// Business OS "Report an issue": the submit body the form sends (user side
// workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md tasks A.8, D.3,
// D-5, D-8; requirement 2.3 "a removed item is not sent").
//
// PURE, so a test can prove the payload for every removal (D.3). The form
// gathers the facts; this decides what is sent:
//
//   - `page`: the path only, ids replaced (D-5);
//   - `context` only when M2 is open (`contextEnabled`); each removed item is
//     left out and its key listed in `removed`. Time zone and plan are stamped
//     by the server, so for them only the key travels (the server then does
//     not read them).
//
// No backslash appears in this file (lib/ is scanned by Tailwind).

import {
  ISSUE_REPORT_REMOVABLE_KEYS,
  applyIssueReportRemovals,
  type IssueReportBrowserContext,
  type IssueReportDevice,
  type IssueReportErrorEntry,
  type IssueReportRemovableKey,
  type IssueReportRequestEntry,
} from '@/lib/business-os/issue-reports/issueReportContext';
import { ISSUE_REPORT_PAGE_MAX_LENGTH, type IssueReportCategoryHint } from '@/lib/business-os/issue-reports/issueReportModel';
import { normaliseIssueReportPath } from '@/lib/business-os/issue-reports/issueReportRedact';

export interface IssueReportSubmitPayload {
  message: string;
  categoryHint: IssueReportCategoryHint | null;
  page: string;
  context?: IssueReportBrowserContext;
}

export interface IssueReportPayloadInput {
  message: string;
  categoryHint: IssueReportCategoryHint | null;
  /** `window.location.pathname` (or a full URL; only the path is kept). */
  page: string;
  contextEnabled: boolean;
  device?: IssueReportDevice;
  ui?: IssueReportBrowserContext['ui'];
  errors?: IssueReportErrorEntry[];
  failedRequests?: IssueReportRequestEntry[];
  removed: ReadonlySet<IssueReportRemovableKey>;
}

/** The body for POST /api/business-os/issue-reports. */
export function buildIssueReportPayload(input: IssueReportPayloadInput): IssueReportSubmitPayload {
  const page = normaliseIssueReportPath(pathOf(input.page), ISSUE_REPORT_PAGE_MAX_LENGTH);
  const body: IssueReportSubmitPayload = { message: input.message, categoryHint: input.categoryHint, page };
  if (!input.contextEnabled) return body;

  // Removed keys in the form's fixed order, so the payload is deterministic.
  const removed = ISSUE_REPORT_REMOVABLE_KEYS.filter((key) => input.removed.has(key));
  const context: IssueReportBrowserContext = {
    ...(input.device ? { device: input.device } : {}),
    ...(input.ui ? { ui: input.ui } : {}),
    errors: input.errors ?? [],
    failedRequests: input.failedRequests ?? [],
    ...(removed.length > 0 ? { removed } : {}),
  };
  body.context = applyIssueReportRemovals(context);
  return body;
}

/** The path of a URL or path string. */
function pathOf(value: string): string {
  if (typeof value !== 'string') return '/';
  if (value.startsWith('/')) return value;
  try {
    return new URL(value).pathname;
  } catch {
    return '/';
  }
}
