# Legacy Stripe Routes: Repository Ruling

> **Last Updated**: 2026-12-07

## Overview

Barak asked (2026-12-06) whether the agent-platform billing routes under `app/api/stripe/` should move their database access behind `lib/repositories/` (CLAUDE.md rule 1) or stay as they are. This is the SA ruling for all nine routes. It is a ruling only: no code changes with it. Production launches 2026-12-07 with purchases off and no Stripe keys, so none of these routes is on the launch path, and **nothing in this ruling lands before launch**. The ruling also records one security finding outside the nine routes, found while tracing the webhook (§5), which matters more than the consistency debt.

Evidence base: `origin/main` at da535b53. `cancel-subscription`, `reactivate-subscription` and `invoices` were read from the unmerged launch fix B-1 (`fix/stripe-lazy-client`, 6c03cda6), which changes their Stripe client and error text but no database access. Related open item: OI-F in [BUSINESS_OS_LLM_AUDIT_TRAIL_REQUIREMENT.md](/docs/requirements/BUSINESS_OS_LLM_AUDIT_TRAIL_REQUIREMENT.md).

---

## 1. Verdict in one table

| Route | Direct DB calls | Client | Scope and where the id comes from | Tenant risk | Ruling |
|---|---|---|---|---|---|
| `cancel-subscription` | 2: `user_subscriptions` SELECT + UPDATE | module-level service-role `createClient` | `.eq('user_id', user.id)`, session id | None | **Migrate before Stripe goes live** (slice 2, after B-1) |
| `reactivate-subscription` | 2: `user_subscriptions` SELECT + UPDATE | service role | same | None | **Migrate before Stripe goes live** (slice 2) |
| `invoices` | 2: `user_subscriptions` SELECT; `ais_system_config` SELECT (global) | service role | session id; global table, no user scope by design | None (but see D-1) | **Migrate before Stripe goes live** (slice 2) |
| `create-portal` | 1: `user_subscriptions` SELECT | cookie (RLS) client | `.eq('user_id', user.id)`, session id | None | **Migrate before Stripe goes live** (slice 2) |
| `session-status` | 0 | none (Stripe only) | `session_id` from the query string, **no auth** | No DB risk; disclosure (S-B, §5) | **Delete** (slice 1) |
| `create-checkout` | 0 (410 stub) | cookie client, auth only | none | None | **Keep** |
| `update-subscription` | 0 (410 stub) | cookie client, auth only | none | None | **Keep** |
| `sync-subscription` | 0 (410 stub) | cookie client, auth only | none | None | **Keep** |
| `webhook` | 0 in the route (CF-5). Via helpers: see §3 | `supabaseServer`, handed to 4 helpers | legacy handlers: `metadata.user_id` on a signed **platform** event | Low | **Keep** (route is compliant); optional slice 3 retires dead legacy handlers |

**Why "before Stripe goes live", not now.** All four live routes take the account from the session and scope every statement to it. There is no tenant-isolation risk to fix, only rule-1 debt plus four small bugs (D-1 to D-4, §2). In production they cannot do anything useful until Stripe keys exist. Landing code on the eve of launch for a consistency gain is the wrong trade. They must be clean before P-12 (plan payments go-live), when they become reachable with real money.

**Why not delete the four live routes.** They are still called by the agent-platform billing screen (`components/settings/BillingSettings.tsx`, mounted at Settings > Billing, also reached via `/v2/billing`). P-10 kept them on purpose for the remaining legacy subscriptions (TK-1, still open). Deleting them means retiring that screen, which is a product decision, not an SA one. If Barak decides to retire it before Stripe goes live, slice 2 becomes "delete the four routes and their screen controls" in the same slot.

---

## 2. What was verified

| Claim | Status |
|---|---|
| Query counts above (`.from(`/`.rpc(`), on main and on B-1 | Verified (source) |
| Every id in the four live routes comes from `auth.getUser()`, never from the body or query | Verified (source) |
| The service role is **needed** for the cancel and reactivate UPDATEs: the S-6 migration `20261001_user_subscriptions_write_lockdown.sql` revokes INSERT/UPDATE/DELETE on `user_subscriptions` from `anon` and `authenticated` | Verified (migration source) |
| The SELECTs do **not** need it: `create-portal` and `GET /api/billing/summary` already read the table with the user's RLS client | Verified (source) |
| `ais_system_config` is key/value (`config_key`, `config_value`) | Verified from repo DDL and from `ConfigRepository.getSystemConfigs`; not checked against the live schema |
| Callers: `BillingSettings.tsx` calls `create-portal`, `cancel-subscription`, `reactivate-subscription`, `invoices`. Nothing in the app calls `session-status` | Verified (grep of `origin/main`) |
| Production has no legacy Stripe subscriptions, so these routes would answer 404 or an empty list there | **Inferred** (production is a fresh baseline; TK-1 is unrecorded) |

### Bugs found in the four live routes (fixed by slice 2)

| # | Route | Bug | Priority |
|---|---|---|---|
| D-1 | `invoices` | Selects `pilot_credit_cost_usd, tokens_per_pilot_credit` as **columns** of the key/value `ais_system_config`. PostgREST rejects the whole select, the error is discarded, and the defaults are always used, so the admin price is ignored. This is the known phantom R-21 ([ADMIN_BOS_CLEANUP_REQUIREMENT.md](/docs/requirements/ADMIN_BOS_CLEANUP_REQUIREMENT.md) S2-4) | Medium |
| D-2 | `create-portal` | Returns raw `error.message` to the client in production (e.g. a missing-key message), and `catch (error: any)`. B-1 fixed this class in the three sibling routes, not here | Low |
| D-3 | `invoices` | `limit` and `starting_after` are read from the query with no Zod (rule 2). A bad `limit` becomes a Stripe error and a 500 | Low |
| D-4 | all four | A failed `user_subscriptions` read is treated as "no subscription" (404 or empty list) because the error is discarded | Low |

---

## 3. The webhook, under tenant-isolation-guard

The route has no query of its own (CF-5, 51 → 0). Its four legacy handlers act on the service role for an account named by `metadata.user_id`, which is the case the `tenant-isolation-guard` skill covers.

| Handler | Writes (service role) | Reachable? | Can the id be chosen by an attacker? |
|---|---|---|---|
| `handleInvoicePaymentFailed` | `user_subscriptions` UPDATE, `billing_events` INSERT | **No.** The plan resolver decides every platform `invoice.payment_failed` (deny or flow) and never returns "not ours" (CF-5 FU-1) | n/a |
| `handleCheckoutCompleted` (boost-pack branch) | `user_subscriptions` UPDATE (balance), `credit_transactions` INSERT, `boost_pack_purchases` INSERT, then `QuotaAllocationService` | Effectively no: its only creator, `StripeService.createBoostPackCheckout`, has no caller since P-10 (FU-2) | Only by a **platform** payment session carrying legacy keys. No current code creates one (see below) |
| `handleSubscriptionUpdated` | `user_subscriptions` UPDATE (status mirror) | Yes, for legacy subscriptions | No (same reasoning) |
| `handleSubscriptionDeleted` | `user_subscriptions` UPDATE, `billing_events` INSERT | Yes, for legacy subscriptions | No (same reasoning) |

**Why the risk is low (verified):**

1. **Signature first.** No handler runs before `constructWebhookEvent` succeeds against one of the two configured webhook secrets.
2. **Platform events only.** All four are reached only when `event.account` is absent (`!isConnectEvent`). A connected account's events carry `event.account`, so a business cannot reach them with metadata it wrote.
3. **Only our server writes that metadata on platform objects.** Every other checkout creator (`payments/create-checkout`, invoice payment link, public invoice pay, `website/checkout`, the Stripe plugin) creates the session **on the connected account**. The Business OS plan and boost sessions use their own marker keys and never `user_id` (`stripeMetadataKeys.ts`, C-3).
4. **Each write is user-scoped** to that id: the `UserSubscriptionRepository` legacy methods, and `StorageService` / `ExecutionService` (via `QuotaAllocationService`), are all `.eq('user_id', userId)`. No upsert, no trigger fan-out, no spread payload.

**Residual hazard (low):** the boost-pack branch still turns platform session metadata (`credits`) into balance. If future code ever creates a platform payment session carrying `user_id` + `purchase_type` + `credits`, it would grant credits. Slice 3 removes it.

**Helper queries still outside repositories** (rule-1 debt, not in this ruling's scope to migrate):

| Helper | Direct queries | Used by |
|---|---|---|
| `pilotCreditsToTokens` (`lib/utils/pricingConfig.ts`) | 1 `ais_system_config` SELECT (correct key/value form); 6 `console.*` | boost-pack branch only |
| `QuotaAllocationService` → `StorageService`, `ExecutionService` | 2 SELECT + 2 UPDATE on `user_subscriptions`; 10 + 10 + 6 `console.*` | boost-pack branch only |
| `confirmPackageOnPayment` | 4 `.from(` sites | Connect `invoice.paid`, on our own invoice row after the owner check; not legacy |
| `resolveAccountOwner` (`stripeAccountContext.ts`) | repositories plus direct reads | Connect ownership check; not legacy |
| `StripeService.getOrCreateCustomer` / `createBoostPackCheckout` | 5 `.from(` sites | **No caller.** Kept for a possible boost revival (Credits Boost Q14), pinned by the lockdown guard |

The Connect handlers were not re-audited here. Their write-by-write analysis and the fixes for F-1, F-2 and F-4 are in [BUSINESS_OS_WEBHOOK_CONNECT_REPOSITORIES_WORKPLAN.md](/docs/workplans/BUSINESS_OS_WEBHOOK_CONNECT_REPOSITORIES_WORKPLAN.md) §5 and the FIX1, FIX1B and FU5 workplans.

---

## 4. Slices

One PR each, in this order. All land **after launch** and **before P-12** (live Stripe in production). None adds CI time beyond its own unit tests.

| # | Scope | Changes | Tests | Depends on | Size |
|---|---|---|---|---|---|
| 1 | **Delete `session-status`** — *merged ([PR #747](https://github.com/AgentsPilot/neuronforge/pull/747), `faf0d33a`, [workplan](/docs/workplans/LEGACY_STRIPE_SLICE1_SESSION_STATUS_DELETE_WORKPLAN.md))* | Remove `app/api/stripe/session-status/`. Update the two docs that list it (P-10 workplan table, reuse plan L-7, whose "adapt" intent the Business OS checkout return marker appears to cover; Dev confirms in the workplan) | Guard: the route file is absent and nothing under `app/`, `components/`, `hooks/`, `lib/` names `/api/stripe/session-status` | Nothing; no overlap with B-1 | 0.5 d |
| 2 | **Live legacy billing routes onto repositories** (`cancel-subscription`, `reactivate-subscription`, `invoices`, `create-portal`) — *merged (2026-12-07, `ec964c96`, [PR #758](https://github.com/AgentsPilot/neuronforge/pull/758), [workplan](/docs/workplans/LEGACY_STRIPE_SLICE2_ROUTES_REPOSITORIES_WORKPLAN.md))* | See below | See below | **B-1 merged first.** Branch from `main` after it; it edits the same three files | 1–1.5 d |
| 3 | **Retire dead legacy webhook handlers** (FU-1, FU-2), *optional* — *assigned to Offir, 2026-12-07 (see "Remaining work" below)* | Delete `handleInvoicePaymentFailed` and the boost-pack branch of `handleCheckoutCompleted`. This removes the webhook's last uses of `pilotCreditsToTokens` and `QuotaAllocationService`. Update `routerPlacement.guard` (RD-16) and the P-0 harness snapshot | Guard and harness updated; the existing platform and Connect characterisation suites stay green | **Barak's yes.** Credits Boost Q14 kept the boost branch revivable, and RD-16 keeps the dunning handler until its owner agrees. If the answer is no, keep both; nothing else changes | 1 d |

**Slice 2 in detail**

Repositories, reused or extended (no new repository):

| Repository | Method | Kind | Notes |
|---|---|---|---|
| `UserSubscriptionRepository` | `findStripeBillingRefs(userId)` | new | `stripe_subscription_id, stripe_customer_id, cancel_at_period_end`, `.eq('user_id')`, `.maybeSingle()`; not-found is `data: null`, a read error is an error (fixes D-4) |
| `UserSubscriptionRepository` | `markCancelAtPeriodEnd(userId)` | new | payload exactly `{ cancel_at_period_end: true, updated_at }` |
| `UserSubscriptionRepository` | `clearCancelAtPeriodEnd(userId)` | new | payload exactly `{ cancel_at_period_end: false, canceled_at: null, updated_at }` |
| `ConfigRepository` | `getSystemConfigs(['pilot_credit_cost_usd', 'tokens_per_pilot_credit'])` | existing | key/value read, same defaults and parsing as `GET /api/billing/summary` (fixes D-1) |

The new methods follow the file's existing `RepositoryResult` style (try/catch, Pino), not `LegacyWebhookResult`, which exists only to keep the webhook's behaviour byte-identical. Payloads are built field by field; nothing comes from the request.

Route changes:

- Auth via `getUser()` from `@/lib/auth`; a `correlationId` child logger. Delete the module-level service-role `createClient` and the hand-rolled cookie client.
- Reads use `new UserSubscriptionRepository(await createAuthenticatedServerClient())` and the same for `ConfigRepository`, as the billing summary does. The two UPDATEs use the default (service-role) singleton, with a comment saying why: S-6 revoked UPDATE from `authenticated`. `invoices` and `create-portal` then need no service role at all.
- `invoices`: Zod on the query, `limit` an integer 1–100 defaulting to 10, `starting_after` an optional invoice id (fixes D-3).
- `create-portal`: production gets a generic error and development gets details; `catch (error: unknown)` (fixes D-2).
- **Intended behaviour changes, listed in the PR:** `invoices` now uses the admin-set credit price instead of the defaults (D-1), and a failed subscription read is a 500 instead of 404 or an empty list (D-4).

Tests (CLAUDE.md coverage):

- Unit, `UserSubscriptionRepository`: each new method, happy path and error path. Assert `.eq('user_id', id)` and the exact payload key set.
- Route, all four: happy path, 401 without a session, 404 when there is no subscription, 500 on a read error. `invoices` also gets a 400 for a bad `limit`. Extend `app/api/stripe/__tests__/stripeAuditEntries.test.ts` instead of duplicating its mocks.
- Guard: no `createClient(`, `.from(` or `.rpc(` in any `app/api/stripe/**/route.ts`.

Follow-ups found in slice 2 (SA workplan review, SA-4). Both are due **before P-12**:

| # | Follow-up | Fix |
|---|---|---|
| Q-3 | `invoices` reads `(invoice as any).subscription`, which does not exist on the pinned Stripe API version, so credits from subscription metadata never apply and every row falls back to the amount-based figure | Read the immutable snapshot on the invoice through `subscriptionMetadataFromInvoice` in `lib/payments/invoiceSubscription.ts`. No extra Stripe call; do **not** switch on a `subscriptions.retrieve` per invoice |
| Q-5 | `cancel-subscription` and `reactivate-subscription` are money writes whose audit entry is not flushed (`void log()`, WC-7) | Add the awaited audit `flush()`, and `flush` in the hand-rolled audit mocks of the three route test files |

**Remaining work: assigned to Offir (2026-12-07).** Barak handed every open legacy billing item below to Offir by email (Barak copied). Slices 1 and 2 are merged; this ruling's own work is done. Start none of these elsewhere unless Offir hands one back.

| # | Item | Due | Source |
|---|---|---|---|
| Q-3 | Invoice credits from subscription metadata never apply (above) | Before P-12 | Slice 2 SA-4 |
| Q-5 | Audit flush on cancel and reactivate (above) | Before P-12 | Slice 2 SA-4 |
| CR-1 | Move the three kept 410 stubs (`create-checkout`, `sync-subscription`, `update-subscription`) from the hand-rolled `createServerClient(` to `getUser()`, then add `createServerClient(` to `stripeRoutesNoDirectDb.guard.test.ts` | Low | Slice 2 SA code review |
| CR-2 | Move `userSubscriptionsWriteLockdown.qa.test.ts` off its private file walker onto `tests/helpers/guard-file-walk.ts` | Low | Slice 2 SA code review |
| Slice 3 | Decide whether to retire the dead legacy webhook handlers (FU-1, FU-2; also removes S-C), then do it or record "keep" | Decision first | §4 slice 3 |

---

## 5. Security findings

| # | Where | Finding | Priority |
|---|---|---|---|
| **S-A** | Website checkout metadata (Connect path) | Outside the nine routes. Details are tracked privately and fixed in its own cycle; they stay out of tracked text until the fix lands | **High.** Must be fixed before Connect payments run in production. Not exploitable at launch (no Stripe keys) |
| **S-B** | `app/api/stripe/session-status` | **Unauthenticated read.** It returns the payer's email and payment status for any platform checkout session id, with no session check and no Zod, and puts raw error text in the response. Session ids show up in return URLs (browser history, shared links). No caller exists | Medium. Removed by slice 1, before Stripe goes live |
| S-C | webhook boost-pack branch | Latent: platform session metadata becomes balance (§3) | Low. Slice 3 if approved |

S-A goes to TL for a TS/Dev fix cycle of its own. It does not belong to these slices.

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-06 | Created | SA ruling on Barak's question about the nine `app/api/stripe/` routes: 3 keep, 1 delete, 4 migrate before Stripe goes live (after B-1), webhook keep with optional dead-handler retirement; security findings S-A (High), S-B, S-C |
| 2026-12-06 | Slice 1 built, not merged (Dev) | Barak approved starting slice 1. Route deleted, guard `sessionStatusRemoved.guard.test.ts` added, reuse plan L-7 and P-10 workplan §2.2 noted. L-7 confirmed: the Business OS return marker, server re-read and nightly `bos-billing-reconcile` cover the escape hatch. Uncommitted, awaiting SA review |
| 2026-12-06 | Slice 1 approved; S-A trimmed | SA review + QA approved slice 1 and Barak approved the diff. S-A cut to a pointer in §5: an open weakness stays out of a public repo until its fix lands |
| 2026-12-06 | Slice 1 committed, PR opened (RM) | `bd9b4399` on `fix/legacy-stripe-session-status-delete`, [PR #747](https://github.com/AgentsPilot/neuronforge/pull/747). Merges after the 2026-12-07 launch |
| 2026-12-06 | Slice 1 merged; slice 2 in progress | Slice 1 merged (#747, `faf0d33a`). Slice 2 started on `fix/legacy-stripe-routes-repositories`; SA approved its workplan with conditions SA-1 to SA-6 |
| 2026-12-06 | Slice 2 follow-ups recorded (SA-4) | Q-3 (invoice credits from subscription metadata) and Q-5 (WC-7 audit flush on cancel and reactivate), both due before P-12, in §4 under "Slice 2 in detail" |
| 2026-12-07 | Slice 2 committed, PR opened (RM) | `45a1c04e`, `197d72bf`, `ec742757`, `1c4991c7` on `fix/legacy-stripe-routes-repositories`, [PR #758](https://github.com/AgentsPilot/neuronforge/pull/758). Not merged |
| 2026-12-07 | Slice 2 merged; remaining work assigned to Offir | Slice 2 merged (#758, `ec964c96`). Barak assigned the open items (Q-3, Q-5, CR-1, CR-2, the slice 3 decision) to Offir by email; table "Remaining work" in §4 |
