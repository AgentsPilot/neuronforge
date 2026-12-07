# Workplan: Legacy Stripe Routes, Slice 2 (Live Billing Routes onto Repositories)

> **Last Updated**: 2026-12-07

**Developer:** Dev
**Ruling:** [LEGACY_STRIPE_ROUTES_REPOSITORY_RULING.md](/docs/workplans/LEGACY_STRIPE_ROUTES_REPOSITORY_RULING.md) §1, §2 (D-1 to D-4), §4 row 2 and "Slice 2 in detail"
**Branch:** `fix/legacy-stripe-routes-repositories` (from `main` at `e671ce3e`; B-1 #745 and slice 1 #747 are both in it)
**Status:** Code Complete (awaiting SA code review)

## Overview

The four live legacy billing routes (`cancel-subscription`, `reactivate-subscription`, `invoices`, `create-portal`) still query `user_subscriptions` and `ais_system_config` directly, three of them through a module-level service-role client and all four through a hand-rolled cookie client for auth. This slice moves every query behind `UserSubscriptionRepository` and `ConfigRepository` (CLAUDE.md rule 1), switches auth to `getUser()`, and fixes D-1 to D-4. Approved scope, quoted from the ruling §4: "**Live legacy billing routes onto repositories** (`cancel-subscription`, `reactivate-subscription`, `invoices`, `create-portal`) ... **B-1 merged first.** ... 1–1.5 d". Barak approved starting it on 2026-12-06. No migration, no new repository, no UI change.

---

## 1. Settled before coding (verified in source)

| # | Question | Answer | Evidence |
|---|---|---|---|
| V-1 | Does anything read the `cancel_at_period_end` these routes write? | Two readers, both unaffected: `GET /api/billing/summary` (the Settings billing card) and the reactivate route's own "not set to cancel" check. The webhook never reads it: `handleSubscriptionUpdated` writes it from Stripe's object through `mirrorStripeStatus`, so a failed write here is corrected by the next `customer.subscription.updated`. The admin billing views read the Business OS billing account table, not this one. Payloads stay byte-identical, key order included: cancel `{ cancel_at_period_end: true, updated_at }`, reactivate `{ cancel_at_period_end: false, canceled_at: null, updated_at }`, no `.select()` after the update (no RETURNING), filter `.eq('user_id', user.id)` only | `app/api/stripe/webhook/route.ts` (mirror), `lib/repositories/UserSubscriptionRepository.ts`, grep of `app lib components hooks` |
| V-2 | Repository constructor and client injection | `new UserSubscriptionRepository(client?)` defaults to `supabaseServer`; the singleton `userSubscriptionRepository` is service role. Reads inject `await createAuthenticatedServerClient()`, as `app/api/billing/summary/route.ts` already does. `ConfigRepository` defaults to the **browser** client, so it must always be constructed with a client server-side | Both repository files |
| V-3 | `authenticated` can SELECT `user_subscriptions` | Yes. S-6 kept the three owner SELECT policies and the SELECT grant, and its own check raises if either is lost. `create-portal` and the billing summary already read the table with the RLS client | `20261001_user_subscriptions_write_lockdown.sql` |
| V-4 | `authenticated` can SELECT `ais_system_config` | Yes, from repo source: the S11.2 migration records it as world-readable through a deliberate "Anyone can read …" policy, and no later migration changes its policies. The billing summary reads the same two keys with the RLS client in production today. Not re-checked against the live schema (as in the ruling §2). If that policy is ever tightened to deny `authenticated`, the read returns no rows and the route falls back to the defaults, exactly as the billing summary does | `20261108_anon_write_exposure_slice1.sql` header; `app/api/billing/summary/route.ts` |
| V-5 | Do `ConfigRepository.getSystemConfigs` and the billing summary parse the price the same way? | There is nothing to compare: `getSystemConfigs` returns raw strings, and the parsing lives in a **private** `pricingFrom` in the billing summary route. No shared helper exists (`lib/utils/pricingConfig.ts` reads the DB itself and has 6 `console.*`). Plan: move `pricingFrom` and its two defaults, verbatim, into a pure module both routes import (§3) | Source |
| V-6 | Triggers on the UPDATE (tenant-isolation-guard Step 4) | Only `trigger_update_user_subscriptions_updated_at`. No upsert, no caller-supplied id, no spread payload; the id is the session user's | S-6 migration notes |
| V-7 | `console.*` in touched files | 0 in all four routes, both repositories, `types.ts`, the billing summary route and every test file touched | `grep -c` |
| V-8 | Guards that pin today's shape | `userSubscriptionsWriteLockdown.qa.test.ts` lists cancel and reactivate as table writers: they leave that list. Its webhook-section test counts exactly 6 queries from the CF-5 header to the class end, so the new methods go **above** that header. `stripeAuditEntries`, `stripeLazyClient.b1`, `stripeRouteErrors.c1` mock `@supabase/ssr` and `@supabase/supabase-js` only, so they need mocks for the new imports (§4). `billingSettingsReadOnly.guard` and `stepZeroRegistrations` only name the paths: unaffected | Test sources |

### Response shapes the screen depends on

`BillingSettings.tsx` checks only `response.ok`, then reads `error` on failure, `url` from the portal, `invoices` / `has_more` / `last_invoice_id` from invoices, and nothing from the cancel or reactivate success body. Every status code and `error` text below stays as it is today, except the rows marked **change**.

| Route | Case | Today | After |
|---|---|---|---|
| all four | no session | 401 `{ error: 'Unauthorized' }` | 401 `{ success: false, error: 'Unauthorized' }` (additive, SA Q-1) |
| cancel | no row / no subscription id | 404 `{ error: 'No active subscription found' }` | same text, `success: false` added |
| reactivate | no row / no subscription id | 404 `{ error: 'No subscription found' }` | same text, `success: false` added |
| reactivate | not set to cancel | 400 `{ error: 'Subscription is not set to cancel' }` | same text, `success: false` added |
| portal | no row / no customer id | 404 `{ error: 'No active subscription found' }` | same text, `success: false` added |
| invoices | no row / no customer id | 200 `{ invoices: [], has_more: false }` | unchanged |
| cancel, reactivate, portal | subscription **read fails** | 404 (error discarded) | **change (D-4):** 500, the route's existing fallback text, `details` in development only |
| invoices | subscription **read fails** | 200 empty list | **change (D-4):** 500 `Failed to fetch invoices` |
| invoices | bad `limit` / `starting_after` | Stripe error, then 500 | **change (D-3):** 400 `{ success: false, error: 'Invalid request' }`, Zod details in development only |
| invoices | credit figure | always the defaults (D-1) | **change (D-1):** the admin-set `pilot_credit_cost_usd` |
| portal | any thrown error | 500 `{ error: <raw message> }` | **change (D-2):** 500 `{ success: false, error: 'Failed to create portal session' }`, message in development only |
| portal | no Stripe key | 500 with the raw "STRIPE_SECRET_KEY ... is not set" text | **change (SA Q-2):** 503 with the siblings' B-1 text |
| cancel, reactivate | DB update fails after Stripe succeeded | 200, error logged | unchanged (SA Q-6) |
| cancel, reactivate, invoices | no Stripe key | 503 (B-1) | unchanged |

---

## 2. Approach

- **Reads on the caller's RLS client, writes on the service role.** One read method serves all four routes. The two UPDATEs use the service-role singleton because S-6 revoked UPDATE on `user_subscriptions` from `authenticated`; a comment at each call says so. `invoices` and `create-portal` end up with no service role at all.
- **New repository methods follow the file's `RepositoryResult` style** (try/catch, Pino, never throw), not `LegacyWebhookResult`, which exists only to keep the webhook byte-identical. Payloads are literal objects built in the method from no arguments but `userId`; nothing comes from the request. An empty `userId` is refused before any query (REPOSITORY_STRATEGY.md, rule 4).
- **Config read is non-fatal**, as in the billing summary: on error, log a warning and use the defaults. Only a positive, finite price is divided by; otherwise `pilot_credits` stays `null` (the screen already hides `null`). Today that case cannot happen because the admin value is never read.
- **Order inside each route is kept**: auth, (invoices: Zod), subscription read, early 404 / empty list, (invoices: config read), Stripe client, Stripe call, (cancel/reactivate: DB update), audit, response. So the B-1 test that a user with no customer gets an empty list before any Stripe check still holds.
- Audit calls are unchanged (`void auditTrail.log(...).catch(...)`, same action, entity and details).

---

## 3. Files

| File | Action | Change |
|---|---|---|
| `lib/repositories/types.ts` | modify | Add `UserSubscriptionStripeBillingRefs` (`stripe_subscription_id`, `stripe_customer_id`: `string \| null`; `cancel_at_period_end`: `boolean \| null`). Server-only; the Stripe ids never reach a response |
| `lib/repositories/index.ts` | modify | Re-export the new type |
| `lib/repositories/UserSubscriptionRepository.ts` | modify | New section "Legacy billing routes (slice 2)" between `findBillingSummaryByUserId` and the CF-5 webhook header: `findStripeBillingRefs(userId)` (`.select('stripe_subscription_id, stripe_customer_id, cancel_at_period_end').eq('user_id', userId).maybeSingle()`), `markCancelAtPeriodEnd(userId)`, `clearCancelAtPeriodEnd(userId)` (`.update(<literal>).eq('user_id', userId)`, returns `data: true`). Header comment updated to name the new callers |
| `lib/credits/pilotCreditPricing.ts` | create | Pure, no DB, no logging: `DEFAULT_PILOT_CREDIT_COST_USD`, `DEFAULT_TOKENS_PER_PILOT_CREDIT`, `pilotCreditPricingFrom(config)`, moved verbatim from the billing summary (SA Q-4) |
| `app/api/billing/summary/route.ts` | modify | Import the three from the new module; delete the local copies. No behaviour change (its existing tests pin it) |
| `app/api/stripe/cancel-subscription/route.ts` | modify | `getUser()`, correlationId child logger, `findStripeBillingRefs` on the RLS client, `userSubscriptionRepository.markCancelAtPeriodEnd` on the service role; read error is a 500. Removes `createClient`, `createServerClient`, `cookies` imports and the module-level client |
| `app/api/stripe/reactivate-subscription/route.ts` | modify | Same, with `clearCancelAtPeriodEnd` |
| `app/api/stripe/invoices/route.ts` | modify | As above plus: Zod query schema (`limit`: integer 1–100, default 10; `starting_after`: optional, `^in_[A-Za-z0-9]+$`, max 255; an empty parameter counts as absent, as today); `new ConfigRepository(ownerClient).getSystemConfigs([...])` through `pilotCreditPricingFrom`. The unused `tokensPerPilotCredit` local goes. No service role |
| `app/api/stripe/create-portal/route.ts` | modify | `getUser()`, correlationId, `findStripeBillingRefs` on the RLS client, `catch (error: unknown)` with the standard error format, `getStripeService()` wrapped like the B-1 siblings (SA Q-2). No service role |
| `app/api/stripe/__tests__/stripeAuditEntries.test.ts` | modify | Route tests for slice 2 (§4) in a new `describe`, on the existing mocks plus the new ones |
| `app/api/stripe/__tests__/stripeLazyClient.b1.test.ts` | modify | Add mocks for `@/lib/auth`, `@/lib/supabaseServerAuth`, `@/lib/supabaseServer`, `@/lib/supabaseClient`; add `create-portal` to its route table if SA accepts Q-2 |
| `app/api/stripe/__tests__/stripeRouteErrors.c1.test.ts` | modify | Same four mocks; add `create-portal` (D-2) to its cases |
| `app/api/stripe/__tests__/stripeRoutesNoDirectDb.guard.test.ts` | create | Guard (§4) on `tests/helpers/guard-file-walk.ts` |
| `app/api/stripe/__tests__/sessionStatusRemoved.guard.test.ts` | modify | Replace the private `walk` with `listSourceFiles(ROOT, dir, /\.(ts\|tsx\|js\|jsx\|mjs\|cjs\|json)$/i)`. Effect: `coverage` is skipped only at the repo root, so an `app/**/coverage/` segment is now scanned |
| `lib/repositories/__tests__/UserSubscriptionRepository.test.ts` | modify | Unit tests for the three methods (§4), on the file's existing `mockSupabase` |
| `lib/repositories/__tests__/userSubscriptionsWriteLockdown.qa.test.ts` | modify | Drop cancel and reactivate from the writer allow-list (they no longer write); add a scope test for the new section (3 queries, 3 `.eq('user_id', userId)`, no insert / upsert / delete / rpc) |
| `docs/workplans/LEGACY_STRIPE_ROUTES_REPOSITORY_RULING.md` | modify | Slice 1 "merged (#747, faf0d33a)", slice 2 "in progress"; Change History rows. Edit tool, minimal lines |

Not touched: `create-checkout`, `update-subscription`, `sync-subscription` (410 stubs, ruling "Keep"), the webhook, `BillingSettings.tsx`, `StripeService.ts`, `lib/utils/pricingConfig.ts`, any migration.

---

## 4. Tests

All mocked unit tests in suites the gate already collects, plus one guard that parses about eight files: no measurable CI time added. No network (the Stripe SDK is mocked or refused before construction, as today).

**Mocks added to the three route test files** (reusing each file's `mockBuilder`, `mockRows`, `mockGetUser`): `@/lib/auth` → `getUser` returns `(await mockGetUser()).data.user`, so the existing `mockGetUser` drives both the new routes and the untouched `create-checkout`; `@/lib/supabaseServerAuth` → a client tagged `rls`; `@/lib/supabaseServer` → a client tagged `service`; `@/lib/supabaseClient` → an inert object (`ConfigRepository` imports it at load, and the current `@supabase/ssr` mock has no `createBrowserClient`). `mockBuilder` gains a per-table error, a `maybeSingle` terminal and a call log (client tag, select columns, update payload, filters).

| # | Test | Where |
|---|---|---|
| R-1 | `findStripeBillingRefs`: row returned; no row is `{ data: null, error: null }`; a query error is returned, not thrown, and logged; exact select columns; the only filter is `.eq('user_id', USER)`; terminal `maybeSingle` | repo unit |
| R-2 | `markCancelAtPeriodEnd`: payload keys exactly `['cancel_at_period_end', 'updated_at']` in that order, `true`, ISO `updated_at`; `.eq('user_id', USER)` only; no `.select()`; error path | repo unit |
| R-3 | `clearCancelAtPeriodEnd`: keys exactly `['cancel_at_period_end', 'canceled_at', 'updated_at']`, `false` / `null`; same filter and error checks | repo unit |
| R-4 | Each new method refuses an empty `userId` with an error and never calls `from` | repo unit |
| T-1 | Each of the four: happy path (200, today's body; portal `{ url }`) | route |
| T-2 | Each of the four: 401 without a session, no repository call, no audit | route |
| T-3 | cancel, reactivate, portal: 404 with today's `error` text when there is no row; invoices: 200 empty list | route |
| T-4 | Each of the four: 500 when the subscription read fails (D-4), no Stripe call, no audit, no `details` outside development | route |
| T-5 | Reads go through the `rls` client; the cancel and reactivate updates through `service`, with the exact payload; invoices and portal never touch `service` | route |
| T-6 | invoices: 400 for `limit` of `0`, `101`, `abc`, `1.5`, and for a malformed `starting_after`; no Stripe call. `limit=` empty still means 10 | route |
| T-7 | invoices (D-1): with config `pilot_credit_cost_usd = '0.001'`, an invoice of 500 cents shows 5000 credits (defaults would give 10416); a config read error keeps the defaults and still answers 200; a price of `'0'` gives `pilot_credits: null` | route |
| T-8 | reactivate: 400 when not set to cancel (unchanged); cancel and reactivate: a failed update still answers 200 and logs the error (unchanged) | route |
| T-9 | portal (D-2): a thrown error gives the fixed text with no message outside development; missing key gives 503 (if Q-2 accepted) | C-1 / B-1 files |
| G-1 | Guard: no `route.ts` under `app/api/stripe/**` contains a call to `.from(`, `.rpc(` or `createClient(`. TypeScript AST, so comments and strings do not count (the webhook's `routerPlacement.guard` precedent). Non-vacuous: at least 8 route files found, `webhook/route.ts` among them. Self-test: synthetic snippets with each of the three calls are caught, a comment mentioning them is not | new guard |
| G-2 | `sessionStatusRemoved.guard` keeps both assertions green on the shared walker | moved guard |
| G-3 | Write-lockdown allow-list without the two routes; new-section scope test | QA guard |

Negative controls run once and are recorded in the results: G-1 with one route's old code restored from `main` (fails), then removed.

---

## Task List

- ✅ 1. Ruling doc: slice 1 merged (#747, `faf0d33a`), slice 2 in progress, Change History rows
- ✅ 2. `types.ts` + `index.ts`: `UserSubscriptionStripeBillingRefs`
- ✅ 3. `UserSubscriptionRepository`: the three methods in their own section above the webhook section; R-1 to R-4
- ✅ 4. `lib/credits/pilotCreditPricing.ts`; billing summary imports it; its tests stay green
- ✅ 5. `cancel-subscription` and `reactivate-subscription`
- ✅ 6. `invoices` (Zod, config through the repository)
- ✅ 7. `create-portal`
- ✅ 8. Route tests T-1 to T-9; mocks added to the B-1 and C-1 files
- ✅ 9. Guard G-1; move `sessionStatusRemoved.guard` onto the shared walker (G-2); write-lockdown guard (G-3)
- ✅ 10. Run `npx jest app/api/stripe lib/repositories/__tests__/UserSubscriptionRepository lib/repositories/__tests__/userSubscriptionsWriteLockdown app/api/billing/summary components/settings/__tests__/billingSettingsReadOnly lib/audit/__tests__/stepZeroRegistrations`; confirm the new guard is in `npx jest -c jest.gate.config.js --listTests`; typecheck filtered to touched files (and check it did not crash); `console.*` count still 0; G-1 negative control
- ✅ 11. SA code review, QA, Barak sees the diff, RM commit + PR. The PR lists the intended behaviour changes: D-1 (admin credit price in invoices) and D-4 (a failed subscription read is a 500), plus D-2, D-3 and Q-1/Q-2 as ruled

### Behaviour changes (SA-5; RM pastes this list into the PR)

| # | Route | Before | After |
|---|---|---|---|
| D-1 | `invoices` | The credit figure always used the default price: the config read named the keys as columns of the key/value table, failed, and the error was discarded | Uses the admin-set `pilot_credit_cost_usd`, read through `ConfigRepository` and parsed by the same `pilotCreditPricingFrom` as `GET /api/billing/summary`. A config read error still falls back to the defaults (warning logged). A price that is not a positive finite number gives `pilot_credits: null` instead of a division by it |
| D-2 | `create-portal` | A thrown error answered 500 with the raw `error.message` | 500 `{ success: false, error: 'Failed to create portal session' }`; the message only in `details`, in development only. `catch (error: unknown)` |
| D-3 | `invoices` | `limit` / `starting_after` went to Stripe unvalidated; a bad value became a Stripe error and a 500 | Zod: `limit` integer 1–100 (default 10), `starting_after` optional `in_…` id, max 255. Anything else is 400 `{ success: false, error: 'Invalid request' }` before any read or Stripe call. An empty parameter still counts as absent |
| D-4 | all four | A failed `user_subscriptions` read was treated as "no subscription" (404, or an empty invoice list) | 500 with each route's existing fallback text (`Failed to cancel subscription` / `Failed to reactivate subscription` / `Failed to fetch invoices` / `Failed to create portal session`), error logged, `details` in development only. No Stripe call, no audit entry |
| Q-1 | all four | 401 / 404 / 400 bodies were `{ error }` | Same status and `error` text, plus `success: false` |
| Q-2 | `create-portal` | No Stripe key: 500 with the raw "STRIPE_SECRET_KEY … is not set" text | 503 with the siblings' B-1 text `Billing is not available right now. Please try again later.` |
| SA-5 | `cancel-subscription`, `reactivate-subscription` | A **thrown** error from the `user_subscriptions` UPDATE reached the outer catch: 500 | The repository catches it; the route answers 200 and logs `database update failed`, the same as a returned DB error (consistent with SA Q-6: Stripe already applied the change and the webhook mirror corrects the row) |
| Test-only | `sessionStatusRemoved.guard.test.ts` | Its own private walker skipped `coverage` at every depth | The repo's shared `listSourceFiles`: build output is skipped only at the repo root, so the guard is strictly stricter. No production effect |

Unchanged on purpose: every other status code and `error` text; success bodies; the cancel / reactivate payloads (key order included) and their `.eq('user_id', user.id)`-only filter with no RETURNING; a returned UPDATE error is still 200 + error log (SA Q-6); the audit calls.

### Task 10 results (SA-6)

**Tests.** `npx jest app/api/stripe lib/repositories app/api/billing lib/credits components/settings/__tests__ lib/audit/__tests__/stepZeroRegistrations` (wider than the plan's list: all of `lib/repositories` and `components/settings/__tests__`): **187 suites, 4188 tests, all passed** (155.8 s), in this worktree.

**G-1 negative control.** `app/api/stripe/invoices/route.ts` replaced by its `origin/main` version: the guard went red with three offenders (`createClient(` line 17, `.from(` lines 62 and 74); the self-test stayed green. Slice 2 version restored (byte-compared), guard green again.

**SA-2 control.** `invoices` temporarily changed to `new ConfigRepository()` (default, browser client): `stripeAuditEntries.test.ts` went red, 10 failures (T-1 invoices, the T-7 cases and the `afterEach` browser-client check). Restored, green.

**Guard runtime.** `stripeRoutesNoDirectDb.guard.test.ts`: self-test 69 ms, route scan 432 ms (8 route files parsed); suite wall time 5.4 s locally, most of it ts-jest transform and loading `typescript`, which ten gate suites already load.

**Gate presence.** `npx jest -c jest.gate.config.js --listTests` (2298 files) lists all eight touched or new suites: `stripeRoutesNoDirectDb.guard`, `pilotCreditPricing`, `stripeAuditEntries`, `stripeLazyClient.b1`, `stripeRouteErrors.c1`, `sessionStatusRemoved.guard`, `UserSubscriptionRepository`, `userSubscriptionsWriteLockdown.qa`. None is in `.github/ci/jest-quarantine.json`.

**Typecheck.** `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p tsconfig.json --typeRoots "./types,../../../node_modules/@types"`, whole project, about 12 minutes. It completed: no TS2688, no V8 crash or heap message. The semantic pass ran (1798 pre-existing errors elsewhere, mostly TS2339 / TS2322 / TS7006; the only non-semantic ones are two TS1501 regex-flag errors in unrelated test files). **0 errors in any touched or new file** (filtered on the 4 routes, `app/api/billing/summary`, `UserSubscriptionRepository`, `types.ts`, `index.ts`, `lib/credits/pilotCreditPricing*` and every touched test). ESLint on the touched files: 0 errors, 3 warnings, all already there (the two `as any` casts kept under Q-3, one in `types.ts` outside this change).

**`console.*`.** 0 in every touched or new code file (4 routes, the billing summary route, both repository files, `types.ts`, `index.ts`, `pilotCreditPricing.ts` and all 8 test files). The ruling doc's 2 matches are prose naming the debt in `lib/utils/pricingConfig.ts`, which this slice does not touch.

---

## Open Questions for SA

| # | Question | Dev's proposal |
|---|---|---|
| Q-1 | 401 / 404 / 400 bodies today are `{ error }` without `success: false`. Keep byte-identical, or add `success: false`? | Add it. The screen reads only `response.ok` and `error`, so nothing it shows changes, and the bodies then match CLAUDE.md's error format and the routes' own 500/503 bodies |
| Q-2 | `create-portal` with no Stripe key currently answers 500 with the raw "STRIPE_SECRET_KEY ... is not set" text. D-2 alone turns that into a generic 500. Also give it the siblings' B-1 503? | Yes: one `try` around `getStripeService()`, the same text and test table as B-1. Small, and the four routes then fail the same way |
| Q-3 | Found while reading `invoices` (not in the ruling): it reads `(invoice as any).subscription`, which does not exist on the pinned API version (`lib/payments/invoiceSubscription.ts` documents the same bug elsewhere), so credits from subscription metadata are never used and every row falls back to the amount-based figure. Fold the fix in (use `subscriptionIdFromInvoice`, which also removes the `as any`), or follow-up? | Follow-up, to keep the approved scope exact; this slice adds only a rule-6 comment on the cast pointing to it. If SA prefers to fold it in, it is about 3 lines and one test, and becomes a listed behaviour change |
| Q-4 | Pricing parse: move `pricingFrom` out of the billing summary into `lib/credits/pilotCreditPricing.ts` rather than copy it into `invoices`? | Yes, verbatim. The invoices-side guard against a zero or non-finite price stays in the route, so the summary is unchanged |
| Q-5 | WC-7: cancel and reactivate are money writes with an un-flushed audit (`void log()`). Add the awaited `flush()` here? | Not in this slice (not in the ruling; it would also need `flush` in three hand-rolled audit mocks). Record as a follow-up unless SA rules it in |
| Q-6 | A DB update that fails after Stripe accepted the change still answers 200 and logs. Keep? | Keep. Stripe is the source of truth, the user's change did happen, and the webhook mirror corrects the row. A 500 would invite a second click on an already-applied change |
| Q-7 | `ais_system_config` read access is verified from repo source only (V-4). Want a read-only `pg_policies` check on Staging before merge? | Optional; the billing summary already depends on the same access in production |

---

## SA Review Notes

**Reviewed by SA — 2026-12-06 (workplan review, before implementation)**
**Status:** APPROVED WITH CONDITIONS (SA-1 to SA-6). Implement against them; no re-review of the plan is needed.

### Scope check

| Item | Verdict |
|---|---|
| Four routes, three new `UserSubscriptionRepository` methods, `ConfigRepository.getSystemConfigs` reuse, D-1 to D-4, Zod on `invoices`, `getUser()` + correlationId, G-1 guard, route + repo tests | Matches the ruling §4 "Slice 2 in detail" exactly. No narrowing |
| UPDATE payloads | Verified against source: cancel `{ cancel_at_period_end: true, updated_at }`, reactivate `{ cancel_at_period_end: false, canceled_at: null, updated_at }`, key order kept, filter `.eq('user_id', user.id)` only, no RETURNING. R-2 / R-3 pin them |
| Clients | Reads on the caller's RLS client, the two UPDATEs on the service-role singleton with the S-6 reason in a comment. Correct: S-6 revoked UPDATE from `authenticated` and kept owner SELECT. `invoices` and `create-portal` end with no service role |
| `ConfigRepository` default client | Trap correctly identified (V-2): it defaults to the **browser** client. Always construct it with `ownerClient` server-side. SA-2 makes a regression loud in tests |
| Widening: `lib/credits/pilotCreditPricing.ts` | Allowed. The ruling requires "same defaults and parsing as `GET /api/billing/summary`"; one shared parser is the only way to keep that true. See Q-4 |
| Widening: `sessionStatusRemoved.guard` onto `tests/helpers/guard-file-walk.ts` | Allowed. Test-only, about 15 lines, same folder the slice already edits, and it enforces the existing one-walker rule (identity sweep SA condition G2). Its only effect is stricter (a nested `coverage/` is now scanned). List it in the PR as a test-only change |
| Widening: Q-1, Q-2 | Allowed, small, and listed as behaviour changes (SA-5) |
| `userSubscriptionsWriteLockdown.qa.test.ts` edit | Correct and required: once the routes stop writing, the `toEqual` writer list fails unless they leave it. But on its own the edit weakens the net, because the writes move behind method calls the file-level scan cannot see (the W-4 shape). SA-1 restores it with an exact caller list |
| New methods placed above the CF-5 header | Correct. The webhook section test slices from the CF-5 header to the class end and counts exactly 6; it must stay untouched and green |
| Test mocks for the three route files | Plan is right: `@/lib/auth`, `@/lib/supabaseServerAuth`, `@/lib/supabaseServer`, `@/lib/supabaseClient`. Without the `supabaseClient` mock, `ConfigRepository` crashes at import (the `@supabase/ssr` mock has no `createBrowserClient`). The existing proxy builder already resolves a `maybeSingle()` chain through `then`, so adding an explicit terminal is fine but not load-bearing |
| G-1 guard (AST) | Approved. AST is the `routerPlacement.guard` precedent and ten test files already load `typescript`; one more file parsing eight routes is not a meaningful addition to the gate. Record its runtime in the task 10 results. 8 route files exist today, so the ">= 8, webhook among them" floor is exact |
| CI time | No meaningful addition: unit tests in suites already collected, plus one small guard file |
| `console.*` | 0 in every touched file (V-7). Re-confirm on the final diff |

### Rulings on the open questions

| # | Ruling | Reason |
|---|---|---|
| Q-1 | **Yes**, add `success: false` to the 401 / 404 / 400 bodies; `error` text unchanged | Verified in `BillingSettings.tsx`: it reads only `response.ok`, then `error` (portal, cancel, reactivate) or nothing at all (invoices); no test pins the old bodies |
| Q-2 | **Yes**, `create-portal` with no key answers the siblings' B-1 503, and joins the B-1 route table | `getStripeService()` throws on a missing key; the four routes should fail the same way, and the raw key-name text must not reach the client anyway (D-2) |
| Q-3 | **Follow-up**, comment only now (SA-4) | Fixing it switches on a Stripe call per invoice (up to 100 per page) that has never run; that needs its own design, not a 3-line fold-in |
| Q-4 | **Confirmed**: `lib/credits/pilotCreditPricing.ts`, moved verbatim. Not a new pattern under rule 7 | Extracting a pure helper from a route is ordinary refactoring, not a new architectural pattern. `lib/credits/` is the agent-platform Pilot Credit domain (`rewardService.ts`); `lib/utils/pricingConfig.ts` is wrong because it reads the DB itself and carries 6 `console.*`, so touching it would trigger the conversion duty and widen the slice |
| Q-5 | **Follow-up**, before P-12 (SA-4) | Not in the ruling, and the routes cannot run in production until Stripe keys exist; it also changes three hand-rolled audit mocks (the flush-mock hazard). It must not be forgotten, hence the recorded deadline |
| Q-6 | **Keep** 200 + error log | Stripe is the source of truth and already applied the change; the webhook mirror corrects the row; a 500 invites a second click on an applied change |
| Q-7 | **Run it** (SA-3): one read-only query, before RM opens the PR. Not needed to start coding | The billing summary is not proof: an RLS denial returns zero rows, not an error, so it would silently show defaults. Without the check the PR cannot honestly claim D-1 is fixed in production, which runs on a fresh baseline, not the migration history |

### Conditions

1. **SA-1 — Keep the write lockdown meaningful.** In `userSubscriptionsWriteLockdown.qa.test.ts`, alongside dropping the two routes from the writer list: (a) add a caller test: `markCancelAtPeriodEnd` and `clearCancelAtPeriodEnd` are called from exactly `app/api/stripe/cancel-subscription/route.ts` and `app/api/stripe/reactivate-subscription/route.ts` across `app`, `components`, `hooks`, `lib`, each on the `userSubscriptionRepository` singleton, each with the argument `user.id` (the `run-agent` CreditService test is the precedent). (b) The new-section scope test is bounded by its own header and the CF-5 header: 3 `.from('user_subscriptions')`, 3 `.eq('user_id', userId)`, no `.insert(` / `.upsert(` / `.delete(` / `.rpc(`. (c) Update the allow-list comment on the repository entry to name the two new writes. The CF-5 six-query test is not edited.
2. **SA-2 — Make the browser-client trap loud.** The `@/lib/supabaseClient` mock in the three route test files must **throw** on use (for example `from` throws "browser client used server-side"), not be inert. Then a default-constructed `ConfigRepository` in `invoices` fails the T-1 happy path instead of passing on an empty map.
3. **SA-3 — Q-7 check before the PR.** The main session runs one read-only query on Staging and Production listing the SELECT policies on `public.ais_system_config` and `public.user_subscriptions`, reading roles from `polroles` and the predicate from `polqual` (not policy names). Record the result in this workplan by role and environment name only (no project refs). If `authenticated` cannot read either table in either environment, stop and return to SA. Do not switch the read to the service role on your own.
4. **SA-4 — Record the two follow-ups in the ruling doc.** In the same ruling-doc edit as task 1, add two follow-up rows, both due **before P-12**: Q-3 (invoice credits from subscription metadata never apply; fix through `subscriptionMetadataFromInvoice` in `lib/payments/invoiceSubscription.ts`, the immutable snapshot on the invoice, which needs no extra Stripe call, rather than switching on `subscriptions.retrieve` per invoice) and Q-5 (WC-7 awaited audit flush on cancel and reactivate, with `flush` added to the hand-rolled audit mocks). The route comment on the `as any` cast names the Q-3 follow-up.
5. **SA-5 — Complete behaviour-change list in the PR.** D-1, D-2, D-3, D-4, Q-1, Q-2, plus one the plan does not list: a **thrown** error on the cancel / reactivate UPDATE used to reach the outer catch (500); it is now caught in the repository and answers 200 with an error log. That is consistent with Q-6, but it must be stated. Also list the `sessionStatusRemoved.guard` walker move as test-only.
6. **SA-6 — Results recorded in task 10.** The G-1 negative control (one route's old code restored, guard red, removed), the new guard's runtime, the gate `--listTests` check, the filtered typecheck (confirm it did not crash), and the `console.*` count.

### Optimisation Suggestions (non-blocking)

- G-1: a later `Array.from(...)` or `Buffer.from(...)` in a route would trip the `.from(` rule. Consider exempting calls whose receiver is the bare identifier `Array`, `Buffer` or `Uint8Array`, with one self-test line each. Without that, a false positive later just means editing the guard.
- A three-case co-located unit test for `pilotCreditPricingFrom` (both keys present, a key missing, `'0'`) would pin the parser where it now lives. Route tests already cover it indirectly.

### Approval
[x] Workplan approved, on conditions SA-1 to SA-6. Proceed to implementation.

### SA-3 result (run by the main session, 2026-12-06)

One read-only query on **Staging** and on **Production**, over `pg_policy` (roles from `polroles`, predicate from `polqual`; SELECT and ALL policies) plus `has_table_privilege('authenticated', …, 'SELECT')`. Both environments identical.

| Table | RLS | SELECT path for `authenticated` | Other policies | Result |
|---|---|---|---|---|
| `ais_system_config` | on | permissive SELECT policy to PUBLIC, USING `true`; SELECT grant present | ALL policy to PUBLIC gated on `auth.role() = 'service_role'`; no restrictive policy | The caller's RLS client can read the two price keys |
| `user_subscriptions` | on | three permissive SELECT policies to PUBLIC, USING `auth.uid() = user_id`; SELECT grant present | ALL policy gated on the JWT role being `service_role`; no restrictive policy | The caller can read only their own row |

**Verdict: SA-3 PASSED in both environments.** Reads stay on the caller's RLS client; no service role is needed for them.

### Dev: conditions and suggestions resolved

| # | Resolution |
|---|---|
| SA-1 | `userSubscriptionsWriteLockdown.qa.test.ts`: (a) new caller test: across `app`, `components`, `hooks`, `lib`, the two method names appear only in the two routes and the repository; the calls are exactly `userSubscriptionRepository.markCancelAtPeriodEnd(user.id)` in cancel and `userSubscriptionRepository.clearCancelAtPeriodEnd(user.id)` in reactivate; each route imports the singleton from the repository module and declares no local of that name; the module still exports `new UserSubscriptionRepository()` (service role). (b) new section scope test bounded by `// Legacy billing routes: owner-scoped (legacy Stripe slice 2)` and the CF-5 header: 3 `.from('user_subscriptions')`, 3 `.eq('user_id', userId)`, no insert / upsert / delete / rpc. (c) the repository's allow-list comment names the two new writes; the two routes left the writer list. The CF-5 six-query test is untouched and green |
| SA-2 | The `@/lib/supabaseClient` mock throws on `from` in all three route test files; in `stripeAuditEntries` it also records each use and an `afterEach` asserts none. Proven loud: see the SA-2 control in Task 10 results |
| SA-3 | Run by the main session; recorded above. PASSED |
| SA-4 | Ruling doc: §4 slice 1 row "merged (#747, `faf0d33a`)", slice 2 row "in progress", a Q-3 / Q-5 follow-up table (both due before P-12) under "Slice 2 in detail", two Change History rows. The `as any` comment in `invoices` names follow-up Q-3; the "Not awaited" audit comment in cancel and reactivate names Q-5 |
| SA-5 | "Behaviour changes" list above, including the thrown-UPDATE case (pinned by two T-8 tests) and the test-only walker move |
| SA-6 | Task 10 results above |
| Suggestion: G-1 receivers | `Array.from`, `Buffer.from`, `Uint8Array.from` exempt by bare receiver, one self-test line each |
| Suggestion: parser test | `lib/credits/pilotCreditPricing.test.ts`: both keys present, a key missing (and no config), `'0'` |

### SA Code Review

**Code Review by SA — 2026-12-07**
**Status:** APPROVED. No blocking findings; CR-1 to CR-4 are optional or follow-ups. Code approved for QA.

Reviewed the full uncommitted diff (15 modified, 4 new) against `origin/main` `e671ce3e`, CLAUDE.md rules 1–6 and the security rules, `REPOSITORY_STRATEGY.md`, the `new-repository`, `new-api-route` and `tenant-isolation-guard` skills, and conditions SA-1 to SA-6. Re-ran the slice suites myself: 16 suites, 213 tests, all green (`app/api/stripe/__tests__`, both `UserSubscriptionRepository` suites, both write-lockdown suites, `pilotCreditPricing`, the billing summary route, `stepZeroRegistrations`, `components/settings/__tests__`).

#### What was verified

| Check | Result |
|---|---|
| The two UPDATEs (tenant-isolation-guard) | Same effect as `origin/main`. Cancel `{ cancel_at_period_end: true, updated_at }`, reactivate `{ cancel_at_period_end: false, canceled_at: null, updated_at }`, key order kept, literal payloads built from the clock only, the single filter `.eq('user_id', userId)`, no `.select()` (no RETURNING). The id is `user.id` from `getUser()`; nothing from the request reaches either method. R-2 / R-3 pin the keys, order, filter and absence of a terminal; T-5 pins the same on the route through the `service` client |
| Empty-id refusal | `refuseEmptyUserId` runs before `this.supabase` is touched in all three methods, on `!userId` (covers `''`, and `null` / `undefined` at runtime). A whitespace id still produces a scoped `.eq`, never an unscoped update. R-4 proves `from` is never called |
| Clients | Reads: `new UserSubscriptionRepository(await createAuthenticatedServerClient())` in all four routes. UPDATEs: the `userSubscriptionRepository` singleton (`supabaseServer`), each with the S-6 "SERVICE ROLE, ON PURPOSE" comment. `ConfigRepository` is constructed only with `ownerClient`. `invoices` and `create-portal` import no service role. Leftover `createServerClient` / `createClient` / `supabaseAdmin` / `cookies` in the four routes: none |
| `.single()` to `.maybeSingle()` | Correct and necessary for D-4: with `.single()` a missing row is an error (PGRST116), which would now be a 500 instead of today's 404. With `maybeSingle()` no row stays `data: null` and the 404 / empty list is kept |
| `invoices` | Zod before any read or Stripe call: `limit` coerced integer 1–100, default 10; `starting_after` optional, `^in_[A-Za-z0-9]+$`, max 255; an empty parameter mapped to absent. 400 body is the standard format, `flatten()` in development only. Price through the shared `pilotCreditPricingFrom`; `0`, negative and `NaN` give `pilot_credits: null` (T-7 covers `'0'`, `'-1'`, `'abc'`). Config error is a warning plus defaults. The `as any` cast carries the rule-6 comment naming follow-up Q-3, and the ruling's Q-3 fix (`subscriptionMetadataFromInvoice`) exists in `lib/payments/invoiceSubscription.ts`. The unused `tokensPerPilotCredit` local is gone |
| `create-portal` | 503 with the B-1 text when `getStripeService()` throws; generic `Failed to create portal session` 500 with `details` in development only; `catch (error: unknown)`. B-1 and C-1 tables include it |
| Response bodies | Only D-1 to D-4, Q-1, Q-2 and the SA-5 thrown-UPDATE case change. Success bodies, status codes and `error` texts otherwise identical. `BillingSettings.tsx` reads only `response.ok`, `error` (portal, cancel, reactivate), `url`, and `invoices` / `has_more` / `last_invoice_id`; it sends `limit=10` and a Stripe `in_…` id as `starting_after`, both inside the schema |
| Billing summary | `pricingFrom` moved verbatim (same defaults, same `parseFloat` / `parseInt` with `\|\|` fallback). The route's own tests pass unchanged |
| SA-1 | Caller test is meaningful: any other file in `app`, `components`, `hooks`, `lib` naming either method fails the name list (destructuring or aliasing included), and the call regex pins receiver and argument. Section test is bounded by both headers, comments stripped. The CF-5 six-query test is byte-identical to `origin/main` |
| SA-2 | `@/lib/supabaseClient` mocks throw in all three route test files; `stripeAuditEntries` also asserts no use in `afterEach`. Dev's negative control recorded |
| G-1 AST guard | Uses `listSourceFiles`; cannot pass vacuously (at least 8 files, webhook among them). The exemption applies only when the method is `from` and the receiver is a bare identifier `Array` / `Buffer` / `Uint8Array`, so `supabase.from(`, `client?.from(`, `(await x()).from(` and `supabaseServer.from(` are all caught. Every non-test `.ts` under `app/api/stripe/` is a `route.ts`, so the `route.ts` filter leaves nothing out today |
| `sessionStatusRemoved.guard` | On the shared walker; a missing top-level dir still yields no files (`existsSync`); `.git` stays skipped through `SKIP_ANY_DEPTH`. Both assertions green |
| Standards | `console.*`: 0 in every touched or new file. Pino with `{ err }`, `correlationId` child logger in all four routes (the `new-api-route` template form). Audit calls unchanged and non-blocking |
| Line endings | The index holds LF for every touched file; `core.autocrlf=true` normalises on add, so the warnings are only about the working copy. `git diff --numstat` matches `git diff -w --numstat` except one moved blank line in `create-portal`: no whole-file rewrite, nothing will churn on commit. New files are LF |
| Ruling doc | 148 to 157 lines (+11 / -2): the slice 1 and slice 2 status cells, the Q-3 / Q-5 follow-up table, two Change History rows. No truncation. No project refs, keys, emails or S-A detail in it or in this workplan; environments named by role |

#### Code Review Comments

| # | Where | Finding | Priority |
|---|---|---|---|
| CR-1 | `app/api/stripe/__tests__/stripeRoutesNoDirectDb.guard.test.ts:55-60` | The guard does not list `createServerClient(`, the hand-rolled cookie client this slice removed from all four routes. A route that brought it back only for auth would pass, and the `getUser()` convention would not be pinned (any `.from(` on that client is still caught). Optional: add it to the forbidden callees with one self-test line, in this PR or the next touch. **Not taken in this slice (main session, 2026-12-07):** the three kept 410 stubs (`create-checkout`, `sync-subscription`, `update-subscription`) still build `createServerClient(` for their auth check, so the one-line addition would fail the guard; converting them is outside the ruling's slice 2 scope. Follow-up: move the stubs to `getUser()`, then forbid `createServerClient(` | Low (follow-up) |
| CR-2 | `lib/repositories/__tests__/userSubscriptionsWriteLockdown.qa.test.ts:24-38` | Already there before this slice: this file keeps a private walker that skips `coverage` at every depth (the QA D3 class the shared walker fixes). Not widened here; candidate for the same move `sessionStatusRemoved.guard` got, in a later test-only change | Low (follow-up) |
| CR-3 | `app/api/stripe/cancel-subscription/route.ts:106`, `reactivate-subscription/route.ts` audit call | The WC-7 awaited flush is still absent on these two money writes. Ruled out of scope (Q-5) and recorded in the ruling doc, due before P-12. Noted only so the PR states it | Info |
| CR-4 | `invoices`, `create-portal` | Both read all three Stripe reference columns although each needs one. Server-only, never in a response; one shared read method is the simpler design. No change | Info |

#### Optimisation Suggestions

- None beyond CR-1.

#### Code Approved for QA: Yes

## QA Testing Report

**QA — 2026-12-07**
**Test mode:** full
**Strategy used:** A + B (Jest unit and mocked-integration route tests; no live DB, no Stripe, no browser). The slice changes no UI, so no manual browser check (D) applies
**Focus:** api, security (tenant scoping, client choice), schema (Zod on `invoices`)
**Skipped:** E2E / browser (no UI change); live Stripe (no keys in any environment, B-1)
**Input source:** TL trigger message (no `## QA Test Scope` block in this workplan)

### Environment

Worktree `peaceful-mccarthy-4c7c41`, branch `fix/legacy-stripe-routes-repositories`, base `origin/main` `e671ce3e`, slice uncommitted (15 modified + 4 new files). Windows 11, Git Bash, local `npx jest` (default `jest.config.js`, which loads `tests/jest-no-network.ts`). `ALLOW_TEST_NETWORK` unset. SA code review (above) was already approved when QA ran.

### Commands and results

| # | Command | Result |
|---|---|---|
| 1 | `npx jest app/api/stripe lib/repositories/__tests__/UserSubscriptionRepository.test.ts lib/repositories/__tests__/userSubscriptionsWriteLockdown.qa.test.ts lib/credits app/api/billing components/settings/__tests__` | **33 suites, 728 tests, all passed** (55.3 s). No failure, so no `origin/main` comparison needed |
| 2 | Same command with `NO_NETWORK_RECORD_DIR=<scratchpad>` | 33 / 728 passed again. The recorder was live in all 7 workers (7 `alive-w*` files) and wrote **0 refusal files**: no test in scope tried to reach the network |
| 3 | `npx jest -c jest.gate.config.js --listTests` | All 8 touched or new suites are collected by the gate (`stripeRoutesNoDirectDb.guard`, `pilotCreditPricing`, `stripeAuditEntries`, `stripeLazyClient.b1`, `stripeRouteErrors.c1`, `sessionStatusRemoved.guard`, `UserSubscriptionRepository`, `userSubscriptionsWriteLockdown.qa`) |
| 4 | Guard runtime (`--verbose`) | `stripeRoutesNoDirectDb.guard`: self-test 215 ms, route scan 967 ms on a loaded machine (Dev measured 69 / 432 ms). Small; it loads `typescript`, which other gate suites already load |
| 5 | `grep -c "console\."` on the 4 routes, billing summary route, repository, `pilotCreditPricing.ts` | 0 in each |

### Coverage against CLAUDE.md

| Requirement | Test | Result |
|---|---|---|
| `findStripeBillingRefs`: happy, no row, error returned + logged, exact columns, only `.eq('user_id')`, `maybeSingle` | `UserSubscriptionRepository.findStripeBillingRefs (R-1)` (3 tests) | ✅ Pass |
| `markCancelAtPeriodEnd` / `clearCancelAtPeriodEnd`: exact payload and key order, ISO `updated_at`, only `.eq('user_id')`, no RETURNING; returned error; thrown error caught | `UserSubscriptionRepository.$method (R-2 / R-3)` (3 tests × 2 methods) | ✅ Pass |
| Empty `userId` refused before any query, all three methods | `legacy billing methods refuse an empty user id (R-4)` | ✅ Pass |
| Happy path, each of the four routes | `stripeAuditEntries` › `T-1: happy path` (4 tests) | ✅ Pass |
| 401, each route (no repo call, no Stripe, no audit) | `stripeAuditEntries` › `$name` › `T-2` (× 4) | ✅ Pass |
| 404 no subscription (cancel, reactivate, portal); invoices 200 empty | `T-3: no subscription row` (3 + 1) | ✅ Pass |
| 500 on subscription read error, each route | `$name` › `T-4 (D-4)` (× 4) | ✅ Pass |
| Invoices 400 on bad `limit` / `starting_after` | `T-6 (D-3)` (7 bad cases, empty-means-absent, valid pass-through) | ✅ Pass |
| `pilotCreditPricingFrom` pure parser | `lib/credits/pilotCreditPricing.test.ts` | ✅ Pass |

No coverage gap against the CLAUDE.md minimums (happy + 401 + 400 per route, a test per repository method).

### Behaviour changes, each pinned by a named test

| # | Pinned by | Result |
|---|---|---|
| D-1 invoices uses the admin price | `T-1` › `invoices → 200 … priced at the admin-set credit cost` (500 cents at `0.001` = 5000, defaults would give 10416); `T-7` › `reads the two keys from ais_system_config as key/value rows, on the caller's client`; `no config row keeps the default price`; `a config read error keeps the defaults, logs a warning and still answers 200`; `a price of '0' / '-1' / 'abc' gives pilot_credits: null` | ✅ |
| D-2 portal thrown error → fixed text | `stripeRouteErrors.c1` › `create-portal: 500 with the fixed fallback, no details, no thrown message` (asserts the secret message is absent and was logged) | ✅ |
| D-3 invoices Zod | `T-6 (D-3)` (above) | ✅ |
| D-4 failed read → 500 | `$name` › `T-4 (D-4)` × 4 (no Stripe call, no audit, no `details`, error logged with `userId`) | ✅ |
| Q-1 `success: false` on 401 / 404 / 400 | `T-2` (`{ success: false, error: 'Unauthorized' }`), `T-3`, `T-8` › `reactivate → 400 …` | ✅ |
| Q-2 portal 503 without a Stripe key | `stripeLazyClient.b1` › `$path` table now includes `create-portal`: module loads with no key, answers 503 with the B-1 text, no `details`, no audit | ✅ |
| SA-5 thrown UPDATE → 200 + error log | `T-8` › `%s: a thrown DB update now answers 200 and logs (behaviour change, SA-5)` × 2; repo: `a thrown client error is caught and returned, never rethrown (SA-5)` × 2 | ✅ |
| Returned UPDATE error → 200 + error log (unchanged, SA Q-6) | `T-8` › `%s: a failed DB update after Stripe succeeded still answers 200 and logs (SA Q-6)` × 2 | ✅ |
| Reads on RLS client, writes on service role, invoices / portal never on service role | `$name` › `T-5` × 4; `T-5: the writes run on the service role, with the exact payload` × 2 | ✅ |
| SA-2 browser-client trap | `afterEach` in the slice 2 block asserts no browser-client use; Dev's SA-2 control showed it goes red | ✅ |
| Test-only walker move | `sessionStatusRemoved.guard` green on the shared walker | ✅ |

### Negative controls (tree restored after each)

| # | Mutation | Expected | Observed |
|---|---|---|---|
| a | `app/api/stripe/cancel-subscription/route.ts` replaced by its `origin/main` version | G-1 guard red | ✅ Red: 3 offenders, `createClient(` line 16, `.from(` lines 56 and 100; self-test still green. Restored, `cmp` identical |
| b1 | New temp file `app/api/billing/qaTmpSa1Probe.ts` calling `userSubscriptionRepository.markCancelAtPeriodEnd(id)` | SA-1 caller test red | ✅ Red: the probe file appeared in the caller list. File deleted |
| b2 | In the cancel route, `markCancelAtPeriodEnd(user.id)` → `markCancelAtPeriodEnd(userSub.stripe_customer_id as string)` | SA-1 caller test red (wrong id on a service-role write) | ✅ Red: the call-text diff names the new argument. Restored, `cmp` identical |
| c | `updated_at` dropped from the `markCancelAtPeriodEnd` payload in the repository | A repository unit test red | ✅ Red in two places: `markCancelAtPeriodEnd (R-2 / R-3) › writes exactly the literal payload …` and route `T-5 … cancel-subscription`. Restored, `cmp` identical |

Proof of restore: `sha256sum` of all 17 changed / new code and test files taken before the controls, re-checked after: all OK. `git status --short` identical before and after; `git diff --stat` identical (15 files, +1031 / −264). Only this workplan changed (this section).

### Edge cases run once (temporary test file, deleted after; not added to the suite)

A copy of `stripeAuditEntries.test.ts` with one extra `describe`, run with `-t`, then removed: **21 / 21 passed**.

| Input | Result |
|---|---|
| `limit=` alone; `starting_after=` alone | 200, `limit: 10`, `starting_after: undefined` (already pinned combined in T-6) |
| `limit=1`, `limit=100` (bounds) | 200, passed through |
| `limit=-5`, `limit=%20` (a space) | 400, no read, no Stripe call |
| `limit=1e1` | 200 as `limit: 10` (`z.coerce` leniency; in range, harmless) |
| `limit=5&limit=abc` | 200, first value used (`searchParams.get`) |
| `starting_after=in_`, `starting_after=IN_abc` | 400 |
| `starting_after=in_abc` | 200, passed through |
| price `''` | default price (10416) |
| price `'Infinity'`, `'NaN'` | `pilot_credits: null` |
| price `'1e-3'`, `' 0.001'` | 5000 |
| only `tokens_per_pilot_credit` in config | default price (10416) |
| invoice `amount_paid: 0` | `pilot_credits: null` |
| D-4 read error with `NODE_ENV=development` (portal) | 500 with `details: 'timeout'` (development only, as specified) |
| Row present, `stripe_subscription_id: null` | cancel 404, reactivate 404, no Stripe call |
| Row present, `stripe_customer_id: null` | portal 404; invoices 200 empty list |

### Issues Found

#### Bugs (must fix before commit)
None.

#### Performance Issues (should fix)
None. The guard parses 8 route files in under 1 s.

#### Edge Cases (nice to fix, non-blocking)
1. **Edge-case inputs not pinned in the suite** — each passed when QA ran it once (table above), but none is a permanent test: `limit=` and `starting_after=` each on their own (only the combination is pinned), a row present with a null Stripe id (cancel / reactivate / portal 404, invoices empty list), the `details` field on a D-4 read error in development, and an `'Infinity'` price. Optional: adding three or four of these lines to `T-3` / `T-6` / `T-7` would pin them. Low.
2. **`limit` coercion is lenient** — `z.coerce.number()` accepts `1e1` (10) and would accept `0x10` (16). Always within 1–100, so Stripe gets a valid integer; mentioned only so nobody is surprised. No action.
3. **Guard blind spot already raised by SA as CR-1** (`createServerClient(` not matched). Not repeated here; QA agrees it is optional because any query on such a client still needs `.from(`, which the guard catches.

### Final Status
- [x] All acceptance criteria pass — ready for commit (PASS WITH NOTES: three non-blocking edge-case notes, no bug)
- [ ] Issues found — Dev must address before commit

## Commit Info

**Release:** PR open, not merged (2026-12-07). Branch `fix/legacy-stripe-routes-repositories`, [PR #758](https://github.com/AgentsPilot/neuronforge/pull/758), no auto-merge (Barak OKs the merge separately).

| Commit | Content |
|---|---|
| `45a1c04e` | refactor(credits): pilot-credit price parser into `lib/credits` |
| `197d72bf` | refactor(stripe): the four routes onto repositories (slice 2) |
| `ec742757` | test(stripe): no-direct-DB guard + shared walker in `sessionStatusRemoved.guard` |
| `1c4991c7` | docs(workplans): this workplan and ruling status |
| `6786d399` | merge of `origin/main` (`29112aef`), no conflicts; slice suites re-run after it: 33 suites / 728 tests passed |

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-06 | Created (Dev) | Workplan for ruling slice 2 on `fix/legacy-stripe-routes-repositories`. Source checks V-1 to V-8 settled; 7 questions for SA. No code yet |
| 2026-12-06 | SA workplan review | APPROVED WITH CONDITIONS SA-1 to SA-6. Q-1, Q-2, Q-4, Q-6 yes as proposed; Q-3, Q-5 follow-ups due before P-12, recorded in the ruling doc; Q-7 read-only policy check required before the PR |
| 2026-12-06 | SA-3 result recorded | Main session's read-only policy query on Staging and Production: `authenticated` can read both tables (own row only on `user_subscriptions`); PASSED |
| 2026-12-06 | Implemented (Dev) | Tasks 1–10 done against SA-1 to SA-6 and both suggestions; behaviour-change list and Task 10 results recorded. Uncommitted, awaiting SA code review |
| 2026-12-07 | SA code review | APPROVED, code approved for QA. UPDATE payloads and filters match `origin/main`, clients correct, SA-1 to SA-6 met; slice suites re-run green (16 suites, 213 tests). CR-1 (optional `createServerClient(` in the guard), CR-2 (lockdown test's private walker, follow-up), CR-3 / CR-4 info only |
| 2026-12-07 | QA testing | PASS WITH NOTES. 33 suites / 728 tests green; 0 network refusals recorded; all 8 suites in the gate. Negative controls a, b1, b2, c all went red and the tree was restored byte-identical. 21 one-off edge cases passed; 3 non-blocking notes, no bug |
| 2026-12-07 | CR-1 deferred (main session) | The three kept 410 stubs still use `createServerClient(` for auth, so forbidding it would fail the guard; recorded as a follow-up (stubs to `getUser()`, then forbid it). Ready for Barak's diff review |
| 2026-12-07 | Committed, PR opened (RM) | `45a1c04e`, `197d72bf`, `ec742757`, `1c4991c7` + merge of `origin/main` `6786d399` on `fix/legacy-stripe-routes-repositories`; [PR #758](https://github.com/AgentsPilot/neuronforge/pull/758). Not merged; no auto-merge |
