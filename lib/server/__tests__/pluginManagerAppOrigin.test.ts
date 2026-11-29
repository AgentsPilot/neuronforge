/**
 * The plugin loader resolves the app-address placeholder through the resolver
 * (PROD-1c, A-2; SA D-6).
 *
 * Every plugin definition that signs in with OAuth carries
 * `${NEXT_PUBLIC_APP_URL}/oauth/callback/<plugin>` as its `redirect_uri`. The
 * loader used to paste in the raw variable, so on a PR preview (variable unset)
 * the literal placeholder reached the provider, and a preview carrying
 * production's value sent its OAuth to production. It now asks
 * `platformOrigin()`. Every other placeholder keeps its raw lookup and its
 * keep-the-placeholder behaviour.
 *
 * The redirect URI is computed once, here, and the client and the token
 * exchange both use that string (SA D-6), pinned at the end.
 *
 * No network, no database: the logger is mocked and the managers are built
 * directly with an explicit profile.
 */

import * as fs from 'fs';
import * as path from 'path';

const mockLog = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), trace: jest.fn() };
jest.mock('@/lib/logger', () => {
  const make = (): Record<string, unknown> => {
    const logger: Record<string, unknown> = {
      info: (...a: unknown[]) => mockLog.info(...a),
      warn: (...a: unknown[]) => mockLog.warn(...a),
      error: (...a: unknown[]) => mockLog.error(...a),
      debug: (...a: unknown[]) => mockLog.debug(...a),
      trace: (...a: unknown[]) => mockLog.trace(...a),
    };
    logger.child = () => logger;
    return logger;
  };
  return { createLogger: () => make(), logger: make() };
});

import { PluginManagerV2 } from '@/lib/server/plugin-manager-v2';
import { getPluginProfile } from '@/lib/server/plugin-profile';
import type { UserPluginConnections } from '@/lib/server/user-plugin-connections';
import { createMockUserConnections } from '@/tests/plugins/common/mock-user-connections';

const ROOT = path.resolve(__dirname, '..', '..', '..');
const DEFINITIONS_DIR = path.join(ROOT, 'lib', 'plugins', 'definitions');
const PLACEHOLDER = '${NEXT_PUBLIC_APP_URL}';

const BRANCH = 'neuronforge-git-feature-scope.vercel.app';
const STAGING = 'https://staging.example.test';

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
const OTHER = 'PLUGIN_ORIGIN_TEST_OTHER_VAR';

beforeEach(() => {
  Object.values(mockLog).forEach((fn) => fn.mockClear());
  for (const name of ADDRESS_NAMES) delete process.env[name];
  delete process.env[OTHER];
});

afterAll(() => {
  for (const [name, value] of Object.entries(ORIGINAL)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  delete process.env[OTHER];
});

const onPreview = () => {
  process.env.VERCEL = '1';
  process.env.VERCEL_ENV = 'preview';
  process.env.VERCEL_BRANCH_URL = BRANCH;
  process.env.VERCEL_URL = 'neuronforge-abc123-scope.vercel.app';
};

function manager(): PluginManagerV2 {
  return new PluginManagerV2(createMockUserConnections() as unknown as UserPluginConnections);
}

/** The loader's substitution, on a fixture definition. */
function substitute(definition: Record<string, unknown>): Record<string, unknown> {
  // Element access reaches the private method without widening its visibility.
  return manager()['processEnvironmentVariables'](definition) as Record<string, unknown>;
}

const fixture = () => ({
  plugin: {
    auth_config: {
      redirect_uri: `${PLACEHOLDER}/oauth/callback/x`,
      client_id: `\${${OTHER}}`,
    },
  },
});

type Fixture = ReturnType<typeof fixture>;

describe('the app-address placeholder', () => {
  it('on a preview with the variable unset: the branch alias, not the literal placeholder', () => {
    onPreview();
    const out = substitute(fixture()) as unknown as Fixture;

    expect(out.plugin.auth_config.redirect_uri).toBe(`https://${BRANCH}/oauth/callback/x`);
    expect(out.plugin.auth_config.redirect_uri).not.toContain('${');
  });

  it('with the variable set to the staging host: that host', () => {
    onPreview();
    process.env.NEXT_PUBLIC_APP_URL = STAGING;
    const out = substitute(fixture()) as unknown as Fixture;

    expect(out.plugin.auth_config.redirect_uri).toBe(`${STAGING}/oauth/callback/x`);
  });

  it("on a preview carrying production's address: the preview's own, never production's", () => {
    onPreview();
    process.env.VERCEL_PROJECT_PRODUCTION_URL = 'live.example.test';
    process.env.NEXT_PUBLIC_APP_URL = 'https://live.example.test';
    const out = substitute(fixture()) as unknown as Fixture;

    expect(out.plugin.auth_config.redirect_uri).toBe(`https://${BRANCH}/oauth/callback/x`);
  });

  it('is never reported as a missing variable', () => {
    substitute(fixture());
    const warned = mockLog.warn.mock.calls.map(([fields]) => (fields as { varName?: string }).varName);
    expect(warned).not.toContain('NEXT_PUBLIC_APP_URL');
  });
});

describe('every other placeholder', () => {
  it('keeps its raw lookup', () => {
    process.env[OTHER] = 'client-123';
    const out = substitute(fixture()) as unknown as Fixture;

    expect(out.plugin.auth_config.client_id).toBe('client-123');
  });

  it('keeps the placeholder, and warns, when unset', () => {
    const out = substitute(fixture()) as unknown as Fixture;

    expect(out.plugin.auth_config.client_id).toBe(`\${${OTHER}}`);
    expect(mockLog.warn).toHaveBeenCalledWith({ varName: OTHER }, expect.any(String));
  });
});

describe('the real definitions', () => {
  it('every loaded definition carrying the placeholder gets a resolved redirect URI', async () => {
    onPreview();
    process.env.NEXT_PUBLIC_APP_URL = STAGING;
    const profile = getPluginProfile('all');
    const carriers = profile.pluginKeys.filter((key) => {
      const file = path.join(DEFINITIONS_DIR, `${key}-plugin-v2.json`);
      return fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes(PLACEHOLDER);
    });
    // Anti-vacuity: the OAuth plugins really are in the profile.
    expect(carriers.length).toBeGreaterThanOrEqual(10);

    const pm = manager();
    await pm.initializeWithCorePlugins(profile);

    for (const key of carriers) {
      const redirect = pm.getPluginDefinition(key)?.plugin.auth_config?.redirect_uri;
      expect({ key, redirect }).toEqual({ key, redirect: `${STAGING}/oauth/callback/${key}` });
    }
  });

  it('the client and the token exchange use the loaded redirect URI, not a second computation (SA D-6)', () => {
    const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
    expect(read('lib/client/oauth-handler.ts')).toMatch(/searchParams\.set\('redirect_uri', authConfig\.redirect_uri\)/);
    expect(read('lib/services/OAuthTokenService.ts')).toMatch(/redirect_uri: authConfig\.redirect_uri/);
  });
});
