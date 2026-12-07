# Requirement: R10 — Scripted Smoke Test (Staging and Production)

> **Last Updated**: 2026-12-06

**Created by:** BA
**Date:** 2026-12-06
**Status:** SA reviewed 2026-12-06 — approved with changes (see [SA Requirement Review](#sa-requirement-review-2026-12-06))
**Tracks:** [DEVELOPMENT_LIFECYCLE.md](/docs/DEVELOPMENT_LIFECYCLE.md) R10 · ClickUp S10.2

## Overview

A command-line smoke test the QA agent runs against any base URL, Staging or Production. It confirms the right build is live and that the app's basic public surface works. It is the check for release step 2 ("Smoke test on Staging") and step 7 ("Post-deploy verify") in [DEVELOPMENT_LIFECYCLE.md](/docs/DEVELOPMENT_LIFECYCLE.md) §5. It builds on the version stamp (R19, `GET /api/version`) and the readiness probe (R7, `GET /api/health`). Production has real customers from 2026-12-07, so every check against Production is **read-only**: no writes, no email, no LLM calls, no charges, and no more audit noise than a normal page view.

---

## 0. Status

| Slice | Scope | Status |
|---|---|---|
| SM-1 | Unauthenticated black-box smoke: version gate, health, public pages, anonymous refusals | ✅ Merged, PR #748. `npm run release:smoke`; live run against Staging GREEN 2026-12-06 ([workplan](/docs/workplans/r10-release-smoke-sm1-workplan.md)) |
| SM-2 | QA agent procedure: how QA runs SM-1 at release steps 2 and 7, and where the report goes | ✅ Done (PR #757): QA keyword `release-smoke`, [RELEASE_SMOKE_RUNBOOK.md](/docs/runbooks/RELEASE_SMOKE_RUNBOOK.md); `--json` not built; the report no longer prints the base URL ([workplan](/docs/workplans/r10-release-smoke-sm2-workplan.md)) |
| SM-3 | Signed-in read-only checks with a dedicated smoke account | ⬜ Blocked on U-4 and U-5 |

SM-1 alone unblocks §5 steps 2 and 7.

**Usage (SM-1):** `npm run release:smoke -- --base-url=<origin> --expect-sha=<sha> --expect-env=<staging|production>`. Arguments, checks, verdicts and what to do on each are in [scripts/release-smoke/README.md](/scripts/release-smoke/README.md). Where §3 below and the SA rulings differ (directory, npm script name, `--expect-env` required, no `--json`, GET only), the rulings are what was built.

---

## 1. Goals and Non-Goals

### Goals

- G-1. One command answers "is the build I expect live, and is it basically working?" for any base URL.
- G-2. The SHA check comes first. A wrong build stops the run before anything else is tested (§5.4).
- G-3. Safe to run against Production at any time, as often as needed.
- G-4. Runs with no human in the loop and no browser. The output is a short pass/fail report that names the SHA tested and can be pasted into the release PR.

### Non-Goals

- NG-1. Not a functional or regression test. Feature checks stay with the approver's manual check (§5 step 3) and with Jest.
- NG-2. No writes of any kind against any environment. That includes sign-ups, bookings, quotes, payments, test charges and form posts.
- NG-3. No automatic rollback. A red run is reported, and the approver decides (§6).
- NG-4. No CI job in SM-1. The script runs on demand and adds nothing to the PR critical path.
- NG-5. No uptime monitoring. That is R8.
- NG-6. No auto-filing of issues from the script. The QA agent files them (§8.1), and only once the repo is private (R1).

---

## 2. Prior Art in `scripts/`

| Script | What it does | Safe on Production? |
|---|---|---|
| `scripts/bizql-smoke.ts` | Runs BizQL queries in-process with the service-role client from `.env.local`. Read-only | No: in-process with DB secrets, not black-box |
| `scripts/package-quote-smoke.ts` | Dev helper. Writes `proposals.sessions` with the service role and prints a signed client link | **No**: it writes |
| `scripts/resend-webhook-smoke.ts` | Sends a signed POST to `--url` for a deployed host. Writes nothing unless given a real `--id` | Not for R10: it POSTs and needs a secret. **Reuse its CLI shape** (`--url`, a header comment as the manual) |
| `scripts/smoke-business-event-triggers.ts` | Writes invoices, transactions and events to live tables, then deletes them | **No**: it writes |

None of them fits R10. R10 is new, black-box and HTTP-only. The useful precedents are the CLI style of `resend-webhook-smoke.ts` and the documented `no-console` exception in `package-quote-smoke.ts` ("a CLI's output IS its interface"). CLAUDE.md rule 3 covers `lib/`, `app/` and `components/`, not `scripts/`.

---

## 3. Functional Requirements

### Invocation and safety

- **SM-FR1 — One command.** For example `npm run smoke -- --base-url=<url> --expect-sha=<sha>`. Both arguments are required. `--expect-env=<staging|production>` is optional and also checks the environment the version stamp reports.
- **SM-FR2 — Black-box only.** The script talks to the target over HTTP and nothing else. It does not load `.env.local`, does not create a Supabase client, and does not import any app module that reads secrets or opens a database connection.
- **SM-FR3 — GET only, no JavaScript executed.** Every request is a `GET` (or `HEAD`) with no body. Pages are fetched as HTML and never rendered in a browser. That way client-side analytics, page-view beacons and token POSTs (the `/invite` page's, for example) can never fire.
- **SM-FR4 — Base URL validation.** `https://` is required, except for `http://localhost`. The URL must not contain credentials, a query or a path. A trailing slash is normalised.
- **SM-FR5 — Bounded.** Each request has a timeout. A run sends a small fixed number of requests (about 15) and never retries in a loop. The load must be no more than one person opening a few pages.
- **SM-FR6 — Identifiable.** Every request sends a fixed smoke User-Agent and an `x-correlation-id` with a recognisable prefix, so a run can be found in the logs and filtered out of them.
- **SM-FR7 — Secrets.** Any secret a later slice or a protected Staging needs is read only from an environment variable the operator sets locally. Secrets never go in argv (it shows in process lists and shell history), never appear in the report, and are never logged.

### Checks (SM-1)

- **SM-FR8 — Version gate first.** The script calls `GET /api/version` and expects 200, `success: true`, and `data.commit` matching `--expect-sha` (the stamp is a 7-character short SHA, so a longer expected SHA is compared by prefix). If `--expect-env` is given, it also expects that `data.environment`. On any mismatch the run stops with the verdict **WRONG BUILD** and runs no further checks.
- **SM-FR9 — Health.** `GET /api/health` must return 200 with `data.status: 'ok'` and `data.database: 'ok'`. A 503 is a fail.
- **SM-FR10 — Public pages.** Each page in the list must return 200 with an HTML body that contains its expected marker (SA-2). Any 5xx is a fail. The proposed list:

  | # | Path | Why |
  |---|---|---|
  | P-1 | `/` | Landing page served by this app |
  | P-2 | `/book` | Public booking fallback; needs no business |
  | P-3 | `/invite` | Public invite page shell; no token is sent and no JavaScript runs, so nothing is validated or written |
  | P-4 | An operator-supplied public booking path (for example `/c/<code>/book`) | Only when the operator supplies a path (U-2). Otherwise reported as **SKIPPED**, never as a pass |

- **SM-FR11 — Anonymous refusal.** A short list of protected `GET` API routes must refuse a call that carries no cookie or token, with 401 (or 403). A **200 is a critical fail**, because data may be exposed, and the report says so plainly. A 5xx is a fail. The list holds only GET handlers whose auth gate runs before any read, write, LLM call or email (SA-3). Proposed: one admin route (`requireAdmin` returns 401 to an anonymous caller *without* writing an audit row), one CRM route and one user-profile route.
- **SM-FR12 — Closing version re-check.** The last check calls `GET /api/version` again and confirms the SHA has not changed during the run. This is the §5 hold rule: "Both steps start and end by checking that Staging still reports the release SHA."

### Report

- **SM-FR13 — Short text report.** The report gives the base URL, the reported environment, the **SHA tested**, start and end time, and one line per check: name, PASS, FAIL or SKIPPED, HTTP status and duration. It ends with an overall verdict: GREEN, RED or WRONG BUILD.
  - *SM-2 (SA C-2, 2026-12-06): the base URL is no longer printed, for any environment. The report prints `Target <env> (origin not printed)`, so it can be posted verbatim while the repo is public.*
- **SM-FR14 — Nothing sensitive printed.** The report never contains response bodies, cookies, response headers or environment values. A failure names the check, the expected result and the status code.
- **SM-FR15 — Machine-readable option.** `--json` prints the same content as JSON, for attaching to the release PR.
  - *SM-2 ruling (RS-1, 2026-12-06): not built. The procedure decides on the exit code and the fixed `Verdict:` line, and the release PR wants the text. `--json` stays an unknown option (exit 2).*
- **SM-FR16 — Exit codes.** 0 means green. 1 means at least one check failed or WRONG BUILD. 2 means the script could not run (bad arguments, target unreachable).

### Location

- **SM-FR17 — Lives in `scripts/smoke/`**, with an npm script `smoke`. No file there is named `*.test.ts` / `*.spec.ts` or sits under `__tests__/`, so Jest's `testMatch` never collects it. The no-network guard (`tests/jest-no-network.ts`, a Jest `setupFiles` entry) therefore never loads for it and never needs to be bypassed. `ALLOW_TEST_NETWORK` is never used. Pure helpers, such as report formatting and verdict logic, may have co-located Jest unit tests with `fetch` mocked. Those tests reach no network.

---

## 4. Non-Functional Requirements

- **Performance:** a green run against a warm deployment finishes in under 30 s.
- **Security:** read-only by construction (SM-FR3), no secrets in the repo or in output (SM-FR7, SM-FR14), and no import of server modules (SM-FR2).
- **Cost:** zero LLM calls, zero emails, zero credits consumed, on any environment.
- **Audit noise:** an anonymous run writes no app audit rows. The anonymous-refusal routes must be ones that refuse before any audit write (SA-3).
- **Portability:** runs on Windows and Linux with the repo's existing tooling. No new dependency without SA review (CLAUDE.md rule 7).

---

## 5. Acceptance Criteria (SM-1)

- [ ] AC-1. Run against Staging with its current SHA, the result is GREEN, exit code 0, and the report names that SHA.
- [ ] AC-2. Run with a wrong `--expect-sha`, the result is WRONG BUILD, exit code 1, and only the version request was sent.
- [ ] AC-3. With `--expect-env=production` against Staging, the result is WRONG BUILD.
- [ ] AC-4. When a protected route is made to answer 200 (in a unit test with mocked `fetch`), the result is RED and the line names it as a possible data exposure.
- [ ] AC-5. A 503 from `/api/health` (mocked) gives RED.
- [ ] AC-6. Without the P-4 path, P-4 is reported SKIPPED and the verdict can still be GREEN.
- [ ] AC-7. With no arguments or a malformed URL, the script exits 2 with a usage message and sends no request.
- [ ] AC-8. Source review confirms every request is GET or HEAD with no body. No module under `lib/supabase*`, `lib/repositories/` or `lib/server/` is imported, and `.env.local` is not read.
- [ ] AC-9. No report line contains a response body, a cookie, a header value or an env value (unit test over the formatter).
- [ ] AC-10. `npm test` does not collect any file under `scripts/smoke/` except its declared unit tests.
- [ ] AC-11. A run against Production (at release step 7 of the first release) is GREEN. Production logs for that run show only GET requests from the smoke User-Agent, and there are no new app audit rows.

---

## 6. Slices

| Slice | Delivers | Depends on |
|---|---|---|
| **SM-1** | `scripts/smoke/` runner and `npm run smoke`, SM-FR1 to SM-FR17, unit tests for the pure parts | SA answers SA-1 to SA-8. Staging access (U-1) for AC-1 |
| **SM-2** | QA procedure. A procedure keyword in `.claude/agents/quality-assurance.md` (for example `release-smoke`; **not** `smoke`, which is already a scope keyword there) that runs SM-1 at §5 steps 2 and 7 and puts the report on the release PR. A one-line pointer from DEVELOPMENT_LIFECYCLE.md §5 | SM-1. Overlaps R12, so sequence the two together |
| **SM-3** | Signed-in read-only checks. Sign in as a dedicated smoke account, call a SA-vetted list of read-only GET routes (no LLM, no email, no credit charge, no admin routes), and sign out | U-4, U-5, SA-9 |

SM-3 notes, for SA and the user to weigh before it starts:

- Signing in is itself a write. Supabase records the sign-in and its auth audit log gains an entry. So it is "more than a page view" on Production.
- A signed-in **non-admin** account must never call `/api/admin/*`. `requireAdmin` writes a refused-access audit row for that account, which would show up as a false alert on the admin Health page.
- Several dashboard reads may call an LLM. For example, the daily briefing behind `/api/business-os/my-day` may need one. SA must clear each route individually.

---

## 7. Open Questions

### For SA (technical)

- [ ] **SA-1** Runner and location: `scripts/smoke/` run with `tsx`, as other scripts are, plus an npm script `smoke`? Confirm SM-FR17 keeps it out of Jest without any config change. *(raised by: BA · suggested: yes, as written)*
- [ ] **SA-2** Page markers: what counts as an "expected marker"? The `<title>`, which is stable but generic, or a marker added to each page (a small code change and possibly a new pattern)? *(suggested: `<title>` or an existing stable element for SM-1, with no product code change)*
- [ ] **SA-3** The anonymous-refusal list: which GET routes, and confirmation that each one gates before any read, write, LLM call or audit write. *(suggested: `/api/admin/users`, `/api/crm/contacts`, `/api/user/profile`, after verifying each handler)*
- [ ] **SA-4** Redirects: the script does not follow them. Is any 3xx on P-1 to P-3 or on an API route a fail? *(suggested: yes, a fail, unless SA lists an expected redirect)*
- [ ] **SA-5** SHA matching: compare by prefix against the 7-character stamp. Should `--expect-env` be **required** when the target is Production? *(suggested: optional in SM-1, required by the SM-2 procedure)*
- [ ] **SA-6** Timeouts and cold starts: per-request timeout, and whether to allow one retry for a cold-start timeout only. `/api/health` caches its verdict for about 10 s per instance. *(suggested: 15 s per request, one retry on timeout only, never on a 4xx or 5xx)*
- [ ] **SA-7** Smoke identity: the exact User-Agent string and correlation-id prefix (SM-FR6). Does anything else need to exclude them, for example product analytics? *(suggested: a fixed string with no environment or person in it)*
- [ ] **SA-8** P-4 on Staging: use a seeded test business with a known code, or run without P-4 on Staging? *(suggested: an optional path argument, filled from a Staging fixture if one exists)*
- [ ] **SA-9** Only if U-1 is "yes": how the Vercel protection-bypass secret is sent (header from an env var), and confirmation that it never reaches logs or the report.

### For the user (business)

- [x] **U-1** Is Staging behind Vercel deployment protection? If so, may we enable an automation bypass secret, kept by the operator locally and never in the repo? Without it the script cannot reach Staging. *(raised by: BA)* **Answered 2026-12-06 by a read-only probe (main session): Staging is NOT protected** — an anonymous `GET /api/version` returns 200 JSON (`environment: staging`), `/api/health` returns 200, and an anonymous `/api/admin/users` returns 401 JSON. No bypass secret is needed for SM-1; R10-SA9 stays dormant unless protection is turned on later.
- [x] **U-2** Public booking page on Production (P-4). The options are: (a) open one real customer's public booking page (a plain HTML fetch, no JavaScript); (b) open a house or demo business we own on Production; (c) skip P-4 on Production. *(suggested: (b) if a house business exists, otherwise (c))* **Barak, 2026-12-06: (c) skip P-4 on Production.** Revisit once we have a house/demo business of our own.
- [x] **U-3** Sign-in page. Sign-in and sign-up are **not** pages of this app; they live on the separate marketing site. Should the smoke also check that the marketing site's sign-in page answers? That site is a separate deployment, and its SHA is not this app's. *(suggested: no in SM-1; record it as a marketing-site check)* **Barak, 2026-12-06: no, not in SM-1.**
- [ ] **U-4** SM-3: create a dedicated smoke account on Staging and on Production? It would be on which plan, and must it be excluded from customer counts, metrics and billing? *(account creation is your decision)*
- [ ] **U-5** SM-3: on Production, is one sign-in per release (a Supabase auth record and an auth audit entry) acceptable, given the "no more than a page view" rule? *(suggested: Staging only, or Production only after you approve)*
- [x] **U-6** *(added by SA, R10-SA17)* SM-1 checks only the public pages and that signed-in areas refuse anonymous visitors. On Production, nothing checks the signed-in pages until SM-3 exists (step 3 covers them on Staging). Do you accept that for launch? **Barak, 2026-12-06: yes, accepted for launch.** U-4 and U-5 stay parked with SM-3.
- [x] **U-7** *(added by SA, SM-2 workplan review R-1)* Open the release PR as a **draft at §5 step 1** and mark it ready for review at step 4, so the step-2 and step-3 smoke reports and the approver's "checked on Staging" have somewhere to go? **Barak, 2026-12-06: yes.** DEVELOPMENT_LIFECYCLE §5 and decision L18 updated; QA posts every smoke report on the release PR itself, replacing the RS-4 / C-3 hand-off to RM.
- [x] **U-8** *(added by SA, SM-2 workplan review R-2)* Restrict the `production` branch to **merge commits only** (no squash, no rebase)? **Barak, 2026-12-06: yes.** Barak changes the `production` ruleset himself. DEVELOPMENT_LIFECYCLE §5 step 6, decision L19 and the R2 row updated. The step-7 tree-equality check (RS-3) stays: the merge commit is still a new SHA.

---

## Notes on Integration Points

- `app/api/version/route.ts` (R19) is public, has no DB and is `no-store`. It returns `{ environment, commit, builtAt }`.
- `app/api/health/route.ts` (R7) is public. It returns 200 `{success:true,data:{status:'ok',database:'ok'}}` or 503, with the verdict cached about 10 s per instance.
- `middleware.ts`: `/book` and `/invite` are on the public bypass. `/` goes through the onboarding check, which does nothing without a session cookie.
- `lib/admin/requireAdminRoute.ts` returns 401 to an anonymous caller with no audit write, and 403 plus a refused-access audit row to a signed-in non-admin.
- `lib/utils/marketingUrl.ts`: `/login` and `/signup` are on the marketing origin, not in this app.
- `.claude/agents/quality-assurance.md`: SM-2 adds a procedure keyword.
- DEVELOPMENT_LIFECYCLE.md §5 steps 2 and 7, §5.4, §8.1 (`source:qa-agent`), and rows R7, R10, R12 and R19.

---

## SA Requirement Review (2026-12-06)

**Reviewed by SA — 2026-12-06**
**Verdict:** ✅ **APPROVED WITH CHANGES.** SM-1 is the right first slice. It is read-only against Production as long as the changes below are made. Each ruling was checked against the code at `origin/main` `da535b53`, not against the docs. Where a ruling and §3 disagree, **the ruling wins**. The Dev workplan copies the final check list from R10-SA2 and R10-SA3.

### Rulings on SA-1 to SA-9

**R10-SA1 — Runner, location, npm script (SA-1).** Yes, with three changes.
- **Directory:** `scripts/release-smoke/`, not `scripts/smoke/`. The four existing `scripts/*-smoke.ts` files are **not** safe on Production (§2), so the safe one should not share their name.
- **npm script:** `release:smoke` = `tsx scripts/release-smoke/run.ts`. This follows the `resend:smoke` / `package:smoke` naming and matches the SM-2 keyword `release-smoke`. Unlike those two, it has **no `--env-file=.env.local`**. That is SM-FR2 applied to the npm line itself.
- **File shape:** `run.ts` is the only file with a top-level effect: it reads argv and env, calls `runSmoke(deps)` and sets the exit code. All logic lives in modules that take `fetch` as an injected dependency (args, the check list, verdict, report). Tests import those modules and **never** `run.ts`.

No Jest config change is needed. See R10-SA15.

**R10-SA2 — Page markers (SA-2).** Use markers already in the rendered HTML. No product code change. Each page has **one** marker, plus `200` and a `content-type` starting `text/html`. The markers live in one constant, with a comment naming each one's source file, so a copy change costs a one-line edit.

| # | Path | Marker (substring of the body) | Source | Why this one |
|---|---|---|---|---|
| P-1 | `/` | `AI Workforce` | `app/page.tsx` h1 | The root `<title>NeuronForge</title>` (`app/layout.tsx`) is shared by every page with no title of its own, including not-found. It proves nothing page-specific |
| P-2 | `/book` | `<title>Booking</title>` | `app/book/page.tsx` metadata | Specific to this page. Its sibling `not-found.tsx` sets no title and answers 404 |
| P-3 | `/invite` | `data-testid="invite-page"` | `app/invite/InviteShell.tsx` via `page.tsx` | Rendered server-side in the loading state. Two render tests already pin it. `next.config.js` has no `reactRemoveProperties`, so test ids survive the production build |
| P-4 | `--booking-path` (optional, R10-SA8) | `<title>Book with ` | `components/public/PublicBookingPage.tsx` `publicBookingMetadata` | An **unknown** code still answers **200** with the error screen and the title `Book an Appointment`. A status-only check there would be a false green. `Book with ` appears only when the business resolved |

The script sends `Accept-Language: en`, so `/book`'s locale-dependent body is deterministic. The markers above do not depend on it.

**R10-SA3 — Anonymous-refusal list (SA-3).** Four routes, all `GET`, all verified at `da535b53`. With no cookie and no `Authorization` header, each one answers 401 **before** any database read or write, LLM call, email or audit write.

| # | Route | Area | Gate as read in the code | Why it is safe anonymously |
|---|---|---|---|---|
| A-1 | `/api/admin/users` | Admin | `requireAdmin` is the first statement (`route.ts:93`) | `requireAdmin` → `getUser()` returns `null` at once when there is no auth cookie (`lib/auth.ts:125`, no network). The 401 returns **before** `recordRefusedAccess`, which runs only for a signed-in non-admin. The module-scope `createClient` opens no connection |
| A-2 | `/api/crm/contacts` | Business OS (CRM) | `getUser()` then 401 (`route.ts:214`) | Same `getUser()` short-circuit. The module-scope `AuditTrailService.getInstance()` builds a client and a flush timer, and `flush()` returns on an empty queue (`AuditTrailService.ts:308`), so nothing is written |
| A-3 | `/api/business-os/preferences` | Business OS (settings) | `getUser()` then 401 (`route.ts:97`) | Same short-circuit. Repository-based. The GET reads only after the gate |
| A-4 | `/api/user/profile` | User | `supabase.auth.getUser()` on an anon-key SSR client, then 401 (`route.ts:39-42`) | With no session in the cookie store, `GoTrueClient._getUser` returns `AuthSessionMissingError` **without a request** (`@supabase/auth-js` `_getUser`). The DB read and the audit write come after the gate |

- Nothing was dropped for writing on refusal: none of BA's three candidates writes. I added A-3 so that the Business OS area is covered by a route built on the current pattern, not only by CRM.
- Pass condition: status **401 or 403** with a `content-type` of `application/json`. JSON separates the app's own gate from a Vercel protection or firewall wall, which answers with HTML or a redirect. A wall that answered 401 would otherwise read as a pass. **200 is a CRITICAL fail** ("possible data exposure"). Any other status, a 3xx or non-JSON is a fail.
- Each route is called with no query string. The script has no cookie jar: Node's `fetch` sends no cookies, and the script must never set `Cookie` or `Authorization`.
- **Not to be added to this list later:** a route whose anonymous path writes. One example is `/api/user/notification-preferences`, which creates a default row on its *signed-in* path; that is fine anonymously today, but it is the pattern to watch. Also excluded: `/api/cron/*`, `/api/public/*`, `/go/*` and any route that takes a token. A new entry needs SA review.

**R10-SA4 — Redirects (SA-4).** Yes. Requests use `redirect: 'manual'` (Node's undici returns the real 3xx), and any 3xx is a fail. No redirect is expected:
- `/` passes through the middleware onboarding check, which does nothing without a session cookie (`middleware.ts`, the `if (accessToken)` branch). The V2 rewrite to `/v2` is gone.
- `/book` and `/invite` are on the middleware's public bypass.
- None of the paths is a `next.config.js` redirect source.
- Paths are requested **without** a trailing slash, because Next would 308 `/book/` to `/book`.
- On the version gate, a 3xx is WRONG BUILD with the reason "redirected". The usual cause is a Vercel SSO wall (R10-SA9).

**R10-SA5 — SHA and environment matching (SA-5).** Checked against `app/api/version/route.ts`, `lib/version/readAppVersion.ts` and `lib/validation/app-version-schema.ts`.

The body is `{ success: true, data: { environment, commit, builtAt } }`, parsed through a **strict** schema:
- `environment` is one of `production | staging | preview | development | local | unknown`. `staging` means a Vercel Production or Preview deployment of `main` (`deploymentRoleOf`).
- `commit` is **exactly 7 lower-case hex characters, or `null`**.
- `builtAt` is an ISO datetime, or `null`.

The comparison rules:
- `--expect-sha` must be 7 to 40 hex characters. It is lower-cased, and its first 7 characters must equal `data.commit`. Fewer than 7 is a usage error (exit 2).
- `commit: null`, `success` not `true`, a non-JSON body, or any status other than 200 → **WRONG BUILD**, with a reason line such as "stamp has no commit".
- **`--expect-env` is REQUIRED in SM-1**, not deferred to SM-2. At release step 7, Production is *meant* to report the same SHA Staging reported at step 2. So a SHA match alone cannot catch the script being pointed at the wrong environment. Only the environment can.
- Accepted values are `staging` and `production`, plus `local`, which is allowed only with an `http://localhost` base URL. A local `next build` stamps `git rev-parse HEAD` (`next.config.js` `buildCommitSha`), so local runs are meaningful.
- The script may import `appVersionSchema` and `DEPLOYMENT_ROLE_IDS` from `lib/validation/app-version-schema.ts` (Zod only, client-safe, no server import). Then the smoke and the route cannot disagree about the shape. This file is the **only** app import allowed (R10-SA14).
- **SA correction (SM-2 workplan review, RS-3, 2026-12-06):** the sentence above, "At release step 7, Production is *meant* to report the same SHA Staging reported at step 2", is wrong. Production's stamp is the commit the release PR's merge put on `production` (`next.config.js` `buildCommitSha()` reads `VERCEL_GIT_COMMIT_SHA`), and every merge method creates a new SHA there. Step 7 passes that merge commit, after checking that its tree equals the release branch's ([runbook](/docs/runbooks/RELEASE_SMOKE_RUNBOOK.md) §2; DEVELOPMENT_LIFECYCLE §5 step 7 corrected to match). The ruling stands, and more strongly: `--expect-env` stays required.

**R10-SA6 — Timeouts (SA-6).** Keep it simple:
- **15 s per request** via `AbortSignal.timeout`.
- **No automatic retry of any kind.** A timeout is a FAIL with the reason "timeout". The operator re-runs the whole command once by hand, and a second red is real. The SM-2 procedure says so.
- Requests are **sequential**, never parallel: one person's load.
- No total-run timer. 11 requests at 15 s each is the worst case, and it is bounded already.

**R10-SA7 — Smoke identity (SA-7).**
- User-Agent: **`AgentsPilot-Release-Smoke/1`**. It names no person, environment or machine.
- `x-correlation-id`: **`smoke-<run>-<nn>`**, where `<run>` is the first 8 hex characters of one `crypto.randomUUID()` per run and `<nn>` is the request's two-digit index.
- No route validates the shape of the correlation id. They only pass it to the logger. Verified by grep.
- Nothing else needs to exclude the smoke. Product and Vercel Web Analytics are client-side beacons and never fire without JavaScript (SM-FR3). No middleware or server path records page views for P-1 to P-3.
- The run id is printed in the report, so the run can be found in Vercel's request logs.

**R10-SA8 — P-4 (SA-8).** P-4 is optional: `--booking-path=<path>`, or the env var `SMOKE_BOOKING_PATH`.
- The value **must** match `^/c/[A-Za-z0-9_-]{1,64}/book$`. Anything else is a usage error (exit 2). This stops the argument from becoming a way to GET an arbitrary path, such as a `/go/` smart link, a `/book/manage/<token>` page or a cron route.
- It is never committed to the repo (public-repo rule: a business's code is an identifier).
- **What a P-4 hit costs**, verified: the page renders server-side and makes two server-to-self GETs, `/api/conversion/<code>/availability` and `/api/conversion/<code>`. Between them they read the business's services and settings and the local mirror of its calendar busy times (`externalBusy` → `externalCalendarEventRepository.getBusySlots`). That is **reads only**: no write, no live call to Google, no email.
- On Staging, use the code of any Staging test business, if one exists. Otherwise P-4 is SKIPPED. Whether P-4 runs on Production is U-2.

**R10-SA9 — Vercel protection bypass (SA-9).** This applies only if U-1 finds Staging protected.
- The secret is read from env var **`SMOKE_VERCEL_BYPASS_SECRET`** only.
- It is sent only as the header `x-vercel-protection-bypass`, and **never** with `x-vercel-set-bypass-cookie`: the script has no cookies.
- It is sent **only when `--expect-env=staging`**. It is never sent to a Production run.
- It is never in argv, the report, an error message or a log line. Error messages are built from the check name and status code, never from the request object.
- A unit test asserts that the formatter's output for a run with the secret set does not contain the secret.
- **Enabling** "Protection Bypass for Automation" is a Vercel project-setting change. DO plans it under `env-change-protocol`, in the user-executes tier, after the user says yes to U-1.

### Read-only, smallest slice, and wording

**R10-SA10 — SM-1 is read-only against Production. Verified.**
- Every request is a `GET` with no body. No browser is used and no JavaScript runs. That leaves `/invite`'s token POST (`/api/public/invites/validate`), the Google Identity script and `/`'s calculator unreachable.
- The pages render server-side with no session. `/book` reads only the `Accept-Language` header. `/invite` and `/` are client components whose effects do not run on the server. `PlatformShell`'s `UserProvider` and `SessionRecheckOnRestore` do their work in effects only. Neither page redirects to marketing sign-in, because that happens only in client effects or authed routes. `/` may be served from the deployment's static cache, which still proves this build serves it.
- The DB load is `/api/health`'s single ping, which is cached for 10 s per instance and is the designed probe (R7), plus P-4's reads if it is enabled.
- Nothing calls a cron path, sends an email (the S3.3c blocked-email alert fires only on a refused *send*), calls an LLM or writes audit.
- `HEAD` is **dropped**. GET only, so there is one code path.

**R10-SA11 — Smallest slice. Trim SM-FR15.** `--json` moves to SM-2, and only if the procedure needs it. A text report pasted into the release PR is all steps 2 and 7 ask for.

The total is **10 requests, or 11 with P-4**: version, health, P-1 to P-3 (and P-4), A-1 to A-4, then the closing version check. That is under SM-FR5's cap.

After step 3 the approver still has to re-check the stamp, because the §5 hold rule ends with "both steps". The SM-2 procedure covers it by re-running the smoke, which is cheap, or the version gate alone.

**R10-SA12 — SM-FR14 exception.** The report **may** print the stamp's `environment`, `commit` and `builtAt`. They are public by design (§5.4), and WRONG BUILD needs "expected X, got Y". Nothing else from any response body may be printed: not headers, not cookies, not env values.

**R10-SA13 — Verdicts and exit codes, sharpened.**

| Outcome | Verdict | Exit code |
|---|---|---|
| Bad arguments | — | 2 |
| Transport failure (DNS, TLS, refused, timeout) on the **opening version call** | — (target unreachable) | 2 |
| The version call answered but did not prove the build (R10-SA5) | WRONG BUILD (stop) | 1 |
| A later check fails, including a timeout | RED, and the run **continues** so the report is complete | 1 |
| The closing version check differs from the opening one | WRONG BUILD, reason "build changed during run" | 1 |
| Everything passes, with P-4 PASS or SKIPPED | GREEN | 0 |

### Pattern, location and CI

**R10-SA14 — No new pattern (CLAUDE.md rule 7). No new dependency.**
- A `tsx` CLI in `scripts/` that talks HTTP to a deployed host already exists (`resend-webhook-smoke.ts`). So do `scripts/**/__tests__` unit tests (`scripts/__tests__/`, `scripts/test-dsl-execution-simulator/__tests__/`).
- Use Node's global `fetch` and `AbortSignal.timeout`. `engines.node` is `>=18.17.0`.
- Output goes through **one** sink in `run.ts`, either `process.stdout.write` or a documented `console` exception as in `package-quote-smoke.ts`, because a CLI's output is its interface. CLAUDE.md rule 3 does not cover `scripts/`. Pino is not used.
- **The import allow-list** (AC-8 becomes an allow-list check): Node built-ins, `zod`, and `@/lib/validation/app-version-schema`. Nothing else from the app.

**R10-SA15 — Jest, the no-network guard, and typecheck.**
- `jest.config.js` `testMatch` is `**/__tests__/**` and `*.test|spec.ts(x)`, so `run.ts` and its modules are never collected. The runner never loads `tests/jest-no-network.ts`. `ALLOW_TEST_NETWORK` is never used.
- The unit tests live in `scripts/release-smoke/__tests__/` and **are** collected by `npm test` and the Jest gate. That is intended: they run **under** the no-network guard, with `fetch` injected. Any real call they made would be refused, which is the safety net. They are pure and take milliseconds, so they add no measurable CI time and need no new job.
- **Typecheck:** `tsconfig.json` includes `**/*.ts`, so the files are in the root program. But **no required CI job runs a full `tsc`**: `build.yml` ignores TS errors, and `bos-llm-typecheck` is scoped and must not be widened for this. In CI, ts-jest type-checks the modules the tests import, because diagnostics are on in `jest.config.js`. That is why `run.ts` must stay a thin shell (R10-SA1).
- The Dev's ship-drill step 1 runs `tsc` filtered to `scripts/release-smoke/` and confirms that the run did not OOM.
- **SA correction (code review, 2026-12-06):** ts-jest does **not** type-check here — `isolatedModules: true` makes Jest transpile-only — so no CI job type-checks `scripts/release-smoke/`; its type safety rests on the filtered `tsc` run above (no new CI job).

### Acceptance criteria and questions

**R10-SA16 — AC amendments.**
- **AC-1:** add "with `--expect-env=staging`".
- **AC-3:** keep as written.
- **New AC-3a:** the script refuses to run without `--expect-env` (exit 2).
- **AC-4:** add a case where a refusal route answers 401 with an **HTML** body. That is RED: not the app's gate.
- **New AC-4a:** a 3xx on any check is a FAIL.
- **AC-7:** add "a `--booking-path` outside the allowed shape exits 2".
- **AC-8:** becomes the R10-SA14 import allow-list, plus "no `Cookie` or `Authorization` header is ever set".
- **AC-9:** add "the bypass secret never appears" (R10-SA9).
- **AC-11:** the Production run is GREEN, and Vercel's request logs for the run id show only GETs from the smoke User-Agent. "No new app audit rows" is shown by R10-SA3's code reading and confirmed once by an admin on the admin audit view. It is not a Production DB query by the agent.
- **Drop** the `--json` parts (R10-SA11).

**R10-SA17 — The user questions.**
- **U-1 is half fact, half decision.** Whether Staging, or Production, sits behind Vercel Deployment Protection, and whether Vercel Firewall or bot protection would challenge a non-browser User-Agent, can be **read from the Vercel project settings by the main session**. Do not ask the user that. Staging is a Preview-type deployment of `main` (`deploymentRoleOf`), and Vercel's standard protection covers previews, so "protected" is likely, but read it. Only if it is protected does the user get the business question: "may we turn on an automation bypass key, kept on the operator's machine only?" DO then executes the change per R10-SA9.
- **U-2:** a proper business decision. Note for the user: option (a) reads one real customer's services and calendar-busy data on every release, with no writes. SA leans to **(c), skip on Production**, for the first release unless a house business exists. P-4 on Staging is enough to prove the booking path renders.
- **U-3:** fine as framed. Agree "no" for SM-1. The marketing site is not released by this flow.
- **U-4 and U-5:** they block only SM-3. **Do not put them to the user now**; park them until SM-3 starts.
- **Missing, add as U-6 (business):** "SM-1 checks the public surface and the sign-in gates only. On Production, nothing checks the signed-in pages until SM-3 exists. Step 3 covers them on Staging. Do you accept that for launch?" This is the real trade-off behind SM-3, and it is the user's to accept.

### Approval

- [x] Requirement approved for SM-1 workplan, **with** R10-SA1 to R10-SA17 applied. The Dev workplan copies the final check list (R10-SA2, R10-SA3) and states the trims (R10-SA11).
- [x] U-1 read from Vercel by the main session (needed for AC-1 only, not for writing the workplan). *Answered by an anonymous probe, 2026-12-06; SA accepts the probe in place of reading the settings (SM-1 code review C-3).*

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-06 | Created | BA draft from the repo (the ClickUp ticket was unreadable today): slices SM-1 to SM-3, SM-FR1 to SM-FR17, AC-1 to AC-11, SA-1 to SA-9, U-1 to U-5 |
| 2026-12-06 | SA requirement review | Approved with changes, R10-SA1 to R10-SA17. Key changes: dir `scripts/release-smoke/` and npm `release:smoke`; one marker per page (`AI Workforce`, `<title>Booking</title>`, `data-testid="invite-page"`, P-4 `<title>Book with `); refusal list `/api/admin/users`, `/api/crm/contacts`, `/api/business-os/preferences`, `/api/user/profile` (401/403 with JSON only); `--expect-env` required; 15 s timeout, no retry; GET only; `--json` deferred to SM-2; P-4 path shape-restricted; U-1 to be read from Vercel; U-4 and U-5 parked; U-6 added |
| 2026-12-06 | User answers | U-1 answered by a read-only probe: Staging is not behind Vercel deployment protection (no bypass needed). Barak: U-2 (c) skip P-4 on Production; U-3 no marketing sign-in check in SM-1; U-6 accepted for launch. U-4/U-5 parked with SM-3. SM-1 to Dev |
| 2026-12-06 | SM-1 code complete | `scripts/release-smoke/` + `npm run release:smoke`, built to R10-SA1 to R10-SA17 (R10-SA9 not built: U-1). Usage pointer added under §0. Live Staging run GREEN with P-4 SKIPPED; a wrong `--expect-sha` gives WRONG BUILD, exit 1 |
| 2026-12-06 | SA code review fixes | U-1 approval box ticked (anonymous probe accepted, C-3); SA correction under R10-SA15 (Jest is transpile-only, N-1) |
| 2026-12-06 | SM-2 | §0: SM-1 merged (PR #748), SM-2 done (PR #757). SA correction under R10-SA5: Production reports the release PR's merge commit, not the release-branch SHA (RS-3). SM-FR13 note: the report no longer prints the base URL (C-2). SM-FR15 ruled not built (RS-1) |
| 2026-12-06 | User answers U-7, U-8 | Barak: yes to SA's R-1 (draft release PR at step 1, ready at step 4) and R-2 (`production` merge commits only, set by Barak). Recorded as U-7 and U-8; folded into SM-2 |
