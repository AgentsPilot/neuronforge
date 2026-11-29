/**
 * The addresses this system hands out.
 *
 * These assert the property that matters and that no test previously covered:
 * the preview, the copy-link button and the published link all come from ONE
 * function, so they cannot disagree. Five hardcoded domains coexisted for
 * months because each was computed at its own call site.
 */

describe('origins', () => {
  const ENV = process.env;

  beforeEach(() => {
    jest.resetModules();
    process.env = { ...ENV };
    delete process.env.NEXT_PUBLIC_APP_URL;
    delete process.env.NEXT_PUBLIC_MARKETING_URL;
    delete process.env.NEXT_PUBLIC_PUBLIC_SITE_HOST;
  });

  afterAll(() => {
    process.env = ENV;
  });

  const load = () => require('../origins');

  describe('with no public-site host — localhost and Vercel', () => {
    it('serves a business from the platform origin under a path', () => {
      process.env.NEXT_PUBLIC_APP_URL = 'https://neuronforge-kohl.vercel.app';
      const { publicSiteUrl } = load();

      expect(publicSiteUrl('joesgym', '/book')).toBe(
        'https://neuronforge-kohl.vercel.app/site/joesgym/book'
      );
    });

    it('offers no suffix to display, because there is no subdomain to suffix', () => {
      const { publicSiteSuffix } = load();
      expect(publicSiteSuffix()).toBe('');
    });
  });

  describe('with a public-site host — production', () => {
    beforeEach(() => {
      process.env.NEXT_PUBLIC_PUBLIC_SITE_HOST = 'agentspilot.ai';
    });

    it('gives a business its own subdomain', () => {
      const { publicSiteUrl } = load();
      expect(publicSiteUrl('joesgym', '/book')).toBe('https://joesgym.agentspilot.ai/book');
    });

    it('addresses the business at the apex root with no path', () => {
      const { publicSiteUrl } = load();
      expect(publicSiteUrl('joesgym')).toBe('https://joesgym.agentspilot.ai');
    });

    it('displays the host without a scheme', () => {
      const { publicSiteDisplayHost, publicSiteSuffix } = load();
      expect(publicSiteDisplayHost('joesgym')).toBe('joesgym.agentspilot.ai');
      expect(publicSiteSuffix()).toBe('.agentspilot.ai');
    });
  });

  /*
   * The local-wildcard host is the ONLY way the production subdomain shape can
   * be exercised before production: `*.vercel.app` will not take a wildcard, so
   * without this the middleware rewrite ships having never run once.
   */
  it('uses http for lvh.me, which has no certificate and never will', () => {
    /*
     * `development` is now stated rather than assumed. `lvh.me` resolves to
     * 127.0.0.1 and nobody off this machine can reach it, so `publicSiteHost`
     * refuses it anywhere else — the same rule `platformOrigin` has always
     * applied to a loopback app URL, which this variable never had.
     *
     * The test read as if the host were accepted everywhere, which is exactly
     * the belief that let a local host reach a deployment.
     */
    process.env.NODE_ENV = 'development';
    process.env.NEXT_PUBLIC_PUBLIC_SITE_HOST = 'lvh.me:3000';
    const { publicSiteUrl } = load();

    expect(publicSiteUrl('joesgym', '/book')).toBe('http://joesgym.lvh.me:3000/book');
  });

  it('and refuses it anywhere else, however it is configured', () => {
    /*
     * THE BUG THIS CLOSES: this host OUTRANKS `platformOrigin` —
     * `publicSiteDisplayHost` returns `{prefix}.{host}` and never consults the
     * platform origin when it is set. So one stale value makes every address a
     * business displays and shares local, on a deployment whose
     * `NEXT_PUBLIC_APP_URL` is perfectly correct. Falling back to the path
     * shape is the right answer: it is an address that actually resolves.
     */
    process.env.NODE_ENV = 'production';
    process.env.NEXT_PUBLIC_APP_URL = 'https://neuronforge-kohl.vercel.app';
    process.env.NEXT_PUBLIC_PUBLIC_SITE_HOST = 'lvh.me:3000';
    const { publicSiteUrl, publicSiteHost, publicSiteDisplayHost } = load();

    expect(publicSiteHost()).toBeNull();
    expect(publicSiteUrl('joesgym', '/book')).toBe(
      'https://neuronforge-kohl.vercel.app/site/joesgym/book'
    );
    // What the share guide's link preview renders.
    expect(publicSiteDisplayHost('joesgym')).toBe('neuronforge-kohl.vercel.app/site/joesgym');
  });

  it.each(['localhost:3000', '127.0.0.1:3000', 'joes.localtest.me:3000'])(
    'refuses %s on a deployed build too',
    host => {
      process.env.NODE_ENV = 'production';
      process.env.NEXT_PUBLIC_PUBLIC_SITE_HOST = host;
      const { publicSiteHost } = load();

      expect(publicSiteHost()).toBeNull();
    }
  );

  it('serves both address shapes from the same internal route', () => {
    const { publicSitePath } = load();

    // What middleware rewrites a subdomain request to, and what the path form
    // is served as directly. One route, so the two cannot drift apart.
    expect(publicSitePath('joesgym', '/book')).toBe('/site/joesgym/book');
  });

  it('never doubles a slash, whichever way a path is passed', () => {
    process.env.NEXT_PUBLIC_APP_URL = 'https://app.example.com/';
    const { publicSiteUrl, platformUrl } = load();

    expect(platformUrl('/go/abc')).toBe('https://app.example.com/go/abc');
    expect(publicSiteUrl('joesgym', 'book')).toBe('https://app.example.com/site/joesgym/book');
  });

  it('strips a scheme from a configured public-site host', () => {
    process.env.NEXT_PUBLIC_PUBLIC_SITE_HOST = 'https://agentspilot.ai';
    const { publicSiteDisplayHost } = load();

    expect(publicSiteDisplayHost('joesgym')).toBe('joesgym.agentspilot.ai');
  });

  /**
   * A deployed build must never hand out an address only the builder can reach.
   *
   * `NEXT_PUBLIC_APP_URL` is one value per environment and a preview does not
   * have one address, so the variable copied out of `.env.local` reached Vercel
   * saying `http://localhost:3000`. Every smart link, website address and
   * landing-page link is built from `platformOrigin`, so all three handed that
   * out. `NODE_ENV` cannot catch it: Vercel builds previews with
   * `NODE_ENV=production`, so it arrives as configuration, not as a fallback.
   */
  describe('on Vercel', () => {
    const onPreview = (host = 'neuronforge-abc123-scope.vercel.app') => {
      process.env.VERCEL = '1';
      process.env.NEXT_PUBLIC_VERCEL_ENV = 'preview';
      process.env.NEXT_PUBLIC_VERCEL_URL = host;
    };

    beforeEach(() => {
      delete process.env.VERCEL;
      delete process.env.VERCEL_ENV;
      delete process.env.VERCEL_URL;
      delete process.env.NEXT_PUBLIC_VERCEL_ENV;
      delete process.env.NEXT_PUBLIC_VERCEL_URL;
      delete process.env.VERCEL_BRANCH_URL;
      delete process.env.NEXT_PUBLIC_VERCEL_BRANCH_URL;
      delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
      delete process.env.NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL;
    });

    it('refuses a localhost value configured on a preview, and uses the deployment', () => {
      onPreview();
      process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000';
      const { platformOrigin } = load();

      expect(platformOrigin()).toBe('https://neuronforge-abc123-scope.vercel.app');
    });

    it("refuses production's address configured on a preview (Rule 1b), and uses the preview's own host", () => {
      /*
       * Pins Rule 1b, not precedence. A configured NON-production host does win
       * on a preview (the staging case below); this one is production's own
       * constant, which a preview must never hand out, so it is refused and the
       * deployment host is used instead (SA B-4).
       */
      onPreview('neuronforge-second-build.vercel.app');
      process.env.NEXT_PUBLIC_APP_URL = 'https://app.agentspilot.ai';
      const { platformOrigin } = load();

      expect(platformOrigin()).toBe('https://neuronforge-second-build.vercel.app');
    });

    it('carries that host into smart links, website addresses and landing pages alike', () => {
      onPreview();
      process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000';
      const { platformUrl, publicSiteUrl } = load();

      // The three surfaces that were handing out localhost.
      expect(platformUrl('/go/abc')).toBe('https://neuronforge-abc123-scope.vercel.app/go/abc');
      expect(publicSiteUrl('joesgym')).toBe('https://neuronforge-abc123-scope.vercel.app/site/joesgym');
      expect(publicSiteUrl('joesgym', '/spring-offer')).toBe(
        'https://neuronforge-abc123-scope.vercel.app/site/joesgym/spring-offer'
      );
    });

    it('reads the server-only system variables when the public copies are absent', () => {
      // A project may expose system variables to the server but not the browser.
      process.env.VERCEL = '1';
      process.env.VERCEL_ENV = 'preview';
      process.env.VERCEL_URL = 'neuronforge-server-only.vercel.app';
      const { platformOrigin } = load();

      expect(platformOrigin()).toBe('https://neuronforge-server-only.vercel.app');
    });

    it('keeps the real domain in production rather than a deployment hash', () => {
      // A client should never be shown a per-deployment URL.
      process.env.VERCEL = '1';
      process.env.NEXT_PUBLIC_VERCEL_ENV = 'production';
      process.env.NEXT_PUBLIC_VERCEL_URL = 'neuronforge-xyz789.vercel.app';
      process.env.NEXT_PUBLIC_APP_URL = 'https://app.agentspilot.ai';
      const { platformOrigin } = load();

      expect(platformOrigin()).toBe('https://app.agentspilot.ai');
    });

    it("uses the project's real production host when production is misconfigured to localhost", () => {
      // Not the `app.agentspilot.ai` constant: that apex is not served yet (see
      // the marketing-origin comment), so preferring it would swap one
      // unreachable address for another and be harder to notice than localhost.
      process.env.VERCEL = '1';
      process.env.NEXT_PUBLIC_VERCEL_ENV = 'production';
      process.env.NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL = 'neuronforge-kohl.vercel.app';
      process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000';
      const { platformOrigin } = load();

      expect(platformOrigin()).toBe('https://neuronforge-kohl.vercel.app');
    });

    it('falls back to the constant only when Vercel tells us nothing else', () => {
      process.env.VERCEL = '1';
      process.env.NEXT_PUBLIC_VERCEL_ENV = 'production';
      process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000';
      const { platformOrigin } = load();

      expect(platformOrigin()).toBe('https://app.agentspilot.ai');
    });

    it('honours a real configured domain on a preview environment variable', () => {
      // Refusing localhost must not refuse a deliberately configured host.
      process.env.VERCEL = '1';
      process.env.NEXT_PUBLIC_VERCEL_ENV = 'preview';
      process.env.NEXT_PUBLIC_APP_URL = 'https://staging.agentspilot.ai';
      const { platformOrigin } = load();

      // No deployment host exposed, so configuration is all there is.
      expect(platformOrigin()).toBe('https://staging.agentspilot.ai');
    });
  });

  /**
   * The precedence PROD-1c set (SA D-3, B-4): configured beats the preview's own
   * hosts, except production's address on a preview (Rule 1b); with nothing
   * usable configured, the branch alias beats the deployment host.
   */
  describe('precedence on Vercel (PROD-1c)', () => {
    const STAGING = 'https://staging.example.test';
    const BRANCH = 'neuronforge-git-main-scope.vercel.app';
    const DEPLOYMENT = 'neuronforge-abc123-scope.vercel.app';
    const PRODUCTION_HOST = 'live.example.test';

    const VERCEL_NAMES = [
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

    const onPreviewWithHosts = () => {
      process.env.VERCEL = '1';
      process.env.NEXT_PUBLIC_VERCEL_ENV = 'preview';
      process.env.NEXT_PUBLIC_VERCEL_BRANCH_URL = BRANCH;
      process.env.NEXT_PUBLIC_VERCEL_URL = DEPLOYMENT;
      process.env.NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL = PRODUCTION_HOST;
    };

    beforeEach(() => {
      for (const name of VERCEL_NAMES) delete process.env[name];
    });

    it('1. staging: a configured non-production host beats both preview hosts', () => {
      onPreviewWithHosts();
      process.env.NEXT_PUBLIC_APP_URL = STAGING;
      const { resolvePlatformOrigin, platformOrigin } = load();

      expect(resolvePlatformOrigin()).toEqual({ origin: STAGING, source: 'configured' });
      expect(platformOrigin()).toBe(STAGING);
    });

    it.each([
      ['the same host', `https://${PRODUCTION_HOST}`],
      ['upper case and a trailing slash', `https://${PRODUCTION_HOST.toUpperCase()}/`],
      ['no scheme', PRODUCTION_HOST],
      ['a port', `https://${PRODUCTION_HOST}:443`],
      ['a path', `https://${PRODUCTION_HOST}/app`],
      ['an upper-case scheme', `HTTPS://${PRODUCTION_HOST}`],
      ['a mixed-case scheme and host', `Https://${PRODUCTION_HOST.toUpperCase()}`],
      ['a query', `https://${PRODUCTION_HOST}?x=1`],
      ['a fragment', `https://${PRODUCTION_HOST}#a`],
      ['a port and a query', `https://${PRODUCTION_HOST}:443?x=1`],
    ])("2. refuses the project's production host on a preview, written with %s", (_label, value) => {
      onPreviewWithHosts();
      process.env.NEXT_PUBLIC_APP_URL = value;
      const { resolvePlatformOrigin } = load();

      expect(resolvePlatformOrigin()).toEqual({
        origin: `https://${BRANCH}`,
        source: 'preview-branch',
        refused: 'production-host-on-preview',
      });
    });

    it('3. refuses the production constant on a preview the same way', () => {
      onPreviewWithHosts();
      process.env.NEXT_PUBLIC_APP_URL = 'https://app.agentspilot.ai';
      const { resolvePlatformOrigin } = load();

      expect(resolvePlatformOrigin()).toEqual({
        origin: `https://${BRANCH}`,
        source: 'preview-branch',
        refused: 'production-host-on-preview',
      });
    });

    it('does not refuse a different host that only shares a suffix with production', () => {
      onPreviewWithHosts();
      process.env.NEXT_PUBLIC_APP_URL = `https://staging-${PRODUCTION_HOST}`;
      const { resolvePlatformOrigin } = load();

      expect(resolvePlatformOrigin().source).toBe('configured');
    });

    it('4. a preview with nothing configured: the branch alias beats the deployment host', () => {
      onPreviewWithHosts();
      const { resolvePlatformOrigin } = load();

      expect(resolvePlatformOrigin()).toEqual({ origin: `https://${BRANCH}`, source: 'preview-branch' });
    });

    it('and the deployment host when there is no branch alias', () => {
      onPreviewWithHosts();
      delete process.env.NEXT_PUBLIC_VERCEL_BRANCH_URL;
      const { resolvePlatformOrigin } = load();

      expect(resolvePlatformOrigin()).toEqual({ origin: `https://${DEPLOYMENT}`, source: 'preview-deployment' });
    });

    it('5. reads the server-only branch variable when the public copy is absent', () => {
      process.env.VERCEL = '1';
      process.env.VERCEL_ENV = 'preview';
      process.env.VERCEL_BRANCH_URL = BRANCH;
      process.env.VERCEL_URL = DEPLOYMENT;
      const { resolvePlatformOrigin } = load();

      expect(resolvePlatformOrigin()).toEqual({ origin: `https://${BRANCH}`, source: 'preview-branch' });
    });

    it('a loopback on a preview is reported as refused too', () => {
      onPreviewWithHosts();
      process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000';
      const { resolvePlatformOrigin } = load();

      expect(resolvePlatformOrigin()).toEqual({
        origin: `https://${BRANCH}`,
        source: 'preview-branch',
        refused: 'loopback-on-vercel',
      });
    });

    it('6. production, configured: unchanged, and production may carry its own host', () => {
      process.env.VERCEL = '1';
      process.env.NEXT_PUBLIC_VERCEL_ENV = 'production';
      process.env.NEXT_PUBLIC_VERCEL_BRANCH_URL = BRANCH;
      process.env.NEXT_PUBLIC_VERCEL_URL = DEPLOYMENT;
      process.env.NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL = PRODUCTION_HOST;
      process.env.NEXT_PUBLIC_APP_URL = `https://${PRODUCTION_HOST}`;
      const { resolvePlatformOrigin } = load();

      expect(resolvePlatformOrigin()).toEqual({ origin: `https://${PRODUCTION_HOST}`, source: 'configured' });
    });

    it('7. production, unset: the project production host, then the constant, each reported', () => {
      process.env.VERCEL = '1';
      process.env.NEXT_PUBLIC_VERCEL_ENV = 'production';
      process.env.NEXT_PUBLIC_VERCEL_URL = DEPLOYMENT;
      process.env.NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL = PRODUCTION_HOST;
      expect(load().resolvePlatformOrigin()).toEqual({ origin: `https://${PRODUCTION_HOST}`, source: 'production-host' });

      jest.resetModules();
      delete process.env.NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL;
      expect(load().resolvePlatformOrigin()).toEqual({ origin: 'https://app.agentspilot.ai', source: 'constant' });
    });

    it('reports where a local answer came from', () => {
      // `NODE_ENV` is typed read-only; the copy of `process.env` above is ours to change.
      const env = process.env as Record<string, string | undefined>;
      env.NODE_ENV = 'development';
      expect(load().resolvePlatformOrigin()).toEqual({ origin: 'http://localhost:3000', source: 'development' });

      jest.resetModules();
      env.NODE_ENV = 'test';
      expect(load().resolvePlatformOrigin()).toEqual({ origin: 'https://app.agentspilot.ai', source: 'constant' });
    });

    it("platformOrigin() is exactly the resolution's origin", () => {
      onPreviewWithHosts();
      process.env.NEXT_PUBLIC_APP_URL = `https://${PRODUCTION_HOST}`;
      const { resolvePlatformOrigin, platformOrigin } = load();

      expect(platformOrigin()).toBe(resolvePlatformOrigin().origin);
    });
  });

  it('still uses localhost for local development, which is not Vercel', () => {
    process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000';
    const { platformOrigin } = load();

    expect(platformOrigin()).toBe('http://localhost:3000');
  });
});
