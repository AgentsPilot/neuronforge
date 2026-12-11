// middleware.ts
// Route middleware to handle:
// 0. Maintenance gate (owner app only; customer surfaces, webhooks and crons stay up)
// 1. Subdomain routing for public websites (*.agentspilot.ai)
// 2. Onboarding-v2 redirect for new users
// 3. V1/V2 UI version routing

import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { createEdgeLogger } from '@/lib/logger/edge'
import { isReservedPrefix } from '@/lib/business-os/reservedPrefixes'
import { publicSiteHost, publicSitePath, resolvePlatformOrigin } from '@/lib/utils/origins'
import { onboardingVerdict } from '@/lib/security/onboardingVerdict'
import { readSessionAccessToken, supabaseAuthStorageKey } from '@/lib/supabaseAuthCookie'
import { maintenanceGate } from '@/lib/maintenance/maintenanceGate'
import { isCustomerSurfacePath, STATIC_FILE_EXTENSION_RE } from '@/lib/routing/customerSurfacePaths'

/*
 * Middleware runs in the Edge Runtime, where Pino cannot initialise — no
 * stdout, no worker threads. `createEdgeLogger` emits the same record shape
 * (level, time, module, msg) through the only sink available, so these lines
 * are indistinguishable from the rest of the platform's logs downstream.
 */
const logger = createEdgeLogger({ module: 'Middleware' })

/*
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE WARNING PER ISOLATE WHEN THE APP ADDRESS IS NOT CONFIGURED
 * (PROD-1c, A-2; SA D-4)
 *
 * `lib/utils/origins.ts` must stay free of a logger (it runs in the browser
 * too), so the signal lives here, where every request passes. It fires once
 * per isolate, on Vercel only, when:
 *   - a configured app address was refused (a loopback on a deployment, or
 *     production's address on a preview), or
 *   - production is running on a guessed address (the project's production
 *     host, or the constant) because nothing usable is configured.
 *
 * A PR preview on its branch alias is the design, not a fault, so it is
 * silent. The record carries how the address was found, never the address.
 * Warn only: the build-time check that turns the production case into a
 * failed build is a separate change (A-2b).
 * ─────────────────────────────────────────────────────────────────────────────
 */
let appAddressChecked = false

function warnOnceIfAppAddressIsNotConfigured(): void {
  if (appAddressChecked) return
  appAddressChecked = true

  const vercelEnv = process.env.VERCEL_ENV
  if (!process.env.VERCEL && !vercelEnv) return

  const { source, refused } = resolvePlatformOrigin()
  const guessedInProduction =
    vercelEnv === 'production' && (source === 'production-host' || source === 'constant')
  if (!refused && !guessedInProduction) return

  logger.warn(
    { source, refused: refused ?? null, vercelEnv: vercelEnv ?? null },
    'The app address is not configured for this deployment; links are built from a fallback'
  )
}

/*
 * The reserved list lives in `lib/business-os/reservedPrefixes.ts` now.
 *
 * It used to be declared here AND in the availability checker, and the two
 * disagreed: `preview` was reserved here but reported available there, so a
 * business could be told the name was free, have the write succeed, and end up
 * with a permanently unreachable site — this file would treat `preview` as
 * reserved and serve the platform instead. Silently, with no error anywhere.
 *
 * One list, three importers: this file, the checker, and the write path.
 */

/**
 * Paths whose URL IS a credential.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Every one of these carries a signed token or an unguessable id in the PATH,
 * and that path is what a browser puts in the `Referer` header when the visitor
 * follows a link off the page. The portal renders the business's own website
 * and social links, so "follows a link off the page" is a thing clients
 * routinely do from a page whose URL opens their booking.
 *
 * Modern browsers default to `strict-origin-when-cross-origin`, which withholds
 * the path cross-origin, so the practical exposure today is small. It is a
 * default, not a guarantee: it does not bind older browsers, embedded webviews,
 * or a page that sets a looser policy of its own. `no-referrer` closes it by
 * construction, costs nothing these pages use, and was already the decision for
 * `/invite` — this only extends it to the four surfaces that carry the same
 * class of secret.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function carriesASecretInTheUrl(pathname: string): boolean {
  return (
    pathname.startsWith('/book/manage/') ||
    pathname.startsWith('/invoice/') ||
    pathname.startsWith('/proposal/') ||
    pathname.startsWith('/consent/') ||
    pathname === '/invite' ||
    pathname.startsWith('/invite/')
  )
}

/**
 * The admin console: exactly `/admin`, or a path under `/admin/`.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Why the admin console skips the onboarding redirect.
 *
 * The onboarding verdict asks whether the signed-in user's BUSINESS has finished
 * onboarding. On production the admin is the platform account, which has no
 * business and must never get one, so the verdict is always "onboard" and the
 * redirect locked the only admin out of `/admin` (found 2026-12-11, first
 * production deploy). Staging hid it: every admin there also owns a business.
 *
 * Skipping the redirect grants nothing. `app/admin/layout.tsx` runs
 * `requireAdminPage` on every admin page, against `admin_users`; an anonymous
 * visitor or a non-admin is refused there exactly as before.
 *
 * Exact segment match on purpose: `/administrator` or `/admin-foo` is not the
 * admin console and keeps the onboarding check.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function isAdminConsolePath(pathname: string): boolean {
  return pathname === '/admin' || pathname.startsWith('/admin/')
}

export async function middleware(request: NextRequest) {
  warnOnceIfAppAddressIsNotConfigured()

  const { pathname } = request.nextUrl
  const host = request.headers.get('host') || ''

  /*
   * Every line below carries the path and a correlation id.
   *
   * Middleware sees every request, so its logs were the highest-volume and the
   * least usable in the platform: a dozen emoji-prefixed strings with nothing
   * tying one request's lines together. Following a single user through an
   * onboarding redirect meant reading interleaved output and guessing.
   */
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID()
  const requestLogger = logger.child({ correlationId, pathname })

  /*
   * === A BUSINESS'S PUBLIC PAGES ===
   *
   * `joesgym.agentspilot.ai/book` is served by `/s/joesgym/book`, rewritten
   * INTERNALLY so the visitor's address bar keeps the business's own address.
   * `app.agentspilot.ai` is the platform and reaches none of this, because
   * `app` is on the reserved list — which is the only thing standing between a
   * business and the platform's own hostname.
   *
   * The old guard here was `!isLocalhost && host.endsWith(baseHost)`, with
   * `baseHost` defaulting to `agentpilot.io` — a domain that was never served,
   * and one that matched none of the three the interface displayed.
   *
   * Two changes. The host now comes from `publicSiteHost()`, the single place
   * any address is decided. And the check is "is this host the configured
   * public-site host" rather than "is this local": bailing on anything
   * containing `localhost` meant the subdomain path could not be exercised off
   * production, so it would have shipped having never run. With
   * NEXT_PUBLIC_PUBLIC_SITE_HOST=lvh.me:3000, `joesgym.lvh.me:3000` now goes
   * through this exact code on a laptop.
   */
  const siteHost = publicSiteHost()

  if (siteHost && host !== siteHost && host.endsWith(`.${siteHost}`)) {
    const prefix = host.slice(0, -(siteHost.length + 1)).toLowerCase()

    /*
     * One label only. `a.b.agentspilot.ai` is not a business — the write path
     * rejects dots in a prefix, so anything deeper than one label here is
     * either stale DNS or someone probing, and it falls through to the app
     * rather than being served as somebody's site.
     */
    if (prefix && !prefix.includes('.') && !isReservedPrefix(prefix)) {
      const url = request.nextUrl.clone()
      url.pathname = publicSitePath(prefix, pathname === '/' ? '' : pathname)
      return NextResponse.rewrite(url)
    }
  }

  /*
   * === MAINTENANCE MODE (requirement MAINTENANCE_MODE_REQUIREMENT.md, SA R-3, R-4) ===
   *
   * After the subdomain rewrite, so a business's own site is never gated, and
   * before everything else that can return early, so nothing can skip it.
   * Customer surfaces (`/invite` included), sign-in surfaces, static fetches
   * and API calls without a session pass straight through without reading the
   * switch. Off, unset or unreadable: `null`, and the request carries on.
   */
  const maintenanceResponse = await maintenanceGate(request, requestLogger)
  if (maintenanceResponse) return maintenanceResponse

  // EXPLICIT BYPASS: Never process onboarding-chat through middleware.
  // Below the maintenance gate on purpose (SA R-3): it must not skip maintenance.
  if (pathname === '/onboarding-chat' || pathname.startsWith('/onboarding-chat/')) {
    requestLogger.debug('Bypassing all checks for onboarding chat')
    return NextResponse.next()
  }

  /*
   * === THE PUBLIC INVITE PAGE (Business OS invite-only signup) ===
   *
   * `/invite#t=…` is opened by people who have no account yet, and by admins
   * testing a link they just created. It must never be sent to onboarding: a
   * signed-in visitor whose onboarding is incomplete would otherwise land on
   * `/onboarding-chat` instead of the invitation (SA F-6).
   *
   * `Referrer-Policy: no-referrer` because this page carries a secret (T-7).
   * The token itself is in the fragment, which no browser sends, but nothing
   * about this page should ever leak its address to another origin.
   *
   * After the subdomain rewrite above on purpose: a business's own site may
   * have an `/invite` page of its own, and that is still served as its site.
   */
  if (pathname === '/invite' || pathname.startsWith('/invite/')) {
    const response = NextResponse.next()
    response.headers.set('Referrer-Policy', 'no-referrer')
    return response
  }

  // Skip onboarding check for:
  // - Static files (images, fonts, HTML)
  // - API routes
  // - OAuth callbacks
  // - Marketing pages
  // - Login/signup pages
  // - Onboarding pages (to avoid redirect loops)
  // - Public website routes (/site/*)
  const skipOnboardingCheck =
    pathname.startsWith('/_next') ||
    pathname.startsWith('/api') ||
    pathname.startsWith('/oauth') ||
    pathname.startsWith('/static') ||
    // Customer-facing public surfaces: one predicate shared with the
    // maintenance gate, so the two lists cannot drift (SA R-3).
    isCustomerSurfacePath(pathname) ||
    /*
     * Anything a browser or a tool fetches on its own.
     *
     * `.json` and `/.well-known/` were missing, and Chrome asks for
     * `/.well-known/appspecific/com.chrome.devtools.json` unprompted on every
     * page — which measured 1.85 SECONDS of onboarding work, because the
     * remote `auth.getUser` below took 1.58s and the profile read another
     * 262ms. For a file no human asked for.
     */
    STATIC_FILE_EXTENSION_RE.test(pathname) ||
    pathname.startsWith('/.well-known/') ||
    pathname.startsWith('/login') ||
    pathname.startsWith('/signup') ||
    pathname.startsWith('/auth') ||
    pathname.startsWith('/onboarding') || // /onboarding-chat and its build screen
    pathname.startsWith('/about') ||
    pathname.startsWith('/features') ||
    pathname.startsWith('/pricing') ||
    pathname.startsWith('/blog') ||
    pathname.startsWith('/contact') ||
    pathname.startsWith('/use-cases') ||
    pathname.startsWith('/test-plugins-v2') ||
    pathname.startsWith('/test-business-os') ||
    // The admin console: its own gate decides access. See `isAdminConsolePath`.
    isAdminConsolePath(pathname)

  // IMPORTANT: /v2 and / are NOT in the skip list
  // They need to check onboarding status

  if (skipOnboardingCheck) {
    const response = NextResponse.next()

    if (carriesASecretInTheUrl(pathname)) {
      /* The booking portal, an invoice, a quote, a consent confirmation: the
         URL is the credential, so it must not travel in a `Referer` header. */
      response.headers.set('Referrer-Policy', 'no-referrer')

      /*
       * And must never be held by anything between us and the client.
       *
       * These pages render one client's appointment, address and bill. The
       * route-segment config says the same thing to Next; this says it to
       * every proxy, CDN and browser cache in between, which is the half that
       * matters once the credential moves out of the path and one URL starts
       * rendering different content per caller.
       */
      response.headers.set('Cache-Control', 'private, no-store, max-age=0, must-revalidate')
    }

    return response
  }

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * WHY THERE IS NO PREFETCH SHORTCUT HERE.
   *
   * Next's App Router prefetches every `<Link>` in the viewport, and each
   * prefetch is a real request to a real page path, so none of the exemptions
   * above catch them. A dozen links means a dozen of these at once, which is
   * the burst that took the server down.
   *
   * The obvious answer — skip when `Next-Router-Prefetch: 1` is present — does
   * not work, and it is worth recording why so nobody tries it again. Next
   * STRIPS its own routing headers before middleware runs. Measured: a request
   * sent with `Next-Router-Prefetch`, `RSC` and `purpose` reached this function
   * with only
   *
   *     accept, host, purpose, user-agent, x-forwarded-*
   *
   * Both Next headers were gone. A prefetch is indistinguishable from a
   * navigation here.
   *
   * So the burst is handled where it actually lands: `onboardingVerdict`
   * below shares ONE in-flight lookup between every concurrent request for the
   * same token, instead of starting a dozen.
   * ───────────────────────────────────────────────────────────────────────────
   */

  // === ONBOARDING CHECK (runs for protected routes) ===
  try {
    requestLogger.debug('Checking onboarding status')

    /*
     * The session cookie's name, derived per request from the same build-time
     * address the browser client uses (PROD-1a, A2). It was a hardcoded
     * literal naming one project, so against any other project no session was
     * ever found and the gate passed everyone through, silently.
     *
     * Derived HERE, never at module scope: this file runs on every path, so a
     * throw at import would be a site-wide outage.
     *
     * Null means the address is missing or not a valid http(s) URL. Then no
     * Supabase client can be built anywhere, so nobody can be signed in for
     * this gate to act on (SA D-1, F1): log at error, which survives the
     * production threshold, and let the request through.
     */
    const storageKey = supabaseAuthStorageKey()

    if (storageKey === null) {
      requestLogger.error(
        'Session cookie name cannot be derived: the public Supabase address is missing or invalid; skipping the onboarding check'
      )
    } else {
      /* Read the way `@supabase/ssr` writes it: the unchunked name first, then
         `.0`, `.1`, ... The old loop read only the chunked form, so every
         session small enough to fit one cookie skipped the gate (D-3). */
      const accessToken = await readSessionAccessToken((name) => request.cookies.get(name)?.value, storageKey)

      requestLogger.debug({ hasAccessToken: !!accessToken }, 'Access token extracted')

      if (accessToken) {
        const verdict = await onboardingVerdict(accessToken, requestLogger)

        if (verdict === 'onboard') {
          requestLogger.info('Redirecting to onboarding')
          const url = request.nextUrl.clone()
          url.pathname = '/onboarding-chat'
          return NextResponse.redirect(url)
        }
      }
    }
  } catch (error) {
    requestLogger.error({ err: error }, 'Onboarding check failed; allowing the request through')
    // On error, continue (don't block access)
  }

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * The V2 rewrite used to live here, and is gone.
   *
   * It read `system_settings_config.ui_version` on every navigation and, while
   * that row said `v2`, moved any path not on an exemption list to `/v2{path}`.
   * It was the switch for the V1 dashboard → V2 dashboard migration, and it
   * outlived both: Business OS is the product now, and it was exempt, so the
   * rewrite decided nothing for any page a user actually visits.
   *
   * What it still did was break the ones nobody had thought to exempt. `/`
   * redirected to `/v2`, which is not a page — a 404 on the app's own root.
   * `/reset-password` redirected to `/v2/reset-password`, likewise. `/book` and
   * `/proposal` had each been fixed by adding another prefix to the list.
   *
   * Removing it also removes a service-role client and a round trip to read one
   * global row, on every request, before a page could begin rendering.
   *
   * `/v2/*` pages still exist and still resolve if visited directly; nothing
   * sends anyone there. `lib/design-system-v2` and `components/v2/V2Header` are
   * a separate matter and very much alive — Business OS renders both.
   * ───────────────────────────────────────────────────────────────────────────
   */

  return NextResponse.next()
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     */
    '/((?!_next/static|_next/image|favicon.ico).*)',
  ],
}
