# Workplan: R10 SM-1 — Release smoke test (`npm run release:smoke`)

> **Last Updated**: 2026-12-06

## Overview

[DEVELOPMENT_LIFECYCLE.md](/docs/DEVELOPMENT_LIFECYCLE.md) preparation **R10**, slice **SM-1**: a command-line, black-box, read-only smoke test the QA agent runs against a base URL at release step 2 (Staging) and step 7 (Production). It proves the expected build is live (the R19 version stamp), that the readiness probe (R7) is green, that three public pages render, and that four signed-in API routes refuse an anonymous caller. Nothing it sends can write, email, call an LLM or charge.

**Developer:** Dev
**Requirement:** [R10_SMOKE_TEST_REQUIREMENT.md](/docs/requirements/R10_SMOKE_TEST_REQUIREMENT.md) (SM-1; SA rulings R10-SA1 to R10-SA17 win over §3)
**Branch:** `fix/r10-release-smoke` (off `main` da535b53)
**Date:** 2026-12-06
**Status:** Code Complete

---

## SA Requirement Review (2026-12-06)

Approved scope, pasted verbatim from the requirement:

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

### User answers that shape SM-1 (requirement §7)

| # | Answer | Effect on SM-1 |
|---|---|---|
| U-1 | Staging is **not** behind Vercel protection | R10-SA9 is **not built**. No bypass header, no `SMOKE_VERCEL_BYPASS_SECRET`, no dormant hook. AC-9's "bypass secret never appears" part has nothing to test until SA9 is built |
| U-2 | (c) skip P-4 on Production | `--booking-path` / `SMOKE_BOOKING_PATH` stay optional for Staging use; absent → P-4 **SKIPPED** |
| U-3 | No marketing sign-in check | Nothing added |
| U-6 | Accepted for launch | SM-1 covers the public surface and the anonymous refusals only |

### Trims (R10-SA11)

- `--json` (SM-FR15) is **not** in SM-1. It moves to SM-2, only if the procedure needs it.
- `HEAD` is dropped (R10-SA10): GET only.

---

## Final SM-1 check list (R10-SA2, R10-SA3; build exactly this)

Every request: `GET`, no body, no `Cookie`, no `Authorization`, `redirect: 'manual'`, `User-Agent: AgentsPilot-Release-Smoke/1`, `Accept-Language: en`, `x-correlation-id: smoke-<8 hex run id>-<nn>`. 15 s timeout per request (`AbortSignal.timeout`), no retry, one request at a time. Any 3xx fails.

| # | Request | Passes when |
|---|---|---|
| 01 | `/api/version` | 200, JSON, `success: true`, body parses through `appVersionSchema`, `data.commit` = first 7 chars of `--expect-sha`, `data.environment` = `--expect-env`. Otherwise **WRONG BUILD** and the run stops. A transport failure here → exit 2 (unreachable) |
| 02 | `/api/health` | 200, `data.status: 'ok'`, `data.database: 'ok'` |
| 03 | P-1 `/` | 200, `text/html`, contains `AI Workforce` |
| 04 | P-2 `/book` | 200, `text/html`, contains `<title>Booking</title>` |
| 05 | P-3 `/invite` | 200, `text/html`, contains `data-testid="invite-page"` |
| 06 | P-4 `--booking-path` (optional) | 200, `text/html`, contains `<title>Book with `. Path must match `^/c/[A-Za-z0-9_-]{1,64}/book$`. Absent → SKIPPED |
| 07 | A-1 `/api/admin/users` | 401 or 403 with `application/json`. 200 is **CRITICAL** |
| 08 | A-2 `/api/crm/contacts` | same |
| 09 | A-3 `/api/business-os/preferences` | same |
| 10 | A-4 `/api/user/profile` | same |
| 11 | `/api/version` again | Same proof as 01 (same commit, same environment). Otherwise **WRONG BUILD** ("build changed during run") |

| Verdict | Exit | When |
|---|---|---|
| — | 2 | Bad arguments, or a transport failure on 01 |
| WRONG BUILD | 1 | 01 answered but did not prove the build (run stops), or 11 did not prove the same build |
| RED | 1 | Any of 02–10 fails, or 11 has a transport failure; the run continues |
| GREEN | 0 | Everything passes, P-4 PASS or SKIPPED |

---

## Analysis Summary

- **Touches no app code.** New files under `scripts/release-smoke/` only, plus one npm script and two docs.
- **The only app import** is `@/lib/validation/app-version-schema` (Zod only; its one other import is `import type`, erased at compile). That keeps the smoke and `/api/version` on the same shape (R10-SA5, R10-SA14).
- **No DB, no `.env.local`, no Supabase client.** The npm line has no `--env-file` (R10-SA1). The only env var read is `SMOKE_BOOKING_PATH` (R10-SA8), and `run.ts` passes that one value in, not `process.env`.
- **Jest:** the modules are never collected (no `*.test.ts`, not under `__tests__/`); the unit tests in `scripts/release-smoke/__tests__/` are, and run under the no-network guard with `fetch` injected (R10-SA15).
- **Typecheck:** `tsconfig.json` includes `**/*.ts`, so `scripts/release-smoke/**` is in the root program.

## Implementation Approach

`run.ts` is a thin shell: it hands `process.argv`, `SMOKE_BOOKING_PATH`, the global `fetch` and a `process.stdout.write` sink to `runCli`, and sets `process.exitCode` from its return. Every decision lives in modules that take `fetch`, a clock and a run-id source as parameters, so the tests drive the whole path — including "exit 2 and no request sent" — without importing `run.ts`.

| Module | Responsibility |
|---|---|
| `constants.ts` | User-Agent, timeout, booking-path shape, the page list with each marker's source file, the refusal list |
| `args.ts` | Parse and validate argv (SM-FR4, R10-SA5, R10-SA8). Returns options or a usage error. Never touches the network |
| `http.ts` | One GET with the fixed headers, `redirect: 'manual'`, a timeout signal. Returns status, content type and (only when asked) the body text, or a transport failure (`timeout` / `network`). Never throws |
| `checks.ts` | The judges: version proof, health, page, refusal. Each returns PASS/FAIL plus a reason built **only** from constants, status codes and the three stamp fields |
| `smoke.ts` | `runSmoke(options, deps)`: the sequence, stop on WRONG BUILD, continue on RED, the verdict and exit code |
| `report.ts` | Text report and usage text. Reads only the result object, which by construction holds no body, header or cookie |
| `cli.ts` | `runCli(argv, env, deps, write)`: parse → usage + 2, or run → report → exit code |
| `run.ts` | The shell (the one file with a top-level effect) |

Decisions to flag for SA code review:

1. **Closing check (11) on a non-proof answer.** R10-SA13 names only "differs from the opening one". A closing answer that is a 3xx, a non-200, or fails the schema also cannot prove the same build, so it is **WRONG BUILD** too (same rule as R10-SA5 at the open). A **transport failure** on 11 (timeout, DNS) is **RED** — R10-SA13 says "a later check fails, including a timeout".
2. **WRONG BUILD wins over RED** when both happen (11 differs after an earlier RED). Both exit 1.
3. **Correlation ids use the check's fixed number** (`-01` … `-11`), so a skipped P-4 leaves `-06` unused and the ids match this table.
4. **Refusal bodies are never read.** The status and content type decide; the body is cancelled. Health and version bodies are parsed but only the three stamp fields are ever stored.
5. **Output sink:** `process.stdout.write` in `run.ts` (R10-SA14 allows it), so no `no-console` exception is needed. Pino is not used.
6. **Usage errors** also go to the one sink (stdout), with exit 2.

## Files to Create / Modify

| File | Action | Reason |
|---|---|---|
| `scripts/release-smoke/constants.ts` | create | Fixed identity, timeout, page markers, refusal list |
| `scripts/release-smoke/args.ts` | create | Argument parsing and validation |
| `scripts/release-smoke/http.ts` | create | The single GET primitive |
| `scripts/release-smoke/checks.ts` | create | Per-check judging |
| `scripts/release-smoke/smoke.ts` | create | Run sequence, verdict, exit code |
| `scripts/release-smoke/report.ts` | create | Text report and usage |
| `scripts/release-smoke/cli.ts` | create | Testable CLI entry |
| `scripts/release-smoke/run.ts` | create | Thin shell |
| `scripts/release-smoke/README.md` | create | Usage (R10-SA1 puts the tool in its own directory; the README is its manual) |
| `scripts/release-smoke/__tests__/*.test.ts` | create | Unit tests with injected `fetch` |
| `package.json` | modify | `"release:smoke": "tsx scripts/release-smoke/run.ts"` (no `--env-file`) |
| `docs/requirements/R10_SMOKE_TEST_REQUIREMENT.md` | modify | Status row, pointer to the README (ships in this PR) |
| `docs/DEVELOPMENT_LIFECYCLE.md` | modify | R10 row "SM-1 done (PR #TBD)", Change History row (CRLF: node read/replace/temp/rename) |

## Task List

- [x] ✅ 1. Workplan with the SA rulings pasted verbatim
- [x] ✅ 2. `constants.ts`, `args.ts`
- [x] ✅ 3. `http.ts`, `checks.ts`
- [x] ✅ 4. `smoke.ts`, `report.ts`, `cli.ts`, `run.ts`
- [x] ✅ 5. Unit tests (`scripts/release-smoke/__tests__/`)
- [x] ✅ 6. `package.json` npm script
- [x] ✅ 7. README, requirement status, DEVELOPMENT_LIFECYCLE.md R10 row + Change History
- [x] ✅ 8. Verify: jest, tsc (filtered, no OOM), eslint, live Staging runs (GREEN, and WRONG BUILD with a wrong SHA)

## Dev Notes

### How each ruling landed

| Ruling | Where |
|---|---|
| R10-SA1 thin shell, `release:smoke`, no `--env-file` | `run.ts` (top-level effect only), `cli.ts`; `package.json` line `"release:smoke": "tsx scripts/release-smoke/run.ts"` |
| R10-SA2 markers | `constants.ts` `PAGE_CHECKS`, `BOOKING_PAGE_MARKER`, each with its source file in a comment; `checks.ts` `judgePage` also requires `text/html` |
| R10-SA3 refusal list, 401/403 + JSON, 200 CRITICAL | `constants.ts` `REFUSAL_CHECKS`; `checks.ts` `judgeRefusal`; bodies are never read (`readBody: false`, body cancelled) |
| R10-SA4 manual redirects, any 3xx fails, no trailing slash | `http.ts` `redirect: 'manual'`; every judge fails 3xx; paths have no trailing slash |
| R10-SA5 SHA prefix, strict schema, `--expect-env` required, `local` only on localhost | `args.ts`; `checks.ts` `judgeVersion` uses `appVersionSchema` inside a `{ success: true, data }` envelope; `args.ts` compile-time check that the accepted envs are `DEPLOYMENT_ROLE_IDS` |
| R10-SA6 15 s, no retry, sequential | `constants.ts` `REQUEST_TIMEOUT_MS`; `http.ts` `AbortSignal.timeout` (also bounds the body read); `smoke.ts` awaits each request in turn |
| R10-SA7 identity | `SMOKE_USER_AGENT`; `smoke-<8 hex>-<nn>`; run id printed in the report |
| R10-SA8 P-4 shape, env var, never committed | `args.ts` (`BOOKING_PATH_SHAPE`, `SMOKE_BOOKING_PATH`; flag wins); the report prints `(--booking-path)`, never the code |
| R10-SA9 bypass | **Not built** (U-1: Staging is not protected). No dormant hook |
| R10-SA10 GET only | `http.ts` fixes `method: 'GET'`; a source guard test asserts it is the only method |
| R10-SA11 no `--json` | `--json` is an unknown option (exit 2) |
| R10-SA12 report content | `report.ts` prints only the three stamp fields plus per-check result, status and time; reasons are built from constants and status codes (`checks.ts`) |
| R10-SA13 verdicts and exit codes | `smoke.ts` `runSmoke`, `exitCodeFor` |
| R10-SA14 imports, one sink | Allow-list: `crypto`, `zod`, `@/lib/validation/app-version-schema`, siblings — enforced by a source guard test. Sink: `process.stdout.write` in `run.ts`; no `console`, no Pino |
| R10-SA15 Jest, typecheck | Modules are not collected; tests in `__tests__/` run under the no-network guard with an injected `fetch` |

### Decisions taken within the rulings (for SA code review)

1. **Closing check (11):** an answer that does not prove the build (3xx, non-200, schema fail, different commit or environment) is **WRONG BUILD**; a transport failure (timeout, DNS) is **RED** (R10-SA13: "a later check fails, including a timeout"). WRONG BUILD wins over an earlier RED; both exit 1.
2. **Correlation ids use the fixed check number**, so with P-4 skipped `-06` is unused.
3. **Usage errors** go to the same stdout sink, exit 2. Error messages name the flag, never the rejected value (a base URL could carry credentials).
4. **`--flag value`** is accepted as well as `--flag=value`; positional arguments and repeated flags are usage errors.
5. **Report "SHA tested"** is the opening stamp's commit only when the opening check passed; otherwise "none (build not proven)".
6. **Usage doc** is `scripts/release-smoke/README.md` (the tool's own directory, R10-SA1), with a one-paragraph pointer under the requirement's §0.

### Deprecated / non-compliant code found

None touched. No file edited here uses `console.*`.

### Verification (Dev, 2026-12-06)

| Check | Result |
|---|---|
| `npx jest scripts/release-smoke` | 3 suites, 118 tests, all pass (131 after the SA code-review fixes) |
| `npx eslint scripts/release-smoke` | 0 errors, 0 warnings across all 11 files (JSON formatter confirms each file was linted, none ignored) |
| `tsc --noEmit -p tsconfig.json` (8 GB heap) filtered to `scripts/release-smoke` | 0 errors in `scripts/release-smoke`. The run completed (no OOM, no V8 trace; no `TS2688`), 1808 pre-existing diagnostics elsewhere, almost all TS2xxx, so the semantic pass ran. `tsconfig.json` includes `**/*.ts`, so the folder is in the program. **Probe:** a deliberate `const p: number = 'probe'` in `cli.ts` came back as `scripts/release-smoke/cli.ts(22,9): error TS2322` and the total moved 1808 → 1809; probe reverted |
| Live Staging run, correct SHA, `--expect-env=staging` | GREEN, exit 0, P-4 SKIPPED (AC-1, AC-6) |
| Live Staging run, wrong `--expect-sha` | WRONG BUILD, exit 1, one request only (AC-2) |
| Live Staging run, `--expect-env=production` | WRONG BUILD, exit 1 (AC-3) |
| No `--expect-env` | usage message, exit 2, no request (AC-3a) |

Live run, correct SHA (Staging; read-only, 10 GETs):

```text
AgentsPilot release smoke (R10 SM-1)

Base URL   https://<staging-origin>
Run id     smoke-bf534202  (x-correlation-id smoke-bf534202-NN)
Expected   staging, commit da535b5 (from da535b53fda9b191d0b96acd740b203aace26cf3)
Stamp      environment staging, commit da535b5, built 2026-12-06T08:25:27.052Z
Started    2026-12-06T09:20:55.826Z
Finished   2026-12-06T09:20:59.653Z

#   Check                     Target                        Result   Status  Time
01  Version stamp (open)      /api/version                  PASS     200     1131 ms
02  Health                    /api/health                   PASS     200     571 ms
03  P-1 page                  /                             PASS     200     307 ms
04  P-2 page                  /book                         PASS     200     241 ms
05  P-3 page                  /invite                       PASS     200     280 ms
06  P-4 booking page          (--booking-path)              SKIPPED  -       -
07  A-1 refuses anonymous     /api/admin/users              PASS     401     204 ms
08  A-2 refuses anonymous     /api/crm/contacts             PASS     401     392 ms
09  A-3 refuses anonymous     /api/business-os/preferences  PASS     401     220 ms
10  A-4 refuses anonymous     /api/user/profile             PASS     401     243 ms
11  Version stamp (close)     /api/version                  PASS     200     221 ms

SHA tested da535b5
Verdict: GREEN (exit 0)
```

Live run, wrong SHA:

```text
Expected   staging, commit f26479b (from f26479be)
Stamp      environment staging, commit da535b5, built 2026-12-06T08:25:27.052Z

#   Check                     Target                        Result   Status  Time
01  Version stamp (open)      /api/version                  FAIL     200     1178 ms
      -> expected commit f26479b, got da535b5

SHA tested none (build not proven)
Verdict: WRONG BUILD (exit 1)
```

## SA Review Notes

### SA Code Review (2026-12-06)

**Code Review by SA — 2026-12-06**
**Status:** 🔄 **APPROVED WITH CHANGES.** The code matches R10-SA1 to R10-SA17 and U-1/U-2/U-3/U-6. Items C-1 to C-3 are small (one test file and two docs) and must be done before commit. SA does not need to re-review them; QA confirms C-1 when it reruns the suite. N-1 to N-3 are non-blocking.

**What was checked:** the uncommitted diff on `fix/r10-release-smoke` (off `da535b53`): all 8 modules, the 3 test files, README, `package.json`, the DEVELOPMENT_LIFECYCLE.md diff, the requirement and this workplan.
- Reran `npx jest scripts/release-smoke`: 3 suites, 118 passed.
- `npx eslint scripts/release-smoke --max-warnings=0`: clean.
- Ran `npm run release:smoke` with no arguments (exit 2, usage) and with `--json` (exit 2, "Unknown option"). Against the reserved `example.invalid` it gave "target unreachable", exit 2. None of these reached a real host.

#### Read-only and report hygiene: verified

| Claim | Finding |
|---|---|
| GET only, no body | `http.ts` fixes `method: 'GET'` with no `body`. The runtime test asserts method, body, `redirect` and the exact header set on all 11 calls |
| `redirect: 'manual'`, any 3xx fails | Yes. A 3xx fails in all four judges, and `judgeRefusal` tests 200 before 3xx, so a 200 is always CRITICAL |
| No Cookie or Authorization header | `smokeHeaders` is the whole header set, and the test pins it with `toEqual`. Node's `fetch` has no cookie jar |
| No JS run | HTML is fetched as text and searched for a substring |
| Timeout also bounds the body read | One `AbortSignal.timeout` goes to `fetch` and covers `text()`. A body-read error comes back as a transport result |
| Never throws to a crash | `smokeGet` returns values and never throws. `runCli` only fails on a parse error or a check result. `run.ts` still catches a rejection, prints the error class only and sets exit 2 |
| Report shows only the 3 stamp fields from any body | Yes. The strict schema also limits what they can hold (an enum, 7 hex characters, an ISO datetime), so a hostile body cannot put text into the report through them. Failure reasons come from constants and status codes. The SENTINEL test covers bodies, headers and `set-cookie` in all four verdict states |
| No env value in the output | `run.ts` passes in only `SMOKE_BOOKING_PATH`. The P-4 path is printed as `(--booking-path)` |
| Imports | Runtime: `crypto`, `zod`, `@/lib/validation/app-version-schema`, and sibling modules. The schema file imports `zod` plus one `import type` (`environment-types`), which `tsx`/esbuild erases. No Supabase client, logger or server module |
| `package.json` | One added line after `package:smoke`, same indentation and comma style, no `--env-file` (R10-SA1) |

#### Rulings on the Dev's choices

1. **Closing version check: APPROVED.**
   - Any close answer that does not prove the build is WRONG BUILD. That is the R10-SA5 rule at the open, applied at the close.
   - A transport failure at the close is RED, as R10-SA13 says for a later timeout.
   - WRONG BUILD beats RED: a build-identity failure must send the operator to the deployment, not to a re-run.
   - Wording nit, see S-1.
2. **P-4 path never printed: APPROVED.** This is R10-SA8 applied to the report. Naming only the flag in usage errors is right too, because a base URL can carry credentials, and a test pins it.
3. **Flag forms: APPROVED.**
   - Both `--flag=value` and `--flag value` are accepted.
   - A repeated flag or a positional argument is an error.
   - `--json` is rejected as unknown (R10-SA11).
4. **Correlation ids use the fixed check number: APPROVED.** Report row 06 and id `-06` now always mean the same check, which is more useful in the logs than a running count. R10-SA7's "request index" is read this way from now on.
5. **R10-SA9 not built, no dormant hook: APPROVED** (U-1). If protection is ever turned on, the smoke fails closed: the version gate sees a 3xx or HTML and gives WRONG BUILD ("a protection wall?"). R10-SA9 then becomes its own change, with DO under `env-change-protocol`.
6. **`--expect-env=local` only with `http://localhost`: APPROVED** (R10-SA5). `https://localhost` and `127.0.0.1` are rejected as a result. That is acceptable.
7. **`--expect-sha` 7 to 40 hex, lower-cased: APPROVED** (R10-SA5).

#### Code Review Comments

**Required before commit**

- **C-1. `__tests__/smoke.test.ts:490-498`: the import allow-list guard has blind spots. Priority: Medium.**
  - The regex only matches `from '<single-quoted>'`. I ran it against three samples and it missed all three:
    - `import { x } from "@/lib/supabaseServer"` (double quotes; no Prettier or ESLint quote rule stops them)
    - `import '@/lib/supabaseServer'` (side-effect import)
    - `await import('@/lib/supabaseServer')` (dynamic import)
  - AC-8 is an allow-list, so one change of quote style must not defeat it.
  - Fix:
    - Accept either quote in the `from` pattern.
    - Also collect bare `import '<spec>'` and `import(` / `require(` specifiers, and run all of them through the same allow-list.
    - Add a small guard-of-the-guard case that feeds the extractor those three sample strings and expects each one to be caught, so the guard is proven able to fail.
  - The CRLF check passed. I converted every module to CRLF and the three source regexes returned identical matches. They rely on `^` with the `m` flag (which treats `\r` as a line end) and on `[^;]`, never on a literal `\n`.
- **C-2. This workplan, the live-run evidence: redact the Staging hostname. Priority: Low.**
  - Replace the `vercel.app` hostname with `https://<staging-origin>`.
  - It is already in two older tracked docs, so this is no new exposure. But the env-change-protocol public-repo rule names environments by role, and Staging is unprotected (U-1) while the repo is public. Do not add more copies.
  - The run id and SHAs may stay.
- **C-3. Requirement "Approval" and the copy in this workplan: the unticked "U-1 read from Vercel by the main session". Priority: Low.**
  - Tick it in both docs, noting "answered by an anonymous probe, 2026-12-06".
  - SA accepts the probe in place of reading the settings. It also answers R10-SA17's second question (whether a firewall or bot rule challenges a non-browser User-Agent): the GREEN Staging run used the smoke User-Agent.
  - Production stays unproven until step 7. A challenge there fails closed.

**Non-blocking**

- **N-1. Correction to my own R10-SA15. Priority: Low; docs only.**
  - I wrote that "ts-jest type-checks the modules the tests import". That is wrong for this repo: `tsconfig.json` sets `isolatedModules: true`, so Jest is transpile-only (`tests.yml` says so too). I confirmed it: a test containing `const p: number = 'x'` passed under the repo's Jest config.
  - So **no CI job type-checks `scripts/release-smoke/`**. Type safety rests on the ship-drill step-1 filtered `tsc`, which the Dev ran and proved able to fail (the probe moved the count 1808 → 1809).
  - That is acceptable for a CLI that no deployed code imports. **No new CI job** (no added CI time).
  - Dev: add a one-line "SA correction (code review)" under R10-SA15 in the requirement.
- **N-2. `docs/DEVELOPMENT_LIFECYCLE.md`: "PR #TBD" appears twice (the R10 row and the Change History row).** RM replaces both with the real PR number at commit. Otherwise the row follows the R3 style ("**SM-1 done** (PR …)", then "**Open:** …"), the diff is +2/−1, and the file is still CRLF in the working tree (index LF via `core.autocrlf`, so no whole-file churn).
- **N-3. Jest collection (AC-10): confirmed and correct.**
  - `npx jest --listTests` and `--config jest.gate.config.js --listTests` both list exactly the three `__tests__` files and none of the modules. So `npm test` and the required `Gate tests (jest)` both run them, under the no-network guard.
  - That is intended (R10-SA15): a stray real call would be refused, and G8's zero-refusal ceiling would turn the gate red.
  - Scope: the files under `scripts/release-smoke/` trigger the gate through `jest-gate-scope.sh`. `__tests__/` and `package.json` make `non-deploying-change.sh` choose BUILD.
  - `next build` does not compile `scripts/`, and Tailwind skips it (`@source not`).
  - `lint:hooks`, `admin-authz-guard` and `bos-entitlements` do not scan these files.
  - The gate's floors (G7) only rise.
  - No required job breaks.

#### Optimisation Suggestions

- **S-1.** `smoke.ts:244`: "build changed during run: …" is also the prefix when the close answered a 3xx, a 429 or a non-schema body, where nothing showed a different build. Consider "build changed during run" only when a valid stamp differs, and "build not re-proven at the close: …" otherwise. Both stay WRONG BUILD, exit 1.
- **S-2.** `report.ts:74-75`: when the verdict is WRONG BUILD at the close, "SHA tested" still prints the opening commit. Consider "none (build changed during run)" in that case, so a pasted report cannot be misread.
- **S-3.** `smoke.test.ts:507-508`: the Cookie/Authorization source regex needs quoted keys, so an unquoted `Cookie:` key would pass it. The runtime `toEqual` on the header set already covers this, so it is optional: drop the quotes from the pattern.
- **S-4.** No test covers a body read that times out (the fake's `text()` resolves at once). Optional: a fake whose `text()` honours the signal, which pins "the timeout bounds the body read too".

#### Dev Responses (2026-12-06)

| Item | Dev response |
|---|---|
| C-1 | ✅ Fixed by Dev: `extractSpecifiers` in `smoke.test.ts` now collects `from '…'`/`from "…"`, side-effect `import '…'`, and `import(…)`/`require(…)` (literal, template literal, or flagged `<non-literal>`) through one allow-list; a new `extractSpecifiers: the guard can fail (C-1)` block feeds it double-quoted, side-effect, dynamic, template-literal dynamic, require, re-export and non-literal samples. Against the old extractor 7 of its 8 cases go red (only the single-quoted re-export passes); with the new one all pass. A sanity case also pins the exact set of specifiers found in the modules, so "nothing disallowed" cannot mean "nothing scanned" |
| C-2 | ✅ Fixed by Dev: the live-run evidence now reads `Base URL   https://<staging-origin>`; run ids and SHAs kept. No added file contains the hostname |
| C-3 | ✅ Fixed by Dev: ticked in the requirement's Approval and in the copy above, noted "answered by an anonymous probe, 2026-12-06; SA accepts the probe in place of reading the settings" |
| N-1 | ✅ Done: one-line "SA correction (code review, 2026-12-06)" added under R10-SA15 in the requirement (the verbatim copy above is left as SA wrote it) |
| N-2 | Noted: "PR #TBD" ×2 left for RM |
| N-3 | Noted, no action |
| S-1 | ✅ Done: `smoke.ts` adds `CloseFailure` (`changed` / `not-reproven`) and `CLOSE_FAILURE_TEXT`. "build changed during run" only when a valid stamp with a commit names another commit or environment; a 3xx, 429, bad body or null commit reads "build not re-proven at the close". Both WRONG BUILD, exit 1; transport failure at the close stays RED. Tests cover commit change, environment change, 3xx, 429, bad body, null commit |
| S-2 | ✅ Done: `report.ts` `shaTested` prints `none (build changed during run)` or `none (build not re-proven at the close)` when the close gave WRONG BUILD; tested in both paths. README row 11 updated to match |
| S-3, S-4 | Skipped, as instructed |

Re-verification after the fixes: `npx jest scripts/release-smoke` 3 suites, 131 tests, all pass; `npx eslint --max-warnings 0 scripts/release-smoke` clean; filtered `tsc` rerun (8 GB heap) completed with no OOM and no `TS2688`, 0 errors in `scripts/release-smoke`, total 1808 — the same total as the run the probe proved, so the semantic pass covered the files.

### Code Approved for QA: Yes, once C-1 to C-3 are done (no SA re-review needed; QA confirms C-1)

## QA Testing Report

### QA Testing Report (2026-12-06)

**QA — 2026-12-06**
**Verdict:** ✅ **PASS WITH NOTES.** No bugs. Every SM-1 acceptance criterion that can be tested before release step 7 passes, live on Staging where the brief allows it and in unit tests where it calls for mocks. Four edge cases below; none blocks commit.
**Test mode:** full
**Strategy used:** A (Jest unit, rerun) + C (the CLI itself, run live against Staging, read-only) + source review. A scratchpad `--require` preload wrapped `globalThis.fetch` during the live runs to count requests and record method, redirect mode, body and header names at runtime. No repo file was changed for this.
**Focus:** security (read-only, no leakage), api (verdicts and exit codes)
**Skipped:** Production (forbidden in this pass; AC-11 is release step 7). Linux run (only Windows was available).
**Input source:** prompt keywords (QA brief)

**Target:** Staging only, `https://<staging-origin>` (hostname redacted). Its stamp at test time was `environment staging, commit 8c52a11, built 2026-12-06T09:30:49.540Z` (`8c52a11c` is the merge of #746). That is newer than Dev's `da535b5` evidence, so Dev's SHA served as the "wrong SHA" here.

#### Test Coverage

| Acceptance criterion | Tested? | Result | Notes |
|---|---|---|---|
| AC-1 Staging, current SHA, `--expect-env=staging` → GREEN, exit 0, names the SHA | ✅ live | Pass | Run `smoke-d0762564`: GREEN, exit 0, `SHA tested 8c52a11`, 10 requests, ~5 s (NFR < 30 s) |
| AC-2 wrong `--expect-sha` → WRONG BUILD, exit 1, only the version request | ✅ live + spy | Pass | Run `smoke-ec5493e9`: spy counted **exactly 1** GET (`/api/version`) |
| AC-3 `--expect-env=production` against Staging → WRONG BUILD | ✅ live + spy | Pass | Run `smoke-baaf4133`: "expected environment production, got staging", exit 1, 1 request |
| AC-3a no `--expect-env` → exit 2 | ✅ live + spy | Pass | Usage, exit 2, spy saw 0 requests |
| AC-4 protected route 200 → RED + "possible data exposure"; 401 with HTML → RED | ✅ unit | Pass | `smoke.test.ts` "AC-4" ×2. Live: all four routes answer 401 `application/json` on Staging |
| AC-4a any 3xx fails | ✅ unit | Pass | `smoke.test.ts` "AC-4a" + `checks.test.ts`; source: all four judges fail 3xx, and `judgeRefusal` tests 200 first |
| AC-5 mocked 503 from health → RED | ✅ unit | Pass | `smoke.test.ts` "AC-5" (the other checks still run) |
| AC-6 no P-4 → SKIPPED, GREEN possible | ✅ live + unit | Pass | Row 06 SKIPPED on the GREEN run |
| AC-7 no args / malformed URL / bad `--booking-path` → exit 2, usage, nothing sent | ✅ live + spy | Pass | No args, `not-a-url`, URL with credentials, `--booking-path=/go/…`, `SMOKE_BOOKING_PATH=/book/manage/…`: all exit 2 with 0 requests. The rejected value never appears in the output (checked with unique probe strings) |
| (brief) `--json` rejected | ✅ live | Pass | "Unknown option --json.", exit 2 |
| (brief) unreachable `https://example.invalid` → exit 2 | ✅ live | Pass | "no connection (DNS, TLS or connection refused): target unreachable", verdict none, exit 2 |
| (brief) unknown but well-formed P-4 → P-4 FAIL | ✅ live + spy | Pass | Run `smoke-431f0251`: row 06 FAIL at status 200 ("marker not found"), verdict RED, exit 1, 11 GETs, code not printed. A curl confirmed the page's title is `Book an Appointment`, as R10-SA2 says. **Needs `MSYS_NO_PATHCONV=1` in Git Bash, see E-1** |
| AC-8 import allow-list; GET only, no body; no Cookie/Authorization; no `.env.local` | ✅ source + runtime | Pass | Spy on all 11 live calls: `GET`, `redirect=manual`, `body=none`, headers exactly `[accept-language, user-agent, x-correlation-id]`, UA `AgentsPilot-Release-Smoke/1`, cid `smoke-<run>-NN` with fixed check numbers. Runtime app import: only `lib/validation/app-version-schema.ts`, whose own imports are `zod` plus one `import type`. The only env read is `SMOKE_BOOKING_PATH` in `run.ts` |
| C-1 the guard catches every import form and can fail | ✅ probe | Pass | See below. One contrived miss, E-2 |
| AC-9 no body, cookie, header or env value in any report line | ✅ unit + source | Pass | SENTINEL test across all four verdict states. Source: reasons are built from constants, status codes and the three stamp fields only; P-4 prints as `(--booking-path)`. The bypass-secret part is not applicable (R10-SA9 not built, U-1) |
| AC-10 Jest collects only the 3 declared tests | ✅ | Pass | `npx jest --listTests` and `--config jest.gate.config.js --listTests` each list exactly `args.test.ts`, `checks.test.ts` and `smoke.test.ts`, and no module |
| AC-11 Production run GREEN, logs show only GETs, no audit rows | ⚠️ | Not testable now | Release step 7. Production was off-limits for this pass |

#### C-1 confirmation

I lifted `ALLOWED_IMPORTS`, `isAllowedImport` and `extractSpecifiers` byte-for-byte from `smoke.test.ts` and transpiled them with esbuild. I then ran them over in-memory copies of `checks.ts` and `run.ts` with one forbidden import injected, in LF and in CRLF. The tracked files were not modified.
- Baseline (the real modules): 0 disallowed specifiers.
- **Caught (24/24 per file):** double-quoted `from`; side-effect `import '…'` and `import "…"`; dynamic `import('…')`; `import ( "…" )` with spaces (caught twice, which is fail-safe); `require('fs')`; non-literal `import(n)`; double-quoted `export * from`; `import type … from "…"`; a parent-relative `'../../lib/…'`; a multi-line `import {…} from\n '…'`.
- **Missed:** a side-effect import placed after another statement on the same line (`const a = 1; import '…';`). See E-2.
- The suite's own `extractSpecifiers: the guard can fail (C-1)` block (8 cases) passes. The "finds the modules" sanity case pins the exact specifier set, so an empty result cannot mean that nothing was scanned.

#### Issues Found

##### Bugs (must fix before commit)

None.

##### Performance Issues

None. A GREEN run takes about 5 s for 10 sequential GETs.

##### Edge Cases (nice to fix)

1. **E-1. In Git Bash on Windows, P-4 cannot run without `MSYS_NO_PATHCONV=1`.** Severity: Medium (usability; fails closed, nothing is sent). Files: `scripts/release-smoke/README.md`, and the SM-2 procedure.
   - Steps: in Git Bash, run `npm run release:smoke -- … --booking-path=/c/<code>/book`, or set `SMOKE_BOOKING_PATH=/c/<code>/book`.
   - Expected: P-4 runs.
   - Actual: MSYS rewrites `/c/<code>/book` to `C:/<code>/book` in both the flag and the env var before node sees it. The smoke then says "--booking-path must look like /c/<code>/book" and exits 2, which misleads, because the operator *did* type that shape. Verified with `node -e` echoing argv and the env.
   - This hits the QA agent, which runs in Git Bash. PowerShell, cmd and Linux are not affected.
   - Fix options (no code change needed): a README line ("in Git Bash on Windows, prefix with `MSYS_NO_PATHCONV=1`"), and the SM-2 procedure sets it. Optional, and SA's call: when the value matches `^[A-Za-z]:/` the error message could name the cause.
2. **E-2. The import guard misses a side-effect import that follows another statement on the same line** (`…; import '@/lib/x';`). Severity: Low. File: `__tests__/smoke.test.ts`, the `extractSpecifiers` side-effect regex (anchored `^\s*import`). This is valid syntax but contrived, and code review would see it. Optional: anchor on `(?:^|[;{}])\s*import\s*(['"])` and add it to the guard-of-the-guard table.
3. **E-3. The guard scans only top-level `*.ts` files** in `scripts/release-smoke/`. Severity: Low. "finds the modules" pins the `.ts` list, so a new `.ts` file fails it. A new `.js`, `.mjs` or `.tsx` file, or a subdirectory, would not be scanned. Optional: widen the file filter, or assert the directory holds only the expected entries.
4. **E-4. Cosmetic: the P-4 failure reason ends in an invisible trailing space** (`marker not found: <title>Book with `), because the marker itself ends in a space. Severity: Low. File: `checks.ts` `judgePage`. Optional: quote the marker in the reason.

Carried over, not QA findings: N-2 ("PR #TBD" ×2 in DEVELOPMENT_LIFECYCLE.md) is still for RM. S-3 and S-4 were skipped as instructed, so no test covers a body read that times out. The source does bound it: the one `AbortSignal.timeout` signal is passed to `fetch`, and `text()` errors map to a transport outcome.

#### Hygiene

| Check | Result |
|---|---|
| `npx eslint --max-warnings 0 scripts/release-smoke` | exit 0, clean |
| `console.*` in `scripts/release-smoke/**/*.ts` | none (the only output sink is `process.stdout.write` in `run.ts`) |
| `package.json` diff | `1 0`: one added line, `"release:smoke": "tsx scripts/release-smoke/run.ts"`, with no `--env-file` |
| `docs/DEVELOPMENT_LIFECYCLE.md` | `2 1` (R10 row and one Change History row). Still CRLF: 358 CR for 358 lines, no mixed endings |
| Hostname, personal path, project ref, email or secret in the new or changed files | none. `vercel.app` appears only in SA's C-2 instruction text, not as a host. The test fixtures use `smoke-target.example.com`. The DEVELOPMENT_LIFECYCLE.md diff lines have no hits |

#### Typecheck (rerun by QA)

`NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p tsconfig.json`:
- The run completed with no OOM and no V8 trace.
- 1808 diagnostics in total, the same as Dev's count. **0 are in `scripts/release-smoke`.**
- 1374 are semantic TS2xxx, so the semantic pass ran. There are 2 TS1xxx and no TS2688; all of them are pre-existing and elsewhere.

#### Test Outputs / Logs

Unit tests:

```text
npx jest scripts/release-smoke
PASS scripts/release-smoke/__tests__/args.test.ts
PASS scripts/release-smoke/__tests__/checks.test.ts
PASS scripts/release-smoke/__tests__/smoke.test.ts
Test Suites: 3 passed, 3 total
Tests:       131 passed, 131 total
```

Live, correct SHA (AC-1, AC-6):

```text
Base URL   https://<staging-origin>
Run id     smoke-d0762564  (x-correlation-id smoke-d0762564-NN)
Expected   staging, commit 8c52a11 (from 8c52a11c26c238fdd6b37694200714ad2664af0a)
Stamp      environment staging, commit 8c52a11, built 2026-12-06T09:30:49.540Z
Started    2026-12-06T09:50:32.547Z
Finished   2026-12-06T09:50:37.486Z

#   Check                     Target                        Result   Status  Time
01  Version stamp (open)      /api/version                  PASS     200     1645 ms
02  Health                    /api/health                   PASS     200     739 ms
03  P-1 page                  /                             PASS     200     523 ms
04  P-2 page                  /book                         PASS     200     425 ms
05  P-3 page                  /invite                       PASS     200     253 ms
06  P-4 booking page          (--booking-path)              SKIPPED  -       -
07  A-1 refuses anonymous     /api/admin/users              PASS     401     304 ms
08  A-2 refuses anonymous     /api/crm/contacts             PASS     401     365 ms
09  A-3 refuses anonymous     /api/business-os/preferences  PASS     401     221 ms
10  A-4 refuses anonymous     /api/user/profile             PASS     401     227 ms
11  Version stamp (close)     /api/version                  PASS     200     225 ms

SHA tested 8c52a11
Verdict: GREEN (exit 0)
```

Live, wrong SHA (AC-2):

```text
[spy #1] GET <host>/api/version redirect=manual body=none headers=[accept-language,user-agent,x-correlation-id] ua=AgentsPilot-Release-Smoke/1 cid=smoke-ec5493e9-01
Expected   staging, commit da535b5 (from da535b53fda9b191d0b96acd740b203aace26cf3)
Stamp      environment staging, commit 8c52a11, built 2026-12-06T09:30:49.540Z
01  Version stamp (open)      /api/version                  FAIL     200     1279 ms
      -> expected commit da535b5, got 8c52a11
SHA tested none (build not proven)
Verdict: WRONG BUILD (exit 1)
[spy] total requests: 1
```

Live, `--expect-env=production` (AC-3):

```text
Expected   production, commit 8c52a11 (from 8c52a11c26c238fdd6b37694200714ad2664af0a)
Stamp      environment staging, commit 8c52a11, built 2026-12-06T09:30:49.540Z
01  Version stamp (open)      /api/version                  FAIL     200     1379 ms
      -> expected environment production, got staging
SHA tested none (build not proven)
Verdict: WRONG BUILD (exit 1)
[spy] total requests: 1
```

Argument rejections (AC-3a, AC-7): every case below exits 2 and the spy saw no request.

```text
(no --expect-env)                     release-smoke: --expect-env is required (staging or production).   + usage, EXIT=2
--json                                release-smoke: Unknown option --json.                               EXIT=2
(no arguments)                        release-smoke: --base-url is required.                              EXIT=2
--base-url=not-a-url                  release-smoke: --base-url is not a valid URL.                       EXIT=2
--base-url=https://<user>:<pw>@<host> release-smoke: --base-url must not contain credentials.            EXIT=2  (user/pw not echoed)
--booking-path=/go/<probe>            release-smoke: --booking-path must look like /c/<code>/book.        EXIT=2  (probe not echoed)
SMOKE_BOOKING_PATH=/book/manage/<p>   release-smoke: --booking-path must look like /c/<code>/book.        EXIT=2  (probe not echoed)
```

Unreachable host:

```text
Base URL   https://example.invalid
Stamp      not read
01  Version stamp (open)      /api/version                  FAIL     -       583 ms
      -> no connection (DNS, TLS or connection refused): target unreachable
SHA tested none (build not proven)
Verdict: none - target unreachable (exit 2)
```

Live, well-formed but unknown P-4 (`MSYS_NO_PATHCONV=1 … --booking-path=/c/zzzz-unknown/book`):

```text
[spy #1..#11] GET <host>{/api/version,/api/health,/,/book,/invite,/c/zzzz-unknown/book,/api/admin/users,/api/crm/contacts,/api/business-os/preferences,/api/user/profile,/api/version}
              each: redirect=manual body=none headers=[accept-language,user-agent,x-correlation-id] cid=smoke-431f0251-01..11
06  P-4 booking page          (--booking-path)              FAIL     200     583 ms
      -> marker not found: <title>Book with 
(all other rows PASS)
SHA tested 8c52a11
Verdict: RED (exit 1)
[spy] total requests: 11
```

#### What QA could not cover

- **AC-11 (Production):** release step 7. Production was off-limits in this pass. That includes the Vercel request-log check (only smoke-UA GETs) and the admin audit-view check for new rows.
- **Vercel request logs for the Staging runs:** not read. The runtime spy shows what the client *sent*, which covers the read-only claim on our side. To find the runs in the logs, the run ids are `smoke-d0762564`, `-ec5493e9`, `-baaf4133`, `-59613a39` (example.invalid, never reached Staging) and `-431f0251`.
- **P-4 PASS against a real Staging business:** no Staging business code was supplied. PASS is covered only by the unit test "P-4 runs and passes when a booking path is given".
- **R10-SA9 / AC-9 bypass-secret part:** not built (U-1), so there is nothing to test.
- **A body-read timeout:** no test (S-4 skipped). Covered by source reading only.
- **Linux:** not run. Only Windows (Git Bash) was used, which is where E-1 came from.

#### Final Status

- [x] All acceptance criteria that can be tested before release step 7 pass. No bug is open, so this is ready for commit. E-1 (a README line, or the SM-2 procedure) is recommended before the QA agent first uses P-4 on Windows.
- [ ] Issues found that Dev must address before commit: none.

## Commit Info

| Field | Value |
|---|---|
| Branch | `fix/r10-release-smoke` (rebased onto `main` `323a30d3`, no conflicts) |
| Commit | `35f6b1ac` feat(scripts): release smoke test for Staging and Production (R10 SM-1) |
| PR | [#748](https://github.com/AgentsPilot/neuronforge/pull/748), not on auto-merge: not to merge until Barak has seen it |
| Tests after rebase | `npx jest scripts/release-smoke`: 3 suites, 131 passed |

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-06 | Created | Dev workplan for SM-1 from the SA-approved requirement |
| 2026-12-06 | SA code review | Approved with changes: C-1 (widen the import allow-list guard), C-2 (redact the Staging hostname), C-3 (tick U-1); N-1 corrects R10-SA15 (Jest is transpile-only); Dev choices 1–7 approved |
| 2026-12-06 | QA | PASS WITH NOTES: 131/131 unit tests; live Staging runs (GREEN, WRONG BUILD ×2, the exit-2 cases, unknown P-4 RED) with a runtime fetch spy; C-1 confirmed; no bugs; E-1 (Git Bash rewrites `/c/…` booking paths, so use `MSYS_NO_PATHCONV=1`) to E-4 low/edge |
| 2026-12-06 | RM | Committed `35f6b1ac`, opened PR #748 (no auto-merge); `PR #TBD` replaced with `PR #748` in DEVELOPMENT_LIFECYCLE.md (R10 row + Change History) |
