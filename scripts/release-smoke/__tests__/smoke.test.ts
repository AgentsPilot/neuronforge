/**
 * The release smoke end to end with an injected fetch (R10 SM-1: AC-2..AC-9,
 * R10-SA4, R10-SA6, R10-SA7, R10-SA13). No test reaches the network: every
 * request goes to the fake below, and the no-network guard refuses anything
 * that would not.
 *
 * Never imports run.ts (R10-SA1): `runCli` is the same flow minus the process.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { runCli } from '../cli';
import { REFUSAL_CHECKS, SMOKE_USER_AGENT } from '../constants';
import type { FetchLike } from '../http';
import { formatReport } from '../report';
import { exitCodeFor, runSmoke, type SmokeDeps } from '../smoke';
import type { SmokeOptions } from '../args';

// ── Fake transport ───────────────────────────────────────────────────────────

interface FakeReply {
  status: number;
  contentType?: string;
  body?: string;
  headers?: Record<string, string>;
}
type RouteReply = FakeReply | 'timeout' | 'network';
/** `nth` counts calls to that path from 1, so the closing version call can differ. */
type Route = RouteReply | ((nth: number) => RouteReply);

interface RecordedCall {
  url: string;
  init: RequestInit;
}

const BASE = 'https://smoke-target.example.com';
const RUN_ID = '0a1b2c3d';

/** Planted in every body and header: none of it may reach the report (AC-9). */
const SENTINEL = 'SENTINEL-do-not-print';

function fakeResponse(reply: FakeReply): Response {
  const headers: Record<string, string> = {
    'set-cookie': `sb-access-token=${SENTINEL}`,
    'x-leak': SENTINEL,
    ...(reply.headers ?? {}),
  };
  if (reply.contentType !== undefined) headers['content-type'] = reply.contentType;
  const fake = {
    status: reply.status,
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
    body: { cancel: async () => undefined },
    text: async () => reply.body ?? '',
  };
  // A partial Response is enough: http.ts reads only status, headers.get, body.cancel and text.
  return fake as unknown as Response;
}

function makeFetch(routes: Record<string, Route>): { fetch: FetchLike; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const counts = new Map<string, number>();
  const fetch: FetchLike = (url, init) => {
    calls.push({ url, init });
    const pathname = url.slice(BASE.length) || '/';
    const nth = (counts.get(pathname) ?? 0) + 1;
    counts.set(pathname, nth);
    const route = routes[pathname];
    if (route === undefined) return Promise.reject(new Error(`unexpected request to ${pathname}`));
    const reply = typeof route === 'function' ? route(nth) : route;
    if (reply === 'network') return Promise.reject(new TypeError('fetch failed'));
    if (reply === 'timeout') {
      // Honour the real signal, as undici does: reject when it fires.
      return new Promise<Response>((_resolve, reject) => {
        const signal = init.signal as AbortSignal;
        signal.addEventListener('abort', () => reject(signal.reason));
      });
    }
    return Promise.resolve(fakeResponse(reply));
  };
  return { fetch, calls };
}

function stamp(commit: string | null = 'da535b5', environment = 'staging'): FakeReply {
  return {
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ success: true, data: { environment, commit, builtAt: '2026-12-06T07:00:00.000Z' } }),
  };
}

const html = (marker: string): FakeReply => ({
  status: 200,
  contentType: 'text/html; charset=utf-8',
  body: `<html><head><meta name="x" content="${SENTINEL}"></head><body>${marker} ${SENTINEL}</body></html>`,
});

const refused: FakeReply = {
  status: 401,
  contentType: 'application/json',
  body: JSON.stringify({ success: false, error: SENTINEL }),
};

function greenRoutes(overrides: Record<string, Route> = {}): Record<string, Route> {
  return {
    '/api/version': stamp(),
    '/api/health': {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: { status: 'ok', database: 'ok' }, note: SENTINEL }),
    },
    '/': html('<h1>AI Workforce</h1>'),
    '/book': html('<title>Booking</title>'),
    '/invite': html('<div data-testid="invite-page"></div>'),
    '/c/house-demo/book': html('<title>Book with House Demo</title>'),
    '/api/admin/users': refused,
    '/api/crm/contacts': refused,
    '/api/business-os/preferences': { ...refused, status: 403 },
    '/api/user/profile': refused,
    ...overrides,
  };
}

const OPTIONS: SmokeOptions = {
  baseUrl: BASE,
  expectSha: 'da535b53fda9b191d0b96acd740b203aace26cf3',
  expectShortSha: 'da535b5',
  expectEnv: 'staging',
  bookingPath: null,
};

function deps(fetch: FetchLike, extra: Partial<SmokeDeps> = {}): SmokeDeps {
  let clock = Date.UTC(2026, 11, 6, 8, 0, 0);
  return {
    fetch,
    now: () => {
      clock += 5;
      return clock;
    },
    newRunId: () => RUN_ID,
    ...extra,
  };
}

const pathsOf = (calls: RecordedCall[]) => calls.map((c) => c.url.slice(BASE.length) || '/');

// ── GREEN and the request contract ───────────────────────────────────────────

describe('runSmoke: a green run', () => {
  it('AC-1 / AC-6: everything passes, P-4 SKIPPED, GREEN, exit 0, in the fixed order', async () => {
    const { fetch, calls } = makeFetch(greenRoutes());
    const result = await runSmoke(OPTIONS, deps(fetch));

    expect(result.verdict).toBe('GREEN');
    expect(result.exitCode).toBe(0);
    expect(result.stamp).toEqual({ environment: 'staging', commit: 'da535b5', builtAt: '2026-12-06T07:00:00.000Z' });
    expect(pathsOf(calls)).toEqual([
      '/api/version',
      '/api/health',
      '/',
      '/book',
      '/invite',
      ...REFUSAL_CHECKS.map((r) => r.path),
      '/api/version',
    ]);
    expect(result.checks.map((c) => [c.number, c.outcome])).toEqual([
      [1, 'PASS'],
      [2, 'PASS'],
      [3, 'PASS'],
      [4, 'PASS'],
      [5, 'PASS'],
      [6, 'SKIPPED'],
      [7, 'PASS'],
      [8, 'PASS'],
      [9, 'PASS'],
      [10, 'PASS'],
      [11, 'PASS'],
    ]);
  });

  it('AC-8 / R10-SA4 / R10-SA7: every request is a bodiless GET, manual redirects, fixed identity, no Cookie or Authorization', async () => {
    const { fetch, calls } = makeFetch(greenRoutes());
    await runSmoke({ ...OPTIONS, bookingPath: '/c/house-demo/book' }, deps(fetch));

    expect(calls).toHaveLength(11);
    calls.forEach((call, i) => {
      const { init } = call;
      expect(init.method).toBe('GET');
      expect(init.body).toBeUndefined();
      expect(init.redirect).toBe('manual');
      expect(init.signal).toBeInstanceOf(AbortSignal);
      expect(init.credentials).toBeUndefined();
      const headers = init.headers as Record<string, string>;
      expect(headers).toEqual({
        'User-Agent': SMOKE_USER_AGENT,
        'Accept-Language': 'en',
        'x-correlation-id': `smoke-${RUN_ID}-${String(i + 1).padStart(2, '0')}`,
      });
      const names = Object.keys(headers).map((h) => h.toLowerCase());
      expect(names).not.toContain('cookie');
      expect(names).not.toContain('authorization');
    });
    expect(SMOKE_USER_AGENT).toBe('AgentsPilot-Release-Smoke/1');
  });

  it('P-4 runs and passes when a booking path is given', async () => {
    const { fetch, calls } = makeFetch(greenRoutes());
    const result = await runSmoke({ ...OPTIONS, bookingPath: '/c/house-demo/book' }, deps(fetch));
    expect(pathsOf(calls)[5]).toBe('/c/house-demo/book');
    expect(result.checks[5]).toMatchObject({ number: 6, outcome: 'PASS', status: 200 });
    expect(result.verdict).toBe('GREEN');
  });

  it('P-4 with an unknown business (200, generic title) is RED', async () => {
    const { fetch } = makeFetch(greenRoutes({ '/c/nobody/book': html('<title>Book an Appointment</title>') }));
    const result = await runSmoke({ ...OPTIONS, bookingPath: '/c/nobody/book' }, deps(fetch));
    expect(result.checks[5]).toMatchObject({ outcome: 'FAIL', reason: "marker not found: '<title>Book with '" });
    expect(result.verdict).toBe('RED');
  });
});

// ── WRONG BUILD ──────────────────────────────────────────────────────────────

describe('runSmoke: WRONG BUILD', () => {
  it('AC-2: a wrong SHA stops the run after the version request only, exit 1', async () => {
    const { fetch, calls } = makeFetch(greenRoutes());
    const result = await runSmoke({ ...OPTIONS, expectSha: 'abcdef0', expectShortSha: 'abcdef0' }, deps(fetch));
    expect(result.verdict).toBe('WRONG BUILD');
    expect(result.exitCode).toBe(1);
    expect(pathsOf(calls)).toEqual(['/api/version']);
    expect(result.checks).toHaveLength(1);
    expect(result.checks[0].reason).toBe('expected commit abcdef0, got da535b5');
  });

  it('AC-3: --expect-env=production against a staging stamp is WRONG BUILD', async () => {
    const { fetch, calls } = makeFetch(greenRoutes());
    const result = await runSmoke({ ...OPTIONS, expectEnv: 'production' }, deps(fetch));
    expect(result.verdict).toBe('WRONG BUILD');
    expect(calls).toHaveLength(1);
  });

  it.each([
    ['a 3xx (a protection wall)', { status: 302, contentType: 'text/html' } as FakeReply],
    ['a 500', { status: 500, contentType: 'application/json', body: '{}' } as FakeReply],
    ['a stamp with no commit', stamp(null)],
    ['an HTML answer', html('<title>Login</title>')],
  ])('%s at the open is WRONG BUILD and stops', async (_label, reply) => {
    const { fetch, calls } = makeFetch(greenRoutes({ '/api/version': reply }));
    const result = await runSmoke(OPTIONS, deps(fetch));
    expect(result.verdict).toBe('WRONG BUILD');
    expect(result.exitCode).toBe(1);
    expect(calls).toHaveLength(1);
  });

  it('the build changing during the run is WRONG BUILD at the close', async () => {
    const { fetch, calls } = makeFetch(
      greenRoutes({ '/api/version': (nth) => (nth === 1 ? stamp('da535b5') : stamp('f26479b')) }),
    );
    const result = await runSmoke(OPTIONS, deps(fetch));
    expect(calls).toHaveLength(10);
    expect(result.verdict).toBe('WRONG BUILD');
    expect(result.exitCode).toBe(1);
    expect(result.checks[result.checks.length - 1]).toMatchObject({
      number: 11,
      outcome: 'FAIL',
      reason: 'build changed during run: expected commit da535b5, got f26479b',
    });
    expect(result.closeFailure).toBe('changed');
    // S-2: the pasted report must not show the opening SHA as tested.
    const report = formatReport(result);
    expect(report).toContain('SHA tested none (build changed during run)');
    expect(report).not.toContain('SHA tested da535b5');
  });

  it('an environment change at the close is also "build changed during run"', async () => {
    const { fetch } = makeFetch(
      greenRoutes({ '/api/version': (nth) => (nth === 1 ? stamp() : stamp('da535b5', 'production')) }),
    );
    const result = await runSmoke(OPTIONS, deps(fetch));
    expect(result.closeFailure).toBe('changed');
    expect(result.checks[result.checks.length - 1].reason).toBe(
      'build changed during run: expected environment staging, got production',
    );
  });

  it.each([
    ['a 3xx', { status: 307 } as FakeReply, /^build not re-proven at the close: status 307: redirected/],
    ['a 429', { status: 429, contentType: 'application/json', body: '{}' } as FakeReply, /^build not re-proven at the close: status 429/],
    ['a bad body', { status: 200, contentType: 'application/json', body: '{"nope":1}' } as FakeReply, /^build not re-proven at the close: the answer does not match/],
    ['a stamp with no commit', stamp(null), /^build not re-proven at the close: stamp has no commit/],
  ])('S-1: %s at the close is WRONG BUILD "not re-proven", not "changed"', async (_label, reply, reason) => {
    const { fetch } = makeFetch(greenRoutes({ '/api/version': (nth) => (nth === 1 ? stamp() : reply) }));
    const result = await runSmoke(OPTIONS, deps(fetch));
    expect(result.verdict).toBe('WRONG BUILD');
    expect(result.exitCode).toBe(1);
    expect(result.closeFailure).toBe('not-reproven');
    expect(result.checks[result.checks.length - 1].reason).toMatch(reason);
    expect(formatReport(result)).toContain('SHA tested none (build not re-proven at the close)');
  });

  it('a non-proof answer at the close wins over an earlier RED', async () => {
    const { fetch } = makeFetch(
      greenRoutes({
        '/api/version': (nth) => (nth === 1 ? stamp() : { status: 307 }),
        '/api/health': { status: 503, contentType: 'application/json', body: '{}' },
      }),
    );
    const result = await runSmoke(OPTIONS, deps(fetch));
    expect(result.verdict).toBe('WRONG BUILD');
  });
});

// ── Unreachable ──────────────────────────────────────────────────────────────

describe('runSmoke: target unreachable at the open', () => {
  it('a connection failure on the opening call gives no verdict and exit 2', async () => {
    const { fetch, calls } = makeFetch(greenRoutes({ '/api/version': 'network' }));
    const result = await runSmoke(OPTIONS, deps(fetch));
    expect(result.verdict).toBeNull();
    expect(result.exitCode).toBe(2);
    expect(calls).toHaveLength(1);
    expect(result.checks[0].reason).toMatch(/no connection.*target unreachable/);
  });

  it('a timeout on the opening call gives exit 2 (the real AbortSignal fires)', async () => {
    const { fetch } = makeFetch(greenRoutes({ '/api/version': 'timeout' }));
    const result = await runSmoke(OPTIONS, deps(fetch, { timeoutMs: 20 }));
    expect(result.exitCode).toBe(2);
    expect(result.checks[0].reason).toMatch(/^timeout/);
  });
});

// ── RED, and the run continues ───────────────────────────────────────────────

describe('runSmoke: RED', () => {
  it('AC-5: a 503 from /api/health is RED, and every other check still runs', async () => {
    const { fetch, calls } = makeFetch(
      greenRoutes({ '/api/health': { status: 503, contentType: 'application/json', body: '{"success":false}' } }),
    );
    const result = await runSmoke(OPTIONS, deps(fetch));
    expect(result.verdict).toBe('RED');
    expect(result.exitCode).toBe(1);
    expect(calls).toHaveLength(10);
    expect(result.checks[1]).toMatchObject({ outcome: 'FAIL', status: 503 });
  });

  it('AC-4: a protected route answering 200 is RED and flagged critical', async () => {
    const { fetch } = makeFetch(
      greenRoutes({ '/api/crm/contacts': { status: 200, contentType: 'application/json', body: '[]' } }),
    );
    const result = await runSmoke(OPTIONS, deps(fetch));
    expect(result.verdict).toBe('RED');
    expect(result.checks[7]).toMatchObject({ number: 8, outcome: 'FAIL', status: 200, critical: true });
    const report = formatReport(result);
    expect(report).toMatch(/possible data exposure/);
    expect(report).toMatch(/CRITICAL/);
  });

  it('AC-4: a refusal route answering 401 with HTML is RED', async () => {
    const { fetch } = makeFetch(greenRoutes({ '/api/user/profile': { status: 401, contentType: 'text/html' } }));
    const result = await runSmoke(OPTIONS, deps(fetch));
    expect(result.verdict).toBe('RED');
    expect(result.checks[9]).toMatchObject({ outcome: 'FAIL', critical: false });
  });

  it('AC-4a: a 3xx on a page is RED', async () => {
    const { fetch } = makeFetch(greenRoutes({ '/invite': { status: 307, headers: { location: '/login' } } }));
    const result = await runSmoke(OPTIONS, deps(fetch));
    expect(result.verdict).toBe('RED');
    expect(result.checks[4]).toMatchObject({ outcome: 'FAIL', status: 307 });
  });

  it('a timeout mid-run is a FAIL with reason "timeout" and the run continues (no retry)', async () => {
    const { fetch, calls } = makeFetch(greenRoutes({ '/book': 'timeout' }));
    const result = await runSmoke(OPTIONS, deps(fetch, { timeoutMs: 20 }));
    expect(result.verdict).toBe('RED');
    expect(result.checks[3]).toMatchObject({ outcome: 'FAIL', status: null, reason: 'timeout after 20 ms' });
    // One request to /book, never a second.
    expect(pathsOf(calls).filter((p) => p === '/book')).toHaveLength(1);
    expect(calls).toHaveLength(10);
  });

  it('a transport failure on the closing call is RED, not WRONG BUILD', async () => {
    const { fetch } = makeFetch(greenRoutes({ '/api/version': (nth) => (nth === 1 ? stamp() : 'network') }));
    const result = await runSmoke(OPTIONS, deps(fetch));
    expect(result.verdict).toBe('RED');
    expect(result.exitCode).toBe(1);
  });
});

describe('exitCodeFor (R10-SA13)', () => {
  it('maps every verdict', () => {
    expect(exitCodeFor('GREEN')).toBe(0);
    expect(exitCodeFor('RED')).toBe(1);
    expect(exitCodeFor('WRONG BUILD')).toBe(1);
    expect(exitCodeFor(null)).toBe(2);
  });
});

// ── Report (SM-FR13, SM-FR14, AC-9) ──────────────────────────────────────────

describe('formatReport', () => {
  it('names the SHA tested, the run id, the stamp and the verdict', async () => {
    const { fetch } = makeFetch(greenRoutes());
    const report = formatReport(await runSmoke(OPTIONS, deps(fetch)));
    expect(report).toContain('SHA tested da535b5');
    expect(report).toContain(`smoke-${RUN_ID}`);
    expect(report).toContain('environment staging, commit da535b5, built 2026-12-06T07:00:00.000Z');
    expect(report.split('\n')[0]).toBe('AgentsPilot release smoke');
    expect(report).toContain('Target     staging (origin not printed)');
    expect(report).toMatch(/^06 {2}P-4 booking page .*SKIPPED/m);
    expect(report).toMatch(/Verdict: GREEN \(exit 0\)\n$/);
  });

  it('SM-2 C-2: never prints the origin or host, for Staging or Production, on any outcome', async () => {
    const host = new URL(BASE).host;
    const production: Partial<SmokeOptions> = { expectEnv: 'production' };
    const prodStamp = { '/api/version': stamp('da535b5', 'production') };
    const scenarios: Array<[Record<string, Route>, Partial<SmokeOptions>, string]> = [
      [greenRoutes(), { bookingPath: '/c/house-demo/book' }, 'staging'],
      [greenRoutes({ '/api/health': { status: 503, contentType: 'application/json', body: '{}' } }), {}, 'staging'],
      [greenRoutes(), { expectShortSha: 'abcdef0', expectSha: 'abcdef0' }, 'staging'],
      [greenRoutes({ '/api/version': 'network' }), {}, 'staging'],
      [greenRoutes(prodStamp), production, 'production'],
      [greenRoutes({ ...prodStamp, '/': { status: 302, headers: { location: `${BASE}/login` } } }), production, 'production'],
      [greenRoutes({ '/api/version': 'timeout' }), production, 'production'],
    ];
    for (const [routes, opts, env] of scenarios) {
      const { fetch } = makeFetch(routes);
      const report = formatReport(await runSmoke({ ...OPTIONS, ...opts }, deps(fetch, { timeoutMs: 20 })));
      expect(report).toContain(`Target     ${env} (origin not printed)`);
      expect(report).not.toContain(host);
      expect(report).not.toContain('://');
      expect(report).not.toMatch(/Base URL/);
    }
  });

  it('WRONG BUILD shows "expected X, got Y" and no SHA tested', async () => {
    const { fetch } = makeFetch(greenRoutes());
    const report = formatReport(await runSmoke({ ...OPTIONS, expectShortSha: 'abcdef0', expectSha: 'abcdef0' }, deps(fetch)));
    expect(report).toContain('-> expected commit abcdef0, got da535b5');
    expect(report).toContain('SHA tested none (build not proven)');
    expect(report).toContain('Verdict: WRONG BUILD (exit 1)');
  });

  it('unreachable says so with exit 2', async () => {
    const { fetch } = makeFetch(greenRoutes({ '/api/version': 'network' }));
    const report = formatReport(await runSmoke(OPTIONS, deps(fetch)));
    expect(report).toContain('Verdict: none - target unreachable (exit 2)');
  });

  it('AC-9: never echoes a body, header or cookie, on GREEN, RED, WRONG BUILD or unreachable', async () => {
    const scenarios: Array<[Record<string, Route>, Partial<SmokeOptions>]> = [
      [greenRoutes(), { bookingPath: '/c/house-demo/book' }],
      [
        greenRoutes({
          '/api/health': { status: 503, contentType: 'application/json', body: SENTINEL },
          '/': { status: 500, contentType: 'text/html', body: SENTINEL },
          '/book': html(`nothing to see ${SENTINEL}`),
          '/api/admin/users': { status: 200, contentType: 'application/json', body: SENTINEL },
          '/api/crm/contacts': { status: 401, contentType: 'text/html', body: SENTINEL },
        }),
        {},
      ],
      [greenRoutes(), { expectShortSha: 'abcdef0', expectSha: 'abcdef0' }],
      [greenRoutes({ '/api/version': { status: 200, contentType: 'application/json', body: `{"x":"${SENTINEL}"}` } }), {}],
      [greenRoutes({ '/api/version': 'network' }), {}],
    ];
    for (const [routes, opts] of scenarios) {
      const { fetch } = makeFetch(routes);
      const report = formatReport(await runSmoke({ ...OPTIONS, ...opts }, deps(fetch)));
      expect(report).not.toContain(SENTINEL);
      expect(report.toLowerCase()).not.toContain('set-cookie');
      expect(report).not.toContain('sb-access-token');
    }
  });

  it('never prints the P-4 business code (an identifier, R10-SA8)', async () => {
    const { fetch } = makeFetch(greenRoutes());
    const report = formatReport(await runSmoke({ ...OPTIONS, bookingPath: '/c/house-demo/book' }, deps(fetch)));
    expect(report).not.toContain('house-demo');
    expect(report).toContain('(--booking-path)');
  });
});

// ── CLI flow (AC-3a, AC-7) ───────────────────────────────────────────────────

describe('runCli', () => {
  function cli(argv: string[], env: { SMOKE_BOOKING_PATH?: string } = {}) {
    const { fetch, calls } = makeFetch(greenRoutes());
    const out: string[] = [];
    return runCli(argv, env, deps(fetch), (t) => out.push(t)).then((code) => ({ code, calls, out: out.join('') }));
  }

  const SHA = 'da535b53fda9b191d0b96acd740b203aace26cf3';

  it('AC-7: no arguments exits 2 with usage and sends nothing', async () => {
    const { code, calls, out } = await cli([]);
    expect(code).toBe(2);
    expect(calls).toHaveLength(0);
    expect(out).toContain('Usage: npm run release:smoke');
  });

  it('AC-3a: a missing --expect-env exits 2 and sends nothing', async () => {
    const { code, calls } = await cli([`--base-url=${BASE}`, `--expect-sha=${SHA}`]);
    expect(code).toBe(2);
    expect(calls).toHaveLength(0);
  });

  it('AC-7: a malformed URL or a bad --booking-path exits 2 and sends nothing', async () => {
    for (const argv of [
      ['--base-url=not a url', `--expect-sha=${SHA}`, '--expect-env=staging'],
      [`--base-url=${BASE}`, `--expect-sha=${SHA}`, '--expect-env=staging', '--booking-path=/go/x'],
    ]) {
      const { code, calls } = await cli(argv);
      expect(code).toBe(2);
      expect(calls).toHaveLength(0);
    }
    const viaEnv = await cli([`--base-url=${BASE}`, `--expect-sha=${SHA}`, '--expect-env=staging'], {
      SMOKE_BOOKING_PATH: '/book/manage/abc',
    });
    expect(viaEnv.code).toBe(2);
    expect(viaEnv.calls).toHaveLength(0);
  });

  it('a valid run prints the report and returns its exit code', async () => {
    const { code, calls, out } = await cli([`--base-url=${BASE}/`, `--expect-sha=${SHA}`, '--expect-env=staging']);
    expect(code).toBe(0);
    expect(calls).toHaveLength(10);
    expect(out).toContain('Verdict: GREEN (exit 0)');
  });
});

// ── Source guard (AC-8, R10-SA14) ────────────────────────────────────────────

/** The R10-SA14 allow-list: Node built-ins in use, zod, the version schema, and siblings. */
const ALLOWED_IMPORTS = ['crypto', 'zod', '@/lib/validation/app-version-schema'];

function isAllowedImport(spec: string): boolean {
  return ALLOWED_IMPORTS.includes(spec) || spec.startsWith('./');
}

/** A dynamic import or require whose argument is not a string literal: never allowed, as it cannot be checked. */
const NON_LITERAL = '<non-literal>';

/**
 * Every module specifier a source file can load, in any quote style (C-1):
 * `… from '…'` / `… from "…"`, side-effect `import '…'`, and `import(…)` /
 * `require(…)`. Over-collecting is fail-safe: an extra hit only makes the
 * guard stricter.
 */
function extractSpecifiers(src: string): string[] {
  const specs: string[] = [];
  // Static forms take only ' or " (a template literal is not a valid static specifier).
  for (const m of src.matchAll(/\bfrom\s*(['"])([^'"]+)\1/g)) specs.push(m[2]);
  // Side-effect imports anywhere, not only at line start (SM-1 QA E-2): `x; import '…';`.
  // `import type {`, `import {` and `import(` never match, as no quote follows `import`.
  for (const m of src.matchAll(/\bimport\s*(['"])([^'"]+)\1/g)) specs.push(m[2]);
  for (const m of src.matchAll(/\b(?:import|require)\s*\(\s*(['"`])([^'"`]+)\1/g)) specs.push(m[2]);
  const nonLiteral = src.match(/\b(?:import|require)\s*\(\s*(?!['"`])/g) ?? [];
  specs.push(...nonLiteral.map(() => NON_LITERAL));
  return specs;
}

describe('extractSpecifiers: the guard can fail (C-1)', () => {
  it.each([
    ['a double-quoted from', 'import { supabaseServer } from "@/lib/supabaseServer";', '@/lib/supabaseServer'],
    ['a side-effect import', "import '@/lib/supabaseServer';", '@/lib/supabaseServer'],
    ['a dynamic import', "const m = await import('@/lib/supabaseServer');", '@/lib/supabaseServer'],
    ['a template-literal dynamic import', 'const m = await import(`@/lib/supabaseServer`);', '@/lib/supabaseServer'],
    ['a require', "const m = require('@/lib/supabaseServer');", '@/lib/supabaseServer'],
    ['a re-export', "export { x } from '@/lib/repositories';", '@/lib/repositories'],
    ['a side-effect import after a semicolon (E-2)', "const a = 1; import '@/lib/supabaseServer';", '@/lib/supabaseServer'],
    ['a side-effect import after a brace (E-2)', "if (x) {} import '@/lib/x';", '@/lib/x'],
  ])('catches %s', (_label, sample, spec) => {
    const specs = extractSpecifiers(sample);
    expect(specs).toEqual([spec]);
    expect(specs.filter((s) => !isAllowedImport(s))).toEqual([spec]);
  });

  it('flags a dynamic import with a non-literal argument', () => {
    const specs = extractSpecifiers('const name = "x"; await import(name);');
    expect(specs).toContain(NON_LITERAL);
    expect(specs.every(isAllowedImport)).toBe(false);
  });

  it('still accepts the allowed forms', () => {
    const specs = extractSpecifiers(
      "import { z } from 'zod';\nimport { randomUUID } from \"crypto\";\nimport type { X } from './smoke';",
    );
    expect(specs).toEqual(['zod', 'crypto', './smoke']);
    expect(specs.every(isAllowedImport)).toBe(true);
  });
});

/** Any JS or TS flavour a bundler or node could load (SM-1 QA E-3). */
const SOURCE_FILE = /\.[cm]?[jt]sx?$/;

/**
 * Every source file under `root`, at any depth, as `/`-separated paths
 * relative to it (SM-1 QA E-3). `__tests__` is skipped at any depth: tests
 * legitimately import fs and path and are not shipped code.
 */
function listSources(root: string, rel = ''): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
    const relPath = rel === '' ? entry.name : `${rel}/${entry.name}`;
    if (entry.isDirectory()) {
      if (entry.name !== '__tests__') out.push(...listSources(root, relPath));
    } else if (SOURCE_FILE.test(entry.name)) {
      out.push(relPath);
    }
  }
  return out;
}

describe('listSources: the guard scans every source file (E-3)', () => {
  it.each(['a.ts', 'a.tsx', 'a.mts', 'a.cts', 'a.js', 'a.jsx', 'a.mjs', 'a.cjs'])('scans %s', (name) => {
    expect(SOURCE_FILE.test(name)).toBe(true);
  });

  it.each(['README.md', 'a.json', 'a.ts.map', 'a.d'])('does not scan %s', (name) => {
    expect(SOURCE_FILE.test(name)).toBe(false);
  });

  it('recurses into subdirectories and skips __tests__ at any depth', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'release-smoke-guard-'));
    try {
      for (const file of ['top.ts', 'notes.md', 'sub/deep.mjs', 'sub/__tests__/x.test.ts', '__tests__/y.test.ts']) {
        fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        fs.writeFileSync(path.join(root, file), '');
      }
      expect(listSources(root).sort()).toEqual(['sub/deep.mjs', 'top.ts']);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('source guard: imports, method, headers, output', () => {
  const dir = path.join(__dirname, '..');
  const files = listSources(dir);
  const sources = files.map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')] as const);

  it('the directory holds only the expected entries (E-3: a new file or folder must update this pin and the guard)', () => {
    expect(fs.readdirSync(dir).sort()).toEqual(
      ['README.md', '__tests__', 'args.ts', 'checks.ts', 'cli.ts', 'constants.ts', 'http.ts', 'report.ts', 'run.ts', 'smoke.ts'].sort(),
    );
  });

  it('finds the modules', () => {
    expect(files.sort()).toEqual(['args.ts', 'checks.ts', 'cli.ts', 'constants.ts', 'http.ts', 'report.ts', 'run.ts', 'smoke.ts']);
    // The extractor sees the real imports, so an empty result below means "allowed", not "not scanned".
    const all = new Set(sources.flatMap(([, src]) => extractSpecifiers(src)));
    expect([...all].sort()).toEqual(
      ['./args', './checks', './cli', './constants', './http', './report', './smoke', '@/lib/validation/app-version-schema', 'crypto', 'zod'].sort(),
    );
  });

  it.each(sources)('%s imports only built-ins, zod, the version schema and siblings', (_f, src) => {
    expect(extractSpecifiers(src).filter((spec) => !isAllowedImport(spec))).toEqual([]);
    expect(src).not.toMatch(/\brequire\(/);
    // No env file is loaded (SM-FR2): no fs import (above), no dotenv, no loadEnvFile.
    expect(src).not.toMatch(/dotenv|loadEnvFile/);
  });

  it('reads one env var, in run.ts only (R10-SA8)', () => {
    for (const [file, src] of sources) {
      const reads = [...src.matchAll(/process\.env\b(\[[^\]]*\]|\.\w+)?/g)].map((m) => m[1] ?? '');
      expect(reads).toEqual(file === 'run.ts' ? ['[BOOKING_PATH_ENV]'] : []);
    }
  });

  it.each(sources)('%s sets no Cookie or Authorization header and logs nothing through console', (_f, src) => {
    expect(src).not.toMatch(/['"](cookie|authorization)['"]\s*:/i);
    expect(src).not.toMatch(/\bconsole\./);
  });

  it('the only HTTP method used is GET', () => {
    const methods = sources.flatMap(([, src]) => [...src.matchAll(/method:\s*'([A-Z]+)'/g)].map((m) => m[1]));
    expect(methods).toEqual(['GET']);
  });
});
