# Workplan: Maintenance Mode, slice MM-1 (switch, gate, 503 page, admin bypass)

> **Last Updated**: 2026-12-13

**Developer:** Dev
**Requirement:** [MAINTENANCE_MODE_REQUIREMENT.md](/docs/requirements/MAINTENANCE_MODE_REQUIREMENT.md) (§3, §4 R-1 to R-6, §6, §7, §9 MM-1 row, §11)
**Date:** 2026-12-04
**Branch:** `feature/maintenance-mode` (created by RM, cut from `origin/main` at `0f585b30`; worktree `neuronforge-maintenance-mode`)
**Status:** MM-1 merged (PR #734, 2026-12-06). MM-1b page restyle merged (PR #799). MM-2 merged (PR #800, 2026-12-13; [below](#mm-2-notices-runbook-and-probe-2026-12-13)). Environments: staging set up, rehearsed and probed with the switch off and on (all PASS, 2026-12-13), so SR-1 is met; production configured, not yet deployed (§8)

## Overview

MM-1 delivers the whole runtime of maintenance mode: one on/off item, `maintenance`, read from this environment's Vercel Global Config store in `middleware.ts`; a static English and Hebrew 503 page for owner pages; a 503 JSON answer for owner API calls; a signed admin bypass cookie issued by one `requireAdmin` route; one shared customer-surface predicate; the two new env vars in the admin environment catalogue and `docs/FEATURE_FLAGS.md`; and Jest tests. It ships **off**: with no `GLOBAL_CONFIG` set, nothing changes. MM-2 (email templates, runbook polish, probe script, staging rehearsal) is not in scope.

All code references below were read from `origin/main` at `bd9372b7` (2026-12-04), not from the local checkout.

---

## Table of Contents

1. [Scope and approved decisions](#1-scope-and-approved-decisions)
2. [Analysis summary](#2-analysis-summary)
3. [Implementation approach](#3-implementation-approach)
4. [Departures and re-checks vs SA R-3 (for SA ruling)](#4-departures-and-re-checks-vs-sa-r-3-for-sa-ruling)
5. [Files to create or modify](#5-files-to-create-or-modify)
6. [Test plan](#6-test-plan)
7. [The /auth/callback audit fetch (SA R-3 check)](#7-the-authcallback-audit-fetch-sa-r-3-check)
8. [Environment changes](#8-environment-changes)
9. [Logging compliance (console.* check)](#9-logging-compliance-console-check)
10. [Risks](#10-risks)
11. [Effort](#11-effort)
12. [Task list](#12-task-list)
13. [SA Review Notes](#sa-review-notes)
14. [QA Testing Report](#qa-testing-report)
15. [MM-1b: page branding](#mm-1b-page-branding-2026-12-13)
16. [MM-2: notices, runbook and probe](#mm-2-notices-runbook-and-probe-2026-12-13)
17. [Commit Info](#commit-info)
18. [Change History](#change-history)

---

## 1. Scope and approved decisions

**Approved by Barak, 2026-12-02 (quoted from the brief and the requirement):**

- Maintenance is rare: "as simple as possible, do not want to over engineer this process."
- There is one on/off switch, Vercel Global Config, item `maintenance`. Only the literal `true` means on. It fails open, and there is one store per environment.
- There is no admin UI.
- Customer public surfaces, inbound webhooks and crons/queue drains stay up.
- Owner pages show a branded EN+HE maintenance page with 503 + `Retry-After`.
- Owner API routes return 503 JSON `{ success: false, error }`, so in-flight saves are blocked. Barak explicitly approved this.
- Admins bypass via a signed cookie from a `requireAdmin` route.

**In scope (MM-1, requirement §9):** the Global Config read (fail open), the gate in `middleware.ts`, the static EN/HE 503 page, the 503 JSON for session-carrying API calls, the bypass route and signed cookie, the shared customer-surface predicate, the env catalogue entries and `FEATURE_FLAGS.md` entry, the DevOps `## Environment changes` section, and Jest tests.

**Out of scope:** everything in requirement §8 (read-only mode, scopes, jobs pause, status page, banner, admin UI toggle) and all of MM-2. Nothing here adds back a §8 item.

**Binding rulings:** SA R-1 to R-6 (requirement §4). Every place this plan differs from them, or where `origin/main` no longer matches what R-3 was written against, is listed in §4 for SA to rule on. Nothing is silently adapted.

---

## 2. Analysis summary

| Area | What MM-1 touches | Notes from `origin/main` |
|---|---|---|
| `middleware.ts` (396 lines) | Insert the gate; move the `/onboarding-chat` early return; replace the customer-surface lines in `skipOnboardingCheck` with the shared predicate | Order today: app-address warning, correlation id + `requestLogger` (lines 105 to 119), `/onboarding-chat` return (121 to 125), subdomain rewrite (148 to 164), `/invite` branch (181 to 185), `skipOnboardingCheck` (195 to 283), onboarding check (312 to 357), `NextResponse.next()` |
| Session cookie | Gate needs "does this request carry an app session" | PR 671 (PROD-1a) replaced the hardcoded project cookie with `supabaseAuthStorageKey()` in `lib/supabaseAuthCookie.ts`, derived from `NEXT_PUBLIC_SUPABASE_URL` per request |
| Logging in middleware | Edge Runtime; Pino cannot load | `createEdgeLogger` from `lib/logger/edge.ts` (Pino-shaped records). The gate uses the existing `requestLogger` |
| Admin gate | Bypass route | `requireAdmin` from `lib/admin/requireAdminRoute.ts` (401 / 403, fail closed, `admin_users` source of truth). CI guard `.github/workflows/admin-authz-guard.yml` checks every `app/api/admin/**` handler calls it |
| Audit | One new event | `lib/audit/events.ts` (`AUDIT_EVENTS` + `EVENT_METADATA`) and `lib/audit/eventAudience.ts` (one audience per event; `lib/audit/__tests__/eventAudience.test.ts` fails on an untagged event). Bounded awaited write: `logAndFlush` in `lib/audit/boundedAuditFlush.ts` (never throws) |
| Env catalogue | Two entries | `lib/admin/environment/catalogue.ts`; drift guard `lib/admin/environment/__tests__/catalogueDrift.guard.test.ts` fails when code reads a name the catalogue lacks |
| Flags doc | One Global Config item, two env secrets | The file on `origin/main` is `docs/FEATURE_FLAGS.md` (upper case; CLAUDE.md links `feature_flags.md`, which resolves only on a case-insensitive disk) |
| New dependency | `@vercel/global-config` | Not in `package.json` today; no Global Config / Edge Config use anywhere in the repo |
| DB tables | None | The only DB touch is the audit row at bypass issuance |
| Providers / LLM | None | |

Existing source-scan guards that read `middleware.ts` and must keep passing: `lib/security/__tests__/middlewareDoesNotAuthEveryRequest.guard.test.ts`, `lib/payments/__tests__/tokenUrlsAreNotLeaked.guard.test.ts`, `lib/security/__tests__/publicPagesAreNeverCached.guard.test.ts`, `lib/__tests__/envConfigHardening.guard.test.ts` (G-5 no hardcoded project ref; G-8 no hardcoded host). Behavioural middleware tests: `app/__tests__/middleware.sessionCookie.test.ts`, `app/__tests__/middleware.appUrlWarning.test.ts`, `app/invite/__tests__/middleware.invite.test.ts`, `app/account-deleted/__tests__/middleware.accountDeleted.test.ts`.

**Deprecated patterns:** none touched.

---

## 3. Implementation approach

The middleware edit is kept small. Per SA change 1, the logic lives in **three** modules: one Edge-only gate module, the bypass cookie (shared with the Node route), and the customer-surface predicate (shared with the onboarding skip list). Each is unit-testable without a running server.

### 3.1 The gate module: `lib/maintenance/maintenanceGate.ts` (Edge only)

One module holds the switch reader, the two 503 responses, the path rules and the ordered gate. It imports `@vercel/global-config`, the `EdgeLogger` type, `bypassCookie` and `customerSurfacePaths`. Nothing is read at module scope: the only module-level values are constants and the HTML string. The Global Config client is created on **first call**, never at import, because a throw at import would be a site-wide outage.

```typescript
export async function maintenanceGate(request: NextRequest, log: EdgeLogger): Promise<NextResponse | null>
export function hasAppSessionCookie(cookies: Iterable<{ name: string; value: string }>): boolean
export const MAINTENANCE_ITEM = 'maintenance'
export const RETRY_AFTER_SECONDS = 1800
export const MAINTENANCE_READ_TIMEOUT_MS = 1500
export const MAINTENANCE_API_ERROR = 'AgentPilot is down for scheduled maintenance. Please try again shortly.'
export const MAINTENANCE_PAGE_HTML: string
```

**Switch reader (internal `isMaintenanceOn(log)`):**

- Reads `process.env.GLOBAL_CONFIG` literally (so the catalogue drift guard sees the read). Unset or blank: off, with **no SDK call**. Locally that is silent; on a Vercel deployment (`VERCEL` or `VERCEL_ENV` set) it logs **one error per isolate**, "maintenance switch not configured" (D-3, same once-per-isolate shape as `warnOnceIfAppAddressIsNotConfigured`). This is also what keeps every existing middleware test unchanged.
- Builds the client with `createClient(process.env.GLOBAL_CONFIG)`, memoised per isolate and keyed by the connection string, **not** the default-bound `get`: the SDK's default client falls back to `EDGE_CONFIG`, so only `GLOBAL_CONFIG` can ever turn maintenance on (D-8).
- `client.get('maintenance')` raced against a timer that **rejects** at 1,500 ms (D-5), so a hang takes the same catch as a throw. Returns `value === true`: only the boolean literal counts (R-1). No warning for a non-boolean value (D-6 rejected).
- **Fail open:** any throw (bad connection string, bad token, deleted store, network, timeout) returns off and logs at **error** with `{ err, maintenanceSwitch: 'unreadable' }` on every occurrence. The SDK's error messages do not echo the connection string; the record never carries it.

**Responses (R-4):**

- Page: status 503, body `MAINTENANCE_PAGE_HTML` (one module-level constant string), headers `Content-Type: text/html; charset=utf-8`, `Retry-After: 1800`, `Cache-Control: no-store`. No redirect, no rewrite.
- API: `NextResponse.json({ success: false, error: MAINTENANCE_API_ERROR }, { status: 503 })` with the same two headers. No extra fields.

The HTML page:

- `<!doctype html>`, `<html lang="en">`, `<meta charset="utf-8">`, viewport, `<meta name="robots" content="noindex">`, `<title>`.
- An English block, then a Hebrew block wrapped in `dir="rtl" lang="he"`.
- Inline `<style>` only. System font stack, no web fonts, no images, no external URL of any kind (also satisfies G-8: no scheme-qualified host in deployed code). Brand: the "AgentPilot" wordmark as text plus a CSS colour accent.
- **No `<script>`, no meta refresh.**
- One plain "Try again" link per language with `href=""`, which reloads the current URL. Nothing in the page is derived from the request, so there is no injection surface.
- Copy (draft, confirmed in the user diff review; no em dashes): EN heading "We'll be back soon", body "AgentPilot is down for scheduled maintenance. Your customers can still book and pay. Please try again shortly." HE heading "נחזור בקרוב", body "AgentPilot בתחזוקה מתוכננת. הלקוחות שלכם עדיין יכולים לקבוע תורים ולשלם. נסו שוב בעוד מעט."
- No backslash anywhere in the string (Tailwind scans `lib/`, and a CSS escape sequence has broken `next build` before).

**Path rules:**

- Exempt pages: `isCustomerSurfacePath` OR static and tool fetches (`/_next` prefix, `STATIC_FILE_EXTENSION_RE`, `/.well-known/` prefix) OR sign-in surfaces (`/auth` exact or `/auth/` prefix, `/reset-password` exact or `/reset-password/` prefix).
- Exempt API paths, exact match (one trailing slash ignored): `/api/auth/handoff`, `/api/auth/handoff/redeem`, `/api/admin/maintenance/bypass` (R-3).
- `hasAppSessionCookie`: true when any cookie **name** matches `^sb-.+-auth-token(\.\d+)?$` and its value is non-empty. Values are never decoded. The anchoring means the PKCE `-code-verifier` cookie does not count (D-2).

**Gate, order of work (R-3), cheapest first:**

1. `pathname` is `/api` or starts with `/api/`: an exact exempt API path returns `null`; no app session cookie returns `null` (crons, signed webhooks, anonymous customer calls; **no flag read**); otherwise a candidate of kind `api`.
2. Otherwise (a page): exempt page returns `null` (**no flag read**); otherwise a candidate of kind `page`.
3. Candidate: `await isMaintenanceOn(log)`; off returns `null`.
4. On: `await verifyBypassCookie(cookie, now)`; valid returns `null` (logged at debug only).
5. Else the page or API 503, and one `info` line `{ kind }` ("Maintenance gate answered 503"). Never sets, clears or refreshes an auth cookie (R-4).

### 3.2 The bypass cookie: `lib/maintenance/bypassCookie.ts`

Shared by the route (Node runtime) and the gate (Edge). Kept separate so the Node route never pulls `@vercel/global-config` into its bundle. Web Crypto only (`globalThis.crypto.subtle`, `btoa`/`atob`), available in both and in Jest's Node environment. No `Buffer`, no `node:crypto`, no logger, nothing at import.

| Item | Value |
|---|---|
| Name | `ap_maintenance_bypass` (`BYPASS_COOKIE_NAME`) |
| Value | `v1.<expiresAtEpochSeconds>.<signature>`; signature is HMAC-SHA256, base64url, no padding |
| Signed message | `ap_maintenance_bypass.v1.<expiresAtEpochSeconds>` (the cookie name is folded in as a domain separator) |
| Secret | `process.env.MAINTENANCE_BYPASS_SECRET`, read when called, never at import |
| Lifetime | 12 h: `BYPASS_TTL_SECONDS = 43200`; cookie `Max-Age=43200` |
| Flags | `HttpOnly`; `Secure` unless `NODE_ENV === 'development'`; `SameSite=Lax`; `Path=/`; **no `Domain`** |

Functions:

- `signBypassCookie(nowSeconds: number): Promise<{ value: string; expiresAt: number } | null>`: null when the secret is unusable.
- `verifyBypassCookie(value: string | undefined, nowSeconds: number): Promise<boolean>`: `crypto.subtle.verify` (constant-time), never a string compare. **Fail closed:** false on missing cookie, wrong version, wrong part count, non-integer expiry, expiry in the past, expiry more than TTL + 60 s ahead, bad base64url, bad signature, or unusable secret. Never throws.
- Secret usable = set and at least 32 characters (D-4).
- The imported `CryptoKey` is memoised per isolate, keyed by the secret, so a rotation takes effect without a cold start.

### 3.3 The shared predicate: `lib/routing/customerSurfacePaths.ts`

```typescript
export function isCustomerSurfacePath(pathname: string): boolean
export const STATIC_FILE_EXTENSION_RE: RegExp
```

Exactly R-3's customer list, with the match semantics the skip list uses today, so the onboarding check's behaviour does not change:

| Entry | Match |
|---|---|
| `/site` | prefix (as today: `startsWith('/site')`) |
| `/c/`, `/go/`, `/book/`, `/invoice/`, `/proposal/`, `/consent/` | prefix |
| `/book` | exact |
| `/invite` | exact, plus prefix `/invite/` |
| `/payments/success`, `/payments/cancelled`, `/account-deleted` | exact |

`STATIC_FILE_EXTENSION_RE` is the skip list's file-extension regex, moved here unchanged so both the skip list and the gate use one constant. `skipOnboardingCheck` calls both in place of its own lines (the explanatory comments move with the entries). `/invite` is in the predicate per R-3; in the onboarding path it changes nothing, because the `/invite` branch returns before the skip list.

### 3.4 `middleware.ts` changes

Exactly three edits, no other behaviour change:

1. **Remove** the `/onboarding-chat` early return from lines 121 to 125.
2. **Insert** immediately after the subdomain rewrite block (after line 164, before the `/invite` branch):
   ```typescript
   const maintenanceResponse = await maintenanceGate(request, requestLogger)
   if (maintenanceResponse) return maintenanceResponse
   ```
   with a comment citing R-3 and R-4.
3. **Re-insert** the `/onboarding-chat` early return directly after the gate, unchanged.
4. In `skipOnboardingCheck`, replace the customer-surface lines with `isCustomerSurfacePath(pathname) ||` and the extension regex with `STATIC_FILE_EXTENSION_RE.test(pathname) ||`. The `IMPORTANT: /v2, /admin, and / are NOT in the skip list` comment and the `carriesASecretInTheUrl` function and branch stay exactly as they are.
5. Header comment gains "0. Maintenance gate (owner app only)".

### 3.5 The bypass route: `app/api/admin/maintenance/bypass/route.ts`

Built to the `new-api-route` skill, Admin-only variant, with `app/api/admin/environment/route.ts` as the structural precedent.

```text
export const runtime = 'nodejs'; export const dynamic = 'force-dynamic'
GET(request):
  correlationId = header x-correlation-id or crypto.randomUUID()
  requestLogger = logger.child({ correlationId, route })
  gate = await requireAdmin(requestLogger)          // FIRST statement that does work
  if gate is a NextResponse: return it with Cache-Control: no-store
  QuerySchema = z.object({}).strict()               // Zod: the route takes no parameters
  invalid query: 400 { success:false, error:'This route takes no parameters.' }
  signed = await signBypassCookie(now)
  null (secret unusable): log error 'not configured', 503 { success:false, error:'Maintenance bypass is not configured on this deployment.' }
  await logAndFlush({ action: ADMIN_MAINTENANCE_BYPASS_ISSUED, entityType:'system', entityId:null,
                      userId, actorId:userId, severity:'info',
                      details:{ correlationId, expiresAt }, request }, requestLogger,
                    { reason:'maintenance bypass issued', continues:'the bypass is still issued' })
  response = NextResponse.redirect(new URL('/admin', request.url), 303)
  response.cookies.set(BYPASS_COOKIE_NAME, signed.value, { httpOnly, secure, sameSite:'lax', path:'/', maxAge:43200 })
  Cache-Control: no-store
  return response
  catch: log error, 500 with the development-only details guard
```

- Logs carry `userId` and `expiresAt`, never the cookie value, never the secret.
- Audit is awaited through `logAndFlush`, which never throws and is bounded to its 2 s budget. It satisfies both "non-blocking" (a failure can never fail the request) and WC-7 (an access grant must not respond before its row is written).
- Works with maintenance on or off. Exempted from the API gate by exact path (R-3).
- GET because R-2 specifies it, and the admin opens it by URL. A cross-site link can make a signed-in admin receive a cookie for themselves, which is harmless: it lifts only the gate for that admin's own browser.

### 3.6 Audit event

- `lib/audit/events.ts`: `ADMIN_MAINTENANCE_BYPASS_ISSUED` in the ADMIN / SYSTEM block, metadata `{ severity: 'info', complianceFlags: ['SOC2'], description: 'Admin took a maintenance-mode bypass cookie' }`.
- `lib/audit/eventAudience.ts`: `'shared'` (admin/system events are shared).
- The existing, unused `SYSTEM_MAINTENANCE_STARTED` / `SYSTEM_MAINTENANCE_ENDED` are **not** reused: the app never sees a flip (R-5, flips are recorded by Vercel's Activity Log). They are left untouched.

### 3.7 Env catalogue, `.env.example` and docs

`lib/admin/environment/catalogue.ts`, two `secret(...)` entries (no value is ever shown):

| Name | Group | Expected (prod, preview, local) | Role sentence (draft) |
|---|---|---|---|
| `GLOBAL_CONFIG` | `external` | R, R, O | Connection to this environment's Vercel Global Config store, which holds the maintenance switch; unset means maintenance mode can never be switched on here. |
| `MAINTENANCE_BYPASS_SECRET` | `tokens` | R, R, O | Signs the cookie that lets an admin past the maintenance page; unset or shorter than 32 characters means no bypass can be issued. |

Both get `docLink: FLAGS_DOC`. Both are read literally by app code, so neither needs a `consumedBy` marker.

`.env.example`: two commented lines naming the variables, no values.

`docs/FEATURE_FLAGS.md`: a new section "Global Config flag: maintenance mode (`maintenance`)": where it lives (one store per environment), only the boolean `true` means on (the string `"true"` is off), fail open, about 10 s to propagate, what is gated and what is not, the bypass route, and a link to the requirement and runbook. Two "Env secret (not a flag)" lines for the variables. A Change History row (version 1.23.0), following that doc's existing table.

`docs/SYSTEM_CONFIG_IMPLEMENTATION.md`: the "Future Enhancements" `maintenance_mode` line points to the requirement (requirement §11).

`docs/requirements/MAINTENANCE_MODE_REQUIREMENT.md`: record the MM-1 stage in §9 and Change History as it moves (standing rule: every slice stage is recorded in the main requirement).

### 3.8 Dependency

`@vercel/global-config` **pinned exactly at `1.5.1`** (no caret) in `dependencies`, plus the `package-lock.json` update. Signed off by SA under rule 7 (R-1). Facts checked on npm on 2026-12-04: latest is 1.5.1 (published 2026-08-06); Apache-2.0; from `vercel/storage`; describes itself as a drop-in replacement for `@vercel/edge-config`; one dependency, `@vercel/global-config-fs` 0.1.0, which ships an `edge-light` build for the Edge Runtime; peer dependencies `next` and `@opentelemetry/api` are both optional. An exact pin because the package is about four months old; a bump is a deliberate PR.

---

## 4. Departures and re-checks vs SA R-3 (for SA ruling)

R-3 was written against the older working-tree `middleware.ts`. Re-checked against `origin/main` at `bd9372b7`. Each item needs an SA yes or no; Dev implements the **proposed** column unless SA rules otherwise.

| # | R-3 / R-1 / R-2 says | What `origin/main` shows | Proposed | Needs SA? |
|---|---|---|---|---|
| **D-1** | The gate goes immediately after the subdomain rewrite; the `/onboarding-chat` early return moves below the gate. §11 cites it at "lines 80 to 83" | The `/onboarding-chat` return is at **lines 121 to 125**, and it sits **before** the subdomain rewrite (148 to 164), not after it. Between them now sit the app-address warning and the `correlationId` / `requestLogger` setup (105 to 119), and after the rewrite comes a new `/invite` branch (181 to 185) | Gate after the rewrite and **before** the `/invite` branch (`/invite` is in the customer list, so it passes the gate and its branch runs as today). The `/onboarding-chat` return moves to directly after the gate, which also puts it after the rewrite. The side effect R-3 accepted (a subdomain's `/onboarding-chat` is served as that business's site) therefore applies exactly as described. No test pins the old order: the only test using `/onboarding-chat` as a request path is `middleware.appUrlWarning.test.ts`, and it still passes because the gate is off without `GLOBAL_CONFIG` | Confirm placement before `/invite` |
| **D-2** | Match the session cookie generically, `sb-<anything>-auth-token` with an optional `.N`, and "must not reuse the project-specific cookie name hardcoded in the onboarding check" | That name is **no longer hardcoded**. PR 671 replaced it with `supabaseAuthStorageKey()`, derived per request from `NEXT_PUBLIC_SUPABASE_URL`; it returns null when that address is missing or invalid | **Keep the generic pattern**, as R-3 says. The reason has changed (there is no hardcoded name to avoid any more), but the generic match is still the safer choice for this gate: it needs no address to be valid (with the derived name, a null key would gate **no** API call at all, which is fail-open on owner writes during a window); it needs no decoding; and an over-match only ever blocks the caller themself. The pattern is anchored, so the PKCE `-code-verifier` cookie is not a session. Satisfies G-5 (no project ref in code) | Confirm generic over derived |
| **D-3** | "If the store cannot be read: fail OPEN... and the middleware logs an error". §7 adds: "no `GLOBAL_CONFIG`, or the read throws... logs an error". R-1 also says local dev and any environment without `GLOBAL_CONFIG` read as off | Taken literally, "unset logs an error" logs an error on **every gated request** on every developer machine and in every Jest run | Unset: off, **silent locally**; on a Vercel deployment (`VERCEL` or `VERCEL_ENV` set), **one error per isolate** ("maintenance switch not configured"). A read that throws: error on every occurrence. This keeps the §7 criterion testable without flooding local logs | Yes |
| **D-4** | `MAINTENANCE_BYPASS_SECRET`: "random, at least 32 bytes"; missing secret means no bypass | No rule for a set-but-short secret | A secret shorter than 32 characters is treated as missing: the route answers 503 "not configured" and middleware accepts no cookie. Precedent: `DELETION_RECEIPT_FINGERPRINT_KEY` | Yes (small addition) |
| **D-5** | Global Config reads take under a millisecond; no cache | A read that **hangs** (rather than throws) would hold every gated owner request, which is the opposite of fail open | Race the read against 1,500 ms; on timeout log an error and treat as off. One `Promise.race`, no cache | Yes (small addition) |
| ~~D-6~~ | (Removed: rejected by SA. No warn for a non-boolean item; "boolean `true`, not the string" is documented in `FEATURE_FLAGS.md` and goes into the MM-2 runbook) | | | |
| **D-7** | Dev extracts the customer-surface entries into one predicate | `lib/security/__tests__/middlewareDoesNotAuthEveryRequest.guard.test.ts` scans `middleware.ts` source for the literals `'/book/'`, `'/invoice/'`, `'/proposal/'`, `'/consent/'`, and for `pathname.match(` followed by the extension list. After extraction, `'/book/'` and `pathname.match(` leave `middleware.ts` (`'/invoice/'`, `'/proposal/'`, `'/consent/'` survive in `carriesASecretInTheUrl`) | Update that guard in the same PR. **As ruled by SA:** read `lib/routing/customerSurfacePaths.ts` as a **separate string** (never concatenated into `mw`, whose `not.toMatch(/createClient\(/)` must keep reading `middleware.ts` alone) for the `'/book/'`, `'/invoice/'`, `'/proposal/'`, `'/consent/'` and extension-list assertions; assert on `mw` that `skipOnboardingCheck` calls `isCustomerSurfacePath(` and uses `STATIC_FILE_EXTENSION_RE`. Every other assertion stays unchanged on `middleware.ts` alone (the `/.well-known/` one included, since that line stays in the skip list) | Ruled: accepted with the constraint |
| **D-8** | The SDK reads `GLOBAL_CONFIG` by default | The SDK's default client **falls back to `EDGE_CONFIG`** when `GLOBAL_CONFIG` is unset | Use `createClient(process.env.GLOBAL_CONFIG)` only; `EDGE_CONFIG` is never read and not catalogued | Informational |
| **D-9** | R-3 lists exempt pages | `origin/main`'s skip list still carries `/login`, `/signup`, `/about`, `/features`, `/pricing`, `/blog`, `/contact`, `/use-cases`, `/static` (no app pages exist for them now; marketing moved off the app) | Not added to the exempt list: deny by default, as R-3 rules. They currently 404 anyway | Informational |
| **D-10** | The two lists (skip list and gate) cannot drift | `components/PlatformChrome.tsx` has a **third** public-surface list (`isPublicSurfacePath`) for the client shell | Left alone in MM-1 (R-3 names two lists; merging a client-component list into an Edge predicate is a separate change). Listed as a follow-up | Informational |

R-1, R-2, R-4, R-5 and R-6 otherwise apply unchanged.

---

## 5. Files to create or modify

| File | Action | Reason |
|---|---|---|
| `lib/maintenance/maintenanceGate.ts` | create | Edge-only: Global Config reader (fail open, bounded read), EN/HE HTML and JSON 503s, path rules, `hasAppSessionCookie`, the ordered gate (R-1, R-3, R-4; D-2, D-3, D-5, D-8) |
| `lib/maintenance/bypassCookie.ts` | create | HMAC sign/verify with Web Crypto, constants; shared with the Node route (R-2; D-4) |
| `lib/routing/customerSurfacePaths.ts` | create | One predicate shared by `skipOnboardingCheck` and the gate, plus `STATIC_FILE_EXTENSION_RE` (R-3) |
| `middleware.ts` | modify | Insert gate, move `/onboarding-chat` return, use shared predicate and regex (§3.4) |
| `app/api/admin/maintenance/bypass/route.ts` | create | `requireAdmin` route issuing the cookie (R-2) |
| `lib/audit/events.ts` | modify | `ADMIN_MAINTENANCE_BYPASS_ISSUED` + metadata |
| `lib/audit/eventAudience.ts` | modify | Audience `shared` for the new event |
| `lib/admin/environment/catalogue.ts` | modify | `GLOBAL_CONFIG`, `MAINTENANCE_BYPASS_SECRET` |
| `.env.example` | modify | Two commented placeholders, no values |
| `package.json`, `package-lock.json` | modify | `@vercel/global-config` exactly `1.5.1` |
| `lib/security/__tests__/middlewareDoesNotAuthEveryRequest.guard.test.ts` | modify | Follow the extracted literals (D-7) |
| `lib/maintenance/__tests__/bypassCookie.test.ts` | create | Sign/verify unit tests |
| `lib/routing/__tests__/customerSurfacePaths.test.ts` | create | Shared predicate, incl. parity with today's skip list |
| `app/__tests__/middleware.maintenance.test.ts` | create | M-1 to M-10 through `middleware()` with the SDK mocked |
| `app/api/admin/maintenance/bypass/__tests__/route.test.ts` | create | Route integration tests |
| `docs/FEATURE_FLAGS.md` | modify | `maintenance` Global Config item, two env secrets, history row |
| `docs/SYSTEM_CONFIG_IMPLEMENTATION.md` | modify | Point `maintenance_mode` future item at the requirement |
| `docs/requirements/MAINTENANCE_MODE_REQUIREMENT.md` | modify | Record MM-1 stage (§9, Change History); fix §11 line reference |
| `docs/workplans/MAINTENANCE_MODE_MM1_WORKPLAN.md` | create | This workplan |

No migration. No repository (the only DB touch is the audit row, through `AuditTrailService`). `app/auth/callback/page.tsx` is **not** modified (§7).

---

## 6. Test plan

Jest, Node environment, **no network**: `tests/jest-no-network.ts` already refuses any non-loopback connection. The Global Config seam is mocked with `jest.mock('@vercel/global-config', () => ({ createClient: ... }))`, so the real SDK is never loaded in a test. Every test that sets `GLOBAL_CONFIG` or `MAINTENANCE_BYPASS_SECRET` restores the original values in `afterEach`, and the middleware suite deletes `GLOBAL_CONFIG` in `beforeEach` so a developer's own environment cannot leak in. Session cookies are built with the existing helper `tests/helpers/supabaseSessionCookie.ts`. The edge logger writes JSON lines through `console.*`, so tests spy on `console.error` and parse records, as `middleware.sessionCookie.test.ts` does.

Per SA change 2, four suites, about 30 table-driven cases (`it.each`).

### 6.1 `app/__tests__/middleware.maintenance.test.ts` (through the real `middleware()`, SDK mocked)

| # | Case (each a table) | Keeps |
|---|---|---|
| M-1 | Off (`false`) and unset `GLOBAL_CONFIG`, for `/business-os`, `/admin` and `/api/business-os/x` with a session: never 503; when unset, `createClient` is not called | Ships dark |
| M-2 | On, owner pages `/`, `/business-os`, `/admin`, `/onboarding-chat` (with a session, onboarding verdict not called), `/oauth/callback/google` and `/some-new-page`: 503 HTML. On the first row, the full contract: `content-type`, `retry-after: 1800`, `cache-control: no-store`, no `location`, **no `set-cookie`**, `lang="he"` + `dir="rtl"`, `noindex`, and no `<script`, `refresh`, `http` or backslash in the body | Deny by default, the moved return, the R-4 contract |
| M-3 | On, owner API with a session (unchunked, `.0`, and `/api/audit/log` POST): 503 JSON with exactly `{ success, error }` and the two headers | Owner writes blocked, and the §7 dependency |
| M-4 | On, **no app session**: a cron with Bearer, `/api/webhooks/stripe`, anonymous `/api/book/x`, and a PKCE-verifier-only cookie: passes, and `get` is not called | Crons and webhooks never gated |
| M-5 | On, customer surfaces with a session (the R-3 list, one row each) pass, and `get` is not called. `/invoice/1` keeps `referrer-policy` and the private `cache-control`. Lookalikes `/payments`, `/bookings`, `/invitation` and `/goal`: 503. Subdomain host `joe.lvh.me:3000` for `/` and `/onboarding-chat`: rewrite, never 503 | Customer surfaces up, prefix boundaries |
| M-6 | On, exemptions: `/auth/callback`, `/auth/handoff`, `/reset-password`, the three exact API paths, and the static paths pass. `/api/auth/handoff/other` and `/api/admin/maintenance/bypass/x` with a session: 503 | Sign-in stays up, exact-match only |
| M-7 | On, a valid bypass cookie passes for `/admin` and `/api/admin/users`. Forged, expired, other-secret and secret-unset-at-check: 503 | Bypass works and fails closed |
| M-8 | Read rejects, and read hangs past 1,500 ms (fake timers): served normally, one error record, no connection string in it | Fail open |
| M-9 | Item values `"true"`, `1` and `{}`: off. Only `EDGE_CONFIG` set: off. Unset on Vercel: one error per isolate (`jest.isolateModules`); unset locally: none | R-1 literal `true`, D-3, D-8 |
| M-10 | `hasAppSessionCookie` name table: `sb-a-auth-token`, `.0`, `.12` and `sb-a.b-auth-token` count. `-code-verifier`, `xsb-`, `sb--auth-token` and an empty value do not (direct `it.each` on the exported helper) | Session match neither under- nor over-matches |

### 6.2 `lib/maintenance/__tests__/bypassCookie.test.ts`

Round trip; expired by 1 s; expiry beyond TTL + 60 s; one tampered signature; another secret; missing or short secret (verify false, sign null); a short garbage list (wrong version, wrong part count, non-numeric expiry, bad base64url) that returns false and never throws.

### 6.3 `lib/routing/__tests__/customerSurfacePaths.test.ts` and the route suite

**`customerSurfacePaths.test.ts`:** the parity table with today's skip-list semantics, one row per entry plus each boundary (`/book` exact against `/book/` prefix, `/payments/success` exact, `/site` prefix), and the extension regex. It protects onboarding behaviour.

**`app/api/admin/maintenance/bypass/__tests__/route.test.ts`:** `requireAdmin` mocked at `@/lib/admin/requireAdminRoute`; `logAndFlush` mocked at `@/lib/audit/boundedAuditFlush` (resolving).

| # | Case | Expect |
|---|---|---|
| B-1 | Admin, secret set; second row with `NODE_ENV=development` | 303; `location` ends `/admin`; one `set-cookie` for `ap_maintenance_bypass` with `HttpOnly`, `SameSite=lax`, `Path=/`, `Max-Age=43200`, **no `Domain`**, and `Secure` except in development; the cookie verifies with `verifyBypassCookie`; `cache-control: no-store`; `logAndFlush` called once with `ADMIN_MAINTENANCE_BYPASS_ISSUED`, `entityType 'system'`, details without the cookie value |
| B-2/3 | `requireAdmin` returns 401, then 403 (one table) | Passed through; no `set-cookie`; no audit; signing not attempted |
| B-4 | Admin, query `?x=1` | 400; no `set-cookie` |
| B-5 | Admin, secret unset | 503 `not configured`; no `set-cookie`; one error log |

B-6 and B-8 are dropped (SA): `logAndFlush` never rejects by contract, and the CI admin-authz guard plus `admin-authz-surface.guard.test.ts` already enforce `requireAdmin` first.

### 6.3a Implementation notes (Dev, 2026-12-04)

Small differences from the plan text, for SA code review:

- **D-7 guard:** the `/.well-known/` assertion stays on `mw`, because that line stays in the skip list. The extension list and the four portal literals are asserted on the separate `customerSurfacePaths.ts` string. Two new assertions on `mw` check that the skip list calls `isCustomerSurfacePath(pathname)` and `STATIC_FILE_EXTENSION_RE.test(pathname)`. Nothing is concatenated.
- **M-6 static row:** `/_next/data/x.json` was replaced with `/_next/webpack-hmr`. Next normalises `/_next/data/<build>/<page>.json` to the page path before middleware runs, so the gate decides on the page itself, which is correct.
- **M-5 subdomain rows** set `NODE_ENV=development` for the duration of the test, as the invite suite does, because `publicSiteHost()` honours `lvh.me` only on a developer machine.
- **`eventAudience.test.ts`:** the pinned split moves from 82 to 83 shared and from 242 to 243 total, for the new event. This is the edit the test's own comment trail asks for.
- **The skip-list `/book` comment** was rewritten as it moved: it referred to the removed V2 rewrite.
- **Local build:** the worktree has no `.env.local`, so `next build` compiled and then failed at "Collecting page data" on unrelated routes that read Supabase, OpenAI and QStash variables at load. It passed (exit 0) with dummy, non-secret values for those variables. The middleware bundle contains the SDK's Edge build (`readFile cannot be called from the edge runtime`), and the bundle is 71.7 kB. The only "Node.js API in Edge Runtime" warnings come from `@supabase/*` through `lib/security/onboardingVerdict.ts`, which was already the case. None come from `@vercel/global-config`.

### 6.4 Existing suites to run unchanged

`app/__tests__/middleware.*.test.ts`, `app/invite/__tests__/middleware.invite.test.ts`, `app/account-deleted/__tests__/middleware.accountDeleted.test.ts`, `lib/security/__tests__/*.guard.test.ts`, `lib/payments/__tests__/tokenUrlsAreNotLeaked.guard.test.ts`, `lib/__tests__/envConfigHardening.guard.test.ts`, `lib/admin/__tests__/admin-authz-surface.guard.test.ts`, `lib/admin/environment/__tests__/*`, `lib/audit/__tests__/*`, then `npm run test:gate`, `npm run lint`, `npm run build` and a typecheck filtered to touched files (CLAUDE.md ship drill step 1; check the command did not die of OOM). `npm run test:bos-entitlements` is not required: nothing imports from `lib/business-os/entitlements/`.

### 6.5 Manual (QA, local)

There is no local Global Config store, and the full on/off flip against a real store is the MM-2 staging rehearsal. Per SA change 3 there is **no temporary source edit**. MM-1's manual check is two things on a local machine:

1. Write the exported `MAINTENANCE_PAGE_HTML` constant to a scratch file with a one-line `tsx` call and open it in a browser, to check the EN/HE rendering and the right-to-left Hebrew block.
2. With `MAINTENANCE_BYPASS_SECRET` set locally (32+ characters), open `/api/admin/maintenance/bypass` as a signed-in admin on the dev server, and check the 303 to `/admin` and the HttpOnly `ap_maintenance_bypass` cookie.

The gated `/admin` with a valid cookie is already proven by M-7.

---

## 7. The /auth/callback audit fetch (SA R-3 check)

**Finding: the callback already tolerates a 503. No code change.**

`app/auth/callback/page.tsx` on `origin/main` (lines 101 to 128) does:

```typescript
try {
  await fetch('/api/audit/log', { method: 'POST', ... });
} catch (auditError) {
  logger.error(...);
}
```

`fetch` **resolves** on an HTTP 503 (it rejects only on a network failure), and the response is never read: there is no `response.ok` check and no `.json()`. So the gated 503 JSON is ignored and the page goes on to `setStatus('redirecting')` and `router.push(...)` exactly as today. The push target (`/business-os` or `/onboarding-chat`) is gated: the App Router's RSC request gets the HTML 503, Next falls back to a full navigation, and the browser shows the maintenance page (R-4). There is no loop: the page has no script and no refresh.

Evidence in tests: M-7 proves `/api/audit/log` with a session gets 503 JSON; M-14 proves `/auth/callback` itself is not gated. The sign-in audit row for a login during a window is lost (it was refused by the gate); that is consistent with R-3 ("the audit route is not exempted") and is noted here for SA.

---

## 8. Environment changes

Follows the `env-change-protocol` skill. Named **by role only**: no store ids, connection strings, project ids or secret values appear in this document or in any tracked file. Vercel access is held by Barak and Offir only, so every write below is executed by **the user**; DevOps prepares the steps and runs the read-only probes. The steps are the same for each project; the records below say what was done where. Rewritten on 2026-12-13 for the two-project setup (it was first written for one project with a staging and a production target).

**Placement against the merge.** The code is dark without these variables (no `GLOBAL_CONFIG`: switch off; no secret: the bypass route answers 503 not configured), so nothing was needed before merge. A deployment reads the env vars it was **built with**, so every change below takes effect only after that project's next deploy.

### 8.1 Two projects, each with its own store and its own secret

| Environment | Vercel project | Store | `MAINTENANCE_BYPASS_SECRET` |
|---|---|---|---|
| Staging | `neuronforge`. Its Production environment serves `main` (staging); its Preview environment serves PR previews | Its own store, connected to **Production and Preview** | Its own value, on Production and Preview |
| Production | `agentspilot-prod`, a separate project | Its own store, connected to **Production only** | Its own value, on Production only |

No store, connection string or secret is shared between the two, so a staging flip can never reach production, and a staging pass is never valid on production. On staging, PR previews share the store and the secret, as SA accepted on 2026-12-04 (§SA Review Notes, Environment changes): a staging flip also takes previews' owner pages down, and each preview host needs its own pass.

### 8.2 SA rulings (2026-12-13)

| # | Ruling |
|---|---|
| SR-1 | Production is **never switched on before MM-2 has passed**: the notice emails, the runbook and the probe reviewed, the staging rehearsal recorded, and the probe run once on staging with `--expect=off` and once with `--expect=on`, both PASS, recorded in §8.4 |
| SR-2 | Production's store and secret are on the **Production** environment of `agentspilot-prod` only: not Preview, not Development |

### 8.3 The steps, per project

| Step | What | Undo | Probe (can fail) |
|---|---|---|---|
| 1. Store | Create a Global Config store for this project with one item, `maintenance`, set to the JSON boolean `false` | Delete the store (nothing reads it until step 2) | The dashboard shows exactly one item, `maintenance`, boolean `false` |
| 2. Connect | Connect the store to the project's environments in §8.1. This creates `GLOBAL_CONFIG` there | Disconnect, redeploy | After the redeploy (step 4): `/admin/environment` shows `GLOBAL_CONFIG` **Set**, and the runtime logs carry no "Maintenance switch not configured" or "unreadable" error after an owner page is opened |
| 3. Secret | A fresh random value of at least 32 bytes, generated locally, set as Sensitive on the environments in §8.1. Never pasted into chat, a ticket or a doc | Remove, redeploy (the bypass route then answers 503 not configured) | After the redeploy: an admin opening `/api/admin/maintenance/bypass` gets a 303 to `/admin` and the `ap_maintenance_bypass` cookie, and one `ADMIN_MAINTENANCE_BYPASS_ISSUED` audit row appears |
| 4. Redeploy and probe off | One redeploy covers steps 2 and 3. Then, from outside: the probe with `--expect=off` | Not applicable (read) | `RESULT: PASS`, together with the step 2 and 3 probes. `--expect=off` alone cannot fail on a deployment that has no `GLOBAL_CONFIG`, which is why steps 2 and 3 have their own probes |
| 5. Rehearsal | One on/off cycle with the window runbook ([MAINTENANCE_WINDOW_RUNBOOK.md](/docs/runbooks/MAINTENANCE_WINDOW_RUNBOOK.md)) | Switch off | The probe passes `--expect=on`, then `--expect=off` |

### 8.4 Record: staging (`neuronforge`)

| Step | Result | Date | By |
|---|---|---|---|
| 1. Store | ✅ Done; `maintenance` boolean `false` | 2026-12-13 | Barak |
| 2. Connect | ✅ Done; Production and Preview | 2026-12-13 | Barak |
| 3. Secret | ✅ Done; its own value, Production and Preview | 2026-12-13 | Barak |
| 4. Redeploy and probe off | ✅ Done | 2026-12-13 | Barak |
| 5. Rehearsal | ✅ **PASS**: switched on and off; the app answered as expected in both states | 2026-12-13 | Barak |

The rehearsal ran before the probe script existed, so SR-1 also asked for one probe run on staging in each state. Both ran against staging's main site on `main` at `cccd514e` (MM-2 merged) and passed, which meets SR-1.

| Probe run on staging | Result | Date | By |
|---|---|---|---|
| `--expect=off` | ✅ **PASS** (5 checks): MP-1 200, MP-2 404, MP-3 404, MP-4 200, MP-5 200 | 2026-12-13 | Claude (probe) |
| `--expect=on` | ✅ **PASS** (5 checks): MP-1 503 with Retry-After 1800, no-store and noindex (shown within 1 s); MP-2 503 JSON; MP-3 404 (not gated); MP-4 200; MP-5 200 | 2026-12-13 | Barak (switch on), Claude (probe) |

### 8.5 Record: production (`agentspilot-prod`)

| Step | Result | Date | By |
|---|---|---|---|
| 1. Store | ✅ Done; its own store, `maintenance` boolean `false` | 2026-12-13 | Barak |
| 2. Connect | ✅ Done; Production only (SR-2) | 2026-12-13 | Barak |
| 3. Secret | ✅ Done; its own value, Production only (SR-2) | 2026-12-13 | Barak |
| 4. Redeploy and probe off | ⬜ **Not run.** The production deployment that is live was built before steps 2 and 3, so it cannot read the switch or issue a pass. It takes effect at the next production deploy (the next release, or a same-commit redeploy) | — | — |
| 5. Rehearsal | ⬜ Parked by Barak until real users are onboarded (a Low ClickUp task). Never before MM-2 has passed (SR-1) | — | — |

Before the first production window, the runbook's section 2 confirms the deploy happened: a Production deployment created after 2026-12-13, both variables **Set** on `/admin/environment`, no "not configured" log, and the pass issued.

### 8.6 Parked

| Item | When |
|---|---|
| The production test (steps 4 and 5 above) | After real users are onboarded (Low ClickUp task) |
| The cross-secret probe: a pass taken on staging is refused on production, and the other way round, proving the two secrets differ | The first production window |

---

## 9. Logging compliance (console.* check)

Checked on `origin/main` for every `lib/`, `app/` or root file this plan touches:

| File | `console.*` calls | Note |
|---|---|---|
| `middleware.ts` | 0 | Uses `createEdgeLogger` |
| `lib/admin/environment/catalogue.ts` | 0 | |
| `lib/audit/events.ts` | 0 | |
| `lib/audit/eventAudience.ts` | 0 | |
| `lib/security/__tests__/middlewareDoesNotAuthEveryRequest.guard.test.ts` | 0 | |
| `app/auth/callback/page.tsx` (read, not modified) | 0 calls; 1 match is inside a comment | Uses `clientLogger` |
| `lib/logger/edge.ts` (imported, not modified) | 3 calls | The sanctioned Edge sink by design (its header explains why); not a finding |

No touched file needs converting. All new files use `createEdgeLogger` (Edge code) or `createLogger` (the route).

---

## 10. Risks

| Risk | Likelihood | Mitigation |
|---|---|---|
| `@vercel/global-config` does not bundle into the Edge middleware under Next 14.2 (young package, `fs` sub-dependency) | 🟡 | It ships an `edge-light` build; `npm run build` is ship-drill step 1 and runs before SA code review. Fallback for SA: `@vercel/edge-config` (the package it replaces, same API) |
| Extracting the skip-list entries changes onboarding behaviour for some path | 🟡 | Parity table test (§6.2) pins each entry's match semantics; existing middleware suites run unchanged |
| Source-scan guards fail after extraction | 🟢 | D-7 updates the one affected guard in the same PR; the others pin `carriesASecretInTheUrl`, which is untouched |
| A page someone forgets is gated during a window | 🟢 | Deny by default (R-3): it shows the maintenance page, it never leaks |
| Owner previewing their own public link gets 503 from its API calls | 🟢 | Accepted edge case in R-3 |
| A Global Config outage during a window lets owners back in | 🟢 | Accepted by R-1 (fail open); runbook probes catch it |
| Operator sets the string `"true"` | 🟡 | Documented in `FEATURE_FLAGS.md` and the MM-2 runbook; the runbook probe fails loudly (D-6 rejected) |
| A developer's local `GLOBAL_CONFIG` leaks into Jest | 🟢 | Suites delete it in `beforeEach`; the network guard refuses any real read |
| CSS escape in the HTML string breaks `next build` (Tailwind scans `lib/`) | 🟢 | No backslashes in the string; asserted in M-2 |
| Admin bypass cookie leaks | 🟢 | Lifts only the gate; every route still runs its own auth (R-2); rotate the secret to revoke |
| Staging store shared by PR previews | 🟢 | Settled: staging's store and secret are on Production and Preview of its own project, accepted by SA (§8.1) |

---

## 11. Effort

🟡 Medium, about **1.5 to 2 days** of Dev time (SA trim): three modules and the middleware edit; route, audit event, catalogue, docs; tests (about 30 cases across 4 suites). Plus SA review of the code, QA, and DevOps steps 1 to 4 (about 1 hour of the user's time on Vercel).

---

## 12. Task list

- ✅ 0. SA rules on D-1 to D-7 (§4); rulings recorded under SA Review Notes; SA changes 1 to 6 folded into §3, §4, §5, §6, §11, §12
- ✅ 1. Confirm branch (`feature/maintenance-mode`); recorded in the header
- ✅ 2. `@vercel/global-config` exactly `1.5.1` in `package.json` and the lock file (done before Dev started; verified installed at 1.5.1)
- ✅ 3. `lib/routing/customerSurfacePaths.ts` (+ `STATIC_FILE_EXTENSION_RE`) + parity tests
- ✅ 4. `lib/maintenance/bypassCookie.ts` + tests
- ✅ 5. `lib/maintenance/maintenanceGate.ts` (switch reader, responses, path rules, `hasAppSessionCookie`, gate)
- ✅ 6. `middleware.ts`: insert gate, move `/onboarding-chat` return, use shared predicate and regex
- ✅ 7. Update `middlewareDoesNotAuthEveryRequest.guard.test.ts` (D-7, separate strings)
- ✅ 8. `app/__tests__/middleware.maintenance.test.ts` (M-1 to M-10)
- ✅ 9. Audit event `ADMIN_MAINTENANCE_BYPASS_ISSUED` in `events.ts` + `eventAudience.ts`
- ✅ 10. `app/api/admin/maintenance/bypass/route.ts` + route tests (B-1 to B-5)
- ✅ 11. Catalogue entries + `.env.example` placeholders
- ✅ 12. `docs/FEATURE_FLAGS.md`, `docs/SYSTEM_CONFIG_IMPLEMENTATION.md`, requirement §9 / §11 / Change History
- ✅ 13. Run the new and affected suites, `npm run build` (middleware bundles `@vercel/global-config`, no Edge Runtime warning), filtered typecheck
- ✅ 14. Hand to SA for code review (via TL); merged as PR #734
- ✅ 15. Environment steps (§8), staging: steps 1 to 5 done, rehearsal PASS (2026-12-13)
- 🟡 16. Environment steps (§8), production: steps 1 to 3 done (2026-12-13); step 4 waits for the next production deploy; step 5 parked until users are onboarded

---

## SA Review Notes

**Reviewed by SA — 2026-12-04** (code read from `origin/main` at `bd9372b7`)
**Status:** ✅ Approved with changes. Dev may implement once the changes in "Must change before implementing" are folded into this plan. No second SA workplan pass is needed for them; SA checks them at code review.

Judged against Barak's direction: "as simple as possible, do not want to over engineer this process." The design is sound and follows R-1 to R-6. The plan is heavier than the feature needs: six new modules, about 90 test cases in eight suites, and a temporary source edit for the manual check. What protects customer surfaces, webhooks and crons, and what keeps the bypass safe, is kept below. The rest is cut or merged.

### Rulings on the departures (§4)

| # | Ruling | One line |
|---|---|---|
| D-1 | ✅ Accepted | Gate goes after the subdomain rewrite and before the `/invite` branch, and the `/onboarding-chat` return moves directly below the gate. This is R-3 applied to the current file: the warning and the `requestLogger` setup before the gate do no gating work, and `/invite` is exempt, so its branch runs as today. Requirement §11's "after the public-site rewrite **and skip list**" is stale (R-3 binds). Fix that phrase along with the line reference |
| D-2 | ✅ Accepted | Keep the generic anchored `sb-<1+ chars>-auth-token(\.\d+)?` name match with a non-empty value. It needs no address, no decoding and no import from `lib/supabaseAuthCookie.ts`, and an over-match only blocks the caller. (A null derived key happens only when nobody can sign in, so it is not a real leak. The generic match is still simpler, so it stays) |
| D-3 | ✅ Accepted | When unset: off. Silent locally. On Vercel (`VERCEL` or `VERCEL_ENV`), one error per isolate, using the same once-per-isolate shape as `warnOnceIfAppAddressIsNotConfigured`. A read that throws logs an error every time. This meets §7 without flooding dev or Jest |
| D-4 | ✅ Accepted | A secret under 32 characters counts as missing. It is one length check in the one place the key is imported, it has precedent (`DELETION_RECEIPT_FINGERPRINT_KEY`), and it stops a weak secret whose HMAC could be brute-forced offline from a single issued cookie. Test it with **one** case per side (route + verify), not a matrix |
| D-5 | ✅ Accepted, simplified | The flag is read on **every** owner request every day, not only during windows, so a hanging read would slow the owner app year-round. That failure mode is real, and a fix costs one `Promise.race`. Build it as a race that **rejects** at 1,500 ms, so the timeout takes the existing catch (same error log, same fail-open). No separate timeout log, no separate branch, and one test |
| D-6 | ❌ Rejected | The warning does not close the failure mode: maintenance is still off. The runbook already closes it ("probe until you see 503"; a 200 means the switch did not work). The warning would also repeat on every gated request. Document "boolean `true`, not the string" in `FEATURE_FLAGS.md` and in the MM-2 runbook instead. Drop M-23 and the `"true"`-warn unit case (keep `"true"` in the reads-as-off list) |
| D-7 | ✅ Accepted, with one constraint | Update `middlewareDoesNotAuthEveryRequest.guard.test.ts` in the same PR. **Do not concatenate the new files into `mw`**: the guard asserts `expect(mw).not.toMatch(/createClient\(/)`, and the switch reader calls `createClient(process.env.GLOBAL_CONFIG)`. Concatenating would fail the guard, or tempt a weakening edit. Read `lib/routing/customerSurfacePaths.ts` as a separate string for the `'/book/'`, `'/invoice/'`, `'/proposal/'`, `'/consent/'`, extension-list and `/.well-known/` assertions. Add the `isCustomerSurfacePath(` call and the `STATIC_FILE_EXTENSION_RE` use assertions on `mw`. Keep every other assertion, unchanged, on `middleware.ts` alone |
| D-8 | ✅ Noted, agreed | `createClient(process.env.GLOBAL_CONFIG)` only. `EDGE_CONFIG` is never read or catalogued |
| D-9 | ✅ Noted, agreed | Deny by default. The legacy marketing prefixes are not exempted |
| D-10 | ✅ Noted, agreed | `PlatformChrome`'s list stays out of MM-1. Record it as a follow-up in the requirement, not here |

### Must change before implementing

1. **Collapse the modules from six to three.** Merge `maintenanceSwitch.ts`, `maintenanceResponse.ts`, `maintenancePaths.ts` and `maintenanceGate.ts` into **one** Edge-only `lib/maintenance/maintenanceGate.ts`. It exports `maintenanceGate`, plus the constants the tests need (`MAINTENANCE_API_ERROR`, `RETRY_AFTER_SECONDS`). Keep `lib/maintenance/bypassCookie.ts` separate: the Node route imports it and must not pull `@vercel/global-config` into its bundle. Keep `lib/routing/customerSurfacePaths.ts` (the shared predicate R-3 requires), and put the exported `STATIC_FILE_EXTENSION_RE` there too, so the skip list has one import. Update §3, §5 and the task list to match.
2. **Cut the tests to four suites, about 30 cases**, table-driven (`it.each`). The test plan below replaces §6.1 to §6.3.
3. **Drop the temporary `isMaintenanceOn` edit from §6.5.** A source edit that "must never be committed" is a hazard. For the manual check, (1) write the exported HTML constant to a scratch file with a one-line `node`/`tsx` call and open it in a browser, to check the EN/HE rendering and RTL. (2) With `MAINTENANCE_BYPASS_SECRET` set locally, open the bypass route as an admin and check the 303 and the HttpOnly cookie. The gated `/admin` with a valid cookie is already proven by M-7 below.
4. **D-6 out** (see above).
5. **The D-7 constraint** (see above).
6. **Requirement §11**: correct both the line reference and the stale "and skip list" phrase (D-1).

### Trimmed test plan (replaces §6.1 to §6.3)

**`app/__tests__/middleware.maintenance.test.ts`**, through the real `middleware()`, SDK mocked:

| # | Case (each a table) | Keeps |
|---|---|---|
| M-1 | Off (`false`) and unset `GLOBAL_CONFIG`, for `/business-os`, `/admin` and `/api/business-os/x` with a session: never 503; when unset, `createClient` is not called | Ships dark (old M-1, M-2) |
| M-2 | On, owner pages `/`, `/business-os`, `/admin`, `/onboarding-chat` (with a session, onboarding verdict not called), `/oauth/callback/google` and `/some-new-page`: 503 HTML. On the first row, assert the full contract: `content-type`, `retry-after: 1800`, `cache-control: no-store`, no `location`, **no `set-cookie`**, `lang="he"` + `dir="rtl"`, `noindex`, and no `<script`, `refresh`, `http` or `\` in the body | Deny by default, the moved return, the R-4 contract (old M-3, M-4, M-5, M-24 and the response unit suite) |
| M-3 | On, owner API with a session (unchunked, `.0`, and `/api/audit/log` POST): 503 JSON with exactly `{ success, error }` and the two headers | Owner writes blocked, and the §7 dependency (old M-6, M-7) |
| M-4 | On, **no app session**: a cron with Bearer, `/api/webhooks/stripe`, anonymous `/api/book/x`, and a PKCE-verifier-only cookie: passes, and `get` is not called | Crons and webhooks never gated (old M-8, M-9, M-10) |
| M-5 | On, customer surfaces with a session (the R-3 list, one row each) pass, and `get` is not called. `/invoice/1` keeps `referrer-policy` and the private `cache-control`. Lookalikes `/payments`, `/bookings`, `/invitation` and `/goal`: 503. Subdomain host `joe.lvh.me:3000` for `/` and `/onboarding-chat`: rewrite, never 503 | Customer surfaces up, prefix boundaries (old M-11, M-12, M-13) |
| M-6 | On, exemptions: `/auth/callback`, `/auth/handoff`, `/reset-password`, the three exact API paths, and the static paths pass. `/api/auth/handoff/other` and `/api/admin/maintenance/bypass/x` with a session: 503 | Sign-in stays up, exact-match only (old M-14 to M-17) |
| M-7 | On, a valid bypass cookie passes for `/admin` and `/api/admin/users`. Forged, expired, other-secret and secret-unset-at-check: 503 | Bypass works and fails closed (old M-18 to M-20) |
| M-8 | Read rejects, and read hangs past 1,500 ms (fake timers): served normally, one error record, no connection string in it | Fail open (old M-21, M-22) |
| M-9 | Item values `"true"`, `1` and `{}`: off. Only `EDGE_CONFIG` set: off. Unset on Vercel: one error per isolate (`jest.isolateModules`); unset locally: none | R-1 literal-`true`, D-3, D-8 (replaces the switch unit suite) |
| M-10 | `hasAppSessionCookie` name table: `sb-a-auth-token`, `.0`, `.12` and `sb-a.b-auth-token` count. `-code-verifier`, `xsb-`, `sb--auth-token` and an empty value do not. (A direct `it.each` on the exported helper is fine) | Session match neither under- nor over-matches (replaces the paths unit suite) |

**`lib/maintenance/__tests__/bypassCookie.test.ts`**: round trip; expired by 1 s; expiry beyond TTL + 60 s; one tampered signature; another secret; missing or short secret (verify false, sign null); a short garbage list (wrong version, wrong part count, non-numeric expiry, bad base64url) that returns false and never throws.

**`lib/routing/__tests__/customerSurfacePaths.test.ts`**: the parity table with today's skip-list semantics, one row per entry plus each boundary (`/book` exact against `/book/` prefix, `/payments/success` exact, `/site` prefix). Unchanged from §6.2; it protects onboarding behaviour.

**`app/api/admin/maintenance/bypass/__tests__/route.test.ts`**: B-1 (keep as written); B-2 and B-3 as one table (401/403 passed through, with no cookie, no audit and no signing); B-4 (keep, since the precedent route uses the strict empty query); B-5 as one case (secret unset; a short secret is covered in the cookie suite); B-7 folded into B-1 as a second row. Drop B-6: `logAndFlush` never rejects by contract, so the test proves the mock. Drop B-8: the CI admin-authz guard and `admin-authz-surface.guard.test.ts` already enforce `requireAdmin` first.

Effort drops to about **1.5 to 2 days**. §11 should say so.

### Standards check

| Check | Result |
|---|---|
| Repository pattern | ✅ No DB access except the audit row through `logAndFlush`/`AuditTrailService` |
| Zod | ✅ Strict empty query, as in the `app/api/admin/environment/route.ts` precedent. Middleware reads no body |
| Pino + correlationId | ✅ The route uses `createLogger` + `child({ correlationId, route })`. The middleware gate uses the existing Edge `requestLogger` (Pino cannot load at the Edge), and no `console.*` is added |
| Non-blocking audit | ✅ `logAndFlush` never throws and is bounded. Awaited for WC-7 per the `new-api-route` audit-flush rule. Severity `info` is valid. Audience `'shared'` matches the other `ADMIN_*` events |
| `requireAdmin` first | ✅ Only the correlation id and logger come before it, as in the precedent route |
| Error format | ✅ `{ success: false, error }`, with `details` only behind the development guard on the 500 path. The 503 maintenance JSON has no extra fields (R-4) |
| Hardcoded model names | ✅ N/A, no LLM |
| Secrets | ✅ The cookie value, the secret and the connection string are never logged. The cookie has no `Domain` |
| Rule 7 / new dependency | ✅ `@vercel/global-config` `1.5.1`, exact pin, signed off in R-1. Facts re-checked on npm today: latest is 1.5.1, the only dependency is `@vercel/global-config-fs` 0.1.0, and `next` and `@opentelemetry/api` are peers |

### Edge-runtime safety of the middleware imports

- `bypassCookie.ts` and `customerSurfacePaths.ts`: Web Crypto and string work only. Nothing at import, and no `Buffer` or `node:*`. ✅
- `maintenanceGate.ts`: imports `@vercel/global-config`, `lib/logger/edge`, `bypassCookie` and `customerSurfacePaths`. The SDK's export map has a `next-js` condition and the fs sub-package claims an `edge-light` build. **Unproven until `npm run build` bundles the middleware.** Dev must run the build **before** handing over for code review and confirm there is no "Node.js module in Edge Runtime" warning for `fs`. Nothing may be read at module scope: the client is memoised on first call, never at import, because a throw at import is a site-wide outage (the same rule as the session key).
- **Fallback is not pre-approved.** If the build fails, return to SA. Do not switch to `@vercel/edge-config` silently: it is a different package, and whether a Global Config connection string is valid for it has not been checked.

### Environment changes (§8)

- Tiers, one change per step, before-states, undo and the public-repo rule: ✅. Placement after merge: ✅. The code is dark without both variables.
- Step 2(b) is an absence-of-error probe. It is acceptable only because D-3 makes the unset case **emit** an error, so the probe can fail. It must be read for the exact new staging deployment, after at least one gated request. Steps 2 and 3 may share **one** redeploy, with both probes run after it.
- **Open point, PR previews sharing the staging store: acceptable, and it does not change the plan.** Connect the store to whichever Vercel environment serves `main`. If that is Preview, **do not** branch-scope `GLOBAL_CONFIG` to `main`. PR previews are internal. Sharing the switch means a staging flip (rare, at night, a rehearsal) also gates previews' owner pages. That is harmless, and arguably the correct rehearsal behaviour. Branch-scoping would add a Vercel step, and every preview would then log D-3's "not configured" error once per isolate. `MAINTENANCE_BYPASS_SECRET` follows the same scope. Each preview host needs its own bypass visit, since the cookie is host-only; that is expected. **For DO to confirm from Vercel (not settleable from the repo):** which Vercel environment serves `main` today (Preview, or Production while no `production` branch exists). If it is Vercel **Production**, then step 5's "production" means a different target later, and the catalogue's prod/preview expectations still hold. DO records the mapping in §8 before step 1.

### Doc note (no edit)

CLAUDE.md links `feature_flags.md` (in the Feature Flags section and the Key Documentation table), but the file on `main` is `docs/FEATURE_FLAGS.md`. It resolves only on a case-insensitive disk. Requirement §4 and §11 carry the same lower-case link. The workplan's use of `FEATURE_FLAGS.md` is correct. The CLAUDE.md fix is left to TL and is not part of MM-1.

### Approval
[x] Workplan approved with the changes above. Proceed to implementation after Dev folds items 1 to 6 into §3, §5, §6, §11 and §12.

### SA Code Review (MM-1)

**Code Review by SA — 2026-12-04** (worktree `neuronforge-maintenance-mode`, branch `feature/maintenance-mode`, base `origin/main` `0f585b30`, uncommitted diff plus untracked files)
**Status:** ✅ Code Approved. No blocking finding. The Low items below are optional and may ship as is.

**Integrity of this section.** The SA workplan review above was compared line by line with the copy in the main checkout (written before the truncation incident). It is identical: the verdict "Approved with changes", the D-1 to D-10 rulings, the trimmed test plan and the six must-change items are intact.

**Must-change items 1 to 6:** all done. Three modules (`maintenanceGate.ts`, `bypassCookie.ts`, `customerSurfacePaths.ts`); four suites, table-driven; no temporary source edit in §6.5; no D-6 warning (`"true"` sits in M-9's reads-as-off list); the D-7 guard reads `customerSurfacePaths.ts` as a separate string and `mw` still carries `not.toMatch(/createClient\(/)`; requirement §11 is corrected.

#### Rulings on the Dev's departures (§6.3a)

| Departure | Ruling | Why |
|---|---|---|
| `/.well-known/` assertion stays on `mw` | ✅ Accepted | Correct. That line stays in the skip list and is not in `customerSurfacePaths.ts`. Listing `/.well-known/` among the separate-string assertions in the D-7 ruling was an SA slip |
| M-6 uses `/_next/webpack-hmr`, not `/_next/data` | ✅ Accepted | Next gives middleware the page path for data requests, so the gate correctly decides on the page. The `/_next` prefix exemption is still exercised |
| M-5 subdomain rows set `NODE_ENV=development` | ✅ Accepted | `publicSiteHost()` honours `lvh.me` only in development. Restored in `finally`, the same as the invite suite |
| No audit row when the secret is missing | ✅ Accepted | R-2 audits **issuance**. Nothing is issued on that path, and the error log records the refusal. This also avoids an audit write for a misconfiguration |
| `/book` comment rewritten | ✅ Accepted | The old text described the `/v2/book` rewrite, which is gone from `origin/main`'s middleware |

#### Focus areas

| # | Area | Result |
|---|---|---|
| 1 | What is gated | ✅ The subdomain rewrite returns before the gate (`middleware.ts:172`), so business sites are never gated (M-5). Customer surfaces pass with a session and **no read** (M-5). Pages are denied by default (M-2, plus lookalikes `/payments`, `/bookings`, `/invitation`, `/goal` in M-5). API: exact three exemptions; no session means no gate and no read (M-4: Bearer cron, Stripe webhook, anonymous `/api/book`, PKCE-only cookie). Owner API with a session, chunked included, gets 503 JSON (M-3). `/onboarding-chat` moved below the gate (M-2 row). The matcher still includes `/api`. Checked against `app/`: the only top-level page folders not gated are the R-3 list plus `auth` and `reset-password` |
| 2 | Bypass cookie | ✅ HMAC-SHA256 through `crypto.subtle.verify` (constant-time, no string compare). Strict shape: version, 1 to 12 digit expiry, 43-char base64url signature. Expiry in the past refused; expiry beyond TTL + 60 s refused. Secret under 32 characters counts as missing on both sides. The signed message folds in the cookie name and version. Cookie: `HttpOnly`, `Secure` outside development, `SameSite=Lax`, `Path=/`, `Max-Age=43200`, no `Domain` (B-1 asserts each). Middleware reads no database. `verifyBypassCookie` never throws |
| 3 | Fail open, race, lazy client | ✅ `Promise.race` against a timer that **rejects** at 1,500 ms, cleared in `finally`. Timeout and throw take the same catch and the same error log, then off (M-8, both rows). `createClient` is called on the first read only, memoised by connection string. Never at import. The SDK's own default client is lazy too (`init()` on first `get`), so importing it reads nothing. Ungated requests return before `isMaintenanceOn`. `EDGE_CONFIG` is never read (M-9). SDK error messages do not echo the connection string or token (read in `dist/index.js`) |
| 4 | Edge safety | ✅ `bypassCookie.ts` and `customerSurfacePaths.ts` use Web Crypto, `btoa`/`atob` and strings only. `maintenanceGate.ts` imports the SDK, `next/server`, a type-only logger import and the two modules. Next 14.2 does not apply the SDK's `next-js` export condition, so the bundle takes `dist/index.js`, not the `next-js` build that imports `cacheLife` from `next/cache` (which Next 14 lacks). Confirmed: `.next/server/middleware.js` contains no `cacheLife`. Its fs sub-package resolves to the `edge-light` build. Note: the Dev's build ran at 17:42, but `bypassCookie.ts` was edited at 17:54. Re-reading the final file finds no Edge hazard, and the ship drill's build covers it before merge |
| 5 | CLAUDE.md standards | ✅ `requireAdmin` is the first statement that does work (correlation id and logger only above it, as in the precedent). Zod strict empty query (400). Pino `createLogger` + `child({ correlationId, route })`. Audit through `logAndFlush`, awaited (WC-7), bounded, never throws. Error format correct; `details` only behind the development guard. `no-store` on every response. No `console.*` in any new or touched non-test file (the gate uses the Edge `requestLogger`). No secret, connection string or cookie value is logged (B-1 and M-8 assert it). `.env.example` carries empty placeholders only |
| 6 | Simplicity | ✅ Proportionate. Three modules, one `Promise.race`, no cache beyond two per-isolate memos. Minor over-building is listed under Low and does not block |

#### Code Review Comments

1. `lib/routing/customerSurfacePaths.ts:35`: `startsWith('/site')` has no trailing slash, so in the gate it also exempts any future page such as `/sites` or `/site-settings`. This weakens deny-by-default for that one prefix. It is the skip list's existing behaviour, R-3 names `/site` verbatim, and the parity test pins it, so it is **not** changed in MM-1. Follow-up candidate: `/site` exact or `/site/` prefix, in both lists together. Priority: Low
2. `lib/maintenance/bypassCookie.ts:62-72`: `keyFor` memoises the `importKey` **promise**, so a rejected import would stay cached for the isolate until the secret changes. Fail-closed (no bypass), and `importKey` with a non-empty raw HMAC key does not reject in practice. No action needed. Priority: Low
3. `lib/maintenance/maintenanceGate.ts:44,47`: `MAINTENANCE_ITEM` and `RETRY_AFTER_SECONDS` are exported but imported nowhere (the tests use the literals `'maintenance'` and `'1800'`). Either drop `export` or use them in the tests. `MAINTENANCE_PAGE_HTML` and the other exports are used. Priority: Low
4. `lib/maintenance/maintenanceGate.ts:145-146`: the trailing-slash normalisation in `isExemptApiPath` is more than R-3 asked for ("exact paths only"). It is harmless and still exact up to one slash. Optional removal. Priority: Low

#### Verification run by SA

| Check | Result |
|---|---|
| The 4 new suites (`middleware.maintenance`, `bypassCookie`, `customerSurfacePaths`, bypass `route`) | **4 passed, 122 tests passed**, 6.3 s. No network |
| Affected existing suites (§6.4 list: `app/__tests__/middleware.*`, invite, account-deleted, `lib/security/__tests__/*`, `tokenUrlsAreNotLeaked`, `envConfigHardening`, `admin-authz-surface`, `lib/admin/environment/__tests__/*`, `lib/audit/__tests__/*`) | 37 of 38 suites pass, 966 of 969 tests. The only failure is `publicEndpointsAreThrottled.guard.test.ts` (3 routes), which is pre-existing (next row) |
| `publicEndpointsAreThrottled.guard.test.ts` on clean `origin/main` `0f585b30` (extracted with `git archive` to a scratch directory, run with this worktree's Jest) | **Same 3 failures**: `book/manage/[token]/calendar`, `public/consent-copy`, `public/invoice/[id]/pay`. Not caused by MM-1. Cause: the guard's `UNGATED` keys use `/`, and `path.relative` returns `\` on Windows, so on a Windows checkout the named-open routes never match. CI on Linux is unaffected |
| ESLint on the touched source and test files | 0 errors. One warning, `lib/audit/events.ts:2079`, is pre-existing and outside the diff |
| Typecheck (`tsc --noEmit -p tsconfig.json`, whole project, run after the 17:54 edit) | Completed without OOM; the semantic pass ran (1,404 TS2xxx errors repo-wide, all pre-existing). **0 errors in any touched or new file** |

### Code Approved for QA: Yes

---

## QA Testing Report

**QA — 2026-12-04** (worktree `neuronforge-maintenance-mode`, branch `feature/maintenance-mode`, base `origin/main` `0f585b30`, uncommitted)
**Test mode:** full
**Strategy used:** A + B (the 4 new Jest suites and the §6.4 affected suites), C (a fresh `next build`, then `next start` on that build with a **loopback mock Global Config store**, so the real SDK runs inside the real Edge middleware bundle, ON and OFF, with no source edit and no real store), D (the maintenance page rendered in headless Chrome)
**Focus:** all (api, ui, security)
**Skipped:** the signed-in-admin bypass round trip on a dev server (it needs a real Supabase session and an `admin_users` row; covered by B-1 here, and by MM-2 on staging). Every criterion that needs a real Global Config store, real data or a real Stripe event is listed under "Left for staging" below.
**Input source:** TL prompt (SA-trimmed §6.5 plus the requirement §7 mapping)

### Build (ship drill step 1)

| Check | Result |
|---|---|
| Fresh `npm run build`, dummy non-secret env values on the command line only (none written to a file) | ✅ **exit 0**. `BUILD_ID` 18:09:34 and `.next/server/middleware.js` 18:08:23 are both after the 17:54 `bypassCookie.ts` edit, and the bundle contains that file's final strict regexes (`[0-9]{1,12}`, `[A-Za-z0-9_-]{43}`) |
| Edge Runtime warnings | Exactly **2**, both the known `@supabase/realtime-js` / `@supabase/supabase-js` ones via `lib/security/onboardingVerdict.ts`. **None** from `@vercel/global-config` or `lib/maintenance/*` |
| Middleware bundle | 71.7 kB. It contains the SDK's Edge build (`readFile cannot be called from the edge runtime`) and no `cacheLife` |
| next/font flake | Did not occur; no retry needed |
| ESLint, touched files | 0 errors. 1 pre-existing warning, `lib/audit/events.ts:2079`, outside the diff |

### Test suites

| Suite set | Result |
|---|---|
| 4 new suites (`middleware.maintenance`, `bypassCookie`, `customerSurfacePaths`, bypass `route`) | ✅ **4/4 suites, 122/122 tests**, 7.4 s |
| §6.4 affected list (`app/__tests__/middleware.*`, invite, account-deleted, `lib/security/__tests__/*.guard`, `tokenUrlsAreNotLeaked`, `envConfigHardening`, `admin-authz-surface`, `lib/admin/environment/__tests__`, `lib/audit/__tests__`) | 30 of 31 suites pass; 782 of 785 tests |
| All of `lib/security/__tests__` (to match SA's wider run) | 7 of 8 suites pass; 221 of 224 tests |
| The one failure: `publicEndpointsAreThrottled.guard.test.ts` | **Same 3 routes as SA's clean-`origin/main` run, no new ones:** `app\api\book\manage\[token]\calendar`, `app\api\public\consent-copy`, `app\api\public\invoice\[id]\pay`. Pre-existing Windows path-separator issue; not MM-1 |

### Manual checks (§6.5, as SA trimmed them, plus local probes)

**1. The page constant.** `MAINTENANCE_PAGE_HTML` was written to a scratch file with one `tsx` call and rendered in headless Chrome at 900 px, 375 px and 320 px.
- ✅ The EN block is left to right. The HE block is `dir="rtl" lang="he"`, right-aligned, and the Latin "AgentPilot" sits correctly inside the RTL run. Both "Try again" links are `href=""`.
- ✅ The page has `noindex`, no `<script`, no `refresh`, no `http`, no backslash, no em dash, and no external asset (`<link>`, `<img>`, `url(`, `@import`, `src=`).
- ✅ It fits and wraps at 375 px and at 320 px. An earlier 375 px window shot looked clipped. That was headless Chrome's minimum window width, not the page, and an iframe at true width confirms it.
- ✅ The 503 body served live by the built middleware is **byte-identical** to the constant (`cmp`).

**2. Bypass route and gate, local production server.** Setup: `next start` on the fresh build, with `MAINTENANCE_BYPASS_SECRET` a 44-character test value set in the process environment only. `GLOBAL_CONFIG` was an "external" connection string pointing at a loopback mock store on `127.0.0.1`, which the real SDK fetches at `/item/maintenance?version=1`. The mock counted reads, so "no flag read" could be proven.

| Probe (real middleware bundle, real SDK) | Result |
|---|---|
| OFF (`false`): `/business-os`, `/admin`, `/` signed out | 200 |
| ON: `/`, `/business-os`, `/v2`, `/admin`, `/onboarding-chat`, `/oauth/callback/google`, `/some-new-page`, `/test-business-os`, `/payments`, `/website-preview`, signed out; an RSC prefetch; HEAD `/admin` | All **503**, `Retry-After: 1800`, `Cache-Control: no-store`, `text/html; charset=utf-8`, no `Location`, **no `Set-Cookie`** |
| ON, with a session: `/book`, `/book/qa`, `/go/qa`, `/invoice/qa-1`, `/proposal/qa`, `/consent/qa`, `/c/qa`, `/site/qa`, `/invite`, `/payments/success`, `/payments/cancelled`, `/account-deleted`, `/auth/callback`, `/auth/handoff`, `/reset-password`, a `.png`, `/.well-known/...json` | None 503 (200, 302, 404 or 500 from each page's own handling against dummy data). **0 store reads** across all 17 |
| ON, no session: cron with Bearer, real `/api/stripe/webhook` POST, real `/api/webhooks/resend`, real `/api/cron/abandoned-bookings`, anonymous `/api/book/x`, a PKCE-verifier-only cookie, an empty session value | None 503; each reached its own route (Stripe answered "Invalid signature" from its handler). **0 store reads** |
| ON, with a session: `/api/business-os/x` (plain and `.0` chunk), POST `/api/audit/log` | **503** JSON, exactly `{"success":false,"error":"AgentPilot is down for scheduled maintenance. Please try again shortly."}`, `Retry-After: 1800`, `no-store`, no `Set-Cookie` |
| ON, with a session: `/api/auth/handoff`, `/api/auth/handoff/redeem`, `/api/admin/maintenance/bypass` | Not gated (405, 400 and 401 from the routes themselves) |
| ON, with a session: `/api/auth/handoff/other`, `/api/admin/maintenance/bypass/x` | 503 (the exemptions are exact) |
| `/api/admin/maintenance/bypass`, no session, switch ON | 401 `{"success":false,"error":"Unauthorized"}`, `Cache-Control: no-store`, no `Set-Cookie` |
| Bypass cookie signed with the test secret: `/admin`; owner API with a session | Passes (200; 404 for the made-up API path) |
| Forged signature, expired (13 h old), signed with another secret, garbage `v1.99999999999.xyz`, a session with no cookie | All **503** (fail closed) |
| `signBypassCookie` with a 31-character secret | `null` (D-4) |
| Store returns `"true"`, `1`, `{}` | Off (200) |
| Store answers 500, or 401 | Served normally (fail open); one `maintenanceSwitch: 'unreadable'` error each |
| Store hangs | Served normally in 1.75 to 2.0 s (the 1,500 ms race); one "read timed out after 1500 ms" error |
| Flip OFF, ON, OFF on the same running server | 200, 503, 200. Each flip took effect on the next request, with no restart |
| Server restarted with `GLOBAL_CONFIG` unset and `VERCEL_ENV=preview` | Dark (200/200/200/404 on 4 gated requests, with a session), 0 store reads, **exactly 1** `not_configured` error (D-3) |
| Logs searched for the store token, the connection string's host and port, the bypass secret and the cookie signature | **0 hits** |

### Test Coverage (requirement §7)

| Acceptance criterion | Tested? | Result | Proven by (happy / failure path) | Left for staging (MM-2) or DevOps |
|---|---|---|---|---|
| ON: signed-out owner path is 503 + `Retry-After`; OFF: the same request is 200 | ✅ | Pass | M-1, M-2; local probe through the built bundle (ON 503 on 10 paths, OFF 200, flip both ways) | Propagation from a real Global Config store (MM-2 runbook steps 2, 3 and 6) |
| ON: a public booking page, a `/go/` link and an invoice page return 200 | ✅ | Pass (gate level) | M-5 (with a session, no read; the lookalikes are 503); local: none gated, 0 reads | A **200** needs real data. Locally `/go/` was a 302 and `/invoice` a 404 from the pages' own handling against dummy Supabase. MM-2 |
| ON: a Stripe test webhook is processed normally | ✅ | Pass (gate level) | M-4; local: the real `/api/stripe/webhook` reached its handler (signature check), 0 reads | Processing a properly **signed** test event: MM-2 |
| ON: an admin gets in through the bypass; a non-admin with an otherwise identical session gets 503 | ✅ | Pass | B-1 (cookie issued to an admin), B-2/3 (401/403, no cookie), M-7; local: a valid cookie passes, and forged, expired, other-secret, garbage and no-cookie (session only) are all 503; the route gives 401 without a session | A real admin signing in and fetching the cookie needs `MAINTENANCE_BYPASS_SECRET` on staging (§8 step 3) and a real `admin_users` row. MM-2 |
| ON: `/api/auth/handoff` lands on the maintenance page with no redirect loop | ✅ | Pass (by parts) | M-6, M-2 (`/onboarding-chat` row); local: the mint and redeem routes are not gated, `/auth/handoff` is 200, `/onboarding-chat` is 503 with no `Location`, and the page has no script and no refresh | The full marketing-site sign-in round trip: MM-2 |
| The page renders in English and Hebrew (RTL) and makes no database call | ✅ | Pass | Screenshots (3 widths); the static constant is returned by middleware before any Supabase code; the live body is byte-identical | — |
| Switching on or off signs nobody out | ✅ | Pass (mechanism) | M-2 (no `Set-Cookie`); local: 0 `Set-Cookie` on every 503 and on every probe, across flips | A real session surviving an on/off cycle: MM-2 |
| The runbook (§6) is rehearsed once on staging before its first production use | ⚠️ | Not testable in MM-1 | — | **MM-2 only** |
| *(SA)* ON: an owner API call with a session is 503 JSON + `Retry-After`; a cron and a public API call without a session are served | ✅ | Pass | M-3, M-4; local, as above (exact body; 0 reads on no-session calls) | — |
| *(SA)* An unreadable switch (no `GLOBAL_CONFIG`, or a throw) serves normally and logs an error | ✅ | Pass | M-8, M-9; local with the real SDK: 500, 401, hang, and unset on Vercel (one error per isolate); no secret in any record | The staging "not configured" error probe (§8 step 2(b)), DevOps |

### Issues Found

#### Bugs (must fix before commit)
None.

#### Performance Issues (should fix)
None. A gated request made one loopback read of about 1 ms. Customer, webhook, cron and no-session API traffic made **zero** reads (counted at the mock store). The hang case costs at most 1.5 s, by design (D-5).

#### Edge Cases (nice to fix)
1. **Non-canonical base64url signatures verify.** File: `lib/maintenance/bypassCookie.ts:303` (`SIGNATURE_RE`) and `:341-347` (`fromBase64Url`). Severity: Low.
   - Cause: the 43rd character of the signature carries 2 unused bits, and `atob` ignores them.
   - Repro: take a valid cookie and replace its last character with any of the 3 others that share its top 4 bits (for example `g`, `h`, `i`, `j`). All 4 verify (checked with `tsx` and the test secret).
   - Impact: **none on security.** It needs an already-valid signature, so it creates no new capability.
   - Optional fix: require the last character to be one of `[AEIMQUYcgkosw048]`, or re-encode the signature and compare. Not blocking.
2. **Observation for MM-2 (not a defect):** the SDK's `fetchWithCachedResponse` can return a previously cached body on a 5xx. Locally, a 500 threw, because the mock sends no ETag, so the gate failed open. Against the real store, a blip just after a cached `true` might hold the gate **on** instead of failing open. The runbook's probes would show it either way. Worth watching in the MM-2 rehearsal; no code change proposed.
3. SA's four Low items (the `/site` prefix boundary, the cached rejected `importKey`, two unused exports, trailing-slash normalisation) are unchanged and remain optional. Nothing new was found in those areas.

### Test Outputs / Logs

```text
Build:   ⚠ Compiled with warnings (2 × @supabase/* via lib/security/onboardingVerdict.ts) · ✓ Compiled successfully · ✓ Generating static pages (331/331) · ƒ Middleware 71.7 kB · EXIT=0
New:     Test Suites: 4 passed, 4 total · Tests: 122 passed, 122 total
§6.4:    Test Suites: 1 failed, 30 passed, 31 total · Tests: 3 failed, 782 passed, 785 total
security dir: Test Suites: 1 failed, 7 passed, 8 total · Tests: 3 failed, 221 passed, 224 total
  FAIL publicEndpointsAreThrottled.guard: app\api\book\manage\[token]\calendar, app\api\public\consent-copy, app\api\public\invoice\[id]\pay   (pre-existing, same as origin/main)
Probe:   ON  GET /business-os → 503 ra=1800 cc=[no-store] ct=[text/html; charset=utf-8] loc=[] setcookie=0
         ON  GET /api/business-os/x (session) → 503 {"success":false,"error":"AgentPilot is down for scheduled maintenance. Please try again shortly."}
         store HANG → 200 in ~1.8 s; log: "Maintenance switch read timed out after 1500 ms"
         unset + VERCEL_ENV → 1 × "maintenanceSwitch":"not_configured"
```

Scratch artefacts (outside the repo, not committed): the QA session's scratchpad (`maintenance.html`, the screenshots, `mock-store.js`, `probe.sh`, `server.log`). The QA servers and the mock store were stopped afterwards. No file in the worktree was changed apart from this report and `.next/`, the build output, which git ignores.

### Final Status
- [x] All acceptance criteria that can be proven before deployment pass. **Ready for commit.** The runbook rehearsal, and the end-to-end checks that need real data, a real admin, a signed Stripe event and a real store, belong to MM-2 and the §8 DevOps steps, as listed above.
- [ ] Issues found — Dev must address before commit

---

## MM-1b: page branding (2026-12-13)

**Branch:** `feature/maintenance-page-branding` (cut from `origin/main`). UI-only short path: Dev, then SA and QA review, then Barak sees the diff, then RM commits.
**Decision:** requirement §10 Q8. Page English-only for now; product name AgentsPilot; styled with the app palette (Barak, 2026-12-13).

### What changed

| File | Change |
|---|---|
| `lib/maintenance/maintenanceGate.ts` | The page is English only: the Hebrew `<section dir="rtl" lang="he">` is gone, `<html lang="en">` stays. "AgentPilot" becomes "AgentsPilot" in the title, the body and `MAINTENANCE_API_ERROR`. New `<style>` from the app's light-theme tokens; the app wordmark in a header band; a gradient rule on top; "Try again" is now a primary button. New export `MAINTENANCE_LOGO_PATH`. Copy, headers, status and behaviour unchanged |
| `app/__tests__/middleware.maintenance.test.ts` | The `dir="rtl" lang="he"` assertion is replaced by: `lang="en"`, the new title, the unchanged copy, no "AgentPilot", no `dir="rtl"`, no Hebrew characters, no `<link>`, `@import` or `url(`, and the wordmark `<img>`. The headers, noindex, no-script, no-refresh, no-`http` and no-backslash checks are kept. New: the wordmark path is served (not 503) while the switch is on, and the API message text is pinned |

Structure for adding Hebrew back: the copy sits in one `<section>` inside `.content`; a second language is a sibling `<section lang=".." dir="..">`, and the existing `section + section` rule draws the divider.

### Token source and values

Source: the `:root` block of `app/v2/globals-v2.css` (light theme). The page cannot load the app's CSS during an outage, so the values are inlined.

| Token | Value | Used for |
|---|---|---|
| `--v2-bg` | `#F5F5F7` | page background |
| `--v2-surface` | `#FFFFFF` | card |
| `--v2-border` | `#E5E7EB` | card border, header divider |
| `--v2-primary` / `--v2-secondary` / `--v2-primary-dark` | `#6366F1` / `#8B5CF6` / `#4F46E5` | the top rule (`#4F46E5` to `#8B5CF6`, as `/invite` does); button fill and focus ring (`#4F46E5`) |
| `--v2-text-primary` | `#1F2937` | heading |
| `--v2-text-secondary` | `#6B7280` | body text (about 4.8:1 on white) |
| `--v2-radius-card` / `--v2-radius-button` | `16px` / `12px` | card, button |
| `--v2-shadow-card` | `0 2px 16px rgba(0, 0, 0, 0.06)` | card |
| `--v2-shadow-button` | `0 4px 16px rgba(99, 102, 241, 0.3)` | button (hover uses the app's `0 8px 24px` lift) |
| `--font-sans` (`app/globals.css`) | `"Heebo", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif` | all text. Heebo is self-hosted by `next/font` under a hashed name, so the page names it and falls back to the system face; nothing is downloaded |

The button is `#4F46E5`, not `#6366F1`: white on `#6366F1` is about 4.47:1, just under the 4.5:1 a 16px label needs; on `#4F46E5` it is about 6.3:1.

**Logo:** `/images/brand/wordmark.png`, the file `components/brand/Logo` shows on a light surface (`WORDMARK.light`, `lib/brand/logo.ts`). It is served during maintenance because `.png` matches `STATIC_FILE_EXTENSION_RE` (`lib/routing/customerSurfacePaths.ts`), which the gate exempts; a test now proves it. Root-relative, so the page still names no host. If it fails to load, its `alt` reads "AgentsPilot".

**Mobile:** below 480px the padding tightens, the wordmark drops to 22px (the app's `compact` height) and the button goes full width.

### Test results

| Run | Result |
|---|---|
| `app/__tests__/middleware.maintenance.test.ts`, `lib/maintenance`, `app/api/admin/maintenance`, `app/admin/__tests__/middleware.adminSkipsOnboarding.test.ts`, `lib/routing/__tests__/customerSurfacePaths.test.ts`, `lib/security/__tests__/middlewareDoesNotAuthEveryRequest.guard.test.ts`, `app/__tests__/tailwind-css-escape.guard.test.ts` | 7 suites, 158/158 pass |
| Whole-project `tsc --noEmit`, filtered to the two touched files | Completed (diagnostics printed, no crash); 0 errors in either touched file. The repo-wide total is pre-existing and unrelated |

The page was rendered to HTML and screenshotted with a local headless Chrome at 1280px and 390px (session scratchpad, not committed).

### QA Testing Report (MM-1b)

**QA, 2026-12-13.** Mode: full, UI-only short path. Strategy: A + B (the maintenance suites), C (fresh `next build`, then `next start` with a loopback mock Global Config store answering `true`, as the MM-1 QA did), D (the served page measured in headless Chrome over the DevTools protocol at 1280, 390 and 320 px). Nothing committed or stashed; scratch files in the session scratchpad only.

| Check | Result |
|---|---|
| Suites: `middleware.maintenance`, `lib/maintenance`, `app/api/admin/maintenance/bypass`, `lib/routing`, `middlewareDoesNotAuthEveryRequest.guard`, `tailwind-css-escape.guard` | ✅ 6 suites, **144/144** pass |
| `npm run build`, dummy non-secret env on the command line only | ✅ **exit 0**, 325/325 static pages, `BUILD_ID` and `middleware.js` fresh. Middleware **71.9 kB** (71.7 kB at MM-1; `origin/main` has moved since, and the page grew by about 1 kB of CSS). Edge warnings: only the two pre-existing `@supabase/*` via `lib/security/onboardingVerdict.ts`, none new. No OOM (full route table and size line printed). Bundle holds the new API text (2 hits), no "AgentPilot is down", and the wordmark path |
| Build precondition (not this change) | The worktree's `node_modules` lacked `modern-screenshot@4.7.0`, which `origin/main` added for issue reporting, so the first build failed at "Module not found". QA unpacked the exact locked version (no dependencies) into the worktree's own `node_modules`; nothing tracked changed |
| Live, switch ON: owner page `/business-os` | ✅ 503, `Retry-After: 1800`, `Cache-Control: no-store`, `text/html; charset=utf-8`, no `Set-Cookie`. Body **byte-identical** to `MAINTENANCE_PAGE_HTML`: `lang="en"`, `noindex`, no `<script`, no Hebrew, no "AgentPilot", no `http`, no backslash |
| Live: `/images/brand/wordmark.png` while ON | ✅ 200 `image/png`, byte-identical to the file in `public/`, with and without a session. In Chrome the image is `complete`, natural 330x60, drawn 154x28 (22 px tall below 480 px; 154x28 matches the 5.5:1 asset) |
| Live: owner API with a session | ✅ 503 JSON, exactly `{"success":false,"error":"AgentsPilot is down for scheduled maintenance. Please try again shortly."}`, `Retry-After: 1800`, `no-store` |
| Live: exempt and ungated | ✅ `/auth/callback` 200, `/go/qa` 302, `/book/qa` and `/invoice/qa-1` 404 (dummy data), API with no session 404, cron with Bearer and no session 401, Stripe webhook POST 400 (its own handler). Store reads: 3, one per gated request only |
| Live: admin bypass cookie (signed with a test secret in the process env) | ✅ `/business-os` 200, owner API passes the gate (404 for the made-up path); tampered signature 503 |
| "Try again" | ✅ `href=""`, resolves to the current URL (a reload) |
| Contrast (WCAG, computed styles read from Chrome) | ✅ body `#6B7280` on `#FFFFFF` **4.83:1**; button text `#FFFFFF` on `#4F46E5` **6.29:1**; heading 14.68:1 |
| 320 px width | ✅ no horizontal overflow (`scrollWidth` 320 = viewport); card 288 px wide, button full width 246 px |
| Image missing (page served from a scratch server with no `.png`) | ✅ the broken image shows its alt text "AgentsPilot" inside the 121x22 box, no overflow at 320 px |

**Bugs:** none. **Performance:** none. **Edge cases (nice to have, no action needed):** (1) with the image missing, Chrome draws its broken-image icon next to the alt text; it reads fine and only happens if the static file itself is gone. (2) The wordmark is the brand's dark/orange art on an indigo-accented card; it matches what `components/brand/Logo` shows on light surfaces, so this is a design choice, not a defect.

**Final status:** ✅ All checks pass. Ready for Barak to see the diff, then RM.

### SA Code Review (MM-1b)

**Reviewed by SA — 2026-12-13**
**Status:** ✅ Code Approved (two Lows, neither blocking)

1. **Gate correctness.** The diff only changes the two string constants and adds `MAINTENANCE_LOGO_PATH`. Status, `Retry-After: 1800`, `no-store`, content type, noindex, the API JSON shape `{ success, error }` and every exemption are untouched. The no-script, no-refresh, no-`http` and no-backslash assertions are still there. SA re-ran `middleware.maintenance` and the Tailwind escape guard: 81/81 pass.
2. **§4 "no external assets" relaxed to one same-origin static image: accepted.** `.png` is in `STATIC_FILE_EXTENSION_RE`, and the new M-6 test proves the path passes with the switch on and a session. The file exists (`public/images/brand/wordmark.png`, 330x60), and `width`/`height` (154x28) keep that ratio, so the layout does not shift. The path is root-relative, so the no-host rule still holds. If the image fails (missing file, CDN fault), the page still shows the `alt="AgentsPilot"` text, and the copy and button still work. Caching is harmless: the PNG is ordinary static content, and only the HTML needs `no-store`.
3. **Button `#4F46E5`: approved.** The 4.47:1 vs about 6.3:1 reasoning is right, and `--v2-primary-dark` is an existing token, so this adds no new colour.
4. **Edge and bundle.** About 2 KB more static string and one constant. No new import and no Node API. No impact.
5. **Hygiene.** No `console.*`, no personal paths, no backslash inside the template. The one backslash in the file is the existing `SESSION_COOKIE_NAME_RE` regex, which is pre-existing and outside the HTML. No `url(` or `@import` (now pinned by a test). `"Heebo"` downloads nothing.
6. **Docs.** Q8, the R-4 annotation, the §7 annotation and both Change History rows match the code. The emails (§5) are correctly left bilingual.

**Lows**
- L-1: Wording. R-4 still says "no external assets" in the original sentence, and only the italic note relaxes it. When R-4 is next edited, fold the note into the sentence ("inline CSS only; the only asset is the same-origin wordmark at `MAINTENANCE_LOGO_PATH`"). That keeps the contract readable as a single rule.
- L-2: Coupling. The page hardcodes the wordmark path from `WORDMARK.light.src` instead of importing it, presumably to keep `lib/brand` out of the middleware bundle, which is acceptable. If the asset is renamed, the page will fall back to alt text without anything failing. Optional: a one-line Jest assertion that `MAINTENANCE_LOGO_PATH === WORDMARK.light.src`.

**Code Approved for QA:** Yes.

---

## MM-2: notices, runbook and probe (2026-12-13)

**Branch:** `feature/maintenance-mode-mm2`, cut from the MM-1b branch (`feature/maintenance-page-branding`, PR #799), because both edit the requirement and this workplan. It is opened as its own PR against `main` once #799 has merged. Docs and a script only; nothing under `app/`, `lib/` or `middleware.ts` changes.
**Scope:** requirement §9 MM-2 row, §5 and §6. The SA rulings and the environment record it carries are in §8.

### What it delivers

| File | What |
|---|---|
| `docs/runbooks/MAINTENANCE_NOTICE_EMAILS.md` | The advance notice (3 days) and the 1-hour reminder, each in English and Hebrew, with fill-in fields; how to send (Barak approves each send; owners in Bcc); which requirement rule each sentence rests on. Nothing is sent automatically |
| `docs/runbooks/MAINTENANCE_WINDOW_RUNBOOK.md` | The window: the production deploy check (section 2), the admin pass before switching on (section 3), the 11 steps with the 30 s wait (section 4), the probe (section 5), the R10 smoke after switching off (section 6), and what to do when something goes wrong, including rollback (section 7). Every Vercel write is Barak's or Offir's |
| `scripts/maintenance-probe/` (`probe.ts`, `run.ts`, `README.md`, `__tests__/probe.test.ts`) and `package.json` `maintenance:probe` | A read-only probe for the switch on and off: owner page 503 with `Retry-After: 1800`, `no-store`, `noindex`; owner API with a session 503 JSON `{ success, error }`; an API call without a session, sign-in and customer pages not gated. `--wait` re-checks after a flip. Prints no origin and no customer path |
| `docs/requirements/MAINTENANCE_MODE_REQUIREMENT.md` | §4 R-4 with the Q8 note folded in (SA MM-1b Low L-1); pointers from §5 and §6; §7 rehearsal criterion ticked; §9, §11, status and history brought up to date |
| This workplan | §8 rewritten for two projects, with the SA rulings and both environment records; this section |
| `docs/FEATURE_FLAGS.md` | The `maintenance` entry links the runbook |

### Design notes (for SA)

- **How the probe gets a 503 JSON without a real session.** The gate recognises a session by the cookie **name** only (`sb-<anything>-auth-token`, R-3, D-2). The probe sends `sb-maintenance-probe-auth-token=probe` to `/api/maintenance-probe`, a path that does not exist. With the switch on, the gate answers 503 JSON before any route runs; with it off, the call ends in a 404. No real credential, no route code, no write.
- **The probe reuses the app's own rules.** `--base-url` goes through the release smoke's `parseBaseUrl`; `--customer-path` is accepted only if `isCustomerSurfacePath` from `lib/routing/customerSurfacePaths.ts` exempts it, so the probe cannot be pointed at an owner page or an API route by mistake.
- **It does not pin the API wording.** The message changed in MM-1b ("AgentPilot" to "AgentsPilot"); the probe checks the shape `{ success: false, error }` and that the error mentions maintenance.
- **Output.** `process.stdout.write` in the thin shell only, as the release smoke does (R10-SA14). No `console.*`, no Pino.
- **What `--expect=off` cannot prove.** A deployment with no `GLOBAL_CONFIG` passes it. That is why the runbook checks production's deploy date and `/admin/environment` before the first production window, and §8.3 gives steps 2 and 3 their own probes.

### Tests

| Run | Result |
|---|---|
| `scripts/maintenance-probe` (new) | 1 suite, 65/65 pass, no network (after the SA fixes) |

### SA Code Review (MM-2)

**Reviewed by SA, 2026-12-13.** Verdict: Fix Required, then approved for QA once fixed. All fixed by Dev the same day.

| # | Finding | Fix |
|---|---|---|
| B-1 | The docs told the operator to pass a real `/go/` link. `/go/` answers 302 (MP-6 always fails) and records a click in a real owner's analytics, which breaks "read-only" | The probe refuses `/go/`; Dev also refused `/invoice/`, `/proposal/`, `/consent/` (they carry a token). Docs now say a `/c/<code>/book` or `/site/...` page. Tests added |
| S-1 | Runbook: Instant Rollback does not turn the switch off (a later deployment reads the same store) | Row rewritten: disconnect the store and redeploy; Instant Rollback helps only if its target predates the store |
| S-2 | Rolling back the work to a deployment built before the switch was set up ends the window at once | Warning added to that row |
| S-3 | SR-1 must include one probe run on staging off and one on, both PASS | SR-1 reworded in §8.2, the runbook and requirement §11; the two runs added to §8.4 as owed |
| L-2 | The page content type was not checked for `charset=utf-8` | Now checked, with a test |
| L-4 | Hebrew: a circular phrase, a tense, and a Hebrew `{DATE}` example | Fixed |
| L-7 | `FEATURE_FLAGS.md` history rows out of version order | Fixed |
| L-1, L-3, L-5 | `--expect=off` blind spot handled; log strings and route behaviour correct; nothing leaks | No change |
| L-6 | Proportionate but at the top end; optional: drop `--wait` | Kept: it is how the runbook's "probe until you see 503" is done |

### QA Testing Report (MM-2)

**QA, 2026-12-13.** Mode: full. Run before the SA fixes; Dev re-ran the suite after them (65/65). No tracked file touched; loopback servers stopped.

| Check | Result |
|---|---|
| Probe suite, plus `customerSurfacePaths` and `scripts/release-smoke` | ✅ 5 suites, 248/248 |
| Live production, `--expect=off` (read-only GETs) | ✅ Exit 0, PASS: MP-1 200, MP-2 404, MP-3 404, MP-4 200, MP-5 200 |
| Live production, `--expect=on` | ✅ Exit 1, MP-1 and MP-2 fail with clear reasons: the judges can fail |
| Loopback mock gate, switch on, with a customer path | ✅ PASS; only GETs; the made-up cookie sent only to `/api/maintenance-probe` |
| Same, `--expect=off` | ✅ Exit 1, MP-1 and MP-2 fail |
| `--wait` (flips after 7 s; never flips) | ✅ Waited 10 s then PASS; gave up and FAIL |
| Closed port | ✅ Exit 1, "no answer", no error text printed |
| 14 usage errors | ✅ All exit 2, nothing sent |
| Nothing private printed | ✅ No origin, rejected value or customer path in any output |
| Runbooks against the code | ✅ No contradiction |

**Bugs:** none. **Lows:** (1) Git Bash rewrites `--customer-path` (fixed: a note in the runbook and README); (2) `--wait` may stop up to 5 s before its limit (no change: the checks run right after). The production `--expect=off` PASS does not prove production can read the switch; runbook section 2 covers that.

**Final status:** ✅ Ready for Barak to see the diff, then RM.

---

## Commit Info

(RM populates.)

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-04 | Created | Dev workplan for MM-1, read against `origin/main` at `bd9372b7`. Ten re-checks vs SA R-3 listed in §4 (D-1 to D-10), seven needing an SA ruling. `/auth/callback` 503 check: tolerated, no change. `console.*` check: no touched file needs converting |
| 2026-12-04 | SA workplan review | Approved with changes. D-1–D-5, D-7 accepted (D-5 simplified to a rejecting race; D-7 must not concatenate files into the `createClient` assertion); D-6 rejected. Modules 6 → 3, tests ~90 → ~30 in 4 suites, temporary source edit dropped from the manual check. PR previews sharing the staging store accepted; DO to confirm which Vercel environment serves `main` |
| 2026-12-04 | Implemented | SA changes 1 to 6 folded in (3 modules; 4 suites; no temporary source edit; D-6 removed; D-7 guard uses separate strings; requirement §11 fixed). MM-1 implemented on `feature/maintenance-mode`. New and affected Jest suites pass. `next build` passes, and the middleware bundles `@vercel/global-config` with no Edge Runtime warning from it. Scoped typecheck is clean. Implementation notes are in §6.3a |
| 2026-12-04 | SA code review | Code approved for QA, no blocking finding. All five Dev departures accepted. Four Low items (the `/site` prefix boundary as a follow-up, a cached rejected `importKey`, two unused exports, trailing-slash normalisation). SA re-ran the 4 new suites (122/122) and the affected suites. The throttle-guard failure is the same 3 routes on clean `origin/main`, a Windows path-separator issue. Whole-project typecheck: 0 errors in touched files |
| 2026-12-04 | QA | **PASS, ready for commit.** A fresh `next build` (after the 17:54 `bypassCookie.ts` edit) exits 0, with no Edge warning from `@vercel/global-config` or `lib/maintenance/*`. New suites 122/122. Affected suites: only the pre-existing throttle guard fails, on the same 3 routes. Page checked in EN/HE (RTL) at 3 widths. Real-SDK probes against a loopback mock store through the built middleware: the ON/OFF flip, customer and no-session traffic with 0 reads, the bypass passes and fails closed, fail open on 500/401/hang, and one "not configured" error when unset. No bugs. One Low edge case (non-canonical base64url signature characters verify). The runbook rehearsal and the real-data checks are left for MM-2 |
| 2026-12-13 | MM-1b: page branding | English only, product name AgentsPilot (page and API message), styled with the light-theme V2 tokens from `app/v2/globals-v2.css` and the app wordmark. Maintenance suites and the Tailwind escape guard pass (158/158). Requirement §10 Q8 |
| 2026-12-13 | MM-2 and environment record | §8 rewritten for two Vercel projects (staging `neuronforge`, production `agentspilot-prod`), each with its own store and secret; staging steps and rehearsal recorded (PASS); production steps 1 to 3 recorded, redeploy not run; SA rulings SR-1 (production never on before MM-2 passes) and SR-2 (production store and secret on Production only); parked items. MM-2 section added: notice emails, window runbook, probe script (65 tests). SA review (B-1 `/go/` refused, S-1 to S-3, Lows) fixed; QA PASS incl. a read-only live probe of production with the switch off. Status, risks and task list updated |
| 2026-12-13 | SR-1 probe runs | §8.4: the probe on staging with the switch off and on, both PASS (5 checks each), on `main` at `cccd514e`. SR-1 is met; production still needs its redeploy (§8.5 step 4) before it can be switched on. Status line: MM-1b and MM-2 merged |
