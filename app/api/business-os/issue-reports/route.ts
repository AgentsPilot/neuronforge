// app/api/business-os/issue-reports/route.ts
//
// Business OS "Report an issue": the submit route (issue reporting slice 1.2b;
// workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_2_WORKPLAN.md §3, §8, §10, §11
// with the SA rulings Q1 to Q11 and RC-1 to RC-6; requirement CR-1 to CR-4,
// CR-7, CR-8, CR-14, SR-6 to SR-8, OQ-S6). Not `app/api/contact` (§1.3).
//
// POST, in this order (each step gates the next):
//   0. correlation id, child logger;
//   1. flag off -> 404, before the session is read (SA Q6);
//   2. getUser(): the account is `user.id` and nothing else (CR-1);
//   3. raw body over 64 KiB -> 413, never parsed (SA Q7); bad JSON -> 400;
//   4. strict Zod body (a `userId`, `user_id`, `area`, `email`, ... key is a 400: CR-2;
//      since slice 1.3b a `page` holding an invisible or direction-changing
//      code point is a 400 too, SA 1.3 RC-10);
//   5. per-account limit: the hourly window, then the daily one only if the
//      hourly one allowed (SA Q3 b). Counted after Zod and before the store
//      (CR-4), so an invalid body never spends an allowance and a refused
//      attempt is never stored. Inside the try, so a limiter throw is the
//      generic 500 (SA D-1). Fails open on a degraded counter, as the limiter does;
//   6. area from the fixed route map, environment from the deployment role;
//   7. store through the repository (service role; `user_id` from the session).
//      Since slice 1.3b (workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3_WORKPLAN.md
//      §10, CR-6) the report and its support-email outbox row are stored
//      together, in one transaction, by `createWithSupportEmail`; the email is
//      sent later by the outbox drain, never by this route;
//   8. BOS_ISSUE_REPORT_SUBMITTED through logAndFlush (bounded, never rejects: SA Q11);
//   9. 201 `{ success: true, data: { reference } }`.
//
// SERVICE-ROLE WRITE (tenant-isolation-guard): `issue_reports` has no client
// INSERT grant (SR-2), so the repository writes as the service role. No
// caller-supplied id is acted on (the route targets no existing row), the
// body is an explicit allow-list (`.strict()`), and the repository builds its
// RPC payload field by field with `p_user_id` from `user.id`.
//
// Never logged (CR-7): the message, the page, the body, the session email, any
// header. `area` is the safe summary of the page. Outside development no
// response carries a repository or caught error's text.
//
// User side (workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md, SA RC-3,
// RC-8, Q-S3): after the session, an account outside the M1 pilot list gets the
// same 404 as the switch off (step 2a); the 429 names its window in an additive
// `window` field (same `code`), so the form picks the hourly or daily banner;
// the optional `context` is kept only when M2 is open for the account, its
// server half is stamped and it is redacted again (step 6a). A failed context
// read never fails the report.
//
// No backslash escape appears in this file: app/ is scanned by Tailwind.

import { NextRequest, NextResponse } from 'next/server';
import { getUser } from '@/lib/auth';
import { createLogger } from '@/lib/logger';
import { logAndFlush } from '@/lib/audit/boundedAuditFlush';
import { AUDIT_EVENTS } from '@/lib/audit/events';
import { isIssueReportingEnabled } from '@/lib/utils/featureFlags';
import { rateLimitAccount, type AccountRateLimitOutcome } from '@/lib/security/rateLimit';
import { issueReportRepository } from '@/lib/repositories/IssueReportRepository';
import { issueReportAreaOf } from '@/lib/business-os/issue-reports/issueReportArea';
import { isIssueReportContextOpenFor, isIssueReportingOpenFor } from '@/lib/business-os/issue-reports/issueReportAccess';
import { buildIssueReportStoredContext } from '@/lib/business-os/issue-reports/issueReportServerContext';
import { normaliseIssueReportPath } from '@/lib/business-os/issue-reports/issueReportRedact';
import { ISSUE_REPORT_PAGE_MAX_LENGTH } from '@/lib/business-os/issue-reports/issueReportModel';
import type { IssueReportStoredContext } from '@/lib/business-os/issue-reports/issueReportContext';
import {
  ISSUE_REPORT_RATE_LIMIT_ROUTE,
  ISSUE_REPORT_RATE_LIMITS,
  ISSUE_REPORT_SUBMIT_CODES as CODES,
  ISSUE_REPORT_SUBMIT_MAX_BODY_BYTES,
  issueReportEnvironment,
  issueReportSubmitBodySchema,
  type IssueReportRateWindow,
} from '@/lib/business-os/issue-reports/issueReportSubmit';

const logger = createLogger({ module: 'BusinessOsIssueReportsAPI' });

// The limiter hashes with Node crypto.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// One auth read, two counter calls, one store-first call and one bounded audit flush.
export const maxDuration = 10;

const NO_STORE = 'no-store, no-cache, must-revalidate';

/** Every answer carries no-store. */
function json(body: Record<string, unknown>, status: number, headers: Record<string, string> = {}): NextResponse {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': NO_STORE, ...headers } });
}

/** Internal detail for a developer only; undefined everywhere else (CO-3). */
function devDetails(error: unknown): unknown {
  if (process.env.NODE_ENV !== 'development') return undefined;
  return error instanceof Error ? error.message : error;
}

type BodyRead =
  | { ok: true; value: unknown }
  | { ok: false; reason: 'too_large'; bytes: number }
  | { ok: false; reason: 'invalid_json' };

/**
 * The body as JSON, or why not. Over the cap is refused before parsing: first
 * from a declared Content-Length (the fast path), then from the UTF-8 bytes of
 * the text actually read. A blank body is `{}`, which the schema then refuses.
 */
async function readBody(request: NextRequest): Promise<BodyRead> {
  const declared = Number(request.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > ISSUE_REPORT_SUBMIT_MAX_BODY_BYTES) {
    return { ok: false, reason: 'too_large', bytes: declared };
  }
  const text = await request.text();
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes > ISSUE_REPORT_SUBMIT_MAX_BODY_BYTES) return { ok: false, reason: 'too_large', bytes };
  if (text.trim() === '') return { ok: true, value: {} };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, reason: 'invalid_json' };
  }
}

function invalidInput(details: unknown): NextResponse {
  return json(
    {
      success: false,
      code: CODES.INVALID_INPUT,
      error: 'Invalid input',
      details: process.env.NODE_ENV === 'development' ? details : undefined,
    },
    400
  );
}

/**
 * The route's own 429 (SR-8): a stable code and the wait, never the shared
 * fixed-English body. `window` (SA RC-3) says which limit was hit; the form
 * reads it, never `retryAfterSeconds`.
 */
function rateLimited(outcome: AccountRateLimitOutcome, window: IssueReportRateWindow): NextResponse {
  return json(
    {
      success: false,
      code: CODES.RATE_LIMITED,
      window,
      error: 'Too many reports in a short time. Please try again later.',
      retryAfterSeconds: outcome.retryAfterSeconds,
    },
    429,
    { 'Retry-After': String(outcome.retryAfterSeconds) }
  );
}

/** POST: store one problem report for the signed-in account. */
export async function POST(request: NextRequest) {
  const startTime = Date.now();
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId });

  try {
    // 1. Off: the route does not exist for anyone, before the session is read.
    if (!isIssueReportingEnabled()) {
      return json({ success: false, code: CODES.NOT_FOUND, error: 'Not found' }, 404);
    }

    // 2. The account comes from the verified session only (CR-1). Passed on as is.
    const user = await getUser();
    if (!user) {
      return json({ success: false, code: CODES.UNAUTHORIZED, error: 'Unauthorized' }, 401);
    }
    const userId = user.id;

    // 2a. Outside the M1 pilot list: the same 404 as the switch off (SA Q-S3).
    if (!isIssueReportingOpenFor(userId)) {
      requestLogger.info({ userId, code: CODES.NOT_FOUND }, 'Issue report refused: account not on the pilot list');
      return json({ success: false, code: CODES.NOT_FOUND, error: 'Not found' }, 404);
    }

    // 3. Raw size, then JSON.
    const body = await readBody(request);
    if (!body.ok) {
      if (body.reason === 'too_large') {
        requestLogger.info({ userId, code: CODES.PAYLOAD_TOO_LARGE, bytes: body.bytes }, 'Issue report refused: body too large');
        return json({ success: false, code: CODES.PAYLOAD_TOO_LARGE, error: 'Request body too large' }, 413);
      }
      requestLogger.info({ userId, code: CODES.INVALID_INPUT }, 'Issue report refused: invalid input');
      return invalidInput('Request body is not valid JSON');
    }

    // 4. The strict body: it cannot name a user, a recipient, an area or an environment (CR-2).
    const parsed = issueReportSubmitBodySchema.safeParse(body.value);
    if (!parsed.success) {
      requestLogger.info({ userId, code: CODES.INVALID_INPUT }, 'Issue report refused: invalid input');
      return invalidInput(parsed.error.flatten());
    }
    const { message } = parsed.data;
    // D-5, task A.8 server pass (SA code review 3): ids in the path become
    // `:id` here too, so a client that sends a raw id never stores it.
    const page = normaliseIssueReportPath(parsed.data.page, ISSUE_REPORT_PAGE_MAX_LENGTH);
    const categoryHint = parsed.data.categoryHint ?? null;

    // 5. Per account: hourly first, daily only if the hourly window allowed (SA Q3 b).
    const windows: IssueReportRateWindow[] = ['hourly', 'daily'];
    for (const window of windows) {
      const rule = ISSUE_REPORT_RATE_LIMITS[window];
      const outcome = await rateLimitAccount(ISSUE_REPORT_RATE_LIMIT_ROUTE, userId, rule);
      if (outcome.degraded) {
        requestLogger.warn({ userId, window, code: 'rate_limit_degraded' }, 'Issue report rate limit degraded; allowing (fail open)');
      }
      if (!outcome.allowed) {
        requestLogger.info(
          { userId, code: CODES.RATE_LIMITED, window, hits: outcome.hits, limit: rule.limit },
          'Issue report refused: rate limit'
        );
        return rateLimited(outcome, window);
      }
    }

    // 6. Server-side context: never from the body.
    const area = issueReportAreaOf(page);
    const environment = issueReportEnvironment();

    // 6a. M2 context: only when open for this account; stamped and redacted
    // again on the server; null when it must be dropped (RC-8). Never throws
    // for a failed read, so the report is never put at risk by it.
    let context: IssueReportStoredContext | null = null;
    if (parsed.data.context && isIssueReportContextOpenFor(userId)) {
      try {
        context = await buildIssueReportStoredContext({ userId, browser: parsed.data.context, logger: requestLogger });
      } catch (error) {
        requestLogger.warn({ userId, err: error, code: 'issue_report_context_failed' }, 'Issue report context failed; the report is stored without it');
        context = null;
      }
    }

    // 7. Store first (CR-6): the report and its support-email outbox row in one
    // transaction. The repository sets p_user_id from `userId` and builds the
    // RPC payload field by field.
    const created = await issueReportRepository.createWithSupportEmail({
      userId,
      message,
      categoryHint,
      page,
      area,
      environment,
      ...(context ? { context } : {}),
    });
    if (created.error || !created.data) {
      const errorCode = (created.error as (Error & { code?: string }) | null)?.code ?? null;
      requestLogger.error({ userId, code: CODES.NOT_STORED, errorCode }, 'Issue report could not be stored');
      return json(
        {
          success: false,
          code: CODES.NOT_STORED,
          error: 'Could not send your report. Please try again.',
          details: devDetails(created.error),
        },
        500
      );
    }
    const report = created.data;

    // 8. Audit: bounded and never rejects, so the report stands either way (SA Q11).
    await logAndFlush(
      {
        action: AUDIT_EVENTS.BOS_ISSUE_REPORT_SUBMITTED,
        entityType: 'issue_report',
        entityId: report.id,
        userId,
        resourceName: report.reference,
        details: { reference: report.reference, category_hint: categoryHint, area, environment },
        severity: 'info',
      },
      requestLogger,
      { reason: 'issue report submitted', continues: 'the report stands' }
    );

    // 9. Stored.
    requestLogger.info(
      {
        userId,
        reportId: report.id,
        reference: report.reference,
        area,
        environment,
        categoryHint,
        hasContext: context !== null,
        durationMs: Date.now() - startTime,
      },
      'Issue report submitted'
    );
    return json({ success: true, data: { reference: report.reference } }, 201);
  } catch (error) {
    requestLogger.error({ err: error }, 'Issue report request failed');
    return json({ success: false, code: CODES.INTERNAL_ERROR, error: 'Internal server error', details: devDetails(error) }, 500);
  }
}
