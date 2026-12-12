/**
 * The one place this application writes CORS headers.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Nine V6 routes used to answer every preflight with a wildcard origin, and
 * nobody outside this app ever called them. A route that needs another origin
 * to call it names that origin here, through a policy, and gets its headers
 * from these functions. A source guard
 * (`lib/security/__tests__/cors-wildcard.guard.test.ts`) fails any other file
 * that writes the allow-origin header, and any file that sets it to a wildcard.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The rules:
 *
 *   H1  A policy lists exact origins (`scheme://host[:port]`, no path, no
 *       trailing slash). A wildcard or `null` throws. Take origins from
 *       `lib/utils/origins.ts`, never as a literal at the call site.
 *   H2  An Origin that is not on the list gets NO allow-origin header. Not
 *       `'null'`: sandboxed iframes and `data:` pages send `Origin: null`, so
 *       echoing `'null'` would let them read the reply.
 *   H3  `Vary: Origin` is always set, so a cache never hands one origin's
 *       answer to another.
 *   H4  No `Access-Control-Allow-Credentials`. No caller needs cookies across
 *       origins; adding it is a new pattern and needs SA review.
 *   H5  Every response from a CORS route carries these headers, the 401, 403,
 *       429 and 500 included. Without them the browser hides the reply and its
 *       status from the caller. Spread `corsHeaders()` into each response, or
 *       wrap one you did not build (a rate-limit 429, say) with `withCors()`.
 *
 * Origin matching is exact string equality. No prefix, suffix or pattern match.
 */

import { NextResponse } from 'next/server';

export interface CorsPolicy {
  /** Exact origins allowed to call the route, e.g. `[marketingOrigin()]`. */
  allowedOrigins: readonly string[];
  /** e.g. `'POST, OPTIONS'`. */
  methods: string;
  /** e.g. `'authorization, content-type, x-correlation-id'`. */
  allowHeaders: string;
  /** How long a browser may cache the preflight. Omitted: no Max-Age header. */
  maxAgeSeconds?: number;
}

/** `scheme://host[:port]` and nothing more. */
const ORIGIN_SHAPE = /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/i;

/** H1: refuse a policy that is a wildcard, `null`, or not an origin at all. */
function assertValidPolicy(policy: CorsPolicy): void {
  if (policy.allowedOrigins.length === 0) {
    throw new Error('CORS policy lists no origins');
  }
  for (const origin of policy.allowedOrigins) {
    if (origin === '*' || origin === 'null') {
      throw new Error(`CORS policy may not allow ${JSON.stringify(origin)}`);
    }
    if (!ORIGIN_SHAPE.test(origin)) {
      throw new Error(`CORS policy origin is not scheme://host[:port]: ${JSON.stringify(origin)}`);
    }
  }
}

/** True when the request carries an Origin header that is on the list. */
function originIsListed(request: Request, policy: CorsPolicy): boolean {
  const origin = request.headers.get('origin');
  return origin !== null && policy.allowedOrigins.includes(origin);
}

/** The CORS headers for this request (H2, H3, H4). */
export function corsHeaders(request: Request, policy: CorsPolicy): Record<string, string> {
  assertValidPolicy(policy);

  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': policy.methods,
    'Access-Control-Allow-Headers': policy.allowHeaders,
    Vary: 'Origin',
  };
  if (policy.maxAgeSeconds !== undefined) {
    headers['Access-Control-Max-Age'] = String(policy.maxAgeSeconds);
  }
  if (originIsListed(request, policy)) {
    headers['Access-Control-Allow-Origin'] = request.headers.get('origin') as string;
  }
  return headers;
}

/** A 204 answer to a preflight. Export it as the route's `OPTIONS`. */
export function corsPreflight(request: Request, policy: CorsPolicy): NextResponse {
  return new NextResponse(null, { status: 204, headers: corsHeaders(request, policy) });
}

/**
 * True when the request has no Origin (a server or same-origin GET), or one on
 * the list. A route should refuse a present but unlisted Origin with 403.
 *
 * Browsers send Origin on every POST, same-origin included, so a route that this
 * application's own pages also call must list `platformOrigin()` too.
 */
export function isAllowedOrigin(request: Request, policy: CorsPolicy): boolean {
  assertValidPolicy(policy);
  return request.headers.get('origin') === null || originIsListed(request, policy);
}

/** H5: add the CORS headers to a response built elsewhere. Returns the same response. */
export function withCors<T extends Response>(response: T, request: Request, policy: CorsPolicy): T {
  for (const [name, value] of Object.entries(corsHeaders(request, policy))) {
    response.headers.set(name, value);
  }
  return response;
}
