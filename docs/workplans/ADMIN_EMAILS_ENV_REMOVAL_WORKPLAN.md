# Workplan: Remove the `ADMIN_EMAILS` Admin Grant

> **Last Updated**: 2026-12-06

**Developer:** Dev
**Requirement:** [ADMIN_EMAILS_ENV_REMOVAL_REQUIREMENT.md](/docs/requirements/ADMIN_EMAILS_ENV_REMOVAL_REQUIREMENT.md) (SA approved with conditions C-1 to C-7, 2026-12-06)
**Branch:** `fix/remove-admin-emails-env`
**Date:** 2026-12-06
**Status:** Code Complete (2026-12-06; not committed: awaiting SA code review, QA and the user's diff review)

## Overview

Admin access comes only from the `admin_users` table. This PR deletes the env grant (step 3 of `resolveAdminMatch`), the shared parser `lib/admin/adminEmailsEnv.ts`, the env-derived fields of `GET /api/admin/admins` and the `/admin/settings` env section, and the seed script (SA R-1). The environment view keeps `ADMIN_EMAILS` as a **retired** entry (SA R-3), so a value left on any deployment shows as Set, with the `should-not-be-set` warning. The membership set is case-normalised (C-1). No migration, no new CI job. The staging and Vercel steps are under [Environment changes](#environment-changes). The user carries them out.

Not changed: `is_platform_admin()`, applied migrations, historical requirement and workplan docs, `requireAdminRoute.ts` and `requireAdminPage.ts` (they call `isAdmin` and need no edit), `lib/email/blockedEmailAlert.ts` and `app/api/v2/calibrate/batch/route.ts` (both already handle an empty list, SA R-2).

---

## Tasks

| # | File | Exact change | Lands |
|---|---|---|---|
| ✅ T-1 | `lib/services/AdminAccessService.ts` | Remove the `readEnvAdminEmails` import, the `envAdminEmails` field and its constructor read. `resolveAdminMatch` returns `'bound_id' \| 'db_email'` only (drop the step-3 line and the `env_email` type). Remove the `env_email` warn block from `isAdmin`. In `listAdminEmails`, return `Array.from(cache.emails)`. The `catch` keeps its error log and returns `[]` with no env fallback. Rewrite the header and JSDoc comments: two sources, "same two sources" in `checkAdminStatus`, no "env fallback" in `isAdminById`, and bootstrap points to the SQL in the access doc. | S-1, S-2, FR-1..3 |
| ✅ T-2 | same file, `toCache` | Build `emails` from `a.email.toLowerCase()` — lowercase only, **no trim**, exactly as `is_platform_admin()` compares (W-1, N-5 ruling). **Do not touch** the self-heal `admins.find((a) => a.email === email)` or `bindUserId`. A mixed-case row then matches by email every time, stays unbound, and never triggers a failing bind. | C-1 |
| ✅ T-3 | `lib/admin/adminEmailsEnv.ts`, `lib/admin/__tests__/adminEmailsEnv.test.ts` | Delete both. The E-7 source scans go with the test (C-4). Lands in the same commit as T-4 and T-9, because `classifyEnvironment.ts` imports the parser (SA R-6). | S-3 |
| ✅ T-4 | `app/api/admin/admins/route.ts`, `lib/admin/adminList-types.ts` | Route: drop the parser import, the env set, `alsoInEnv`, `envOnlyAdmins`, the now-unused `normaliseEmail`, and the `AdminListEnvEntry` import. `data = { tableAdmins }`. The log becomes `{ tableCount }` with no `envOnlyCount` or `overlapCount` (C-3). Header comment: active table rows only. Types: delete `alsoInEnv`, `AdminListEnvEntry` and `envOnlyAdmins`. The file stays types-only (W-5). | S-4, FR-4 |
| ✅ T-5 | `app/admin/settings/page.tsx` | `isAdminListData` requires only `Array.isArray(tableAdmins)` (C-3). Delete the `alsoInEnv` marker and the whole "Admins set in the server configuration" section. Footer (new copy, Barak reviews it at the diff): "Access comes only from the admin_users table." / "To add or remove an admin, run the SQL in docs/admin/ADMIN_IDENTIFICATION_AND_ACCESS.md § Bootstrapping Admins. Changes reach every server within about a minute." The seed script and redeploy wording go. Header comment updated. | S-5, FR-5 |
| ✅ T-6 | `lib/admin/environment/catalogue.ts` | Remove `'list-admin-emails'` from `EnvPersonalKind`. Replace the entry with `personal('ADMIN_EMAILS', 'admin', 'Retired: admin access now comes only from the admin users table and no code reads this setting; it must not be set on any deployment.', 'single', exp('X','X','X'), { consumedBy: { by: 'environment-page', note: 'Retired; read only by the admin Environment page, which reports a leftover value as Set with a should-not-be-set warning.' } })`. Drop `seeAlsoPath` (see Notes N-3). | S-6, SA R-3, R-4 |
| ✅ T-7 | `lib/admin/environment/classifyEnvironment.ts` | Remove the `parseAdminEmails` import and the `'list-admin-emails'` case in `personalDisplay`. `default: throw` stays. | S-6 |
| ✅ T-8 | `scripts/seed-admin-users.ts` | Delete. This removes the tracked personal address in its comment, its `process.env` read, its `console.*` calls and the second parser (Open Item 12). FR-7 is narrowed to this file (C-6). | S-7, SA R-1 |
| ✅ T-9 | Comment-only | `lib/server/route-identity.ts:119-121`: `isAdmin` honours the email self-heal (no "ADMIN_EMAILS bootstrap"). `lib/business-os/purge/purgeAuthz.ts:42-46`: "two of its three paths" becomes "the email path (self-heal)". `lib/repositories/AdminUserRepository.ts:14`: "seeding by email via SQL". `app/api/admin/model-pricing/manual-entries/route.ts:20-21`: the 403 parenthetical becomes "(e.g. a row deactivated after the gate's cached read, SA O-15)". `app/api/admin/__tests__/adminGate.writes.test.ts:386-387`: "active `admin_users` rows". | S-9 |
| ✅ T-10 | `lib/services/__tests__/AdminAccessService.test.ts` | `makeService` loses the env parameter. **AC-1/AC-3:** with `ADMIN_EMAILS` set in `process.env` for the whole test (construction **and** call, restored in `finally`), an env-only address gets `isAdmin` false and `bindUserId` is not called. **C-4:** the same setup gives `checkAdminStatus` false (not `null`). **AC-4:** `listAdminEmails` returns table emails only with the variable set. On a first-ever read failure it returns `[]` and logs an error; the log is recorded via the existing `isolateModules` recording-logger pattern, factored into a helper. **SA R-2:** after a good read, a failing read serves the cached emails. **C-1:** an active row `Mixed@Example.com` (unbound) passes `isAdmin` and `checkAdminStatus` for `mixed@example.com`, `bindUserId` is not called, and `listAdminEmails` yields the lowercased address. **W-1:** a whitespace-padded active row does **not** pass `isAdmin` or `checkAdminStatus` (agreement with the SQL). Delete the two env "true" tests. The fail-closed test and the "never logs the email" test drop the env (the latter uses an unbound DB row). Header comment: two-step resolution. | AC-1..4, C-1, C-4 |
| ✅ T-11 | `app/api/admin/admins/__tests__/route.test.ts` | Drop the env save, set and restore and the `alsoInEnv`/`envOnlyAdmins` body type. R-1 expects `{ tableAdmins: [...] }` only. Delete R-2, R-2b, R-3, R-3b and R-4. Add **R-11**: with `ADMIN_EMAILS` set, `Object.keys(body.data)` equals `['tableAdmins']`, no entry has `alsoInEnv`, and the body is unchanged from the unset run. R-5 still checks `tableAdmins`. R-8 expects `{ tableCount: 2 }`. R-9 (gate first) is unchanged. | AC-5 |
| ✅ T-12 | `app/admin/settings/__tests__/page.render.test.tsx`, `adminUsersLayout.render.test.tsx` | Fixtures drop `alsoInEnv` and `envOnlyAdmins`. Delete P-2, P-3 and P-3b and the `OVERLAP_MARKER`, `ENV_*` constants. P-8 uses `{ tableAdmins: [] }`. P-9 asserts the new footer and that `ADMIN_EMAILS`, "redeploy", "seed script" and "server configuration" are absent from the page body. Add a case: a good list renders with no env heading and no `env-admin` item. Malformed cases: `{}` and `{ tableAdmins: {} }`, plus `{ tableAdmins: null }` in place of the `envOnlyAdmins` case. Layout A-5 and S-5 use `{ tableAdmins: {} }` / `{}`. `expectNoList` drops `env-admin`. | AC-6, C-3 |
| ✅ T-13 | `lib/admin/environment/__tests__/catalogue.test.ts` | K-4 kinds list without `'list-admin-emails'`. K-6 marked list gains `['ADMIN_EMAILS', 'environment-page']` between `SUPABASE_URL` and `QSTASH_CURRENT_SIGNING_KEY` (catalogue order). New pin **K-9**: the entry is `personal`/`single`, `expectedIn` forbidden ×3, `consumedBy.by === 'environment-page'`, role starts with `Retired:`. | C-4, SA R-4 |
| ✅ T-14 | `lib/admin/environment/__tests__/classifyEnvironment.test.ts` | Drop the parser import and `'list-admin-emails'` from `personalEntry`. Delete C-13. Replace "the real ADMIN_EMAILS entry…" with: set shows `{ kind: 'status', set: true }` with `should-not-be-set` under a production label; unset shows Not set with no diagnostic. | C-4 |
| ✅ T-15 | `lib/admin/environment/__tests__/serialisation.test.ts` | Remove the `adminEmailsEnv` `jest.mock` and the `list-admin-emails` fixture branch. Line 310 expects `{ kind: 'status', set: true }`. **S-6a needs a new throwing seam** (Notes N-1): mock `@/lib/business-os/boost/boostCheckoutAccess` (`requireActual` spread, `parseBoostTestAccounts` throws), rename the flag, and assert on the `BUSINESS_OS_CREDITS_BOOST_TEST_ACCOUNTS` row. | C-4 |
| ✅ T-16 | `app/admin/environment/__tests__/clientBoundary.guard.test.ts:121` | Use the neutral fixture `import { requireAdmin } from '@/lib/admin/requireAdminRoute';` (still one violation). | AC-7 |
| ✅ T-17 | Living docs | See [Docs](#docs-to-update). | S-10, C-2 |

---

## Test Plan

Run from the worktree root. Only the touched suites, plus the guards that scan touched files:

```bash
npx jest lib/services/__tests__/AdminAccessService.test.ts app/api/admin/admins/__tests__/route.test.ts app/admin/settings/__tests__ app/api/admin/__tests__/adminGate.writes.test.ts --ci
npx jest lib/admin/environment/__tests__ app/admin/environment/__tests__/clientBoundary.guard.test.ts --ci
npx jest lib/repositories/__tests__/AdminUserRepository.test.ts --ci
npm run test:authz-guard
```

`lib/admin/environment/__tests__` includes `catalogueDrift.guard.test.ts`: G3-1b passes only because of the T-6 marker, and G3-1c fails the gate if code reads the name again.

- **Typecheck (touched files):** `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p tsconfig.json 2>&1 | grep -E "AdminAccessService|admins/route|adminList-types|settings/page|environment/(catalogue|classifyEnvironment)|route-identity|purgeAuthz|AdminUserRepository|manual-entries|__tests__/(route|page.render|adminUsersLayout|catalogue|classifyEnvironment|serialisation|clientBoundary)"`. It should print nothing. Confirm the run printed no V8 out-of-memory trace.
- **AC-8 (as amended by C-5):** `git grep -n ADMIN_EMAILS -- ':!supabase/migrations' ':!docs/requirements' ':!docs/workplans' ':!docs/archive'` should hit only `catalogue.ts`, the environment tests, the two tests that set the variable to prove it is ignored, and the living docs that call it retired. Run `git grep -n "adminEmailsEnv\|list-admin-emails\|envOnlyAdmins\|alsoInEnv\|seed-admin-users"` outside those exclusions: expect nothing.
- **AC-11:** the full suite runs in the required CI Jest gate.

---

## Docs to Update

Each doc gets a `Last Updated` bump and a Change History row where it has one. `V2_TEST_PAGE_SCOPE.md` has no history table; none is added.

| Doc | Change |
|---|---|
| `docs/admin/ADMIN_IDENTIFICATION_AND_ACCESS.md` | Agreed Design: Bootstrap becomes "an `admin_users` row by SQL". The "Runtime safety net" row is replaced: no deployment setting grants admin (SA R-7). Also: the "What is NOT true" settings row and register row 87 (table rows only); the test-surface paragraph (row only); the diagram (drop the env box); Components (delete the Env parser, Seed script and Env rows; update the list route row and the tests row to "2-step, case-normalised"); Runtime Flows (two steps; `listAdminEmails` = table only, `[]` on a first-ever failure, stale cache otherwise); Lifecycle row 1. **Bootstrapping Admins**: replace Options A/B with the C-2 SQL below. This also removes a tracked personal address from this living doc. Removing an admin: delete steps 2–3 and the env timing, and the asymmetry paragraph now reads "always agree". Do not repeat F-4. Open Items: 4 becomes "SQL only"; 12 is closed by deletion; add F-1 (stale-cache age limit) and F-2 (table comment, next migration on the table). |
| `docs/VERCEL_ENV_SETUP.md` | Replace the `ADMIN_EMAILS` section with "Platform admin access": the table is the only source; `ADMIN_EMAILS` is **retired and must not be set in any environment, Production included (R-5)**; the bootstrap SQL. Verification step 2 checks that the variable is **absent**. Remove the High Priority row. This doc carries R-5, because no single production checklist exists (N-4). |
| `docs/BUSINESS_OS_TEST_PAGE_SCOPE.md` (line 52), `docs/V2_TEST_PAGE_SCOPE.md` (line 11) | "an `admin_users` row in the database your deployment uses". Drop the `ADMIN_EMAILS` clause. |

**Bootstrap SQL (C-2).** It lowercases the address, binds `user_id` when the account exists, and re-activates on conflict. There is no comment, and the word "into" appears only as the SQL keyword:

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

---

## Environment changes

Per the `env-change-protocol` skill. Environments are named by role. No value, address, project ref or ID goes in this file. **Barak carries out every dashboard change.** Read-only pre-check (rules 4a–4d), counts only, run by the main session per environment for C-7:

```sql
begin read only;
select count(*) filter (where is_active) as active_rows,
       count(*) filter (where is_active and user_id is null) as unbound_active_rows,
       count(*) filter (where is_active and email <> lower(trim(email))) as non_normalised_active_rows
from public.admin_users;
commit;
```

| Field | R-1 Coverage check (C-7) | R-1b Add a missing row (W-2) | R-2 Merge + deploy | R-3 Delete the variable | R-4 Probe | R-5 Production |
|---|---|---|---|---|---|---|
| What | Confirm no one depends on the variable | Insert one active `admin_users` row for one person R-1 found | PR merged, deployed to staging | Delete `ADMIN_EMAILS` from every scope found in R-1(a) | Admins still in; view shows Not set | Never created |
| Where (by role) | Every Vercel scope of the web project; each developer's local database | The database of the deployment where R-1 found that person | Staging deployment | Each Vercel scope that has it | Staging, and every deployment that had it | The production environment |
| Tier | Read | Production or irreversible on production (Barak executes); reversible write elsewhere | Reversible write (RM, after user approval) | Production or irreversible | Read | Read |
| When | Before merge | Before merge, **only if R-1 found someone**; one address per run | Merge | After deploy | After R-3's redeploy is Ready | At production setup |
| Before-state | (a) Scopes where the name exists (Production, Preview per branch, Development), by name only. (b) Who uses `/admin` or the harnesses from `next dev` with an `.env.local` value. (c) The pre-check counts per environment. If `non_normalised_active_rows` > 0, record it here; fixing those rows is not a step of this PR (they fail today too). | The pre-check counts for that database | Staging `/admin/settings` env-only list empty (R-1, R-1b done) | Scopes listed in R-1(a) | — | Variable absent |
| Exact action | Open staging `/admin/settings` and record that the "Admins set in the server configuration" list is empty; repeat on any production deployment that has the variable (c). Anyone found goes to R-1b; then re-check. | Barak runs the C-2 SQL with that one address | RM merges; wait for the staging deploy to be Ready | Vercel → web project → Settings → Environment Variables → delete `ADMIN_EMAILS` in each scope → redeploy each affected environment | Each expected admin opens `/admin`; open `/admin/environment` | Do not add the variable; `VERCEL_ENV_SETUP.md` says so |
| How to undo | — | `update public.admin_users set is_active = false where email = lower(trim('<address>'))`. Never delete the row: it records who was granted access | Revert the PR | Re-adding the variable restores nothing once merged (no code reads it). Access is restored with the C-2 SQL row. | — | — |
| Probe | An entry in the env-only list fails it | That person opens `/admin` on that deployment, and the pre-check's `active_rows` went up by exactly one | Deployment Ready with the merge commit SHA | R-4 | The `ADMIN_EMAILS` row reads **Not set** with no `should-not-be-set` diagnostic. A leftover value shows Set plus that warning (`exp X/X/X`). Plus: no new refused-access record for an expected admin after the deploy time. | Production environment view row reads Not set, no diagnostic |
| Evidence | (a) Barak checked the Vercel dashboard: `ADMIN_EMAILS` exists in **no** scope of the web project, so the env-only list was empty by construction and no one depended on the variable. (b) Not read: local `.env.local` files (a leftover value there now grants nothing). (c) Staging pre-check: `active_rows` 2, `unbound_active_rows` 0, `non_normalised_active_rows` 0. | Not needed: R-1 found no one. | PR #749 merged as `bb7f5e35`. The staging deployment built from that SHA reached Ready. | Not needed: the variable exists in no scope (R-1 a). | Read after the deploy, 2026-12-06 16:59 to 18:40 UTC. An active, bound `admin_users` member was served by `requireAdmin` (`GET /api/admin/health-summary`, 17:01 UTC). The deployment's warning and error logs hold no admin refusal. `audit_trail` has 0 `SECURITY_UNAUTHORIZED_ACCESS` records since the deploy (the action is recorded in practice: 2 earlier rows). **Not yet read:** the `/admin/environment` row, which needs an admin session. | Owed at production setup. Production `admin_users` has no rows, so a bootstrap row (C-2 SQL) is needed before anyone can use `/admin` there. |
| Executed by | Barak (main session ran the pre-check SQL) | — | Merge queue, on Barak's approval | — | Main session (logs and SQL, read-only) | Barak |
| Date | 2026-12-06 | — | 2026-12-06 | — | 2026-12-06 | |

---

## Notes (found against the code)

- **N-1** C-4 understates `serialisation.test.ts`. Besides the `jest.mock` and the count, test **S-6a** uses the deleted module as its only row-throw seam (`adminEmailsThrows`) and asserts on the `ADMIN_EMAILS` row. T-15 moves the seam to the boost parser.
- **N-2** SA R-4 says `middleware.ts` is outside the drift guard. In fact `ROOT_FILES` in `catalogueDrift.guard.test.ts` scans `middleware.ts`, `next.config.js` and `instrumentation*.ts`. Only `scripts/` is outside, and T-8 empties it of readers.
- **N-3** SA R-3 does not rule on `seeAlsoPath: '/admin/settings'`. T-6 drops it, because that page no longer shows anything about the variable. SA to confirm.
- **N-4** The requirement's R-5 names a "production checklist". No single such doc exists, so `VERCEL_ENV_SETUP.md` carries the statement.
- **N-5** C-1 says "trimmed, lowercased, matching `is_platform_admin()`". The SQL lowercases but does **not** trim, so a whitespace-padded active row would pass the app but not the database. **SA ruling (W-1): lowercase only, no trim**, so the app and the SQL agree exactly. The bootstrap SQL trims, so new rows cannot be padded, and the pre-check counts any that exist.
- **N-6** The page's footer still sends readers to the seed script, so T-5 rewrites it too. The new footer is user-visible copy.
- **N-7** The access doc's "Option A" block holds a real personal address. Rewriting that section removes it from that living doc. This is beyond FR-7 as narrowed by C-6, and other copies remain (F-3).

## Implementation Notes (Dev, 2026-12-06)

- W-1 and W-2 applied before coding: T-2 is lowercase only (no trim), T-10 adds the padded-row cases, and R-1b is split out. The `AdminUserRepository` test was added to the test plan.
- **Results:** touched suites 5 + 5 suites, 429 + 146 tests passed; `AdminUserRepository.test.ts` 11/11 passed; `npm run test:authz-guard` 2 suites, 211 tests passed. The drift guard passes with the retired marker. Typecheck: the full `tsc --noEmit` run finished with no out-of-memory trace. The semantic pass ran (TS2xxx diagnostics are present). Of the 1816 pre-existing errors, 0 are in touched files.
- **Small deviations:**
  - T-14 adds C-13b (unset: Not set, no diagnostic) beside the reworked C-13.
  - T-12 merges the planned "no env heading" case into P-2.
  - AC-8: three source **comments** cite the requirement file by name (`ADMIN_EMAILS_ENV_REMOVAL_REQUIREMENT.md`): `AdminAccessService.ts`, `app/api/admin/admins/route.ts` and `app/admin/settings/page.tsx`. They are doc references, not reads.
  - Access doc: besides the planned sections, register row 87, NOT-true row 74 and Open Item 2b now say "table rows only", and Open Items 13 (F-1) and 14 (F-2) were added.
- Each touched file kept its line endings (CRLF in the working tree). None of the touched source files contains `console.*`.

## SA Review Notes

Workplan review: see the next section. Code review will follow here.

## SA Workplan Review (2026-12-06)

**Reviewed by SA — 2026-12-06.**
**Status:** APPROVED WITH CONDITIONS (W-1, W-2 below; both small, make them before implementing).

### Rulings, conditions and the requirement, checked against the tasks

| Item | Where it lands | Verdict |
|---|---|---|
| SA R-1 (delete the seed script) | T-8, docs | OK |
| SA R-2 (no new recipient code; the stale fallback stays) | T-1, T-10 (the stale-serve case) | OK |
| SA R-3 (retired entry) | T-6, T-7, T-13 K-9, T-14 | OK |
| SA R-4 (guard with no new tree walk) | T-6 marker + T-13 K-9 pin + T-10 | OK. Confirmed: `__tests__` folders and `*.test.*` files are skipped by the drift guard, so the tests that set the variable to prove it is ignored do not trip G3-1c. |
| SA R-5 / C-7 (rollout) | Environment changes table | OK except W-2 |
| SA R-6 (one commit for the parser and its importers) | T-3 | OK |
| SA R-7 (no fail-open) | T-1, T-10 | OK. The env-only cases are tested with the variable set for both construction and call. |
| C-1 | T-2, T-10 | Changed by the N-5 ruling (W-1) |
| C-2 | Bootstrap SQL, docs | OK. The SQL lowercases and trims, binds `user_id` when the account exists, keeps a bound id, re-activates, uses the placeholder, and has no "into" outside the keyword. |
| C-3 | T-4, T-5, T-12 | OK |
| C-4 | T-10, T-13, T-14, T-15 | OK, widened correctly by N-1 |
| C-5 / C-6 | Test plan AC-8 grep, T-8 | OK |
| Logging | Every touched source file | Checked: none of the touched app/lib files contains `console.*`. The only file that did is the seed script, which is deleted. |
| Authz gate | T-4 | `requireAdmin` stays the first statement. R-9 and `test:authz-guard` pin it. |

### Rulings on Dev's notes

| Note | Ruling |
|---|---|
| N-1 | **Agreed.** Confirmed: S-6a used the deleted module as its only seam for making a row throw. Moving the seam to the boost parser (`requireActual` spread, then throw) is correct. |
| N-2 | **Agreed, SA R-4 corrected.** `ROOT_FILES` scans `middleware.ts`, `next.config.js` and `instrumentation*.ts`. Only `scripts/` is outside the drift guard, and after T-8 nothing there reads the variable. The requirement's R-4 row is corrected to match. |
| N-3 | **Drop `seeAlsoPath`.** That page no longer says anything about the variable, so the link would point at nothing relevant. |
| N-4 | **Agreed.** `VERCEL_ENV_SETUP.md` carries "never set on any environment, Production included". The production setup work points to it. |
| N-5 | **Lowercase only, no trim (changes T-2 and C-1).** The point of C-1 is that the app gate and `is_platform_admin()` give the same answer, and the SQL only lowercases. With a trim, a padded row would pass the app gate and fail the database; lowercase-only makes them agree exactly. A padded row then fails both, as it already does today, because the stored value is compared as it is stored. The bootstrap SQL trims, so new rows cannot be padded, and the pre-check's `non_normalised_active_rows` column reports any old one. The requirement's C-1 wording is corrected to match. |
| N-6 | **Agreed.** The footer must not point to a deleted script. The proposed copy is accurate. Barak approves the wording when he reviews the diff. Keep the doc heading "Bootstrapping Admins" unchanged in the T-17 rewrite, because the footer names it. |
| N-7 | **Agreed, in scope.** C-2 already rewrites that section, so the address leaves the living doc as a side effect, not a scope expansion. No other copy is touched (F-3 stays Barak's decision). The commit message should not name or quote the address. |

### Conditions before implementing

1. **W-1 (T-2, T-10):** build `emails` with `a.email.toLowerCase()`, no trim, per N-5. The C-1 test stays: a mixed-case unbound row passes `isAdmin` and `checkAdminStatus`, `bindUserId` is not called, and `listAdminEmails` returns the lowercased address. Add one case: a whitespace-padded active row does **not** pass. That pins agreement with the SQL.
2. **W-2 (Environment changes, R-1):** R-1 is marked Read, but its "insert an active row with the C-2 SQL first" is a database write, and it may run on production. Under `env-change-protocol` (one change per step) split it out as **R-1b** with:
   - **When:** only if R-1 found someone.
   - **Tier:** user-executes on production, reversible elsewhere.
   - **Before-state:** the pre-check counts.
   - **Action:** the C-2 SQL, run by Barak, one address per run.
   - **Probe:** that person opens `/admin` on that deployment, and the active-row count went up by one.
   - **Undo:** `update … set is_active = false` for that address. Never delete the row, because the row is the record of who was granted access.

   If `non_normalised_active_rows` is above zero, record that in R-1's evidence. Fixing those rows is not a step in this PR: those rows fail today and would keep failing.

### Optimisation suggestions (non-blocking)

- Test plan: add `npx jest lib/repositories/__tests__/AdminUserRepository.test.ts --ci`. Only a comment in that file changes, but it is cheap and confirms nothing in it read the old header.

### Approval

[x] Workplan approved. Make W-1 and W-2, then proceed to implementation without another SA pass.

## SA Code Review (2026-12-06)

**Code Review by SA — 2026-12-06** (uncommitted diff: 26 files, plus the two untracked docs)
**Status:** Code Approved

### What was run

| Check | Result |
|---|---|
| Jest: the service, route, page and layout render tests, `adminGate.writes`, `lib/admin/environment/__tests__` (incl. the drift guard), `clientBoundary.guard`, `AdminUserRepository`, `admin-authz-surface.guard`, `security-definer-surface.guard`, `lib/server`, `lib/business-os/purge` | 46 suites, 1529 tests, all pass |
| Typecheck (full `tsc --noEmit`, 8 GB heap) | No V8 crash. **Zero errors in touched files.** The errors it reports are all in untouched files and existed before this change. |
| `eslint` on the 19 touched source and test files | 0 errors. 6 `no-explicit-any` warnings, all on lines that were already in `AdminAccessService.test.ts` before this change; no new `any`. |
| AC-8 grep (C-5) | Remaining `ADMIN_EMAILS` hits: the retired catalogue entry and its tests, the tests that set the variable to prove it is ignored, the living docs, and three source comments that cite the requirement (deviation 1). Removed identifiers (`adminEmailsEnv`, `list-admin-emails`, `envOnlyAdmins`, `alsoInEnv`, `seed-admin-users`) survive only in doc history and in one negative assertion. |
| Public repo | Added text contains only `example.com` addresses. No UUID, project ref or host. One personal address is **removed** from the access doc (N-7). |

### Against the rulings and conditions

- **R-7 / fail-closed:** `isAdmin` resolves only on bound id → stored email, and any error is still `false`. `checkAdminStatus` reads an env-only person as `false` (not `null`) on both the cached and fresh paths, tested with the variable set for construction and call. `listAdminEmails` returns table emails only, `[]` plus one error log on a first-ever failure, and the stale set otherwise (R-2), each tested.
- **Gate first:** `requireAdmin` is still the first statement in `GET /api/admin/admins`. R-9 and the authz surface guard pass.
- **No email in logs:** the env-path `warn` that logged an address is gone. The route logs `{ tableCount }` only. "Never logs the email" is kept with an unbound DB row.
- **C-1 / W-1:** the email set is lowercased with no trim. Mixed-case rows pass without a bind and padded rows pass neither, in both `isAdmin` and `checkAdminStatus`. The self-heal is untouched.
- **C-3:** the page's validator needs only `tableAdmins`. Malformed cases are covered, and no stale list is shown.
- **R-3 / R-4:** the retired entry is `single`, X/X/X, `consumedBy: environment-page`, with no `seeAlsoPath`, pinned by K-9. The drift guard's G3-1c covers re-reads.
- **N-1:** the S-6a seam now uses the boost parser, and it still proves the row error is masked.
- **Unused imports:** none. `within` was dropped from the page test. `Mail`, `Shield`, `Info` and `ITEM` are still used on the page. `normaliseEmail` and `AdminListEnvEntry` are gone from the route.
- **Logging standard:** no touched file uses `console.*`. The only one that did, the seed script, is deleted.

### Rulings on Dev's deviations

| # | Deviation | Ruling |
|---|---|---|
| 1 | Three source comments cite the requirement doc | **Fine**, and better than an unexplained "no env". SA changed each to the full repo path (`docs/requirements/…`) so it can be grepped and opened, matching the other `@see` comments. |
| 2 | P-2 fold + extra C-13b | **Approved.** P-2 now asserts everything P-2/P-3/P-3b covered, in the negative. C-13b pins the exact pass condition of the R-4 probe: unset reads Not set with no diagnostic. |
| 3 | Extra access-doc edits (register row 87, the NOT-true settings row, OI-2b, new OI-13/14) | **Approved, in scope.** Each of the first three would otherwise state something now false. OI-13/14 are F-1/F-2 recorded where the workplan's docs row said they go. |

### Code Review Comments

1. `lib/services/AdminAccessService.ts:10-12`, `app/api/admin/admins/route.ts:16`, `app/admin/settings/page.tsx:10`: the requirement was cited by bare filename. **Fixed by SA** (comment only): full repo path. In the service header, "always agree" now says the app side agrees up to its 60 s cache. — Priority: Low — resolved
2. `lib/business-os/purge/purgeAuthz.ts:43-44`: the rewrapped comment leaves one line much longer than its neighbours. Cosmetic. — Priority: Low — optional

### Optimisation Suggestions (non-blocking)

- New fixtures in `AdminAccessService.test.ts` use `@x.com`, a real domain. That follows the file's existing convention, but `example.com` is the public-repo rule. Optional; for the next time the file is touched.
- The bootstrap SQL's `on conflict (email)` only catches an existing row stored in the same lowercase form. An older mixed-case row for the same person would get a second row, and if both then bind the same login the unique `user_id` makes the insert fail loudly; it never grants access wrongly. R-1's `non_normalised_active_rows` count already brings any such row to light before anyone runs the SQL. A sentence in § Bootstrapping Admins could say so. Optional.

### Code Approved for QA: Yes

## QA Testing Report

**QA — 2026-12-06** (uncommitted diff on `fix/remove-admin-emails-env`, base `origin/main` `a570e63f`; includes the post-SA edits: `@x.com` → `@example.com` in the service test, the `purgeAuthz.ts` comment rewrap, the two sentences in the access doc § Bootstrapping Admins)
**Test mode:** full
**Strategy used:** A (Jest unit / render / source guards) for every code AC; one throwaway Jest probe kept in the session scratchpad (not in the repo) for the old-shape page response; greps for AC-8 and the public-repo scan; full `tsc --noEmit` for AC-11. No live database or deployment was touched.
**Focus:** security, api, ui, schema
**Skipped:** the live rollout steps R-1..R-5 (AC-12) — they are Barak's dashboard actions; manual browser check — the page is covered by render tests and the user reviews the diff.
**Input source:** prompt keywords + the workplan Test Plan

### Test Coverage

| Acceptance Criterion | Tested? | Result | Evidence |
|---|---|---|---|
| AC-1 env-only address refused by the gates | ✅ | Pass | `AdminAccessService.test.ts` "AC-1 / AC-3: refuses an address that only the retired ADMIN_EMAILS setting names" (variable set for construction **and** call, also upper-case variant, no bind). The gates' mapping of `isAdmin` false to 403 / redirect: `requireAdminRoute.test.ts` "returns 403 for a signed-in non-admin", "fails closed with 403 when the admin check throws"; `requireAdminPage.test.ts` "redirects an onboarded signed-in non-admin", "fails closed when the admin check throws". Proven by composition: no single test drives `requireAdmin` with the variable set (see Edge Case 3). |
| AC-2 active row passes; email-only row self-heals | ✅ | Pass | "grants when the user_id is a bound admin (step 1, no email needed)"; "grants by email and self-heals the user_id binding (step 2)" (`bindUserId('b@example.com','u2')`) |
| AC-3 act-as refused for an env-only address | ✅ | Pass | Same AC-1/AC-3 service test; `lib/server/__tests__/route-identity.test.ts` passes (act-as calls `isAdmin`) |
| AC-4 `listAdminEmails` table only; `[]` + error log on failure | ✅ | Pass | "AC-4: returns the table emails only, ignoring the retired ADMIN_EMAILS setting"; "AC-4: a first-ever failed read returns [] and logs an error (no env fallback)" (exactly one `error` log, message pinned); "SA R-2: after a good read, a failing read serves the last good set"; "C-1: returns a mixed-case row lowercased". Consumers green: `lib/email` + `lib/calibration` 47 suites / 775 tests |
| AC-5 route shape, `requireAdmin` first | ✅ | Pass | `route.test.ts` R-1 (`{ tableAdmins }` only), "R-11 (AC-5): the retired ADMIN_EMAILS setting adds no field and no entry", R-8 (`{ tableCount }` log), R-9 (gate first); `npm run test:authz-guard` 2 suites / 211 tests |
| AC-6 `/admin/settings` render | ✅ | Pass | `page.render.test.tsx` "P-2 (AC-6): the table is the only list…", "P-9 (AC-6): the info box names the table as the only source…" (absence of `ADMIN_EMAILS`, "redeploy", "seed script", "server configuration", "environment setting"); malformed-200 cases incl. `{ tableAdmins: null }` |
| AC-7 environment view | ✅ | Pass | `catalogue.test.ts` K-4, K-6, "K-9 ADMIN_EMAILS is retired…"; `classifyEnvironment.test.ts` C-13 (Set + `should-not-be-set`, no count, no value) and C-13b (Not set, no diagnostic); `serialisation.test.ts` (seam moved to the boost parser); `clientBoundary.guard.test.ts` uses the neutral `requireAdminRoute` fixture; `catalogueDrift.guard.test.ts` green with the `environment-page` marker |
| AC-8 (as amended by C-5) remaining `ADMIN_EMAILS` hits | ✅ | Pass (working tree; re-run on `origin/main` after merge) | `git grep -n ADMIN_EMAILS -- . ':!docs'`: only the retired catalogue entry and its tests (`catalogue.test.ts`, `classifyEnvironment.test.ts`, `serialisation.test.ts`), the tests that set the variable to prove it is ignored (`AdminAccessService.test.ts`, `route.test.ts`), the page test asserting absence, three comments citing the requirement path (`AdminAccessService.ts:11`, `admins/route.ts:17`, `settings/page.tsx:10`), and the two applied migrations. No `process.env.ADMIN_EMAILS` read outside tests. Living docs (access doc 13, `VERCEL_ENV_SETUP.md` 4, `BUSINESS_OS_TEST_PAGE_SCOPE.md` 1) state it is retired or are change-history rows. Removed identifiers (`adminEmailsEnv`, `list-admin-emails`, `envOnlyAdmins`, `alsoInEnv`, `seed-admin-users`, `readEnvAdminEmails`, `parseAdminEmails`) survive only in the access doc's history/closed-item text and one negative assertion (`route.test.ts:159`) |
| AC-9 seed script and its email gone | ✅ | Pass | `scripts/seed-admin-users.ts` deleted (`git status` D); no code references it |
| AC-10 living docs | ✅ | Pass | Access doc § Bootstrapping Admins and `VERCEL_ENV_SETUP.md` carry the C-2 SQL (lowercase + trim, binds `user_id` from `auth.users`, `on conflict (email)` re-activates, `admin@example.com`, no "into" except the keyword, no comment); both test-page scope docs say "active `admin_users` row". See Edge Case 2 for the date stamps |
| AC-11 typecheck + suite | ✅ | Pass (touched scope) | Full `tsc --noEmit` (8 GB heap): exit 2 with 1382 pre-existing `TS2xxx` errors (semantic pass ran), no OOM trace, **0 errors in touched files** (grep of the workplan's file filter plus `adminGate`, `adminEmailsEnv`, `seed-admin-users`: no hits). Full Jest suite is the required CI gate; not run whole here |
| AC-12 rollout recorded | ⚠️ | Not verifiable here | Manual — R-1/R-1b before merge, R-3/R-4 after deploy, Barak executes; the Environment changes table holds the slots |

**Happy path + failure path (CLAUDE.md):** gate happy paths (bound id; email + self-heal; mixed-case row) and failure paths (env-only refused; padded row refused; no match; repository error fails closed; no id) are all tested, for both `isAdmin` and `checkAdminStatus` (cached and `fresh`).

### Edge cases checked

| Case | Result | Evidence |
|---|---|---|
| Mixed-case active row passes, never bound | Pass | "C-1: a mixed-case active row passes by email and is never bound"; `checkAdminStatus` "C-1: true for a mixed-case row…" (cached and `fresh`). Code read: the self-heal `find` compares the stored value, so no bind is attempted |
| Whitespace-padded row fails | Pass | "W-1: a whitespace-padded active row does not pass" (`isAdmin`); `checkAdminStatus` "…W-1: false for a whitespace-padded row" |
| Variable set + no row → denied | Pass | `isAdmin` false (AC-1/AC-3 test); `checkAdminStatus` false, not `null`, on both the cache and the `fresh` path ("C-4: false (not null)…") |
| `listAdminEmails` first-read failure → `[]` | Pass | "AC-4: a first-ever failed read returns []…", with the variable set during the call |
| `/admin/settings` given an old-shape response (`envOnlyAdmins` and `alsoInEnv` still present, as from a not-yet-redeployed server) | Pass | Throwaway probe (session scratchpad, not in the repo): renders the table heading, 1 `table-admin` row, no `role="alert"`, and none of the env-only address, "Also in the environment setting" or `ADMIN_EMAILS`. The validator needs only `Array.isArray(tableAdmins)`; extra fields are ignored |

### Issues Found

#### Bugs (must fix before commit)
None.

#### Performance Issues (should fix)
None. The env `Set` and the per-request union are gone; `listAdminEmails` now does one `Array.from`.

#### Edge Cases (nice to fix)
1. **Line endings of the service test changed** — `lib/services/__tests__/AdminAccessService.test.ts` is now LF in the working tree (`git ls-files --eol`: `i/lf w/lf`), while every other touched file is `w/crlf`. Implementation Notes say each touched file kept CRLF; the post-SA edit changed it. With `core.autocrlf=true` the committed content is identical, so there is no effect on the commit or CI. Severity: Low (cosmetic).
2. **Two touched docs keep their old "Last Updated" stamp** — `docs/VERCEL_ENV_SETUP.md` (footer stamp `2025-10-20`; it has a new Change History row) and `docs/V2_TEST_PAGE_SCOPE.md` (footer stamp "December 4, 2026"). The Docs section says each doc gets a bump. Severity: Low.
3. **AC-1 is proven by composition** — there is no single test that calls `requireAdmin` / `requireAdminPage` with the variable set. The service is the only reader and the gate tests prove `isAdmin` false → 403 / redirect, so the coverage is sufficient. Optional: a P-case for the old-shape response (the probe above) would also pin the C-3 transitional tab. Severity: Low.
4. **`purgeAuthz.ts:47`** — the rewrap leaves "That is a silent false" as a short line before a longer one (SA comment 2, still open). Cosmetic. Severity: Low.

### Public-repo scan
Added diff lines (`git diff -U0`, `+` lines) plus both new docs, 899 lines: every email address is on `example.com` or `example.test` (20 distinct, e.g. `a@example.com`, `admin@example.com`, `Mixed@Example.com`, `a@example.test`). No UUID, no Supabase project ref, no `http(s)://` host, no `vercel.app` host. One personal address is removed from the access doc (N-7).

### Test Outputs / Logs

```text
npx jest lib/services/__tests__/AdminAccessService.test.ts app/api/admin/admins/__tests__/route.test.ts app/admin/settings/__tests__ app/api/admin/__tests__/adminGate.writes.test.ts --ci
  Test Suites: 5 passed, 5 total   Tests: 429 passed, 429 total
npx jest lib/admin/environment/__tests__ app/admin/environment/__tests__/clientBoundary.guard.test.ts --ci
  Test Suites: 5 passed, 5 total   Tests: 146 passed, 146 total
npx jest lib/repositories/__tests__/AdminUserRepository.test.ts --ci
  Test Suites: 1 passed, 1 total   Tests: 11 passed, 11 total
npm run test:authz-guard
  Test Suites: 2 passed, 2 total   Tests: 211 passed, 211 total
npx jest lib/email lib/calibration --ci          (listAdminEmails consumers)
  Test Suites: 47 passed, 47 total Tests: 775 passed, 775 total
npx jest lib/admin/__tests__/requireAdminRoute.test.ts lib/admin/__tests__/requireAdminPage.test.ts lib/server lib/business-os/purge --ci
  Test Suites: 35 passed, 35 total Tests: 769 passed, 769 total
scratch probe (old-shape /admin/settings response, not in the repo)
  Test Suites: 1 passed, 1 total   Tests: 1 passed, 1 total
tsc --noEmit (8 GB): exit 2, 1382 pre-existing TS2xxx, no OOM, 0 in touched files
```

Total in-repo: **95 suites, 2341 tests, all pass.**

### Final Status
- [x] All acceptance criteria pass — ready for commit (AC-12 is a rollout record, owed by Barak: R-1/R-1b before merge, R-3/R-4 after deploy; AC-8 to be re-run on `origin/main` after merge)
- [ ] Issues found — Dev must address before commit (none blocking; four Low edge cases above)

## Commit Info

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-06 | Created | Workplan from the SA-approved requirement: tasks T-1..T-17 mapped to S-1..S-11 and C-1..C-7; test plan; docs; rollout R-1..R-5 per `env-change-protocol`; notes N-1..N-7 |
| 2026-12-06 | SA workplan review | APPROVED WITH CONDITIONS. Rulings on N-1..N-7 (N-5: lowercase only, no trim). W-1: T-2 lowercase-only plus a padded-row test. W-2: split R-1's conditional insert into its own step R-1b with tier, probe and undo. |
| 2026-12-06 | W-1, W-2 applied; implemented | T-2/T-10 lowercase-only with the padded-row cases; R-1b added to Environment changes; `AdminUserRepository` test added to the test plan. T-1..T-17 done, not committed. Results and deviations in Implementation Notes. |
| 2026-12-06 | SA code review | Code approved for QA. 46 suites / 1529 tests pass; no typecheck errors in touched files; eslint 0 errors. Deviations 1-3 approved. SA made comment-only fixes (full requirement path in three files; the service header notes the 60 s cache). Two optional suggestions. |
| 2026-12-06 | QA | PASS, ready for commit. 95 suites / 2341 tests pass (workplan test plan, `test:authz-guard`, `lib/email` + `lib/calibration`, gates, `lib/server`, purge); typecheck 0 errors in touched files; AC-8 grep clean; public-repo scan clean; old-shape page response verified by a scratch probe. No bugs; four Low edge cases (service test now LF, two doc date stamps, AC-1 by composition, `purgeAuthz` ragged line). AC-12 owed by Barak. |
| 2026-12-06 | Committed + PR | Commit `50155ae6` (change) merged with `origin/main` in `0f351dc2`; 151 suites / 4781 tests + `test:authz-guard` pass on the merged tree; `npm run build` passes with CI placeholder env. PR #749, auto-merge off: merge only after R-1 (and R-1b if needed). |
| 2026-12-06 | Merged + rollout recorded | R-1: the variable is in no Vercel scope, so R-1b and R-3 were not needed. PR #749 merged as `bb7f5e35` and the staging deploy reached Ready. R-4: an admin was served after the deploy, with no refusals in the logs or `audit_trail`; the `/admin/environment` row is not yet read. AC-8 re-run on `origin/main`: no runtime read of the variable remains. R-5 is owed at production setup. |
