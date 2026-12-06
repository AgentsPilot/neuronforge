# Workplan: Stripe clients created on first use (B-1)

> **Last Updated**: 2026-12-06

**Developer:** Dev
**Branch:** `fix/stripe-lazy-client`
**Requirement:** SA finding B-1 (2026-12-06), cutover build blocker
**Date:** 2026-12-06
**Status:** Code Complete (uncommitted, awaiting SA code review)

## Overview

Three legacy routes under `app/api/stripe/` built a Stripe client when the module
loaded, with no check on the key. The installed Stripe SDK throws in its
constructor when the key is missing, and `next build` loads route modules while
collecting page data. Production launches with no Stripe settings at all (purchases
are off), so those three modules would stop the build.

This change creates the client only when a request actually needs Stripe, through
the existing lazy getter `getBusinessOsStripeClient()`
(`lib/business-os/billing/stripeClient.ts`). When the key is missing, the route
answers with a handled `503` in the standard error format instead of crashing.

SA ruling, verbatim scope: "a small Dev change that creates those clients only when
called, merged before W0. Not allowed: a fake key, or staging's keys."

---

## Scope

| In scope | Out of scope |
|---|---|
| The three module-level `new Stripe(...)` calls in `cancel-subscription`, `invoices`, `reactivate-subscription` | Changing CI (`.github/workflows/build.yml`) — reported only |
| A handled `503` when the key is missing and a Stripe call is actually needed | — (the general `catch` leak moved into scope under SA condition C-1, below) |
| A Jest test that imports each route with the key unset | The `supabaseAdmin` module-level client in these routes (key is present in production) |

## Implementation Approach

- **Reuse, not a new pattern (CLAUDE.md rule 7).** `getBusinessOsStripeClient()`
  already exists, is lazy, throws `stripe_key_missing` on first use and never at
  import, and is pinned to the same API version these routes used
  (`2025-10-29.clover`).
- **Where the getter is called.** Immediately before the first Stripe call, after
  auth and after the subscription lookup. Behaviour for a user with no Stripe
  record is therefore unchanged (404 / empty invoice list), and an unauthenticated
  caller still gets 401 without learning anything about configuration.
- **The handled error.** `503`, `{ success: false, error: 'Billing is not available
  right now. Please try again later.', details }`, with `details` only in
  development. Logged with Pino at `error`.

## Files to Create / Modify

| File | Action | Reason |
|------|--------|--------|
| `app/api/stripe/cancel-subscription/route.ts` | modify | Lazy client + handled 503 |
| `app/api/stripe/reactivate-subscription/route.ts` | modify | Lazy client + handled 503 |
| `app/api/stripe/invoices/route.ts` | modify | Lazy client + handled 503; 5 `console.*` calls converted to Pino (needed a logger for the new path anyway) |
| `app/api/stripe/__tests__/stripeLazyClient.b1.test.ts` | create | Import-without-key test + handled-error test |
| `app/api/stripe/__tests__/stripeAuditEntries.test.ts` | modify | Sets a test key: the getter now checks for one before the mocked SDK is reached |
| `app/api/stripe/__tests__/stripeRouteErrors.c1.test.ts` | create | C-1: a thrown Stripe error gives a 500 with no details and no thrown message |
| `lib/business-os/billing/stripeClient.ts` | modify | Module doc only: names the three legacy routes as callers (SA optimisation suggestion) |
| `docs/workplans/stripe-lazy-client-b1-workplan.md` | create | This workplan |

## Task List

- ✅ Step 1: Sweep `app/` and `lib/` for module-level Stripe construction
- ✅ Step 2: Switch the three routes to the lazy getter with a handled 503
- ✅ Step 3: Jest test, red on `origin/main`, green with the fix
- ✅ Step 4: Type-check the touched files
- ✅ Step 5: SA condition C-1, the general `catch` in the three routes (see Dev Response to C-1)

## Sweep Result

Every other `new Stripe(` in `app/` and `lib/` is inside a function, a class
constructor, or a lazy getter, or is guarded by `process.env.STRIPE_SECRET_KEY ? … : null`
at module level (`app/api/payments/create-checkout`, `app/api/website/checkout`,
`app/api/website/payment-intent`). The seven in `app/api/stripe/webhook/route.ts` are
all inside handler functions. `getStripeService()`, `getStripeInvoiceService()`,
`getBusinessOsStripeClient()` and `planPriceCatalog`'s `defaultStripe()` are all
lazy, and none is called at module level.

## Test Evidence

**File:** `app/api/stripe/__tests__/stripeLazyClient.b1.test.ts` (uses the real
`stripe` package, so a module-level client is actually constructed and throws).

| Test | With the fix | `origin/main` routes |
|---|---|---|
| The installed Stripe SDK throws in its constructor without a key (premise) | ✅ | ✅ |
| `cancel-subscription` / `invoices` / `reactivate-subscription`: module loads with the key unset (3) | ✅ | ❌ `Neither apiKey nor config.authenticator provided` |
| Each route: a request that needs Stripe gets a handled 503, no details, logged, no audit (3) | ✅ | ❌ |
| Auth still comes first: anonymous caller gets 401 | ✅ | ❌ (module fails to load) |
| A user with no Stripe customer still gets an empty invoice list | ✅ | ❌ (module fails to load) |

Totals: 9 / 9 pass with the fix; 8 of 9 fail when the three route files are
replaced by their `origin/main` versions (the premise test passes in both, by design).

Neighbouring suites also pass: `app/api/stripe/**`, `lib/business-os/boost/**`,
`components/settings/__tests__/**`, `userSubscriptionsWriteLockdown.qa`,
`stepZeroRegistrations` — 42 suites, 1294 tests.

## SA Review Notes

**Code Review by SA — 2026-12-06**
**Status:** ✅ Code Approved with one condition (C-1)

### Code Review Comments

1. **Build completeness: verified independently.** I swept `app/` and `lib/` for `new Stripe(`.
   The only module-scope constructions left are `payments/create-checkout`, `website/checkout`
   and `website/payment-intent`, and all three are guarded with `STRIPE_SECRET_KEY ? new Stripe(…) : null`.
   `getStripeService`, `getStripeInvoiceService` and `getBusinessOsStripeClient` are lazy getters, and none of
   them is called at module or field-initialiser level. Every other `new Stripe(process.env.STRIPE_SECRET_KEY!)`
   sits inside a handler or function body, so it runs only when a request needs it. Nothing in the
   module-scope service singletons constructs Stripe. B-1 is closed for Stripe. — resolved
2. **Behaviour with the key set is unchanged.** The getter pins `STRIPE_API_VERSION = '2025-10-29.clover'`,
   the same version the routes hard-coded, with no other options. That version is already guard-tested
   against `StripeService`. The one difference is that the client is now a process-wide singleton, which
   is harmless because it has the same key and version. Staging sees no change. — resolved
3. **Reusing `getBusinessOsStripeClient()` in non-Business OS routes is acceptable and is not a new pattern** (rule 7).
   The lazy-getter pattern already exists, and this reuse removes three more hard-coded copies of the
   version pin. The only cost is a small dependency running from platform code into `lib/business-os/billing/`,
   which is acceptable before launch. — Priority: Low (see Optimisation Suggestions)
4. **C-1 (condition): fix the production error-detail leak in this slice.** The general `catch` in
   `cancel-subscription/route.ts`, `reactivate-subscription/route.ts` and `invoices/route.ts` returns
   `error.message` to the client in production. That is raw Stripe or DB text, and
   `BillingSettings.tsx` shows it to the user through `alert(...)`. It breaks a non-negotiable security
   rule, in files this slice already touches, and the fix is about three lines per file. Replace it with
   the standard shape: `{ success: false, error: '<the existing generic fallback string>', details: NODE_ENV === 'development' ? error.message : undefined }`.
   Also change `error: any` to `error: unknown`, with an `instanceof Error` narrow for the dev-only detail.
   The client reads only `error.error`, so it stays compatible. Add one test per route, or one parametrised
   test: a thrown Stripe error gives a 500 whose body contains no `details` and not the thrown message.
   Remove the matching Follow-ups bullet. — Priority: High
5. **The placeholder key in `stripeAuditEntries.test.ts` is correct.** `stripe` is mocked in that file,
   so the placeholder only gets past the getter's key check and never reaches a real SDK. The `||` keeps
   any key from the outer environment, and the getter reads the key at call time, so import hoisting
   does not matter. It hides nothing: the missing-key path is covered by `stripeLazyClient.b1.test.ts`. — resolved
6. **Logging:** `invoices/route.ts` has no `console.*` left after the change. The 503 branches log `{ err }`
   with Pino, return the standard error format with dev-only details, and send no audit. — resolved

### Optimisation Suggestions
- Non-blocking: update the module doc in `lib/business-os/billing/stripeClient.ts`, which says
  "Business OS code that calls Stripe directly…", so it names the three legacy `app/api/stripe/*`
  routes as callers. Better still, add a follow-up to move the getter to `lib/stripe/`.
- Outside B-1 scope, for the DO environment checklist: `lib/business-os/ai-data-layer/AIDataLayerService.ts`
  constructs `new OpenAI(...)` at module scope. The SDK throws without a key, and the module is imported
  by `app/api/business-os/chat-v2/route.ts`. CI hides this with a placeholder `OPENAI_API_KEY`. Before
  launch, confirm that the Production build environment has `OPENAI_API_KEY`. If it does not, this is
  the same failure class as B-1.

### Code Approved for QA: Yes, once C-1 is in (no re-review needed if limited to the catch blocks + test)

### Dev Response to C-1 — 2026-12-06

Fixed by Dev: the general `catch` in `cancel-subscription`, `reactivate-subscription`
and `invoices` now takes `error: unknown`, logs `{ err }` through the existing Pino
logger, and returns `{ success: false, error: '<the existing fallback text>', details }`
with `details` only in development (narrowed with `instanceof Error`). Status stays
500. Nothing outside those catch blocks changed in the routes.

**Test:** `app/api/stripe/__tests__/stripeRouteErrors.c1.test.ts` mocks the SDK so every
Stripe call rejects with an internal-looking message, and checks each route returns
500 with exactly `{ success: false, error: <fallback> }`, no `details`, no trace of the
thrown message, the error still logged, and no audit entry.

| Run | Result |
|---|---|
| With C-1 | 4 / 4 pass |
| Route files swapped back to the pre-C-1 (B-1) versions | 3 of 4 fail on `Expected substring: not "<thrown message>"`; the premise test (NODE_ENV is not development) passes |
| C-1 restored | 4 / 4 pass |

Also done (SA optimisation suggestion, doc only): the module doc of
`lib/business-os/billing/stripeClient.ts` now names the three legacy routes as callers.

## QA Testing Report

**QA — 2026-12-06**
**Test mode:** full
**Strategy used:** A + B (Jest; route handlers run in-process with Supabase and, where needed, the Stripe SDK mocked). No `next build`, as briefed; SA's build rehearsal comes later.
**Focus:** api, security
**Skipped:** manual browser check (Option D). `BillingSettings.tsx` is unchanged against `origin/main`, and its response handling was checked at source level (below).
**Input source:** TL brief (guarantees 1–5 from SA B-1 + C-1)
**Base:** worktree `neuronforge-prod-2-buckets`, HEAD `a570e63f`. `origin/main` has since moved to `da535b53` (#744, `/api/health`), which touches none of these files.

### Test Coverage

| Guarantee | Tested? | Result | Notes |
|---|---|---|---|
| 1. The three routes load with `STRIPE_SECRET_KEY` unset | ✅ | Pass | Dev's B-1 test passed. QA also wrote its own test outside the repo: a scratchpad Jest config, **no `jest.mock` at all**, `NODE_ENV=production`, key deleted. Each fixed route loads and exports its handler. As a negative control, each `origin/main` copy fails with `Neither apiKey nor config.authenticator provided` (7/7). |
| 2. Missing key gives a handled 503 in the standard format, details only in dev, Pino log, no audit | ✅ | Pass | Dev's test covers production: exact body, no `details`, `logger.error` called with `userId`, no audit. QA test covers development: `details` contains `stripe_key_missing` (cancel, invoices), and no audit is written. |
| 3. With a key set, behaviour unchanged | ✅ | Pass | QA test, SDK constructor mocked: the client is built with `('sk_…', { apiVersion: '2025-10-29.clover' })`. Cancel and reactivate happy paths return 200 with the right `subscriptions.update` args, and cancel writes 1 audit entry. Invoices happy path returns the list and `last_invoice_id`. All three routes give 401 when anonymous. Cancel and reactivate give 404 with no subscription. Reactivate gives 400 when the subscription is not set to cancel. Invoices returns an empty list when there is no customer. In every refusal case the SDK is **never constructed**. The API-version guard (`boostCheckoutAccess.test.ts`) passes. |
| 4. A thrown Stripe error gives 500 with the generic text and no internals outside dev | ✅ | Pass | Dev's C-1 test passed (3 routes). QA test: in development, reactivate returns `details: <thrown message>`. In production, the same request leaks nothing. A non-`Error` throw (a rejected string) on invoices returns 500 `{ success:false, error:'Failed to fetch invoices' }`. |
| 5. `BillingSettings.tsx` still handles the responses | ✅ | Pass (source review) | The file is unchanged against `origin/main`. Cancel and reactivate run `!response.ok`, then `throw new Error(error.error \|\| fallback)`, then `alert(...)`. A 503 therefore shows "Billing is not available right now. Please try again later.", and a 500 shows the generic fallback. Invoices on `!response.ok` gives an empty list. `billingSettingsReadOnly.guard` and `BillingSettings.readOnly.render` pass. |

**Red on old code (QA-run):** the current `invoices/route.ts` was copied to the scratchpad and replaced with `git show origin/main:` content. The B-1 + C-1 suites then went **4 failed / 9 passed**: module load, 503, and empty list each failed with `Neither apiKey…`, and C-1 failed on `Expected substring: not "No such subscription…"`. The file was then restored from the copy. `cmp` and `sha256sum -c` confirm it is byte-identical, and `git status` is unchanged.

### Diff review

- Scope: 5 modified and 3 new files, all listed in Files to Create / Modify. Nothing outside scope.
- `console.*`: none left in any touched file.
- Secrets and project refs: none. The only key-like string is the placeholder `sk_test_jest-not-a-real-key` / `sk_test_qa_placeholder`, under a mocked SDK.
- Error format: the 503 and 500 bodies follow `{ success:false, error, details: dev-only }`. The `catch` uses `error: unknown` with an `instanceof Error` narrow.
- Typecheck: full `tsc --noEmit` completed with 8 GB heap and no OOM. The semantic pass ran (TS2339 / TS2322 present). There are **0 errors in touched files**; the 1,800 others are pre-existing.

### Issues Found

#### Bugs (must fix before commit)
None.

#### Performance Issues (should fix)
None.

#### Edge Cases (nice to fix, outside this slice)
1. `invoices/route.ts` lines 114 and 116 still use `(invoice as any).subscription` with no explaining comment (CLAUDE.md rule 6). This predates the slice and is not in the diff. Low.
2. The 401, 404 and 400 bodies in all three routes are still `{ error }` without `success:false`. This predates the slice, and the UI reads only `.error`. Low.

### Test Outputs / Logs

```text
npx jest app/api/stripe                         → 25 suites, 609 tests passed
npx jest lib/business-os/boost components/settings → 664 tests passed
npx jest lib/stripe oneDontRenewPath.guard userSubscriptionsWriteLockdown.qa → 144 tests passed
QA import check (no mocks, NODE_ENV=production, key unset) → 7/7 passed (incl. 3 origin/main negative controls)
QA behaviour check (key set + dev-only details)            → 14/14 passed
Old invoices route swapped in → B-1 + C-1: 4 failed, 9 passed; restored byte-identical
```

### Final Status
- [x] All acceptance criteria pass, ready for the user's diff review
- [ ] Issues found, Dev must address before commit

## Commit Info

_RM populates._

## Follow-ups (not in this slice)

- Move `getBusinessOsStripeClient()` to `lib/stripe/`, now that platform routes use it
  too (SA optimisation suggestion; non-blocking).
- `.github/workflows/build.yml` sets a placeholder `STRIPE_SECRET_KEY` for the build.
  After this change, no module in `app/` or `lib/` needs it at load; the placeholder
  could be removed in a later CI slice, proven by a build run without it.

---

## Change History

| Date | Change | Details |
|------|--------|---------|
| 2026-12-06 | Created | B-1: lazy Stripe client in three legacy routes, handled 503 without a key |
| 2026-12-06 | C-1 (Dev) | General `catch` in the three routes no longer returns `error.message` outside development; test added; getter module doc names the new callers |
| 2026-12-06 | QA | Full QA: PASS. Guarantees 1–5 verified, plus an independent no-mock import check and a red-on-old-code proof; no bugs |
