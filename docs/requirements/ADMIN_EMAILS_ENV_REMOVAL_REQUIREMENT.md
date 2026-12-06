# Requirement: Remove the `ADMIN_EMAILS` Environment Setting

> **Last Updated**: 2026-12-06

**Created by:** BA
**Status:** ✅ Merged (PR #749, `bb7f5e35`) and live on staging. Rollout record: the workplan's Environment changes. Owed: R-5, a production bootstrap `admin_users` row at production setup.
**Branch:** `fix/remove-admin-emails-env` (one small PR)

## Overview

Today a person can become a platform admin in two ways: an active row in the `admin_users` table, or their address in the `ADMIN_EMAILS` environment setting. The second path grants admin in the app gates but not in the database predicate `public.is_platform_admin()`, so an env-only admin is half an admin (a split-brain). Barak decided on 2026-12-06 (not to be re-opened) that the new production environment will not set `ADMIN_EMAILS`, and that admin access must come **only** from `admin_users`. This requirement removes every app use of the setting, and has it deleted from staging too.

---

## Business Goal

- One source of truth for "who is an admin": the `admin_users` table, the same one the database predicate already reads.
- No deployment setting can grant admin. A Vercel env change can no longer make someone an admin without a database record and an audit-visible row.
- Production starts clean. The setting never exists there.

---

## Scope

**In scope**

| # | Area | Change |
|---|---|---|
| S-1 | `lib/services/AdminAccessService.ts` | Remove step 3 of `resolveAdminMatch` (the env grant). `isAdmin` and `checkAdminStatus` answer from the bound `user_id` and the email row only. The email self-heal (step 2) stays. |
| S-2 | `listAdminEmails()` | Returns active `admin_users` emails only. On a DB failure it returns an empty list and logs an error (no env fallback). |
| S-3 | `lib/admin/adminEmailsEnv.ts` | Delete the file and its test, once no caller remains. |
| S-4 | `GET /api/admin/admins` + `lib/admin/adminList-types.ts` | Drop `tableAdmins[].alsoInEnv` and `envOnlyAdmins[]`. The response is the active table rows only. |
| S-5 | `/admin/settings` page | Remove the "Added through the ADMIN_EMAILS setting" section, the "also in env" marker, and the footer text about `ADMIN_EMAILS` and redeploys. New footer: access comes only from the `admin_users` table. |
| S-6 | Admin environment view | Remove `ADMIN_EMAILS` from `lib/admin/environment/catalogue.ts` and the `list-admin-emails` display kind from `classifyEnvironment.ts` (see Q-3). |
| S-7 | `scripts/seed-admin-users.ts` | Delete it, or convert it to take addresses as CLI arguments (Q-1). **Either way the real personal email in its tracked comment is removed.** |
| S-8 | Tests | Update or delete every test listed under Integration Points so the suite is green and asserts the new behaviour. |
| S-9 | Comments | Update the comments that mention the setting in `lib/server/route-identity.ts`, `lib/business-os/purge/purgeAuthz.ts`, `lib/repositories/AdminUserRepository.ts`, `app/api/admin/model-pricing/manual-entries/route.ts`. |
| S-10 | Living docs | Update `docs/admin/ADMIN_IDENTIFICATION_AND_ACCESS.md` (Agreed Design, Components, Runtime Flows, Lifecycle, Bootstrapping, test-surface paragraph), `docs/VERCEL_ENV_SETUP.md`, `docs/BUSINESS_OS_TEST_PAGE_SCOPE.md`, `docs/V2_TEST_PAGE_SCOPE.md`, and `.env.example` if it lists the setting. |
| S-11 | Staging | Barak deletes `ADMIN_EMAILS` from the staging Vercel settings, after the coverage check (see Rollout). |

**Out of scope**

- Applied migrations (`20260701_create_admin_users.sql`, `20260920a_…`) — they are history, never edited.
- Historical requirement and workplan docs under `docs/requirements/` and `docs/workplans/` — left as written.
- Any admin add/remove UI. Granting and revoking stay SQL (or the seed script, if kept).
- `is_platform_admin()` — unchanged; it already reads the table only.
- The six hand-rolled admin handlers (parked slice 4) — they call the same service, so they inherit S-1 with no edit.

---

## What Changes When the Setting Is Gone

| Behaviour | Before | After |
|---|---|---|
| Admin gate (`requireAdmin`, `requireAdminPage`, test-surface gates) | Table row **or** env address | Table row only |
| Act-as (`lib/server/route-identity.ts`, via `isAdmin`) | Table row or env address may act as | Table row only |
| `isAdminById` | Table only | Unchanged |
| App gate vs `is_platform_admin()` | Can disagree for an env-only admin | Always agree |
| Notification recipients (blocked-email alert, calibration admin alert) | Table ∪ env | Table only |
| Recipients when the `admin_users` read fails | Env addresses only | Empty list, error logged; the alert is not sent (Q-2) |
| First admin in a fresh environment | Put the address in `ADMIN_EMAILS` | Insert an `admin_users` row by email (below) |
| Local `next dev` and previews | Env or row | A row in the database that deployment uses |

### Bootstrapping the first admin (replacement path)

In the SQL editor of the target environment, as the service role, insert one row by email only:

```sql
insert into public.admin_users (email, notes)
values ('admin@example.com', 'bootstrap');
```

`user_id` is left NULL. On that person's first signed-in admin request, step 2 of `resolveAdminMatch` matches the email and binds their `user_id` (the existing self-heal). No redeploy and no environment setting is needed. Revoking stays `is_active = false`.

---

## Rollout and Ordering

The env-only admin list on staging `/admin/settings` is the only probe that shows who the setting grants without reading its value, and this PR removes that list. So the check must happen **before** merge.

| Step | Who | Done when |
|---|---|---|
| R-1 | Barak | Staging `/admin/settings` shows **no** "Added through the ADMIN_EMAILS setting" entries. If any appear, insert an `admin_users` row for each first, then re-check. |
| R-2 | RM | PR merged and deployed to staging. |
| R-3 | Barak | Staging `ADMIN_EMAILS` deleted in Vercel, following the `env-change-protocol` skill; redeploy. |
| R-4 | Barak / QA | Probe: each expected admin still opens `/admin` on staging; the environment view no longer lists the setting. |
| R-5 | — | Production: the setting is **never** created. The production checklist states this. |

---

## Functional Requirements

1. FR-1: No app code reads `process.env.ADMIN_EMAILS`.
2. FR-2: `isAdmin` grants only for an active `admin_users` row (by bound `user_id`, or by email with self-heal).
3. FR-3: `listAdminEmails()` returns active table emails only; on read failure an empty list plus an error log.
4. FR-4: `GET /api/admin/admins` returns table rows only; no env-derived field.
5. FR-5: `/admin/settings` shows no text, section or marker about `ADMIN_EMAILS`.
6. FR-6: The admin environment view does not catalogue `ADMIN_EMAILS`.
7. FR-7: No tracked file contains a real personal email address in place of the seed script's comment.

## Non-Functional Requirements

- **Security:** fails closed exactly as today. Removing a grant path must never widen access.
- **Public repo:** no real addresses, project refs, IDs or domains in code, tests, comments or docs; use `example.com`.
- **Size:** one small PR; no migration.

---

## Acceptance Criteria

- [ ] AC-1: A user whose address is in `ADMIN_EMAILS` but who has no active `admin_users` row is refused by `requireAdmin` (403) and `requireAdminPage`, with a unit test that sets the variable and proves it is ignored.
- [ ] AC-2: A user with an active row (bound, or email-only with NULL `user_id`) passes, and the email-only case binds `user_id` (self-heal test kept).
- [ ] AC-3: Act-as is refused for an env-only address (test through `isAdmin`).
- [ ] AC-4: `listAdminEmails()` returns table emails only, ignores the variable, and returns `[]` with an error log when the repository fails.
- [ ] AC-5: `GET /api/admin/admins` has no `alsoInEnv` or `envOnlyAdmins` field; its route test pins the new shape, and `requireAdmin` still runs first.
- [ ] AC-6: `/admin/settings` render tests assert none of the removed text appears and the new footer does.
- [ ] AC-7: The environment view no longer lists `ADMIN_EMAILS`; classify and serialisation tests updated; the client-boundary guard test no longer depends on an `adminEmailsEnv` import string (or uses a neutral fixture).
- [ ] AC-8: A repo-wide search of `origin/main` after merge finds `ADMIN_EMAILS` only in applied migrations, historical requirement/workplan docs, this document, and any guard test that asserts its absence.
- [ ] AC-9: The seed script's real email is gone; the script is deleted or takes addresses as arguments (per Q-1).
- [ ] AC-10: The living docs in S-10 describe the table as the only source and give the bootstrap SQL above.
- [ ] AC-11: Typecheck clean for touched files; full Jest suite green.
- [ ] AC-12: Rollout R-1 is recorded before merge; R-3 and R-4 after deploy.

---

## Open Questions (for SA)

- [ ] Q-1: Seed script — delete it (bootstrap is one SQL insert), or convert it to CLI arguments? **BA suggests delete**; one bootstrap path is simpler and the script's env read would otherwise survive. (raised by: BA | status: open)
- [ ] Q-2: With no env fallback, a failed `admin_users` read leaves alert recipients empty. Accept (log an error, skip the send), or keep a last-known-good list from the 60 s cache? **BA suggests use the cached set if present, else accept the empty list.** (raised by: BA | status: open)
- [ ] Q-3: Environment view — remove the entry entirely, or keep it as "retired: must be Not set" so a leftover value on any deployment is visible? **BA suggests keep it as retired**, display Set / Not set only, with no count. (raised by: BA | status: open)
- [ ] Q-4: Add a source guard test asserting no app code reads `ADMIN_EMAILS`, so the grant path cannot return? It must fit the existing Jest gate with no added CI time. **BA suggests yes.** (raised by: BA | status: open)
- [ ] Q-5: Confirm the rollout order (coverage check R-1 before merge, env delete R-3 after deploy) is correct and that the `env-change-protocol` probe in R-4 is sufficient. (raised by: BA | status: open)
- [ ] Q-6: Confirm there is no other reader of the setting outside the traced list (middleware, crons, scripts, CI workflows) on `origin/main`. (raised by: BA | status: open)
- [ ] Q-7: Security ruling: this reverses the "Runtime safety net" row of the Agreed Design in `ADMIN_IDENTIFICATION_AND_ACCESS.md`. Confirm the reversal and that no fail-open path is introduced. (raised by: BA | status: open)

---

## Notes on Integration Points

| Area | Files |
|---|---|
| Service and gates | `lib/services/AdminAccessService.ts`, `lib/admin/adminEmailsEnv.ts`, `lib/admin/requireAdminRoute.ts`, `lib/admin/requireAdminPage.ts`, `lib/server/route-identity.ts` |
| Recipients | `lib/email/blockedEmailAlert.ts`, `app/api/v2/calibrate/batch/route.ts` (no code change expected) |
| Admin list | `app/api/admin/admins/route.ts`, `lib/admin/adminList-types.ts`, `app/admin/settings/page.tsx` |
| Environment view | `lib/admin/environment/catalogue.ts`, `lib/admin/environment/classifyEnvironment.ts` |
| Script | `scripts/seed-admin-users.ts` |
| Tests | `lib/services/__tests__/AdminAccessService.test.ts`, `lib/admin/__tests__/adminEmailsEnv.test.ts`, `app/api/admin/admins/__tests__/route.test.ts`, `app/admin/settings/__tests__/page.render.test.tsx`, `app/admin/settings/__tests__/adminUsersLayout.render.test.tsx`, `app/api/admin/__tests__/adminGate.writes.test.ts` (comment), `lib/admin/environment/__tests__/classifyEnvironment.test.ts`, `lib/admin/environment/__tests__/serialisation.test.ts`, `app/admin/environment/__tests__/clientBoundary.guard.test.ts`, `lib/email/__tests__/blockedEmailAlert*.test.ts` (mock only, likely unchanged) |
| Database | `admin_users`, `public.is_platform_admin()` — no schema change |

---

## SA Review (2026-12-06)

**Reviewed by SA — 2026-12-06, against `origin/main` at the branch point.**
**Status:** APPROVED WITH CONDITIONS (C-1 to C-7 below). One small PR, no migration, no new CI job.

### Rulings on the open questions

| # | Question | Ruling |
|---|---|---|
| SA R-1 | Q-1 seed script | **Delete it.** One bootstrap path: the SQL in this doc, amended per C-2. Deleting it also closes Open Item 12 of the access doc (the second parser) and removes the script's own `process.env` read and its `console.*` calls. |
| SA R-2 | Q-2 empty recipients | **Accept, no new code.** `getCache()` already returns the last good admin set when a read fails and one exists (the stale fallback), so BA's "cached set if present" is today's behaviour. The `catch` → `[]` path is reached only when this server instance has never read the set; keep the error log there. No separate last-known-good list. |
| SA R-3 | Q-3 environment view | **Keep the entry, retired.** `personal`, kind `'single'` (Set / Not set, no count), expected `exp('X','X','X')`, `consumedBy: { by: 'environment-page', note: … }`, role text starting "Retired:", following the `SUPABASE_URL` precedent in the same file. Remove the `'list-admin-emails'` kind from `EnvPersonalKind` and from `personalDisplay`'s switch. A leftover value then shows as Set with the existing `should-not-be-set` diagnostic, which is the probe R-4 and R-5 need. |
| SA R-4 | Q-4 source guard | **Yes, with no new tree walk.** The retired entry's `consumedBy` marker makes the existing drift guard (`catalogueDrift.guard.test.ts`, G3-1c) fail the gate if any code under `app/`, `lib/`, `components/` or `hooks/` reads the name again. Pin that marker and the `X/X/X` expectation in `catalogue.test.ts` so it cannot be quietly dropped, and prove the runtime side in `AdminAccessService.test.ts` (variable set, still refused). Accepted gap: only `scripts/` is outside the drift guard (its `ROOT_FILES` also scans `middleware.ts`, `next.config.js` and `instrumentation*.ts`; corrected per workplan N-2), and after SA R-1 nothing there reads it. |
| SA R-5 | Q-5 rollout order | **Order correct** (coverage before merge, delete after deploy), with R-1 widened per C-7. R-3 needs the redeploy it already names: a Vercel setting change reaches only new deployments. The R-4 probe is sufficient once it includes the environment view row reading "Not set" with no diagnostic on every deployment that had the setting. |
| SA R-6 | Q-6 other readers | **Confirmed.** Re-traced independently: the only `process.env` reads are `lib/admin/adminEmailsEnv.ts` and `scripts/seed-admin-users.ts`. No hit in `.github/`, `middleware.ts`, `vercel.json`, `next.config.js`, `package.json`, `.claude/` or `.env.example`. One consumer the Scope table names only indirectly: `classifyEnvironment.ts` imports `parseAdminEmails`, so S-3 (delete the file) depends on S-6 landing in the same PR. |
| SA R-7 | Q-7 security | **Reversal of the "Runtime safety net" row confirmed. No fail-open path is introduced.** Analysis below. |

### Security analysis (Q-7)

| Method | After the change | Verdict |
|---|---|---|
| `isAdmin` | Grants on bound `user_id` or active email row only. Any error is still caught and answered `false`. The set of people it grants is a strict subset of today's. | No widening. The env path's `warn`, which logged an email address, goes with it. |
| `checkAdminStatus` | `true` / `false` / `null` unchanged in meaning; an env-only person now reads `false`, never `null`. Its caller (admin delete refusal) will therefore no longer refuse to delete an env-only person, which is consistent: after the change they are not an admin. R-1 makes the set empty first. | No fail-open. The `{ fresh: true }` path is unaffected (no cache, no stale fallback). |
| `listAdminEmails` | Table emails only; `[]` on a first-ever read failure. Both callers handle an empty list: the blocked-email alert skips with a `warn`, the calibration alert returns not-sent so a later run retries. | Fail-quiet, not fail-open; it gates nothing. |
| Stale cache fallback | Unchanged: a failed read serves the last good set, with no age limit. A row revoked just before an outage keeps access while that instance keeps failing to read. | Pre-existing, not widened (F-1). |
| Gate vs `is_platform_admin()` | They agree on every source **except letter case**: the SQL lowercases both sides, the service compares the caller's lowercased email to the row's email **as stored**. A hand-inserted mixed-case bootstrap row passes the database and fails the app gate. | Fail-closed, but it is a **new lockout path** for the replacement bootstrap that the env setting used to mask. Closed by C-1 and C-2. |
| Lockout beyond env-only admins | Only the case above, plus anyone whose admin access is a local `.env.local` value rather than staging's (C-7). | Covered by C-1, C-2, C-7. |

### Conditions (must be met in the PR or the rollout)

1. **C-1 Case-normalise the membership set.** In `AdminAccessService.toCache`, build `emails` from lowercased values (no trim, corrected per workplan N-5), matching `is_platform_admin()` exactly. Leave the self-heal lookup and `bindUserId` as they are: the repository's bind filters on the lowercased address, so pointing the self-heal at a mixed-case row would fail the update and drop the cache on every admin request. Such a row still passes by email every time, unbound, which is harmless. One unit test: an active mixed-case row passes `isAdmin` and `checkAdminStatus`.
2. **C-2 Bootstrap SQL.** Replace the example in "Bootstrapping the first admin" (and the copy in the access doc and `VERCEL_ENV_SETUP.md`) with the pattern of the applied seed migration: lowercase the address, and fill `user_id` from `auth.users` when the account already exists, falling back to NULL; `on conflict (email)` re-activates. Placeholder `admin@example.com`. No word "into" inside any string or comment in that SQL: the Supabase SQL editor misparses it. Binding up front means the email-match path is needed only for someone who has not signed up yet.
3. **C-3 Page and route shape together.** `isAdminListData` on `/admin/settings` must stop requiring `envOnlyAdmins`, or the page shows "Could not read the admin list" after the route change. Drop `envOnlyCount` and `overlapCount` from the route's log line. Accepted: an admin tab already open from the previous deployment shows that error until it is reloaded.
4. **C-4 Tests the Integration Points list misses or understates.** `lib/admin/environment/__tests__/catalogue.test.ts` (its hard-coded personal-kind list); `serialisation.test.ts` (its `jest.mock` of the deleted module would fail the whole suite, and its count expectation becomes a status); `adminEmailsEnv.test.ts`'s E-7 source scans go with the file; `checkAdminStatus` gets the env-only → `false` case beside AC-1 and AC-3. The service tests must set the variable on the instance under test, since the read is in the constructor today and disappears.
5. **C-5 Amend AC-8.** With SA R-3, the name legitimately remains in `catalogue.ts`, its environment tests, and the living docs that state it is retired. AC-8's allowed list adds those.
6. **C-6 Narrow FR-7 to the seed script**, which SA R-1 deletes. The same personal address is in many other tracked files (F-3); this PR does not change that and must not claim to.
7. **C-7 Widen R-1** (before merge). Barak confirms, by setting name only, never value: (a) every Vercel scope where the setting exists (Production, Preview for every branch, Development), not only staging; (b) every person who uses `/admin` or the test harnesses from `next dev` with an `.env.local` value has an active row in the database their local run uses; (c) if any production deployment has it set, its `/admin/settings` env-only list is empty too. The main session can add a read-only SQL count of active rows and of unbound rows per environment. R-3 deletes it from every scope found in (a).

### Things the requirement missed (flags, not conditions)

- **F-1** The stale-cache fallback has no age limit (see the table). Pre-existing; a candidate follow-up, not this PR.
- **F-2** The live table comment on `admin_users` still says it is seeded from the setting. Changing it needs a migration, which this PR excludes; fold it in the next migration that touches the table.
- **F-3** For Barak: the personal address removed from the seed script also appears in many other tracked files (archived files, test scenarios, scripts, docs) and in the applied seed migration `20260701_seed_admin_users.sql`, which holds two personal addresses, and in git history. Deleting the script does not reduce that exposure. Whether to act on it is a separate decision and a separate scope.
- **F-4** The applied migration `20260920a_…` says an env-only admin "is seeded on first API call anyway". That was never true. It is history and stays; the access doc should not repeat it.
- **F-5** When the alert recipient list is empty because the read failed, the blocked-email alert's `warn` says no admin address is on the allow-list. The wording misleads, but `listAdminEmails` has already logged the real error. Acceptable.

### Approval

[x] Requirement approved for the workplan, subject to C-1 to C-7. The workplan must show where each condition lands.

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-06 | Created | BA draft from Barak's decision of 2026-12-06 and the main session's trace of `origin/main`. Awaiting SA ruling on Q-1..Q-7. |
| 2026-12-06 | SA review | APPROVED WITH CONDITIONS. Rulings SA R-1..R-7 on Q-1..Q-7; conditions C-1..C-7 (case-normalised membership set, bootstrap SQL that binds `user_id`, page validator, missed tests, AC-8 and FR-7 amended, wider R-1); flags F-1..F-5. |
| 2026-12-06 | Workplan written | Dev: [ADMIN_EMAILS_ENV_REMOVAL_WORKPLAN.md](/docs/workplans/ADMIN_EMAILS_ENV_REMOVAL_WORKPLAN.md). Tasks T-1..T-17 mapped to S-1..S-11 and C-1..C-7; rollout R-1..R-5 per `env-change-protocol`; notes N-1..N-7 raised against the code. |
| 2026-12-06 | SA workplan review | Workplan APPROVED WITH CONDITIONS (W-1, W-2). Corrections made here: SA R-4 now says only `scripts/` is outside the drift guard (N-2); C-1 is lowercase only, no trim, so the app gate matches `is_platform_admin()` exactly (N-5). |
| 2026-12-06 | SA code review | Code approved for QA. 46 suites / 1529 tests pass; no typecheck errors in touched files; lint clean (0 errors). Dev's three deviations approved; SA made comment-only path fixes in three files. See the workplan's SA Code Review. |
| 2026-12-06 | Merged + rolled out | PR #749 merged as `bb7f5e35`. `ADMIN_EMAILS` was in no Vercel scope, so no one lost access and no variable needed deleting. On staging an admin was served after the deploy, with no refusals. Production needs its bootstrap row (R-5). Details in the workplan's Environment changes. |
