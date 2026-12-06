/**
 * GET /api/health — readiness probe (R7; SA R7-SA4..SA10).
 *
 * The public route in place of the skill's 401/400 pair: it has no session and
 * takes no input, so the cases are the healthy 200, the 503 on a database
 * error and on the deadline, the verdict cache with single-flight, and the
 * route config. The repository module is mocked and `@/lib/supabaseServer`
 * stubbed, so nothing reaches the network. `underDeadline` is the real one.
 *
 * The route keeps its verdict cache at module level, so every test loads a
 * fresh copy through `jest.isolateModules` rather than via a test-only reset.
 */

import { NextRequest } from 'next/server';

type RepoResult = { data: true | null; error: Error | null };

const mockPing = jest.fn<Promise<RepoResult>, [AbortSignal]>();

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));
jest.mock('@/lib/repositories/SystemHealthRepository', () => ({
  systemHealthRepository: { pingDatabase: (signal: AbortSignal) => mockPing(signal) },
}));

const logged: Array<{ level: string; args: unknown[] }> = [];
jest.mock('@/lib/logger', () => {
  const logger: Record<string, unknown> = {};
  for (const level of ['info', 'warn', 'error', 'debug']) {
    logger[level] = (...args: unknown[]) => void logged.push({ level, args });
  }
  logger.child = () => logger;
  return { createLogger: () => logger };
});

type RouteModule = typeof import('../route');

function loadRoute(): RouteModule {
  let mod: RouteModule | undefined;
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- a fresh module copy per test is the point
    mod = require('../route') as RouteModule;
  });
  return mod as RouteModule;
}

function request(query = '', headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`http://localhost/api/health${query}`, { method: 'GET', headers });
}

const errorLogs = () => logged.filter((entry) => entry.level === 'error');

const DEADLINE_MS = 3000;
const CACHE_TTL_MS = 10_000;

const originalNodeEnv = process.env.NODE_ENV;
function setNodeEnv(value: string | undefined): void {
  (process.env as Record<string, string | undefined>).NODE_ENV = value;
}

beforeEach(() => {
  // Timers and Date are faked; the microtask and I/O hooks the Response body
  // reader relies on are left real.
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  mockPing.mockReset();
  logged.length = 0;
});
afterEach(() => {
  jest.useRealTimers();
  setNodeEnv(originalNodeEnv);
});

describe('GET /api/health', () => {
  it('H-1 healthy: 200, the exact body, no-store, nothing logged at error', async () => {
    mockPing.mockResolvedValue({ data: true, error: null });
    const { GET } = loadRoute();

    const response = await GET(request());

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const body = await response.json();
    expect(body).toEqual({ success: true, data: { status: 'ok', database: 'ok' } });
    expect(Object.keys(body).sort()).toEqual(['data', 'success']);
    expect(Object.keys(body.data).sort()).toEqual(['database', 'status']);
    expect(errorLogs()).toHaveLength(0);
  });

  it('H-2 ignores query parameters: a cache-busting param is not a 400', async () => {
    mockPing.mockResolvedValue({ data: true, error: null });
    const { GET } = loadRoute();

    const response = await GET(request('?t=1733450000&foo=bar'));

    expect(response.status).toBe(200);
  });

  it('H-3 database error: 503, fixed body, no detail even in development, logged once as error', async () => {
    setNodeEnv('development');
    const secret = 'connect ECONNREFUSED db-host.internal:5432 env=staging';
    mockPing.mockResolvedValue({ data: null, error: new Error(secret) });
    const { GET } = loadRoute();

    const response = await GET(request('', { 'x-correlation-id': 'corr-123' }));

    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const raw = await response.text();
    expect(JSON.parse(raw)).toEqual({ success: false, error: 'Database unreachable' });
    for (const forbidden of ['details', secret, 'ECONNREFUSED', 'env', 'timeout']) {
      expect(raw).not.toContain(forbidden);
    }

    expect(errorLogs()).toHaveLength(1);
    const [context, message] = errorLogs()[0].args as [Record<string, unknown>, string];
    expect(message).toBe('Health check: database unreachable');
    expect(context).toMatchObject({ reason: 'error', correlationId: 'corr-123' });
    expect(context.err).toBeInstanceOf(Error);
  });

  it('H-4 deadline: a ping that never settles is aborted at 3000 ms and answers 503', async () => {
    let seenSignal: AbortSignal | undefined;
    mockPing.mockImplementation((signal) => {
      seenSignal = signal;
      return new Promise<RepoResult>(() => undefined);
    });
    const { GET } = loadRoute();

    let settled = false;
    const pending = GET(request()).then((response) => {
      settled = true;
      return response;
    });

    await jest.advanceTimersByTimeAsync(DEADLINE_MS - 1);
    expect(settled).toBe(false);
    expect(seenSignal?.aborted).toBe(false);

    await jest.advanceTimersByTimeAsync(1);
    const response = await pending;

    expect(response.status).toBe(503);
    expect(seenSignal?.aborted).toBe(true);
    const raw = await response.text();
    expect(JSON.parse(raw)).toEqual({ success: false, error: 'Database unreachable' });
    expect(raw).not.toContain('timeout');
    expect(raw).not.toContain('deadline');

    expect(errorLogs()).toHaveLength(1);
    expect(errorLogs()[0].args[0]).toMatchObject({ reason: 'timeout' });
  });

  it('H-5 cache: two calls within the TTL ping once; after the TTL it pings again', async () => {
    mockPing.mockResolvedValue({ data: true, error: null });
    const { GET } = loadRoute();

    expect((await GET(request())).status).toBe(200);
    await jest.advanceTimersByTimeAsync(CACHE_TTL_MS - 1);
    expect((await GET(request())).status).toBe(200);
    expect(mockPing).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(1);
    expect((await GET(request())).status).toBe(200);
    expect(mockPing).toHaveBeenCalledTimes(2);
  });

  it('H-6 cache: an unreachable verdict is cached too, and a cache hit logs nothing', async () => {
    mockPing.mockResolvedValue({ data: null, error: new Error('down') });
    const { GET } = loadRoute();

    expect((await GET(request())).status).toBe(503);
    expect((await GET(request())).status).toBe(503);
    expect(mockPing).toHaveBeenCalledTimes(1);
    expect(errorLogs()).toHaveLength(1);

    // Recovery is picked up once the cached verdict expires.
    mockPing.mockResolvedValue({ data: true, error: null });
    await jest.advanceTimersByTimeAsync(CACHE_TTL_MS);
    expect((await GET(request())).status).toBe(200);
    expect(mockPing).toHaveBeenCalledTimes(2);
  });

  it('H-7 single-flight: concurrent requests share one in-flight ping', async () => {
    let release: (value: RepoResult) => void = () => undefined;
    mockPing.mockImplementation(
      () =>
        new Promise<RepoResult>((resolve) => {
          release = resolve;
        })
    );
    const { GET } = loadRoute();

    const first = GET(request());
    const second = GET(request());
    const third = GET(request());
    expect(mockPing).toHaveBeenCalledTimes(1);

    release({ data: true, error: null });
    const statuses = (await Promise.all([first, second, third])).map((response) => response.status);

    expect(statuses).toEqual([200, 200, 200]);
    expect(mockPing).toHaveBeenCalledTimes(1);
  });

  it('H-9 cache time counts from the ping answer, not from the request (SA C-2)', async () => {
    const PING_MS = 2000;
    mockPing.mockImplementation(
      () =>
        new Promise<RepoResult>((resolve) => {
          setTimeout(() => resolve({ data: true, error: null }), PING_MS);
        })
    );
    const { GET } = loadRoute();

    const first = GET(request());
    await jest.advanceTimersByTimeAsync(PING_MS);
    expect((await first).status).toBe(200);
    expect(mockPing).toHaveBeenCalledTimes(1);

    // 2000 + 9999 ms after the request: still inside the TTL measured from the answer.
    // A new ping starts synchronously inside GET, so the count is checked first.
    await jest.advanceTimersByTimeAsync(CACHE_TTL_MS - 1);
    const second = GET(request());
    expect(mockPing).toHaveBeenCalledTimes(1);
    expect((await second).status).toBe(200);

    // 2000 + 10 000 ms: the verdict has expired, so it pings again.
    await jest.advanceTimersByTimeAsync(1);
    const third = GET(request());
    expect(mockPing).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(PING_MS);
    expect((await third).status).toBe(200);
  });

  it('H-10 a ping that answers after the deadline is ignored (SA C-3)', async () => {
    let release: (value: RepoResult) => void = () => undefined;
    mockPing.mockImplementation(
      () =>
        new Promise<RepoResult>((resolve) => {
          release = resolve;
        })
    );
    const { GET } = loadRoute();

    const first = GET(request());
    await jest.advanceTimersByTimeAsync(DEADLINE_MS);
    expect((await first).status).toBe(503);

    // The database answers late, well inside the cache time.
    release({ data: true, error: null });
    await jest.advanceTimersByTimeAsync(1000);

    expect((await GET(request())).status).toBe(503);
    expect(mockPing).toHaveBeenCalledTimes(1);
    expect(errorLogs()).toHaveLength(1);
  });

  it('H-8 route config: force-dynamic, nodejs runtime, GET only', () => {
    const route = loadRoute() as unknown as Record<string, unknown>;

    expect(route.dynamic).toBe('force-dynamic');
    expect(route.runtime).toBe('nodejs');
    expect(typeof route.GET).toBe('function');
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) {
      expect(route[method]).toBeUndefined();
    }
  });
});
