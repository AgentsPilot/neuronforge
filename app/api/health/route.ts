/**
 * GET /api/health — readiness probe (DEVELOPMENT_LIFECYCLE.md R7; SA R7-SA1..SA12).
 *
 * Answers one question with its status code: is the app serving AND does the
 * database answer? 200 when both, 503 when the database does not. The uptime
 * monitor (R8) alerts on any non-2xx, so the status code is the contract.
 * `/api/system/health` stays the liveness probe (app up, no DB).
 *
 * PUBLIC ON PURPOSE (R7-SA8, on the `/api/version` Q4 precedent): an external
 * monitor calls it with no session and no secret. It returns no secret, takes
 * no input and changes nothing, so there is nothing to authorise and nothing
 * to audit. Both bodies are constants: no timestamp, latency, error text or
 * code, environment name or version can reach a caller, and a 503 does not say
 * whether the database errored or timed out.
 *
 * SHORT IN-PROCESS CACHE + SINGLE-FLIGHT (R7-SA7, approved as the one new
 * pattern by R7-SA11). The route is unauthenticated, so without a guard every
 * request would be one service-role query. Instead:
 *   - the last verdict, ok OR unreachable, is reused for HEALTH_CACHE_TTL_MS;
 *   - while a ping is in flight, concurrent requests share it rather than
 *     starting their own.
 * So a burst costs at most one query per TTL per server instance. Ten seconds
 * is far below any monitor's interval, so the monitor still sees a fresh
 * answer. Caching "unreachable" too means an outage does not turn every probe
 * into a full deadline wait against a database that is already struggling.
 * The cache is per instance and lost on a cold start, which is harmless: the
 * next request simply pings.
 *
 * The ping runs under `underDeadline` (R7-SA4): past HEALTH_DB_DEADLINE_MS the
 * request is aborted through the signal and the answer is 503.
 *
 * @module app/api/health/route
 */

import { NextRequest, NextResponse } from 'next/server';

import { ReadDeadlineError, underDeadline, type ReadTiming } from '@/lib/admin/readUnderDeadline';
import { createLogger } from '@/lib/logger';
import { systemHealthRepository } from '@/lib/repositories/SystemHealthRepository';

// Without this, Next could render a request-independent GET once at build
// time and the probe would report the database as it was during the build.
export const dynamic = 'force-dynamic';
// The Supabase client and `underDeadline` need the Node runtime, not Edge.
export const runtime = 'nodejs';

const logger = createLogger({ module: 'HealthAPI' });

// Not exported: a route file may export only the fields Next.js knows.
/** Longest the database ping may take before the probe answers 503. */
const HEALTH_DB_DEADLINE_MS = 3000;
/** How long one ping's verdict, ok or unreachable, is reused. */
const HEALTH_CACHE_TTL_MS = 10_000;

/** A probe's answer must never be served from a CDN or browser cache. */
const NO_STORE = { 'Cache-Control': 'no-store' };

type DatabaseVerdict = 'ok' | 'unreachable';

let cachedVerdict: { verdict: DatabaseVerdict; expiresAt: number } | null = null;
let inFlight: Promise<DatabaseVerdict> | null = null;

/** One real ping. Never throws; logs only when the database did not answer. */
async function pingOnce(correlationId: string): Promise<DatabaseVerdict> {
  const timings: ReadTiming[] = [];
  try {
    const result = await underDeadline(
      'database',
      timings,
      (signal) => systemHealthRepository.pingDatabase(signal),
      HEALTH_DB_DEADLINE_MS
    );
    if (result.ok) {
      logger.debug({ correlationId }, 'Health check: database ok');
      return 'ok';
    }
    const reason = result.error instanceof ReadDeadlineError ? 'timeout' : 'error';
    logger.error({ err: result.error, reason, correlationId }, 'Health check: database unreachable');
    return 'unreachable';
  } catch (err) {
    // underDeadline does not throw; this only guards against that changing.
    logger.error({ err, reason: 'error', correlationId }, 'Health check: database unreachable');
    return 'unreachable';
  }
}

/** The cached verdict if fresh, else the in-flight ping, else a new ping. */
function databaseVerdict(correlationId: string): Promise<DatabaseVerdict> {
  if (cachedVerdict && Date.now() < cachedVerdict.expiresAt) {
    return Promise.resolve(cachedVerdict.verdict);
  }
  if (inFlight) return inFlight;

  // The TTL counts from the verdict, not from the request that started the ping.
  const thisPing: Promise<DatabaseVerdict> = pingOnce(correlationId)
    .then((verdict) => {
      cachedVerdict = { verdict, expiresAt: Date.now() + HEALTH_CACHE_TTL_MS };
      return verdict;
    })
    .finally(() => {
      // Clear only our own promise, so the reset never depends on write order.
      if (inFlight === thisPing) inFlight = null;
    });
  inFlight = thisPing;
  return thisPing;
}

// Takes no input: neither query parameters nor a body are read, so there is
// nothing to validate. A cache-busting `?t=…` from a monitor is ignored, never
// a 400. Only GET is exported; Next answers HEAD from it.
export async function GET(request: NextRequest) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();

  const verdict = await databaseVerdict(correlationId);

  if (verdict === 'ok') {
    return NextResponse.json(
      { success: true, data: { status: 'ok', database: 'ok' } },
      { status: 200, headers: NO_STORE }
    );
  }
  return NextResponse.json(
    { success: false, error: 'Database unreachable' },
    { status: 503, headers: NO_STORE }
  );
}
