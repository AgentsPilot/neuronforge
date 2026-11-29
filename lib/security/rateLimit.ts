/**
 * The throttle the unauthenticated endpoints put in front of themselves.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * TWO COUNTERS PER CALLER, AND THE SECOND IS THE POINT
 *
 * Every protected route counts a request twice over: once under `ok:` when it
 * served normally, and once under `fail:` when the credential did not verify.
 *
 * Those two are not the same measurement. A client reloading their booking
 * fifteen times is a client with bad signal; fifteen rejected tokens from one
 * address is somebody trying keys in a lock. Counting them together means the
 * only limit you can set is one loose enough for the first, which is far too
 * loose for the second — so the failure allowance is a fraction of the success
 * allowance, and it is the one that actually detects anything.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT A CALLER IS
 *
 * The client IP, from `x-forwarded-for`, hashed before it is stored. Hashed
 * because these rows would otherwise be a log of who visited which invoice,
 * retained for a day, in a table nobody thinks of as holding personal data.
 * The hash is one-way and the key is all the limiter ever needs.
 *
 * Carrier NAT and office gateways mean clients DO share an address, so the
 * allowances are deliberately generous. This is an abuse brake, not a meter:
 * the failure mode to avoid is locking a real client out of their own booking,
 * not letting an attacker have a few more tries than intended.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHEN THE LIMITER ITSELF IS BROKEN
 *
 * `fail open` for reads, `fail closed` for nothing. If the counter is
 * unreachable, a client must still be able to open their booking and pay their
 * bill — a database hiccup that takes the portal down with it would be a
 * self-inflicted outage on the surface clients actually use. The degradation
 * is logged so it is visible rather than silent.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { createHash } from 'crypto';
import type { NextRequest } from 'next/server';

import { createLogger } from '@/lib/logger';
import { rateLimitRepository } from '@/lib/repositories/RateLimitRepository';

const logger = createLogger({ service: 'RateLimit' });

/** How many of each, per window, per caller. */
export interface RateLimitRule {
  /** Requests that were served. */
  limit: number;
  /** Requests whose credential did not verify. Much tighter — see above. */
  failureLimit: number;
  windowSeconds: number;
}

/*
 * Three shapes, so a route picks the one that matches what it does rather than
 * inventing numbers. All are per caller per window.
 */
export const RATE_LIMITS = {
  /**
   * Reading something behind a token — the portal, an invoice, a calendar
   * file. Generous: this is a page a client refreshes, and several of these
   * routes are called more than once per page view.
   */
  read: { limit: 120, failureLimit: 20, windowSeconds: 300 },

  /**
   * Changing something — cancel, reschedule, answer a quote, confirm consent.
   * A client does these once or twice, ever.
   */
  write: { limit: 20, failureLimit: 10, windowSeconds: 300 },

  /**
   * Creating an account, or putting a file in object storage, from a stranger.
   * The tightest, because the cost of each one is borne by the business.
   */
  create: { limit: 10, failureLimit: 10, windowSeconds: 900 },
} as const satisfies Record<string, RateLimitRule>;

/**
 * The caller, as a key component.
 *
 * `x-forwarded-for` is a list when proxies chain; the FIRST entry is the
 * client and the rest are the hops. Falls back to a constant so a request with
 * no discoverable address is still counted — as one shared bucket, which is
 * the conservative reading.
 */
function callerKey(request: NextRequest | Request): string {
  const header =
    request.headers.get('x-forwarded-for') ??
    request.headers.get('x-real-ip') ??
    '';

  const ip = header.split(',')[0]?.trim() || 'unknown';

  // Hashed: see the note above about what this table would otherwise be.
  return createHash('sha256').update(ip).digest('hex').slice(0, 32);
}

export interface RateLimitOutcome {
  allowed: boolean;
  hits: number;
  degraded: boolean;
}

/**
 * Count one request against a route's allowance.
 *
 * `outcome: 'failure'` counts under the tighter failure budget instead. Call it
 * AFTER the credential check, so the route knows which bucket this was.
 */
export async function rateLimit(
  request: NextRequest | Request,
  route: string,
  rule: RateLimitRule,
  outcome: 'ok' | 'failure' = 'ok'
): Promise<RateLimitOutcome> {
  const bucket = outcome === 'failure' ? 'fail' : 'ok';
  const limit = outcome === 'failure' ? rule.failureLimit : rule.limit;

  const verdict = await rateLimitRepository.hit(
    `${bucket}:${route}:${callerKey(request)}`,
    rule.windowSeconds,
    limit
  );

  if (!verdict.allowed) {
    /*
     * Logged at `warn` with the route and the count, never the address. This
     * is the record an audit asks for: that the control ran, and what it did.
     */
    logger.warn({ route, bucket, hits: verdict.hits, limit }, 'Rate limit exceeded');
  }

  return {
    allowed: verdict.allowed,
    hits: verdict.hits,
    degraded: Boolean(verdict.degraded),
  };
}

/** The response a throttled caller gets. No detail: it is not owed one. */
export function tooManyRequests(windowSeconds: number): Response {
  return new Response(
    JSON.stringify({ success: false, error: 'Too many requests' }),
    {
      status: 429,
      headers: {
        'Content-Type': 'application/json',
        'Retry-After': String(windowSeconds),
      },
    }
  );
}

/*
 * ─────────────────────────────────────────────────────────────────────────────
 * PER-ACCOUNT ALLOWANCES
 *
 * The limiter above counts a stranger by address. A signed-in route that must
 * cap what one ACCOUNT does (issue reporting, OQ-S6) counts the account
 * instead: the same account on two networks shares one count, and two accounts
 * behind one gateway never share one. The function takes no request, so it
 * cannot read a header: "no IP part" is structural, not a convention.
 *
 * The account id is hashed into the key, as the address is above, so the raw
 * id never sits in the counter table or a log line. That makes the key a
 * PSEUDONYM, not anonymous: anyone holding the list of account ids can
 * recompute it. Treat the rows accordingly.
 *
 * Windows are fixed, like the counter itself (20261047): `window_start` is the
 * database's now() floored to the window in epoch seconds, so a 3600-second
 * window is the clock hour and an 86400-second window is the UTC calendar day,
 * which is not the user's local day.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/** One per-account allowance: requests per fixed window. */
export interface AccountRateLimitRule {
  limit: number;
  windowSeconds: number;
}

export interface AccountRateLimitOutcome extends RateLimitOutcome {
  /**
   * Seconds until this window closes: the route's `Retry-After`. Always at
   * least 1 and at most `windowSeconds`.
   */
  retryAfterSeconds: number;
}

/** The longest per-account window: one day, the counter's prune horizon. */
const MAX_ACCOUNT_WINDOW_SECONDS = 86400;

/** The account as a key component: a pseudonym, see the note above. */
function accountKey(userId: string): string {
  return createHash('sha256').update(userId).digest('hex').slice(0, 32);
}

/**
 * Count one request against an ACCOUNT's allowance in one fixed window.
 *
 * Call it after validation and before the effect, once per window. The key is
 * `ok:{route}:{windowSeconds}:{accountKey}`. The window segment is there on
 * purpose: from 00:00 to 00:59 UTC an hour window and a day window floor to the
 * same instant, so with one key the two calls would land on the same row and
 * count each other's hits.
 *
 * Fails open, as `rateLimit` does: a degraded counter passes through as
 * `allowed: true, degraded: true`. No warn is added here for that case, because
 * the repository already logs it with the key.
 *
 * A blank `userId` throws rather than answering `allowed: false`: it is a
 * caller bug (the id comes from a verified session), and a refusal would reach
 * the user as a rate-limit message, which is the wrong one. Blank ids would
 * also all share one bucket if they were counted.
 *
 * An invalid rule throws too, before anything is counted: the window must be a
 * whole number of seconds from 1 to 86400 and the limit a positive integer.
 * Outside that, `retryAfterSeconds` stops meaning anything (a 0 window gives
 * NaN, a fraction a fractional Retry-After), the database rejects a
 * non-positive window (the repository would degrade, so the call would be
 * allowed), and a window longer than a day outlives the counter's one-day
 * prune, which would reset its live row.
 *
 * Both throws are caller bugs. The route calls this inside its try/catch, so
 * a throw becomes its generic 500.
 *
 * `now` is injectable so the window edges can be tested.
 */
export async function rateLimitAccount(
  route: string,
  userId: string,
  rule: AccountRateLimitRule,
  now: () => number = Date.now
): Promise<AccountRateLimitOutcome> {
  if (typeof userId !== 'string' || userId.trim() === '') {
    throw new Error('rateLimitAccount: a non-blank userId is required');
  }
  if (
    !Number.isInteger(rule.windowSeconds) ||
    rule.windowSeconds < 1 ||
    rule.windowSeconds > MAX_ACCOUNT_WINDOW_SECONDS ||
    !Number.isInteger(rule.limit) ||
    rule.limit < 1
  ) {
    throw new Error('rateLimitAccount: invalid rule (windowSeconds 1 to 86400, limit a positive integer)');
  }

  const verdict = await rateLimitRepository.hit(
    `ok:${route}:${rule.windowSeconds}:${accountKey(userId)}`,
    rule.windowSeconds,
    rule.limit
  );

  if (!verdict.allowed) {
    // The route, the window and the count; never the account or its key. The
    // route's own log line carries the user id where it is needed.
    logger.warn(
      { route, windowSeconds: rule.windowSeconds, hits: verdict.hits, limit: rule.limit },
      'Account rate limit exceeded'
    );
  }

  // The same flooring the database uses, so this points at the real end of
  // the window. Server and database clocks differ by seconds at most.
  const elapsed = Math.floor(now() / 1000) % rule.windowSeconds;

  return {
    allowed: verdict.allowed,
    hits: verdict.hits,
    degraded: Boolean(verdict.degraded),
    retryAfterSeconds: rule.windowSeconds - elapsed,
  };
}
