/**
 * The maintenance gate, through the real `middleware()` (maintenance mode
 * MM-1; requirement §3 and §7, SA R-1 to R-4, D-2, D-3, D-5, D-8; workplan
 * §6.1, M-1 to M-10).
 *
 * Seams: `@vercel/global-config` is mocked, so the real SDK never loads and no
 * test can reach the network; `onboardingVerdict` is mocked ("ok"), as in the
 * other middleware suites. Session cookies come from the shared writer, so
 * they are exactly what the browser would send. The connection string and the
 * bypass secret are made up.
 */

import { NextRequest } from 'next/server';

import { configuredStorageKey, cookieHeader, sessionCookies, sessionWith } from '@/tests/helpers/supabaseSessionCookie';

const mockGet = jest.fn();
// Typed with the SDK call signature; the connection string itself is never used by the fake.
const mockCreateClient = jest.fn<{ get: (...args: unknown[]) => unknown }, [string]>(() => ({
  get: (...args: unknown[]) => mockGet(...args),
}));
jest.mock('@vercel/global-config', () => ({
  createClient: (connectionString: string) => mockCreateClient(connectionString),
}));

const mockVerdict = jest.fn();
jest.mock('@/lib/security/onboardingVerdict', () => ({
  onboardingVerdict: (...args: unknown[]) => mockVerdict(...args),
}));

import { middleware } from '@/middleware';
import { BYPASS_COOKIE_NAME, BYPASS_TTL_SECONDS, signBypassCookie } from '@/lib/maintenance/bypassCookie';
import { WORDMARK } from '@/lib/brand/logo';
import {
  hasAppSessionCookie,
  MAINTENANCE_API_ERROR,
  MAINTENANCE_LOGO_PATH,
  MAINTENANCE_READ_TIMEOUT_MS,
} from '@/lib/maintenance/maintenanceGate';

const CONNECTION = 'https-free-fake-connection-string-for-tests';
const SECRET = 'test-bypass-secret-0123456789-abcdefghij';
const ENV_KEYS = ['GLOBAL_CONFIG', 'EDGE_CONFIG', 'MAINTENANCE_BYPASS_SECRET', 'VERCEL', 'VERCEL_ENV', 'NEXT_PUBLIC_PUBLIC_SITE_HOST'];
const savedEnv: Record<string, string | undefined> = {};

let errorSpy: jest.SpyInstance;
let warnSpy: jest.SpyInstance;
let logSpy: jest.SpyInstance;

beforeEach(() => {
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  process.env.MAINTENANCE_BYPASS_SECRET = SECRET;
  mockGet.mockReset();
  mockCreateClient.mockClear();
  mockVerdict.mockReset().mockResolvedValue('ok');
  errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  errorSpy.mockRestore();
  warnSpy.mockRestore();
  logSpy.mockRestore();
  jest.useRealTimers();
});

function switchOn(value: unknown = true): void {
  process.env.GLOBAL_CONFIG = CONNECTION;
  mockGet.mockResolvedValue(value);
}

function session(padding = 0): string {
  return cookieHeader(sessionCookies(sessionWith('tok', padding)));
}

function request(
  path: string,
  { cookie, host = 'localhost:3000', method = 'GET', headers = {} }: { cookie?: string; host?: string; method?: string; headers?: Record<string, string> } = {}
): NextRequest {
  const all: Record<string, string> = { host, ...headers };
  if (cookie) all.cookie = cookie;
  return new NextRequest(`http://${host}${path}`, { method, headers: all });
}

async function bypass(nowSeconds = Date.now() / 1000): Promise<string> {
  const signed = await signBypassCookie(nowSeconds);
  if (!signed) throw new Error('expected a bypass cookie');
  return `${BYPASS_COOKIE_NAME}=${signed.value}`;
}

function errorRecords(): Array<Record<string, unknown>> {
  return errorSpy.mock.calls
    .map((call) => {
      try {
        return JSON.parse(String(call[0])) as Record<string, unknown>;
      } catch {
        return null;
      }
    })
    .filter((record): record is Record<string, unknown> => record !== null && record.level === 50);
}

function maintenanceErrors(): Array<Record<string, unknown>> {
  return errorRecords().filter((record) => 'maintenanceSwitch' in record);
}

function expectNot503(response: Response): void {
  expect(response.status).not.toBe(503);
}

describe('M-1: ships dark', () => {
  it.each(['/business-os', '/admin', '/api/business-os/x'])('off (false): %s is served normally', async (path) => {
    switchOn(false);
    expectNot503(await middleware(request(path, { cookie: session() })));
  });

  it.each(['/business-os', '/admin', '/api/business-os/x'])(
    'unset GLOBAL_CONFIG: %s is served normally and the SDK is never touched',
    async (path) => {
      mockGet.mockResolvedValue(true);
      expectNot503(await middleware(request(path, { cookie: session() })));
      expect(mockCreateClient).not.toHaveBeenCalled();
    }
  );
});

describe('M-2: owner pages are denied by default', () => {
  it('the R-4 contract, in full, on /business-os', async () => {
    switchOn();
    const response = await middleware(request('/business-os', { cookie: session() }));
    expect(response.status).toBe(503);
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(response.headers.get('retry-after')).toBe('1800');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(response.headers.get('x-middleware-rewrite')).toBeNull();
    const body = await response.text();
    // MM-1b: English only for now, under the AgentsPilot name.
    expect(body).toContain('<html lang="en">');
    expect(body).toContain('<title>AgentsPilot: scheduled maintenance</title>');
    expect(body).toContain("We'll be back soon");
    expect(body).toContain('Your customers can still book and pay.');
    expect(body).toContain('Try again');
    expect(body).not.toContain('AgentPilot');
    expect(body).not.toMatch(/dir="rtl"/);
    expect(body).not.toMatch(/[\u0590-\u05FF]/);
    // Self-contained: the only asset is the wordmark, root-relative.
    expect(body).not.toMatch(/<link/i);
    expect(body).not.toMatch(/@import|url\(/i);
    expect(body).toContain(`<img src="${MAINTENANCE_LOGO_PATH}"`);
    expect(body).toContain('<meta name="robots" content="noindex">');
    expect(body).not.toMatch(/<script/i);
    expect(body).not.toMatch(/refresh/i);
    expect(body).not.toMatch(/http/i);
    expect(body).not.toContain('\\');
  });

  it.each(['/', '/admin', '/onboarding-chat', '/oauth/callback/google', '/some-new-page'])(
    '%s: 503 HTML',
    async (path) => {
      switchOn();
      const response = await middleware(request(path, { cookie: session() }));
      expect(response.status).toBe(503);
      expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
      // The moved `/onboarding-chat` return cannot skip the gate, and no gated page asks for a verdict.
      expect(mockVerdict).not.toHaveBeenCalled();
    }
  );
});

describe('M-3: owner API calls with a session are refused', () => {
  it.each([
    ['unchunked', '/api/business-os/contacts', 'GET', 0],
    ['chunked .0', '/api/business-os/contacts', 'GET', 6000],
    ['the sign-in audit POST (§7)', '/api/audit/log', 'POST', 0],
  ])('%s: 503 JSON, exactly { success, error }', async (_label, path, method, padding) => {
    switchOn();
    const cookie = session(padding as number);
    if (padding) expect(cookie).toContain(`${configuredStorageKey()}.0=`);
    const response = await middleware(request(path as string, { cookie, method: method as string }));
    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('1800');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ success: false, error: MAINTENANCE_API_ERROR });
  });

  it('the API answer names the product AgentsPilot (MM-1b)', () => {
    expect(MAINTENANCE_API_ERROR).toBe('AgentsPilot is down for scheduled maintenance. Please try again shortly.');
  });
});

describe('M-4: no app session, never gated, switch never read', () => {
  it.each([
    ['a cron with Bearer', '/api/cron/payment-retry', { headers: { authorization: 'Bearer not-a-real-secret' } }],
    ['a Stripe webhook', '/api/webhooks/stripe', { method: 'POST', headers: { 'stripe-signature': 't=1,v1=x' } }],
    ['an anonymous booking call', '/api/book/x', {}],
    ['a PKCE-verifier-only cookie', '/api/business-os/x', { cookie: `${configuredStorageKey()}-code-verifier=base64-eyJ9` }],
  ])('%s passes', async (_label, path, options) => {
    switchOn();
    const response = await middleware(request(path as string, options as Parameters<typeof request>[1]));
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(mockGet).not.toHaveBeenCalled();
  });
});

describe('M-5: customer surfaces stay up, with a session, without a read', () => {
  it.each([
    '/site/joe',
    '/c/x',
    '/go/abc',
    '/book',
    '/book/manage/t',
    '/invoice/1',
    '/proposal/1',
    '/consent/1',
    '/invite',
    '/invite/',
    '/payments/success',
    '/payments/cancelled',
    '/account-deleted',
  ])('%s passes', async (path) => {
    switchOn();
    const response = await middleware(request(path, { cookie: session() }));
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(mockGet).not.toHaveBeenCalled();
  });

  it('/invoice/1 keeps its no-referrer and private cache headers', async () => {
    switchOn();
    const response = await middleware(request('/invoice/1', { cookie: session() }));
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(response.headers.get('cache-control')).toMatch(/^private, no-store/);
  });

  it.each(['/payments', '/bookings', '/invitation', '/goal'])('lookalike %s: 503', async (path) => {
    switchOn();
    expect((await middleware(request(path, { cookie: session() }))).status).toBe(503);
  });

  it.each(['/', '/onboarding-chat'])('a business subdomain, %s: rewritten, never gated', async (path) => {
    switchOn();
    // `lvh.me` is honoured only on a developer machine (see the invite suite).
    const env = process.env as Record<string, string | undefined>;
    const originalNodeEnv = env.NODE_ENV;
    env.NODE_ENV = 'development';
    env.NEXT_PUBLIC_PUBLIC_SITE_HOST = 'lvh.me:3000';
    try {
      const response = await middleware(request(path, { host: 'joe.lvh.me:3000', cookie: session() }));
      expect(response.status).not.toBe(503);
      expect(response.headers.get('x-middleware-rewrite')).toContain('joe');
      expect(mockGet).not.toHaveBeenCalled();
    } finally {
      env.NODE_ENV = originalNodeEnv;
    }
  });
});

describe('M-6: exemptions are exact', () => {
  it.each([
    '/auth/callback',
    '/auth/handoff',
    '/reset-password',
    '/api/auth/handoff',
    '/api/auth/handoff/redeem',
    '/api/admin/maintenance/bypass',
    // Not `/_next/data/...`: Next normalises that to the page path before
    // middleware sees it, so the gate decides on the page itself.
    '/_next/webpack-hmr',
    '/images/a.png',
    '/.well-known/appspecific/com.chrome.devtools.json',
  ])('%s passes', async (path) => {
    switchOn();
    const response = await middleware(request(path, { cookie: session() }));
    expect(response.headers.get('x-middleware-next')).toBe('1');
  });

  it('the wordmark the maintenance page shows is itself served while the switch is on', async () => {
    switchOn();
    const response = await middleware(request(MAINTENANCE_LOGO_PATH, { cookie: session() }));
    expect(response.status).not.toBe(503);
    expect(response.headers.get('x-middleware-next')).toBe('1');
  });

  // SA MM-1b L-2: the gate copies the path rather than importing lib/brand, so
  // a renamed logo would silently fall back to the alt text. Keep them equal.
  it('the maintenance page shows the same wordmark the app shows', () => {
    expect(MAINTENANCE_LOGO_PATH).toBe(WORDMARK.light.src);
  });

  it.each(['/api/auth/handoff/other', '/api/admin/maintenance/bypass/x'])('%s with a session: 503', async (path) => {
    switchOn();
    expect((await middleware(request(path, { cookie: session() }))).status).toBe(503);
  });
});

describe('M-7: the admin bypass works and fails closed', () => {
  it.each(['/admin', '/api/admin/users'])('a valid cookie passes %s', async (path) => {
    switchOn();
    const response = await middleware(request(path, { cookie: `${session()}; ${await bypass()}` }));
    expect(response.headers.get('x-middleware-next')).toBe('1');
  });

  it.each([
    [
      'forged (first signature character changed)',
      async () => {
        const [prefix, signature] = (await bypass()).split(/\.(?=[^.]*$)/);
        return `${prefix}.${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;
      },
    ],
    ['expired', async () => bypass(Date.now() / 1000 - BYPASS_TTL_SECONDS - 10)],
    [
      'signed with another secret',
      async () => {
        process.env.MAINTENANCE_BYPASS_SECRET = 'another-bypass-secret-9876543210-zyxwvut';
        const foreign = await bypass();
        process.env.MAINTENANCE_BYPASS_SECRET = SECRET;
        return foreign;
      },
    ],
    [
      'valid, but the secret is unset at check time',
      async () => {
        const valid = await bypass();
        delete process.env.MAINTENANCE_BYPASS_SECRET;
        return valid;
      },
    ],
  ])('%s: 503', async (_label, makeCookie) => {
    switchOn();
    const cookie = await makeCookie();
    expect((await middleware(request('/admin', { cookie: `${session()}; ${cookie}` }))).status).toBe(503);
  });
});

describe('M-8: an unreadable switch fails open', () => {
  it('a read that rejects: served normally, one error, no connection string', async () => {
    switchOn();
    mockGet.mockRejectedValue(new Error('network down'));
    expectNot503(await middleware(request('/business-os', { cookie: session() })));
    const errors = maintenanceErrors();
    expect(errors).toHaveLength(1);
    expect(errors[0].maintenanceSwitch).toBe('unreadable');
    expect(JSON.stringify(errors[0])).not.toContain(CONNECTION);
  });

  it(`a read that hangs past ${MAINTENANCE_READ_TIMEOUT_MS} ms: served normally, one error`, async () => {
    jest.useFakeTimers();
    switchOn();
    mockGet.mockReturnValue(new Promise(() => undefined));
    const pending = middleware(request('/business-os', { cookie: session() }));
    await jest.advanceTimersByTimeAsync(MAINTENANCE_READ_TIMEOUT_MS);
    expectNot503(await pending);
    const errors = maintenanceErrors();
    expect(errors).toHaveLength(1);
    expect(errors[0].maintenanceSwitch).toBe('unreadable');
    expect(JSON.stringify(errors[0])).not.toContain(CONNECTION);
  });
});

describe('M-9: only the boolean true, only GLOBAL_CONFIG', () => {
  it.each([['the string "true"', 'true'], ['1', 1], ['an object', {}]])('%s: off', async (_label, value) => {
    switchOn(value);
    expectNot503(await middleware(request('/business-os', { cookie: session() })));
    expect(mockGet).toHaveBeenCalledWith('maintenance');
  });

  it('only EDGE_CONFIG set: off, and the SDK is never touched (D-8)', async () => {
    process.env.EDGE_CONFIG = CONNECTION;
    mockGet.mockResolvedValue(true);
    expectNot503(await middleware(request('/business-os', { cookie: session() })));
    expect(mockCreateClient).not.toHaveBeenCalled();
  });

  it.each([
    ['on Vercel', 1, '1'],
    ['locally', 0, undefined],
  ])('unset %s: %i "not configured" error(s) per isolate', async (_label, expectedErrors, vercel) => {
    if (vercel) process.env.VERCEL = vercel;
    let isolated: typeof import('@/middleware') | undefined;
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- a fresh isolate is the point: the error is once per isolate
      isolated = require('@/middleware');
    });
    for (let i = 0; i < 3; i++) {
      expectNot503(await isolated!.middleware(request('/business-os', { cookie: session() })));
    }
    const notConfigured = maintenanceErrors().filter((record) => record.maintenanceSwitch === 'not_configured');
    expect(notConfigured).toHaveLength(expectedErrors as number);
  });
});

describe('M-10: what counts as an app session (D-2)', () => {
  it.each([
    ['sb-a-auth-token', 'v', true],
    ['sb-a-auth-token.0', 'v', true],
    ['sb-a-auth-token.12', 'v', true],
    ['sb-a.b-auth-token', 'v', true],
    ['sb-a-auth-token-code-verifier', 'v', false],
    ['xsb-a-auth-token', 'v', false],
    ['sb--auth-token', 'v', false],
    ['sb-a-auth-token', '', false],
  ])('%s=%s -> %s', (name, value, expected) => {
    expect(hasAppSessionCookie([{ name, value }])).toBe(expected);
  });

  it('no cookies at all: false', () => {
    expect(hasAppSessionCookie([])).toBe(false);
  });
});
