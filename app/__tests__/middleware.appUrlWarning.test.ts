/**
 * The middleware warns ONCE per isolate when the app address is not configured
 * for the deployment it runs on (PROD-1c, A-2; SA D-4). Workplan 7.5 and 14.2.
 *
 * Fires on Vercel only, when a configured value was refused (a loopback on a
 * deployment, production's address on a preview), or when production runs on a
 * guessed address. A PR preview on its branch alias is the design and is
 * silent. The record names how the address was found, never the address.
 *
 * The real edge logger is used; its records are read off `console.warn`, as in
 * `middleware.sessionCookie.test.ts`. `onboardingVerdict` (the seam to
 * Supabase) is mocked, and every request is one the middleware lets through
 * before any session work. Each case loads a fresh middleware module, because
 * the once-per-isolate flag is module state.
 */

import { NextRequest } from 'next/server';

jest.mock('@/lib/security/onboardingVerdict', () => ({
  onboardingVerdict: jest.fn(),
}));

type Middleware = (request: NextRequest) => Promise<Response>;

const ADDRESS_NAMES = [
  'NEXT_PUBLIC_APP_URL',
  'VERCEL',
  'VERCEL_ENV',
  'NEXT_PUBLIC_VERCEL_ENV',
  'VERCEL_URL',
  'NEXT_PUBLIC_VERCEL_URL',
  'VERCEL_BRANCH_URL',
  'NEXT_PUBLIC_VERCEL_BRANCH_URL',
  'VERCEL_PROJECT_PRODUCTION_URL',
  'NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL',
];
const ORIGINAL = Object.fromEntries(ADDRESS_NAMES.map((name) => [name, process.env[name]]));

const PRODUCTION_HOST = 'live.example.test';
const BRANCH = 'neuronforge-git-feature-scope.vercel.app';
const MESSAGE = 'The app address is not configured for this deployment; links are built from a fallback';

let warnSpy: jest.SpyInstance;

beforeEach(() => {
  for (const name of ADDRESS_NAMES) delete process.env[name];
  warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  warnSpy.mockRestore();
});

afterAll(() => {
  for (const [name, value] of Object.entries(ORIGINAL)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

function freshMiddleware(): Middleware {
  let loaded: Middleware | undefined;
  jest.isolateModules(() => {
    // A fresh module per case: the once-per-isolate flag is module state.
    loaded = (require('@/middleware') as { middleware: Middleware }).middleware;
  });
  return loaded as Middleware;
}

/** A request the middleware passes straight through, before any session work. */
const request = () => new NextRequest('https://app.test/onboarding-chat', { headers: { host: 'app.test' } });

/** The app-address warnings the edge logger wrote. */
function addressWarnings(): Array<Record<string, unknown>> {
  return warnSpy.mock.calls
    .map((call) => {
      try {
        return JSON.parse(String(call[0])) as Record<string, unknown>;
      } catch {
        return null;
      }
    })
    .filter((record): record is Record<string, unknown> => record !== null && record.msg === MESSAGE);
}

describe('the app-address warning', () => {
  it('production with the variable unset: exactly one warning across two requests, with no address in it', async () => {
    process.env.VERCEL = '1';
    process.env.VERCEL_ENV = 'production';
    process.env.VERCEL_PROJECT_PRODUCTION_URL = PRODUCTION_HOST;
    const middleware = freshMiddleware();

    await middleware(request());
    await middleware(request());

    const warnings = addressWarnings();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ level: 40, source: 'production-host', refused: null, vercelEnv: 'production' });
    expect(JSON.stringify(warnings[0])).not.toContain(PRODUCTION_HOST);
  });

  it('production with nothing to go on: one warning, source constant', async () => {
    process.env.VERCEL = '1';
    process.env.VERCEL_ENV = 'production';
    await freshMiddleware()(request());

    expect(addressWarnings()).toEqual([expect.objectContaining({ source: 'constant', vercelEnv: 'production' })]);
  });

  it("a preview carrying production's address: one warning, refused", async () => {
    process.env.VERCEL = '1';
    process.env.VERCEL_ENV = 'preview';
    process.env.VERCEL_BRANCH_URL = BRANCH;
    process.env.VERCEL_PROJECT_PRODUCTION_URL = PRODUCTION_HOST;
    process.env.NEXT_PUBLIC_APP_URL = `https://${PRODUCTION_HOST}`;
    const middleware = freshMiddleware();

    await middleware(request());
    await middleware(request());

    const warnings = addressWarnings();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ source: 'preview-branch', refused: 'production-host-on-preview', vercelEnv: 'preview' });
    expect(JSON.stringify(warnings[0])).not.toContain(PRODUCTION_HOST);
    expect(JSON.stringify(warnings[0])).not.toContain(BRANCH);
  });

  it('a preview on its branch alias: silent', async () => {
    process.env.VERCEL = '1';
    process.env.VERCEL_ENV = 'preview';
    process.env.VERCEL_BRANCH_URL = BRANCH;
    await freshMiddleware()(request());

    expect(addressWarnings()).toEqual([]);
  });

  it('production with the address configured: silent', async () => {
    process.env.VERCEL = '1';
    process.env.VERCEL_ENV = 'production';
    process.env.NEXT_PUBLIC_APP_URL = `https://${PRODUCTION_HOST}`;
    await freshMiddleware()(request());

    expect(addressWarnings()).toEqual([]);
  });

  it('local (not on Vercel): silent, even with nothing configured', async () => {
    await freshMiddleware()(request());

    expect(addressWarnings()).toEqual([]);
  });
});
