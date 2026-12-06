# Workplan: R7 — Readiness health endpoint (`/api/health`)

> **Last Updated**: 2026-12-06

## Overview

[DEVELOPMENT_LIFECYCLE.md](/docs/DEVELOPMENT_LIFECYCLE.md) preparation **R7**: *"Health endpoint (`/api/health`: app up, database reachable) — none exists | PROD-4 | Feeds S8.3"*. Its consumer is **R8**, an external uptime monitor on `/api/health` that alerts on any non-2xx answer. So the route's whole contract is its **status code**: 200 when the app serves and the database answers, 503 when the database does not.

`/api/system/health` stays as it is: a static **liveness** probe (no DB). `/api/health` is the new **readiness** probe.

**Developer:** Dev
**Requirement:** DEVELOPMENT_LIFECYCLE.md §13, row R7 (no separate requirement MD; the SA rulings below are the approved scope)
**Branch:** `fix/r7-health-endpoint` (off `main` a570e63f)
**Date:** 2026-12-06
**Status:** Code Complete

---

## SA Requirement Review (2026-12-06)

Approved scope, pasted verbatim:

1. R7-SA1 Path: new readiness route at `/api/health`. `/api/system/health` and its test stay untouched (comments included) as the liveness probe.
2. R7-SA2 DB check: new `SystemHealthRepository` with one method `pingDatabase(signal: AbortSignal): Promise<RepositoryResult<true>>`. Query: `from('ais_system_config').select('config_key', { head: true }).limit(1).abortSignal(signal)`, no count. Returns `{ data: true, error: null }` on success, `{ data: null, error }` otherwise, never throws. Uses `supabaseServer` injected via constructor; singleton export; exported from `lib/repositories/index.ts`. Header comment records why rule 4 doesn't apply (no tenant rows read, HEAD returns nothing, no caller input reaches the query), following the `RateLimitRepository` precedent. — Main session already verified read-only: `public.ais_system_config` with column `config_key` exists on both staging and production (RLS on; service role bypasses it). Record that in the workplan without project refs.
3. R7-SA3 Rejected: anon key (would "pass" by a permission error), a new `health_ping()` RPC (migration for no gain), `count: 'exact'`.
4. R7-SA4 Deadline: run the ping through `underDeadline` (`lib/admin/readUnderDeadline.ts`) with `deadlineMs: 3000` as a named constant (e.g. `HEALTH_DB_DEADLINE_MS`). Route owns the deadline; the abort signal is passed down. No hand-rolled `Promise.race`.
5. R7-SA5 Responses: healthy → 200 `{ success: true, data: { status: 'ok', database: 'ok' } }`. DB error or deadline → 503 `{ success: false, error: 'Database unreachable' }` — fixed string, no `details` even in development, no hint of timeout vs error. Never in either body: timestamp, latency, error text/code, env names, version. `Cache-Control: no-store` on both; `export const dynamic = 'force-dynamic'`; `export const runtime = 'nodejs'`.
6. R7-SA6 Input: read no query or body; comment saying so (like `app/api/version/route.ts`). No strict empty Zod schema (cache-busting params must not 400). Export only GET (Next derives HEAD).
7. R7-SA7 Abuse: no rate limiter. Module-level cache of the last DB verdict for ~10 s (`HEALTH_CACHE_TTL_MS`), caching both ok and unreachable, with single-flight (concurrent requests share one in-flight ping). No change to middleware, vercel.json, next.config.js or firewall.
8. R7-SA8 Public with no secret, on the `/api/version` Q4 precedent; the route header says so.
9. R7-SA9 Logging: `createLogger({ module: 'HealthAPI' })`. Log only when a real ping fails (never on a cache hit): `logger.error({ err, reason: 'timeout' | 'error', correlationId }, 'Health check: database unreachable')`. Success logs nothing (debug at most). correlationId from `x-correlation-id` header, else `crypto.randomUUID()`. No audit entry.
10. R7-SA10 Tests (no network): `app/api/health/__tests__/route.test.ts` — mock the repository module and stub `@/lib/supabaseServer`; isolate the module cache with `jest.isolateModules`/`resetModules` (no test-only export). Cases: healthy 200 + exact body keys; repo error → 503 and raw JSON has none of `details`, the error message, `env`, `timeout`; deadline: ping never settles, fake timers advance 3000 ms → 503; cache: two calls within TTL ping once, after TTL pings again; `dynamic === 'force-dynamic'` and `no-store`. `lib/repositories/__tests__/SystemHealthRepository.test.ts` with an injected client mock: success → `{ data: true }`; PostgREST error → `{ data: null, error }`; thrown/aborted fetch → `{ data: null, error }` without throwing; signal passed to `.abortSignal`.
11. R7-SA11 No new pattern beyond the short in-process cache + single-flight, approved here; explain it in the route header.
12. R7-SA12 Same PR: fix the R7 row in `docs/DEVELOPMENT_LIFECYCLE.md` — remove "none exists", add "readiness at `/api/health`; liveness remains at `/api/system/health`", mark done "(PR #TBD)" in the R19 style (RM fills the number), and add a Change History row. Bump Last Updated. That file is CRLF in the worktree: edit it with a small node script (read, replace, write to a temp file, rename) that preserves CRLF — never truncate-then-write. LF files are fine with the Edit tool.

**Schema check (R7-SA2):** the main session verified read-only that `public.ais_system_config` with column `config_key` exists on both Staging and Production, with RLS on; the service role bypasses it.

---

## Analysis Summary

| Touches | Detail |
|---|---|
| API route | New `GET /api/health` — public, no input, no auth, no audit |
| Repository | New `SystemHealthRepository.pingDatabase(signal)` — one HEAD select, service role |
| DB table | `public.ais_system_config` (read, HEAD only — no row leaves the database) |
| Shared helper | `underDeadline` from `lib/admin/readUnderDeadline.ts` (reused, unchanged) |
| Docs | `docs/DEVELOPMENT_LIFECYCLE.md` R7 row + Change History |
| Not touched | `app/api/system/health/**`, `middleware.ts`, `vercel.json`, `next.config.js` |

No new table, bucket or column, so no data-export classification is owed. No `console.*` in any touched file (`lib/repositories/index.ts` has none).

## Implementation Approach

- **Repository.** Class with an optional injected `SupabaseClient` (default `supabaseServer`), a singleton, exported from the barrel. PostgREST does not throw for a failed request — it returns a plain `{ message, code, … }` object, and a failed or aborted fetch is folded into the same shape. The method converts that object into an `Error` (so `underDeadline` gets the `RepoResult` shape it expects) and also catches anything thrown. It logs at `debug` only: the route owns the one error log (R7-SA9), so a failure is not logged twice.
- **Route.** `GET` reads only the `x-correlation-id` header. It asks a module-level `databaseVerdict()` for `'ok' | 'unreachable'`:
  1. a cached verdict younger than `HEALTH_CACHE_TTL_MS` (10 s) is returned as is, with no log;
  2. else, if a ping is in flight, its promise is shared (single-flight);
  3. else one ping runs through `underDeadline(..., HEALTH_DB_DEADLINE_MS = 3000)`. A failure is logged once with `reason: 'timeout'` (a `ReadDeadlineError`) or `'error'`, and the verdict — ok or unreachable — is cached.
- **Responses** are two constant bodies, so nothing variable (error text, timing, env) can ever reach a caller. Both carry `Cache-Control: no-store`.
- **Why the cache (R7-SA11).** The route is public and unauthenticated, so without it every request is one service-role query. Ten seconds is far below any monitor's interval, so R8 still sees a fresh answer; a burst costs at most one query per 10 s per instance. Caching the unreachable verdict too means an outage does not turn every probe into a 3 s wait against a struggling database.

## Files to Create / Modify

| File | Action | Reason |
|------|--------|--------|
| `lib/repositories/SystemHealthRepository.ts` | create | R7-SA2 — the DB ping |
| `lib/repositories/__tests__/SystemHealthRepository.test.ts` | create | R7-SA10 repository cases |
| `lib/repositories/index.ts` | modify | Barrel export (CRLF — edited by node script) |
| `app/api/health/route.ts` | create | R7-SA1, SA4–SA9, SA11 |
| `app/api/health/__tests__/route.test.ts` | create | R7-SA10 route cases |
| `docs/DEVELOPMENT_LIFECYCLE.md` | modify | R7-SA12 (CRLF — edited by node script) |
| `docs/workplans/r7-health-endpoint-workplan.md` | create | This workplan |

## Task List

- ✅ Step 1: Write this workplan
- ✅ Step 2: `SystemHealthRepository` + barrel export
- ✅ Step 3: Repository unit tests
- ✅ Step 4: `app/api/health/route.ts`
- ✅ Step 5: Route tests (healthy, error, deadline, cache, config)
- ✅ Step 6: `DEVELOPMENT_LIFECYCLE.md` R7 row + Change History + Last Updated (CRLF preserved)
- ✅ Step 7: Run the named Jest suites; typecheck the touched files; confirm `git status`

## Dev Notes

| # | Note |
|---|---|
| D-1 | `HEALTH_DB_DEADLINE_MS` and `HEALTH_CACHE_TTL_MS` are module-local, not exported: a `route.ts` may export only the fields Next.js knows, and any other export fails Next's route-type check at build. The tests use the literal values (3000, 10 000). |
| D-2 | PostgREST returns a failed request, including a failed or aborted fetch, as a plain `{ message, code, … }` object, not an `Error`. The repository turns it into an `Error` so `underDeadline` and the route get the standard `{ data, error }` shape. |
| D-3 | The repository logs failures at `debug` only; the route owns the single `error` log (R7-SA9), so one outage is not logged twice. |
| D-4 | The DEVELOPMENT_LIFECYCLE.md header already read `Last Updated: 2026-12-06` (R3 Part 1, same day), so that line shows no diff. |
| D-5 | No `console.*` in any touched file; no new table, bucket or column, so no data-export classification is owed. |

### Verification (Dev, 2026-12-06)

| Check | Result |
|---|---|
| `npx jest app/api/health lib/repositories/__tests__/SystemHealthRepository.test.ts app/api/system/health lib/admin/__tests__/admin-authz-surface.guard.test.ts` | ✅ 4 suites, 146 tests passed (144 before H-9 and H-10 were added for SA C-2/C-3; QA N-1) |
| `npx tsc --noEmit -p tsconfig.json` (8 GB heap), filtered to the touched files | ✅ 0 errors in touched files; the run completed (pre-existing errors elsewhere reported, no OOM) |
| `npx eslint` on the four new `.ts` files | ✅ clean |

## SA Review Notes

### SA Code Review (2026-12-06)

**Reviewed by SA — 2026-12-06**
**Status:** APPROVED WITH CHANGES. Items C-1 to C-3 are small. SA re-checks only their diff, not the whole change. After that, the change goes to QA.

**Rulings on the Dev notes**

| # | Ruling |
|---|---|
| D-1 | **Accepted.** Next's generated route-type check rejects any route export it does not know, so the two constants stay module-local. Literals in the tests are fine because the tests pin the boundaries exactly (H-4 at 2999/3000 ms, H-5 at 9999/10 000 ms), so changing a constant turns a test red. A sibling constants module would be over-engineering for two numbers. |
| D-2 | **Accepted.** `underDeadline` and `RepoResult` expect `Error \| null`, and a plain PostgREST object would also log poorly. See O-1 for keeping the `code`. |
| D-3 | **Accepted.** It matches R7-SA9: one outage, one `error` line, written by the route that owns the correlationId. |
| D-4 | **Accepted.** Verified: line 3 already reads `2026-12-06`. |
| D-5 | **Accepted.** No `console.*` in the route, the repository or the barrel, and no new table, bucket or column, so no data-export classification is owed. |
| R7 row "Feeds S8.3 — ✅ Done (PR #TBD)" | **Not accepted as written.** R7-SA12 asked for R19's style, `✅ Done — PR #698, 2026-11-27`. See C-1. |

**Checks done**

| Check | Result |
|---|---|
| Failed ping leaves no stuck in-flight promise | ✅ `pingOnce` never rejects (try/catch around a non-throwing `underDeadline`), and `.finally` clears `inFlight` whether it resolves or rejects. H-6 pins this for the error path: after the TTL, a second real ping runs. |
| TTL measured from the verdict | ✅ `expiresAt = Date.now() + TTL` is computed in the `.then` after the ping settles, not when the request arrives. No test pins it (C-2). |
| A ping that settles after the deadline cannot overwrite a newer verdict | ✅ By construction. `underDeadline` resolves at the deadline with `ReadDeadlineError` and swallows the late `work` settlement (`work.catch`). The repository's late result never reaches `pingOnce`, so the only cache write is the timeout verdict. The `.finally` clear cannot race a newer ping either, because the cache is fresh by then. No test pins it (C-3). |
| Body leaks | ✅ Both bodies are constants and the only header added is `no-store`. H-3 runs with `NODE_ENV=development` and asserts the raw JSON holds no `details`, error text, `env` or `timeout`. |
| R7-SA2 query | ✅ `from('ais_system_config').select('config_key', { head: true }).limit(1).abortSignal(signal)`: no count, injected client, singleton, exported from the barrel, header records why rule 4 does not apply. |
| R7-SA4/5/6/8/9/11 | ✅ `underDeadline` with a 3000 ms constant and the signal passed down. 200/503 bodies match the ruling. `force-dynamic` + `nodejs`. No input read, GET only. Public-on-purpose header. `createLogger({ module: 'HealthAPI' })` logs once per real failure with `reason` + `correlationId`. No audit. |
| Middleware / config | ✅ `middleware.ts` already passes `/api/*` through. No change to middleware, `vercel.json` or `next.config.js`. |
| Tests can fail, no network | ✅ The route test mocks the repository module and stubs `@/lib/supabaseServer`. The repository test injects the client. Neither imports the barrel. Every SA10 case is present, with H-2 (query params) and H-7 (single-flight) added. |
| Tracked text | ✅ No personal path, project ref, key prefix or secret location in the new files or the two diffs. |
| CRLF | ✅ `git diff --numstat`: `DEVELOPMENT_LIFECYCLE.md` +2/−1, `lib/repositories/index.ts` +2/−0. Every line keeps its CR. The barrel still has no final newline, as at HEAD. |
| Jest (SA rerun) | ✅ `npx jest app/api/health lib/repositories/__tests__/SystemHealthRepository.test.ts app/api/system/health lib/admin/__tests__/admin-authz-surface.guard.test.ts`: 4 suites, 144 tests passed. |
| ESLint on the new files | ✅ clean |

**Code Review Comments**

1. **C-1** `docs/DEVELOPMENT_LIFECYCLE.md` R7 row, last cell: write it in R19's style, e.g. `✅ Done — PR #TBD, 2026-12-06 (feeds **S8.3**)`. The status leads, then the PR and the date. RM replaces `#TBD`. Edit it with the CRLF-preserving node script again. Priority: Low (required by R7-SA12).
   ✅ Fixed by Dev: the cell now reads exactly `✅ Done — PR #TBD, 2026-12-06 (feeds **S8.3**)`, written by the CRLF-preserving node script.
2. **C-2** `app/api/health/__tests__/route.test.ts`: add a test that pins the TTL to the verdict time. The ping resolves only after 2000 ms of fake time. A request at 2000 + 9999 ms must be a cache hit (one ping), and at 2000 + 10 000 ms it must ping again. If `expiresAt` were ever computed from the request time, this test would turn red. Priority: Medium.
   ✅ Fixed by Dev: added H-9. Checked that it can fail: with `expiresAt` computed from the request time, H-9 went red ("Expected number of calls: 1, Received: 2"). The route was then restored and compared byte for byte.
3. **C-3** `app/api/health/__tests__/route.test.ts`: add a test that a ping settling after the deadline is ignored. The ping holds its resolver, the deadline passes (503), and the ping then resolves `{ data: true }`. The next request inside the TTL must still be 503, with one ping in total. This guards the property against a future refactor that moves the cache write into the repository callback. Priority: Medium.
   ✅ Fixed by Dev: added H-10, which also asserts there is one error log. Checked that it can fail: with the cache write moved into the repository callback, H-10 went red ("Expected: 503, Received: 200"). The route was then restored and compared byte for byte.

**Optimisation Suggestions** (not blocking)

- **O-1** `SystemHealthRepository.toError`: keep the PostgREST `code` on the converted Error (e.g. as a `code` property). The route's one error log can then tell `42P01` from `PGRST301` from an abort. The value goes only to the server log, never to the body.
  ✅ Done by Dev: the converted Error now carries `code` (the exported type is `DatabasePingError`). The repository test asserts `code === '42P01'`. The route bodies are unchanged constants.
- **O-2** `route.ts` `.finally`: clearing only `if (inFlight === thisPing)` would make the reset independent of the cache order. Today it is safe because the cache is written first.
  ✅ Done by Dev: the promise is held in `thisPing`, and `.finally` clears `inFlight` only when it is still `thisPing`.
- **O-3** `docs/DEVELOPMENT_LIFECYCLE.md` Change History row: "R8's monitor points at it" describes a monitor that does not exist yet. "R8's monitor is to point at it" would be accurate.
  ✅ Done by Dev: the row now reads "R8's monitor is to point at it" (same CRLF node script as C-1).

### Code Approved for QA: Yes, once C-1 to C-3 are in and pass (SA re-checks that diff only)

**SA re-check (2026-12-06): APPROVED.**

- **C-1:** done. The R7 row follows R19's style. `DEVELOPMENT_LIFECYCLE.md` is still CRLF in the worktree (`git ls-files --eol`: `i/lf w/crlf`), and the diff is still +2/−1.
- **C-2 and C-3:** done. H-9 fails if the cache time is counted from the request. H-10 checks the late ping, the 503 and that exactly one error is logged.
- **O-1 to O-3:** done.
- **Jest (SA rerun):** the 4 suites pass, 146 tests. ESLint is clean.
- **`DatabasePingError`:** it belongs in `SystemHealthRepository.ts`, next to `PostgrestErrorLike`, as the shape of that repository's own errors. The barrel does not need it: `pingDatabase` still returns `RepositoryResult<true>` (the error typed as a plain `Error`), the route imports the repository module directly, and nothing outside the file uses the type.
- **Optional, not blocking:** drop the `export` on `DatabasePingError`, or have the repository test import it in place of its inline `Error & { code?: string }` cast.

Code approved for QA.

## QA Testing Report

### QA Testing Report (2026-12-06)

**QA — 2026-12-06**
**Verdict:** PASS WITH NOTES. No bugs. The notes below are Low or informational and none blocks the commit.
**Test mode:** full
**Strategy used:** A (Jest: the two new suites, plus the repository and route-surface guards) and C (a throwaway in-memory harness outside the repo that loads the route with a real `NextRequest` and the real `underDeadline`). Part A of the harness mocked the repository. Part B used the real `SystemHealthRepository` over a fake `supabaseServer` client.
**Focus:** api, security, performance (cache and single-flight)
**Skipped:** `next build` (see "Not covered"). Browser check: not applicable, since there is no UI.
**Input source:** prompt keywords from the brief, checked against R7-SA1..12

#### Test Coverage

| Acceptance criterion | Tested? | Result | Notes |
|---|---|---|---|
| R7-SA1: new `/api/health`; `/api/system/health` and its test unchanged | ✅ | Pass | `git diff --stat -- app/api/system` is empty. The liveness suite passes. |
| R7-SA2: one HEAD select, no count, injected client, never throws, barrel export | ✅ | Pass | The harness (Part B) caught the real call: `ais_system_config`, `config_key`, `{ head: true }` with no `count`, `limit(1)`, and the route's signal. A rejected fetch and a PostgREST error both come back as `{ data: null, error }`. The barrel exports the class and the singleton. |
| R7-SA4: 3000 ms deadline through `underDeadline`, with the signal aborted | ✅ | Pass | H-4 checks 2999 and 3000 ms. In the harness, the real repository hung until abort, the signal was aborted at 3000 ms, the answer was 503, and one error was logged with `reason: 'timeout'`. |
| R7-SA5: 200 and 503 bodies, `no-store`, no leaks, `force-dynamic` + `nodejs` | ✅ | Pass | The raw bodies match byte for byte under `NODE_ENV` set to `production`, `development` and `test`: `{"success":true,"data":{"status":"ok","database":"ok"}}` and `{"success":false,"error":"Database unreachable"}`. The 503 body contains none of 18 forbidden strings: details, timestamp, latency, ms, env, version, timeout, deadline, the env names, code, message, abort, ECONN, 42P01, PGRST. The only headers are `cache-control: no-store` and `content-type: application/json`. |
| R7-SA6: no input read; query strings never 400; GET only | ✅ | Pass | These query strings all return 200: `?t=123`, `?t=`, `?__proto__=x&constructor=y`, the malformed `?a=%ZZ`, and a 5000-character query. The module exports exactly `GET`, `dynamic` and `runtime`. |
| R7-SA7: 10 s cache of both verdicts, and single-flight | ✅ | Pass | H-5, H-6, H-9 and H-10 pass. In the harness, 25 concurrent OK calls made one ping. 10 concurrent calls that hit the deadline made one ping and logged one error. A cache hit 5 s after a failure pinged nothing and logged nothing. |
| R7-SA9: one error log per real failure, with `reason` and `correlationId` | ✅ | Pass | An `x-correlation-id` header is used when present. Without it, a 36-character UUID is generated. The PostgREST `code` (`PGRST301`) reaches only the server log, never the body (O-1). |
| R7-SA9/SA10: no failure leaves a stuck in-flight ping | ✅ | Pass | The harness broke the repository contract on purpose: a rejected promise, a synchronous throw, and `{ data: null, error: null }`. Each gave 503 with no exception, and after the TTL the next call pinged again. |
| R7-SA10: test cases present, no network | ✅ | Pass | Every SA10 case is present, plus H-2, H-7, H-9 and H-10. Both suites ran under `tests/jest-no-network.ts`. The only URL is the `NextRequest` constructor's `http://localhost`, and nothing is fetched. |
| R7-SA12: the R7 row and the Change History row | ✅ | Pass | The R7 row reads `✅ Done — PR #TBD, 2026-12-06 (feeds **S8.3**)`. The Change History row was added. |
| `new-api-route` minimums (happy path, 401, 400) | ✅ | Pass (adapted) | The route is public and takes no input, so 401 and 400 cannot occur. R7-SA6/SA8 rule them out, and H-2 pins the "never 400" side. |
| `new-repository` minimum (a unit test for each method) | ✅ | Pass | `pingDatabase` has 5 cases. |

#### Commands and results

| Check | Result |
|---|---|
| `npx jest app/api/health lib/repositories/__tests__/SystemHealthRepository.test.ts app/api/system/health lib/admin/__tests__/admin-authz-surface.guard.test.ts` | ✅ 4 suites, 146 tests passed |
| Repository and route-surface guards: all of `lib/repositories/__tests__/`, `lib/security/__tests__`, `lib/__tests__`, `ownerAuditReads`, `app/api/plugins/__tests__`, the Stripe `pinoLogging` guard, `no-deletion-paths`, `chargeSources`, `noPilotCreditTableReads`, `identitySource` | ✅ 181 of 183 suites, 4130 of 4134 tests. The 4 failures are pre-existing and unrelated. See N-6. |
| In-memory harness (scratch, outside the repo): 22 cases | ✅ 22/22 passed |
| `tsc` on the 5 touched `.ts` files and everything they import (scratch tsconfig, 8 GB heap) | ✅ The run completed normally. It found no errors in touched files and 3 pre-existing errors in `lib/pilot/insight/MemoryManager.ts` and `lib/repositories/CalibrationSessionRepository.ts`, both reached through the barrel. |
| `npx eslint` on the 4 new files and `lib/repositories/index.ts` | ✅ clean (exit 0) |
| `console.*` in the 5 touched `.ts` files | ✅ none |
| `git status` / `git diff --numstat` | ✅ Only the expected files: modified `docs/DEVELOPMENT_LIFECYCLE.md` (+2/−1) and `lib/repositories/index.ts` (+2/−0); untracked `app/api/health/`, this workplan, `SystemHealthRepository.ts` and its test |
| Line endings (byte count with node) | ✅ `DEVELOPMENT_LIFECYCLE.md`: 357 CRLF, 0 bare LF. `lib/repositories/index.ts`: 449 CRLF, 0 bare LF, no final newline (the same as HEAD). The new files are LF. |
| Public-repo scan of the new files, the workplan and the diff | ✅ No personal path, project ref, email, key prefix or secret. The only email-like text in the diff is in unchanged context lines that already existed. |
| Middleware / config reachability | ✅ `middleware.ts` skips its onboarding checks for `/api/*`. `app` is a reserved subdomain prefix, so the subdomain rewrite never applies to `app.agentspilot.ai/api/health`. No change to `vercel.json` or `next.config.js`. |
| Jest gate pick-up | ✅ `jest.gate.config.js` spreads `jest.config.js`, so both new suites run in the PR gate without registration. |

#### Findings

**Bugs:** none.

| # | Severity | Finding |
|---|---|---|
| N-1 | Low (docs) | The Dev "Verification" table still records "4 suites, 144 tests" for the named Jest run, from before H-9 and H-10. The current count is 146, as the SA re-check records. Optional fix: update the number. |
| N-2 | Info | `DatabasePingError` is exported, but nothing outside `SystemHealthRepository.ts` uses it. The SA re-check's optional item is still open: drop the `export`, or use the type in the repository test in place of its inline cast. Not blocking. |
| N-3 | Info (edge) | The route writes `x-correlation-id` into the error log without a length bound, and the caller controls that header. Pino escapes it, it is logged only when a real ping fails (at most once per 10 s per instance), and `middleware.ts` uses the same pattern. No action. |
| N-4 | Info (edge) | The repository cannot return `{ data: null, error: null }`. If it ever did, the route still answers 503 and logs `reason: 'error'`, but `err` would be `undefined`. The harness confirmed this. No action. |
| N-5 | Info | `lib/security/__tests__/publicEndpointsAreThrottled.guard.test.ts` lists only `book/manage`, `public`, `proposal` and `contact`, so it does not cover `/api/health`. That matches R7-SA7, which makes the cache and single-flight the abuse control, not a rate limiter. Nothing to change here. If that guard is ever widened to every public route, `/api/health` will need an `UNGATED` entry that cites R7-SA7. |
| N-6 | Info (pre-existing, not R7) | 4 tests fail locally in files this change does not touch, and none of them imports R7 code. 3 are in `publicEndpointsAreThrottled.guard.test.ts`: on Windows, `path.relative` returns backslash paths, which do not match the forward-slash keys in `UNGATED`. 1 is in `lib/__tests__/supabaseFetch.test.ts`: "is more generous in development" received 20000 where it expected 60000. |

#### Not covered

- **`next build`** was skipped because it takes a long time on this repo. Next's route type check is covered instead by three things here: the export list is pinned to exactly `GET`, `dynamic` and `runtime`; `GET(request: NextRequest)` has a valid signature; and `tsc` is clean on the touched files. The CI Build job runs the full check.
- **HEAD requests.** Next derives HEAD from GET at runtime, and an in-memory test cannot exercise that.
- **A live ping against a real database** was not run, because no test may reach the network. The main session had already verified the table and column read-only on both environments (R7-SA2).
- **The per-instance cache across several serverless instances** on Vercel was not tested. It is by design (R7-SA7): each instance pings at most once per 10 s.

#### Final Status

- [x] All acceptance criteria pass — ready for commit (PASS WITH NOTES; no High or Medium issue open)
- [ ] Issues found — Dev must address before commit

## Commit Info

| Item | Value |
|---|---|
| Branch | `fix/r7-health-endpoint` (off `main` a570e63f) |
| Commit 1 | `f26479be` feat(api): /api/health readiness probe with a database ping (R7) |
| Commit 2 | this commit: docs(workplans): record the R7 commit and PR (fills `PR #744` in `DEVELOPMENT_LIFECYCLE.md`) |
| PR | [#744](https://github.com/AgentsPilot/neuronforge/pull/744), opened without auto-merge; merges only after Barak has seen it |

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-06 | Created | Workplan for R7 with the SA rulings R7-SA1..SA12 |
| 2026-12-06 | SA code review | APPROVED WITH CHANGES: C-1 (R7 row status style), C-2 (TTL-from-verdict test), C-3 (late-ping test); D-1..D-5 accepted, R7 row style not accepted |
| 2026-12-06 | SA re-check | APPROVED: C-1..C-3 and O-1..O-3 done; 4 suites, 146 tests pass; code approved for QA |
| 2026-12-06 | SA fixes | Dev: C-1..C-3 fixed and O-1..O-3 taken. Added H-9 and H-10, and checked that each goes red when the logic is broken. The 4 suites pass with 146 tests |
| 2026-12-06 | QA | PASS WITH NOTES: 146/146 in the named suites; 22/22 in the in-memory harness; guards green apart from 4 unrelated, pre-existing local failures; no bugs; notes N-1..N-6; `next build` left to CI |
| 2026-12-06 | RM | Committed f26479be, opened PR #744 (no auto-merge), filled the PR number in DEVELOPMENT_LIFECYCLE.md |
