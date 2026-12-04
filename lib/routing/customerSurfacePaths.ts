/**
 * The customer-facing public surfaces on the app host, in one place.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS IS ONE PREDICATE (maintenance mode, SA R-3)
 *
 * Two parts of `middleware.ts` need the same answer: the onboarding skip list
 * (a customer opening their invoice must never be sent into onboarding) and the
 * maintenance gate (a customer's booking, invoice or payment page must stay up
 * while the owners' app is down). Two hand-kept lists drift, and here drift is
 * either a customer surface taken down during a window or a page that pays for
 * an onboarding lookup it cannot use. So both call this.
 *
 * The match semantics are exactly what the skip list used before extraction
 * (prefix vs exact per entry), pinned by `__tests__/customerSurfacePaths.test.ts`.
 *
 * Edge-safe: string work only, nothing at import.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/**
 * Anything a browser or a tool fetches on its own.
 *
 * `.json` and `/.well-known/` were once missing from the skip list, and Chrome
 * asks for `/.well-known/appspecific/com.chrome.devtools.json` unprompted on
 * every page, which measured 1.85 SECONDS of onboarding work for a file no
 * human asked for. One constant so the skip list and the maintenance gate
 * cannot disagree about what a static fetch is.
 */
export const STATIC_FILE_EXTENSION_RE =
  /\.(ico|png|jpg|jpeg|svg|gif|webp|avif|woff|woff2|ttf|eot|html|json|txt|xml|map|webmanifest)$/

export function isCustomerSurfacePath(pathname: string): boolean {
  return (
    pathname.startsWith('/site') || // Public website routes
    pathname.startsWith('/c/') || // Public conversion pages (standalone booking, contact, payment)
    pathname.startsWith('/go/') || // Smart link redirects
    // Public booking management pages (reschedule, cancel, intake).
    // The bare `/book` fallback is matched explicitly: a `startsWith('/book/')`
    // test alone lets `/book` fall through to the onboarding check. A truncated
    // link in a customer's email is exactly the case that page is supposed to
    // catch.
    pathname === '/book' ||
    pathname.startsWith('/book/') ||
    pathname.startsWith('/invoice/') || // Public invoice pages
    // The quote a client opens from their email. Unauthenticated by design:
    // the signed token in the URL is the authorisation.
    pathname.startsWith('/proposal/') ||
    // The marketing-consent confirmation a client opens from their email.
    // Public for the same reason as the two above. A client who also happens
    // to be a signed-in AgentPilot user with onboarding unfinished was once
    // redirected into onboarding instead of being allowed to confirm, which is
    // a consent decision silently lost.
    pathname.startsWith('/consent/') ||
    // The public invite page (Business OS invite-only signup). The middleware's
    // own `/invite` branch returns before the skip list; it is here so the
    // maintenance gate lets it through.
    pathname === '/invite' ||
    pathname.startsWith('/invite/') ||
    // The two generic post-Stripe screens. Matched exactly, because the
    // owner-facing `/payments` dashboard lives under the same first segment
    // and must keep its auth, onboarding and maintenance checks.
    pathname === '/payments/success' ||
    pathname === '/payments/cancelled' ||
    // Where a customer lands after deleting their own account (data export
    // DE-10b.2). They have just been signed out and the account is gone.
    // Matched exactly; also on PlatformChrome's public list.
    pathname === '/account-deleted'
  )
}
