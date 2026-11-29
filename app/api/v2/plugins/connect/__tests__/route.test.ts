/**
 * POST /api/v2/plugins/connect
 *
 * The redirect URI it hands the provider comes from the loaded definition, and
 * its fallback from the one resolver (PROD-1c, A-2): it used to read the raw
 * app-address variable, so with that unset the provider received
 * `undefined/oauth/callback/<plugin>`. Plus the route's own auth and input
 * checks.
 *
 * Every seam is mocked: no plugin manager, no session, no network.
 */

import { NextRequest } from 'next/server';

const getUser = jest.fn();
const getPluginDefinition = jest.fn();

jest.mock('@/lib/auth', () => ({ getUser: () => getUser() }));
jest.mock('@/lib/server/plugin-manager-v2', () => ({
  PluginManagerV2: {
    getInstance: async () => ({ getPluginDefinition: (key: string) => getPluginDefinition(key) }),
  },
}));
jest.mock('@/lib/logger', () => {
  const logger: Record<string, unknown> = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  logger.child = () => logger;
  return { createLogger: () => logger };
});

import { POST } from '../route';

const ORIGINAL_APP_URL = process.env.NEXT_PUBLIC_APP_URL;
const STAGING = 'https://staging.example.test';

const AUTH_CONFIG = {
  auth_type: 'oauth2',
  auth_url: 'https://vendor.test/authorize',
  client_id: 'client-id',
  required_scopes: ['read'],
};

function request(body: unknown): NextRequest {
  return new NextRequest('https://app.test/api/v2/plugins/connect', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-correlation-id': 'test-correlation' },
    body: JSON.stringify(body),
  });
}

async function redirectUriOf(response: Response): Promise<string | null> {
  const json = (await response.json()) as { authUrl: string };
  return new URL(json.authUrl).searchParams.get('redirect_uri');
}

beforeEach(() => {
  jest.clearAllMocks();
  getUser.mockResolvedValue({ id: 'user-1' });
  process.env.NEXT_PUBLIC_APP_URL = STAGING;
});

afterAll(() => {
  if (ORIGINAL_APP_URL === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
  else process.env.NEXT_PUBLIC_APP_URL = ORIGINAL_APP_URL;
});

describe('POST /api/v2/plugins/connect', () => {
  it("uses the definition's own redirect URI when it has one", async () => {
    getPluginDefinition.mockReturnValue({
      plugin: { auth_config: { ...AUTH_CONFIG, redirect_uri: 'https://loaded.example.test/oauth/callback/x' } },
    });

    const response = await POST(request({ plugin_key: 'x' }));

    expect(response.status).toBe(200);
    expect(await redirectUriOf(response)).toBe('https://loaded.example.test/oauth/callback/x');
  });

  it('falls back to the resolver, never to the raw variable', async () => {
    getPluginDefinition.mockReturnValue({ plugin: { auth_config: AUTH_CONFIG } });

    const response = await POST(request({ plugin_key: 'x' }));

    expect(await redirectUriOf(response)).toBe(`${STAGING}/oauth/callback/x`);
  });

  it('with the variable unset, the fallback is still a real address', async () => {
    delete process.env.NEXT_PUBLIC_APP_URL;
    getPluginDefinition.mockReturnValue({ plugin: { auth_config: AUTH_CONFIG } });

    const response = await POST(request({ plugin_key: 'x' }));
    const redirect = await redirectUriOf(response);

    expect(redirect).toMatch(/^https?:\/\/[^/]+\/oauth\/callback\/x$/);
    expect(redirect).not.toContain('undefined');
  });

  it('refuses an unauthenticated caller with 401, before reading any definition', async () => {
    getUser.mockResolvedValue(null);

    const response = await POST(request({ plugin_key: 'x' }));

    expect(response.status).toBe(401);
    expect(getPluginDefinition).not.toHaveBeenCalled();
  });

  it('refuses a missing plugin key with 400', async () => {
    const response = await POST(request({}));

    expect(response.status).toBe(400);
    expect(getPluginDefinition).not.toHaveBeenCalled();
  });
});
