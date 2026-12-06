/**
 * The release smoke's run sequence, verdict and exit code (R10 SM-1).
 *
 * Order (R10-SA2, SA3, SA11): version gate, health, P-1..P-3, P-4 when given,
 * A-1..A-4, closing version check. One request at a time (R10-SA6), no retry.
 *
 * Verdicts (R10-SA13):
 *   - transport failure on the opening version call → no verdict, exit 2
 *   - the opening version call answered but did not prove the build → WRONG BUILD, stop
 *   - any later check fails → RED, and the run continues so the report is complete
 *   - the closing version call answered but did not prove the same build → WRONG BUILD
 *   - everything passes (P-4 PASS or SKIPPED) → GREEN, exit 0
 *
 * A transport failure on the CLOSING call is RED, not WRONG BUILD: R10-SA13
 * counts a timeout on any later check as a failed check, and nothing answered
 * that could show a different build.
 */

import { randomUUID } from 'crypto';

import type { AppVersion } from '@/lib/validation/app-version-schema';

import type { SmokeOptions } from './args';
import { judgeHealth, judgePage, judgeRefusal, judgeVersion, transportReason, type Verdict } from './checks';
import {
  BOOKING_PAGE_ID,
  BOOKING_PAGE_MARKER,
  CORRELATION_PREFIX,
  HEALTH_PATH,
  PAGE_CHECKS,
  REFUSAL_CHECKS,
  REQUEST_TIMEOUT_MS,
  VERSION_PATH,
} from './constants';
import { smokeGet, type FetchLike, type HttpOutcome } from './http';

export type SmokeVerdict = 'GREEN' | 'RED' | 'WRONG BUILD';
export type CheckOutcome = 'PASS' | 'FAIL' | 'SKIPPED';

/**
 * Why the closing version check gave WRONG BUILD (S-1): `changed` when a valid
 * stamp names another commit or environment; `not-reproven` when the answer
 * (a 3xx, a 429, a bad body, no commit) could not prove any build.
 */
export type CloseFailure = 'changed' | 'not-reproven';

export const CLOSE_FAILURE_TEXT: Readonly<Record<CloseFailure, string>> = {
  changed: 'build changed during run',
  'not-reproven': 'build not re-proven at the close',
};

export interface CheckResult {
  /** Fixed position 1..11; also the `<nn>` of the request's correlation id. */
  readonly number: number;
  readonly name: string;
  /**
   * What the report shows as the target. For P-4 this is a placeholder, never
   * the operator's path: a business code is an identifier (R10-SA8).
   */
  readonly target: string;
  readonly outcome: CheckOutcome;
  readonly status: number | null;
  readonly durationMs: number | null;
  readonly reason: string | null;
  readonly critical: boolean;
}

export interface SmokeResult {
  readonly runId: string;
  readonly baseUrl: string;
  readonly expectSha: string;
  readonly expectShortSha: string;
  readonly expectEnv: string;
  readonly startedAt: number;
  readonly finishedAt: number;
  /** The stamp from the opening call when it parsed, else null. The only body data kept. */
  readonly stamp: AppVersion | null;
  readonly checks: readonly CheckResult[];
  /** null when the target could not be reached on the opening call. */
  readonly verdict: SmokeVerdict | null;
  /** Why the closing check gave WRONG BUILD; null when it did not. */
  readonly closeFailure: CloseFailure | null;
  readonly exitCode: 0 | 1 | 2;
}

export interface SmokeDeps {
  readonly fetch: FetchLike;
  /** Milliseconds since the epoch. */
  readonly now: () => number;
  /** Eight lower-case hex characters, one per run (R10-SA7). */
  readonly newRunId: () => string;
  /** Overridable for tests only; the CLI always uses the 15 s default. */
  readonly timeoutMs?: number;
}

/** First 8 hex characters of one random UUID (R10-SA7). */
export function defaultRunId(): string {
  return randomUUID().replace(/-/g, '').slice(0, 8);
}

export function correlationIdFor(runId: string, number: number): string {
  return `${CORRELATION_PREFIX}-${runId}-${String(number).padStart(2, '0')}`;
}

export function exitCodeFor(verdict: SmokeVerdict | null): 0 | 1 | 2 {
  if (verdict === null) return 2;
  return verdict === 'GREEN' ? 0 : 1;
}

const VERSION_OPEN = 1;
const HEALTH = 2;
const FIRST_PAGE = 3; // P-1..P-3 are 3..5
const BOOKING_PAGE = 6;
const FIRST_REFUSAL = 7; // A-1..A-4 are 7..10
const VERSION_CLOSE = 11;

type ResponseOutcome = Extract<HttpOutcome, { kind: 'response' }>;

export async function runSmoke(options: SmokeOptions, deps: SmokeDeps): Promise<SmokeResult> {
  const timeoutMs = deps.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const runId = deps.newRunId();
  const startedAt = deps.now();
  const checks: CheckResult[] = [];

  async function request(number: number, path: string, readBody: boolean): Promise<{ outcome: HttpOutcome; durationMs: number }> {
    const t0 = deps.now();
    const outcome = await smokeGet(deps.fetch, `${options.baseUrl}${path}`, correlationIdFor(runId, number), {
      readBody,
      timeoutMs,
    });
    return { outcome, durationMs: deps.now() - t0 };
  }

  function record(
    number: number,
    name: string,
    target: string,
    outcome: HttpOutcome,
    durationMs: number,
    verdict: Verdict,
  ): void {
    checks.push({
      number,
      name,
      target,
      outcome: verdict.pass ? 'PASS' : 'FAIL',
      status: outcome.kind === 'response' ? outcome.status : null,
      durationMs,
      reason: verdict.pass ? null : verdict.reason,
      critical: !verdict.pass && verdict.critical === true,
    });
  }

  /** Runs one check whose transport failure is simply a FAIL (everything between the version calls). */
  async function check(
    number: number,
    name: string,
    target: string,
    path: string,
    readBody: boolean,
    judge: (o: ResponseOutcome) => Verdict,
  ): Promise<void> {
    const { outcome, durationMs } = await request(number, path, readBody);
    const verdict: Verdict =
      outcome.kind === 'transport' ? { pass: false, reason: transportReason(outcome.reason, timeoutMs) } : judge(outcome);
    record(number, name, target, outcome, durationMs, verdict);
  }

  function finish(verdict: SmokeVerdict | null, stamp: AppVersion | null, closeFailure: CloseFailure | null = null): SmokeResult {
    return {
      closeFailure,
      runId,
      baseUrl: options.baseUrl,
      expectSha: options.expectSha,
      expectShortSha: options.expectShortSha,
      expectEnv: options.expectEnv,
      startedAt,
      finishedAt: deps.now(),
      stamp,
      checks,
      verdict,
      exitCode: exitCodeFor(verdict),
    };
  }

  // 1. Version gate. Nothing else is sent until the build is proven (G-2, AC-2).
  const open = await request(VERSION_OPEN, VERSION_PATH, true);
  if (open.outcome.kind === 'transport') {
    record(VERSION_OPEN, 'Version stamp (open)', VERSION_PATH, open.outcome, open.durationMs, {
      pass: false,
      reason: `${transportReason(open.outcome.reason, timeoutMs)}: target unreachable`,
    });
    return finish(null, null);
  }
  const openJudgement = judgeVersion(open.outcome, options);
  record(
    VERSION_OPEN,
    'Version stamp (open)',
    VERSION_PATH,
    open.outcome,
    open.durationMs,
    openJudgement.proven ? { pass: true } : { pass: false, reason: openJudgement.reason },
  );
  if (!openJudgement.proven) {
    return finish('WRONG BUILD', openJudgement.stamp);
  }
  const stamp = openJudgement.stamp;

  // 2. Readiness.
  await check(HEALTH, 'Health', HEALTH_PATH, HEALTH_PATH, true, judgeHealth);

  // 3-5. Public pages.
  for (const [i, page] of PAGE_CHECKS.entries()) {
    await check(FIRST_PAGE + i, `${page.id} page`, page.path, page.path, true, (o) => judgePage(o, page.marker));
  }

  // 6. P-4, only with an operator-supplied path (U-2: never on Production).
  const bookingName = `${BOOKING_PAGE_ID} booking page`;
  const bookingTarget = '(--booking-path)';
  if (options.bookingPath === null) {
    checks.push({
      number: BOOKING_PAGE,
      name: bookingName,
      target: bookingTarget,
      outcome: 'SKIPPED',
      status: null,
      durationMs: null,
      reason: 'no --booking-path given',
      critical: false,
    });
  } else {
    await check(BOOKING_PAGE, bookingName, bookingTarget, options.bookingPath, true, (o) =>
      judgePage(o, BOOKING_PAGE_MARKER),
    );
  }

  // 7-10. Anonymous refusals. Bodies are never read.
  for (const [i, route] of REFUSAL_CHECKS.entries()) {
    await check(FIRST_REFUSAL + i, `${route.id} refuses anonymous`, route.path, route.path, false, judgeRefusal);
  }

  // 11. Closing version check: the §5 hold rule.
  let closeFailure: CloseFailure | null = null;
  const close = await request(VERSION_CLOSE, VERSION_PATH, true);
  if (close.outcome.kind === 'transport') {
    record(VERSION_CLOSE, 'Version stamp (close)', VERSION_PATH, close.outcome, close.durationMs, {
      pass: false,
      reason: transportReason(close.outcome.reason, timeoutMs),
    });
  } else {
    const closeJudgement = judgeVersion(close.outcome, options);
    if (!closeJudgement.proven) {
      // "Changed" only when a valid stamp with a commit names another build;
      // a 3xx, a 429 or a bad body shows no other build, it just fails to re-prove this one.
      closeFailure = closeJudgement.stamp !== null && closeJudgement.stamp.commit !== null ? 'changed' : 'not-reproven';
    }
    record(
      VERSION_CLOSE,
      'Version stamp (close)',
      VERSION_PATH,
      close.outcome,
      close.durationMs,
      closeJudgement.proven
        ? { pass: true }
        : { pass: false, reason: `${CLOSE_FAILURE_TEXT[closeFailure ?? 'not-reproven']}: ${closeJudgement.reason}` },
    );
  }

  if (closeFailure !== null) return finish('WRONG BUILD', stamp, closeFailure);
  const anyFail = checks.some((c) => c.outcome === 'FAIL');
  return finish(anyFail ? 'RED' : 'GREEN', stamp);
}
