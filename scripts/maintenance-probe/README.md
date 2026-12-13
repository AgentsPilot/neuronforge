# maintenance-probe

> **Last Updated**: 2026-12-13

## Overview

Checks from outside that a deployment answers the way maintenance mode says it should, with the switch on or off. Used at steps 1, 5 and 9 of [MAINTENANCE_WINDOW_RUNBOOK.md](/docs/runbooks/MAINTENANCE_WINDOW_RUNBOOK.md). The rules it checks are [MAINTENANCE_MODE_REQUIREMENT.md](/docs/requirements/MAINTENANCE_MODE_REQUIREMENT.md) §4 R-3 and R-4.

```bash
npm run -s maintenance:probe -- --base-url=<origin> --expect=<on|off> [--customer-path=<path>]... [--wait=<seconds>]
```

| Flag | Meaning |
|---|---|
| `--base-url` | The deployment origin. `https://` only; `http://localhost` is allowed. No path, query or credentials |
| `--expect` | `on` or `off`: the state the switch should be in |
| `--customer-path` | A customer page that must answer 200 in both states, such as a real booking page (`/c/<code>/book`) or business site page (`/site/...`). Repeatable. It must be a customer surface the gate exempts (`/book`, `/c/`, `/site`, `/invite`, the payment result pages, `/account-deleted`) with no query. Refused: `/go/` (opening it records a click in the owner's analytics, and it answers 302), and `/invoice/`, `/proposal/`, `/consent/` (they carry a token) |
| `--wait` | Re-check the owner page every 5 s, for up to this many seconds (0 to 300), until it shows the expected state; then run every check. Use it right after a flip |

Exit codes: **0** every check passed, **1** a check failed, **2** a usage error (nothing was sent).

In Git Bash on Windows, prefix the command with `MSYS_NO_PATHCONV=1`; otherwise Git Bash rewrites `--customer-path=/...` into a Windows path and the probe refuses it.

## Checks

| Id | Request | Switch on | Switch off |
|---|---|---|---|
| MP-1 | `GET /business-os`, no cookie | 503, `Retry-After: 1800`, `Cache-Control` has `no-store`, `text/html; charset=utf-8`, a robots `noindex` meta, no `Location`, no `Set-Cookie` | Not 503 |
| MP-2 | `GET /api/maintenance-probe` with a made-up session cookie | 503, exactly `{ success: false, error }` with "maintenance" in the error, JSON, the same headers | Not 503 |
| MP-3 | `GET /api/maintenance-probe`, no cookie | Not 503 | Not 503 |
| MP-4 | `GET /auth/callback` | 200 | 200 |
| MP-5 | `GET /account-deleted` | 200 | 200 |
| MP-6.n | Each `--customer-path` | 200 | 200 |

A redirect is never followed, so a 3xx on a page that must be 200 is a failure.

## Safety

- **Read-only.** GET only, no body. No real cookie, no `Authorization`, no secret, no env file.
- **The made-up session cookie** is `sb-maintenance-probe-auth-token=probe`. The gate recognises a session by the cookie's name only, so this is enough to make the API call look like an owner's. No route accepts it, it names no project, and it is sent only to `/api/maintenance-probe`, which does not exist: with the switch off that call ends in a 404 and runs no route code.
- **Nothing sensitive is printed.** The report shows fixed labels and status codes only: never the base URL (the staging origin is not written anywhere tracked), never a customer path (it names a business), never server text.
- **What it cannot check:** the admin pass (a signed-in admin checks it by hand, runbook step 6), a signed Stripe event, and whether the deployment can read the switch at all when the expected state is off. A deployment that has no `GLOBAL_CONFIG` passes `--expect=off`; that is why the runbook checks production's deploy date first (runbook section 2).

## Code

| File | Holds |
|---|---|
| `probe.ts` | Arguments, the one GET, the judges, the run and the report. Everything is unit tested with an injected `fetch` |
| `run.ts` | The thin shell: argv, the real `fetch`, `process.stdout.write`, the exit code. Output goes to stdout because a CLI's output is its interface (the release-smoke precedent); no `console.*` |
| `__tests__/probe.test.ts` | Every check in both states, the wait loop, and that nothing sensitive is printed. No test reaches the network |

`--base-url` is parsed by the release smoke's `parseBaseUrl`, and `--customer-path` is accepted only if the app's own `isCustomerSurfacePath` exempts it, so the probe and the gate cannot disagree on what a customer page is.

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-13 | Created | MM-2 probe: MP-1 to MP-6 for the switch on and off, `--wait`, read-only, prints no origin or customer path |
