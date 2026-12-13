// lib/business-os/issue-reports/issueReportSubmit.ts
//
// Issue reporting slice 1.2b (workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_2_WORKPLAN.md
// §4, §6, §7.3, §8 with SA RC-1 and RC-3; requirement CR-1 to CR-4, SR-8, OQ-S6):
// the server-side rules of POST /api/business-os/issue-reports.
//
//   - the strict body schema (the body cannot name a user, an account, a
//     recipient, an area or an environment: CR-1, CR-2);
//   - the raw body byte cap (SA Q7);
//   - the two per-account windows (CR-4: 5 per hour, 20 per UTC day);
//   - the stable response codes the 1.5 form translates (SR-8);
//   - the environment a report is stored with (SA Q6).
//
// SERVER-ONLY: it reads the deployment role, which reads system variables.
// The client-safe values (lengths, hints, patterns) stay in issueReportModel.ts.
//
// No backslash escape appears in this file: lib/ is scanned by Tailwind, and a
// backslash + hex in a scanned file breaks the build. NUL is built with
// String.fromCharCode, and control characters are found with a charCodeAt loop.

import 'server-only';

import { z } from 'zod';
import type { AccountRateLimitRule } from '@/lib/security/rateLimit';
import { appVersionOf, currentAppVersionSource, type AppVersionSource } from '@/lib/version/readAppVersion';
import type { DeploymentRole } from '@/lib/admin/environment-types';
import {
  ISSUE_REPORT_CATEGORY_HINTS,
  ISSUE_REPORT_MESSAGE_MAX_LENGTH,
  ISSUE_REPORT_MESSAGE_MIN_LENGTH,
  ISSUE_REPORT_PAGE_MAX_LENGTH,
} from '@/lib/business-os/issue-reports/issueReportModel';
import { hasIssueReportInvisibleCodePoint } from '@/lib/business-os/issue-reports/issueReportInvisibleCodePoints';
import { issueReportBrowserContextSchema } from '@/lib/business-os/issue-reports/issueReportContext';

/** U+0000. Postgres `text` cannot hold it, so it is refused before the insert (CO-2). */
const NUL = String.fromCharCode(0);

/** Length in code points, as Postgres `char_length` counts (the repository counts the same way). */
const codePoints = (value: string): number => Array.from(value).length;

/**
 * True when the text holds a control character: a code from 0 to 31, or 127
 * (SA RC-1). Every one of them is a single UTF-16 unit, so a unit loop finds
 * them all; surrogate halves are far above this range.
 */
export function hasControlCharacter(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

/**
 * The body (workplan §4). `.strict()`: any other key, `userId` and `user_id`
 * included, is a 400, so the account only ever comes from the session.
 *
 * - `message`: NUL refused; trimmed at both ends (inner line breaks and
 *   spacing kept), then 10 to 5,000 code points. The trimmed text is stored.
 * - `categoryHint`: optional; null or absent means no chip.
 * - `page`: starts with `/`, no `?`, no `#`, no control character (RC-1), no
 *   invisible or direction-changing code point (slice 1.3b, SA 1.3 RC-10: the
 *   shared table of `issueReportInvisibleCodePoints.ts`, which the support
 *   email's encoder reads too), at most 512 code points. Not trimmed: a
 *   leading space fails the `/` rule. Record ids are not replaced here (SA Q5:
 *   the browser does it in 1.5). The message is NOT checked against that
 *   table: a right-to-left mark is ordinary in Hebrew text.
 * - `context` (user side workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md
 *   D-7): optional, the browser half of the M2 context. Unknown keys INSIDE it
 *   are stripped (requirement 2.1); the body itself stays strict. The route
 *   drops it when M2 is not open for the account, stamps the server half, and
 *   redacts again before storing.
 */
export const issueReportSubmitBodySchema = z
  .object({
    message: z
      .string()
      .refine((value) => !value.includes(NUL), { message: 'nul' })
      .transform((value) => value.trim())
      .refine(
        (value) => {
          const length = codePoints(value);
          return length >= ISSUE_REPORT_MESSAGE_MIN_LENGTH && length <= ISSUE_REPORT_MESSAGE_MAX_LENGTH;
        },
        { message: 'length' }
      ),
    categoryHint: z.enum(ISSUE_REPORT_CATEGORY_HINTS).nullable().optional(),
    page: z.string().refine(
      (value) =>
        value.startsWith('/') &&
        !value.includes('?') &&
        !value.includes('#') &&
        !hasControlCharacter(value) &&
        !hasIssueReportInvisibleCodePoint(value) &&
        codePoints(value) <= ISSUE_REPORT_PAGE_MAX_LENGTH,
      { message: 'page' }
    ),
    context: issueReportBrowserContextSchema.optional(),
  })
  .strict();

export type IssueReportSubmitBody = z.infer<typeof issueReportSubmitBodySchema>;

/**
 * The raw body cap in UTF-8 bytes, measured before `JSON.parse` (SA Q7). The
 * largest legitimate body (5,000 four-byte characters, JSON escaping, a
 * 512-character page) fits well inside it.
 */
export const ISSUE_REPORT_SUBMIT_MAX_BODY_BYTES = 65536;

/** The limiter's route segment: a typed constant, never built from input (QA EC-1). */
export const ISSUE_REPORT_RATE_LIMIT_ROUTE = 'issue-report-submit' as const;

/**
 * CR-4 (OQ-B6, decided by Barak): 5 per clock hour, 20 per UTC calendar day,
 * per account. "Per day" is the UTC day, not the user's local day (SA RC-3).
 * The route checks the hourly window first and the daily one only if the
 * hourly one allowed (SA Q3 b), so one bad hour never spends the whole day.
 */
export const ISSUE_REPORT_RATE_LIMITS = {
  hourly: { limit: 5, windowSeconds: 3600 },
  daily: { limit: 20, windowSeconds: 86400 },
} as const satisfies Record<string, AccountRateLimitRule>;

export type IssueReportRateWindow = keyof typeof ISSUE_REPORT_RATE_LIMITS;

/**
 * User side workplan, SA RC-3 (requirement G-7): the windows a 429 can name in
 * its additive `window` field, so the form picks the hourly or the daily
 * banner from this and never from `retryAfterSeconds`.
 */
export const ISSUE_REPORT_RATE_WINDOWS: readonly IssueReportRateWindow[] = ['hourly', 'daily'];

/** The stable `code` of every refusal; the 1.5 form translates these (SR-8). */
export const ISSUE_REPORT_SUBMIT_CODES = {
  INVALID_INPUT: 'invalid_input',
  UNAUTHORIZED: 'unauthorized',
  NOT_FOUND: 'not_found',
  PAYLOAD_TOO_LARGE: 'payload_too_large',
  RATE_LIMITED: 'issue_report_rate_limited',
  NOT_STORED: 'issue_report_not_stored',
  INTERNAL_ERROR: 'internal_error',
} as const;

export type IssueReportSubmitCode = (typeof ISSUE_REPORT_SUBMIT_CODES)[keyof typeof ISSUE_REPORT_SUBMIT_CODES];

/**
 * The environment a report is stored with (SA Q6): the build's deployment
 * role, from the same classifier as the version stamp and /admin/environment,
 * so the three never disagree. Staging is a build of `main` under either
 * Vercel environment; any other branch preview is `preview`. No new
 * environment variable. Never throws: anything unexpected is `unknown`.
 */
export function issueReportEnvironment(source: AppVersionSource = currentAppVersionSource()): DeploymentRole {
  try {
    return appVersionOf(source).environment;
  } catch {
    return 'unknown';
  }
}
