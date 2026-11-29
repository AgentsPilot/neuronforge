/**
 * The throttle in front of the endpoints that have no login.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The behaviour worth pinning is not "it counts". It is the three judgements:
 *
 *   · failures are counted apart from successes, because a client reloading and
 *     somebody trying keys are not the same measurement and cannot share one
 *     allowance;
 *   · the caller's address is hashed, so this table never becomes a log of who
 *     looked at which invoice;
 *   · a broken counter lets the request through, because a database hiccup must
 *     not take the portal down with it.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const hit = jest.fn();

jest.mock('@/lib/repositories/RateLimitRepository', () => ({
  rateLimitRepository: { hit: (...a: unknown[]) => hit(...a) },
}));

jest.mock('@/lib/logger', () => {
  const logger = { warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn(), child: () => logger };
  return { createLogger: () => logger };
});

import { rateLimit, tooManyRequests, RATE_LIMITS } from '@/lib/security/rateLimit';
// The per-account limiter (slice 1.2a), tested at the end of this file.
import { createHash } from 'crypto';
import { createLogger } from '@/lib/logger';
import { rateLimitAccount, type AccountRateLimitRule } from '@/lib/security/rateLimit';

const requestFrom = (ip?: string) =>
  new Request('http://localhost/api/anything', {
    headers: ip ? { 'x-forwarded-for': ip } : {},
  });

beforeEach(() => {
  hit.mockReset();
  hit.mockResolvedValue({ allowed: true, hits: 1 });
});

/** The key the limiter asked the repository about. */
const keyUsed = () => hit.mock.calls[0][0] as string;

describe('successes and failures are counted apart', () => {
  it('puts a served request in the ok bucket', async () => {
    await rateLimit(requestFrom('203.0.113.9'), 'portal-read', RATE_LIMITS.read);
    expect(keyUsed()).toMatch(/^ok:portal-read:/);
  });

  it('puts a rejected credential in the fail bucket', async () => {
    await rateLimit(requestFrom('203.0.113.9'), 'portal-read', RATE_LIMITS.read, 'failure');
    expect(keyUsed()).toMatch(/^fail:portal-read:/);
  });

  it('holds failures to a much tighter allowance', async () => {
    /*
     * The whole point of two buckets. Counted together, the only limit you
     * could set is one loose enough for a client reloading — far too loose to
     * notice somebody working through tokens.
     */
    await rateLimit(requestFrom('203.0.113.9'), 'portal-read', RATE_LIMITS.read);
    const okLimit = hit.mock.calls[0][2];

    hit.mockClear();
    await rateLimit(requestFrom('203.0.113.9'), 'portal-read', RATE_LIMITS.read, 'failure');
    const failLimit = hit.mock.calls[0][2];

    expect(failLimit).toBeLessThan(okLimit);
  });

  it('keeps the two buckets on separate counters for one caller', async () => {
    await rateLimit(requestFrom('203.0.113.9'), 'portal-read', RATE_LIMITS.read);
    const ok = keyUsed();
    hit.mockClear();
    await rateLimit(requestFrom('203.0.113.9'), 'portal-read', RATE_LIMITS.read, 'failure');
    expect(keyUsed()).not.toBe(ok);
  });
});

describe('who the caller is', () => {
  it('never puts the address in the key', async () => {
    await rateLimit(requestFrom('203.0.113.9'), 'portal-read', RATE_LIMITS.read);
    expect(keyUsed()).not.toContain('203.0.113.9');
  });

  it('gives one address a stable key', async () => {
    await rateLimit(requestFrom('203.0.113.9'), 'portal-read', RATE_LIMITS.read);
    const first = keyUsed();
    hit.mockClear();
    await rateLimit(requestFrom('203.0.113.9'), 'portal-read', RATE_LIMITS.read);
    expect(keyUsed()).toBe(first);
  });

  it('gives two addresses different keys', async () => {
    await rateLimit(requestFrom('203.0.113.9'), 'portal-read', RATE_LIMITS.read);
    const first = keyUsed();
    hit.mockClear();
    await rateLimit(requestFrom('198.51.100.4'), 'portal-read', RATE_LIMITS.read);
    expect(keyUsed()).not.toBe(first);
  });

  it('reads the client, not the proxy, from a chained header', async () => {
    // `x-forwarded-for` is client-first; the rest are hops. Keying on a hop
    // would put every client behind that proxy in one bucket.
    await rateLimit(requestFrom('203.0.113.9, 70.41.3.18'), 'portal-read', RATE_LIMITS.read);
    const direct = keyUsed();
    hit.mockClear();
    await rateLimit(requestFrom('203.0.113.9'), 'portal-read', RATE_LIMITS.read);
    expect(keyUsed()).toBe(direct);
  });

  it('still counts a request with no discoverable address', async () => {
    await rateLimit(requestFrom(), 'portal-read', RATE_LIMITS.read);
    expect(hit).toHaveBeenCalled();
  });
});

describe('when the counter itself is broken', () => {
  it('lets the request through', async () => {
    /*
     * A client must still be able to open their booking and pay their bill.
     * Failing closed here would turn a database hiccup into an outage on the
     * one surface clients actually use.
     */
    hit.mockResolvedValue({ allowed: true, hits: 0, degraded: true });

    const outcome = await rateLimit(requestFrom('203.0.113.9'), 'portal-read', RATE_LIMITS.read);

    expect(outcome.allowed).toBe(true);
    expect(outcome.degraded).toBe(true);
  });
});

describe('what a throttled caller is told', () => {
  it('is refused with 429 and a retry hint, and no detail', async () => {
    const res = tooManyRequests(RATE_LIMITS.write.windowSeconds);

    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBe(String(RATE_LIMITS.write.windowSeconds));
    // Not owed a reason: naming the limit tells a prober what to pace under.
    await expect(res.json()).resolves.toEqual({ success: false, error: 'Too many requests' });
  });
});

describe('the allowances themselves', () => {
  it('are tightest where a stranger creates something', async () => {
    /*
     * Reads are a page load. Writes are a thing a client does once. Creating
     * an account or putting a file in storage costs the business, so it is the
     * tightest of the three.
     */
    expect(RATE_LIMITS.create.limit).toBeLessThan(RATE_LIMITS.write.limit);
    expect(RATE_LIMITS.write.limit).toBeLessThan(RATE_LIMITS.read.limit);
  });

  it('give every shape a failure budget below its success budget', () => {
    for (const rule of Object.values(RATE_LIMITS)) {
      expect(rule.failureLimit).toBeLessThanOrEqual(rule.limit);
      expect(rule.windowSeconds).toBeGreaterThan(0);
    }
  });
});

/*
 * ─────────────────────────────────────────────────────────────────────────────
 * rateLimitAccount: the per-account allowance (issue reporting slice 1.2a,
 * BUSINESS_OS_ISSUE_REPORTING_SLICE_1_2_WORKPLAN.md §7, tests U-1 to U-10).
 *
 * The judgements pinned here:
 *
 *   · the key carries the window, so an hour window and a day window never
 *     share a counter row, even at 00:00 UTC when both start together;
 *   · the account id is hashed into a pseudonym and never appears raw;
 *   · no request is read, so there is no address part at all;
 *   · retryAfterSeconds points at the real end of the fixed window;
 *   · a broken counter lets the request through.
 *
 * U-10 is the describe blocks above: the address-keyed tests run unchanged.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const HOUR: AccountRateLimitRule = { limit: 5, windowSeconds: 3600 };
const DAY: AccountRateLimitRule = { limit: 20, windowSeconds: 86400 };
const ROUTE = 'issue-report-submit';
const USER = '6f1c2a9e-3b7d-4c11-9a52-0e8d4b7f2c31';
const OTHER_USER = '0b9e4d21-7c3a-4f58-8e16-5a2d9c7b1e40';

const sha32 = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 32);

/** The same shared mock the module under test logs through. */
const log = createLogger({ service: 'RateLimit' }) as unknown as {
  warn: jest.Mock;
  error: jest.Mock;
  info: jest.Mock;
  debug: jest.Mock;
};

const clearLogs = () => {
  log.warn.mockClear();
  log.error.mockClear();
  log.info.mockClear();
  log.debug.mockClear();
};

const allLogText = () =>
  JSON.stringify([log.warn.mock.calls, log.error.mock.calls, log.info.mock.calls, log.debug.mock.calls]);

/** A fixed clock at a UTC instant on 2026-11-28 (Date.UTC months are 0-based). */
const at = (h: number, m: number, s: number) => () => Date.UTC(2026, 10, 28, h, m, s);

describe('rateLimitAccount: the key', () => {
  beforeEach(clearLogs);

  it('U-1: is ok:{route}:{window}:{first 32 hex of sha256(userId)}', async () => {
    await rateLimitAccount(ROUTE, USER, HOUR);

    expect(keyUsed()).toBe(`ok:${ROUTE}:3600:${sha32(USER)}`);
    expect(keyUsed().split(':')[3]).toMatch(/^[0-9a-f]{32}$/);
    // The rule's numbers reach the counter as they are.
    expect(hit.mock.calls[0][1]).toBe(3600);
    expect(hit.mock.calls[0][2]).toBe(5);
  });

  it('U-2: never holds the raw user id, nor does any log line, even over the limit', async () => {
    hit.mockResolvedValue({ allowed: false, hits: 6 });

    await rateLimitAccount(ROUTE, USER, HOUR);

    expect(keyUsed()).not.toContain(USER);
    expect(keyUsed().split(':')[3]).not.toBe(USER.slice(0, 32));
    expect(allLogText()).not.toContain(USER);
    // The pseudonym stays out of the log too: the route logs the id itself.
    expect(allLogText()).not.toContain(sha32(USER));
  });

  it('U-3: is stable for one account and different for two', async () => {
    await rateLimitAccount(ROUTE, USER, HOUR);
    const first = keyUsed();
    hit.mockClear();
    await rateLimitAccount(ROUTE, USER, HOUR);
    expect(keyUsed()).toBe(first);

    hit.mockClear();
    await rateLimitAccount(ROUTE, OTHER_USER, HOUR);
    expect(keyUsed()).not.toBe(first);
  });

  it('U-4: differs between the hour and day windows at 00:00 UTC, where both start together', async () => {
    /*
     * The counter's row is (key, window_start), and window_start is now()
     * floored to the window. At 00:00 UTC the hour and the day floor to the
     * same instant, so without the window segment both calls would share one
     * row and count each other.
     */
    const midnightSeconds = at(0, 0, 0)() / 1000;
    expect(Math.floor(midnightSeconds / 3600) * 3600).toBe(Math.floor(midnightSeconds / 86400) * 86400);

    await rateLimitAccount(ROUTE, USER, HOUR, at(0, 0, 0));
    const hourKey = keyUsed();
    hit.mockClear();
    await rateLimitAccount(ROUTE, USER, DAY, at(0, 0, 0));
    const dayKey = keyUsed();

    expect(hourKey).not.toBe(dayKey);
    expect(hourKey).toBe(`ok:${ROUTE}:3600:${sha32(USER)}`);
    expect(dayKey).toBe(`ok:${ROUTE}:86400:${sha32(USER)}`);
  });

  it('U-5: reads no request, so there is no address part', async () => {
    // Three declared parameters before the optional clock: route, userId and
    // rule. There is no request to read a header from.
    expect(rateLimitAccount.length).toBe(3);

    await rateLimitAccount(ROUTE, USER, HOUR);

    expect(hit).toHaveBeenCalledTimes(1);
    // Not the address limiter's no-address bucket either.
    expect(keyUsed()).not.toContain(sha32('unknown'));
    expect(keyUsed().split(':')).toHaveLength(4);
  });
});

describe('rateLimitAccount: the verdict', () => {
  beforeEach(clearLogs);

  it('U-6: over the limit refuses, passes the count through, and warns once without the account', async () => {
    hit.mockResolvedValue({ allowed: false, hits: 6 });

    const outcome = await rateLimitAccount(ROUTE, USER, HOUR);

    expect(outcome.allowed).toBe(false);
    expect(outcome.hits).toBe(6);
    expect(outcome.degraded).toBe(false);
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn.mock.calls[0][0]).toEqual({ route: ROUTE, windowSeconds: 3600, hits: 6, limit: 5 });
  });

  it('allows within the limit and does not warn', async () => {
    hit.mockResolvedValue({ allowed: true, hits: 3 });

    const outcome = await rateLimitAccount(ROUTE, USER, HOUR);

    expect(outcome).toMatchObject({ allowed: true, hits: 3, degraded: false });
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('U-7: fails open when the counter is broken, with no second warn of its own', async () => {
    /*
     * The repository has already warned with the key. A second line here would
     * carry nothing the first does not.
     */
    hit.mockResolvedValue({ allowed: true, hits: 0, degraded: true });

    const outcome = await rateLimitAccount(ROUTE, USER, DAY);

    expect(outcome.allowed).toBe(true);
    expect(outcome.degraded).toBe(true);
    expect(log.warn).not.toHaveBeenCalled();
  });

  it.each([
    ['blank', ''],
    ['whitespace-only', '   '],
    ['non-string', undefined as unknown as string],
  ])('U-9: a %s userId throws and is never counted', async (_label, bad) => {
    /*
     * Thrown, not refused: the id comes from a verified session, so a blank one
     * is a caller bug. A refusal would reach the user as a rate-limit message,
     * and blank ids would all share one bucket.
     */
    await expect(rateLimitAccount(ROUTE, bad, HOUR)).rejects.toThrow(/non-blank userId/);
    expect(hit).not.toHaveBeenCalled();
  });

  it.each<[string, AccountRateLimitRule]>([
    ['a 0-second window', { limit: 5, windowSeconds: 0 }],
    ['a fractional window', { limit: 5, windowSeconds: 1.5 }],
    ['a window longer than a day (86401)', { limit: 5, windowSeconds: 86401 }],
    ['a limit of 0', { limit: 0, windowSeconds: 3600 }],
  ])('C-1: %s throws and is never counted', async (_label, rule) => {
    /*
     * Outside a whole 1 to 86400 seconds, Retry-After stops meaning anything,
     * the database rejects the window (and the limiter would fail open), or
     * the window outlives the counter's one-day prune.
     */
    await expect(rateLimitAccount(ROUTE, USER, rule)).rejects.toThrow(/invalid rule/);
    expect(hit).not.toHaveBeenCalled();
  });

  it('C-1: accepts the edges, a 1-second window and a full day', async () => {
    await rateLimitAccount(ROUTE, USER, { limit: 1, windowSeconds: 1 });
    await rateLimitAccount(ROUTE, USER, { limit: 1, windowSeconds: 86400 });
    expect(hit).toHaveBeenCalledTimes(2);
  });
});

describe('rateLimitAccount: retryAfterSeconds', () => {
  it('U-8: at 10:15:00 UTC the hour window closes in 2700 seconds', async () => {
    const outcome = await rateLimitAccount(ROUTE, USER, HOUR, at(10, 15, 0));
    expect(outcome.retryAfterSeconds).toBe(2700);
  });

  it('U-8: at 23:59:59 UTC the day window closes in 1 second', async () => {
    const outcome = await rateLimitAccount(ROUTE, USER, DAY, at(23, 59, 59));
    expect(outcome.retryAfterSeconds).toBe(1);
  });

  it('U-8: on a boundary the fresh window is full length, and it is never 0', async () => {
    expect((await rateLimitAccount(ROUTE, USER, HOUR, at(0, 0, 0))).retryAfterSeconds).toBe(3600);
    expect((await rateLimitAccount(ROUTE, USER, DAY, at(0, 0, 0))).retryAfterSeconds).toBe(86400);
    expect((await rateLimitAccount(ROUTE, USER, HOUR, at(10, 59, 59))).retryAfterSeconds).toBe(1);
  });

  it("U-8: rounds up to a whole second, so it never points before the database's boundary", async () => {
    // At 10:15:00.999 the true remaining time is 2699.001 s; 2700 is the
    // rounded-up answer, the safe direction for Retry-After.
    const outcome = await rateLimitAccount(ROUTE, USER, HOUR, () => at(10, 15, 0)() + 999);
    expect(outcome.retryAfterSeconds).toBe(2700);
  });

  it('U-8: is reported on a refusal too, so the route can send it as Retry-After', async () => {
    hit.mockResolvedValue({ allowed: false, hits: 21 });
    const outcome = await rateLimitAccount(ROUTE, USER, DAY, at(22, 0, 0));
    expect(outcome.allowed).toBe(false);
    expect(outcome.retryAfterSeconds).toBe(7200);
  });
});
