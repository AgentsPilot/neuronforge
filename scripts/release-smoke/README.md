# Release smoke (R10 SM-1)

> **Last Updated**: 2026-12-06

## Overview

One command that answers "is the build I expect live, and is it basically working?" for a Staging or Production base URL. It is the check for release step 2 (smoke on Staging) and step 7 (post-deploy verify) in [DEVELOPMENT_LIFECYCLE.md](/docs/DEVELOPMENT_LIFECYCLE.md) §5. Requirement and SA rulings: [R10_SMOKE_TEST_REQUIREMENT.md](/docs/requirements/R10_SMOKE_TEST_REQUIREMENT.md).

It is **black-box and read-only**: GET requests only, no cookie, no `Authorization`, no secret, no `.env.local`, no JavaScript run. It is safe to run against Production at any time.

---

## Usage

```bash
npm run release:smoke -- --base-url=<origin> --expect-sha=<sha> --expect-env=<staging|production>
```

| Argument | Required | Rule |
|---|---|---|
| `--base-url` | Yes | `https://` origin with no path, query, fragment or credentials. `http://` only for `localhost`. A trailing slash is fine |
| `--expect-sha` | Yes | 7 to 40 hex characters. Its first 7 must equal the stamp's commit |
| `--expect-env` | Yes | `staging` or `production` (`local` only against `http://localhost`) |
| `--booking-path` | No | P-4 page, shaped `/c/<code>/book`. Or set `SMOKE_BOOKING_PATH`. **Staging only** (U-2): never commit a code, and never pass one for Production. Without it P-4 is SKIPPED |

Both forms work: `--flag=value` and `--flag value`.

**Git Bash on Windows:** it rewrites an argument or env value that starts with `/c/` into `C:/…` before node sees it, so a valid `--booking-path` is rejected as malformed (exit 2). Prefix the command with `MSYS_NO_PATHCONV=1` (QA E-1).

---

## What it checks

Ten requests, or eleven with P-4, one at a time, 15 s timeout each, no retry. Redirects are not followed, and any 3xx fails.

| # | Request | Passes when |
|---|---|---|
| 01 | `/api/version` | 200 JSON stamp: commit = first 7 of `--expect-sha`, environment = `--expect-env`. Otherwise **WRONG BUILD**, and nothing else is sent |
| 02 | `/api/health` | 200 with `status` and `database` both `ok` |
| 03–05 | `/`, `/book`, `/invite` | 200 HTML containing the page's marker (see `constants.ts`) |
| 06 | `--booking-path` | 200 HTML containing `<title>Book with `. SKIPPED when not given |
| 07–10 | Four signed-in API routes | 401 or 403 **with JSON**. A 200 is **CRITICAL** (possible data exposure) |
| 11 | `/api/version` again | Same build as 01. Otherwise **WRONG BUILD**: "build changed during run" when the stamp names another commit or environment, "build not re-proven at the close" when the answer proves no build (a 3xx, a 429, a bad body). A timeout or no connection here is RED |

Every request sends `User-Agent: AgentsPilot-Release-Smoke/1` and `x-correlation-id: smoke-<run id>-<nn>`. The run id is printed, so the run can be found in the Vercel request logs.

---

## Reading the result

| Verdict | Exit | Meaning | Do |
|---|---|---|---|
| GREEN | 0 | Expected build live; every check passed (P-4 PASS or SKIPPED) | Paste the report into the release PR |
| RED | 1 | The build is right, but a check failed. The run continued, so the report is complete | Re-run **once** by hand (no automatic retry). A second RED is real |
| WRONG BUILD | 1 | The stamp did not prove the expected build, at the start or at the end | Do not test further. Check the SHA, the environment and the deployment |
| (none) | 2 | Bad arguments, or no connection on the first request | Fix the command or the network |

The report prints the stamp's `environment`, `commit` and `builtAt`, and for each check its result, status code and time. It never prints a response body, header, cookie, the P-4 business code or the base URL: the target line reads `Target     <env> (origin not printed)` (SM-2).

At a release, follow [RELEASE_SMOKE_RUNBOOK.md](/docs/runbooks/RELEASE_SMOKE_RUNBOOK.md): which SHA and environment to pass at each step, the re-run rule, and who posts the report.

---

## Layout

`run.ts` is a thin shell: it reads argv and `SMOKE_BOOKING_PATH`, calls `runCli`, prints through `process.stdout.write` and sets the exit code. Everything else is in modules that take `fetch` as a parameter: `args.ts`, `http.ts`, `checks.ts`, `smoke.ts`, `report.ts`, `cli.ts`, and the fixed lists in `constants.ts`. Unit tests in `__tests__/` inject a fake `fetch` and never import `run.ts`.

A new page marker or refusal route is a one-line edit in `constants.ts`. A new refusal route needs SA review first: it must refuse an anonymous caller before any read, write, LLM call, email or audit write (R10-SA3).

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-06 | Created | SM-1: version gate, health, three public pages, optional P-4, four anonymous refusals, closing version check |
| 2026-12-06 | SM-2 | The report no longer prints the base URL (SA C-2). A missing page marker is named in quotes, so P-4's reason no longer ends in a space (E-4). Pointer to the release runbook |
