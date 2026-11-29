/**
 * One address policy: localhost on a laptop, the real domain everywhere else.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT WENT WRONG ON VERCEL
 *
 * `NEXT_PUBLIC_APP_URL` is ONE value per environment, and a deployed build hands
 * out whatever it was set to. Set from a copy of `.env.local` — the obvious
 * thing to do — it is `http://localhost:3000`, and then every absolute URL the
 * platform produces points at the machine of whoever configured it. `NODE_ENV`
 * cannot catch it either: Vercel builds previews with `NODE_ENV=production`, so
 * the localhost address arrives as CONFIGURATION, not as a fallback.
 *
 * `lib/utils/origins.ts` exists to answer this once: it refuses a loopback
 * address when running on Vercel, refuses production's address on a preview,
 * addresses a preview with nothing configured by its own branch alias, and
 * production by the stable production domain. The bug was never in
 * that module — it was in the thirteen call sites that never asked it, each
 * reading the variable itself with `|| 'http://localhost:3000'` behind it.
 *
 * Those links are not internal plumbing. They are what a CLIENT receives:
 * reschedule and cancel in a booking confirmation, the intake form, an invoice,
 * the business's own website address, the "book again" button — and the URLs
 * Stripe sends an owner back to after onboarding.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE ONE EXCEPTION LEFT (PROD-1c, A-2)
 *
 * There used to be two. An OAuth `redirect_uri` must match what is REGISTERED
 * with the provider, and while a preview's deployment host outranked
 * configuration the resolver could not give one. Since PROD-1c configuration
 * wins (with production's address refused on a preview), so the plugin
 * loader, the connect route and the OAuth callback all ask the resolver, and
 * their exemptions are gone. The email logo (`lib/email/platformBranding.ts`)
 * now asks the resolver how the address was found instead of reading the
 * variable, so its exemption is gone too.
 *
 * What is left: the deprecated V1 Slack strategy, which is not extended
 * (CLAUDE.md, Deprecated) and goes with that system (workplan F-3).
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative as relativePath, sep } from 'path';

const ROOT = join(__dirname, '..', '..', '..');

/** Where the policy is decided, and the only file allowed to read the variable. */
const RESOLVER = 'lib/utils/origins.ts';

/**
 * Files that read `NEXT_PUBLIC_APP_URL` for a reason the resolver cannot serve.
 * This list should only ever shrink. `lib/email/platformBranding.ts` left it
 * in PROD-1c (SA D-7): it asks `resolvePlatformOrigin()` instead.
 */
const ALLOWED = [RESOLVER];

/**
 * Files that name the variable as DATA and never build an address from it:
 * the admin environment catalogue, which lets the read-only /admin/environment
 * page describe the setting; and the plugin loader, which matches the name as
 * a definition placeholder and hands it to `platformOrigin()` (PROD-1c, SA D-6).
 * The loader is pinned to that below.
 */
const NAME_ONLY_LISTINGS = ['lib/admin/environment/catalogue.ts', 'lib/server/plugin-manager-v2.ts'];

/**
 * The V1 Slack strategy reads the variable for its OAuth base URL. Deprecated,
 * not extended, removed with its system (workplan F-3).
 *
 * The connect route, the OAuth callback and the loader left this exemption in
 * PROD-1c: an OAuth redirect URI now comes from the resolver, because
 * configuration outranks a preview's own host. The line-level exemption for
 * any line naming a redirect went with them; nothing needs it any more.
 *
 * gmailPluginStrategy.ts, googleDrivePluginStrategy.ts and
 * lib/plugins/v2/core/UniversalOAuthHandler.ts were removed from this list when
 * G-2 deleted them (GOOGLE_OAUTH_CLIENT_CONSOLIDATION_REQUIREMENT.md §12). Each
 * entry must still exist and still read the variable (asserted below), so a
 * stale one cannot quietly exempt a future file of the same name.
 */
const OAUTH_FILES = ['lib/plugins/strategies/slackPluginStrategy.ts'];

function sourcesUnder(dir: string): string[] {
  const out: string[] = [];
  const walk = (path: string) => {
    for (const entry of readdirSync(path)) {
      if (entry === 'node_modules' || entry === '__tests__') continue;
      const full = join(path, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.tsx?$/.test(entry) && !/\.(test|backup)\./.test(entry)) out.push(full);
    }
  };
  walk(join(ROOT, dir));
  return out;
}

const FILES = ['lib', 'app'].flatMap(sourcesUnder);
// POSIX form on every platform: `ROOT + '/'` stripped nothing on Windows, so
// every exemption missed there and this suite was red locally on clean main.
const relative = (file: string) => relativePath(ROOT, file).split(sep).join('/');

const withoutComments = (file: string) =>
  readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');

describe('nobody hands out an address of their own', () => {
  it('scans a realistic number of files', () => {
    expect(FILES.length).toBeGreaterThan(300);
  });

  it('no file falls back to a loopback address when building a URL', () => {
    /*
     * `|| 'http://localhost:3000'` is the shape this bug always took: correct on
     * the laptop it was written on and wrong on every deployment. A dev-origin
     * EQUALITY check is a different thing and stays allowed.
     */
    const offenders = FILES.filter(file => {
      if (relative(file) === RESOLVER) return false;
      const code = readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
      return /\|\|\s*['"`]https?:\/\/localhost/.test(code);
    }).map(relative);

    expect(offenders).toEqual([]);
  });

  it('only the resolver and the documented exceptions read the variable', () => {
    const offenders: string[] = [];

    for (const file of FILES) {
      const name = relative(file);
      if (ALLOWED.includes(name) || OAUTH_FILES.includes(name) || NAME_ONLY_LISTINGS.includes(name)) continue;

      if (withoutComments(file).includes('NEXT_PUBLIC_APP_URL')) offenders.push(name);
    }

    expect(offenders).toEqual([]);
  });

  it('every exemption still exists and is still needed', () => {
    for (const name of [...ALLOWED, ...OAUTH_FILES, ...NAME_ONLY_LISTINGS]) {
      expect({ name, names: withoutComments(join(ROOT, name)).includes('NEXT_PUBLIC_APP_URL') }).toEqual({ name, names: true });
    }
  });

  it('the plugin loader hands the name to the resolver, never to process.env', () => {
    const code = withoutComments(join(ROOT, 'lib/server/plugin-manager-v2.ts'));
    // `platformOrigin` among the named imports from the resolver, others allowed (the G-8 R2 shape).
    expect(code).toMatch(/import\s*\{[^}]*(?<![A-Za-z0-9_])platformOrigin(?![A-Za-z0-9_])[^}]*\}\s*from\s*['"]@\/lib\/utils\/origins['"]/);
    expect(code).toMatch(/if \(varName === APP_ADDRESS_PLACEHOLDER\) \{[\s\S]*?return platformOrigin\(\);/);
    expect(code).not.toMatch(/process\.env\??\.NEXT_PUBLIC_APP_URL/);
  });

  it('the client-facing builders go through the resolver', () => {
    // The two that put a link in front of a client.
    for (const file of ['lib/services/BookingEmailService.ts', 'lib/branding/platformSite.ts']) {
      const code = readFileSync(join(ROOT, file), 'utf8');
      expect(code).toContain("from '@/lib/utils/origins'");
      expect(code).toMatch(/platformOrigin\(\)/);
    }
  });
});
