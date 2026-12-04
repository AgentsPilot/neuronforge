/**
 * GET /api/admin/maintenance/bypass (maintenance mode MM-1; SA R-2, D-4;
 * workplan §6.3, B-1 to B-5).
 *
 * `requireAdmin` is mocked at its module (the gate's own suite covers it), and
 * so is `logAndFlush` (it never rejects by contract). The cookie module is
 * real, so B-1 proves the issued cookie verifies. The secret is made up.
 */

import { NextRequest, NextResponse } from 'next/server';

const mockRequireAdmin = jest.fn();
jest.mock('@/lib/admin/requireAdminRoute', () => ({
  requireAdmin: (...args: unknown[]) => mockRequireAdmin(...args),
}));

const mockLogAndFlush = jest.fn();
jest.mock('@/lib/audit/boundedAuditFlush', () => ({
  logAndFlush: (...args: unknown[]) => mockLogAndFlush(...args),
}));

const logged: Array<{ level: string; args: unknown[] }> = [];
jest.mock('@/lib/logger', () => {
  const make = (): Record<string, unknown> => {
    const logger: Record<string, unknown> = {};
    for (const level of ['info', 'warn', 'error', 'debug']) {
      logger[level] = (...args: unknown[]) => void logged.push({ level, args });
    }
    logger.child = () => logger;
    return logger;
  };
  return { createLogger: () => make() };
});

const mockSign = jest.fn();
jest.mock('@/lib/maintenance/bypassCookie', () => {
  const actual = jest.requireActual('@/lib/maintenance/bypassCookie');
  return {
    ...actual,
    signBypassCookie: (...args: unknown[]) => {
      mockSign(...args);
      return actual.signBypassCookie(...args);
    },
  };
});

import { GET } from '../route';
import { AUDIT_EVENTS } from '@/lib/audit/events';
import { BYPASS_COOKIE_NAME, verifyBypassCookie } from '@/lib/maintenance/bypassCookie';

const ADMIN = { id: '11111111-1111-4111-8111-11111111111a', email: 'ops@example.test' };
const SECRET = 'test-bypass-secret-0123456789-abcdefghij';
const env = process.env as Record<string, string | undefined>;
const original = { secret: env.MAINTENANCE_BYPASS_SECRET, nodeEnv: env.NODE_ENV };

const call = (query = '') => GET(new NextRequest(`http://localhost/api/admin/maintenance/bypass${query}`));

beforeEach(() => {
  logged.length = 0;
  env.MAINTENANCE_BYPASS_SECRET = SECRET;
  mockRequireAdmin.mockReset().mockResolvedValue({ user: ADMIN });
  mockLogAndFlush.mockReset().mockResolvedValue(undefined);
  mockSign.mockReset();
});

afterEach(() => {
  if (original.secret === undefined) delete env.MAINTENANCE_BYPASS_SECRET;
  else env.MAINTENANCE_BYPASS_SECRET = original.secret;
  env.NODE_ENV = original.nodeEnv;
});

describe('B-1: an admin gets the cookie', () => {
  it.each([
    ['outside development', 'test', true],
    ['in development', 'development', false],
  ])('%s: 303 to /admin with the signed cookie', async (_label, nodeEnv, isSecure) => {
    env.NODE_ENV = nodeEnv as string;
    const response = await call();

    expect(response.status).toBe(303);
    expect(new URL(response.headers.get('location') as string).pathname).toBe('/admin');
    expect(response.headers.get('cache-control')).toBe('no-store');

    const setCookie = response.headers.get('set-cookie') as string;
    expect(setCookie.split(/,(?=\s*[A-Za-z_]+=)/)).toHaveLength(1);
    expect(setCookie.startsWith(`${BYPASS_COOKIE_NAME}=`)).toBe(true);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=lax/i);
    expect(setCookie).toMatch(/Path=\//);
    expect(setCookie).toMatch(/Max-Age=43200/);
    expect(setCookie).not.toMatch(/Domain=/i);
    if (isSecure) expect(setCookie).toMatch(/;\s*Secure/i);
    else expect(setCookie).not.toMatch(/;\s*Secure/i);

    const value = response.cookies.get(BYPASS_COOKIE_NAME)?.value;
    expect(await verifyBypassCookie(value, Date.now() / 1000)).toBe(true);

    expect(mockLogAndFlush).toHaveBeenCalledTimes(1);
    const [entry] = mockLogAndFlush.mock.calls[0] as [Record<string, unknown>];
    expect(entry).toMatchObject({
      action: AUDIT_EVENTS.ADMIN_MAINTENANCE_BYPASS_ISSUED,
      entityType: 'system',
      entityId: null,
      userId: ADMIN.id,
      actorId: ADMIN.id,
      severity: 'info',
    });
    expect(JSON.stringify(entry.details)).not.toContain(value as string);
    // Nor in any log line.
    expect(JSON.stringify(logged)).not.toContain(value as string);
  });
});

describe('B-2/B-3: the gate answer is passed through', () => {
  it.each([
    ['signed out', 401],
    ['not an admin', 403],
  ])('%s: %s, no cookie, no audit, nothing signed', async (_label, status) => {
    mockRequireAdmin.mockResolvedValue(NextResponse.json({ success: false, error: 'x' }, { status: status as number }));
    const response = await call();
    expect(response.status).toBe(status);
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(mockLogAndFlush).not.toHaveBeenCalled();
    expect(mockSign).not.toHaveBeenCalled();
  });
});

it('B-4: any query parameter is refused with 400 and no cookie', async () => {
  const response = await call('?x=1');
  expect(response.status).toBe(400);
  expect(response.headers.get('set-cookie')).toBeNull();
  expect(await response.json()).toEqual({ success: false, error: 'This route takes no parameters.' });
});

it('B-5: no secret: 503 not configured, no cookie, no audit, one error log', async () => {
  delete env.MAINTENANCE_BYPASS_SECRET;
  const response = await call();
  expect(response.status).toBe(503);
  expect(response.headers.get('set-cookie')).toBeNull();
  expect(await response.json()).toEqual({
    success: false,
    error: 'Maintenance bypass is not configured on this deployment.',
  });
  expect(mockLogAndFlush).not.toHaveBeenCalled();
  expect(logged.filter((entry) => entry.level === 'error')).toHaveLength(1);
});
