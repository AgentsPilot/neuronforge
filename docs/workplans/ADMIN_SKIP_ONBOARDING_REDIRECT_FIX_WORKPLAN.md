# Workplan: `/admin` skips the onboarding redirect (production hotfix)

> **Last Updated**: 2026-12-11

## Overview

On production the only admin is the platform account. It has an active `admin_users` row and, by design, no `business_profiles` row: it is not a tenant and must never become one. `middleware.ts` sends every signed-in user whose business onboarding is incomplete to `/onboarding-chat`, `/admin/*` included, so the platform admin can never reach `/admin`, and champions cannot be invited. Staging hid this, because every admin there also owns a business.

The fix lets `/admin` and its sub-paths skip the onboarding redirect. Authorisation is unchanged: `app/admin/layout.tsx` still gates every admin page with `requireAdminPage`, whose source of truth is `admin_users`.

| Field | Value |
|---|---|
| **Developer** | Dev |
| **Branch** | `fix/admin-skip-onboarding-redirect` (from `origin/main` at `d8ac81ce`) |
| **Path** | DEVELOPMENT_LIFECYCLE §6: fix on `main`, then a normal release |
| **Approved scope** | Option A, the code hotfix (Barak, 2026-12-11) |
| **Status** | Code Complete |

---

## Scope

| In | Out (explicitly) |
|---|---|
| `/admin` and `/admin/...` skip the middleware onboarding check | Any other path |
| A Jest test of the skip and of the paths that must still be checked | Creating business profiles |
| | Any change to `onboardingVerdict` |
| | Any change to the admin gate (`requireAdminPage`, `app/admin/layout.tsx`) |

---

## Checks (answered before editing)

### 1. What the admin gate does once the middleware stops redirecting `/admin`

`app/admin/layout.tsx` awaits `requireAdminPage()` before rendering anything, and every page under `app/admin/` renders as its child. `requireAdminPage` (`lib/admin/requireAdminPage.ts`):

| Visitor | Before this fix | After this fix |
|---|---|---|
| Anonymous | No session cookie, so the middleware never ran the onboarding check. Gate: `getUser()` is null, so `redirect('/business-os')` | Unchanged |
| Signed-in non-admin, onboarding complete | Middleware passed through. Gate: `isAdmin` is false, refusal audited, `redirect('/business-os')` | Unchanged |
| Signed-in non-admin, onboarding incomplete | Middleware redirected to `/onboarding-chat` | Gate redirects to `/business-os`, which is not skipped, so the middleware then redirects to `/onboarding-chat`. Same destination, one extra hop, and the refusal is now recorded in the audit trail |
| Signed-in admin, onboarding complete | Admin console | Unchanged |
| Signed-in admin with no business (the platform account) | Redirected to `/onboarding-chat`, never reached `/admin` | Admin console |

A check that throws is treated as "no" (fail closed). Neither an anonymous visitor nor a non-admin sees admin content.

**Admin pages and a missing `business_profiles` row.** `app/admin/**` was searched for `business_profiles`, business-profile hooks, contexts, repositories and onboarding reads.

- The layout reads only `profiles` (via `resolveAdminDisplayName` → `userProfileRepository.findById`), never `business_profiles`, and a missing row falls back to the email, then `'Admin'`.
- `AdminChrome`, `AdminSidebar`, `AdminHeader` read no business data.
- Every business read in the admin tree is about OTHER accounts (the Finance business drawer, `/admin/users` business details, the audit-trail business picker, `/admin/onboarding`'s user list), keyed on the row being viewed, never on the signed-in admin's own business.

No admin page needs the admin to own a business.

### 2. The prefix must not over-match

The match is exactly `pathname === '/admin' || pathname.startsWith('/admin/')`, in a named helper `isAdminConsolePath`. `/administrator`, `/admin-foo` and `/adminx` do not match. The test asserts this.

### 3. Any other gate that sends the platform account to onboarding

| Candidate | Finding |
|---|---|
| `app/(protected)/layout.tsx` | Does not wrap `/admin` (`app/admin/` is outside the route group). Its own comment says the onboarding check is left to the middleware |
| `app/layout.tsx` / `components/PlatformChrome.tsx` / `PlatformShell` / `SessionHandler` | No onboarding redirect; `PlatformShell` and `SessionHandler` are mounted on `/onboarding-chat` only |
| `lib/utils/onboarding-check.ts` | Not imported by any page or layout |
| `app/auth/callback`, `app/auth/handoff` | Post-sign-in **landing**, not a gate on `/admin`: both send a non-onboarded account to `/onboarding-chat` after sign-in. Not changed here (out of scope); see "For SA" below |

No other gate sits on the `/admin` path, so the middleware change is the whole fix.

---

## Implementation

| File | Action | Reason |
|---|---|---|
| `middleware.ts` | modify | Add `isAdminConsolePath` and include it in `skipOnboardingCheck`; correct the comment that said `/admin` is checked |
| `app/admin/__tests__/middleware.adminSkipsOnboarding.test.ts` | create | The skip, the over-match guard, and the paths that must still redirect |
| `lib/security/__tests__/middlewareDoesNotAuthEveryRequest.guard.test.ts` | modify | It pinned the old comment "`/v2, /admin, and / are NOT in the skip list`" as proof `/admin` is checked. Now pins "`/v2 and /`" and points to the new behavioural test for `/admin` |

## Task List

- ✅ Step 1: Answer checks 1–3 (above)
- ✅ Step 2: `isAdminConsolePath` + skip entry in `middleware.ts`
- ✅ Step 3: Jest test, network seams mocked (`onboardingVerdict`, `maintenanceGate`)
- ✅ Step 4: Update the source guard that pinned the old comment
- ✅ Step 5: Run the middleware tests and the typecheck for the touched files

**Mutation checks** (run, then reverted): with `isAdminConsolePath` forced to `false`, 5 of the 12 new tests fail (every `/admin` case); with the match loosened to `startsWith('/admin')`, 3 fail (`/administrator`, `/admin-foo`, `/adminx`). So the test catches both the original bug and an over-match.

---

## For SA

1. **The sign-in landing still points the platform account at `/onboarding-chat`.** `app/auth/callback` (by `user_metadata.onboarding_completed`) and `app/auth/handoff` (always) land a non-onboarded account there after sign-in. The platform admin then has to type `/admin` itself. Landing there creates nothing (the page's `GET /api/onboarding/chat` is read-only), but sending a message in that chat would begin onboarding the platform account as a business. Out of the approved scope; worth an operator note, or a follow-up to land admins on `/admin`.
2. **A non-admin with incomplete onboarding who visits `/admin`** now takes one extra hop (`/admin` → `/business-os` → `/onboarding-chat`) and records an `admin_page` refused-access row. The response pair (anonymous vs non-admin) stays identical, so BQ-3 holds.
3. **A guard's pinned property changed on purpose.** `middlewareDoesNotAuthEveryRequest.guard.test.ts` asserted that `/admin` reaches the onboarding check. That is the property this fix removes, so the assertion now names `/v2` and `/` only. SA to confirm the edit is the intended consequence and not a weakening.

## SA Review Notes

**Code Review by SA — 2026-12-11** (hotfix: workplan and code reviewed together)
**Status:** ✅ Code Approved

### Rulings on "For SA"

1. **Guard-test edit (For SA item 3): intended consequence, not a weakening.** The removed assertion pinned a comment that claimed `/admin` reaches the onboarding check. That property is exactly what the approved fix removes. The onboarding check was never `/admin`'s authorisation; `requireAdminPage` → `admin_users` is, and it is untouched. The guard still pins `/v2` and `/`, and the redirect line. The `/admin` behaviour is now pinned more strongly than before: by a behavioural test that asserts no verdict call and pass-through, plus the over-match cases. A comment-only pin was weaker than that. — SA: resolved
2. **Sign-in landing (For SA item 1): a follow-up ticket only, not a blocker for this hotfix.** It is outside the approved scope (Option A), and landing there creates nothing. Two conditions: (a) before the platform account next signs in, give the operator a note: "after sign-in, go to `/admin` directly; never send a message in the onboarding chat", because doing so starts onboarding the platform account as a tenant; (b) file a follow-up ticket for `app/auth/callback` and `app/auth/handoff` to land an `admin_users` member with no business on `/admin`. That decision must come from `admin_users` (via `AdminAccessService`), never `profiles.role` or `user_metadata`. Optional for the same ticket: make onboarding refuse to create a business for an `admin_users`-only platform account. — SA: resolved (follow-up)
3. **Extra hop plus refusal row (For SA item 2): acceptable.** The refusal row is correct: a non-admin did try to open `/admin`, and recording that is the purpose of `recordRefusedAccess`. BQ-3 gets *stronger* at the `/admin` URL. Before the fix, an anonymous visitor got `/business-os` while a non-onboarded non-admin got `/onboarding-chat`, and that difference was itself a signal. Now both get `/business-os` from `/admin`. The next hop is decided by `/business-os`, not by the admin area. The cost is one redirect on a path non-admins have no reason to visit. — SA: resolved

### Code Review Comments

1. `middleware.ts:127-129` — `isAdminConsolePath` matches exactly `/admin` or `/admin/…`. There is no over-match: `/administrator`, `/admin-foo` and `/adminx` keep the check, and a test pins it. Dot segments (including `%2e`) are resolved by WHATWG URL parsing before `nextUrl.pathname`, so `/admin/../v2` is seen as `/v2`. In any case, the onboarding redirect is not an auth boundary. — OK
2. `middleware.ts` skip list — the only change is one appended entry. No other entry was touched, and the comment was corrected to match. — OK
3. Authz — no `profiles.role` or `app_metadata` anywhere in the diff, and `requireAdminPage` / `app/admin/layout.tsx` are unchanged. There is no `route.ts` under `app/admin/` (escape E1 stays closed, CI rule R3), so the skip exposes no layout-less handler. — OK
4. Logging — no `console.*` added in either file. The `console.log` lines in the Jest output are the edge logger's own structured emitter (`lib/logger/edge.ts`), not raw calls. — OK
5. Tests — both network seams are mocked (`onboardingVerdict`, `maintenanceGate`), and the session cookie comes from the shared helper, so nothing reaches the network. There are positive controls (`/v2`, `/v2/dashboard`, `/business-os` still redirect, with the same cookie), and the mutation checks recorded above show the test catches both the bug and an over-match. SA ran both suites: 26/26 pass. — OK
6. No new pattern: it follows the existing named-predicate style (`carriesASecretInTheUrl`, `isCustomerSurfacePath`). — OK
7. `lib/security/__tests__/publicEndpointsAreThrottled.guard.test.ts` — the 3 local failures are unrelated. That file reads only the route files under `app/api/{book/manage,public,proposal,contact}`, never `middleware.ts`, and is not in this diff. It keys `UNGATED` by forward-slash paths but builds keys with `path.relative`, which gives backslashes on Windows. So exactly its 3 `UNGATED` entries miss locally. This is a known Windows-local pattern; CI's Linux run is the authority. — Not a blocker

### Optimisation Suggestions
- Optional: add an anonymous `/admin` case (no cookie → pass-through, verdict not called) to the new test, to pin the "Anonymous: unchanged" row of check 1. Not required.

### Code Approved for QA: Yes

## QA Testing Report

**QA — 2026-12-11**
**Test mode:** full (small hotfix: every check in the brief and every row of check 1 that a test can reach)
**Strategy used:** A + B. Jest unit tests drive the real `middleware()` with `NextRequest`, with the two network seams mocked (`onboardingVerdict`, `maintenanceGate`). The `requireAdminPage` suite runs with its seams mocked. Source guards cover the middleware and the admin authz surface.
**Focus:** security, api (middleware)
**Skipped:** Option D (manual browser check). The change is a middleware path predicate, and the behavioural Jest suite drives it directly. The AgentsPilot app is parked for manual click-throughs. The live production confirmation (the platform admin reaches `/admin`) is a post-deploy check for the release.
**Input source:** prompt keywords (TL brief) plus the SA optional test

### Test Coverage
| Acceptance criterion / check | Tested? | Result | Notes |
|---|---|---|---|
| `/admin` and `/admin/...` skip the onboarding check for a signed-in, non-onboarded account (the happy path, the platform admin's case) | ✅ | Pass | `/admin`, `/admin/`, `/admin/users`, `/admin/business-os-invites`, `/admin/finance/some/deep/path` pass through, and the verdict is never called |
| No over-match: `/administrator`, `/admin-foo`, `/adminx` keep the check | ✅ | Pass | Each one calls the verdict once with the session token and redirects to `/onboarding-chat` |
| A non-onboarded user on `/v2` is still redirected (failure path / positive control) | ✅ | Pass | `/v2`, `/v2/dashboard` and `/business-os` redirect to `/onboarding-chat` with the same cookie. An onboarded user on `/v2/dashboard` passes after one verdict call |
| A non-admin is refused by `requireAdminPage` (failure path) | ✅ | Pass | `requireAdminPage.test.ts` 23/23. An onboarded non-admin is redirected. Anonymous and non-admin get the same result (BQ-3). The check fails closed when the admin check or the auth lookup throws. One `admin_page` refusal row is written, and flushed before the redirect. The 404 mode behaves the same way |
| Anonymous `/admin` with no cookie passes the middleware without the onboarding check (workplan check 1, "Anonymous: unchanged") | ✅ | Pass | **Added by QA** (SA's optional test): `/admin` and `/admin/users` with no cookie pass through, and the verdict is not called. It pins behaviour that is unchanged from before the fix, so it does not catch the original bug. The signed-in cases above do that |
| Guard edit is not a weakening | ✅ | Pass | `middlewareDoesNotAuthEveryRequest.guard.test.ts` 14/14. It still pins `/v2`, `/` and the `/onboarding-chat` redirect line |
| Authz surface unchanged (no `profiles.role`, no layout-less `route.ts` under `app/admin/`) | ✅ | Pass | `admin-authz-surface.guard.test.ts` 127/127, `identity-surface.guard.test.ts` 75/75 |
| Shared skip-list predicates not disturbed | ✅ | Pass | `customerSurfacePaths.test.ts` 35/35, `publicPagesAreNeverCached.guard.test.ts` 10/10, maintenance 73/73 |
| Typecheck of the touched files | ✅ | Pass | `tsc --noEmit -p tsconfig.json` (8 GB heap) completed with semantic diagnostics (1,716 errors that were already there, none from this change) and no OOM. Zero errors in `middleware.ts`, the new suite or the changed guard |

### Issues Found

#### Bugs (must fix before commit)
None.

#### Performance Issues (should fix)
None. `/admin` now skips the token read and the verdict lookup, so the change saves work rather than adding it.

#### Edge Cases (nice to fix)
1. Already ruled by SA as a follow-up, not a blocker. After sign-in, `app/auth/callback` and `app/auth/handoff` still land the platform account on `/onboarding-chat`. The operator note ("go to `/admin` directly; never send a message in the onboarding chat") must reach the operator before the platform account next signs in.

### Test Outputs / Logs
These suites were run in the worktree, with `node_modules` linked by a junction to the main checkout. The link was removed afterwards with the §6 safe steps: LinkType `Junction`, `$j.Delete()`, the link is gone, and the target's `next/package.json` is still present.

```text
passed 14/14   app/admin/__tests__/middleware.adminSkipsOnboarding.test.ts   (12 Dev + 2 QA anonymous)
passed 14/14   lib/security/__tests__/middlewareDoesNotAuthEveryRequest.guard.test.ts
passed 23/23   lib/admin/__tests__/requireAdminPage.test.ts
passed 9/9     app/__tests__/middleware.sessionCookie.test.ts
passed 6/6     app/__tests__/middleware.appUrlWarning.test.ts
passed 73/73   app/__tests__/middleware.maintenance.test.ts
passed 2/2     app/account-deleted/__tests__/middleware.accountDeleted.test.ts
passed 6/6     app/invite/__tests__/middleware.invite.test.ts
passed 35/35   lib/routing/__tests__/customerSurfacePaths.test.ts
passed 10/10   lib/security/__tests__/publicPagesAreNeverCached.guard.test.ts
passed 75/75   lib/security/__tests__/identity-surface.guard.test.ts
passed 127/127 lib/admin/__tests__/admin-authz-surface.guard.test.ts
TOTAL 394/394, suites 12/12
```

The run before QA's addition (the first 8 suites) was 145/145. `publicEndpointsAreThrottled.guard.test.ts` was not run. SA ruled its 3 failures, which come from Windows path separators, unrelated to this diff, and CI is the authority.

### Final Status
- [x] All acceptance criteria pass — ready for commit
- [ ] Issues found — Dev must address before commit

## Commit Info

_RM to populate._

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-11 | Created | Checks 1–3, the fix and its test |
| 2026-12-11 | QA | 12 suites 394/394; anonymous `/admin` case added (SA optional); ready for commit |
