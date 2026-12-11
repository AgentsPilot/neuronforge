/**
 * The judges of the release smoke (R10 SM-1): given one HTTP outcome, PASS or
 * FAIL, and why.
 *
 * Every reason is built ONLY from our own constants, status codes and the three
 * public stamp fields (R10-SA12). No body text, header value or cookie ever
 * reaches a reason (SM-FR14, AC-9), so nothing downstream can print one.
 */

import { z } from 'zod';

import { appVersionSchema, type AppVersion } from '@/lib/validation/app-version-schema';

import type { SmokeOptions } from './args';
import type { HttpOutcome } from './http';

export type Verdict = { pass: true } | { pass: false; reason: string; critical?: boolean };

const PASS: Verdict = { pass: true };

function fail(reason: string, critical = false): Verdict {
  return critical ? { pass: false, reason, critical } : { pass: false, reason };
}

function isRedirect(status: number): boolean {
  return status >= 300 && status < 400;
}

function isJson(contentType: string): boolean {
  return contentType.startsWith('application/json');
}

function isHtml(contentType: string): boolean {
  return contentType.startsWith('text/html');
}

function parseJson(body: string | null): unknown {
  if (body === null) return undefined;
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return undefined;
  }
}

export function transportReason(reason: 'timeout' | 'network', timeoutMs: number): string {
  if (reason === 'network') return 'no connection (DNS, TLS or connection refused)';
  return timeoutMs >= 1000 ? `timeout after ${Math.round(timeoutMs / 1000)} s` : `timeout after ${timeoutMs} ms`;
}

function redirectReason(status: number): string {
  return `status ${status}: redirected, and no redirect is expected`;
}

// ── Version stamp (R10-SA5) ──────────────────────────────────────────────────

/** The route's envelope. `data` is the app's own strict schema, so smoke and route cannot disagree. */
const versionEnvelopeSchema = z.object({ success: z.literal(true), data: appVersionSchema });

export type VersionJudgement =
  | { proven: true; stamp: AppVersion }
  /** `stamp` is present when the body parsed, so the report can say "expected X, got Y". */
  | { proven: false; reason: string; stamp: AppVersion | null };

/**
 * Does this answer prove the build the operator expects? Any answer that does
 * not is WRONG BUILD at the open and at the close (R10-SA5, R10-SA13).
 * Transport failures are the caller's: their meaning depends on the position.
 */
export function judgeVersion(
  outcome: Extract<HttpOutcome, { kind: 'response' }>,
  options: Pick<SmokeOptions, 'expectShortSha' | 'expectEnv'>,
): VersionJudgement {
  const { status, contentType, body } = outcome;
  if (isRedirect(status)) {
    // The usual cause is an SSO or protection wall in front of the deployment.
    return { proven: false, reason: `${redirectReason(status)} (a protection wall?)`, stamp: null };
  }
  if (status !== 200) {
    return { proven: false, reason: `status ${status}, expected 200`, stamp: null };
  }
  if (!isJson(contentType)) {
    return { proven: false, reason: 'the answer is not JSON', stamp: null };
  }
  const parsed = versionEnvelopeSchema.safeParse(parseJson(body));
  if (!parsed.success) {
    return { proven: false, reason: 'the answer does not match the version stamp schema', stamp: null };
  }
  const stamp = parsed.data.data;
  if (stamp.commit === null) {
    return { proven: false, reason: 'stamp has no commit', stamp };
  }
  const mismatches: string[] = [];
  if (stamp.environment !== options.expectEnv) {
    mismatches.push(`expected environment ${options.expectEnv}, got ${stamp.environment}`);
  }
  if (stamp.commit !== options.expectShortSha) {
    mismatches.push(`expected commit ${options.expectShortSha}, got ${stamp.commit}`);
  }
  if (mismatches.length > 0) {
    return { proven: false, reason: mismatches.join('; '), stamp };
  }
  return { proven: true, stamp };
}

// ── Readiness (R7, SM-FR9) ───────────────────────────────────────────────────

const healthSchema = z.object({
  success: z.literal(true),
  data: z.object({ status: z.literal('ok'), database: z.literal('ok') }),
});

export function judgeHealth(outcome: Extract<HttpOutcome, { kind: 'response' }>): Verdict {
  const { status, body } = outcome;
  if (isRedirect(status)) return fail(redirectReason(status));
  if (status !== 200) return fail(`status ${status}, expected 200`);
  if (!healthSchema.safeParse(parseJson(body)).success) {
    return fail("the answer did not report status 'ok' and database 'ok'");
  }
  return PASS;
}

// ── Public pages (R10-SA2) ───────────────────────────────────────────────────

export function judgePage(outcome: Extract<HttpOutcome, { kind: 'response' }>, marker: string): Verdict {
  const { status, contentType, body } = outcome;
  if (isRedirect(status)) return fail(redirectReason(status));
  if (status !== 200) return fail(`status ${status}, expected 200`);
  if (!isHtml(contentType)) return fail('the answer is not HTML');
  // The marker is our constant, so naming it reveals nothing about the body.
  // Quoted because P-4's marker ends in a space (SM-1 QA E-4): unquoted, the
  // reason would end in invisible whitespace. No marker contains a quote.
  if (body === null || !body.includes(marker)) return fail(`marker not found: '${marker}'`);
  return PASS;
}

// ── Anonymous refusals (R10-SA3) ─────────────────────────────────────────────

export function judgeRefusal(outcome: Extract<HttpOutcome, { kind: 'response' }>): Verdict {
  const { status, contentType } = outcome;
  if (status === 200) {
    return fail('CRITICAL: answered 200 to an anonymous call (possible data exposure)', true);
  }
  if (isRedirect(status)) return fail(redirectReason(status));
  if (status !== 401 && status !== 403) return fail(`status ${status}, expected 401 or 403`);
  // JSON separates the app's own gate from a protection or firewall wall, which
  // answers with HTML. A wall's 401 must not read as the app refusing.
  if (!isJson(contentType)) return fail(`status ${status}, but not JSON: not the app's own gate`);
  return PASS;
}
