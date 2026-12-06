/**
 * Fixed values of the release smoke (R10 SM-1).
 *
 * Everything the smoke sends or looks for is listed here, so a copy change on a
 * page, or a new refusal route, is a one-line edit in one place — and a review
 * of this file is a review of everything the smoke can touch.
 *
 * Rulings: docs/requirements/R10_SMOKE_TEST_REQUIREMENT.md, R10-SA2 (markers),
 * R10-SA3 (refusal list), R10-SA6 (timeout), R10-SA7 (identity), R10-SA8 (P-4).
 */

/** Names no person, environment or machine (R10-SA7). */
export const SMOKE_USER_AGENT = 'AgentsPilot-Release-Smoke/1';

/** Every request carries `smoke-<run>-<nn>` so a run can be found in the request logs. */
export const CORRELATION_PREFIX = 'smoke';

/** Per request. No retry of any kind: a timeout is a FAIL, and the operator re-runs by hand (R10-SA6). */
export const REQUEST_TIMEOUT_MS = 15_000;

/**
 * The only shape `--booking-path` may take (R10-SA8). Anything else would turn
 * the argument into a way to GET an arbitrary path — a smart link, a manage
 * token page, a cron route.
 */
export const BOOKING_PATH_SHAPE = /^\/c\/[A-Za-z0-9_-]{1,64}\/book$/;

/** Env var alternative to `--booking-path`. Never committed: a business code is an identifier. */
export const BOOKING_PATH_ENV = 'SMOKE_BOOKING_PATH';

export const VERSION_PATH = '/api/version';
export const HEALTH_PATH = '/api/health';

export interface PageCheckDef {
  /** Stable id used in the report (P-1 …). */
  readonly id: string;
  readonly path: string;
  /** A substring the rendered HTML must contain. Printed in a failure reason; it is ours, not the server's. */
  readonly marker: string;
}

/**
 * Public pages (R10-SA2). Paths have no trailing slash: Next would 308 `/book/`
 * to `/book`, and any 3xx is a fail (R10-SA4).
 */
export const PAGE_CHECKS: readonly PageCheckDef[] = [
  // app/page.tsx, the h1. The root <title> is shared with not-found, so it proves nothing.
  { id: 'P-1', path: '/', marker: 'AI Workforce' },
  // app/book/page.tsx metadata. Its not-found sibling sets no title and answers 404.
  { id: 'P-2', path: '/book', marker: '<title>Booking</title>' },
  // app/invite/InviteShell.tsx (via page.tsx), rendered server-side in the loading state.
  { id: 'P-3', path: '/invite', marker: 'data-testid="invite-page"' },
];

/**
 * P-4, run only when the operator supplies a path. The marker comes from
 * components/public/PublicBookingPage.tsx `publicBookingMetadata`: an UNKNOWN
 * code still answers 200 with "Book an Appointment", so status alone would be a
 * false green. "Book with " appears only when the business resolved.
 */
export const BOOKING_PAGE_ID = 'P-4';
export const BOOKING_PAGE_MARKER = '<title>Book with ';

export interface RefusalCheckDef {
  readonly id: string;
  readonly path: string;
}

/**
 * Signed-in GET routes that must refuse an anonymous caller (R10-SA3). Each was
 * verified to answer 401 BEFORE any database read or write, LLM call, email or
 * audit write. A new entry needs SA review: never a route whose anonymous path
 * writes, nor /api/cron/*, /api/public/*, /go/* or anything that takes a token.
 */
export const REFUSAL_CHECKS: readonly RefusalCheckDef[] = [
  { id: 'A-1', path: '/api/admin/users' },
  { id: 'A-2', path: '/api/crm/contacts' },
  { id: 'A-3', path: '/api/business-os/preferences' },
  { id: 'A-4', path: '/api/user/profile' },
];

/** Environments `--expect-env` accepts (R10-SA5). `local` only with an http://localhost base URL. */
export const EXPECTABLE_ENVIRONMENTS = ['staging', 'production', 'local'] as const;
export type ExpectableEnvironment = (typeof EXPECTABLE_ENVIRONMENTS)[number];
