# Admin Identification & Access

> **Last Updated**: 2026-12-13

## Overview

This document describes how AgentPilot identifies **platform admins/operators** — the small, trusted group with elevated, cross-tenant visibility (initially just the platform owner). It defines the authoritative source of truth (`admin_users`), the repository/service that every component uses to answer "is this user an admin?" and "who are the admins?", how admins are bootstrapped, and the open follow-ups.

It exists because, before this work, the system had **no trustworthy admin signal** and every `/api/admin/*` route relied on the service-role key with no caller check. This is the prerequisite (Q1) for the [Admin Agent Health Dashboard](/docs/requirements/ADMIN_AGENT_HEALTH_DASHBOARD_REQUIREMENT.md).

---

## Table of Contents

1. [As-Built State — read this first](#as-built-state--read-this-first)
2. [Why not `profiles.role`](#why-not-profilesrole)
3. [Agreed Design](#agreed-design)
4. [Architecture at a Glance](#architecture-at-a-glance)
5. [Data Model](#data-model)
6. [Components](#components)
7. [Runtime Flows](#runtime-flows)
8. [Lifecycle Scenarios](#lifecycle-scenarios)
9. [How to Use It](#how-to-use-it)
10. [Bootstrapping Admins](#bootstrapping-admins)
11. [Open Items / Follow-ups](#open-items--follow-ups)
12. [Security Notes](#security-notes)
13. [Change History](#change-history)

---

## As-Built State — read this first

> **The admin surface is now unified for enforcement, and still duplicated in
> implementation.** Every `/api/admin/*` handler is behind an admin check and
> every `/admin` page is guarded on the server. What is NOT finished: 6 handlers
> reach the same answer through their own hand-rolled check instead of the
> canonical gate.
>
> This section is kept deliberately blunt about the gap, because the previous
> version of it described an *intended* end state and a reader would have
> concluded the system was protected when it was not.

**Coverage is proved by CI, not by this document.** The `Admin authz surface guard`
(see [CI enforcement](#ci-enforcement)) scans every `app/api/admin/**/route.ts` on every
PR and fails, as a required check on `main`, when a handler has no `requireAdmin` call
outside the parked exemption list. That run is the source of truth for "is every admin
handler gated?". This document deliberately keeps **no hand-maintained totals**: they
drifted every time a route landed without a doc edit, and they proved nothing the guard
does not already prove on each build. For a figure, run the guard or count the route
files.

### What is true

| Claim | Status |
|---|---|
| There is **one** canonical gate for API routes — `requireAdmin` (`lib/admin/requireAdminRoute.ts`) | ✅ True |
| It derives admin identity **only** from `admin_users`, via `AdminAccessService` | ✅ True |
| It fails closed, answers **401** signed-out / **403** non-admin, and never 500s on an authorization outcome | ✅ True |
| No app-code access decision reads `profiles.role` — a repo-wide sweep returns **zero** hits | ✅ True, and CI rule R4 keeps it that way |
| **Every `/api/admin/*` handler requires an admin.** All via `requireAdmin` except the 6 parked handlers (register rows 1, 3–7) that use their own equivalent check. **Zero open.** | ✅ **True while the guard is green** (slices 2 + 3 of the unification). R1 fails the build on any other handler without `requireAdmin` |
| **Every `/admin` page is protected on the server**, by inheritance from `app/admin/layout.tsx` | ✅ **True while the guard is green** (since slice 5, 2026-09-21). R6 fails the build if the layout's first statement is not the page guard, and R8 if a server-rendered entry point under `app/admin/**` does not guard itself |
| A **new** admin route cannot ship ungated | ✅ **True.** `Admin authz surface guard` is a **required status check** on `main` with `enforce_admins` and `strict` — a red guard blocks the merge |
| A **new** `/admin` page is protected before its author writes a line of it | ✅ True — it renders as `children` of the guarded layout; there is no per-page opt-out |

### What is NOT true, stated plainly

The point of this table is to stay as rigorous about not over-claiming *now*, with
the work mostly done, as it was when the work had barely started.

| Tempting claim | Reality |
|---|---|
| ~~"There is one way to validate that a caller is a platform admin"~~ | **Still not literally true in use.** One way exists, is canonical and is CI-enforced for new code — but **6 handlers still hand-roll their own `AdminAccessService` check** (7 until `audit-trail` was converted on 2026-09-25). They are *correct*; they are not *the one way*. Slice 4 (de-duplication) is **PARKED**. Until it lands, "one way" describes the standard, not the codebase. |
| ~~"The admin surface is fully hardened"~~ | Every handler is gated, but most still construct a **service-role client inline**, bypassing RLS and the repository layer. **Gated, not isolated** — see Open Item 9. And **26 of 44 files** still return a raw error `.message` to the client with no `NODE_ENV` guard (Open Item 7). |
| ~~"The admin Settings screen has been retired"~~ | **Still false, differently since 2026-10-02.** The screen is **not retired**: `app/admin/settings/page.tsx` ("Admin users" in the sidebar) is now a **truthful, read-only list** of who can open admin: the active rows of `admin_users`, the only source of access since 2026-12-06 (the `ADMIN_EMAILS` grant was removed). Its only request is `GET /api/admin/admins`. The two management routes (`settings/admin-users`, `settings/platform-users`) are **deleted** (ADMIN_BOS_CLEANUP slice 1, folding in admin-authz slice 7). There is **no add, remove or role control** anywhere: adding or removing an admin is SQL, see [Bootstrapping Admins](#bootstrapping-admins). The old `system_settings_config.admin_users` key still holds rows that nothing reads or writes. |
| ~~"The page guard makes the admin pages secure"~~ | The page guard is **defence-in-depth**; the **API gate is the security boundary**. Three escapes remain, by construction rather than oversight: **E1** a `route.ts` under `app/admin/` is not wrapped by layouts (zero exist; CI rule R3 keeps it so); **E2** layouts do not re-render on client-side soft navigation, so the guard runs on entry to the subtree and on full loads; **E3** admin content served from a URL outside `/admin` is outside the boundary. |
| ~~"The guard proves every gate actually runs"~~ | R1 proves a gate is **present**, not that it runs **first** or runs at all. The handlers gated by 2026-09-21 were verified by hand and by the oracle; those added since only by their own route tests — measured, not enforced. See [Known gaps in the guard itself](#known-gaps-in-the-guard-itself) and Open Item 8. |
| ~~"A refused admin access is recorded"~~ | **Only on three surfaces.** Since 2026-10-01 the shared gates write one `audit_trail` row with `action = SECURITY_UNAUTHORIZED_ACCESS` when they answer "no": `requireAdmin` (`lib/admin/requireAdminRoute.ts`), `requireAdminPage` (`lib/admin/requireAdminPage.ts`) and the refused act-as (`lib/server/route-identity.ts`). The **6 hand-rolled handlers above record NOTHING on refusal** — `agents`, `business-os/llm-usage`, `business-os/llm-usage/businesses`, `chat-usage`, `users/[id]/audit-logs`, `users/[id]/login-stats`. So filtering `/admin/audit-trail` by that action shows refusals on the counted surfaces only; an empty result means "nothing was refused on those three", never "nobody probed". Anonymous callers are also not recorded (401, no identity to refuse), and a refusal caused by the admin check **throwing** is deliberately not recorded either. Closing this is part of the **parked slice 4** conversion, which is also the only thing that can shorten the list of six. |
| ~~"The published counts cannot drift"~~ | The equality caps stop the exemption lists getting **longer**. Nothing forces an entry to be deleted when its handler is gated, so the figures can still drift **conservatively** — understating how much is gated (OI-22). |

### Every admin handler and its state

The unit is the **handler**, not the file: slice 1 gated write verbs and left read
verbs open in the *same* files, so a file-level table would have been misleading.
That asymmetry is gone now — every row below is gated — but the handler remains
the right unit for the register.

Rows 1–72 keep their original numbering so older references still resolve; later rows are numbered in the order they were registered. Struck-through rows are handlers that were deleted (rows 47–49 on 2026-10-02; rows 57, 59, 60 and 61 on 2026-10-16; rows 115–117 on 2026-10-30; row 38 on 2026-11-27). A route without a row here is a missing note, not an ungated route: the guard decides that.

| # | Route | Verb | State | Note |
|---|---|---|---|---|
| 1 | `agents` | `GET` | 🟡 inline | Correct behaviour, hand-rolled `AdminAccessService` check (was slice 4). |
| 2 | `audit-trail` | `GET` | ✅ gated | `requireAdmin` since 2026-09-25 (admin reorganisation slice 2c changed the route, so it was converted; R1/R2 caps 7 → 6). The read itself is still an inline service-role client (OI-9). |
| 3 | `business-os/llm-usage` | `GET` | 🟡 inline | Correct behaviour, hand-rolled `AdminAccessService` check (was slice 4). |
| 4 | `business-os/llm-usage/businesses` | `GET` | 🟡 inline | Correct behaviour, hand-rolled `AdminAccessService` check (was slice 4). |
| 5 | `chat-usage` | `GET` | 🟡 inline | Correct behaviour, hand-rolled `AdminAccessService` check (was slice 4). |
| 6 | `users/[id]/audit-logs` | `GET` | 🟡 inline | Correct behaviour, hand-rolled `AdminAccessService` check (was slice 4). |
| 7 | `users/[id]/login-stats` | `GET` | 🟡 inline | Correct behaviour, hand-rolled `AdminAccessService` check (was slice 4). |
| 8 | `agent-generation-config` | `GET` | ✅ gated | `requireAdmin` |
| 9 | `agent-generation-config` | `PUT` | ✅ gated | `requireAdmin` |
| 10 | `ais-config` | `GET` | ✅ gated | `requireAdmin` |
| 11 | `ais-config` | `POST` | ✅ gated | `requireAdmin` |
| 12 | `ais-weights` | `PUT` | ✅ gated | `requireAdmin` |
| 13 | `ais-weights/combined` | `PUT` | ✅ gated | `requireAdmin` |
| 14 | `ais-weights/creation` | `PUT` | ✅ gated | `requireAdmin` |
| 15 | `backfill-embeddings` | `GET` | ✅ gated | `requireAdmin` |
| 16 | `backfill-embeddings` | `POST` | ✅ gated | `requireAdmin` |
| 17 | `boost-packs` | `DELETE` | ✅ gated | `requireAdmin` |
| 18 | `boost-packs` | `GET` | ✅ gated | `requireAdmin` |
| 19 | `boost-packs` | `POST` | ✅ gated | `requireAdmin` |
| 20 | `boost-packs` | `PUT` | ✅ gated | `requireAdmin` |
| 21 | `calculator-config` | `PUT` | ✅ gated | `requireAdmin` |
| 22 | `dashboard` | `GET` | ✅ gated | `requireAdmin` (redundant since Money M-8, BD-34: kept and gated; its only caller is the redundant Platform dashboard page) |
| 23 | `dashboard` | `HEAD` | ✅ gated | `requireAdmin` (redundant since Money M-8, BD-34; as row 22) |
| 24 | `execution-stats` | `GET` | ✅ gated | `requireAdmin` |
| 25 | `execution-tiers` | `DELETE` | ✅ gated | `requireAdmin` |
| 26 | `execution-tiers` | `GET` | ✅ gated | `requireAdmin` |
| 27 | `execution-tiers` | `POST` | ✅ gated | `requireAdmin` |
| 28 | `execution-tiers` | `PUT` | ✅ gated | `requireAdmin` |
| 29 | `helpbot-config` | `GET` | ✅ gated | `requireAdmin` |
| 30 | `helpbot-config` | `PUT` | ✅ gated | `requireAdmin` |
| 31 | `memory-config` | `GET` | ✅ gated | `requireAdmin` |
| 32 | `memory-config` | `PUT` | ✅ gated | `requireAdmin` |
| 33 | `memory-consolidation` | `GET` | ✅ gated | `requireAdmin` |
| 34 | `memory-consolidation` | `POST` | ✅ gated | `requireAdmin` |
| 35 | `messages` | `GET` | ✅ gated | `requireAdmin` |
| 36 | `messages/[id]` | `DELETE` | ✅ gated | `requireAdmin` |
| 37 | `messages/[id]` | `PATCH` | ✅ gated | `requireAdmin` |
| ~~38~~ | ~~`messages/[id]/replay`~~ | ~~`POST`~~ | 🗑 deleted 2026-11-27 | Contact inbox standard D-4: no caller since Reply left the Messages screen (D-14 (b)). Was gated by `requireAdmin`. The file is gone (404) |
| 39 | `migrate-labels` | `POST` | ✅ gated | `requireAdmin` |
| 40 | `onboarding-config` | `GET` | ✅ gated | `requireAdmin` |
| 41 | `onboarding-config` | `PUT` | ✅ gated | `requireAdmin` |
| 42 | `onboarding-users` | `GET` | ✅ gated | `requireAdmin` |
| 43 | `orchestration-config` | `GET` | ✅ gated | `requireAdmin` |
| 44 | `orchestration-config` | `PUT` | ✅ gated | `requireAdmin` |
| 45 | `reward-config` | `GET` | ✅ gated | `requireAdmin` |
| 46 | `reward-config` | `POST` | ✅ gated | `requireAdmin` |
| ~~47~~ | ~~`settings/admin-users`~~ | ~~`GET`~~ | 🗑 deleted 2026-10-02 | ADMIN_BOS_CLEANUP slice 1, folding in admin-authz slice 7. Was gated by `requireAdmin`; its GET wrote to `system_settings_config.admin_users`, a store that grants nothing. |
| ~~48~~ | ~~`settings/admin-users`~~ | ~~`POST`~~ | 🗑 deleted 2026-10-02 | Idem. |
| ~~49~~ | ~~`settings/platform-users`~~ | ~~`GET`~~ | 🗑 deleted 2026-10-02 | Idem. It listed every auth user for the old add form. |
| 50 | `storage-stats` | `GET` | ✅ gated | `requireAdmin` |
| 51 | `storage-tiers` | `DELETE` | ✅ gated | `requireAdmin` |
| 52 | `storage-tiers` | `GET` | ✅ gated | `requireAdmin` |
| 53 | `storage-tiers` | `POST` | ✅ gated | `requireAdmin` |
| 54 | `storage-tiers` | `PUT` | ✅ gated | `requireAdmin` |
| 55 | `system-config` | `GET` | ✅ gated | `requireAdmin` |
| 56 | `system-config` | `PUT` | ✅ gated | `requireAdmin` |
| ~~57~~ | ~~`system-config/pricing`~~ | ~~`DELETE`~~ | 🗑 deleted 2026-10-16 | AI model price review slice 6 (MP-FR-11, Q9): the hard delete of a price row. Next.js now answers 405 |
| 58 | `system-config/pricing` | `GET` | ✅ gated | `requireAdmin` |
| ~~59~~ | ~~`system-config/pricing`~~ | ~~`POST`~~ | 🗑 deleted 2026-10-16 | Idem: create a price row directly. 405 |
| ~~60~~ | ~~`system-config/pricing`~~ | ~~`PUT`~~ | 🗑 deleted 2026-10-16 | Idem: the per-row Edit. 405 |
| ~~61~~ | ~~`system-config/pricing/sync`~~ | ~~`POST`~~ | 🗑 deleted 2026-10-16 | Idem: Sync, which copied a built-in list over the live prices. The file is gone (404) |
| 62 | `system-limits` | `PUT` | ✅ gated | `requireAdmin` |
| 63 | `token-usage` | `GET` | ✅ gated | `requireAdmin` |
| 64 | `token-usage` | `HEAD` | ✅ gated | `requireAdmin` |
| 65 | `token-usage/drill-down` | `GET` | ✅ gated | `requireAdmin` |
| 66 | `token-usage/stats` | `GET` | ✅ gated | `requireAdmin` |
| 67 | `ui-config` | `GET` | ✅ gated | `requireAdmin` |
| 68 | `ui-config` | `POST` | ✅ gated | `requireAdmin` |
| 69 | `user-emails` | `POST` | ✅ gated | `requireAdmin` |
| 70 | `users` | `GET` | ✅ gated | `requireAdmin` |
| 71 | `users` | `HEAD` | ✅ gated | `requireAdmin` |
| 72 | `users/[id]/stats` | `GET` | ✅ gated | `requireAdmin` |
| 73 | `business-os/entitlements/accounts/[accountId]` | `GET` | ✅ gated | `requireAdmin` (added before 2026-09-25, first registered then) |
| 74 | `business-os/entitlements/accounts/[accountId]` | `POST` | ✅ gated | `requireAdmin` (idem). Since credits boost slice 6b (2026-10-10) it also takes `set_boost_cap` / `end_boost_cap` (one account's top-up spending limit, $1 to $1,500 per 30 days from configuration): own account 403, platform account 409, tenant 404, plan row 409, a reason required; audited `BOS_BOOST_CAP_OVERRIDE_SET` / `_ENDED` on the operator-only `business_os_account_plan`, flushed; a repeated identical set writes nothing and audits nothing. No new handler |
| 75 | `business-os/entitlements/launch` | `POST` | ✅ gated | `requireAdmin` (idem) |
| 76 | `business-os/entitlements/plans` | `GET` | ✅ gated | `requireAdmin` (idem) |
| 77 | `business-os/entitlements/shadow-report` | `GET` | ✅ gated | `requireAdmin` (idem) |
| 78 | `business-os/llm-settings` | `GET` | ✅ gated | `requireAdmin` (idem) |
| 79 | `business-os/llm-settings/ledger` | `GET` | ✅ gated | `requireAdmin` (idem) |
| 80 | `business-os/accounts/[accountId]/summary` | `GET` | ✅ gated | `requireAdmin`, new in admin reorganisation slice 2b (the Businesses panel) |
| 81 | `health-summary` | `GET` | ✅ gated | `requireAdmin`, gated from birth in admin reorganisation slice 4 (the Health landing). Reads across all accounts (audit counts, Business OS AI spend) through admin-only repository methods; returns counts and sums only |
| 82 | `archiving` | `GET` | ✅ gated | `requireAdmin` first statement, new in Admin Archiving slice 1 (read-only overview; position pinned by its route test I-10) |
| 83 | `archiving/runs` | `POST` | ✅ gated | `requireAdmin` first statement, new in Admin Archiving slice 2b (starts or continues an archive run; refused with 409 while runs are switched off). Position pinned by its route test P-15; in `adminGate.writes` |
| 84 | `jobs-queues` | `GET` | ✅ gated | `requireAdmin` first statement, new in admin reorganisation slice 5 (the Scheduled jobs & queues page: the cron run record and the six queue tables, read-only, counts and timestamps only). 401/403 before 400 pinned by its route test |
| 85 | `business-os/credits/report` | `GET` | ✅ gated | `requireAdmin` first statement, new in credit deduction slice 4a (the operator cost report on the Charge checks page (`/admin/finance/charges`; until Money M-5 the "Costs & credits" tab of `/admin/business-os-llm`)). A deliberate cross-account, read-only read of the credit ledger; 401/403 before 400/409, with no read on any of them, pinned by its route test |
| 86 | `business-os/credits/leak-check` | `GET` | ✅ gated | `requireAdmin` first statement, new in credit deduction slice 4b (the on-demand leak check: the "Run leak check" button on the Charge checks page (`/admin/finance/charges`; until Money M-5 the "Costs & credits" tab of `/admin/business-os-llm`)). A deliberate cross-account, read-only comparison of `token_usage` with the credit ledger, window at most 7 days; 401/403 before 400/409, with no read on any of them, pinned by its route test. Its nightly twin is the cron `/api/cron/credit-leak-check` (fail-closed `CRON_SECRET`, not an admin route) |
| 87 | `admins` | `GET` | ✅ gated | `requireAdmin` first statement, new in ADMIN_BOS_CLEANUP slice 1 (the read-only "Admin users" page). Read-only list of the active `admin_users` rows (since 2026-12-06 the whole list: the `ADMIN_EMAILS` fields were removed with the grant). Reads `AdminUserRepository.listActive()`, not the access service (guard R2, and the service's list returns an empty list on a database error). A failed read is a 500, never an empty list. Response built by explicit field picking (no `id`, `user_id`, `granted_by`); logs counts only. Position pinned by its route test R-9 and by `adminGate.writes`. The app gates and the database predicate `is_platform_admin()` read the same table and always agree |
| 88 | `business-os/invites` | `GET` | ✅ gated | `requireAdmin` first statement (`invites/route.ts:79`). Gated from birth by the Business OS invite signup work; registered 2026-10-02 (doc only) so the register matches the measured census |
| 89 | `business-os/invites` | `POST` | ✅ gated | `requireAdmin` first statement (`invites/route.ts:136`). Idem |
| 90 | `business-os/invites/[inviteId]/revoke` | `POST` | ✅ gated | `requireAdmin` first statement (`revoke/route.ts:34`). Idem |
| 91 | `jobs-queues/drain` | `POST` | ✅ gated | `requireAdmin` first statement, new in ADMIN_BOS_CLEANUP slice 7d ("Drain now" on `/admin/jobs-queues`). Runs one Business OS queue's drain now, the same function its cron runs, awaited, `maxDuration = 60`. A deliberate cross-account action: it processes, and may send, due items for every account. Strict Zod `{ queue, reason }`; 401/403 before 400, with no body read, no drain and no audit row on any of them (route test G-1..G-6, `adminGate.writes`). One write-ahead `BOS_QUEUE_DRAIN_STARTED` row per press, flushed before the drain. Never calls a cron URL, reads `CRON_SECRET` or records a cron run |
| 92 | `jobs-queues/items` | `GET` | ✅ gated | `requireAdmin` first statement, new in ADMIN_BOS_CLEANUP slice 7a (the read-only queue item list on `/admin/jobs-queues`). A deliberate cross-account read: one page (50 rows, at most 20 pages) of one queue's items in one state, through `AdminJobsQueuesRepository.listQueueItemsAllAccounts` (service role, exact per-table column list). Metadata only: business name, item id, fixed kind and status labels, due time, attempts, age, and the re-send / cancel marks from the shared `queueItemEligibility`. Never returns an account id, timezone, raw kind, error text, skip reason, payload or any contact, invoice or booking id. Strict Zod `{ queue, state, page }`; 401/403 before 400 with nothing read (route test G-1..G-6). Read-only: no write and no audit row, as `jobs-queues#GET` |
| 93 | `business-os/credits/accounts/[accountId]` | `GET` | ✅ gated | `requireAdmin` first statement, new in credit deduction slice 11c (the Credits block of the Businesses panel at `/admin/users`). A deliberate cross-account, read-only read of ONE account's credits: plan allowance and its deciding layer, used, plan left, over plan, extra credits and the account's lots with their take-backs; credits only, no combined figure. Account only from the path (lower-cased), after 400 / 409 `platform_account` / the tenant check (500 / 404), with no read on any of them; service-role reads through `lib/business-os/credits/adminCreditPositionDeps.ts`, each scoped `.eq('user_id', accountId)`. No write, no audit row (a plain read). Pinned by its route test |
| 94 | `business-os/ai-activity` | `GET` | ✅ gated | `requireAdmin` first statement (`ai-activity/route.ts`). Gated from birth by Admin AI Activity slice B1a (PR #195, the Activity tab of `/admin/business-os-llm`): a deliberate cross-account, read-only read of the credit ledger, one row per Business OS AI action. Order: `requireAdmin` (401/403), repeated key (400), strict Zod (400), platform account (409), then the reads; the window is required. No audit row (a plain read; one `info` log with the admin id and counts). Registered 2026-10-04 (doc only) on merging `origin/main` into credit deduction slice 11c, so the register matches the measured census |
| 95 | `jobs-queues/items/action` | `POST` | ✅ gated | `requireAdmin` first statement, new in ADMIN_BOS_CLEANUP slice 7b ("Cancel item" on the queue item list). The first admin **write** to a live queue row: closes one waiting, failed, dead-lettered or orphaned item for good, through `AdminQueueActionsRepository.cancelQueueItemAllAccounts` (service role, cross-account by design; its only permitted caller, pinned by a source guard). Strict Zod `{ queue, itemId, action: 'cancel', expected: { status, attempts }, reason }`, strict at both levels, so no account id can be sent; the owner is always the row's own `user_id`, read on the server. One compare-and-set UPDATE on `id` + `user_id` + `status` + `attempts` (+ `claimed_at IS NULL` for an orphaned in-progress row), `count: 'exact'`, won only on exactly one row; anything that moved in between is a 409. One `BOS_QUEUE_ITEM_CANCELLED` audit row per successful cancel, after the win and before the response, written against the item's account and owner-hidden (`bos_queue_item` is `'operator'`, migration 20261035). 401/403 before 400 with nothing read or written (route test G-1..G-6, `adminGate.writes`). Never sends, drains or emits a payment event. **Slice 7c adds `action: 'retry'`** ("Retry item") on the same handler: puts one **failed** item back to `pending` for exactly one more claim by its own queue, through `AdminQueueActionsRepository.retryQueueItemAllAccounts`. One compare-and-set on `id` + the row's own `user_id` + `status = 'failed'` + `attempts` + `sent_at IS NULL` + the queue's window bound (`scheduled_at >= retryAt − 72 h` for reminders, `created_at >= now − 72 h` for lead replies and insight actions, `briefing_date = today` in the row's zone), `count: 'exact'`. Never on payment automations; never resets `attempts`; the client cannot send a time, owner or account. The reminder's next sending-hours time comes from `PaymentReminderService.nextSendableAt` via `lib/admin/jobs/reminderRetryTime.ts`. One `BOS_QUEUE_ITEM_RETRIED` audit row per successful retry, same rules as the cancel. No new handler |
| 96 | `business-os/ai-activity/drill-down` | `GET` | ✅ gated | `requireAdmin` (`drill-down/route.ts`). Gated from birth by Admin AI Activity slice B2a (`5457e520`, the drill-down drawer of the Activity tab): one Business OS AI action's charge, the other charges of its grouping id on its account, their corrections and audit entries. The action id is the only input; account and grouping id are read from the charge row. Read-only, no audit row (one `info` log with ids and counts). Registered 2026-10-04 (doc only) by admin delete AD-1b, so the register matches the measured census |
| 97 | `users/[id]/deletion/preview` | `POST` | ✅ gated | `requireAdmin` first statement, new in admin delete AD-1b (the read-only deletion preview behind the Businesses page `/admin/users`). A deliberate cross-account **read** of ONE admin-selected account: what deleting its business would remove and keep, and every refusal R-1…R-8, through `lib/business-os/purge/AdminDeletionPreview.ts` (repositories only; service role documented at each). The target comes only from the path (Zod uuid, lower-cased, 400 before any lookup); the body must be empty or `{}` (strict Zod, so a `userId` is a 400); level and options are fixed server-side. 404 for an unknown account, 500 when the identity read fails. **Nothing is deleted**: no destructive call (the only RPC is the existing null-id existence probe, SA D-2). Since AD-2a it may return a signed `commitToken` for row 98 (never logged; the audit row carries `tokenMinted` only). A POST only so the shared gate oracle covers it (`adminGate.writes`, read-only POST). One `BUSINESS_DELETION_PREVIEWED` audit row (`info`) per answered request, admin as user and actor, bounded flush. 401/403 before 400 with nothing read (route test, `adminGate.writes`). Logs carry ids only |
| 98 | `users/[id]/deletion/commit` | `POST` | ✅ gated | `requireAdmin` first statement, new in admin delete AD-2a: an admin deletes ONE business at the Purge level, through the one purge orchestrator (`runPurgeCommit`, admin arm) via `lib/business-os/purge/AdminDeletionCommit.ts` (repositories only; service role documented at each). **DESTRUCTIVE once active; shipped INACTIVE**: the `ADMIN_BUSINESS_DELETE_ENABLED` off switch (server-only, default off) refuses 409 `admin_delete_disabled` before anything is read, and the held `purge_business_data` makes the orchestrator refuse `rpc_not_applied` before any snapshot. The target comes only from the path (Zod uuid, lower-cased, 400 before any lookup); the body is strict `{ token, confirmText }` (a `userId`, `level` or `options` is a 400); level and options are fixed server-side and bound into the HMAC preview token (actor, target, confirm kind, fingerprint, 10-minute TTL). Fresh admin re-check of the actor and R-1…R-8 twice (before the run and immediately before the RPC). Every refusal writes an admin-owned `BUSINESS_DATA_PURGE_BLOCKED` row (bounded flush); the write-ahead `BUSINESS_DELETION_STARTED` and the outcome `BUSINESS_DATA_PURGED` are confirmed writes (`writeNow`), admin as user and actor. 401/403 before 400 with nothing read (route test, `adminGate.writes`). Logs carry ids and codes only, never the token |
| 99 | `test-account-cleanup/check` | `GET` | ✅ gated | `requireAdmin` first statement. Gated from birth by the test-account cleanup OX-1r (2026-10-07): the Danger Zone panel's "configured?" probe; answers `{ configured }` only. Registered 2026-10-09 (doc only) by credits boost slice 4b.2, so the register matches the measured census |
| 100 | `test-account-cleanup/check` | `POST` | ✅ gated | `requireAdmin` first statement (OX-1r): the read-only check of one test account through the secret-gated cleanup function in check mode (the function sets its own transaction read-only). Strict Zod `{ email, tag }`; 503 when the second secret is not set. Not audited (BQ-5). Registered 2026-10-09 (doc only) |
| 101 | `test-account-cleanup/delete` | `POST` | ✅ gated | `requireAdmin` first statement (OX-1r): **DESTRUCTIVE once the second secret is set and the function applied**: removes one TEST account completely, login included, through the secret-gated function (guards G-1…G-19 inside it). Strict Zod `{ email, tag, confirmEmail }`; 503 off switch. Success audited inside the function; refusals write `BUSINESS_TEST_ACCOUNT_REMOVAL_REFUSED`. Registered 2026-10-09 (doc only) |
| 102 | `business-os/credits/boost/reconcile` | `POST` | ✅ gated | `requireAdmin` first statement, new in credits boost slice 4b.2 (SA C-5): runs the boost reconcile pass now, the same pass the nightly `bos-billing-reconcile` cron runs (stuck purchases credited, expired or failed from Stripe's own answer; open disputes re-read; missing receipt links filled), awaited, 45 s deadline, `maxDuration = 60`. A deliberate cross-account action by design: every effect runs through the row-locked, idempotent 2b functions on the purchase's own id and account; lots are never touched. The body must be empty or `{}` (strict Zod), so no account, purchase or mode can be sent; 401/403 before 400 with nothing read, run or audited (route test G-1…G-6, `adminGate.writes`). One write-ahead `BOS_BOOST_RECONCILE_TRIGGERED` row per press, flushed before the pass, on a **system** entity (the run id, the admin as user and actor; SA C-7: never a purchase). Never calls the cron URL, reads `CRON_SECRET` or records a cron run. Counts only in the response and the log. The button is slice 6's; since Admin Layout LF-4c it lives on Scheduled jobs & queues ("Reconcile top-ups now (all accounts)", in the Billing reconcile row), not in the Businesses drawer. Route and request unchanged |
| 103 | `business-os/credits/accounts/[accountId]/boost` | `GET` | ✅ gated | `requireAdmin` first statement, new in credits boost slice 6a (the "Credit top-ups" block of the Businesses panel at `/admin/users`, FR-38, R-12). A deliberate cross-account, **read-only** read of ONE admin-selected account: its boost purchases in both Stripe modes (at most 50 each, ids only for Stripe), its spending limit (the configured default, the active admin override) and the last 20 limit changes. The 11c order: `requireAdmin` (401/403) → Zod uuid (400) → lower-case + `resolveAccountId` → platform account 409 → tenant check (500 / 404) → the reads. The account comes only from the path; no body is read and the query string is ignored. Every read goes through the boost repository scoped `.eq('user_id', accountId)`; no `…ForWebhook` finder (a source guard). Pinned payload keys (no email, secret or receipt link). No write and no audit row (a plain read); one `info` log with ids, statuses and counts. Pinned by its route test |
| 104 | `business-os/finance` | `GET` | ✅ gated | `requireAdmin` first statement (`finance/route.ts:118`). Gated from birth by the Business OS finance page (slice 4a, `0acb460b`); registered 2026-10-14 (doc only) by the AI model price review slice 3 re-count, so the register matches the measured census |
| 105 | `business-os/test/take-credits` | `POST` | ✅ gated | `requireAdmin` first statement (`take-credits/route.ts:83`). Gated from birth by the test harness take-credits tool (TC-1, `4bf75291`); registered 2026-10-14 (doc only), idem |
| 106 | `model-pricing/manual-entries` | `POST` | ✅ gated | `requireAdmin` first statement, new in AI model price review slice 3: an admin records a provider's new model price by hand. Strict Zod (prices as decimal strings, official https source never fetched); stores a **pending** line only through the service-role RPC `ai_price_submit_pending`, which repeats the `admin_users` check; writes no live price and changes no charge. Audited `AI_PRICE_MANUAL_ENTRY` with `logAndFlush`. 401/403 before the body is read, pinned by its route test |
| 107 | `model-pricing/comparison` | `GET` | ✅ gated | `requireAdmin` first statement, new in AI model price review slice 3: read-only comparison of what we charge today versus the newest pending provider price, with coverage colours and the Business OS areas using each model. Takes no query parameter (400). No audit (a read). 401/403 before any read, pinned by its route test |
| 108 | `model-pricing/fetch-runs` | `POST` | ✅ gated | `requireAdmin` first statement, new in AI model price review slice 5: "Check provider prices". Takes no input (an empty strict Zod object, 400 otherwise), so no URL can be supplied; fetches only the two pinned public URLs (OpenAI's pricing page, LiteLLM's list), refuses a second check within 60 s (409). Stores **pending** lines only, through the service-role RPC `ai_price_submit_pending` (`fetch`), which repeats the `admin_users` check; writes no live price and changes no charge. Audited `AI_PRICE_FETCH_RUN` with `logAndFlush`. 401/403 before the body is read or anything is fetched, pinned by its route test |
| 109 | `model-pricing/fetch-runs` | `GET` | ✅ gated | `requireAdmin` first statement, new in AI model price review slice 5: the "Check provider prices" status (per source, the last run, last success and last failure, SA SC-12). Takes no query parameter (400). Reads only through `AiPriceProposalRepository`. No audit (a read). 401/403 before any read, pinned by its route test |
| 110 | `business-os/test/plan-test-clock` | `POST` | ✅ gated | `requireAdmin` first statement (`plan-test-clock/route.ts:85`). Gated from birth by plan payments P-6a.1 (`be3eab13`, the test-mode test clock attach); registered 2026-10-16 in AI model price review slice 6 (SA SC6-7) |
| 111 | `model-pricing/apply` | `POST` | ✅ gated | `requireAdmin` first statement, new in AI model price review slice 8: **the one in-app writer of live AI model prices**. Strict Zod (line ids and the admin's own reasons only; an injected admin id, price or margin is 400). The write is the service-role function `ai_price_apply_lines` (all or nothing; it repeats the `admin_users` check, locks, re-checks each line's snapshot against the price charged today, retires the old live row and inserts the new one with provenance). Platform reference data with no owner: any active admin may apply any pending line (Q2); the admin id comes from the session. Audited `AI_PRICING_APPLIED_LINE` (one per line, `warning`) in one `logAndFlush` call. 401/403 before the body is read, pinned by its route test |
| 112 | `model-pricing/dismiss` | `POST` | ✅ gated | `requireAdmin` first statement, new in AI model price review slice 8: dismisses pending prices with a required reason through the service-role function `ai_price_dismiss_lines` (repeats the `admin_users` check). Changes no price. Audited `AI_PRICE_LINE_DISMISSED` with `logAndFlush`. 401/403 before the body is read, pinned by its route test |
| 113 | `model-pricing/apply-batches/[batchId]/margin-review` | `POST` | ✅ gated | `requireAdmin` first statement, new in AI model price review slice 8: marks the margin-check prompt of one Apply done with a note (MP-FR-14) through the service-role function `ai_price_apply_batch_review_done` (repeats the `admin_users` check). Changes no plan, allowance or credit. Audited `AI_PRICE_MARGIN_REVIEW_DONE` with `logAndFlush`. 401/403 before the path or body is read, pinned by its route test |
| 114 | `business-os/finance/history` | `GET` | ✅ gated | `requireAdmin` first statement. Landed on main with the Business OS finance page (merged before `f7f69aaf`) without a register row; registered 2026-10-18 (doc only) by AI model price review slice 8's re-count, so the register matches the measured census |
| ~~115~~ | ~~`users/[id]/data-exports`~~ | ~~`GET`~~ | 🗑 deleted 2026-10-30 | Export redesign MX-3.1 (BQ-E6.1-1: the admin export gap until MX-5 accepted): the admin list of one account's ZIP exports. Was gated by `requireAdmin`. The file is gone (404); MX-5 brings "Send export to owner" as a new route |
| ~~116~~ | ~~`users/[id]/data-exports`~~ | ~~`POST`~~ | 🗑 deleted 2026-10-30 | Idem: the admin ZIP prepare |
| ~~117~~ | ~~`users/[id]/data-exports/[jobId]/parts/[partNo]/download`~~ | ~~`POST`~~ | 🗑 deleted 2026-10-30 | Idem: the audited admin ZIP download |
| 118 | `model-pricing/history` | `GET` | ✅ gated | `requireAdmin` first statement, new in AI model price review slice 9: the read-only per-model price history (every stored price of one model, current and retired, and who changed it and why). Strict Zod query (`kind`, `provider` from the official list, `model` by the model id rule; an unknown or repeated key is 400). Reads only through repositories; the admin-only methods (`listHistoryExact`, `findAppliedLinesByIds`, `findBatchesByIds`, `listAdminPricingRowEvents`, `listAdminPricingSyncRuns`, `findEmailsByUserIds`) are pinned to `app/api/admin/**` by `adminReadMethods.guard`. Admin emails only, never an id. No audit (a read). 401/403 before the query is read or any repository is called, pinned by its route test |
| 119 | `environment` | `GET` | ✅ gated | `requireAdmin` first statement, new in the admin environment view (EC-1): the read-only list of the environment variables this deployment uses. `GET` only, `runtime = 'nodejs'`, `dynamic = 'force-dynamic'`, `Cache-Control: no-store` on every response including the gate's 401/403. Strict empty Zod query: any parameter is 400. Masking happens on the server before the response is built (`lib/admin/environment/classifyEnvironment.ts`): secrets and uncatalogued names are Set / Not set, switches On / Off, personal lists a count, plain settings shown only when they pass their shape gates, platform and OS names counted and not listed. Logs and the `ADMIN_ENVIRONMENT_VIEWED` audit row (non-blocking) carry the environment label and counts only, never a value. No database read besides the audit row. 401/403 before the query is read or anything is classified, pinned by its route test. Row number taken at writing; RM re-checks it against `main` at commit (SA RC-7) |
| 120 | `business-os/billing/subscriptions` | `GET` | ✅ gated | `requireAdmin` first statement. Gated from birth by plan payments P-8a.1 (`5c31cb92`, the admin Subscriptions list and its totals, including MRR); read-only, `no-store`. Landed on main without a register row; registered 2026-10-27 (doc only) by the admin register census, so the register matches the measured census |
| 121 | `business-os/billing/accounts/[accountId]` | `GET` | ✅ gated | `requireAdmin` first statement. Gated from birth by plan payments P-8a.2 (`56afcbe3`, one account's billing panel in the Businesses drawer); read-only, `no-store`, account only from the path (Zod uuid). Registered 2026-10-27 (doc only), idem |
| 122 | `business-os/billing/plans/[planId]` | `GET` | ✅ gated | `requireAdmin` first statement. Gated from birth by Money MK-8 (`68f22190`, the Finance plan drawer: one plan's accounts, statuses and MRR); read-only, `no-store`, the plan must be a configured plan (404). Registered 2026-10-27 (doc only), idem |
| 123 | `exchange-rates` | `GET` | ✅ gated | `requireAdmin` first statement. Gated from birth by Admin Exchange Rates slice 1a (`22d61fec`, the Exchange rates page's one read); read-only, through `ExchangeRatesRepository`. Registered 2026-10-27 (doc only), idem |
| 124 | `exchange-rates/[currencyCode]` | `PATCH` | ✅ gated | `requireAdmin` first statement. Gated from birth by Admin Exchange Rates slice 1a (`22d61fec`): sets ONE currency's rate to USD or switches it on or off, through `ExchangeRatesRepository` with `updated_by` the admin from the gate; strict Zod body (no `updated_by` can be sent); audited `EXCHANGE_RATE_UPDATED` / `_ENABLED_CHANGED` / `_SUGGESTION_ACCEPTED` with `logAndFlush`. Registered 2026-10-27 (doc only), idem |
| 125 | `exchange-rates/sync` | `POST` | ✅ gated | `requireAdmin` first statement. Gated from birth by Admin Exchange Rates slice 1e (`63fbcffb`, "Sync rates"): reads the ECB daily feed and answers a suggestion per enabled currency. Writes no rate (audited `EXCHANGE_RATE_SYNC_RUN`). Registered 2026-10-27 (doc only), idem |
| 126 | `users/[id]/export-sends` | `GET` | ✅ gated | `requireAdmin` first statement. Gated from birth by export redesign MX-5 ("Send export to owner"): what the send dialog shows when the admin opens it (never on drawer open). The owner only from the path (Zod uuid, lower-cased); no query accepted; read-only, `no-store`, no audit. Answers a state (`self`, `not_found`, `closed`, `no_login_email`, `ready`), the switched-on modules, the last 10 support-sent requests (origin `admin`) and the admin limit hint. Never returns the owner's email |
| 127 | `users/[id]/export-sends` | `POST` | ✅ gated | `requireAdmin` first statement. Gated from birth by export redesign MX-5: sends ONE owner their own module export, by email to the owner's login address (the admin never receives the files). Owner only from the path; strict `{ modules }` body; refuses the admin's own account (409 `admin_self_send`) and a closed login (409 `account_closed`, `isClosedAccountEmail`) before anything is written; the database start function holds the admin's own 2 per owner per 24 hours. Audited `DATA_EXPORT_REQUESTED` on the owner's account with the admin as actor. In `adminGate.writes` |
| 128 | `business-os/accounts/[accountId]/learning-loop` | `GET` | ✅ gated | `requireAdmin` first statement. Gated from birth by learning loop Phase B slice B-1 (the six learning-loop measures of one business, per week, for the Businesses drawer). Order: `requireAdmin` (401/403), Zod on the account id and on `weeks` / `from` (400 `invalid_account_id` / `invalid_range`), platform account (409), `isBusinessOsTenant` (500 / 404), then read-only reads of one admin-selected account through admin-only repository methods (pinned by `adminReadMethods.guard`). Counts and static ids only: no money, no `insights.title`, no client name, email or message text. No audit row (a plain read; one `info` log with the account id and counts) |
| 129 | `issue-reports` | `GET` | ✅ gated | `requireAdmin` first statement. Gated from birth by issue reporting admin side ([workplan](/docs/workplans/BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md) D-5, D-25): the Issue reports list. A deliberate cross-account read through `AdminIssueReportsRepository.listReportsAllAccounts` / `countWaitingAllAccounts` (service role, explicit columns), plus ONE batched profile-name read and ONE batched auth email read (`AdminAccountEmailsRepository`) for the owners of the rows on the page. Strict Zod `{ status, category, picture, page }`; 401/403 before 400 with nothing read. Returns reference, time, a 120-code-point excerpt, status, category, a picture yes/no and the reporter's name and email; never an account id, path or context. `no-store`; names and emails never logged. Read-only, no audit |
| 130 | `issue-reports/[reference]` | `GET` | ✅ gated | `requireAdmin` first statement. Same slice (D-7, D-12): one report for the drawer. The reference is pattern-checked before any read (400); the report is read by reference across accounts and its owner id comes from that read (never the request), driving the outbox read, the live email (`findUserIdentity`) and one batched profile-name read for the owner and the audit actors. Never the storage path, a signed URL, outbox error text or raw context. `no-store`. Read-only, no audit |
| 131 | `issue-reports/[reference]/screenshot` | `GET` | ✅ gated | `requireAdmin` first statement. Same slice (D-13, SA RC-8, Q-S5): mints a signed URL living at most 300 s for the report's picture, path rebuilt from the owner and report ids of the server read. `no-store`; the URL is never logged or put in an error body; viewing is logged (ids and outcome), not audited |
| 132 | `issue-reports/[reference]/screenshot` | `DELETE` | ✅ gated | `requireAdmin` first statement. Same slice (D-14, SA CR-4): deletes the picture through `deleteIssueReportScreenshot` (storage object first, then the row; idempotent: already gone is 200). Owner and report id from the server read. One `BOS_ISSUE_REPORT_SCREENSHOT_DELETED` row on the owner-hidden `issue_report_admin` type (user = the owner, actor = the admin), written through an awaited bounded `logAndFlush`. In `adminGate.writes` |
| 133 | `issue-reports/[reference]/status` | `POST` | ✅ gated | `requireAdmin` first statement. Same slice (D-9, D-11, SA RC-3, RC-R7): the person on duty's status and category change. Strict Zod discriminated union over five moves (no `actioned`), each with `expected { status, category }`; the move judged by `issueReportTransition` (400); one compare-and-set on id + the owner's `user_id` + expected status + category, `count: 'exact'` (0 rows: 404 if gone, else 409); `user_id` never written. One `BOS_ISSUE_REPORT_STATUS_CHANGED` row on `issue_report_admin` (owner-hidden, migration 20261163), flushed before the 200; a failed flush never fails the change. In `adminGate.writes` |

### CI enforcement

`.github/workflows/admin-authz-guard.yml` runs `lib/admin/__tests__/admin-authz-surface.guard.test.ts` on every PR to `main`, with **no `paths:` filter** (a filtered workflow would be defeated by the very change it guards).

Seven rules: **R1** admin handler without `requireAdmin` · **R2** any `route.ts` importing `AdminAccessService` · **R3** a `route.ts` under `app/admin/**` · **R4** an access decision on a `role` value · **R5** a migration adding an RLS policy on `profiles.role` · **R6** the `/admin` layout whose **first statement** is not the page guard · **R8** a render entry point under `app/admin/**` that is server-rendered and does not guard itself.

> **There is no R7, on purpose.** R7 is reserved for the *inverted* rule described under [Known gaps](#known-gaps-in-the-guard-itself) — "is anything that **behaves** like an admin route gated, wherever it lives?" — which is parked deliberately. The rule closing OI-21 was numbered **R8** rather than taking the free number, so the parked decision is not retired by accident.

Exemptions live in two separate lists per rule — **PARKED** (an open hole someone decided not to close yet) and **PERMANENT** (an architectural exception). Each list has an **asserted cap**, and **the ratchet rule** applies: *any commit that removes an exemption must lower that list's cap by the same number, in the same commit.* Adding an exemption therefore requires raising a cap, which is a visible act in a diff.

Current caps, after slices 2, 3 and 5:

| Rule | PARKED | PERMANENT | Note |
|---|---|---|---|
| **R1** | **6** (was 34, then 7) | 0 | The 6 correct-but-inline handlers. Slice 4 takes this to 0. `audit-trail` left on 2026-09-25. |
| **R2** | 6 (was 7) | **1** | Same 6 files; the permanent entry is `calibrate/batch`, a capability flag rather than a gate. |
| **R3** | 0 | 0 | Genuinely zero — no `route.ts` under `app/admin/**`, which is what keeps the page guard airtight. |
| **R4** | **0** (was 2) | 0 | Emptied 2026-10-02 (ADMIN_BOS_CLEANUP slice 1): slice 7's routes deleted and the Admin users page rewritten read-only, with no role comparison. Genuinely zero, asserted alongside R3 and R5. |
| **R5** | 0 | 0 | Genuinely zero. |
| **R6** | **0** (was 1) | 0 | The `/admin` layout carries its server guard **as the first statement of its body** (strengthened 2026-09-24; proved against twelve disabling shapes and nine correct ones). |
| **R8** | 0 | 0 | Genuinely zero — every render entry point under `app/admin/**` is a client component **or awaits the guard as its own first statement**. Added 2026-09-24. |

> **The ratchet in action.** Slices 2, 3 and 5 gated 27 handlers and guarded the
> pages, so R1 dropped **34 → 7** and R6 **1 → 0** *in the same commit*. The caps
> are asserted by equality, so leaving them stale would have failed the build —
> the mechanism working as designed, not an obstacle to route around.

> ⚠️ **A green run means no NEW ungated admin surface was added.** It does **not**
> mean the admin surface is *hardened* — see "What is NOT true" above. The check
> **is** now a required status check on `main` (with `enforce_admins` and
> `strict`), so a red guard genuinely blocks a merge.

### Known gaps in the guard itself

| Gap | Detail |
|---|---|
| **Precedence, not presence** | R1 checks that a handler *contains* `requireAdmin(`. It does not prove the gate runs **first**, nor that it runs at all (a gate inside a never-invoked closure satisfies it). 77 handlers are gated as of 2026-09-26; the 65 counted on 2026-09-21 were verified by hand and by the oracle, and the 12 added since only by their own route tests — a measurement, not an invariant. **Closing it also requires extending the oracle's instrumentation to cover the body parse**, since `mockTablesTouched` records DB/RPC/auth-API calls and not `request.json()`.<br><br>📌 **SA condition (2026-09-20): this is the FIRST thing built when the parked slices resume.** The reasoning is that the guard's authority *grows* once it becomes a required status check — and precedence is the one place where a green run does not mean what a reader will assume it means. The longer it is green-but-shallow, the more weight it carries unearned. Tracked as **OI-20**.<br><br>⚠️ **Still open for the 77 gated `/api/admin/*` handlers (and the 6 inline ones) — the *page* half is now closed.** Since 2026-09-24, R6 asserts that `requireAdminPage()` is the **first statement** of `app/admin/layout.tsx`, by parsing the default export over a string-blanked scaffold (the same primitive R1 uses for D-Q1, shared via `tests/helpers/source-scan.ts`). That is precedence for **one** file and **a different guard**. It does **not** discharge OI-20's SA condition: the precedence gap over the gated route handlers still needs the oracle instrumented for the **body parse**, and it is still the first thing built when the parked slices resume. |
| **The `/admin` page guard can be bypassed by a client-supplied header, and what makes that harmless is UNASSERTED** | Measured 2026-09-24 (QA of the Business OS AI screen, P6/P7). An **unauthenticated** request that simply carries a crafted `Next-Router-State-Tree` header claiming it is already inside `/admin` returns **200 with no `NEXT_REDIRECT`**: React re-uses the cached layout segment, so `app/admin/layout.tsx` is not re-rendered and **`requireAdminPage()` never runs**. The caller does not have to have entered the subtree — it only has to *say* it did.<br><br>```bash\n# 200, no redirect, guard never invoked (no cookies at all)\ncurl -s -o /dev/null -w '%{http_code}' http://localhost:3000/admin/business-os-llm \\\n  -H 'RSC: 1' -H 'Next-Router-State-Tree: %5B%22%22%2C%7B%22children%22%3A%5B%22admin%22%2C%7B%7D%5D%7D%5D'\n```<br><br>**Nothing leaks today, and the reason is two properties, NEITHER of which is asserted anywhere:** (1) **every `app/admin/**/page.tsx` is `'use client'` and takes no server props**, so no admin page has server-rendered data in its payload — verified by hand across all 22 pages at the time (25 as of 2026-09-26), not by a test; and (2) **every `/api/admin/*` handler requires an admin**, which is the actual security boundary (both routes behind that screen answer 401 unauthenticated). **The day one admin page becomes a Server Component, or fetches on the server, property 1 breaks and this becomes a real disclosure — silently, with every check still green.**<br><br>⚠️ This also **falsifies the stated reason** the soft-navigation escape (E2, `lib/admin/requireAdminPage.ts:26-29`) was judged harmless — *"the caller already passed the guard on entry to the subtree"*. The conclusion stands; the reason does not, because entry is claimed in a header rather than proved.<br><br>📌 **Nearly free to close, and it belongs with OI-20:** the surface guard's scanner already computes `isClient` per page (`lib/admin/__tests__/admin-authz-surface.guard.test.ts:1567`), so asserting *"every `/admin` page is a client component with no server props"* is a rule over data the guard already has — and it turns a silent break into a red required check. Tracked as **OI-21**.<br><br>✅ **Property (1) is ASSERTED as of 2026-09-24 — rule R8, in the required check.** It covers every Next.js render entry point under `app/admin/**` (`page`, `layout`, `template`, `default`, `loading`, `error`, `not-found`, `global-error` — not only `page.tsx`, because a nested `layout.tsx` renders *inside* the bypassed segment), requires each to be a client component **or** to await the guard as its own first statement, and exempts nothing. The self-guarding shape is accepted because it is **immune** to this bypass — the crafted header re-uses the cached `/admin` **layout** segment and never skips the page's own render — and a page whose guard runs *after* a read is still an offender.<br><br>⚠️ **The bypass itself is NOT fixed.** The `curl` above still returns 200 with `requireAdminPage()` never running. What changed is that the condition making that harmless can no longer break **silently**. The actual fix is a middleware check on the `/admin` path prefix, which runs before routing and cannot be skipped by a router header — not built, and it belongs with the parked admin-authz work. |
| **STOP HARDENING THE PAGE-GUARD ASSERTION — the durable fix is behavioural** | Five rounds were spent on one textual assertion over `app/admin/layout.tsx`. Rounds 4 and 5 each closed a real hole — a decoy component **signature**, then a decoy **import**, both hidden inside template literals — and each also opened a way to **reject correct code**, which is the more dangerous failure: a required check that fails a correct file is a check somebody switches off. A textual rule over this property cannot be finished, only extended.<br><br>**The durable fix is behavioural: one test that renders `AdminLayout` as a non-admin and asserts the redirect.** It is immune to all twelve known disabling shapes and to the thirteenth nobody has thought of, and it does not care how the call is written. **That test should LEAD the parked admin-authz work — not a v7 of the parser.** Written down here because the next person's instinct will be another regex. See `tests/helpers/admin-page-guard.ts` and [ADMIN_GUARD_HARDENING_AND_LINT_WORKPLAN.md](/docs/workplans/ADMIN_GUARD_HARDENING_AND_LINT_WORKPLAN.md). |
| **The guard has been deciding on TRUNCATED SOURCE — fixed here, and it was never branch-local** | Found by QA and corrected by SA, 2026-09-24. The scanner's `stripComments` blanked **strings before finding comments**, so an apostrophe inside a one-line block comment (`/* the admin user's list */`) swallowed the closing `*/`, left the comment unclosed, and deleted real code up to the next `*/` anywhere later in the file. A second gap in the same function had **no regex-literal state**, so `/[/*]/` opened a phantom comment the same way.<br><br>**Measured against an oracle built on TypeScript's own parser, over the 2,524 files the guard scans: `origin/main`'s committed version truncates 36 files / 62,594 characters** — `lib/repositories/BusinessProfileRepository.ts` loses **97% of its content** and `enforceContentLevel.wp24.test.ts` loses **all** of it. **R1–R5 have therefore been deciding on mangled input in production CI**, and a `profiles.role` access decision has been demonstrated disappearing from R4's input.<br><br>Both are fixed by one left-to-right pass that recognises comments before strings and knows regex literals and template interpolations. On the same corpus: **36 / 62,594 before → 27 / 1,840 with the precedence fix alone → 0 files / 0 characters** once the regex state is added (the middle figure independently reproduces SA's **28 / 1,952**, measured by a different method).<br><br>⚠️ **Two earlier figures are SUPERSEDED: “16 files / 64,700” and the first “0 / 0”.** Both were measured against hand-written reference strippers that **shared the implementation's blind spot** — no regex-literal state — so they scored a still-broken scanner as perfect. A reference that can agree with the bug is not a reference; the figures above come from an oracle built on TypeScript's own parser, validated by byte-for-byte identity on comment-free sources.<br><br>⚠️ **NOT yet true of `main`: PR #104 merged (`d45a6cca`, 2026-09-24) WITHOUT this fix**, so the apostrophe bypass, the truncated input and the `build`/`dist`/`coverage` blind spot below are all **live in the required check today**; the follow-up branch `fix/admin-guard-scanner-followup` is what closes them. Until it merges, a green run of the required check is weaker than it looks. |
| **A directory named `build`, `dist` or `coverage` was invisible at any depth — fixed here, also inherited** | The scan's skip list matched a bare directory NAME at every depth, so an unguarded server page at `app/admin/build/page.tsx` and an ungated handler at `app/api/admin/build/route.ts` both passed the guard, while identical files in normally-named directories failed it. `build` is an ordinary route segment. **`origin/main` still has the byte-identical list and walk — `SKIP_DIRS` tested at every depth — because PR #104 merged without this fix.** Fixed by splitting "skip anywhere" (tool output) from "skip only at the repository root" (build directories), and by making the anti-vacuity check enumerate independently so a skip-list bug cannot move both sides of the comparison together. |
| **Path-scoped** | R1 only looks under `app/api/admin/**`. An admin capability elsewhere is caught only if it imports `AdminAccessService` (R2). The inverted rule that would close this ("is anything that *behaves* like an admin route gated, wherever it lives?") is **parked deliberately**: R2 already catches the realistic recurrence, and a false positive on a *required* check is the single thing most likely to get the check switched off. |


### The test and debug surface (PROD-1c A-1, F-2)

**File:** `lib/security/testSurfaceGate.ts`

On every deployment (production, Vercel previews, `next dev`, a local `next start`, Jest), the test harnesses `/test-business-os` and `/test-plugins-v2`, and the routes only they use, refuse anyone who is not an admin. Until F-2 this held in production only. The gate has no environment branch and reads no environment variable, so no deployment setting can open it. **The routes answer a real HTTP 404.** **The pages show a non-admin the not-found screen, with a `noindex` tag and no harness content, but at HTTP 200, not 404.** `PlatformShell` is loaded through `next/dynamic` (`components/PlatformChrome.tsx`), and its Suspense boundary catches the `notFound()` before the status is set (F-10; SA accepted this as B-3 option (c), to revisit at PROD-3).

A developer therefore needs to be an admin in the database their deployment uses (an active `admin_users` row there) to use the harness, including in `next dev`. A signed-in non-admin refused on a preview or a local run is recorded as `admin_api` / `admin_page` like any other refusal. Where a preview shares a database with production, those refusals add to the refused-access tile on the admin Health landing; that is accepted.

| Surface | How it is gated | Refusal audit |
|---|---|---|
| `app/api/test/**`, `app/api/debug/**`, `app/api/v2/debug/data-check`, `app/api/v6/execute-test`, `app/api/plugins/test-audit` | `testSurfaceRouteGate(logger)` as the first `await` of every handler. It calls `requireAdmin` and turns its 401/403 into a JSON 404 in the project error format | `admin_api`, on a signed-in non-admin only (no new surface value) |
| `app/test-business-os/`, `app/test-plugins-v2/` | `testSurfacePageGate()` as the first statement of the segment layout. It calls `requireAdminPage({ onRefusal: 'notFound' })` | `admin_page`, the same as `/admin` |

**The harness pages are rendered for admins only, on every deployment; the API routes are the boundary.** The layout gate is defence in depth, because the router-state header bypass (OI-21) applies to these layouts too. What keeps that harmless is the same pair of properties as on `/admin`, and both are asserted by G-9 in `lib/__tests__/envConfigHardening.guard.test.ts`: every render entry point under `app/test-*` is a client component (or guards itself first), and every test or debug route awaits the gate first.

A gated route answers a **JSON** 404 while an unknown path answers Next's HTML 404, so the two can be told apart. That is accepted: the routes are named in a public repository, and the goal is refusal, not concealment. Admin tools that happen to sit under a `test` segment (`app/api/admin/business-os/test/*`, `app/api/admin/test-account-cleanup/*`) keep `requireAdmin` and are exempt from the gate by name.

`requireAdminPage` takes an optional `onRefusal: 'redirect' | 'notFound'` (default `'redirect'`). `app/admin/layout.tsx` keeps the zero-argument call, so `/admin` is unchanged and R6 still matches it. Within each mode, an anonymous visitor and a signed-in non-admin get the same response.

---

## Why not `profiles.role`

`profiles.role` **cannot** be an admin security boundary:

| Problem | Evidence |
|---------|----------|
| **User-writable** — any authenticated user could self-promote to `'admin'` | The `profiles` UPDATE policy is `USING (auth.uid() = id)` with no `WITH CHECK` and no column restriction, so the browser anon key could write the column directly (`components/v2/settings/ProfileTabV2.tsx` upserts `profiles` including `role`, and offered "Administrator" as a selectable option). `app/api/user/profile/route.ts` also wrote `updateData.role = role` straight from the request body. **Closed 2026-09-20** — see the note below. |
| **Overloaded** — the same column holds onboarding personas | `role` constraint allows `business_owner`, `manager`, `consultant`, `sales`, … alongside the legacy `admin` / `user` / `viewer` (`supabase/SQL Scripts/20251118_update_profiles_role_constraint.sql`). |

Therefore admin identity lives in a **dedicated, service-role-only table** (`admin_users`), never in `profiles.role`. Do **not** seed admins from `profiles.role` — it would import self-promoted users.

### The self-promotion write is closed — and there is one rule you must inherit

`supabase/migrations/20261002_profiles_role_privilege_guard.sql` added a `BEFORE INSERT OR UPDATE OF role` trigger on `public.profiles` that silently drops a privileged value written by a non-service-role caller, the profile PUT no longer accepts `role`, and the "Administrator" option is gone. The three live `role = 'admin'` rows found on 2026-09-20 (two of them genuine `admin_users`) were cleared by `scripts/cleanup-profiles-role-admin.ts`.

**The rule:** if you ever read `profiles.role` for a privilege-ish decision, compare against **that trigger's normaliser** — `lower(regexp_replace(normalize(v, NFKC), '[^a-zA-Z0-9]', '', 'g'))` — never your own. A reader that lowercases first, or trims instead of stripping, or skips NFKC, will disagree with the database about what `'admin'` is, and **the disagreement is the vulnerability** (a dotted capital `İ` alone is enough to split them). Two classes of spelling are knowingly left unclamped — cross-script homoglyphs (`аdmin` with a Cyrillic `а`) and near-misses like `admins` / `org_admin` — which is safe only for as long as nothing authorizes on the column. The CI check that enforces "nothing authorizes on `profiles.role`" is owned by the admin-authz slice.

> Separately, `SYSTEM_ADMIN_USER_ID` / `system-admin@neuronforge.internal` is only an audit-trail attribution identity — it is **not** an operator-access concept and is unrelated to this table.

---

## Agreed Design

| Decision | Choice |
|----------|--------|
| Source of truth | A standalone **`admin_users` table** (not `profiles.role`, not an env-only list). |
| Bootstrap | An `admin_users` row inserted by email with SQL — see [Bootstrapping Admins](#bootstrapping-admins). |
| Key | **`email`** (stable; known before/independent of the auth account). `user_id` is bound once the admin has an account. |
| Write access | **Service role only** (RLS blocks anon/authenticated). |
| Consumption | Via **`AdminAccessService`** — the single surface for gates and recipient lists. |
| No deployment setting grants admin | **Reversed 2026-12-06** ([requirement](/docs/requirements/ADMIN_EMAILS_ENV_REMOVAL_REQUIREMENT.md), SA R-7). The old "runtime safety net" (an address in `ADMIN_EMAILS` treated as admin) is gone: it made an env-only admin half an admin, passing the app gates but not `is_platform_admin()`. `ADMIN_EMAILS` is **retired** and must not be set on any environment; the admin Environment page reports a leftover value with a `should-not-be-set` warning. |
| Failure behavior | The gate **fails closed** — any error denies admin access. |
| Self-promotion fix | 🟡 **Partly closed 2026-09-20.** The app-code side is done and CI-enforced (rule R4; a repo-wide sweep returns zero access decisions on `profiles.role`). The **write** on the customer profile route and the live-database `pg_policies` re-measurement remain — see [Open Items](#open-items--follow-ups) #1. |

---

## Architecture at a Glance

One authoritative allow-list (`admin_users`), reached only through one service (`AdminAccessService`). Bootstrap writes go in by **email**; consumers ask the service; nothing reads `profiles.role` for access.

> **History, so the claim is not read as "it never happened".** Two things did trust that column, and both are gone: the `system_settings_config` write policy `"Only admins can modify settings"` (dropped by `20260920a_lock_system_settings_and_pricing_rls.sql`) and `PUT /api/user/profile`, which accepted `role` from the request body until 2026-09-20. The column is a persona label; keeping it one is an active rule, not a historical fact — see [Why not `profiles.role`](#why-not-profilesrole).

```
  Bootstrap (by email)             Runtime (identity check)              Consumers
 ┌───────────────────┐         ┌──────────────────────────┐        ┌──────────────────┐
 │ bootstrap SQL     │──row──▶ │                          │◀──ask──│ /api/admin/* gate│
 │ (insert by email) │         │   AdminAccessService     │        │ failure-email    │
 └───────────────────┘         │  (60s cache, fail-closed)│        │   recipients     │
                               │            │             │        │ future admin UI  │
                               │            ▼             │        └──────────────────┘
                               │   AdminUserRepository    │
                               │            │             │
                               │            ▼             │
                               │   admin_users (RLS:      │
                               │     service-role only)   │
                               └──────────────────────────┘
```

---

## Data Model

**Table:** `admin_users` (`supabase/migrations/20260701_create_admin_users.sql`)

| Column | Type | Notes |
|--------|------|-------|
| `id` | `uuid` PK | `gen_random_uuid()` |
| `user_id` | `uuid` UNIQUE, NULLABLE | FK → `auth.users(id)` `ON DELETE CASCADE`. Null until the admin has an account, then bound (self-heals on first admin check carrying the email). |
| `email` | `text` NOT NULL UNIQUE | Lowercased; the stable bootstrap/seed key. |
| `granted_by` | `uuid` NULLABLE | FK → `auth.users(id)` `ON DELETE SET NULL`. Null for env/bootstrap rows. |
| `notes` | `text` | Free-form. |
| `is_active` | `boolean` NOT NULL `true` | Soft-revoke switch (disable without deleting the audit row). |
| `created_at` / `updated_at` | `timestamptz` | `updated_at` maintained by a trigger. |

**RLS:** enabled, with a single `service_role`-only policy and **no** permissive anon/authenticated policy. The repository accesses it through the service-role client (`supabaseServer`) — an intentional, documented RLS bypass for an admin-only surface.

---

## Components

| Layer | File | Responsibility |
|-------|------|----------------|
| Migration (schema) | `supabase/migrations/20260701_create_admin_users.sql` | Creates the table, indexes, RLS, `updated_at` trigger. |
| Migration (data) | `supabase/migrations/20260701_seed_admin_users.sql` | Bootstrap the initial admin(s) by email. Edit before running. |
| Repository | `lib/repositories/AdminUserRepository.ts` | Data access: `findByUserId`, `findByEmail`, `listActive`, `upsertByEmail`, `bindUserId`, `deactivateByEmail`. |
| Service | `lib/services/AdminAccessService.ts` | **The consumption surface:** `isAdmin`, `isAdminById`, `listAdmins`, `listAdminEmails`, `invalidateCache`. 60s cache, fails closed, self-heal. Reads no environment setting. |
| Admin list route | `app/api/admin/admins/route.ts` (+ types `lib/admin/adminList-types.ts`) | `GET` only, `requireAdmin` first. The active table rows; 500 on a read error. Backs the read-only `/admin/settings` "Admin users" page. Added 2026-10-02. |
| Tests | `lib/repositories/__tests__/AdminUserRepository.test.ts`, `lib/services/__tests__/AdminAccessService.test.ts` | Unit coverage: query shape/normalization/errors (repo); 2-step resolution, case-normalised membership (lowercase, no trim), self-heal, fail-closed, the retired `ADMIN_EMAILS` granting nothing, caching (service). |

The env parser (`lib/admin/adminEmailsEnv.ts`) and the seed script (`scripts/seed-admin-users.ts`) were deleted on 2026-12-06 with the `ADMIN_EMAILS` grant.

---

## Runtime Flows

### The admin check — `isAdmin({ id, email })`

The gate resolves in a deliberate 2-step order and **fails closed** on any error:

```
isAdmin({ id, email })
  │
  ├─1─ user_id in cached admin set?          → YES → admin ✅   (fast path, no email needed)
  │
  ├─2─ email in cached admin set?            → YES → admin ✅
  │        └─ if that row's user_id ≠ this id → bind user_id, invalidate cache  (self-heal)
  │
  └─ none → not admin ❌
  (any error anywhere → ❌ fail closed)
```

Why each step exists:

| Step | Purpose |
|------|---------|
| 1 — bound `user_id` | Steady state; cheap set membership against the 60s cache. |
| 2 — email match + **self-heal** | Handles *invited-before-signup*: the row was seeded with `user_id = NULL`; on the admin's first authenticated request we bind their real `user_id` so future checks hit step 1. No manual backfill needed. |

**Email comparison matches the database exactly.** The cached email set is the stored values **lowercased, never trimmed**, the same comparison `is_platform_admin()` makes, so the app gate and the database predicate always give the same answer. A mixed-case row passes by email but is never bound (the self-heal compares the stored value); a whitespace-padded row passes neither. The bootstrap SQL below lowercases and trims, so new rows are always clean.

There is no third step: since 2026-12-06 no environment setting grants admin.

### Listing admins — `listAdminEmails()`

Returns the **active `admin_users` emails** (lowercased), from the table only. On a read failure it serves the last good set this server instance holds (the stale cache); only a first-ever failed read returns `[]`, with an error log. Both callers handle an empty list: the blocked-email alert skips with a warning, the calibration alert reports not-sent so a later run retries.

```
listAdminEmails() → { active admin_users emails }
```

### Caching

The active-admin set is cached in memory for **60s** (the gate runs on every admin request; the set is tiny and rarely changes). A stale cache is preferred over throwing if a refresh fails (graceful degradation). Call `invalidateCache()` after an out-of-band grant/revoke to force immediate effect.

---

## Lifecycle Scenarios

| # | Scenario | What happens |
|---|----------|--------------|
| 1 | **New operator, already a user** | Run the bootstrap SQL with their email → `user_id` bound immediately → admin routes pass at step 1. |
| 2 | **New operator, not yet signed up** | Seed by email (`user_id = NULL`) → they sign up and open an admin page → step 2 matches by email, binds `user_id`, grants → next request is step 1. |
| 3 | **Revoke an admin** | `deactivateByEmail(...)` (or `is_active = false`) → within ≤60s (or immediately after `invalidateCache()`) the gate denies. |
| 4 | **A user self-sets `profiles.role = 'admin'`** | **Can no longer happen, and would be irrelevant anyway** — since 2026-09-20 a database trigger drops the value on any non-service-role write, and no code reads `profiles.role` for access. They never appear in `admin_users`. |

---

## How to Use It

**Admin authz gate** (the intended consumer for `/api/admin/*` routes):

```typescript
import { AdminAccessService } from '@/lib/services/AdminAccessService';
import { getUser } from '@/lib/auth';

const user = await getUser();
if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

const isAdmin = await AdminAccessService.getInstance().isAdmin({ id: user.id, email: user.email });
if (!isAdmin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
```

> Always pass `email` when you have it — it enables the self-heal (bind `user_id`) and the env-fallback paths.

**Notification recipients** (e.g. failure emails for the admin dashboard):

```typescript
const recipients = await AdminAccessService.getInstance().listAdminEmails();
```

After granting/revoking an admin out-of-band, call `invalidateCache()` so the 60s cache doesn't mask the change.

### If your page inherits its protection, pin the thing that provides it

**Pattern, worth copying.** Every page under `/admin` is protected by
`app/admin/layout.tsx`, which awaits `requireAdminPage()` before any page's RSC
payload is produced. That is the right design — protection is a property of the
route tree, so page 23 is guarded before its author writes a line of it — and it
has one consequence people miss:

> **The safety of your page lives in a file you did not write, that you will
> never open, and that nothing stops someone editing.**

A page that adds no guard of its own is correct *and* has no local evidence that
it is protected. So the page's own test suite should assert the property it
depends on:

```typescript
it('the layout that protects it still awaits the guard as its FIRST statement', () => {
  const layout = codeOf(read('app/admin/layout.tsx'));
  const opener = /export default async function AdminLayout\s*\([\s\S]*?\)\s*\{/.exec(layout);
  expect(opener).not.toBeNull();

  const body = layout.slice(opener.index + opener[0].length).trim();
  const end = Math.min(
    ...[body.indexOf(';'), body.indexOf('{')].filter((i) => i >= 0).concat([body.length])
  );

  expect(body.slice(0, end).trim()).toMatch(/await\s+requireAdminPage\s*\(\s*\)/);
});
```

**Why FIRST statement and not "the call exists".** The weaker version was tried
and defeated three times: commenting the call out, wrapping it in
`try { … } catch {}` — which swallows the redirect, because `requireAdminPage`
redirects by THROWING — and putting an early `return` above it. Asserting the
call is the first statement subsumes all four known mutations, because the `try`
or the `if` becomes the first statement instead.

**Where it lives.** In the page's suite, not only in the layout's: a failure
should reach the person whose screen becomes public, and a test that only exists
next to the layout is a test nobody reads when they add a page. Two live
examples: `app/admin/business-os-llm/__tests__/source.guard.test.ts` (which also
exercises the rule against synthetic disabled layouts) and
`app/admin/business-os-tiers/__tests__/source.guard.test.ts`.

**Generalise it.** This is not about admin pages. Any time a component's safety
is provided by a different file — a layout, a middleware, a wrapper, a cron
runner — the dependent should assert the property, in the shape that cannot be
satisfied by the guard merely being *present*.

---

## Bootstrapping Admins

You do **not** need to hand over user IDs — email is the key, and `user_id` binds automatically. There is **one** path: in the SQL editor of the target environment, as the service role, run this with the person's address in place of the placeholder:

```sql
insert into public.admin_users (user_id, email, notes)
select
  (select u.id from auth.users u where lower(u.email) = d.email limit 1),
  d.email,
  'Bootstrap admin'
from (values (lower(trim('admin@example.com')))) as d(email)
on conflict (email) do update set
  is_active  = true,
  user_id    = coalesce(excluded.user_id, admin_users.user_id),
  updated_at = now();
```

It stores the address lowercased and trimmed, binds `user_id` straight away when the account already exists (otherwise the email match binds it on their first admin request), keeps an already-bound id, and re-activates a soft-revoked row. It is idempotent on `email` — but only against a row stored in lowercase: an older row for the same person stored in mixed case or with spaces is not matched, and a second row is inserted (if both would bind the same login the insert fails, so it never grants wrongly). Run the read-only pre-check first; it counts such rows. Keep the statement free of comments, and keep the word "into" out of any string or comment: the Supabase SQL editor misparses it there. No redeploy and no environment setting is involved; `ADMIN_EMAILS` is retired and must not be set anywhere.

The applied migration `supabase/migrations/20260701_seed_admin_users.sql` did the same for the first admins. It is history: do not edit or re-run it.

There is no button for this. The `/admin/settings` "Admin users" page is read-only by decision (ADMIN_BOS_CLEANUP OQ-1 = B) and only shows who has access.

### Removing an admin

1. Deactivate the row (soft revoke; the row is kept):

   ```sql
   UPDATE public.admin_users SET is_active = false WHERE lower(trim(email)) = lower(trim('person@example.com'));
   ```

   Check that the `UPDATE` reports **1 row**, then refresh the Admin users page. A row inserted by hand can be stored in mixed case, so matching on the stored value alone could revoke nothing without any error.

2. Do not re-run the bootstrap SQL or the applied seed migration for that address afterwards: both re-activate the row (`ON CONFLICT … SET is_active = true`).

**Timing:** a table change reaches every server within about 60 seconds in the app (the access service's cache) and immediately in the database predicate.

**No asymmetry any more:** the app gates (`requireAdmin`, `requireAdminPage`) and the database predicate `is_platform_admin()` read the same table with the same email comparison (lowercased, not trimmed), so they always agree. Until 2026-12-06 an address granted only by `ADMIN_EMAILS` passed the app gates but not the predicate; that grant is gone.

---

## Open Items / Follow-ups

| # | Item | Status | Notes |
|---|------|--------|-------|
| 1 | **Close the self-promotion hole** in `app/api/user/profile/route.ts` (stop accepting `role='admin'` from the body; drop "Administrator" from `ProfileTabV2` options). | 🟡 **Partly closed 2026-09-20** | The **app-code** side is done and enforced: a repo-wide sweep for an access decision on `profiles.role` returns **zero** hits, and CI rule **R4** fails the build on a new one. What remains: **(a)** the write itself still exists on the customer profile route, so a user can still set the column even though nothing reads it for access; **(b)** whether a policy living **only in the live database** still trusts the column is a `pg_policies` read nobody has run. Tracked as its own P0. |
| 2 | **Wire the gate into `/api/admin/*` routes.** | ✅ **Done 2026-09-21 — 0 open** | 65 of 72 handlers use `requireAdmin`; the other 7 perform a correct but hand-rolled check. Slice 1 gated the writes (PR #67), PR #69 gated `user-emails`, and slices 2 + 3 gated the remaining 27 reads. **See [As-Built State](#as-built-state--read-this-first).** Slice 4 (de-duplicate the 7) is PARKED — it is hygiene, not risk. |
| 2a | **Server-side guard for the 21 `/admin` pages.** | ✅ **Done 2026-09-21 (slice 5)** | `app/admin/layout.tsx` is an async Server Component awaiting `requireAdminPage()`, rendering the chrome (moved verbatim to `app/admin/components/AdminChrome.tsx`) only for an admin. **None of the 21 `page.tsx` files was edited** — protection is inherited, so page 22 is guarded before it is written. A non-admin is silently redirected to `/business-os`, and anonymous vs signed-in-non-admin are asserted **indistinguishable** (BQ-3). CI rule R6 holds it. |
| 2b | **~~Retire~~ Make truthful the non-functional admin Settings screen.** | ✅ **Done 2026-10-02, in a new form** (ADMIN_BOS_CLEANUP slice 1) | Not retired: the page was **kept and rewritten read-only** ("Admin users": the active `admin_users` rows; its `ADMIN_EMAILS` section and overlap marker were removed 2026-12-06 with the grant), and the two management routes were **deleted** (admin-authz slice 7 folded in). Nothing reads or writes `system_settings_config.admin_users` any more; its rows are left in place (authz workplan OI-7). |
| 3 | **`GET /api/admin/admins` route** to list admins over HTTP. | ✅ **Done 2026-10-02** (ADMIN_BOS_CLEANUP slice 1) | Built with one correction to the original idea: it is gated by **`requireAdmin`** (not a hand-rolled service call, which guard R2 forbids in a route) and reads **`AdminUserRepository.listActive()`**, not `listAdmins()`, because `listAdmins()` returns an empty list on a database error and the page would then say "no admins". Register row 87. |
| 4 | **Admin management UI/API** (grant/revoke) instead of SQL only. | ⬜ Future | `AdminUserRepository` already supports `upsertByEmail` / `deactivateByEmail`. |
| 5 | **Audit-log admin grants/revocations** via `AuditTrailService`. | ⬜ Future | — |
| 6 | Decide whether to **retire `admin`/`viewer` from the `profiles.role` constraint** once nothing reads them for access. | ⬜ Future | Keep persona values; drop access-level values. Blocked on item 1's remaining halves. |
| 7 | **Error-response conformance across the admin surface.** | ⬜ Todo | **26 of 44** admin route files put a raw error `.message` into a response body with **no `NODE_ENV` guard** — two shapes: `details: <err>.message` (4 files) and `message: error instanceof Error ? … ` (16 files). Only 4 use the guarded form. Contradicts the Security Rule *"never expose internal error details to client in production"*. Severity is reduced on gated routes (admin-only now) but not closed. |
| 8 | **Guard precedence gap.** | ⬜ Todo | R1 proves a gate is **present**, not that it runs **first** or runs at all. Applies to all 78 gated handlers (84 in total, 2026-09-27). Closing it needs the oracle's instrumentation extended to cover the **body parse** — `mockTablesTouched` records DB/RPC/auth-API calls, not `request.json()` — otherwise a precedence check is only half a check. |
| 9 | **Admin routes repository-pattern migration.** | ⬜ Todo — **template agreed 2026-09-25** | **38 of 44** admin route files do direct DB access (25 construct their own service-role client at module scope), violating CLAUDE.md mandatory rule 1. They are **gated, not isolated**. 14 tables already have an owning repository to reuse; 6 table groups would need a new one. ⚠️ Blocked on a design decision: these are cross-user admin reads **by design**, so they need methods that are *not* the `.eq('user_id', userId)` shape the repository layer exists to enforce. Full write-up in [admin-authz-unification.md](/docs/workplans/admin-authz-unification.md).<br><br>📌 **The design decision is now made, and there is a template (2026-09-25, admin reorganisation slice 2a, SA C-3).** `lib/repositories/AdminTokenUsageAnalyticsRepository.ts` is the first admin-only, cross-account repository: service role with the reason in the header, "all accounts" in the method **name**, no `lib/business-os/**` import (filters arrive as data), allow-listed columns, `{ data, error }` and never throws, `info` log per read, singleton + barrel, and a source guard that fails if anything outside `app/api/admin/**` imports it. Admin reads on owner repositories follow the same discipline with "Admin" in the method name and their own source guard (`lib/repositories/__tests__/adminReadMethods.guard.test.ts`). **Counts (26 of 44, 38 of 44) above and in OI-7 are from 2026-09-20 and predate the 51-file tree; re-measure before quoting them.** Still inline after slice 2: the `audit-trail` read and the drill-down route's label lookups and execution-detail path. |
| 11 | **Assert what makes the `/admin` page-guard bypass harmless (OI-21).** A crafted `Next-Router-State-Tree` header skips the layout render, so `requireAdminPage()` never runs — demonstrated unauthenticated. It is contained **only** because every `/admin` page is `'use client'` with no server props **and** every admin API is gated; the first of those is a hand-verified property that a future Server Component page would break with no test failing. | ✅ **Done 2026-09-24** — rule **R8**, in the required check | Built on the `isClient` the scanner already computed (now read from *stripped* source, so a comment mentioning the directive cannot fake it). Covers every render entry point, not only `page.tsx`; accepts a self-guarding server page and rejects a lookalike; nothing exempted. **The header bypass itself remains open** — what is closed is that the property containing it can no longer break silently. See [Known gaps in the guard itself](#known-gaps-in-the-guard-itself). Found by QA of the Business OS AI admin screen, 2026-09-24. |
| 10 | **`app/admin/learning-system/page.tsx:233` still uses `console.error`.** | ⬜ Todo | Rule-3 cleanup around the `user-emails` feature is incomplete. |
| 12 | ~~**A second `ADMIN_EMAILS` parser survives in `scripts/seed-admin-users.ts`**~~ | ✅ **Closed 2026-12-06 by deletion** | The seed script and the app parser (`lib/admin/adminEmailsEnv.ts`) were both deleted with the `ADMIN_EMAILS` grant ([requirement](/docs/requirements/ADMIN_EMAILS_ENV_REMOVAL_REQUIREMENT.md), SA R-1). Bootstrap is the one SQL statement in [Bootstrapping Admins](#bootstrapping-admins). |
| 13 | **The stale admin cache has no age limit.** | ⬜ Follow-up | When a read of `admin_users` fails, `AdminAccessService` serves the last good set for as long as that server instance keeps failing, so a row revoked just before an outage keeps its access there. Existed before 2026-12-06 and was not widened by it (requirement F-1). Candidate fix: a maximum stale age, after which the gate fails closed. |
| 14 | **The `admin_users` table comment still says it is seeded from `ADMIN_EMAILS`.** | ⬜ Follow-up | Changing it needs a migration; fold it in the next migration that touches the table (requirement F-2). |

---

## Security Notes

- `admin_users` is **cross-tenant by design** and admin-only. Reads bypass the standard `.eq('user_id', userId)` rule intentionally, via the service-role client — documented here and in code per the project Security Rules.
- The gate **fails closed**: any repository/DB error denies admin access rather than granting it.
- Never expose the admin allow-list to a non-admin (client) surface.

---

## Lint enforcement of the admin standards — what is NOT enforced

Recorded here because two of this document's rules are, in practice, enforced only by review.

**`npm run lint` did not run at all until 2026-09-24.** `next lint` on Next 14 ignores the flat `eslint.config.mjs` and drops into an interactive setup wizard, so the repo had no working full-lint entry point — the **second** time a broken lint entry point hid findings here (the first was `eslint.config.js` shadowing the flat config, fixed in PR #76). It is now `eslint .`, which **runs and reports** but is deliberately **not wired into CI**: the repo has **420 errors and 9,909 warnings**, so wiring it today would turn `main` red for everyone.

**`no-console` is not an enabled rule, so CLAUDE.md's mandatory rule 3 ("never `console.*`, always Pino") has had zero automated enforcement.** The `// eslint-disable-next-line no-console` comments scattered through the repo are decorative — there is no enabled rule to disable. Measured with ESLint itself, because that is what a ratchet compares:

```bash
npx eslint app lib components hooks --rule '{"no-console":"error"}'
```

**4,658 findings across 410 files** (2026-09-24). It therefore **cannot** simply be flipped to `error`.

**The ratchet order, so the next person does not rediscover it:**

1. **Ignore `archive/`** — `tsconfig.json` already excludes it. Errors **420 → 253**, and it holds the only fatal parse error.
2. **Clear the `no-require-imports` and `prefer-const` errors** — mechanical, mostly `jest.mock` factories; `prefer-const` is auto-fixable.
3. **Take the counted `no-console` baseline above and enable the rule as a ratchet**, not as an error.
4. **Only then** make it a required status check.

---

## Change History

| Date | Change | Details |
|------|--------|---------|
| 2026-07-01 | Initial | Documented the `admin_users` source of truth, `AdminUserRepository` + `AdminAccessService`, env/SQL bootstrap, and open follow-ups. Prerequisite for the Admin Agent Health Dashboard (Q1). |
| 2026-07-01 | Added runtime flows | Added Architecture diagram, Runtime Flows (3-step `isAdmin` resolution, `listAdminEmails` union, caching), and Lifecycle Scenarios sections. |
| 2026-07-01 | Added unit tests | 21 passing tests for `AdminUserRepository` + `AdminAccessService` (query shape, self-heal, fail-closed, union, caching). |
| 2026-09-26 | **Admin Archiving slice 1: 81 = 75 gated + 6 inline + 0 open, 52 files** | Added row 81, `archiving#GET` (read-only overview of `audit_trail` counts), gated by `requireAdmin` as its first statement. Re-measured against the tree: 52 route files, 81 exported handlers, 6 without `requireAdmin` (the 6 inline rows). No guard cap moved: a handler that calls `requireAdmin` adds no exemption. |
| 2026-09-25 | **Re-count after admin reorganisation slice 2: 80 = 74 gated + 6 inline + 0 open, 51 files; OI-9 template named** | `audit-trail#GET` converted to `requireAdmin` because slice 2c had to change it (account filter); its R1 and R2 parked entries were deleted and **both caps went 7 → 6 in the same commit** (the ratchet). Slice 2b added `business-os/accounts/[accountId]/summary#GET`, gated from birth. The register had silently fallen behind: seven handlers added after 2026-09-21 (entitlements, LLM settings) were gated but unlisted, so the stated 72 was really 79 before this change — rows 73–80 now list them. `AdminTokenUsageAnalyticsRepository` recorded under OI-9 as the agreed admin-repository template. ⚠️ `CLAUDE.md` still says "7 handlers still hand-roll"; it is not edited by Dev and is flagged to TL. |
| 2026-09-24 | **R6 strengthened to a first-statement assertion, and R8 added to assert OI-21's containing property** | **R6** asserted `toContain('requireAdminPage')`, which the **import line** satisfies — the call could be deleted with the required check still green. It now asserts the guard is the **first statement** of the layout body, that it **is** the call rather than merely containing it, and that the identifier is bound by exactly one import of the canonical module — by parsing the default export over a **string-blanked scaffold** (R1's D-Q1 primitive, shared via `tests/helpers/source-scan.ts` rather than copied). Proved against **twelve** disabling shapes (deleted · `//`- and block-commented · try/catch · after an early return · `&&` · ternary · local no-op · default-valued parameter · decoy **signature** in a template literal · decoy **import** in a template literal · nested-template variant · aliased-away binding) and **nine** correct shapes it must not reject. **R8** asserts every render entry point under `app/admin/**` is a client component or guards itself. Guard suite **74 → 106** tests; no exemption, cap or ratchet widened, and `R8` is capped 0/0. ⚠️ **Further hardening of this assertion is closed** — see the stop entry under Known gaps. |
| 2026-09-24 | **OI-21 recorded: the `/admin` page guard is bypassable by a client-supplied header, and the two properties that make that harmless are unasserted** | Found by QA while testing the Business OS AI admin screen (P6/P7) and escalated by SA. An unauthenticated `curl` with a crafted `Next-Router-State-Tree` gets **200 with no redirect** — the layout segment is not re-rendered, so `requireAdminPage()` never runs. Contained today only because **(1)** all 22 `/admin` pages are `'use client'` with no server props and **(2)** every admin API is `requireAdmin`-gated; property (1) is hand-verified and a future Server Component page would break it **silently**. Also falsifies the stated reason for E2's ✅ in `requireAdminPage.ts` (entry is *claimed* in a header, not proved). Recorded as a guard gap with the exploit, as open item **11 (OI-21)** to be built with **OI-20**, and noted as nearly free — the surface guard already computes `isClient` per page. |
| 2026-09-21 | **Slices 2, 3 and 5 — the admin surface closed** | **27 open handlers gated and all 21 `/admin` pages guarded.** Slice 2: 14 cross-tenant reads (every platform user, any named user’s usage, per-user LLM spend, platform metrics, the message log, and the 3 `HEAD` probes that confirmed route existence to anonymous callers) + 9 internal-config GETs. Slice 3: the 4 catalogue GETs — `reward-config` was the one with **live customer callers**, so its gate and the replacement projection `GET /api/rewards/agent-sharing` (a new `ConfigRepository.isRewardActive`, `{ isActive }` only, no migration, no second store) ship in the **same commit**; both agent-detail pages repointed. Slice 5: `app/admin/layout.tsx` became an async Server Component awaiting `requireAdminPage()`, with the chrome moved verbatim to `AdminChrome.tsx` — **none of the 21 pages edited**, protection is inherited. **The ratchet fired as designed: R1 34 → 7 and R6 1 → 0 in the same commit**, and the published figures moved with it (**72 = 65 gated + 7 inline + 0 open**). Truth tables re-flipped in BOTH directions: "all 21 pages protected on the server" and "every handler requires an admin" are now ✅ — while **"one way to validate" is still NOT literally true in use**, because the 7 correct-but-inline copies remain (slice 4 parked), and the surface is **gated, not isolated** (service-role clients, error-message leakage). Tests: guard 74/74, oracle 293/293, admin surface 508/508. |
| 2026-09-24 | Added the inherit-protection pattern | A page guarded by `app/admin/layout.tsx` has no local evidence that it is protected, so its own suite should pin the layout's FIRST statement — the form that survives commenting out, `try/catch` (which swallows the redirect) and an early return. Generalised to anything whose safety lives in another file |
| 2026-09-20 | **Corrected to the as-built state (slice 8)** | Added [As-Built State](#as-built-state--read-this-first) with the **72-row per-handler table** (38 gated / 7 inline / **27 knowingly open**) — the handler, not the file, is the unit, because slice 1 gated write verbs and left read verbs open in the *same* files. Replaced six claims that would have been **false** if written as originally planned: "all 44 route files are behind the gate", "this class of gap cannot recur" (true for **new** surfaces only), "all 21 `/admin` pages are protected on the server" (**there is no server page guard at all**), "one way to validate" (one way exists and is enforced for new code; 7 inline copies remain in use), "the Settings screen is retired" (it is **non-functional and gated**, never retired), and the reward-config mirror drift (moot — the live fact is that the full reward ruleset including abuse caps is **anonymously readable**). Documented CI enforcement, the PARKED/PERMANENT split, the ratchet rule, and the guard's own two known gaps. Open items reworked: 1 is **partly** closed (app-code side enforced; the write and the live `pg_policies` read remain), 2 is **38/72**, and new items 7–10 record error-response conformance (**26 of 44** files), the precedence gap, the repository-pattern migration, and a stray `console.error`. |
| 2026-09-20 | `profiles.role` self-promotion closed | Recorded the database guard (`20261002_profiles_role_privilege_guard.sql`), the route and UI changes, and the cleanup of the three live `admin` rows. Corrected the "nothing reads `profiles.role` for access" claim, which was true of the code but not of history — a dropped `system_settings_config` policy and the profile PUT both trusted it. Added the inherited-normaliser rule for any future reader, and the two knowingly-unclamped spelling classes. |
| 2026-09-26 | Admin reorganisation slice 4 (Health landing) | Register row **81** (`health-summary#GET`, gated from birth). Census re-measured: **81 handlers / 52 route files = 75 `requireAdmin` + 6 inline + 0 open**; no guard cap moved. `/admin` pages re-counted: **24** `page.tsx` files (the old dashboard moved to `/admin/platform-dashboard`, URL-only; `/admin` is now Health). All still client components (R8) under the guarded layout |
| 2026-09-26 | Merge: admin reorganisation slice 4 + Admin Archiving slice 1 | Both branches added one handler gated from birth and each numbered it row 81. After the merge: row 81 `health-summary#GET`, row 82 `archiving#GET`. Census re-measured on the merged tree: **82 handlers / 53 route files = 76 `requireAdmin` + 6 inline + 0 open**; **25** `/admin` pages. The "All 21 pages" truth-table row and the precedence-gap figures are updated to match; no guard cap moved (R1 parked = 6) |
| 2026-09-26 | Admin Archiving slice 2b: 83 = 77 gated + 6 inline + 0 open, 54 files | Register row **83** `archiving/runs#POST` (start or continue an archive run; 409 while runs are switched off), `requireAdmin` as its first statement, pinned by its route test P-15 and added to `adminGate.writes` (58 → 59). Census re-measured on the branch: 54 route files, 83 handlers, 6 without `requireAdmin`. No guard cap moved. CLAUDE.md admin row (82 / 53 / 76) flagged to the user, not edited |
| 2026-09-27 | Admin reorganisation slice 5: 84 = 78 gated + 6 inline + 0 open, 55 files | Register row **84** `jobs-queues#GET` (the Scheduled jobs & queues page), `requireAdmin` as its first statement. Census re-measured from disk after merging `origin/main` (Admin Archiving slices 2b and 3): 55 route files, 84 exported handlers, 6 without `requireAdmin` (the 6 inline rows). `/admin` pages re-counted: **26** (`jobs-queues` added, a client page under the guarded layout). No guard cap moved |
| 2026-09-29 | Credit deduction slice 4a: register row 85 | Row **85** `business-os/credits/report#GET` (the operator cost report), gated from birth with `requireAdmin` as its first statement. **Census not re-derived here:** a quick count on this branch finds 88 exported handlers in 58 `route.ts` files under `app/api/admin/`; the difference from 84 + 1 is the invite routes (`business-os/invites`, `business-os/invites/[inviteId]/revoke`, three handlers), which are gated but were never registered. Flagged to TL for the next census; no cap moved |
| 2026-09-30 | Credit deduction slice 4b: register row 86 | Row **86** `business-os/credits/leak-check#GET` (the on-demand credit leak check), gated from birth with `requireAdmin` as its first statement. Census still not re-derived (see the 4a row above); no cap moved |
| 2026-10-02 | A refused admin access is now recorded — on three surfaces only | `requireAdmin`, `requireAdminPage` and the refused act-as each write one `audit_trail` row (`action = SECURITY_UNAUTHORIZED_ACCESS`) when the admin check answers "no". Added a **"What is NOT true"** row recording that the **6 hand-rolled handlers record nothing on refusal**, so that action covers the three shared surfaces only and an empty filter result is not "nobody probed"; closing it is part of the parked slice 4. No gate, count or cap changed |
| 2026-10-02 | ADMIN_BOS_CLEANUP slice 1: Admin users page read-only, slice 7's routes deleted, R4 → 0, census 87 = 81 + 6 + 0, 58 files | `/admin/settings` ("Admin users") rewritten as a **truthful read-only list** (active `admin_users` rows, `ADMIN_EMAILS`-only addresses, overlap marker); its only request is the new **`GET /api/admin/admins`** (row 87, `requireAdmin` first, repository read, 500 never an empty list, counts-only logs). `settings/admin-users` (GET + POST) and `settings/platform-users` (GET) **deleted**, folding in admin-authz slice 7 (rows 47–49 struck). One `ADMIN_EMAILS` parser for app code, `lib/admin/adminEmailsEnv.ts` (the seed script's copy is OI-12). Guard **R4 parked 2 → 0**, no other cap moved; `adminGate.writes` 59 → 57. Census **re-measured from disk** (method in [As-Built State](#as-built-state--read-this-first)): 89 / 59 files on `023dde98`, **87 / 81 + 6 / 58 files** after; the three gated-but-unregistered invite handlers registered as rows 88–90 (doc only) so live rows = measured handlers. Added "Removing an admin" to [Bootstrapping Admins](#bootstrapping-admins), including the seed re-activation trap and the `is_platform_admin()` asymmetry. OI-2b and OI-3 done; "What is NOT true" Settings row restated |
| 2026-10-03 | ADMIN_BOS_CLEANUP slice 2: `/admin` pages 27 → 28 | `agentspilot-billing` added (the AgentsPilot grace period, boost packs and calculator, moved off `/admin/system-config`, which is now Model pricing only). It is a client page under the guarded layout and inherits the guard without an edit. The page truth-table row now names all seven pages added since 2026-09-21 (`business-os-llm` was missing from the old list; `business-os-invites` arrived after the 2026-09-27 count). No handler, register row, census or cap changes. The `system-config/pricing` write handlers (PUT, POST, DELETE) now flush their audit entries before responding |
| 2026-10-03 | Credit deduction slice 11c: register row 91, census 88 = 82 + 6 + 0, 59 files | Row **91** `business-os/credits/accounts/[accountId]#GET` (the admin per-account credit view behind the Credits block of the Businesses panel), gated from birth with `requireAdmin` as its first statement. Census **re-measured from disk** with the method in [As-Built State](#as-built-state--read-this-first): **88 / 82 + 6 / 59 files**. No cap moved (SA OP-34: the caps count exemptions; a handler gated from birth moves none) |
| 2026-10-04 | ADMIN_BOS_CLEANUP slice 7d: register row 91, census 88 = 82 + 6 + 0, 59 files | Row **91** `jobs-queues/drain#POST` ("Drain now"), gated from birth with `requireAdmin` as its first statement. Census re-measured from disk on `5b26c361` plus this slice: **88 / 82 + 6 + 0 open / 59 files** (was 87 / 81 + 6 / 58). `adminGate.writes` 57 → 58. No cap moved, no exemption. Note added under [As-Built State](#as-built-state--read-this-first) |
| 2026-10-04 | ADMIN_BOS_CLEANUP slice 7a: register row 92, census 89 = 83 + 6 + 0, 60 files | Row **92** `jobs-queues/items#GET` (the read-only queue item list), gated from birth with `requireAdmin` as its first statement. Census re-measured from disk on `61bda100` plus this slice with the authz guard's own scanner: **89 / 83 + 6 + 0 open / 60 files** (was 88 / 82 + 6 / 59). `adminGate.writes` unchanged at 58 (a GET with its own four denial cases). No cap moved, no exemption. Headline, "What is true", register heading and summary line updated in place (CR7D-1); note added under [As-Built State](#as-built-state--read-this-first) |
| 2026-10-04 | Second merge of `origin/main` into credit deduction slice 11c: rows 91–94, census 91 = 85 + 6 + 0, 62 files | Slice 7a took row **92** (`jobs-queues/items#GET`) on `main`; slice 11c's `business-os/credits/accounts/[accountId]#GET` moves to **93** and `business-os/ai-activity#GET` to **94**. Re-measured with the guard's `scanHandlers` on the merged tree. Supersedes the first merge row's numbering (11c 92, ai-activity 93) |
| 2026-10-04 | ADMIN_BOS_CLEANUP slice 7b: register row 95, census 92 = 86 + 6 + 0, 63 files | Row **95** `jobs-queues/items/action#POST` ("Cancel item", the first admin write to a live queue row), gated from birth with `requireAdmin` as its first statement. Rebased onto `7eac5b98`, where `main` already holds row 93 (`business-os/credits/accounts/[accountId]#GET`) and row 94 (`business-os/ai-activity#GET`); this slice's own doc-only row for ai-activity was dropped. Census re-measured from disk on `7eac5b98` plus this slice with the authz guard's own `scanHandlers` and `stripComments`: **92 / 86 + 6 + 0 open / 63 files** (was 91 / 85 + 6 / 62). `adminGate.writes` 58 → 59. No cap moved, no exemption. Headline, "What is true", register heading and summary line updated in place (CR7D-1); note added under [As-Built State](#as-built-state--read-this-first) |
| 2026-10-04 | Admin delete AD-1b: register rows 96–97, census 94 = 88 + 6 + 0, 65 files | Row **97** `users/[id]/deletion/preview#POST` (the read-only admin deletion preview), gated from birth with `requireAdmin` as its first statement. Row **96** `business-os/ai-activity/drill-down#GET` (Admin AI Activity B2a, gated from birth on `main` but unregistered) added doc-only. Census re-measured from disk on `0db9da62` plus this slice with the authz guard's own `scanHandlers`: **94 / 88 + 6 + 0 open / 65 files** (was 93 / 87 + 6 / 64 on the base). `adminGate.writes` 59 → 60. No cap moved, no exemption |
| 2026-10-04 | ADMIN_BOS_CLEANUP slice 7c: row 95 text names retry | Row **95** `jobs-queues/items/action#POST` now also takes `action: 'retry'` ("Retry item", one more send attempt for one failed queue item); its text is updated in place. **No handler added by this slice:** `adminGate.writes` is unchanged, no cap moved, no exemption. Row 96 (`business-os/ai-activity/drill-down#GET`) was registered by admin delete AD-1b first, so 7c no longer adds it; the census figures are AD-1b's (94 = 88 + 6 + 0, 65 files) as of the merge of `main` into 7c on 2026-10-06. |
| 2026-10-06 | Admin delete AD-2a: register row 98, census 95 = 89 + 6 + 0, 66 files | Row **98** `users/[id]/deletion/commit#POST` (the admin business-deletion commit, destructive once active, shipped inactive behind the `ADMIN_BUSINESS_DELETE_ENABLED` off switch and the held RPC), gated from birth with `requireAdmin` as its first statement. Census re-measured from disk on `4c1b630a` plus this slice with the authz guard's own `scanHandlers`: **95 / 89 + 6 + 0 open / 66 files** (was 94 / 88 + 6 / 65). `adminGate.writes` 60 → 61. No cap moved, no exemption |
| 2026-10-09 | Credits boost slice 4b.2: register rows 99–102, census 99 = 93 + 6 + 0, 69 files | Row **102** `business-os/credits/boost/reconcile#POST` (run the boost reconcile pass now), gated from birth with `requireAdmin` as its first statement. Rows **99–101**, the three test-account cleanup handlers (OX-1r, gated from birth on `main` but unregistered), added doc-only. Census re-measured from disk on `88b1938f` plus this slice: **99 / 93 + 6 + 0 open / 69 files** (was 98 / 92 + 6 / 68 on the base). `adminGate.writes` 64 → 65. No cap moved, no exemption |
| 2026-10-09 | Credits boost slice 6a: register row 103, census 100 = 94 + 6 + 0, 70 files | Row **103** `business-os/credits/accounts/[accountId]/boost#GET` (the read-only admin "Credit top-ups" view), gated from birth with `requireAdmin` as its first statement. Census re-measured on `90c33582` plus this slice: **100 / 94 + 6 + 0 open / 70 files** (was 99 / 93 + 6 / 69). `adminGate.writes` unchanged. No cap moved, no exemption |
| 2026-10-10 | Credits boost slice 6b: row 74 text names the two cap ops | `business-os/entitlements/accounts/[accountId]#POST` gains `set_boost_cap` / `end_boost_cap`. **No handler added by this slice**: `adminGate.writes` unchanged, no cap moved. Census note: a scratch count on `origin/main` `7e5964ec` plus this slice finds **101 handlers / 95 + 6 + 0 open / 71 files**, one more than the 100 registered at 6a; the extra handler landed on `main` from another change and is not registered here (flagged to TL, not this slice's scope) |
| 2026-10-13 | Admin users page wording (LF-5) | The revoke step quotes the page's new section title "Admins set in the server configuration" (was "Granted by the ADMIN_EMAILS environment setting"). Doc text only |
| 2026-10-14 | AI model price review slice 3: register rows 104–107, census 104 = 98 + 6 + 0, 74 files | Re-counted from disk (SA C-9): 72 route files and 102 handlers on `799f8018`, two of them never registered (`business-os/finance#GET`, `business-os/test/take-credits#POST`, both `requireAdmin` first, rows 104–105, doc only). Slice 3 adds `model-pricing/manual-entries#POST` and `model-pricing/comparison#GET` (rows 106–107), both `requireAdmin` first statement. No guard cap changes |
| 2026-10-15 | AI model price review slice 5: register rows 108–109, census 106 = 100 + 6 + 0, 75 files | Rows **108** `model-pricing/fetch-runs#POST` ("Check provider prices") and **109** `model-pricing/fetch-runs#GET` (its status), both gated from birth with `requireAdmin` as the first statement. Census re-counted from disk on `86dd3266` plus this slice: 75 route files. No guard cap changes |
| 2026-10-16 | AI model price review slice 6: rows 57/59/60/61 struck, row 110 added, census 103 = 97 + 6 + 0, 75 files | Sync (`system-config/pricing/sync#POST`) and the single-row `system-config/pricing` `PUT`, `POST` and `DELETE` deleted (MP-FR-11); `GET` (row 58) stays. Row **110** `business-os/test/plan-test-clock#POST` registered: gated, landed in `be3eab13` without a row. Re-counted from disk; no guard cap moved (no exemption names either pricing file). Stale totals in the truth table and the register summary corrected |
| 2026-10-16 | Money M-5: the cost report's page moved | Rows 85 and 86 name the page their routes serve: Charge checks (`/admin/finance/charges`), where the Business OS AI "Costs & credits" tab moved. No route, gate or count changed |
| 2026-10-17 | Money M-8: the dashboard route marked redundant | Rows 22 and 23 note that `/api/admin/dashboard` is redundant (BD-34): kept, still gated by `requireAdmin`, comment-only change; its only caller is the redundant Platform dashboard page, whose hidden sidebar item was removed. No census change |
| 2026-10-17 | AI model price review slice 8: register rows 111–113, census 106 = 100 + 6 + 0, 78 files | Rows **111** `model-pricing/apply#POST` (the one in-app live-price writer, through `ai_price_apply_lines`), **112** `model-pricing/dismiss#POST` and **113** `model-pricing/apply-batches/[batchId]/margin-review#POST`, all `requireAdmin` first statement. Census re-counted from disk on `c32a0093` plus the slice: 78 `route.ts` files under `app/api/admin/`, 106 exported handlers (HEAD included, as before), 6 without `requireAdmin` (the 6 inline rows). No guard cap moved |
| 2026-10-18 | Slice 8 re-count after merging `f7f69aaf`: rows 114–117, census 110 = 104 + 6 + 0, 81 files | Main added `business-os/finance/history#GET`, `users/[id]/data-exports#GET`, `#POST` and `users/[id]/data-exports/[jobId]/parts/[partNo]/download#POST`, all `requireAdmin`, without register rows; registered here (doc only). Re-counted from disk: 81 `route.ts` files, 110 handlers (HEAD included), 6 without `requireAdmin`. No guard cap moved |
| 2026-10-18 | AI model price review slice 9: register row 118, census 111 = 105 + 6 + 0, 82 files | Row **118** `model-pricing/history#GET` (the read-only per-model price history), `requireAdmin` first statement. Census re-counted from disk on `f7429b57` plus the slice: 82 `route.ts` files under `app/api/admin/`, 111 exported handlers, 6 without `requireAdmin` (the 6 inline rows). The register summary line, stale since slice 6, corrected to 105 · 6 · 0 and 118 rows / 111 live. No guard cap moved |
| 2026-10-26 | Admin environment view EC-1: register row 119 | Row **119** `environment#GET` (the read-only environment configuration view), `requireAdmin` first statement, `no-store` on every response. `npm run test:authz-guard` passes with no edit: its gated-handler checks are floors and its caps are on exemptions, so no cap moved. **Census not re-derived here:** 89 `route.ts` files are on disk under `app/api/admin/` against 82 at the last count, and six of them, all landed on `main` by other streams, have no register row yet (`business-os/billing/accounts/[accountId]`, `business-os/billing/plans/[planId]`, `business-os/billing/subscriptions`, `exchange-rates`, `exchange-rates/sync`, `exchange-rates/[currencyCode]`). Registering them and re-counting belongs to a census pass, not to this slice |
| 2026-10-27 | Admin register census: rows 120–125; hand-maintained totals removed | Six handlers landed on main gated from birth with `requireAdmin` as their first statement, but without a register row: `business-os/billing/subscriptions#GET` (P-8a.1), `business-os/billing/accounts/[accountId]#GET` (P-8a.2), `business-os/billing/plans/[planId]#GET` (Money MK-8), `exchange-rates#GET`, `exchange-rates/[currencyCode]#PATCH` (Admin Exchange Rates slice 1a) and `exchange-rates/sync#POST` (slice 1e). Registered as rows **120–125**, doc only; a re-count on `554367c8` found no other handler without a row. **The handler and page totals, and the chain of dated re-count notes under As-Built State, were removed**: nothing reads them, they drifted whenever a route landed without a doc edit (this census is the latest instance), and the `Admin authz surface guard` already proves coverage on every PR. As-Built State and "What is true" now point at the guard as the source of truth; earlier Change History rows keep their figures as a record. No code, cap or exemption changed |
| 2026-10-30 | Export redesign MX-3.1: rows 115–117 struck, census 117 = 111 + 6 + 0, 89 files | The admin data export routes (`users/[id]/data-exports#GET`, `#POST` and `users/[id]/data-exports/[jobId]/parts/[partNo]/download#POST`) were deleted with the ZIP (BQ-E6.1-1; MX-5 adds "Send export to owner"). Re-counted from disk (SA MX-3.1 C-5), not subtracted by hand: on `main` `a0804002` `app/api/admin` holds 91 route files and 120 handlers; after this slice **89 files and 117 handlers = 111 `requireAdmin` + 6 inline (the guard's R1/R2 caps, unchanged) + 0 open**. `adminGate.writes` 69 → 66. `npm run test:authz-guard` passes with no edit (its route count is a floor). No exemption or cap moved |
| 2026-11-04 | Export redesign MX-5: rows 126–127, census 119 = 113 + 6 + 0, 90 files | "Send export to owner" adds `users/[id]/export-sends#GET` and `#POST`, both gated from birth with `requireAdmin` as their first statement (SA MX-5 M-1), and both added to `adminGate.writes` (66 → 68). Re-counted from disk on the MX-5 branch (off `4c389406`), not added by hand: `app/api/admin` holds **90 route files and 119 handlers = 113 `requireAdmin` + 6 inline (the guard's R1/R2 caps, unchanged) + 0 open**. `npm run test:authz-guard` passes with no edit: its gated-handler checks are floors |
| 2026-11-26 | PROD-1c A-1: the test and debug surface is gated in production | New § The test and debug surface. `testSurfaceRouteGate` / `testSurfacePageGate` (`lib/security/testSurfaceGate.ts`) refuse anyone but an admin in production, through `requireAdmin` and `requireAdminPage`: the routes with a real 404, the pages with the not-found screen at HTTP 200 (`noindex`, no content; F-10). `requireAdminPage` gains an optional `onRefusal` (`'redirect'` default, `'notFound'`); `/admin` is unchanged. Refusal audit labels unchanged (`admin_api` / `admin_page`). G-9 asserts the gates and the client-only render entries. The handler parser `scanHandlers` moved, unchanged, from the surface guard to `tests/helpers/source-scan.ts` so G-9 reuses it |
| 2026-11-27 | PROD-1c F-2: the test and debug surface refuses non-admins on every deployment | § The test and debug surface: the gate no longer has a production-only branch (`isTestSurfaceClosed()` deleted), so previews, `next dev`, a local `next start` and Jest refuse a non-admin exactly as production does; production is unchanged. The "fails closed on an unrecognised `VERCEL_ENV`" sentence went with it: nothing reads one. New paragraph: a developer must be an admin in the database their deployment uses; refusals off production are recorded too, and on a preview that shares production's database they add to the Health refused-access tile (accepted). `app/api/v6/test-direct-generation` also runs its own `requireAdmin` after the gate (as `execute-test`). [F-2 workplan](/docs/workplans/prod-1c-f2-admin-only-test-surfaces-workplan.md) |
| 2026-11-27 | Contact inbox standard: row 38 struck | `messages/[id]/replay#POST` deleted (D-4); `adminGate.writes` 68 → 67. `app/api/admin` now holds 89 `route.ts` files (counted from disk). The three remaining Messages handlers keep `requireAdmin` as their first statement and now reach the database through `ContactMessagesRepository`. No guard cap moved |
| 2026-11-29 | PROD-1c F-2 FU-1: an unused test route is removed | § The test and debug surface: `app/api/v6/test-direct-generation` is deleted (it had no caller), so it leaves the gated-surface row. No other surface, gate or admin route changed. [FU-1 workplan](/docs/workplans/prod-1c-fu1-delete-t9-direct-generation-workplan.md) |
| 2026-12-06 | `ADMIN_EMAILS` grant removed: the table is the only source | Agreed Design: the "Runtime safety net" row is reversed (SA R-7) and Bootstrap is one SQL statement. `isAdmin` resolves in 2 steps; the email set is lowercased, not trimmed, matching `is_platform_admin()` exactly. `listAdminEmails` is table-only. The env parser and the seed script are deleted, so Open Item 12 is closed, and `GET /api/admin/admins` and the Admin users page show table rows only. § Bootstrapping Admins is rewritten to the one SQL path, removing a personal address from this doc. § Removing an admin drops the env steps, and the asymmetry note now reads "always agree". New Open Items 13 (stale cache age) and 14 (table comment). [Requirement](/docs/requirements/ADMIN_EMAILS_ENV_REMOVAL_REQUIREMENT.md), [workplan](/docs/workplans/ADMIN_EMAILS_ENV_REMOVAL_WORKPLAN.md) |
| 2026-12-08 | Learning loop Phase B slice B-1: register row 128, census 117 = 111 + 6 + 0, 91 files | Row **128** `business-os/accounts/[accountId]/learning-loop#GET` (the per-business learning-loop measures), gated from birth with `requireAdmin` as its first statement. Census re-counted from disk on `3c21177e` plus the slice: 91 `route.ts` files under `app/api/admin/`, 117 exported handlers, 6 files without `requireAdmin` (the 6 inline rows). No guard cap moved, no exemption |
| 2026-12-13 | Issue reporting admin side: register rows 129–133 | Five handlers gated from birth with `requireAdmin` as their first statement: `issue-reports#GET`, `issue-reports/[reference]#GET`, `issue-reports/[reference]/screenshot#GET` and `#DELETE`, `issue-reports/[reference]/status#POST`. The two writes join `adminGate.writes` (67 → 69). The page `/admin/issue-reports` is a client page under the guarded layout (no server props, pinned by its source guard, SA RC-1). No cap or exemption moved; totals are not hand-maintained (2026-10-27) |
