/**
 * maintenance-probe: does this deployment answer the way maintenance mode says
 * it should, with the switch on or with it off? (Maintenance mode MM-2;
 * requirement docs/requirements/MAINTENANCE_MODE_REQUIREMENT.md §4 R-3, R-4
 * and §6; runbook docs/runbooks/MAINTENANCE_WINDOW_RUNBOOK.md.)
 *
 * Black-box and read-only: GETs only, redirects never followed, no real
 * cookie, no secret, no env file. The one cookie it ever sends is a made-up
 * session cookie (`PROBE_SESSION_COOKIE`) on a made-up API path
 * (`PROBE_API_PATH`): the gate matches session cookies by NAME only, so it is
 * enough to make the gate treat the call as an owner's, and the path does not
 * exist, so with the switch off the call ends in a 404 and touches no route.
 *
 * The report never prints the base URL or a customer path (an invoice or
 * proposal path carries a token), only fixed labels.
 *
 * Every decision lives here and is unit tested with an injected `fetch`;
 * `run.ts` is the thin shell.
 */

import { parseBaseUrl } from '../release-smoke/args';
import { isCustomerSurfacePath } from '@/lib/routing/customerSurfacePaths';

// ─── Fixed values ────────────────────────────────────────────────────────────

/** Names no person, environment or machine. */
export const PROBE_USER_AGENT = 'AgentsPilot-Maintenance-Probe/1';

/** R-1: the constant the gate sends. */
export const EXPECTED_RETRY_AFTER = '1800';

/** A gated owner page. Signed out, so with the switch off it is a 200 or a sign-in redirect. */
export const OWNER_PAGE_PATH = '/business-os';

/** Does not exist: with the switch off, a session-carrying call gets a 404 and touches no route. */
export const PROBE_API_PATH = '/api/maintenance-probe';

/**
 * Matches the gate's generic session-cookie NAME (`sb-<anything>-auth-token`),
 * which is all the gate looks at (R-3). It is not a real session: no route
 * accepts it, and it names no project.
 */
export const PROBE_SESSION_COOKIE = 'sb-maintenance-probe-auth-token=probe';

/** Sign-in must stay up during a window (R-3). A static client page: 200 with no data. */
export const SIGN_IN_PATH = '/auth/callback';

/** A customer surface that renders with no data, always checked. */
export const DEFAULT_CUSTOMER_PATH = '/account-deleted';

export const REQUEST_TIMEOUT_MS = 15_000;
export const WAIT_STEP_MS = 5_000;
export const MAX_WAIT_SECONDS = 300;

// ─── Arguments ───────────────────────────────────────────────────────────────

export type Expectation = 'on' | 'off';

export interface ProbeOptions {
  readonly baseUrl: string;
  readonly expect: Expectation;
  /** Operator-supplied customer surfaces (a real booking page, a business site). */
  readonly customerPaths: readonly string[];
  /** Seconds to keep re-checking the owner page until it shows the expected state. 0: no wait. */
  readonly waitSeconds: number;
}

export type ParseResult = { ok: true; options: ProbeOptions } | { ok: false; error: string };

export const USAGE = [
  'Usage: npm run -s maintenance:probe -- --base-url=<origin> --expect=<on|off>',
  '         [--customer-path=<path>]... [--wait=<seconds>]',
  '',
  '  --base-url       The deployment origin, https:// (http://localhost allowed).',
  '  --expect         on: the switch should be on. off: it should be off.',
  '  --customer-path  A customer page that must stay 200, such as a real booking page',
  '                   (/c/<code>/book) or business site (/site/...). Repeatable. Never printed.',
  '                   /go/, /invoice/, /proposal/ and /consent/ are refused: they record',
  '                   clicks or views, or carry a token.',
  `  --wait           Re-check the owner page every ${WAIT_STEP_MS / 1000} s for up to this many seconds`,
  `                   (max ${MAX_WAIT_SECONDS}) until it shows the expected state, then run every check.`,
  '',
  'Exit: 0 all checks pass, 1 a check failed, 2 usage error.',
  '',
].join('\n');

const KNOWN_FLAGS = new Set(['base-url', 'expect', 'customer-path', 'wait']);

/**
 * Customer surfaces that may record something or carry a token when fetched:
 * `/go/` writes a click into the owner's analytics and answers 302; invoice,
 * proposal and consent paths carry a token. The probe never fetches them.
 */
const REFUSED_CUSTOMER_PREFIXES = ['/go/', '/invoice/', '/proposal/', '/consent/'] as const;

/** A customer path: a plain, read-only path the gate exempts, with no query, fragment or dot segment. */
export function isAcceptableCustomerPath(path: string): boolean {
  if (!path.startsWith('/') || path.startsWith('//')) return false;
  if (/[?#\s]/.test(path) || path.split('/').some((seg) => seg === '..' || seg === '.')) return false;
  if (REFUSED_CUSTOMER_PREFIXES.some((prefix) => path.startsWith(prefix))) return false;
  return isCustomerSurfacePath(path);
}

/** Error messages name the flag, never the rejected value. */
export function parseArgs(argv: readonly string[]): ParseResult {
  const single = new Map<string, string>();
  const customerPaths: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) return { ok: false, error: 'Unexpected positional argument.' };
    const eq = token.indexOf('=');
    const name = eq === -1 ? token.slice(2) : token.slice(2, eq);
    if (!KNOWN_FLAGS.has(name)) return { ok: false, error: `Unknown option --${name}.` };
    let value: string | undefined;
    if (eq !== -1) {
      value = token.slice(eq + 1);
    } else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) {
      value = argv[i + 1];
      i += 1;
    }
    if (value === undefined || value.trim() === '') return { ok: false, error: `--${name} needs a value.` };
    value = value.trim();
    if (name === 'customer-path') {
      if (!isAcceptableCustomerPath(value)) {
        return { ok: false, error: '--customer-path must be a read-only customer page (/book, /c/, /site, ...) with no query; /go/, /invoice/, /proposal/ and /consent/ are refused.' };
      }
      customerPaths.push(value);
      continue;
    }
    if (single.has(name)) return { ok: false, error: `--${name} was given more than once.` };
    single.set(name, value);
  }

  const rawBase = single.get('base-url');
  const rawExpect = single.get('expect');
  if (rawBase === undefined) return { ok: false, error: '--base-url is required.' };
  if (rawExpect === undefined) return { ok: false, error: '--expect is required (on or off).' };

  const base = parseBaseUrl(rawBase);
  if (!base.ok) return base;
  if (rawExpect !== 'on' && rawExpect !== 'off') return { ok: false, error: '--expect must be on or off.' };

  let waitSeconds = 0;
  const rawWait = single.get('wait');
  if (rawWait !== undefined) {
    if (!/^\d{1,3}$/.test(rawWait) || Number(rawWait) > MAX_WAIT_SECONDS) {
      return { ok: false, error: `--wait must be a whole number of seconds from 0 to ${MAX_WAIT_SECONDS}.` };
    }
    waitSeconds = Number(rawWait);
  }

  return { ok: true, options: { baseUrl: base.origin, expect: rawExpect, customerPaths, waitSeconds } };
}

// ─── HTTP ────────────────────────────────────────────────────────────────────

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface ProbeDeps {
  readonly fetch: FetchLike;
  readonly sleep: (ms: number) => Promise<void>;
  readonly now: () => number;
}

export type Answer =
  | {
      readonly kind: 'response';
      readonly status: number;
      readonly retryAfter: string | null;
      readonly cacheControl: string;
      readonly contentType: string;
      readonly hasLocation: boolean;
      readonly hasSetCookie: boolean;
      readonly body: string;
    }
  | { readonly kind: 'transport' };

/** One GET. Never throws, never follows a redirect, never sends a real credential. */
export async function probeGet(fetchFn: FetchLike, url: string, withProbeSession: boolean): Promise<Answer> {
  const headers: Record<string, string> = { 'User-Agent': PROBE_USER_AGENT, 'Accept-Language': 'en' };
  if (withProbeSession) headers.Cookie = PROBE_SESSION_COOKIE;
  try {
    const res = await fetchFn(url, {
      method: 'GET',
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const body = await res.text();
    return {
      kind: 'response',
      status: res.status,
      retryAfter: res.headers.get('retry-after'),
      cacheControl: (res.headers.get('cache-control') ?? '').toLowerCase(),
      contentType: (res.headers.get('content-type') ?? '').toLowerCase(),
      hasLocation: res.headers.has('location'),
      hasSetCookie: res.headers.has('set-cookie'),
      body,
    };
  } catch {
    // The reason is not printed: an error message could carry the URL.
    return { kind: 'transport' };
  }
}

// ─── Judges ──────────────────────────────────────────────────────────────────

export interface CheckResult {
  readonly id: string;
  readonly label: string;
  readonly pass: boolean;
  /** Ours, never server text. */
  readonly detail: string;
}

const NOINDEX_RE = /<meta\s+name="robots"\s+content="[^"]*noindex/i;

function statusOf(a: Answer): string {
  return a.kind === 'response' ? String(a.status) : 'no answer (timeout or network)';
}

/** Problems with the R-4 headers every maintenance 503 carries. Empty when all is right. */
function contractProblems(a: Extract<Answer, { kind: 'response' }>): string[] {
  const problems: string[] = [];
  if (a.retryAfter !== EXPECTED_RETRY_AFTER) problems.push(`Retry-After is not ${EXPECTED_RETRY_AFTER}`);
  if (!a.cacheControl.split(',').map((s) => s.trim()).includes('no-store')) problems.push('Cache-Control lacks no-store');
  if (a.hasLocation) problems.push('has a Location header');
  if (a.hasSetCookie) problems.push('sets a cookie');
  return problems;
}

export function judgeOwnerPage(a: Answer, expect: Expectation): CheckResult {
  const id = 'MP-1';
  const label = 'Owner page, signed out';
  if (a.kind !== 'response') return { id, label, pass: false, detail: statusOf(a) };
  if (expect === 'off') {
    return a.status === 503
      ? { id, label, pass: false, detail: '503: the switch still reads on' }
      : { id, label, pass: true, detail: `${a.status} (not the maintenance page)` };
  }
  if (a.status !== 503) return { id, label, pass: false, detail: `${a.status}, expected 503: the switch does not read on` };
  const problems = contractProblems(a);
  if (!a.contentType.startsWith('text/html') || !a.contentType.includes('charset=utf-8')) problems.push('not text/html; charset=utf-8');
  if (!NOINDEX_RE.test(a.body)) problems.push('no robots noindex');
  return problems.length === 0
    ? { id, label, pass: true, detail: `503, Retry-After ${EXPECTED_RETRY_AFTER}, no-store, noindex` }
    : { id, label, pass: false, detail: `503 but ${problems.join('; ')}` };
}

function isMaintenanceJson(body: string): boolean {
  try {
    const parsed: unknown = JSON.parse(body);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
    const keys = Object.keys(parsed).sort();
    const obj = parsed as { success?: unknown; error?: unknown };
    return (
      keys.length === 2 &&
      keys[0] === 'error' &&
      keys[1] === 'success' &&
      obj.success === false &&
      typeof obj.error === 'string' &&
      /maintenance/i.test(obj.error)
    );
  } catch {
    return false;
  }
}

export function judgeOwnerApi(a: Answer, expect: Expectation): CheckResult {
  const id = 'MP-2';
  const label = 'Owner API call with a session';
  if (a.kind !== 'response') return { id, label, pass: false, detail: statusOf(a) };
  if (expect === 'off') {
    return a.status === 503
      ? { id, label, pass: false, detail: '503: the switch still reads on' }
      : { id, label, pass: true, detail: `${a.status} (not gated)` };
  }
  if (a.status !== 503) return { id, label, pass: false, detail: `${a.status}, expected 503 JSON` };
  const problems = contractProblems(a);
  if (!a.contentType.startsWith('application/json')) problems.push('not application/json');
  if (!isMaintenanceJson(a.body)) problems.push('body is not exactly { success: false, error }');
  return problems.length === 0
    ? { id, label, pass: true, detail: `503 JSON, Retry-After ${EXPECTED_RETRY_AFTER}, no-store` }
    : { id, label, pass: false, detail: `503 but ${problems.join('; ')}` };
}

/** Crons, signed webhooks and anonymous customers carry no session, so they are never gated. */
export function judgeApiWithoutSession(a: Answer): CheckResult {
  const id = 'MP-3';
  const label = 'API call without a session (crons, webhooks)';
  if (a.kind !== 'response') return { id, label, pass: false, detail: statusOf(a) };
  return a.status === 503
    ? { id, label, pass: false, detail: '503: a call with no session was gated' }
    : { id, label, pass: true, detail: `${a.status} (not gated)` };
}

/** Must be a plain 200 in both states. A redirect is a failure: it is not the page. */
export function judgeStaysUp(id: string, label: string, a: Answer): CheckResult {
  if (a.kind !== 'response') return { id, label, pass: false, detail: statusOf(a) };
  return a.status === 200
    ? { id, label, pass: true, detail: '200' }
    : { id, label, pass: false, detail: `${a.status}, expected 200` };
}

// ─── Run ─────────────────────────────────────────────────────────────────────

export interface ProbeResult {
  readonly expect: Expectation;
  /** null when no wait was asked for; else whether the owner page reached the expected state in time. */
  readonly waited: { readonly seconds: number; readonly reached: boolean } | null;
  readonly checks: readonly CheckResult[];
  readonly exitCode: 0 | 1;
}

function ownerPageShowsExpected(a: Answer, expect: Expectation): boolean {
  if (a.kind !== 'response') return false;
  return expect === 'on' ? a.status === 503 : a.status !== 503;
}

export async function runProbe(options: ProbeOptions, deps: ProbeDeps): Promise<ProbeResult> {
  const url = (path: string) => `${options.baseUrl}${path}`;

  let waited: ProbeResult['waited'] = null;
  if (options.waitSeconds > 0) {
    const started = deps.now();
    const deadline = started + options.waitSeconds * 1000;
    let reached = false;
    for (;;) {
      if (ownerPageShowsExpected(await probeGet(deps.fetch, url(OWNER_PAGE_PATH), false), options.expect)) {
        reached = true;
        break;
      }
      if (deps.now() + WAIT_STEP_MS > deadline) break;
      await deps.sleep(WAIT_STEP_MS);
    }
    waited = { seconds: Math.round((deps.now() - started) / 1000), reached };
  }

  const checks: CheckResult[] = [
    judgeOwnerPage(await probeGet(deps.fetch, url(OWNER_PAGE_PATH), false), options.expect),
    judgeOwnerApi(await probeGet(deps.fetch, url(PROBE_API_PATH), true), options.expect),
    judgeApiWithoutSession(await probeGet(deps.fetch, url(PROBE_API_PATH), false)),
    judgeStaysUp('MP-4', 'Sign-in page', await probeGet(deps.fetch, url(SIGN_IN_PATH), false)),
    judgeStaysUp('MP-5', 'Customer page (built in)', await probeGet(deps.fetch, url(DEFAULT_CUSTOMER_PATH), false)),
  ];
  for (let i = 0; i < options.customerPaths.length; i += 1) {
    checks.push(
      judgeStaysUp(`MP-6.${i + 1}`, `Customer page #${i + 1} (given)`, await probeGet(deps.fetch, url(options.customerPaths[i]), false)),
    );
  }

  return { expect: options.expect, waited, checks, exitCode: checks.every((c) => c.pass) ? 0 : 1 };
}

// ─── Report ──────────────────────────────────────────────────────────────────

/** Fixed labels and our own words only: never the base URL, a path the operator gave, or server text. */
export function formatReport(result: ProbeResult): string {
  const lines = [`maintenance-probe: expecting the switch ${result.expect.toUpperCase()}`];
  if (result.waited) {
    lines.push(
      result.waited.reached
        ? `  waited ${result.waited.seconds} s for the owner page to show it`
        : `  gave up waiting after ${result.waited.seconds} s: the owner page never showed it`,
    );
  }
  for (const c of result.checks) {
    lines.push(`  ${c.pass ? 'PASS' : 'FAIL'}  ${c.id}  ${c.label}: ${c.detail}`);
  }
  const failed = result.checks.filter((c) => !c.pass).length;
  lines.push(failed === 0 ? `RESULT: PASS (${result.checks.length} checks)` : `RESULT: FAIL (${failed} of ${result.checks.length} checks failed)`);
  return `${lines.join('\n')}\n`;
}

export type Sink = (text: string) => void;

export async function runCli(argv: readonly string[], deps: ProbeDeps, write: Sink): Promise<0 | 1 | 2> {
  const parsed = parseArgs(argv);
  if (!parsed.ok) {
    write(`maintenance-probe: ${parsed.error}\n\n${USAGE}`);
    return 2;
  }
  const result = await runProbe(parsed.options, deps);
  write(formatReport(result));
  return result.exitCode;
}
