/**
 * The release smoke's text report and usage message (R10 SM-1, SM-FR13).
 *
 * Built only from a `SmokeResult`, which by construction holds no response
 * body, header or cookie: the one piece of body data it carries is the stamp's
 * `environment`, `commit` and `builtAt`, which are public by design (R10-SA12).
 * Plain ASCII, so it pastes cleanly into a release PR from any terminal.
 */

import { CLOSE_FAILURE_TEXT, type CheckResult, type SmokeResult } from './smoke';

export const USAGE = [
  'Usage: npm run release:smoke -- --base-url=<origin> --expect-sha=<sha> --expect-env=<staging|production>',
  '',
  '  --base-url      https:// origin with no path, query or credentials (http:// only for localhost)',
  '  --expect-sha    the commit you expect to be live: 7 to 40 hex characters',
  '  --expect-env    staging or production (local is allowed against http://localhost only)',
  '  --booking-path  optional P-4 page, shaped /c/<code>/book (or set SMOKE_BOOKING_PATH).',
  '                  Staging only; without it P-4 is SKIPPED.',
  '',
  'Exit codes: 0 GREEN, 1 RED or WRONG BUILD, 2 bad arguments or target unreachable.',
].join('\n');

export function formatUsageError(error: string): string {
  return `release-smoke: ${error}\n\n${USAGE}\n`;
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function pad(text: string, width: number): string {
  return text.length >= width ? `${text} ` : text.padEnd(width);
}

function checkLine(check: CheckResult): string {
  const number = String(check.number).padStart(2, '0');
  const status = check.status === null ? '-' : String(check.status);
  const time = check.durationMs === null ? '-' : `${check.durationMs} ms`;
  return `${number}  ${pad(check.name, 26)}${pad(check.target, 30)}${pad(check.outcome, 9)}${pad(status, 8)}${time}`;
}

/**
 * The stamp's commit only when the opening call proved the build AND the close
 * did not give WRONG BUILD (S-2): a pasted WRONG BUILD report must never show a
 * SHA as tested.
 */
function shaTested(result: SmokeResult): string {
  if (result.closeFailure !== null) return `none (${CLOSE_FAILURE_TEXT[result.closeFailure]})`;
  const openProven = result.checks[0]?.outcome === 'PASS';
  return openProven && result.stamp?.commit ? result.stamp.commit : 'none (build not proven)';
}

function verdictLine(result: SmokeResult): string {
  if (result.verdict === null) return `Verdict: none - target unreachable (exit ${result.exitCode})`;
  return `Verdict: ${result.verdict} (exit ${result.exitCode})`;
}

export function formatReport(result: SmokeResult): string {
  const lines: string[] = [];
  lines.push('AgentsPilot release smoke');
  lines.push('');
  // The origin is never printed, for any environment (R10 SM-2, C-2): the repo
  // is public, Staging's origin must stay out of a posted report, and one code
  // path with no environment check cannot forget. The environment names the target.
  lines.push(`Target     ${result.expectEnv} (origin not printed)`);
  lines.push(`Run id     smoke-${result.runId}  (x-correlation-id smoke-${result.runId}-NN)`);
  lines.push(`Expected   ${result.expectEnv}, commit ${result.expectShortSha} (from ${result.expectSha})`);
  if (result.stamp === null) {
    lines.push('Stamp      not read');
  } else {
    const { environment, commit, builtAt } = result.stamp;
    lines.push(`Stamp      environment ${environment}, commit ${commit ?? 'none'}, built ${builtAt ?? 'unknown'}`);
  }
  lines.push(`Started    ${iso(result.startedAt)}`);
  lines.push(`Finished   ${iso(result.finishedAt)}`);
  lines.push('');
  lines.push(`#   ${pad('Check', 26)}${pad('Target', 30)}${pad('Result', 9)}${pad('Status', 8)}Time`);
  for (const check of result.checks) {
    lines.push(checkLine(check));
    if (check.reason !== null && check.outcome === 'FAIL') {
      lines.push(`      -> ${check.reason}`);
    }
  }
  lines.push('');
  lines.push(`SHA tested ${shaTested(result)}`);
  const critical = result.checks.filter((c) => c.critical);
  if (critical.length > 0) {
    lines.push(`CRITICAL   ${critical.length} protected route(s) answered 200 anonymously: possible data exposure`);
  }
  lines.push(verdictLine(result));
  return `${lines.join('\n')}\n`;
}
