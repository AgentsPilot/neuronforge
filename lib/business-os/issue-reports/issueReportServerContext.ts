// lib/business-os/issue-reports/issueReportServerContext.ts
//
// Business OS "Report an issue", M2 context: what the submit route stores in
// `issue_reports.context` (user side workplan
// BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md D-7, D-8, D-10; SA RC-8;
// requirement §4.1, §4.3, slice 2.1).
//
//   1. The browser half is redacted AGAIN (§4.3: in the browser and on the
//      server), request paths normalised again, correlation ids kept only in
//      a safe shape.
//   2. The server stamps: the app version (short commit, never from the
//      browser); the time zone from `user_preferences.timezone` (NULL kept as
//      null = "not set"); the plan name. A removed item is not read at all.
//   3. A failed time zone or plan read never fails or delays the report: the
//      key is left out (unknown) and a warning is logged (RC-8).
//   4. `removed` is applied (D-8).
//   5. Over the byte budget the context is dropped and the report is stored
//      without it, logged (RC-8). The schema caps make that unreachable in
//      practice; this is the backstop.
//
// Logs carry the user id, outcome codes and sizes only, never a value (CR-7).
//
// SERVER-ONLY. No backslash appears in this file: lib/ is scanned by Tailwind.

import 'server-only';

import type { Logger } from '@/lib/logger';
import { userPreferencesRepository } from '@/lib/repositories/UserPreferencesRepository';
import { appVersionOf, currentAppVersionSource } from '@/lib/version/readAppVersion';
import { readIssueReportPlanLabel, type IssueReportPlanRead } from '@/lib/business-os/issue-reports/issueReportPlanLabel';
import {
  ISSUE_REPORT_CONTEXT_CAPS,
  ISSUE_REPORT_CONTEXT_STORE_BUDGET_BYTES,
  applyIssueReportRemovals,
  issueReportContextBytes,
  type IssueReportBrowserContext,
  type IssueReportStoredContext,
} from '@/lib/business-os/issue-reports/issueReportContext';
import {
  capCodePoints,
  normaliseIssueReportPath,
  redactIssueReportText,
} from '@/lib/business-os/issue-reports/issueReportRedact';

/** SA code review 12: a time zone or plan read never holds the report up longer than this. */
export const ISSUE_REPORT_CONTEXT_READ_TIMEOUT_MS = 1500;

/** The read, or `fallback` once the limit passes (counted as unread). */
function within<T>(promise: Promise<T>, fallback: T, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  return Promise.race([promise, limit]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/** A correlation id is kept only in this shape; anything else is dropped. */
const CORRELATION_ID_SHAPE = /^[A-Za-z0-9_-]{1,64}$/;

/** The reads, injectable for tests. */
export interface IssueReportServerContextDeps {
  findTimezone?: (userId: string) => Promise<{ data: string | null; error: unknown }>;
  readPlan?: (userId: string) => Promise<IssueReportPlanRead>;
  appVersion?: () => string | null;
  readTimeoutMs?: number;
}

function defaultAppVersion(): string | null {
  try {
    return appVersionOf(currentAppVersionSource()).commit;
  } catch {
    return null;
  }
}

/** Step 1: the browser half, redacted again. */
export function redactIssueReportBrowserContext(context: IssueReportBrowserContext): IssueReportBrowserContext {
  const caps = ISSUE_REPORT_CONTEXT_CAPS;
  const out: IssueReportBrowserContext = {};
  if (context.device) out.device = { ...context.device };
  if (context.ui) out.ui = { ...context.ui };
  if (context.errors) {
    out.errors = context.errors.map((entry) => ({
      type: redactIssueReportText(entry.type, caps.errorType),
      message: redactIssueReportText(entry.message, caps.errorMessage),
      ...(entry.frames ? { frames: entry.frames.map((frame) => normaliseIssueReportPath(frame, caps.errorFrame)) } : {}),
      at: capCodePoints(entry.at, caps.at),
    }));
  }
  if (context.failedRequests) {
    out.failedRequests = context.failedRequests.map((entry) => ({
      method: capCodePoints(entry.method.toUpperCase(), caps.method),
      // Another origin never carries a path (SA RC-3 b), whatever was sent.
      path: entry.otherOrigin || entry.path === null ? null : normaliseIssueReportPath(entry.path, caps.path),
      otherOrigin: entry.otherOrigin,
      status: entry.status,
      correlationId: entry.correlationId && CORRELATION_ID_SHAPE.test(entry.correlationId) ? entry.correlationId : null,
      at: capCodePoints(entry.at, caps.at),
    }));
  }
  if (context.removed) out.removed = [...context.removed];
  return out;
}

/**
 * The context to store, or null when it must be dropped (step 5). Never
 * throws for a failed read; the report is never put at risk by its context.
 */
export async function buildIssueReportStoredContext(
  input: { userId: string; browser: IssueReportBrowserContext; logger: Logger },
  deps: IssueReportServerContextDeps = {},
): Promise<IssueReportStoredContext | null> {
  const { userId, logger } = input;
  const removed = new Set(input.browser.removed ?? []);
  const context: IssueReportStoredContext = redactIssueReportBrowserContext(input.browser);

  const version = (deps.appVersion ?? defaultAppVersion)();
  if (version) context.appVersion = capCodePoints(version, ISSUE_REPORT_CONTEXT_CAPS.appVersion);

  const limitMs = deps.readTimeoutMs ?? ISSUE_REPORT_CONTEXT_READ_TIMEOUT_MS;
  const [timezoneRead, planRead] = await Promise.all([
    removed.has('timezone')
      ? Promise.resolve(null)
      : within(
          (deps.findTimezone ?? ((id: string) => userPreferencesRepository.findTimezone(id)))(userId).catch((error: unknown) => ({
            data: null,
            error,
          })),
          { data: null, error: new Error('timezone read timed out') as unknown },
          limitMs,
        ),
    removed.has('plan')
      ? Promise.resolve(null)
      : within(
          (deps.readPlan ?? readIssueReportPlanLabel)(userId).catch((): IssueReportPlanRead => ({ ok: false })),
          { ok: false } as IssueReportPlanRead,
          limitMs,
        ),
  ]);

  if (timezoneRead) {
    if (timezoneRead.error) {
      logger.warn({ userId, code: 'issue_report_timezone_unread' }, 'Issue report context: time zone could not be read; left out');
    } else {
      context.timezone = timezoneRead.data ? capCodePoints(timezoneRead.data, ISSUE_REPORT_CONTEXT_CAPS.timezone) : null;
    }
  }
  if (planRead) {
    if (!planRead.ok) {
      logger.warn({ userId, code: 'issue_report_plan_unread' }, 'Issue report context: plan could not be read; left out');
    } else {
      context.plan = planRead.label ? capCodePoints(planRead.label, ISSUE_REPORT_CONTEXT_CAPS.plan) : null;
    }
  }

  const stored = applyIssueReportRemovals(context);
  const bytes = issueReportContextBytes(stored);
  if (bytes > ISSUE_REPORT_CONTEXT_STORE_BUDGET_BYTES) {
    logger.warn({ userId, code: 'issue_report_context_dropped', bytes }, 'Issue report context over its budget; the report is stored without it');
    return null;
  }
  return stored;
}
