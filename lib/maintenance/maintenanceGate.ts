/**
 * The maintenance gate (maintenance mode MM-1; requirement §3, SA R-1 to R-4).
 *
 * EDGE ONLY. Imported by `middleware.ts` and nothing else.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT IT DECIDES
 *
 * One switch, the `maintenance` item in this environment's Vercel Global Config
 * store. When it is the boolean `true`:
 *   - an owner PAGE gets a static English page, 503, `Retry-After`;
 *   - an `/api/*` call that carries an app session gets 503 JSON;
 *   - customer surfaces, sign-in surfaces, static fetches, and every API call
 *     with no session (crons, signed webhooks, anonymous customers) pass;
 *   - an admin holding a valid bypass cookie passes.
 *
 * ORDER OF WORK (R-3): the path and cookie checks run first and cost nothing.
 * The switch is read only when the request could be gated, so customer
 * traffic, webhooks and crons never cause a read. The bypass cookie is checked
 * only when the switch is on.
 *
 * FAIL OPEN (R-1): a store that cannot be read (bad connection string, bad
 * token, network, or a read slower than 1,500 ms) serves the request normally
 * and logs an error. Failing closed would turn a flag-store blip into a full
 * owner-app outage on an ordinary day.
 *
 * NOTHING AT IMPORT: this module loads on every request path, so a throw at
 * import would be a site-wide outage. The Global Config client is created on
 * the first call that needs it, never at module scope.
 *
 * The gate never sets, clears or refreshes an auth cookie (R-4).
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { createClient } from '@vercel/global-config'
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'

import type { EdgeLogger } from '@/lib/logger/edge'
import { BYPASS_COOKIE_NAME, verifyBypassCookie } from '@/lib/maintenance/bypassCookie'
import { isCustomerSurfacePath, STATIC_FILE_EXTENSION_RE } from '@/lib/routing/customerSurfacePaths'

/** The one Global Config item. Only the boolean `true` means on. */
export const MAINTENANCE_ITEM = 'maintenance'

/** R-1: a fixed constant; there is no second item for it. */
export const RETRY_AFTER_SECONDS = 1800

/** D-5: a read slower than this is treated as unreadable (fail open). */
export const MAINTENANCE_READ_TIMEOUT_MS = 1500

/** R-4: the exact text of the API answer. */
export const MAINTENANCE_API_ERROR = 'AgentsPilot is down for scheduled maintenance. Please try again shortly.'

/**
 * The app's wordmark, the file `components/brand/Logo` shows on a light
 * surface (`WORDMARK.light` in `lib/brand/logo.ts`). Served during maintenance
 * because `.png` matches `STATIC_FILE_EXTENSION_RE`, so the gate never answers
 * for it. Root-relative on purpose: the page names no host.
 */
export const MAINTENANCE_LOGO_PATH = '/images/brand/wordmark.png'

/*
 * The page. Static on purpose: nothing in it comes from the request, so there
 * is nothing to escape. No script, no meta refresh (a loop is impossible), no
 * external stylesheet or font (it renders when everything else is down), and
 * no backslash anywhere, because Tailwind scans `lib/` and a CSS escape
 * sequence in a scanned file has broken `next build` before.
 *
 * MM-1b (2026-12-13): English only for now, styled with the app's light-theme
 * V2 tokens, inlined as values because the page cannot load the app's CSS.
 * Source: `:root` in `app/v2/globals-v2.css`. Used: --v2-bg #F5F5F7,
 * --v2-surface #FFFFFF, --v2-border #E5E7EB, --v2-primary #6366F1,
 * --v2-primary-dark #4F46E5, --v2-secondary #8B5CF6, --v2-text-primary #1F2937,
 * --v2-text-secondary #6B7280, --v2-radius-card 16px, --v2-radius-button 12px,
 * --v2-shadow-card, --v2-shadow-button. The font stack is `--font-sans` from
 * `app/globals.css` (Heebo is self-hosted by the app under a hashed name, so
 * the page names it and falls back to the system face).
 *
 * The button fill is --v2-primary-dark, not --v2-primary: white on #6366F1 is
 * about 4.47:1, just under the 4.5:1 a 16px label needs; on #4F46E5 it is
 * about 6.3:1.
 *
 * To add a language back: give it its own `<section lang=".." dir="..">`
 * inside `.content`, after the English one, with a rule between them.
 */
export const MAINTENANCE_PAGE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>AgentsPilot: scheduled maintenance</title>
<style>
  * { box-sizing: border-box; }
  html { background: #F5F5F7; }
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    padding: 24px 16px; background: #F5F5F7; color: #1F2937;
    font-family: "Heebo", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    -webkit-font-smoothing: antialiased; }
  main { width: 100%; max-width: 560px; overflow: hidden; background: #FFFFFF;
    border: 1px solid #E5E7EB; border-radius: 16px; box-shadow: 0 2px 16px rgba(0, 0, 0, 0.06); }
  .rule { height: 4px; background: linear-gradient(to right, #4F46E5, #8B5CF6, #4F46E5); }
  .brand { display: flex; align-items: center; padding: 20px 32px; border-bottom: 1px solid #E5E7EB; }
  .brand img { display: block; height: 28px; width: auto; }
  .content { padding: 32px; }
  section + section { margin-top: 28px; padding-top: 28px; border-top: 1px solid #E5E7EB; }
  h1 { margin: 0 0 12px; font-size: 24px; line-height: 1.3; font-weight: 700; color: #1F2937; }
  p { margin: 0 0 24px; font-size: 16px; line-height: 1.6; color: #6B7280; }
  .button { display: inline-block; padding: 11px 24px; border-radius: 12px; background: #4F46E5;
    color: #FFFFFF; font-size: 16px; font-weight: 600; text-decoration: none;
    box-shadow: 0 4px 16px rgba(99, 102, 241, 0.3); }
  .button:hover { box-shadow: 0 8px 24px rgba(99, 102, 241, 0.4); }
  .button:focus-visible { outline: 2px solid #4F46E5; outline-offset: 2px; }
  @media (max-width: 480px) {
    .brand { padding: 16px 20px; }
    .brand img { height: 22px; }
    .content { padding: 24px 20px; }
    h1 { font-size: 22px; }
    .button { display: block; text-align: center; }
  }
</style>
</head>
<body>
<main>
  <div class="rule" aria-hidden="true"></div>
  <div class="brand"><img src="${MAINTENANCE_LOGO_PATH}" alt="AgentsPilot" width="154" height="28"></div>
  <div class="content">
    <section>
      <h1>We'll be back soon</h1>
      <p>AgentsPilot is down for scheduled maintenance. Your customers can still book and pay. Please try again shortly.</p>
      <a class="button" href="">Try again</a>
    </section>
  </div>
</main>
</body>
</html>
`

const MAINTENANCE_HEADERS = {
  'Retry-After': String(RETRY_AFTER_SECONDS),
  'Cache-Control': 'no-store',
} as const

/** R-3: the only API paths exempt from the gate. Exact match. */
const EXEMPT_API_PATHS = new Set(['/api/auth/handoff', '/api/auth/handoff/redeem', '/api/admin/maintenance/bypass'])

/**
 * An app session cookie, matched generically (SA D-2): `sb-<anything>-auth-token`,
 * optionally chunked `.N`. Anchored at both ends, so the PKCE
 * `...-auth-token-code-verifier` cookie is not a session.
 */
const SESSION_COOKIE_NAME_RE = /^sb-.+-auth-token(?:\.[0-9]+)?$/

/**
 * Does the request carry an app session?
 *
 * Names only; a value is never decoded. An over-match only ever blocks the
 * caller themself during a window, and an under-match lets the owner route's
 * own auth answer, so neither direction leaks.
 */
export function hasAppSessionCookie(cookies: Iterable<{ name: string; value: string }>): boolean {
  for (const { name, value } of cookies) {
    if (value && SESSION_COOKIE_NAME_RE.test(name)) return true
  }
  return false
}

function isExemptPage(pathname: string): boolean {
  return (
    isCustomerSurfacePath(pathname) ||
    // Static and tool fetches the page itself needs.
    pathname.startsWith('/_next') ||
    STATIC_FILE_EXTENSION_RE.test(pathname) ||
    pathname.startsWith('/.well-known/') ||
    // Sign-in surfaces, so sign-in and the marketing handoff keep working and
    // an admin without the bypass cookie can sign in to fetch one.
    pathname === '/auth' ||
    pathname.startsWith('/auth/') ||
    pathname === '/reset-password' ||
    pathname.startsWith('/reset-password/')
  )
}

function isExemptApiPath(pathname: string): boolean {
  const normalised = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname
  return EXEMPT_API_PATHS.has(normalised)
}

// ── The switch ────────────────────────────────────────────────────────────────

type GlobalConfigClient = ReturnType<typeof createClient>

let cachedClient: { connectionString: string; client: GlobalConfigClient } | null = null
let notConfiguredReported = false

/** Memoised per isolate, keyed by the connection string. Created on first use, never at import. */
function clientFor(connectionString: string): GlobalConfigClient {
  if (cachedClient && cachedClient.connectionString === connectionString) return cachedClient.client
  // `createClient` with our own variable, never the SDK's default-bound `get`:
  // the default falls back to `EDGE_CONFIG`, and only `GLOBAL_CONFIG` may ever
  // turn maintenance on (SA D-8). It throws on a malformed string, which the
  // caller's catch turns into fail open.
  const client = createClient(connectionString)
  cachedClient = { connectionString, client }
  return client
}

/** Rejects after the timeout so a hang takes the same catch as a throw (SA D-5). */
function readWithTimeout(client: GlobalConfigClient): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Maintenance switch read timed out after ${MAINTENANCE_READ_TIMEOUT_MS} ms`)),
      MAINTENANCE_READ_TIMEOUT_MS
    )
  })
  return Promise.race([client.get(MAINTENANCE_ITEM), timeout]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

async function isMaintenanceOn(log: EdgeLogger): Promise<boolean> {
  const connectionString = process.env.GLOBAL_CONFIG
  if (!connectionString || !connectionString.trim()) {
    // SA D-3: off. Silent on a developer machine; on a deployment, one error
    // per isolate, so a store that was never connected is visible without
    // flooding the logs.
    if (!notConfiguredReported) {
      notConfiguredReported = true
      if (process.env.VERCEL || process.env.VERCEL_ENV) {
        log.error(
          { maintenanceSwitch: 'not_configured' },
          'Maintenance switch not configured on this deployment; maintenance mode cannot be switched on'
        )
      }
    }
    return false
  }

  try {
    const value = await readWithTimeout(clientFor(connectionString))
    // R-1: only the boolean literal. The string "true" is off.
    return value === true
  } catch (err) {
    // Fail open. The record never carries the connection string.
    log.error({ err, maintenanceSwitch: 'unreadable' }, 'Maintenance switch unreadable; serving normally')
    return false
  }
}

// ── The gate ──────────────────────────────────────────────────────────────────

/**
 * A 503 to return, or `null` meaning "not maintenance's business, carry on".
 */
export async function maintenanceGate(request: NextRequest, log: EdgeLogger): Promise<NextResponse | null> {
  const { pathname } = request.nextUrl

  let kind: 'api' | 'page'
  if (pathname === '/api' || pathname.startsWith('/api/')) {
    if (isExemptApiPath(pathname)) return null
    // Crons, signed webhooks and anonymous customer calls carry no session
    // and are never gated; the switch is not even read.
    if (!hasAppSessionCookie(request.cookies.getAll())) return null
    kind = 'api'
  } else {
    // Pages: deny by default. A page nobody classified shows the maintenance
    // page; it never leaks through.
    if (isExemptPage(pathname)) return null
    kind = 'page'
  }

  if (!(await isMaintenanceOn(log))) return null

  const nowSeconds = Math.floor(Date.now() / 1000)
  if (await verifyBypassCookie(request.cookies.get(BYPASS_COOKIE_NAME)?.value, nowSeconds)) {
    log.debug({ kind }, 'Maintenance bypass cookie accepted')
    return null
  }

  log.info({ kind }, 'Maintenance gate answered 503')

  if (kind === 'api') {
    return NextResponse.json(
      { success: false, error: MAINTENANCE_API_ERROR },
      { status: 503, headers: MAINTENANCE_HEADERS }
    )
  }

  return new NextResponse(MAINTENANCE_PAGE_HTML, {
    status: 503,
    headers: { 'Content-Type': 'text/html; charset=utf-8', ...MAINTENANCE_HEADERS },
  })
}
