# Workplan: PROD-1, Required-Environment Build Assertion (S2.2) and the IP Hash Salt Fallback

> **Last Updated**: 2026-11-29

**Developer:** Dev
**Requirement:** Production build-out, PROD-1 (strategy items S2.2 / A9 and the `IP_HASH_SALT` fallback). The approved scope is quoted in section 1
**Branch:** `fix/prod-1-required-env-ip-salt` (created by RM from `origin/main` at `e91986b1`; confirmed by Dev with `git branch --show-current` before writing this file)
**Baseline read:** `origin/main` at `e91986b1`. Every file:line below is from that commit
**Date:** 2026-11-29
**Status:** SA APPROVED WITH CHANGES (2026-11-29); B-1 to B-7 folded in by Dev, B-5 written by DevOps. **P1 code complete (Dev, 2026-11-29), not committed; waiting on SA code review.** P2 and P3 not started. Merges follow gates G-1 to G-3 (section 6)

## Overview

Two small items that share one idea: a missing setting must be loud, not silently replaced.

**S2.2.** `lib/admin/environment/catalogue.ts` already records, for every variable, whether it is `required`, `optional` or `forbidden` on Production, Preview and a developer machine. Nothing enforces it. This slice adds `lib/config/requiredEnv.ts`, which derives the required names per target from the catalogue (no second list), and a check that runs when a Vercel Production or Preview deployment is **built**. It ships warn-only, the missing variables are set in Vercel, and a second small PR flips it to fail the build. A failed build never replaces the live deployment, so the flip cannot take production down. It can only stop a misconfigured release.

**IP salt.** `hashIP` falls back to a constant salt that is in the public source (`lib/repositories/WebsiteAnalyticsRepository.ts:108`) whenever `IP_HASH_SALT` is unset. The constant goes. A missing salt then stores no hash (`ip_hash` null) and logs an error, so the analytics beacon never fails and the public site is never affected. `IP_HASH_SALT` becomes required on Production and Preview, so after the flip a deploy without it refuses to build. Each environment must have the salt set **before** P1 merges (gate G-1). Existing hashes are deferred to the user as their own slice (OQ-3, section 11.2).

No migration, no schema claim, no LLM call, no entitlements import, no new API route, no new dependency.

---

## Table of Contents

1. [Approved scope (verbatim)](#1-approved-scope-verbatim)
2. [Analysis summary](#2-analysis-summary)
3. [Decisions proposed](#3-decisions-proposed)
4. [Design: the required-environment check](#4-design-the-required-environment-check)
5. [Design: the IP hash salt](#5-design-the-ip-hash-salt)
6. [PRs and rollout order](#6-prs-and-rollout-order)
7. [Environment changes](#environment-changes)
8. [Files to create / modify](#8-files-to-create--modify)
9. [Task list](#9-task-list)
10. [Test plan](#10-test-plan)
11. [Open questions for SA](#11-open-questions-for-sa) (11.1 SA rulings, 11.2 deferred to the user)
12. [Risks](#12-risks)
13. [Rollback](#13-rollback)
14. [SA Review Notes](#sa-review-notes)
15. [QA Testing Report](#qa-testing-report)
16. [Commit Info](#commit-info)
17. [Change History](#change-history)

---

## 1. Approved scope (verbatim)

1. **S2.2, boot-time required-env assertion:** "`lib/config/requiredEnv.ts` — fail fast in non-development when a Required var is missing. Turns 'silently half-configured production' into a deploy that refuses to start, which is the entire value of S2."
   Strategy note A9: "`lib/admin/environment/catalogue.ts` already catalogues 117 variables — derive the inventory and the boot assertion from it rather than writing a second list."
2. **`IP_HASH_SALT` fallback:** "`lib/repositories/WebsiteAnalyticsRepository.ts:108` reads `salt || process.env.IP_HASH_SALT || 'default-salt'`. Remove the constant fallback so a missing salt fails loudly, and set a unique `IP_HASH_SALT` in each environment (production gets its own at creation, so it never inherits the constant)." Live caller: `app/api/website/analytics/track/route.ts` (passes no salt). Open question for SA: existing hashes were made with the constant; keep as is or discard? Raw IPs are not stored, so they cannot be re-hashed.

Not in this slice (other S2 items): `docs/runbooks/PRODUCTION_ENV_INVENTORY.md` (the written inventory). Nothing in the scope above is cut. Items that would widen it are listed as open questions in section 11.

---

## 2. Analysis summary

### 2.1 The catalogue (`lib/admin/environment/catalogue.ts`, 394 lines)

| Finding | Where |
|---|---|
| Each entry has `expectedIn: { production, preview, local }`, each `'required' \| 'optional' \| 'forbidden'` | type `EnvExpectedIn`, `lib/admin/environment-types.ts:45-49`; builder `exp(production, preview, local)`, `catalogue.ts:118` |
| The three columns map onto Vercel targets as Production, Preview (one column for all preview branches) and a developer machine. There is no column for Vercel's "Development" target; `local` is the developer machine | `catalogue.ts:117` |
| Pure data. The only import is `import type` from `@/lib/admin/environment-types`, erased at compile. No logger, no `server-only`, no flag readers | header `catalogue.ts:11-14`, imports `:28-33` |
| Safe to import from any server path, and from a tsx script. It is **not** loadable from `next.config.js` directly: Next 14 cannot `require` a `.ts` file there (section 4.2) | |
| Preview exemptions are already data. Required on Production but optional on Preview: `NEXT_PUBLIC_APP_URL` (`:253`, by design per the A-2 workplan section 15), `STRIPE_WEBHOOK_SECRET` (`:310`), `CRON_SECRET` (`:344`) | |
| `IP_HASH_SALT` is `OPTIONAL` everywhere today | `catalogue.ts:359` |

Required names derived from the catalogue today, plus `IP_HASH_SALT` once this slice marks it (section 5.3):

| Target | Required names |
|---|---|
| Production (14) | `NODE_ENV`, `VERCEL_ENV`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_APP_URL`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `STRIPE_SECRET_KEY`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET`, `CRON_SECRET`, `BOOKING_TOKEN_SECRET`, `IP_HASH_SALT` |
| Preview (11) | the Production list minus `NEXT_PUBLIC_APP_URL`, `STRIPE_WEBHOOK_SECRET`, `CRON_SECRET` |

`NODE_ENV` and `VERCEL_ENV` are always present on a Vercel build (`next build` sets `NODE_ENV` before it loads the config, `node_modules/next/dist/bin/next:60`), so they pass trivially and need no special case.

### 2.2 Where a check can run

| Option | Finding |
|---|---|
| `instrumentation.ts` `register()` | None exists. Next 14.2 (installed 14.2.35) needs `experimental.instrumentationHook: true`, which is a new pattern. `register()` runs at each server instance's start, in both the nodejs and edge runtimes (guard on `NEXT_RUNTIME`). A throw there fails every request on that instance: an outage, which is exactly what A-2 section 7.5 rejected for the app-address check |
| `next.config.js`, at build | Already evaluated at every build. A-2b plans the same placement for the app-address check (`lib/utils/appUrlBuildCheck.js`, required from `next.config.js`; **not yet on main**). Vercel exposes the deployment's variables to the build, and a deployment's runtime variables are fixed at deploy, so the build sees exactly what the running deployment will see |
| `next.config.js` constraints | Must stay an **object** export: four Jest tests `requireActual('@/next.config.js')` and read `.redirects` (`app/admin/ai-cost/__tests__/analyticsRedirect.config.test.ts:27` and three under `app/admin/finance/__tests__/`). `NEXT_PHASE` is set only **after** the config is first loaded (`next/dist/build/index.js:374` vs `:1054`), so it cannot gate the check |
| CI and local | The required Build job sets placeholder values for a few names and no `VERCEL_ENV` (`.github/workflows/build.yml:140-150`). Local `npm run build`, `next dev`, `next start` and Jest have no `VERCEL_ENV` either |
| Vercel Ignored Build Step | `scripts/**` counts as non-deploying (`.github/ci/non-deploying-change.sh`). Anything the build reads must live outside `scripts/`, or a change to it alone would skip the deploy |

### 2.3 The salt

| Finding | Where |
|---|---|
| `hashIP(ip, salt?)`: `salt \|\| process.env.IP_HASH_SALT \|\| 'default-salt'`, then sha256 of `ip + salt`, first 16 hex characters | `WebsiteAnalyticsRepository.ts:107-114` |
| Callers: the public track route (no salt, `track/route.ts:111`, already writes `null` when the IP is unknown), and the development-only seed route `app/api/website/analytics/test/route.ts:61` (403 unless `NODE_ENV === 'development'`, hashes synthetic ids) | |
| The track route test mocks `hashIP` (`app/api/website/analytics/track/__tests__/route.test.ts:35`) | |
| A null `ip_hash` is not neutral in the figures: `getStats` counts every null as **one** visitor called `'unknown'` (`WebsiteAnalyticsRepository.ts:319`, documented at `:538`); other readers skip nulls (`:403`, `:720`). So a missing salt in a live environment collapses visitor counts. That is why the variable is set before the code merges (section 7, E1) | |
| A second, unrelated `hashIP` exists in `lib/utils/attribution.ts:152` with a different salting scheme. Not in scope; noted in OQ-8 | |

### 2.4 `console.*` in files this slice touches (CLAUDE.md § Logging)

Counted: `next.config.js` 0, `lib/admin/environment/catalogue.ts` 0, `lib/repositories/WebsiteAnalyticsRepository.ts` 0, `app/api/website/analytics/track/route.ts` 0, `app/api/website/analytics/test/route.ts` 0, `app/api/website/analytics/track/__tests__/route.test.ts` 0. Nothing to flag or convert. New files use Pino only.

---

## 3. Decisions proposed

| # | Decision | Why |
|---|---|---|
| D-1 | **Enforce at build, not at runtime.** The check runs from `next.config.js` on a Vercel Production or Preview build. No `instrumentation.ts` | A failed build leaves the previous deployment serving, so even the throwing version cannot cause an outage. A runtime throw in `register()` would. "A deploy that refuses to start" is met: the deploy never goes live. No new framework hook |
| D-2 | **"Non-development" is decided by `VERCEL_ENV`, never by `NODE_ENV`.** Unset or `development`: skip. `production` or `preview`: that target's list. **Any other non-empty value: the production list (fail closed, SA B-3, same direction as A-2 D-10)** | `NODE_ENV` is `production` in CI, in a local `next build` and in `next start`, none of which are deploy targets. Vercel's `development` target and an unset value (CI, local, Jest) are skipped. A value nobody expected is treated as the strictest target rather than as a reason to skip |
| D-3 | **Per-target lists come from the catalogue's `production` and `preview` columns.** Preview exemptions are therefore data, not code | One source. `NEXT_PUBLIC_APP_URL` absent on a PR preview is already `optional` there |
| D-4 | **Derived, committed snapshot for the build.** `lib/config/requiredEnv.ts` derives the names; a generated `lib/config/requiredEnv.snapshot.json` carries them to the plain-JS build check; a Jest drift test fails when the two differ | `next.config.js` cannot load TypeScript (2.2). Generated and drift-guarded is derivation, not a second hand-kept list. Same shape as the entitlements snapshot (`scripts/write-entitlements-snapshot.ts`). SA ruled it is not a new pattern (OQ-1, section 11.1). The JSON holds the sorted names only, **no `generated` date**, so regenerating with no change gives no diff |
| D-5 | **Warn first, then flip by a code change**, with no switch variable (as A-2 D-5) | A target may be missing required names today, so the check ships warn-only first. A throwing check merged before every target is clean would fail that target's next build, which is safe but blocks releases. A switch variable is one more thing to forget |
| D-6 | **Empty or whitespace-only counts as missing** | A blank value is as unconfigured as an absent one |
| D-7 | **Names only, in every log line and error message.** Never a value, a length, a prefix or a hash of a value | Repo rule; tests pin it (section 10) |
| D-8 | **Missing salt at runtime: store `ip_hash` null and log one error per process.** Never throw, never fall back | The beacon must not fail and the public page must not be affected. A failed request would lose the page view entirely; a null keeps the view and loses only the visitor link. "Loud" is the error log at runtime plus the build check that, after the flip, refuses the deploy |
| D-9 | **`IP_HASH_SALT` becomes `exp('R', 'R', 'O')`** | Required wherever real visitors arrive; optional on a developer machine |

---

## 4. Design: the required-environment check

### 4.1 Pieces

| Piece | Kind | Content |
|---|---|---|
| `lib/config/requiredEnv.ts` | TS, pure | `deriveRequiredEnvNames(catalogue = ENVIRONMENT_CATALOGUE): { production: string[]; preview: string[] }`: names whose `expectedIn[target] === 'required'`, sorted, deduplicated. Exports `REQUIRED_ENV_TARGETS = ['production', 'preview'] as const`. Imports only the catalogue. No logger, no I/O, no `process.env` |
| `lib/config/requiredEnv.snapshot.json` | generated data | `{ "production": [...], "preview": [...] }`, sorted names only, no date. Never edited by hand. Under `lib/config/`, not `__tests__/`, because the build reads it (SA-approved, OQ-1) |
| `scripts/write-required-env-snapshot.ts` + npm script `env:required:snapshot` | generator | Writes the JSON from `deriveRequiredEnvNames()`. Lives in `scripts/` because it is not read by the build; the JSON it writes is under `lib/` (2.2, Ignored Build Step) |
| `lib/config/requiredEnvBuildCheck.js` | plain CommonJS, `// @ts-check`, **dependency-free** (SA B-4): it requires only its snapshot | `resolveDeployTarget(env)`: unset, blank or `development` gives `null`; `production` and `preview` map through; **any other non-empty value gives `'production'`** (fail closed, SA B-3). `findMissingRequiredEnv(env, names)`: names whose value is unset, empty or whitespace. `checkRequiredEnvAtBuild(env, { log, state })`: resolves the target, returns early when `null`, reads the snapshot, and **always writes exactly one line per process** on a deploy target (section 4.3, SA B-2); after the flip it throws instead of the warn line. `log` is injected and required; the module never builds a logger. A module constant `ENFORCE = false` is the only thing P3 changes. The "already reported" flag lives in an injectable `state` object (default: a module-level one), so tests reset it per case (SA N-2). The module reads only its `env` parameter, never `process.env`, so it needs no drift-guard pin |
| `next.config.js` | one call, plus the logger | Near the top, before `nextConfig`: builds `require('pino')(...).child({ module: 'RequiredEnvBuildCheck' })` and calls `require('./lib/config/requiredEnvBuildCheck').checkRequiredEnvAtBuild(process.env, { log })`. A comment at the call records the rule 3 exception (section 4.3). No `console.*`. The export stays an object |
| `lib/admin/environment/__tests__/catalogueDrift.guard.test.ts` | one `PINNED_SITES` entry (SA B-1) | `{ file: 'next.config.js', kind: 'whole-object', count: 1, why: 'Passes the environment to the required-env build check, which reads only the catalogue-derived names.' }` |

The check reads the environment by computed name from its `env` argument, the same style as `classifyEnvironment.ts`, and adds no literal `process.env.NAME` read. **But** `next.config.js` is a scanned root file (`catalogueDrift.guard.test.ts`, `ROOT_FILES`), and passing `process.env` to the check is a whole-object use of it, which fails G3-1f unless pinned. So P2 adds the one `PINNED_SITES` entry in the row above, the same kind the admin environment route already carries for its classifier.

### 4.2 Why not load the TypeScript from `next.config.js`

Next 14 has no `next.config.ts`. Loading `requiredEnv.ts` at build would need a TypeScript loader inside `next.config.js` (for example tsx's scoped `require` API; tsx is already a dev dependency and dev dependencies are installed on Vercel today, since `typescript` is one). That works but is a new pattern, makes every Vercel build depend on a dev tool, and cannot be exercised by Jest the way the build runs it. The snapshot keeps the build path plain JS and fully testable. SA rules in OQ-1.

### 4.3 What it writes

| Mode | Output |
|---|---|
| Deploy target, nothing missing (P2 and P3) | One `info` line: `{ target, requiredCount, missing: [] }`, message `Required environment variables checked`. `requiredCount` is the number of names in the list, never a measure of any value. This line is what makes E3 a probe that can fail: if the check were skipped (for example because `VERCEL_ENV` was not exposed to the build), the line would be absent (SA B-2) |
| Deploy target, names missing, warn (P2) | One `warn` line instead: `{ target, requiredCount, missing: [names] }`, message `Required environment variables are missing for this deployment target` |
| Deploy target, names missing, enforce (P3) | `throw new Error('Required environment variables are missing for <target>: NAME_A, NAME_B. Set them in Vercel for this target and redeploy.')`. Next prints it and the build fails |
| Not a deploy target (unset or `development`) | No output |

"Exactly one line" is per process: Next may evaluate `next.config.js` in more than one process during a build, so a build log can carry the same line more than once. That is harmless, and the probe reads for presence, not count.

**Logging, the SA-approved exception to CLAUDE.md rule 3 (SA B-4).** The logger is built in `next.config.js` with `require('pino')` and a `module: 'RequiredEnvBuildCheck'` child, and passed in as `log`. The exception is limited to `next.config.js`: `createLogger` lives in TypeScript (`lib/logger.ts`) and cannot be loaded there, and the line carries names only, so the redaction list `createLogger` adds is irrelevant to it. The check module itself stays dependency-free, matching A-2 N-8 for the sibling `appUrlBuildCheck.js`. A comment at the call in `next.config.js` says this. No `console.*` anywhere.

### 4.4 What each context does

| Context | `VERCEL_ENV` | Result |
|---|---|---|
| Jest (incl. the four tests that require `next.config.js`) | unset | skipped |
| CI Build job | unset | skipped (placeholders untouched) |
| Local `npm run build`, `next dev`, `next start` | unset | skipped |
| `vercel dev` / Vercel Development target | `development` | skipped |
| PR preview | `preview` | Preview list. `NEXT_PUBLIC_APP_URL` absent: fine |
| Staging (Preview, branch `main`) | `preview` | Preview list |
| Production | `production` | Production list |
| Any other non-empty value | e.g. a value Vercel adds later | **Production list** (fail closed, SA B-3) |
| Local `vercel build` with pulled variables | as pulled | checked, which is correct |
| A developer's pulled `.env.local` carrying `VERCEL_ENV`, under Jest | as pulled | Tests that require `next.config.js` clear and restore `VERCEL_ENV` so they never depend on it (SA N-1, section 10.2) |

---

## 5. Design: the IP hash salt

### 5.1 The change (`lib/repositories/WebsiteAnalyticsRepository.ts`)

- `hashIP(ip: string, salt?: string): string | null`. The salt is `salt`, else `process.env.IP_HASH_SALT`, trimmed; a blank explicit `salt` argument counts as absent, the same as a blank variable (SA N-3). There is no minimum length in code (SA B-7: a length rule would let the build report the variable as set while the runtime discarded it); "at least 32 random characters" is a procedure in the env steps. If neither is non-empty: log `logger.error({ variable: 'IP_HASH_SALT' }, 'IP hash salt not configured; storing no IP hash')` once per process (module-level flag) and return `null`. The `'default-salt'` literal is deleted. The hash itself (sha256, 16 hex) is unchanged, so a given salt gives the same results as before.
- The docblock says why there is no fallback: a constant in public source does not protect the IP.

### 5.2 Callers

| Caller | Change |
|---|---|
| `app/api/website/analytics/track/route.ts:111` | None in behaviour. `ip ? hashIP(ip) : null` already yields `string \| null`, which `ip_hash` accepts. The view is still recorded and the route still answers 200. Comment updated to say the hash is also null when the salt is missing |
| `app/api/website/analytics/test/route.ts:61` (development only) | Unchanged (SA ruling OQ-7). Without `IP_HASH_SALT` in the developer's `.env.local` its synthetic visitors all get `null`; the flags doc's developer `.env.local` note names the variable. No constant salt in any form |

### 5.3 Catalogue

`IP_HASH_SALT` becomes `exp('R', 'R', 'O')` and its role sentence says what happens when it is missing ("no visitor hash is stored and an error is logged"). This also makes the admin Environment page show it as required.

### 5.4 Existing hashes (deferred to the user, OQ-3)

Every `ip_hash` written so far, in every database, was made with the constant. Because the constant is public, those values do not protect the IP. They cannot be re-made with the new salt, because raw IPs were never stored. Setting the new salt also breaks visitor continuity once: a returning visitor gets a new hash, so unique-visitor counts over a window that spans the change count them twice. Options are in OQ-3; SA's recommendation and the user's decision are recorded in section 11.2. Whatever is chosen is its own slice (a data change needs SA approval and, for (b) or (c), a reviewed script or migration), and its boundary is the time of the first deployment carrying the salt, which the env steps record. This slice changes no stored row.

---

## 6. PRs and rollout order

| PR | Content | Merge gate (SA, recorded in this workplan before RM merges) |
|---|---|---|
| **P1, salt** | Section 5: `hashIP` change, catalogue `IP_HASH_SALT` to `R/R/O`, `catalogue.test.ts` update if needed, tests, flags-doc note | **G-1:** the env-step probes show `IP_HASH_SALT` as Set on the running Preview `main` and Production deployments. RM checks the evidence rows before merging. Merging before the salt is set would store null hashes |
| **P2, check (warn)** | Section 4 in warn mode, snapshot (including P1's catalogue change), the `PINNED_SITES` entry, tests, `docs/FEATURE_FLAGS.md` note | **G-2:** none beyond SA, QA and the user's view of the diff. Warn mode cannot fail a build |
| **P3, flip** | `ENFORCE = true` and its tests | **G-3:** the section 4.3 `info` line, with an empty `missing`, on **a Production build that already contains P2**, on staging, and on one PR preview. If Production deploys from a release branch by then, the Production half waits for the release that carries P2. Never flip on staging evidence alone |

**Sequential, one PR open at a time (SA ruling OQ-6).** P1, then P2, then P3. Each is opened only when the one before it has merged; P1 is opened once G-1 is satisfiable. P1 and P2 are not combined: that would join two goals behind one env gate.

The environment steps come first wherever a PR depends on them. No PR in this slice can fail a live deployment: P1 only changes behaviour where the salt is missing (E1 closes that first), P2 only logs, and P3 only fails builds.

---

## Environment changes

> Section 7. Written by DevOps under SA B-5, one `env-change-protocol` block per step. Names only; environments by role: the **Preview** and **Production** environments of the web app project, and **staging**, the Preview deployment of branch `main`. E0 and E2 findings live only in the private record; this file records "done" with a date (SA B-6). A Vercel variable change reaches **only deployments created after it**, so every "set" step ends with a new deployment of that target, and every probe reads that new deployment.

| Step | When | Tier | Executed by |
|---|---|---|---|
| E0 | Before P1 opens | Read | DO; completed by the main session with the user |
| E1a | Before P1 merges, first | Reversible write | User, in the dashboard (main session guides) |
| E1b | Before P1 merges, after E1a's probe passes | Production | User |
| E2-n | After E0 is complete, before G-3 | Preview: reversible write. Production: production | User |
| E3 | Gate G-3, once P2 is on each target | Read | DO or main session |
| E4 | After P3 deploys | Read | DO or main session |
| E5 | When the new production is created (later PROD stage) | Production | User |

**G-1** (P1) is met when the E1a and E1b Evidence rows are filled, with all three probe parts passing and the first-deployment time recorded. RM checks those rows before merging P1.

### Generating the salt (E1a, E1b and E5)

On your own machine, in a terminal only you can see:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

It prints 64 random hex characters (at least 32, SA B-7). In Git Bash, `openssl rand -hex 32` does the same.

- **One run per target.** Never reuse a value between Preview and Production, and never copy one from any other environment or machine.
- **The command holds no secret; its output is the secret.** Copy the output from the terminal straight into the Vercel Value field and nowhere else: never into chat, a file, a ticket or another command. **PowerShell keeps command history on disk** (PSReadLine saves every line you type or paste), and Git Bash does the same in its history file, so a value pasted into any command line stays on disk.
- **Clear the clipboard** after pasting: Windows clipboard history (Win+V) keeps copies, so open it and choose Clear all. Then close the terminal.
- Vercel holds the only copy. A Sensitive value cannot be read back after saving, by anyone; that is intended, and no other copy is needed.

**Consequence of E1a and E1b (section 5.4, R-8).** From the first deployment that carries the salt on a target, new `ip_hash` values there differ from the earlier ones, so unique-visitor continuity breaks once, at that moment. That time is the boundary for the OQ-3 slice, so each step records it.

### Step E0: read-only report of the Required names per target

| Field | Value |
|---|---|
| What | For the Production and Preview environments, report which names from the section 2.1 lists have a variable row, on which targets, and whether any row is scoped to a single preview branch |
| Where (by role) | Production and Preview environments of the web app project |
| Tier | Read |
| When | Before P1 opens |
| Before-state | Not applicable (read only) |
| Exact action | Vercel `filter_project_envs` on the web app project, never with decrypt: names and targets only. Where the tool truncates its result, finish from the dashboard's variable list (names and environments, no value revealed) or from the admin Environment page on the running Production and staging deployments (Set or Not set only) |
| How to undo | Nothing to undo |
| Probe | Every name in both lists ends up as present, system-provided or missing on each target. A truncated listing never counts as absence: a name is "missing" only when the complete list or the running deployment shows it |
| Evidence | Private record only (SA B-6) |
| First deployment carrying the change (UTC) | Not applicable |
| Executed by | DO (partial run); completion by the main session with the user |
| Date | 2026-11-29 (partial; completion date to be added here) |

### Step E1a: set `IP_HASH_SALT` on the Preview environment

| Field | Value |
|---|---|
| What | Add one variable `IP_HASH_SALT`, type Sensitive, environment **Preview only**, for all preview branches (no branch). One value for all preview branches (OQ-4 ruling, checked by E0). Then one new staging deployment |
| Where (by role) | Preview environment of the web app project; verified on a new staging deployment |
| Tier | Reversible write. The user approves in chat and types the value into the dashboard; the value never passes through chat. DO's tools are read-only |
| When | Before P1 merges. Runs before E1b |
| Before-state | Taken by the user in action 1 and written to the private record: whether any `IP_HASH_SALT` row exists, with its environments and type. Names and environments only, never a value. **Go only if no row covers Preview**; otherwise stop and return to DO |
| Exact action | 1. Vercel, web app project, Settings, Environment Variables: search `IP_HASH_SALT` and note what is listed (the before-state). 2. Generate a salt (procedure above). 3. Add a variable: Key `IP_HASH_SALT`, paste the value, switch **Sensitive** on, environments **Preview only** (Production and Development unticked), branch left empty. Save. 4. Clear the clipboard and close the terminal. 5. Deployments, filter branch `main`, open the latest Ready Preview deployment, menu, **Redeploy**. Wait until the new deployment is Ready |
| How to undo | **Before P1 merges:** delete the Preview `IP_HASH_SALT` row and redeploy staging, which restores the behaviour from before this step. Deleting a variable is production tier, so the user does it; a deletion after a salted deployment breaks visitor continuity a second time. **After P1 merges: No safe undo.** Removing the salt makes every new hash null (D-8), and changing the value is a rotation, which belongs to the OQ-3 slice |
| Probe | All three must hold. (a) The variable list shows an `IP_HASH_SALT` row, type Sensitive, whose environments are exactly Preview. (b) A staging deployment **created after the row was saved** is Ready. (c) The admin Environment page, opened on that new deployment (its own address, via Visit), shows `IP_HASH_SALT` **Set**. Why it fails when wrong: the page reads the running deployment's own environment, so it shows Not set if the row went to another environment, if no new deployment was made, or if an older deployment served the page; and because the before-state showed no Preview row, Set can only come from this step. If the page cannot be opened on that deployment, the step is not verified |
| Evidence | _To fill:_ row environments and type; new staging deployment Ready at (UTC); admin page chip; checked at (UTC) |
| First deployment carrying the salt (UTC) | _To fill:_ the creation time of the deployment in (b). The OQ-3 boundary for Preview |
| Executed by | User (dashboard); main session guides; DO checks (b) from the deployment list |
| Date | |

### Step E1b: set `IP_HASH_SALT` on the Production environment

| Field | Value |
|---|---|
| What | Add one variable `IP_HASH_SALT`, type Sensitive, environment **Production only**, with a **new** value (never E1a's). Then one redeploy of the current Production deployment |
| Where (by role) | Production environment of the web app project; verified on the new Production deployment |
| Tier | Production. **The user executes**, including the redeploy. SA B-5 cleared this step to run before P1 merges |
| When | Before P1 merges, after E1a's probe has passed |
| Before-state | Taken by the user in action 1 and written to the private record: whether any `IP_HASH_SALT` row exists, with its environments and type. Names and environments only. **Go only if no row covers Production**; otherwise stop and return to DO |
| Exact action | 1. Vercel, web app project, Settings, Environment Variables: search `IP_HASH_SALT` and note what is listed (the before-state). 2. Generate a **new** salt (procedure above). 3. Add a variable: Key `IP_HASH_SALT`, paste the value, switch **Sensitive** on, environments **Production only** (Preview and Development unticked). Save. 4. Clear the clipboard and close the terminal. 5. Deployments, open the deployment marked Current for Production, menu, **Redeploy**. This rebuilds the same commit, so no new code ships with it. Wait until it is Ready and has become the Current Production deployment |
| How to undo | **Before P1 merges:** the user deletes the Production `IP_HASH_SALT` row and redeploys the current Production deployment, which restores the behaviour from before this step; a deletion after a salted deployment breaks visitor continuity a second time. **After P1 merges: No safe undo.** Removing the salt makes every new hash null (D-8), and changing the value is a rotation, which belongs to the OQ-3 slice |
| Probe | All three must hold. (a) The variable list shows an `IP_HASH_SALT` row, type Sensitive, whose environments are exactly Production. (b) A Production deployment **created after the row was saved** is Ready and is the Current one. (c) The admin Environment page on the production address, now served by that deployment, shows `IP_HASH_SALT` **Set**. Why it fails when wrong: the page reads the running deployment's own environment, so it shows Not set if the row went to another environment or the redeploy did not happen or did not go live; and because the before-state showed no Production row, Set can only come from this step. If the page cannot be opened on Production, the step is not verified |
| Evidence | _To fill:_ row environments and type; new Production deployment Ready and Current at (UTC); admin page chip; checked at (UTC) |
| First deployment carrying the salt (UTC) | _To fill:_ the creation time of the deployment in (b). The OQ-3 boundary for Production |
| Executed by | User; DO checks (b) from the deployment list |
| Date | |

### Step E2-n: set one missing Required name on one target (template)

One block per missing name per target. The blocks are filled in the **private record only**, from E0's findings, never in this file (SA B-6). This workplan records only "E2 done" with a date, below.

| Field | Value |
|---|---|
| What | Add `[NAME]` on `[Production or Preview]` only, type as the catalogue classes it (Sensitive for a secret), value from the name's owner |
| Where (by role) | `[Production or Preview]` environment of the web app project |
| Tier | Preview: reversible write (the user approves in chat). Production: production, **the user executes** |
| When | After E0 is complete and before G-3. It may run before P2 |
| Before-state | E0's line for this name and target, in the private record |
| Exact action | Settings, Environment Variables, add `[NAME]`: value pasted by whoever holds it, never through chat; environments `[target]` only; Sensitive for a secret. Save. Then a new deployment of that target: Preview, redeploy the latest Ready staging deployment; Production, redeploy the Current Production deployment (the user). Wait for Ready |
| How to undo | The user deletes the row and redeploys that target. Before P3 merges, nothing but the feature that reads the name depends on it |
| Probe | Both: (a) a deployment of that target **created after the row was saved** is Ready; (b) on that deployment, the admin Environment page shows `[NAME]` Set, or, once P2 is on that target, its build log carries the section 4.3 line and `[NAME]` is not in `missing`. Fails if the row went to another target or no new deployment was made |
| Evidence | Private record |
| First deployment carrying the change (UTC) | Private record |
| Executed by | User |
| Date | E2 done: _(date, once every block in the private record passes)_ |

### Step E3: gate G-3, the build check is clean on all three targets

| Field | Value |
|---|---|
| What | Read the build logs of three builds that contain P2: one Production build, one staging build, one PR preview build |
| Where (by role) | Production, staging, one PR preview |
| Tier | Read |
| When | Gate G-3, before P3 merges. If Production deploys from a release branch by then, the Production part waits for the release that carries P2 |
| Before-state | Not applicable (read only) |
| Exact action | Open each build's log (dashboard, or DO's deployment-events read) and find the line `Required environment variables checked` |
| How to undo | Nothing to undo |
| Probe | Each of the three logs carries the section 4.3 `info` line with the matching `target` and an empty `missing` (SA B-2). Fails if the line is absent (the check was skipped), if the `warn` line appears instead (names missing: they go to the private record and to E2), or if `target` is wrong. Never pass G-3 on staging alone |
| Evidence | _To fill:_ for each of Production, staging and the PR preview: build created at (UTC), `info` line present with empty `missing` (yes or no) |
| First deployment carrying the change (UTC) | Not applicable |
| Executed by | DO or main session |
| Date | |

### Step E4: after P3, the enforcing check passes on the live targets

| Field | Value |
|---|---|
| What | Read the first Production build and the first staging build that contain P3 |
| Where (by role) | Production and staging |
| Tier | Read |
| When | After P3 deploys |
| Before-state | Not applicable (read only) |
| Exact action | As E3, on the two builds |
| How to undo | Nothing to undo here. If a build fails on a missing name, the live deployment keeps serving: set the name (an E2 block) and redeploy, or revert P3 (section 13) |
| Probe | Both builds are Ready and each log carries the `info` line with an empty `missing`. Fails if either build failed or the line is absent. The failing path (the thrown error naming the variable) is proven by the enforce-mode tests in 10.2; no throwaway branch with a blank override is used, because it would be an extra write and Vercel may refuse a blank value |
| Evidence | _To fill:_ Production and staging: build created at (UTC), Ready, `info` line present with empty `missing` |
| First deployment carrying the change (UTC) | Not applicable |
| Executed by | DO or main session |
| Date | |

### Step E5: the new production gets its own salt and every Required name

| Field | Value |
|---|---|
| What | When the new production is created, it gets its own `IP_HASH_SALT` (generated by the procedure above, never copied from any environment) and every Production-required name, before its first build |
| Where (by role) | The new production environment (later PROD stage) |
| Tier | Production. The user executes |
| When | At creation, before its first build |
| Before-state | Recorded in that stage's workplan |
| Exact action | Recorded in that stage's workplan, one block per name, in this template |
| How to undo | Not applicable: a new environment |
| Probe | Its first Production build is Ready and its log carries the `info` line with an empty `missing`. With P3 in place, a missing name fails that build instead, which is the point of S2 |
| Evidence | That stage's workplan |
| First deployment carrying the change (UTC) | That stage's workplan |
| Executed by | User |
| Date | |

---

## 8. Files to create / modify

| File | Action | PR | Reason |
|---|---|---|---|
| `lib/repositories/WebsiteAnalyticsRepository.ts` | modify | P1 | Remove the constant; `string \| null`; one error log per process |
| `lib/admin/environment/catalogue.ts` | modify | P1 | `IP_HASH_SALT` to `exp('R', 'R', 'O')`, role sentence |
| `app/api/website/analytics/track/route.ts` | modify | P1 | Comment only |
| `lib/repositories/__tests__/WebsiteAnalyticsRepository.hashIP.test.ts` | create | P1 | Section 10.3 |
| `app/api/website/analytics/track/__tests__/route.test.ts` | modify | P1 | Null-hash case |
| `lib/admin/environment/__tests__/catalogue.test.ts` | modify if needed | P1 | Any assertion that `IP_HASH_SALT` is optional is updated (SA N-3) |
| `docs/FEATURE_FLAGS.md`, developer `.env.local` note | modify | P1 | Name `IP_HASH_SALT` for developers (SA ruling OQ-7) |
| `lib/config/requiredEnv.ts` | create | P2 | Derivation |
| `lib/config/requiredEnv.snapshot.json` | create (generated) | P2 | Names for the build |
| `lib/config/requiredEnvBuildCheck.js` | create | P2 | The check |
| `scripts/write-required-env-snapshot.ts` | create | P2 | Generator |
| `package.json` | modify | P2 | `env:required:snapshot` script |
| `lib/admin/environment/catalogue.ts` (header comment) | modify | P2 | Header note that `required` on Production and Preview now drives the build check. Moved from P1: in P1 nothing but the admin page reads `required`, so the note would be false (SA code review finding 8, C-2) |
| `next.config.js` | modify | P2 | Builds the Pino logger and makes one call, with the rule 3 exception comment (SA B-4) |
| `lib/admin/environment/__tests__/catalogueDrift.guard.test.ts` | modify | P2 | One `PINNED_SITES` entry for `next.config.js`, kind `whole-object`, count 1 (SA B-1) |
| The four redirect config tests under `app/admin/ai-cost/__tests__/` and `app/admin/finance/__tests__/` | modify only if needed | P2 | Clear and restore `VERCEL_ENV` in setup if they can pick one up (SA N-1) |
| `lib/config/__tests__/requiredEnv.test.ts` | create | P2 | Derivation + drift |
| `lib/config/__tests__/requiredEnvBuildCheck.test.ts` | create | P2, P3 | The check, both modes |
| `docs/FEATURE_FLAGS.md` § "Adding an environment variable" | modify | P2 | Marking a name `R` for Production or Preview means a deploy without it fails to build (after P3): set it in Vercel first, then run `npm run env:required:snapshot` |
| `docs/workplans/prod-1-required-env-ip-salt-workplan.md` | this file | all | Audit trail |

---

## 9. Task list

- [x] 0. SA reviews this workplan (2026-11-29, APPROVED WITH CHANGES); rulings in section 11.1; B-1 to B-7 folded in (B-5 to DevOps)
- [x] 0a. DevOps rewrites section 7 as `## Environment changes` (SA B-5) (2026-11-29)
- [ ] 1. E0 done (findings in the private record; "done" and the date here)
- [x] 2. P1: `hashIP` change and catalogue entry (Dev, 2026-11-29; see 9.1)
- [x] 3. P1: tests (10.3, 10.4); targeted Jest run; typecheck of touched files (Dev, 2026-11-29; see 9.1)
- [ ] 4. P1: SA code review, QA, user sees the diff
- [ ] 5. E1a and E1b done and probed; **G-1** evidence recorded; then RM commits, opens and (after the user's OK) merges P1
- [ ] 6. P2 (opened only after P1 has merged): `requiredEnv.ts`, generator, snapshot, build check (warn), `next.config.js` call, `PINNED_SITES` entry
- [ ] 7. P2: tests (10.1, 10.2); `npm run build` locally with no `VERCEL_ENV` succeeds; typecheck of touched files
- [ ] 8. P2: doc note; SA code review, QA, user sees the diff; RM commits and opens P2 (**G-2**)
- [ ] 9. E2 until clean; **G-3** evidence recorded (the `info` line with empty `missing` on Production containing P2, staging and a PR preview)
- [ ] 10. P3 (opened only after P2 has merged): `ENFORCE = true`, tests flipped; SA, QA, user; RM
- [ ] 11. E4 probe recorded here

### 9.1 P1 implementation notes (Dev, 2026-11-29)

Not committed. P2 and P3 not started.

| File | Change |
|---|---|
| `lib/repositories/WebsiteAnalyticsRepository.ts` | `hashIP(ip, salt?): string \| null`. The constant fallback is deleted. Salt is the explicit argument, else `IP_HASH_SALT`; blank (unset, empty, whitespace) counts as absent for both (SA N-3). A non-blank salt is used exactly as given (not trimmed), so a given salt hashes as before. No salt: returns `null` and logs `error({ variable: 'IP_HASH_SALT' }, ...)` once per process. Test-only `resetMissingIpHashSaltReportForTests()` resets that flag. No length check (SA B-7) |
| `app/api/website/analytics/track/route.ts` | Comment only; behaviour unchanged (null hash stored, 200) |
| `lib/admin/environment/catalogue.ts` | `IP_HASH_SALT` to `exp('R', 'R', 'O')`; role sentence says what happens when unset |
| `lib/admin/environment/__tests__/catalogue.test.ts` | New case pinning the `IP_HASH_SALT` entry. There was no existing assertion that it was optional (N-3 checked) |
| `lib/repositories/__tests__/WebsiteAnalyticsRepository.hashIP.test.ts` | New, 12 tests (section 10.3) |
| `app/api/website/analytics/track/__tests__/route.test.ts` | `hashIP` mock made switchable; 2 new cases (null hash still stored with 200; control with a hash) |
| `docs/FEATURE_FLAGS.md` | New "Env secret (not a flag)" section for `IP_HASH_SALT`, with the developer `.env.local` note (OQ-7 ruling); version 1.19.0 |

Deviation from section 8: the catalogue **header note** that `required` drives the build check is left for P2, because the build check does not exist until P2 and the note would be false in P1. The seed route `app/api/website/analytics/test/route.ts` is untouched (OQ-7).

`console.*`: none added; all touched files still count 0.

**Verification.**
- Jest: `WebsiteAnalyticsRepository.hashIP.test.ts` 12/12, `track/__tests__/route.test.ts` 7/7, `catalogue.test.ts` 33/33, `catalogueDrift.guard.test.ts` 26/26, `mockedRepositoryMethods.guard.test.ts` 13/13. Wider run of `app/api/website`, `lib/admin/environment` and `lib/server/website-plugin-executor.test.ts`: 21 suites, 446 tests, all passing. All pure or mocked; nothing reaches the network.
- Typecheck: full `tsc --noEmit` with an 8 GB heap ran to completion, with no heap, V8 or allocation-failure lines, and the semantic pass ran (semantic errors are reported repo-wide). **Zero errors in the touched files.** The one error in a neighbouring file, `app/api/website/analytics/test/route.ts:40` (`findByUserId` does not exist on `WebsitePageRepository`), is pre-existing on `origin/main` and in a file P1 does not touch. It is noted here and not fixed in this slice.

**After SA code review conditions C-1 to C-3 (Dev, 2026-11-29).**
- **C-1, brought up to `origin/main`.** P1 was backed up outside the repo first: `git diff e91986b1` as a patch (6 files) plus plain copies of all 8 changed and new files, checked against `git status --porcelain` (8 of 8, byte-identical). The 6 tracked files were restored with `git checkout --`, and the branch then **fast-forwarded** to `origin/main` (`9ba7a890`) with `--ff-only`. No stash, no hard reset, no force. The patch was re-applied with `git apply --3way`: 5 files applied cleanly, and `docs/FEATURE_FLAGS.md` had one conflict in the Change History. Resolved by hand: main's 1.19.0 row (issue reporting 1.2b) is kept, and this slice's row is now **1.20.0**, above it. The header says 1.20.0. CRLF line endings are kept, and the index is left unstaged. The catalogue merged cleanly and keeps both main's new entry and ours. A diff against the backup copies shows that every P1 line is present; the only differences are main's additions and the renumber.
- **Jest after C-1:** hashIP 12/12, track route 7/7, `catalogue.test.ts` **34/34** (main added one case), `catalogueDrift.guard` 26/26, `mockedRepositoryMethods.guard` 13/13, `classifyEnvironment` 67/67, `serialisation` 12/12. Wider run of `app/api/website`, `lib/admin/environment` and the website plugin executor: 20 suites, 435/435.
- **C-2:** section 8's catalogue header-note item has moved to its own P2 row.
- **C-3, ship drill step 1.** `npm run build` with **no `VERCEL_ENV`** (shell unset; this worktree has no `.env.local`), using the CI Build job's public `.invalid` placeholders and heap setting. It **exited 0**: "Compiled successfully" and 329/329 static pages, with no heap, OOM or V8 lines in the 789-line log. Typecheck: full `tsc --noEmit` (8 GB heap) ran to completion, with no heap, V8 or allocation-failure lines. The semantic pass ran (1409 TS2xxx errors repo-wide, of 1847 total, all pre-existing). **0 errors in the touched files.**

---

## 10. Test plan

All Jest, pure functions with fixture environments and an injected or mocked logger. None reaches the network.

### 10.1 `requiredEnv.test.ts`

- A fixture catalogue: `R/O/O` lands in production only, `R/R/O` in both, `O/O/R` and `X/X/O` in neither.
- The real catalogue: `NEXT_PUBLIC_APP_URL`, `STRIPE_WEBHOOK_SECRET` and `CRON_SECRET` are in the production list and not the preview list (the Preview exemptions); `IP_HASH_SALT` is in both.
- Lists are sorted and contain no duplicates.
- **Drift:** `requiredEnv.snapshot.json` deep-equals `deriveRequiredEnvNames()`. The failure message says to run `npm run env:required:snapshot`.

### 10.2 `requiredEnvBuildCheck.test.ts`

Each case gets a fresh `state` object, so the "already reported" flag never leaks between cases (SA N-2).

- `resolveDeployTarget`: `production` and `preview` map through; `development`, blank and unset give `null`; `NODE_ENV=production` with no `VERCEL_ENV` gives `null`.
- **Unknown value fails closed (SA B-3):** `VERCEL_ENV` set to an unexpected non-empty value resolves to `'production'`, and `checkRequiredEnvAtBuild` checks it against the **production** list (a name required only on Production is reported missing).
- `findMissingRequiredEnv`: unset, `''` and whitespace are missing; any non-blank value is present.
- **Clean deploy target writes the info line (SA B-2):** fully set production gives exactly one `info` call with `{ target: 'production', requiredCount: <length of the production list>, missing: [] }` and no `warn`; the same for a fully set preview with `target: 'preview'` and the preview list's count.
- **Missing names write the warn line (SA B-2):** production with two names missing gives exactly one `warn` call with `{ target: 'production', requiredCount, missing: [those two] }`, no `info` call, and nothing thrown; a second call with the same `state` writes nothing.
- Preview with `NEXT_PUBLIC_APP_URL`, `STRIPE_WEBHOOK_SECRET` and `CRON_SECRET` absent and the preview list present: the `info` line with empty `missing`, no `warn` (the Preview exemptions).
- Development and unset target: no log of any level, no throw.
- `log` is required: the module never builds a logger and requires nothing but its snapshot (a source check on the file's `require` calls).
- Enforce mode (P3): throws; the message names each missing name and the target.
- **No value leaks:** every present variable in the fixture holds a sentinel string. The serialised arguments of every log call, and the thrown message, contain no sentinel and no number equal to any sentinel's length.
- `require('@/next.config.js')` in a test that deletes `VERCEL_ENV` first and restores it after returns the object with `redirects` (SA N-1). The four existing redirect tests also keep passing, and are given the same clear-and-restore if they can pick up an ambient value.
- The catalogue drift guard passes with the new `PINNED_SITES` entry (SA B-1).

### 10.3 `WebsiteAnalyticsRepository.hashIP.test.ts`

- With `IP_HASH_SALT` set: 16 lowercase hex characters, deterministic; a different salt gives a different hash; an explicit `salt` argument wins over the variable.
- With it unset, empty or whitespace: returns `null`; one `error` log carrying the variable name and no value; a second call logs nothing more.
- A blank explicit `salt` argument with the variable unset also returns `null` (SA N-3). A short but non-blank salt is accepted (no minimum length, SA B-7).
- With it unset, the result is not the hash that `'default-salt'` would have produced (computed in the test).
- Source guard: the file contains no `default-salt` literal.

### 10.4 Track route

- `hashIP` mocked to return `null`: `trackPageView` receives `ip_hash: null` and the route answers 200 with `tracked: true`. Existing cases unchanged.

### 10.5 Before handover

Targeted Jest run of the files above plus `lib/admin/environment/__tests__` (catalogue tests and the drift guard) and the four redirect config tests. `npm run build` locally (no `VERCEL_ENV`), and typecheck filtered to touched files, checking the run did not die (CLAUDE.md ship drill step 1).

---

## 11. Open questions for SA

| # | Question | Dev recommendation |
|---|---|---|
| OQ-1 | **Where the check runs and how it gets the names.** (a) build, snapshot JSON + plain-JS check (D-4); (b) build, `next.config.js` loads `requiredEnv.ts` through tsx's scoped `require`; (c) runtime, `instrumentation.ts` with `experimental.instrumentationHook`, warn-only for ever because a throw there is an outage. The scope says "boot-time"; this plan reads "a deploy that refuses to start" as a build that refuses to finish | (a) |
| OQ-2 | After the flip, does **Preview** throw too, or only Production? Throwing on Preview blocks PR previews and staging when a Preview-required name is missing; warning only on Preview leaves staging half-configured | Both throw. Staging is a Preview and should be as strict as its column says |
| OQ-3 | **Existing `ip_hash` values (made with the public constant).** (a) Keep as is: past figures unchanged, the old values stay unprotected. (b) Set `ip_hash` to null on rows written before E1: removes them, but past unique-visitor figures change (in `getStats` each old window collapses to one `'unknown'` visitor). (c) Re-key each old value as a salted hash of the old hash with a separate secret: past distinct counts are preserved and the old values are no longer guessable; costs a one-off reviewed script run per database. In every case continuity between old and new rows breaks once. Raw IPs were never stored, so true re-hashing is impossible | (c) if past visitor figures matter to owners, otherwise (b). Either is a separate slice. Not (a) |
| OQ-4 | Does staging (Preview `main`) get its own `IP_HASH_SALT`, separate from PR previews, via a branch-scoped value? | Not needed if PR previews and staging write to the same database (one Preview value keeps their hashes consistent); DevOps to confirm in E0. Production must differ either way |
| OQ-5 | The build check logs with `require('pino')` directly, because `createLogger` is TypeScript. Acceptable, or should the warn be a thrown-and-caught message Next prints? | Pino directly, names only, `module` field set to match the `createLogger` shape |
| OQ-6 | P1 and P2 separate, or one PR? | Separate (small scopes, P1 has an env gate and P2 has none) |
| OQ-7 | The development-only seed route: pass its own salt so seeded visitors stay distinct without `IP_HASH_SALT` in `.env.local`, or leave it and document the variable for developers? | Leave it. Developers set the variable; no constant salt returns in any form |
| OQ-8 | Out of scope, for TL: `lib/utils/attribution.ts:152` has a second `hashIP` with a different salting scheme, used by the proposal and attribution paths. Review it under the same rule as a follow-up? | Yes, as its own item |
| OQ-9 | Widening, not in scope: should the check also refuse a `forbidden` name that is set on Production (for example `NODE_TLS_REJECT_UNAUTHORIZED`)? And should other entries be `R` now that `R` is enforced (for example `DELETION_RECEIPT_FINGERPRINT_KEY`, which the flags doc says to set on Production and Preview but the catalogue marks optional)? | Follow-ups, each needing its own env check first |
| OQ-10 | A-2b plans its own build check for `NEXT_PUBLIC_APP_URL` (unset, not `https://`, loopback). This check covers "unset". Should A-2b's shape checks move next to this check under `lib/config/`, or stay in `lib/utils/appUrlBuildCheck.js` as planned? | Keep A-2b as planned; both may report an unset value, which is harmless |

OQ-11 (a minimum salt length) is withdrawn: SA rejected it (B-7). There is no minimum length in code.

### 11.1 SA rulings (2026-11-29)

| # | Ruling |
|---|---|
| OQ-1 | (a): build time, committed snapshot plus a plain-JS check. Not a new pattern: it reuses the `entitlements:snapshot` shape (tsx generator in `scripts/`, committed JSON, Jest comparison in the required gate). The JSON lives under `lib/config/`, not `__tests__/`, because the build reads it (SA-approved). It carries **no `generated` date**: sorted names only, so the drift test is a plain deep-equal. (b) and (c) rejected |
| OQ-2 | After the flip, **Preview and Production both throw** |
| OQ-4 | One Preview value unless E0 shows staging and PR previews use different databases. Production always gets its own value |
| OQ-5 | Logger injected; check module dependency-free; `next.config.js` builds the Pino logger (B-4, section 4.3) |
| OQ-6 | **Three PRs, sequential, one open at a time** (section 6) |
| OQ-7 | Leave the seed route; name `IP_HASH_SALT` in the flags doc's developer `.env.local` note |
| OQ-10 | A-2b keeps its own file. For when A-2b is picked up: SA recommends `lib/config/appUrlBuildCheck.js` with this check's shape. Not work in this slice |
| OQ-11 | Rejected (B-7) |
| Gates | **G-1** gates P1 and **G-3** gates P3 (section 6); G-2 (P2) is SA, QA and the user's view of the diff |

### 11.2 Deferred to the user (not in this slice)

| # | Item | SA recommendation |
|---|---|---|
| 1 | **OQ-3:** the existing `ip_hash` values, in their own slice | (c): re-key each old value once as HMAC-SHA256 of the old hash, truncated to 16 hex, with a random key destroyed after the run; (b) acceptable where an environment holds only test traffic; not (a). Boundary: the time of the first deployment carrying the salt |
| 2 | **OQ-8:** the second `hashIP` in `lib/utils/attribution.ts`, reviewed under the same rule | Its own item |
| 3 | **OQ-9:** refuse `forbidden` names that are set; decide whether other names (for example `DELETION_RECEIPT_FINGERPRINT_KEY`) become required | Not approved for this slice; each needs an env check first |
| 4 | **The "unknown visitor" count:** `getStats` counts every null `ip_hash` as one `'unknown'` visitor (pre-existing, unchanged here, SA N-4) | User to decide whether it should change |

---

## 12. Risks

| # | Risk | Mitigation |
|---|---|---|
| R-1 | The flip stops a production release because a variable is missing | Intended. The live deployment keeps serving. G-3 gates the flip, so it should not happen by surprise |
| R-1b | The check is silently skipped on a deploy target (for example `VERCEL_ENV` not exposed to the build) | The clean case still writes an `info` line, so a skipped check shows as a missing line at G-3 (SA B-2). An unexpected `VERCEL_ENV` value is checked against the production list (SA B-3) |
| R-2 | A Preview-required name is scoped to branch `main` only, so PR previews fail after the flip | E2 and E3 include a PR preview build. The catalogue's single Preview column means "every preview branch" (noted in the catalogue header) |
| R-3 | P1 merges before the salt is set somewhere, and that environment stores null hashes, collapsing visitor counts | G-1 (task 5). The runtime error log and the warn line both name the variable |
| R-4 | Someone marks a name `R` and forgets the snapshot | The drift test fails the Jest gate with the command to run |
| R-5 | Someone marks a name `R` for Production before setting it in Vercel | Next production build fails (safe). The flags doc note says to set it first |
| R-6 | Next loads `next.config.js` several times in one build | Per-process flag; at worst a few identical lines. The G-3 probe reads for presence, not count |
| R-7 | `next.config.js` evaluated at runtime somewhere | The runtime has the same variables as the build that already passed, so it cannot newly fail |
| R-8 | The salt change splits visitor continuity once | Inherent; part of OQ-3 |
| R-9 | A value reaches a log | Names only by construction; sentinel tests (10.2, 10.3) |

---

## 13. Rollback

| What | How |
|---|---|
| P3 | Revert the PR (one constant). Builds go back to warning |
| P2 | Revert the PR. Nothing is stored, so nothing to clean |
| P1 | Revert restores the constant fallback, which reopens the issue. Preferred fix for a P1 problem is to set the variable. The `IP_HASH_SALT` value itself must not be rotated casually: each rotation splits visitor continuity again |
| Env | No env step needs undoing for a code revert |

---

## SA Review Notes

### SA Workplan Review

**Reviewed by SA — 2026-11-29**
**Verdict:** APPROVED WITH CHANGES. Implementation of P1 may start once B-1 to B-7 are written into this workplan. No PR is merged before its gate (G-1 to G-3) is recorded here.

The design is right. The build is the correct place for the check: a failed build never replaces the live deployment, which is the same reasoning SA accepted for A-2 D-5. Deriving the lists from the catalogue's columns makes the Preview exemptions data, which is what A9 asks for. The changes below close one guard failure the plan missed, one probe that could not fail, and the env-step format.

#### Blocking changes (write them into the plan before code)

| # | Change |
|---|---|
| B-1 | **The catalogue drift guard will fail as designed.** Section 4.1 says no guard entry is needed, but `next.config.js` is a scanned root file (`catalogueDrift.guard.test.ts`, `ROOT_FILES`), and `checkRequiredEnvAtBuild(process.env)` is a whole-object use of `process.env`, so G3-1f fails. Add one `PINNED_SITES` entry for `next.config.js`, kind `whole-object`, count 1, with a reason ("passes the environment to the required-env build check, which reads only the catalogue-derived names"). Add the guard file to section 8 (P2). The check module itself reads its `env` parameter and never `process.env`, so it needs no pin. Keep it that way. |
| B-2 | **E3 must use a probe that can fail.** Absence of a warn line proves nothing: the check could have been skipped, for example if `VERCEL_ENV` is not exposed to the build. On a deploy target the check always writes exactly one line. When nothing is missing it is an `info` line, `{ target, requiredCount, missing: [] }`, where `requiredCount` counts names and never measures a value. When something is missing it is the `warn` line. E3 then means "the info line is present with an empty `missing`" on each of the three builds. Tests in 10.2 pin both lines. |
| B-3 | **An unknown `VERCEL_ENV` fails closed.** If it is unset, skip (CI, local, Jest). If it is `development`, skip. If it is `production` or `preview`, use that list. Any other non-empty value uses the **production** list. This is the same direction as A-2 D-10. Add the case to 10.2. |
| B-4 | **OQ-5: inject the logger; keep the check module dependency-free.** `lib/config/requiredEnvBuildCheck.js` is CommonJS, `// @ts-check`, and requires only its snapshot. That matches A-2 N-8 for the sibling `appUrlBuildCheck.js`. `next.config.js` builds the logger (`require('pino')`, then a child with `module: 'RequiredEnvBuildCheck'`) and passes it as `log`. This is an accepted exception to CLAUDE.md rule 3, limited to `next.config.js`: `createLogger` is TypeScript and cannot be loaded there, and the line carries names only, so the missing redaction list is irrelevant. Say so in a comment at the call. No `console.*`. |
| B-5 | **Rewrite section 7 as `## Environment changes`, one template block per step (`env-change-protocol` §6), written by DO.** (a) Split E1 into **E1a Preview** (reversible write: the user approves in chat) and **E1b Production** (production tier: the user executes, including the Production redeploy). (b) Each block records its before-state: names and scopes only. (c) Undo. Before P1 merges, delete the variable and redeploy, which restores today's behaviour. After P1, write "No safe undo": removing the salt makes every new hash null, and rotating it belongs to the OQ-3 slice. (d) Each of E1a and E1b records the UTC time of the first deployment that carries the salt, because that is the boundary any OQ-3 slice needs. (e) E2 is one block per name per target, and the Production ones are executed by the user. (f) E0's findings go to the private record only (see B-6). With these fields in place, E1b is cleared for the user to execute before P1 merges. SA checks the written blocks against this list, and no full re-review is needed. |
| B-6 | **Public-repo wording.** The tracked text must not state an environment's current weakness. Reword the second Overview paragraph's current-state clause about the salt and D-5's "why" column so they make no claim about any environment's current state, for example "a target may be missing required names today, so the check ships warn-only first". E0 and E2 results, meaning which names are missing on which target, are kept in the private record. This workplan records only "done" with a date. The rest of the file is clean: no project refs, IDs, values, secret locations or personal paths. |
| B-7 | **OQ-11 rejected: no minimum salt length in code.** The build check would report the variable as set while the runtime discarded it, so hashes would go null and analytics would collapse with a green build. It also widens the scope. "At least 32 random characters" stays a procedure in E1a and E1b. |

#### Merge gates

| Gate | PR | Condition, recorded in this workplan before RM merges |
|---|---|---|
| G-1 | P1 | E1a and E1b probes show `IP_HASH_SALT` as Set on the running Preview `main` and Production deployments. RM checks the evidence rows before merging. |
| G-2 | P2 | None beyond SA, QA and the user's view of the diff. Warn mode cannot fail a build. |
| G-3 | P3 | B-2's info line, with an empty `missing`, on **a Production build that already contains P2**, on staging, and on one PR preview. If Production deploys from a release branch by then, the Production half of G-3 waits for the release that carries P2. Do not flip on staging evidence alone. |

#### Rulings on the open questions

| # | Ruling |
|---|---|
| OQ-1 | ✅ (a). (b) is rejected because it puts a dev tool into every build's load path and is a new pattern. (c) is rejected as A-2 D-4 rejected it: `instrumentation.ts` on 14.2 is a new pattern, and a throw there is an outage. **Is the snapshot a new pattern (rule 7)? No.** It reuses the `entitlements:snapshot` shape: a tsx generator in `scripts/`, committed JSON, and a Jest comparison in the required gate. The one difference is that the JSON is consumed by the build, so it lives under `lib/config/` and not `__tests__/`. That difference is SA-approved here. The snapshot carries no `generated` date: it holds the sorted names only, so regenerating with no change gives no diff and the drift test is a plain deep-equal. |
| OQ-2 | ✅ Both targets throw after the flip. The lists are the catalogue's columns, so this is consistent with A-2b throwing only for Production: that check concerns one name that is optional on Preview. It recovers by itself: a revert of P3 builds green on its own preview. |
| OQ-3 | **Recommendation (its own slice; the user decides):** (c). Re-key each old value once as HMAC-SHA256(old hash), truncated to 16 hex, using a random key that is **destroyed after the run**. No new secret is kept, past distinct counts survive, and the old values stop being reversible. The boundary is the E1 deployment time (B-5 d). If an environment holds only test traffic, (b) is simpler and acceptable. Not (a): a hash made with a public constant gives the stored value no protection. |
| OQ-4 | ✅ One Preview value unless E0 shows that staging and PR previews use different databases. Production always gets its own value. |
| OQ-5 | See B-4. |
| OQ-6 | ✅ Separate and **sequential**: P1, then P2, then P3, with one PR open at a time and each opened only when the one before it has merged (P1 after G-1 is satisfiable). That is three small PRs spread over the slice, which is what pacing asks for. Combining P1 and P2 would join two goals behind one env gate. |
| OQ-7 | ✅ Leave the seed route. No constant salt in any form. Add `IP_HASH_SALT` to the developer `.env.local` note in the flags doc. |
| OQ-8 | Not this slice. Follow-up for the user (below). |
| OQ-9 | **Not approved: it widens the scope.** Recorded as a follow-up for the user to decide. |
| OQ-10 | A-2b keeps its own file. Recommendation for when A-2b is picked up: place it at `lib/config/appUrlBuildCheck.js`, with this check's shape (pure, `env` passed in, `log` injected, the same skip and fail-closed rules), so that `next.config.js` composes two siblings and not two styles. That is recorded for A-2b and is not work in this slice. Whichever lands second rebases the `next.config.js` call. Both reporting an unset `NEXT_PUBLIC_APP_URL` is harmless. |
| OQ-11 | Rejected (B-7). |

#### Non-blocking notes

- **N-1.** Every test that requires `next.config.js` must not depend on an ambient `VERCEL_ENV`. A developer's pulled `.env.local` can carry one. The new 10.2 test deletes and restores it. Confirm the four existing redirect tests do not pick one up, and if they can, clear it in their setup.
- **N-2.** The per-process "already reported" flag needs a test-only reset, or must be passed in as state, so that 10.2's "second call writes nothing" case does not leak into other cases.
- **N-3.** `hashIP`: an explicit `salt` argument that is blank counts as absent, the same as the variable. Check `catalogue.test.ts` for any assertion that `IP_HASH_SALT` is optional, and update it in P1.
- **N-4.** D-8 is approved: a null hash and one error per process, never a throw and never a fallback. `getStats` counting every null as one `'unknown'` visitor is pre-existing behaviour and is not changed here (see the follow-ups).
- **N-5.** Ship drill step 1 applies to each PR: `npm run build` with no `VERCEL_ENV` stays green, the CI Build job is untouched, no test reaches the network (all of section 10 is pure), and the typecheck is filtered to the touched files.

#### Follow-ups for the user (not in this slice)

1. OQ-3: deal with the old hashes, in its own slice (recommendation above).
2. OQ-8: the second `hashIP` in `lib/utils/attribution.ts`, reviewed under the same rule.
3. OQ-9: refuse `forbidden` names that are set, and decide whether other names (for example `DELETION_RECEIPT_FINGERPRINT_KEY`) should become required. Each needs an env check first.
4. `getStats` treats all null hashes as one visitor. Decide whether that should change.

#### Approval

[x] Workplan approved with changes B-1 to B-7. P1 may proceed once they are written in. Merges follow G-1 to G-3.

### SA Code Review: P1 (2026-11-29)

**Code Review by SA — 2026-11-29**
**Verdict:** CODE APPROVED WITH CONDITIONS. P1 may go to QA now. C-1 to C-3 are done before RM commits. **P1 does not merge before G-1** (finding 10).

Reviewed `git diff e91986b1` plus the new test file. SA re-ran the suites: hashIP 12/12, track route 7/7, `catalogue.test.ts` 33/33, `catalogueDrift.guard` 26/26, `mockedRepositoryMethods.guard` 13/13, and the wider run (`app/api/website`, `lib/admin/environment`, the website plugin executor) 21 suites, 446/446. The full `tsc` was not re-run by SA. Dev's run is accepted for review, and RM re-runs it under C-3.

#### Conditions (before RM commits)

| # | Condition |
|---|---|
| C-1 | **Flags doc version collision with `main`.** `origin/main` has moved, and it already holds a **1.19.0** row dated 2026-11-29 (issue reporting 1.2b) in the same header and Change History lines. A trial three-way merge gives one conflict in `docs/FEATURE_FLAGS.md`. `catalogue.ts` and `catalogue.test.ts` merge cleanly. Bring the branch up to date with `main`, keep both rows, and renumber this one **1.20.0** in the header and the row. Then re-run the catalogue suites, because `main` added an entry to the catalogue. Priority: Medium |
| C-2 | **Section 8 still lists the catalogue header note under P1.** Move that part of the `catalogue.ts` row to P2, so the P2 checklist carries it (see finding 8). Doc only. Priority: Low |
| C-3 | **Ship drill step 1 is not yet evidenced.** Section 9.1 records Jest and `tsc`, but no `npm run build` (section 10.5, N-5). Run it once after C-1, with no `VERCEL_ENV`. Re-run the typecheck filtered to the touched files, and confirm the run did not die. Priority: Medium |

#### Code Review Comments

1. `lib/repositories/WebsiteAnalyticsRepository.ts:137`: verified as reported. The return type is `string | null`, and the fallback is gone. Blank (unset, `''`, whitespace) counts as absent for both the argument and the variable (N-3). A non-blank salt is used untrimmed, so existing salts hash the same. There is no length rule (B-7). The once-per-process flag is in place. ✅
2. **No value in any log.** The only new log is `logger.error({ variable: 'IP_HASH_SALT' }, …)`, which carries a name, no value, no length, no IP and no hash. The test serialises the calls and asserts there is no IP and no digit. ✅
3. **Rules 1, 3 and 6.** Rule 1: `hashIP` is a pure helper that was already exported from this file, and no DB access was added. Rule 3: it uses the file's existing `createLogger`, context first, and there is no `console.*` in any touched file (counted: 0, 0, 0). Rule 6: there is no `any`. The test's `Record<string, unknown>` and the typed `jest.fn<string | null, [string, string?]>` are fine. ✅
4. **Ruling: the test-only export `resetMissingIpHashSaltReportForTests()` is acceptable.** It is the established shape in `lib/`, with about ten precedents, among them `resetCreditValueLogForTests` in `chargeResolver.ts`, which is the same "log once" flag. It is the N-2 option SA already offered. `jest.isolateModules` per test would be heavier and gain nothing. The only condition is that it is never called from non-test code, and today it is not. A `__` prefix is optional style. ✅
5. **`'default-salt'` is gone.** `git grep` finds no match anywhere in the worktree. It is pinned two ways: a source guard on the repository file, and a test asserting the no-salt result is not the old constant's hash. ✅
6. **Other callers and `ip_hash` consumers: nothing assumes non-null.** The seed route stores `string | null` into an already-nullable field (OQ-7, unchanged). `app/api/proposal/[token]/route.ts` imports the *other* `hashIP` from `lib/utils/attribution.ts` (OQ-8), so it is unaffected. Readers of `website_page_views.ip_hash`: `getStats` and its sibling map `null` to `'unknown'` (lines 357 and 636). The daily and channel buckets skip nulls (441, 758). `InsightRepository` and `BaseDetector` count each `session_id || ip_hash`-less row as anonymous. All of these are null-safe, so no change is needed. Priority: none
7. **For the deferred "unknown visitor" follow-up only (no scope change):** `AcqTrafficDropDetector.ts:105-106` builds `new Set(ip_hash)`, so all nulls collapse into one "visitor", the same class as `getStats`. Add it to follow-up 4's list so the user's decision covers both. Priority: Low (note)
8. **Ruling: deferring the catalogue header note to P2 is correct.** In P1, nothing reads `required` except the admin page's display, so a note saying it "drives the build check" would be false in the tracked file for the life of P1. It lands with P2, where it becomes true. C-2 records it. ✅
9. **Flags doc file name: correct.** Git tracks only `docs/FEATURE_FLAGS.md`. The diff edits it in place and creates no second file in any case. CLAUDE.md's link `/docs/feature_flags.md` is lower case. That link is broken on a case-sensitive host, but it predates P1, so it stays out of scope here; it is for TL to route. The new section follows the `DELETION_RECEIPT_FINGERPRINT_KEY` "Env secret (not a flag)" precedent. Putting the developer `.env.local` note inside it, and not in the flags-only `### Development (.env.local)` block, satisfies OQ-7 without placing a secret name among flag defaults. ✅
10. **G-1 is the merge gate for P1. Here is how RM proves it.** (a) The E1a and E1b Evidence rows, "First deployment carrying the salt (UTC)" rows and Date rows in `## Environment changes` are filled, and each records all three probe parts. (b) RM re-checks parts (a) and (b) read-only, with no decrypt: one `IP_HASH_SALT` row for exactly Preview and one for exactly Production, both Sensitive, and each target's probed deployment created **after** its row was saved (Production's also Current). (c) Part (c), the admin Environment page chip showing **Set** on each probed deployment, comes from the user, since it needs an admin session. RM quotes the date in Commit Info. (d) The PR may open before G-1, but **auto-merge stays off** (manual gate), and the merge waits for the user's OK. Priority: High (gate)
11. **Public repo.** The diff and the workplan carry no project refs, deployment hosts, IDs, values, secret locations or personal paths. The flags doc names the variable and the procedure only. ✅
12. **Tests are meaningful.** Restoring any fallback fails four cases: the three no-salt cases and the source guard. The route test's null case is paired with a control, so a mock stuck on `null` cannot pass both. Nothing reaches the network. ✅

#### Optimisation Suggestions

- None blocking. Optional: a `__` prefix on the reset export, to match the half of the precedents that use it.

#### For QA

- Re-run the five suites above, plus the catalogue suites **after C-1** (main added a catalogue entry).
- Post-deploy probe, owed after P1 reaches each target (it can fail): that target's runtime logs carry **no** "IP hash salt not configured" line once a real page view has arrived, and a new `website_page_views` row has a non-null `ip_hash`. Read names and nullness only, never the hash value.

### Code Approved for QA: Yes (with conditions C-1 to C-3 before commit; merge only after G-1)

---

## QA Testing Report

**QA — 2026-11-29 (P1 only; P2 and P3 not built)**
**Test mode:** full
**Strategy used:** A (Jest unit: `hashIP`, catalogue) and B (route handler with mocked seams), plus QA scratch tests run against a copy of `main`'s pre-P1 repository for a before/after hash comparison. The scratch files were deleted after the run, and `git status` afterwards lists the same 8 entries as before.
**Focus:** api, security, schema (catalogue)
**Skipped:** live post-deploy probe. It is owed after G-1 and the deploy (below), and QA does not run it.
**Input source:** prompt keywords (TL brief) and SA's "For QA" list

### Test Coverage
| # | Check | Tested? | Result | Notes |
|---|---|---|---|---|
| 1 | Suites re-run after C-1 | ✅ | Pass | hashIP 12/12, track route 7/7, `catalogue.test.ts` **34/34**, `catalogueDrift.guard` 26/26, `mockedRepositoryMethods.guard` 13/13 (92/92). Wider run of `app/api/website`, `lib/admin/environment` and `lib/server/website-plugin-executor.test.ts`: **20 suites, 435/435**. The drop from the earlier 21/446 is explained: the hashIP suite (12) sits outside those paths, and main added 1 catalogue case (446 − 12 + 1 = 435). |
| 2a | Salt unset, `''`, `'   '` (and `'\t\n '`) gives null and exactly one error | ✅ | Pass | The first argument is strictly `{ variable: 'IP_HASH_SALT' }` with that one key, then one string message, and no other log at any level |
| 2b | A second call logs nothing more | ✅ | Pass | Further calls, including a blank explicit salt, add no log |
| 2c | A valid salt hashes the same as before P1 | ✅ | Pass | Compared with `main`'s pre-P1 `hashIP` for 5 salts (sentinel, `'x'`, padded `' padded '`, 64 chars, non-ASCII) × 7 IPs (v4, v6, empty, 300 chars, Hebrew), for both the env and the explicit-argument paths: identical, deterministic, 16 lowercase hex. A padded salt is used untrimmed, as before. The only change, by design (N-3), is that a whitespace-only explicit argument now counts as absent |
| 2d | The `'default-salt'` path is gone | ✅ | Pass | With no salt, every IP gives null. None equals sha256(ip + `'default-salt'`) or the pre-P1 output, and the baseline file confirms the old fallback really produced that hash |
| 2e | No value in any log | ✅ | Pass | Sentinel salt and IPs across the set, missing and explicit paths. The serialised calls to every log level contain no salt, no part of it, no IP, no hash, no salt length, and no digit at all |
| 3 | Track route with no salt (real `hashIP`, not mocked) | ✅ | Pass | Unset, `''` and `'   '`: two beacons both answer 200 `{ success: true, tracked: true }`, both views are recorded with `ip_hash: null`, there is one salt error across the two, and no IP appears in the logs. With a salt: 200, a 16-hex hash, and no salt, IP or hash in the logs. With no IP header: 200, `ip_hash` null, and `hashIP` is not reached. **A thrown `hashIP`:** `hashIP` has no throwing path (string trim, a Pino call, sha256 of a string; QA checked odd inputs and none throw). A forced throw does reach the route's existing catch and answers 500. That is unchanged from before P1, and P1 adds no throw, so it is not a P1 bug (see Edge Cases) |
| 4 | `resetMissingIpHashSaltReportForTests` is called only from tests | ✅ | Pass | Whole-tree grep: the definition in the repository, and the only caller is `WebsiteAnalyticsRepository.hashIP.test.ts`. The other hits are workplan text |
| 5 | `'default-salt'` is absent from `lib/` and `app/` | ✅ | Pass | The only hits in `lib/` are the hashIP test's two intended references (the comparison hash and the source guard). Nothing in `app/` or in non-test code. Elsewhere it appears only in this workplan |
| 6 | Flags-doc merge | ✅ | Pass | The header says 1.20.0. The 1.20.0 row is above 1.19.0, each appears once, and main's 1.19.0 row is byte-identical to `9ba7a890`. `git diff --check` is clean. No conflict markers are in any diffed or new file. The only markers in the tree are in `archive/CLAUDE_BACKUP_1406.md`, which is tracked on main as is and unchanged here (pre-existing, not P1) |
| 7 | No whole-file line-ending churn | ✅ | Pass | `git diff --numstat` is identical with and without `--ignore-cr-at-eol` (26/1, 2/0, 16/1, 12/0, 2/1, 41/3). Every touched file is uniformly CRLF, as on main, and both new files are CRLF throughout |
| 8 | Privacy of the added lines | ✅ | Pass | The scan of added lines and both new files found no project refs, hosts, deployment or team IDs, keys, tokens, emails or personal paths. The only URL text is `https://` in an OQ-10 sentence. The test IPs are RFC 5737 documentation addresses |
| 9 | Post-deploy probe | ⬜ | Owed | Recorded below. Not run |
| — | `console.*` in touched files | ✅ | Pass | 0, 0 and 0 in the route, the catalogue and the repository |
| — | Other `hashIP` callers | ✅ | Pass | The seed route (null-safe, OQ-7) and the track route. `app/api/proposal/[token]` uses the other `hashIP` in `lib/utils/attribution.ts` (OQ-8), so it is unaffected |

### Issues Found

#### Bugs (must fix before commit)
None.

#### Performance Issues (should fix)
None. The missing-salt path adds one boolean check, and the log happens once per process.

#### Edge Cases (nice to fix)
1. **A throw inside `hashIP` would answer 500.** The call sits inside the route's single try/catch, so a forced throw answers 500 and records no view. Today `hashIP` cannot throw, and this behaviour predates P1, so it is not a P1 defect and needs no change in this slice. If `hashIP` ever gains a throwing step, wrap the call so that the beacon stays 200 with `ip_hash` null (the D-8 intent). Severity: Low.

### Owed live check (post-deploy, per target; QA did not run it)
Run this on each target (staging, meaning the Preview deployment of `main`, and Production) only after E1a and E1b (G-1) and after P1 has deployed there. It reads names and nullness only, never a hash or salt value.
1. Send one real page view to a published page on that target (a browser visit, which fires the beacon).
2. **Logs:** that target's runtime logs for the deployment carrying P1, from its creation time onward, contain **no** `IP hash salt not configured` line and no `variable: 'IP_HASH_SALT'` error. The probe can fail: on a target where the salt did not reach the running deployment, the first page view writes that line.
3. **Row:** the newest `website_page_views` row for that page, created after the deployment's creation time, has `ip_hash IS NOT NULL`. Select `ip_hash IS NOT NULL` as a boolean, never the column itself. The probe can fail: with no salt, the row is stored with null.
4. Record the target, the deployment creation time (UTC), the check time (UTC), and pass or fail for parts 2 and 3. An absent log line counts only if part 3 also passes on a row created after the deployment.

### Test Outputs / Logs
```text
hashIP 12/12 · track route 7/7 · catalogue 34/34 · catalogueDrift.guard 26/26 · mockedRepositoryMethods.guard 13/13
Test Suites: 5 passed, 5 total — Tests: 92 passed, 92 total
Wider (app/api/website, lib/admin/environment, website-plugin-executor): Test Suites: 20 passed — Tests: 435 passed
QA scratch (deleted): Test Suites: 2 passed — Tests: 24 passed (observation: forced hashIP throw → 500, pre-existing)
git diff --check: clean · numstat identical with --ignore-cr-at-eol
```

### Final Status
- [x] All acceptance criteria pass for P1. Ready for commit once SA conditions C-1 to C-3 are recorded as done (section 9.1). **No merge before G-1**, and auto-merge stays off.
- [ ] Issues found. Dev must address before commit

---

## Commit Info

_RM to populate._

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-11-29 | Workplan created | Dev: analysis, two-part design (build check from the catalogue, salt fallback removal), three PRs, env steps E0 to E5, 11 open questions for SA. No code written |
| 2026-11-29 | SA workplan review | APPROVED WITH CHANGES: B-1 to B-7, merge gates G-1 to G-3, rulings on OQ-1 to OQ-11, follow-ups for the user |
| 2026-11-29 | SA changes folded in (Dev) | B-1 `PINNED_SITES` entry for `next.config.js` and the corrected 4.1 note; B-2 the clean `info` line and E3/G-3 probe; B-3 unknown `VERCEL_ENV` fails closed to the production list; B-4 dependency-free check, logger built in `next.config.js` as the rule 3 exception; B-5 section 7 left for DevOps with a pointer; B-6 neutral wording in the Overview and D-5; B-7 OQ-11 dropped. Rulings in 11.1, deferred items in 11.2, gates in section 6, tests in 10.2 and 10.3. Still no code |
| 2026-11-29 | Section 7 rewritten as `## Environment changes` (DO, SA B-5) | One `env-change-protocol` block per step: E0; E1 split into E1a Preview (reversible) and E1b Production (user executes, incl. the redeploy; cleared to run before P1 merges), each with a before-state go/no-go, an undo ("No safe undo" after P1), a three-part probe that can fail, and the UTC time of the first deployment carrying the salt; the shared salt-generation procedure (Sensitive, typed into the dashboard only, history and clipboard warnings); E2 as a per-name, per-target template filled in the private record; E3 to E5 as blocks; the throwaway-branch probe dropped in favour of the 10.2 enforce tests. The old E1 probe's sentence about an environment's prior state removed (SA B-6). E0 partial run done; findings in the private record only. No platform changed |
| 2026-11-29 | P1 implemented (Dev) | `hashIP` has no fallback salt: blank or unset returns `null` and logs one error naming `IP_HASH_SALT`; catalogue entry to `exp('R', 'R', 'O')`; hashIP tests (12), track route null-hash cases, catalogue pin, flags-doc section. Jest and filtered typecheck clean (section 9.1). Not committed; P2 and P3 not started |
| 2026-11-29 | SA code review: P1 | CODE APPROVED WITH CONDITIONS. C-1: merge `main` and renumber the flags-doc row to 1.20.0 (1.19.0 collision, one conflict); C-2: move the catalogue header note to P2 in section 8; C-3: `npm run build` and filtered typecheck after C-1. Rulings: test-only reset export accepted; header-note deferral to P2 accepted. No `ip_hash` consumer assumes non-null; `AcqTrafficDropDetector` added to follow-up 4 as a note. G-1 proof steps for RM recorded; no auto-merge. SA re-ran the suites: 12, 7, 33, 26, 13; wider 446/446 |
| 2026-11-29 | SA P1 conditions C-1 to C-3 (Dev) | C-1: branch fast-forwarded to `origin/main` (`9ba7a890`) after a full backup. P1 re-applied with `git apply --3way`, with one flags-doc conflict resolved: main keeps 1.19.0, this slice is 1.20.0. Catalogue suites re-run. C-2: catalogue header note moved to P2 in section 8. C-3: `npm run build` with no `VERCEL_ENV` exit 0; typecheck 0 errors in touched files, no OOM (section 9.1). Not committed |
| 2026-11-29 | QA: P1 | PASS, no bugs. Suites 12, 7, 34, 26 and 13; wider run 20 suites, 435/435. Scratch checks (deleted): missing salt gives null and one name-only error; same hashes as pre-P1 for a given salt; no `'default-salt'` path; sentinel salt, IP and hash absent from every log; the route answers 200 with `ip_hash` null on the real `hashIP`. Reset export called from tests only, flags-doc 1.19.0 row intact under 1.20.0, no markers, no line-ending churn, privacy clean. One Low edge case (a hypothetical throw inside `hashIP` would 500; pre-existing). Post-deploy probe recorded as owed. Not committed |
