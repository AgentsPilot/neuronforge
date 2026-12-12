/**
 * The admin console skips the middleware's onboarding redirect (production
 * hotfix, 2026-12-11; docs/workplans/ADMIN_SKIP_ONBOARDING_REDIRECT_FIX_WORKPLAN.md).
 *
 * The platform admin has no business profile by design, so its onboarding
 * verdict is always "onboard". Before the fix that redirect kept the only
 * production admin out of `/admin`. Access to `/admin` is decided by
 * `requireAdminPage` in `app/admin/layout.tsx`, which this does not touch.
 *
 * Both network seams are mocked: `onboardingVerdict` (Supabase) and
 * `maintenanceGate` (Vercel global config). The verdict is pinned to "onboard"
 * throughout, so a path that is NOT skipped is visibly redirected: the
 * positive controls below prove the same cookie reaches the check, which is
 * what makes "not asked" on `/admin` mean something.
 */

import { NextRequest } from 'next/server';

import { cookieHeader, sessionCookies, sessionWith } from '@/tests/helpers/supabaseSessionCookie';

const mockVerdict = jest.fn();
jest.mock('@/lib/security/onboardingVerdict', () => ({
  onboardingVerdict: (...args: unknown[]) => mockVerdict(...args),
}));

jest.mock('@/lib/maintenance/maintenanceGate', () => ({
  maintenanceGate: async () => null,
}));

import { middleware } from '@/middleware';

function signedInRequest(path: string): NextRequest {
  return new NextRequest(`http://localhost:3000${path}`, {
    headers: { host: 'localhost:3000', cookie: cookieHeader(sessionCookies(sessionWith('tok-no-business'))) },
  });
}

function expectPassedThrough(response: Response): void {
  expect(response.headers.get('location')).toBeNull();
  expect(response.headers.get('x-middleware-next')).toBe('1');
}

function expectRedirectToOnboarding(response: Response): void {
  const location = response.headers.get('location');
  expect(location).not.toBeNull();
  expect(new URL(location as string).pathname).toBe('/onboarding-chat');
}

beforeEach(() => {
  mockVerdict.mockReset();
  // A signed-in account with no completed business: the platform admin's case.
  mockVerdict.mockResolvedValue('onboard');
});

describe('the admin console skips the onboarding check', () => {
  it.each(['/admin', '/admin/', '/admin/users', '/admin/business-os-invites', '/admin/finance/some/deep/path'])(
    '%s: passes through without asking the verdict',
    async (path) => {
      const response = await middleware(signedInRequest(path));
      expectPassedThrough(response);
      expect(mockVerdict).not.toHaveBeenCalled();
    }
  );

  // Workplan check 1, "Anonymous: unchanged" (SA optional test). No session
  // cookie: the middleware lets it through without asking the verdict, and
  // `requireAdminPage` in `app/admin/layout.tsx` is what refuses it.
  it.each(['/admin', '/admin/users'])('%s: an anonymous request (no cookie) passes through without asking the verdict', async (path) => {
    const response = await middleware(
      new NextRequest(`http://localhost:3000${path}`, { headers: { host: 'localhost:3000' } })
    );
    expectPassedThrough(response);
    expect(mockVerdict).not.toHaveBeenCalled();
  });
});

describe('the match is the /admin segment only, not the prefix', () => {
  it.each(['/administrator', '/admin-foo', '/adminx'])(
    '%s: still asks the verdict and redirects a non-onboarded user',
    async (path) => {
      const response = await middleware(signedInRequest(path));
      expectRedirectToOnboarding(response);
      expect(mockVerdict).toHaveBeenCalledTimes(1);
      expect(mockVerdict.mock.calls[0][0]).toBe('tok-no-business');
    }
  );
});

describe('positive controls: other protected paths keep the onboarding check', () => {
  it.each(['/v2', '/v2/dashboard', '/business-os'])(
    '%s: a non-onboarded user is redirected to onboarding',
    async (path) => {
      const response = await middleware(signedInRequest(path));
      expectRedirectToOnboarding(response);
      expect(mockVerdict).toHaveBeenCalledTimes(1);
    }
  );

  it('/v2/dashboard: an onboarded user passes through after the check', async () => {
    mockVerdict.mockResolvedValue('ok');
    const response = await middleware(signedInRequest('/v2/dashboard'));
    expectPassedThrough(response);
    expect(mockVerdict).toHaveBeenCalledTimes(1);
  });
});
