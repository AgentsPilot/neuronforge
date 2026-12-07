# Workplan: Identity Sweep Slice A — the repo-wide identity guard and its CI run

> **Last Updated**: 2026-12-07

## Overview

Slice A of the [API identity-hardening sweep](/docs/workplans/IDENTITY_SWEEP_WORKPLAN.md) adds the
structural guarantee the sweep was meant to end with: a static guard that fails when a route takes the
caller's identity from the request (a user-id header, a body `userId`, a query `?userId=`) instead of
from the session, plus a CI run of that guard and of the older security guards. The design was approved
in 2026-09 (sweep workplan § Guard design, § CI design, SA conditions G1–G9). Every gated row has since
been fixed and merged, so this plan re-verifies the design against today's `main` and records what
changed. The plan was approved with changes (SC-1 to SC-11) and **is now built**: the guard, the
shared walker, the runner and the workflow step exist, uncommitted, and SA and QA have reviewed
them (see [Implementation](#implementation-dev--2026-12-06) and
[Post-review changes](#post-review-changes-dev--2026-12-06)).

**Developer:** Dev · **Reviewer:** SA · **Date:** 2026-12-06
**Branch:** `fix/identity-sweep-slice-a-guard`, cut from `origin/main` 323a30d3
**Requirement:** none. This is the sweep's Slice A, per SA's Q5 ruling in the sweep workplan
**Status:** ✅ Merged (PR #751, merge commit bd89aef8, 2026-12-06). Blocking proven 2026-12-07; see [After merge](#after-merge-2026-12-07)

---

## Table of Contents

- [Scope and non-goals](#scope-and-non-goals)
- [What changed since the 2026-09 design](#what-changed-since-the-2026-09-design)
- [Facts re-verified today](#facts-re-verified-today)
- [Findings for SA before task 2](#findings-for-sa-before-task-2)
- [Guard rules as they will be built](#guard-rules-as-they-will-be-built)
- [Allow-list contents](#allow-list-contents)
- [Fixtures](#fixtures)
- [Corpus negative control](#corpus-negative-control)
- [Mutation-control plan (G8)](#mutation-control-plan-g8)
- [Proving the suites ran (G7)](#proving-the-suites-ran-g7)
- [CI design and runtime](#ci-design-and-runtime)
- [Task A13: the B1 per-family guard](#task-a13-the-b1-per-family-guard)
- [Files to create / modify](#files-to-create--modify)
- [Task list](#task-list)
- [Test plan](#test-plan)
- [Risks and rollback](#risks-and-rollback)
- [Open questions for SA](#open-questions-for-sa)
- [User steps](#user-steps)
- [SA Review Notes](#sa-review-notes)
- [Implementation (Dev) — 2026-12-06](#implementation-dev--2026-12-06)
- [QA Testing Report](#qa-testing-report)
- [Post-review changes (Dev) — 2026-12-06](#post-review-changes-dev--2026-12-06)
- [Commit Info](#commit-info)
- [After merge (2026-12-07)](#after-merge-2026-12-07)
- [Change History](#change-history)

---

## Scope and non-goals

**In scope**

| Item | Notes |
|---|---|
| A shared source-file walker in `tests/helpers/` (G2) | See [G2 today](#g2-today-which-helpers-are-shared) |
| The identity guard, rules I1–I3 | Every route file in the repo (G1), not only `app/api/**` |
| Allow-list, caps, input floors, PERMANENT / PARKED split | Starts with only the § D entries that actually trip the scan |
| Fixtures: five false-positive shapes and the RF1 false-negative shape | Plus the CR1 fixtures for the dead-route guard |
| Corpus negative control and mutation controls | G7, G8 |
| `test:security-guards` and a run-count check | G7 |
| The CI run | Placement goes back to SA, because the facts behind G9 changed |
| CR1 on `dead-plugin-routes-removed.guard.test.ts` | Due "when this guard joins `test:security-guards`" (sweep workplan, Slice 0 follow-ups) |
| Task A13 | Keep or delete the B1 per-family guard |

**Non-goals**

| Not doing | Why |
|---|---|
| Any route behaviour change | This slice adds tests and CI only. A route that trips a rule is a [finding for SA](#findings-for-sa-before-task-2), not something fixed here |
| Rule I4 | Stays PARKED (G6). Revisit once the Q8 ticket has produced a triaged list |
| Resource-id ownership (the Q8 class) | Different defect class, different rule |
| `console.*` conversion | This slice edits no route or library file |
| Client components that still send the legacy header | Out of scope by construction: the guard reads route files |

---

## What changed since the 2026-09 design

| 2026-09 plan | Today | Effect on this slice |
|---|---|---|
| A2: allow-list the open routes as PARKED | Every gated row is fixed and merged: Slice 0 (PR #86), B1/B2 (#725), rows 16–19 (#736), B6/B8 (#746) | **A2 is obsolete.** No PARKED route exemption |
| A11: delete four exemptions, lower caps by 4 | Nothing to delete | **A11 is obsolete** |
| B7: delete the remaining exemptions | Nothing remains | **B7 collapses into this slice**; tick it when this merges. B9 is this slice's [test plan](#test-plan) |
| Five § D public routes, five exemptions | Only one of the five trips the scan | Allow-list starts with **one** PERMANENT entry |
| The two older guards "have never once run in CI" | The Jest PR gate (added since) runs them inside the required `Gate tests (jest)` check | The CI question changes; see [CI design](#ci-design-and-runtime) |
| G2: extract `stripComments` from the admin guard | Already done; one canonical copy in `tests/helpers/source-scan.ts` | Only the file walker is still duplicated |
| G9: Node 18 | The admin guard still pins 18; the Jest gate and four other workflows use `.nvmrc` (22) | [SQ-3](#open-questions-for-sa) |
| Four route files outside `app/api` | Two remain (`app/go/[code]`, `app/oauth/callback/[plugin]`); the other two were deleted and are pinned by the dead-route guard | G1 triage is two files |

---

## Facts re-verified today

All on `origin/main` 323a30d3 unless stated.

### Route files and scope (G1)

| Fact | Evidence |
|---|---|
| 520 route files; 518 under `app/api`, 2 outside | `git ls-files` filtered to route basenames; the prototype walk agrees |
| Outside `app/api`: `app/go/[code]/route.ts`, `app/oauth/callback/[plugin]/route.ts` | `find app lib components hooks -name 'route.*'` |
| No `pages/` or `src/` directory | `ls` |
| `app/oauth/callback/[plugin]/route.ts` takes the user from `getUser()` (`:310`) and requires the `state`'s user id to match it (`:323`) | Read |
| `app/go/[code]/route.ts` reads `smartLink.user_id` (`:79`), a database row, and calls `getUser()` (`:155`) | Read |

### Session sources (I2) against today's code

| Candidate | Defined at | Route files calling it | Proposal |
|---|---|---|---|
| `getUser(` | `lib/auth.ts:120` (also `supabase.auth.getUser`) | 344 | Keep |
| `requireAdmin(` | `lib/admin/requireAdminRoute.ts:63` | 86 | Keep |
| `resolveActingUserIdentity(` | `lib/server/route-identity.ts:69` | 7 | Keep |
| `handleClientAuditWrite(` | `lib/audit/clientAuditWrite.ts:61` | 2 | Keep |
| `testSurfaceRouteGate(` | `lib/security/testSurfaceGate.ts:72`, wraps `requireAdmin` | 5 | **Add** |
| `verifySignatureAppRouter(` | QStash | 1 | Keep (machine authentication) |
| `constructWebhookEvent(` | `StripeService`, wraps `stripe.webhooks.constructEvent` | 1 | **Add**; the design named `constructEvent` |
| `constructEvent(` | — | 0 | [SQ-5](#open-questions-for-sa) |
| `createAuthenticatedServerClient(` | `lib/supabaseServerAuth.ts:16` | 30, each of which also calls `getUser(` | Propose **drop**: creating the cookie client is not verifying a session, and dropping it changes no result today |
| `requireAdminPage(` | `lib/admin/requireAdminPage.ts:103` | 0 | **Exclude.** A page gate; admin guard R1 already requires `requireAdmin` in routes |
| `resolvePublicOwner(` | `lib/business-os/publicOwner.ts:69` | 5 | **Exclude, deliberately.** It finds the business behind a public subdomain or user code: a *target*, never the caller |
| `isAuthorizedCronRequest(` | `lib/cron/cronAuth.ts:42` | 28 | Pending SA: [findings](#findings-for-sa-before-task-2) |

### Rule baselines on today's tree

Measured with a throwaway prototype of the rules below, kept outside the repository and never
committed, built on the shared `stripComments`, `blankStringLiterals`, `literalSpanAt`, `matchParen`
and `findBodyBrace`.

| Rule | Findings today |
|---|---|
| I1, header call shape (G3) | **0** in route files; also 0 across `app`, `lib`, `components`, `hooks` and `middleware.ts` |
| I1b, header-shaped literal anywhere except as a `.has(` argument | **0** (the one literal is `audit/query:38`, a `.has(` boolean: false-positive shape 3) |
| I2, a read in a file with no session source | **3**: `website/booking/intake:60` (§ D, expected) and two cron routes (see [findings](#findings-for-sa-before-task-2)) |
| I3, a helper returning a request identity | **0** |

**Retro-recall check.** The same prototype, run over a `git archive` of the pre-sweep base 461a3fbc,
flags every request-identity row the sweep fixed (inventory rows 1–20 and 40, RF1, and the deleted
`api/oauth/token`). It does not flag the three cases the guard header must name as out of reach: an
email-keyed lookup, a route that takes no identity at all (I4/Q8 territory), and an identity inside an
opaque parameter (G5).

**One false positive found and designed out.** The first prototype resolved request-sourced variables
file-wide and flagged `app/api/public/newsletter/subscribe/route.ts`: `const data = parsed.data` in
`POST` and an unrelated `const { data } = await …findBySubdomainAny()` in a helper share a name.
Resolving variables within the **outermost enclosing function** only removes it. It becomes
false-positive fixture 4b.

### G2 today: which helpers are shared

| Fact | Evidence |
|---|---|
| The canonical `stripComments` is `tests/helpers/source-scan.ts:377` | Its header records the move and the bug it fixed |
| The admin guard **imports** it (`lib/admin/__tests__/admin-authz-surface.guard.test.ts:145-149`) and re-exports it (`:161`) for its unit tests (`:854` onwards); it has no copy of its own | Read |
| 26 other test files import from the same helper, including the B1 guard | `grep -rn "from '@/tests/helpers/source-scan'"` |
| **Still duplicated: the file walker.** The admin guard's `walk` (`:465`) carries the QA D3 fix (`SKIP_ANY_DEPTH` / `SKIP_AT_ROOT_ONLY`, `:188-189`) and an independent `listEveryFileUnconditionally` (`:493`), with D3 tests at `:671-687`. `dead-plugin-routes-removed.guard.test.ts` has its own `walk`, whose `SKIP_DIRS` (`:81`) skips `build`, `dist` and `coverage` at every depth, the pattern D3 removed | Read |

No stripper extraction is needed. Commit 1 extracts the **walker**, for the reason G2 gave about the
stripper: another copy of "which directories count" is how the D3 class comes back.

### The two older guards and the B1 guard

| Fact | Evidence |
|---|---|
| Both older guards exist at the paths the design names | `ls app/api/plugins/__tests__/` |
| All three pass on `main` | `npx jest <3 paths> --ci`: 3 suites, 43 tests (egress 6, dead-route 8, B1 29) |
| All three already run in CI: the Jest PR gate collects them, none is quarantined, and the latest `main` push's shard results record all three as passed | `npx jest --config jest.gate.config.js --listTests`; `.github/ci/jest-quarantine.json`; the run's shard artifacts |
| So the 2026-09 "never once run in CI" line is **superseded** and must not be repeated in any header | — |

### CI configuration

| Fact | Evidence |
|---|---|
| `admin-authz-guard.yml`: Node `'18'` via `env.NODE_VERSION` (`:146`); `actions/checkout@v4` with `fetch-depth: 2` (`:159`); `actions/setup-node@v4` with `cache: 'npm'` (`:198`); `npm ci`; `contents: read` (`:137`); cancel-in-progress concurrency (`:141-143`); job `Admin authz surface guard` (`:151`); 15-minute timeout (`:154`) | Read |
| Its triggers: `push: [main]`, `pull_request: [main, production]`, `merge_group: checks_requested`, `workflow_dispatch` (`:122-135`) | Read. The `production` and `merge_group` triggers were added after the design |
| `tests.yml`, `build.yml`, `bos-entitlements.yml`, `bos-llm-typecheck.yml` and `claude-description-guard.yml` use `node-version-file: '.nvmrc'`; `.nvmrc` is `22` | `grep -n node-version .github/workflows/*.yml` |
| `.github/ci/non-deploying-change.sh` skips only `docs/*`, `scripts/*` (with listed exceptions), `.claude/*` and root-level `*.md`; anything under `.github/` always runs | Read. This decides where the run-count check may live: not under `scripts/` |
| No `--passWithNoTests` in `package.json` or `jest.config.js` | `grep` |
| `Admin authz surface guard` and `Gate tests (jest)` are required checks on `main` and in the `production` ruleset; `Security guards` is in neither | Read-only `gh api` of the branch protection and rulesets |

---

## Findings for SA before task 2

Two routes trip I2 today and are **not** § D public routes. They are listed as findings, **not**
planned as exemptions. SA rules before task 2.

| Route | Read | Behaviour, from the code and its own comment |
|---|---|---|
| `app/api/cron/insight-detect/route.ts:300` | `searchParams.get('userId')` | Used only when `NODE_ENV === 'development'` (`:301`) and only to narrow the cron's own user set (`:302`); the route is behind `isAuthorizedCronRequest` (`:206`). Comment `:284-298` |
| `app/api/cron/insight-hypotheses/route.ts:111` | same | Same condition and narrowing (`:112`). Comment `:96-109` |

Neither file calls a session source on the I2 list, so a guard built as designed is **red on `main`**
until SA rules. Options:

| Option | Effect | Dev's view |
|---|---|---|
| (a) Count `isAuthorizedCronRequest(` as machine authentication, like the QStash and Stripe signatures | Both pass, and so would any later cron route that reads a `userId` | Too wide: it makes I2 blind to every cron route |
| (b) Change the two routes | No exemption needed | A behaviour change, outside this slice; its own small slice |
| (c) Two PERMANENT entries pinned to the exact read and handler | Both pass; any new read in them or in another cron route is red | **Recommended**, if SA judges the development-only narrowing correct by design |

---

## Guard rules as they will be built

**File:** `lib/security/__tests__/identity-surface.guard.test.ts` (new; location is
[SQ-8](#open-questions-for-sa)).

### Mechanics shared by every rule

1. Enumerate route files (basename `route.(ts|tsx|js|jsx|mts|cts|mjs|cjs)`) under **`app/` only**
   (SC-3; the plan said "from the repo root") with the shared walker: tool directories skipped at any
   depth, build output only as a direct child of the root passed in.
2. Normalise CRLF to LF first.
3. Remove comments with the shared `stripComments`.
4. Match code shapes on the `blankStringLiterals` scaffold, so a string can neither fake nor hide code;
   read header and parameter names from the stripped text by offset with `literalSpanAt`, as the B1
   guard does.
5. Split the file into function spans with `matchParen` / `findBodyBrace`. A request-sourced variable
   resolves only inside its outermost enclosing function.

### I1: no identity header is read (every route file; no exemptions, no session exemption)

| Part | Matches |
|---|---|
| I1a, the approved G3 shape | `headers.get(<literal>)` or `headers().get(<literal>)`, across lines, any quote, where the literal matches `/user[-_ ]?id/i` |
| I1b, proposed ([SQ-4](#open-questions-for-sa)) | A header-shaped string literal (`/^x-[\w-]*user[-_ ]?id$/i`) anywhere in code, **except** as the argument of `.has(`. Closes the B1 guard's C-5 case (the name held in a constant) |

### I2: no caller-supplied user id without a session source (every route file)

A **read** is any of:

| Read | Shape |
|---|---|
| Query, form or cookie | `<receiver>.get(<literal>)`, receiver not `headers`, literal `userId`, `user_id` or `user-id` (any case) |
| Body destructure | `{ … userId \| user_id … } = <source>`, **including the multi-line form** (RF1), where `<source>` is `await <x>.json()`, `await <x>.formData()` or a request-sourced variable |
| Body property | `<var>.userId`, `<var>?.user_id`, `<var>.data.userId`, `<var>['userId']` on a request-sourced variable |

A variable is **request-sourced** when, in the same outermost function, it is assigned from
`await <x>.json()` / `.formData()`, from `<schema>.parse|safeParse|parseAsync|safeParseAsync(…)`, from
`{ data: <v> } = <schema>.safeParse(…)`, or from `<request-sourced>.data`; or when it is named `body`,
`json`, `payload`, `requestBody` or `reqBody` (the B1 guard's name backstop).

The rule **fails** when a file has a read and calls none of:

```text
getUser(  requireAdmin(  resolveActingUserIdentity(  handleClientAuditWrite(  testSurfaceRouteGate(
verifySignatureAppRouter(  constructWebhookEvent(
```

Matched as calls on the scaffold, so an import or a string does not count. Pending: `isAuthorizedCronRequest(`
([findings](#findings-for-sa-before-task-2)), `constructEvent(` and `createAuthenticatedServerClient(`
([SQ-5](#open-questions-for-sa)).

Optional I2c ([SQ-12](#open-questions-for-sa)): a route under a user-id-named dynamic segment
(`[userId]`, `[user_id]`) with no session source. None exists today.

### I3: no helper hands a request identity to its caller (every route file; no exemptions)

A non-handler function (declaration, `const` arrow or function expression) whose body contains an I1
or I2 read **and** returns that read or the variable it was assigned to. The pre-fix
`getUserIdFromRequest` is the reference shape. No session exemption.

### The guard header (G4, G5, G6, and what green means)

- **Green means no known-bad shape was found**, not that no identity hole is possible.
- **G4.** I2 is file-level: a file that calls a session source anywhere passes I2, so a gated handler
  and an ungated one in the same file are not told apart. The B1 guard closes this for
  `app/api/agents/**` only (A13).
- **G5.** A text-shape rule cannot see an identity encoded inside an opaque parameter. Worked example:
  the OAuth `state`, whose user id exists only after decoding. Such routes need their own tests.
- **G6.** I4 is parked: an inverted "every route must have a session" rule would start with dozens of
  exemptions, and a false positive on a required check is what gets a check switched off. Revisit once
  the Q8 ticket has produced a triaged list, which is I4's allow-list.
- "No in-repo caller" is not evidence of deadness where a dispatcher builds the path from a variable
  (SA's ruling on D1).

### Other assertions (the admin-guard pattern)

| Assertion | Why |
|---|---|
| At least 500 route files scanned | An emptied scan fails rather than passes |
| Required paths in the scanned set: `app/oauth/callback/[plugin]/route.ts`, `app/go/[code]/route.ts`, `app/api/website/booking/intake/route.ts`, `app/api/test/generate-agent-v5-test-wrapper/route.ts`, `app/api/agents/route.ts` | A move or walker bug cannot pass by matching nothing; the first two prove G1 |
| The walker's route set under `app/` equals an independent unconditional listing of `app/` | The D3 lesson: two enumerations sharing no code |
| No `pages/` or `src/app/` directory exists | Fails closed if routes ever appear where the guard does not look |
| Caps asserted by **equality**, per rule and list | The ratchet |
| Every exemption matches a live finding exactly | No stale exemptions |
| Every exemption has `kind`, `since` and `reason` | As in the admin guard |

Failure messages name the rule, `file:line`, the matched text and both cap numbers, and give the fix:
take the id from `getUser()`; if the route is genuinely public, add a PERMANENT entry with a reason and
raise the cap in the same PR, justified in the PR body.

---

## Allow-list contents

| List | Entries | Cap |
|---|---|---|
| I1 PERMANENT / PARKED | none | 0 / 0 |
| I2 PERMANENT | `app/api/website/booking/intake/route.ts` `GET`; `app/api/cron/insight-detect/route.ts` `runJob`; `app/api/cron/insight-hypotheses/route.ts` `runJob`. Each read `searchParams.get('userId')`; the two cron entries also require the development condition (SQ-1 (c), SC-1) | **3** |
| I2 PARKED | none | 0 |
| I3 PERMANENT / PARKED | none | 0 / 0 |

**Why one § D entry, not five:**

| § D route | Trips? | Why |
|---|---|---|
| `website/booking/intake` GET | **Yes**, I2 | `?userId=` names the business being viewed, not the caller; the B6 header comment documents it |
| `website/public/[subdomain]` | No | Owner from `pageResult.data.user_id` (`:132`), a database row (shape 4) |
| `website/analytics/track` | No | Owner from a page row (`:92`); the file also calls `getUser()` |
| `stripe/webhook` | No | No I2-shaped read; `constructWebhookEvent(` is a session source anyway |
| `cron/process-queue` | No, **because** it calls `verifySignatureAppRouter(` | It reads `body.user_id` (`:412`); removing the signature wrapper turns it red (M8). Stated in the header |

Entries are keyed by file, handler and exact read ([SQ-7](#open-questions-for-sa)), so a second read in
the intake `GET`, or any read in its `POST`, is a new finding.

---

## Fixtures

Each runs through the same `scanSource()` the real-tree test uses.

### False-positive shapes (must **not** be flagged)

| # | Shape | Live example | Fixture |
|---|---|---|---|
| 1 | The call shape inside a comment | None left as a call shape. Eight route files mention the header only in comments: `analyze-prompt-clarity`, `analyze-workflow`, `audit/log`, `create-agent`, `enhance-prompt`, `generate-clarification-questions`, `help-bot-v2`, `v6/generate-ir-intent-contract` | Synthetic line and block comments with `request.headers.get('x-user-id')` and `body.userId`; **plus** a corpus test that each of the eight files contains the header name in its raw text and yields no I1 finding, which proves the shared stripper ran on real files |
| 2 | The header name inside a CORS allow-list string | None since PR #736 | Synthetic, quoting the historical line `'Content-Type, Authorization, x-user-id'` |
| 3 | `headers.has('x-user-id')` | `app/api/audit/query/route.ts:38` | Synthetic, plus the live file asserted clean |
| 4 | `<row>.user_id` from a database result | `website/public/[subdomain]:132`, `website/analytics/track:92`, `app/go/[code]:79` | Synthetic, plus the three live files asserted clean |
| 4b | Same name, different function | `public/newsletter/subscribe` | Synthetic two-function fixture, plus the live file asserted clean |
| 5 | Admin target id in a file with a session source | `admin/chat-usage:57` | Synthetic `requireAdmin` + `searchParams.get('userId')` |

### False-negative shapes (must be flagged)

| # | Shape | Fixture |
|---|---|---|
| FN1 | **Multi-line destructure** (RF1) | Verbatim excerpt of `app/api/test/generate-agent-v5-test-wrapper/route.ts` at cddc1916, lines 64–77 (`const body: V5TestWrapperRequest = await req.json();` through `} = body;`). The prototype flags the full pre-fix file at `:70` |
| FN2 | The pre-fix helper | `getUserIdFromRequest` verbatim from `app/api/agents/route.ts` at 2dd1186e^1 (`:12`): I1 and I3 |
| FN3 | Header name variants (G3) | `X-User-Id`, `x_user_id`, `x-userid`, a multi-line `.get(`, double quotes, a template literal |
| FN4 | Header name held in a constant | Only if I1b is approved |
| FN5 | Header read in a file that has a session | `getUser()` plus a header read: still I1 |
| FN6 | Query read with no session | `searchParams.get(\n 'user_id'\n)` |
| FN7 | Zod-parsed body | `const parsed = S.safeParse(await req.json()); parsed.data.userId` |

### CR1: the dead-route guard's substring match

`FORBIDDEN_LITERALS` (`dead-plugin-routes-removed.guard.test.ts:117-125`) is matched with
`source.includes(literal)` (`:181`). The change: a path-shaped literal (starting with `/`) counts only
when **not** preceded by a host character (`(?<![\w.:-])`). So `https://auth.example.com/api/oauth/token`
is ignored, while `'/api/oauth/token'` and `` `${origin}/api/oauth/token` `` still count. Three new
fixtures; the existing "each literal detects its own synthetic hit" test stays green unchanged.
`Step3Plugins` keeps its plain substring match.

---

## Corpus negative control

The 2026-09 design planted `app/api/__guard_negative_control__/route.ts` in the tree for the length of
the suite. **Proposed change** ([SQ-6](#open-questions-for-sa)): plant it in a temporary directory.

**Why.** The Jest gate runs about 800 suites on four workers per shard, and dozens of guard suites
enumerate route files under `app/`. A route file that exists for a few seconds can be read by any of
them in parallel, which would make this control a cross-suite flake; a crash between `beforeAll` and
`afterAll` would also leave a stray route in the working tree.

**Design.**

1. The pipeline takes the root as a parameter: `collectRouteFiles(root)` → `scanFile` →
   `evaluate(findings, allowList)`. The real-tree test passes the repo root.
2. `beforeAll` builds a tree under `fs.mkdtempSync(os.tmpdir())`:

   | File | Content | Expected |
   |---|---|---|
   | `app/api/nc-i1/route.ts` | `getUser()` plus a user-id header read | I1 |
   | `app/api/nc-i2/route.ts` | The FN1 excerpt, no session source | I2 |
   | `app/nc-i3/route.ts` | The FN2 helper | I3, **outside `app/api`** (G1) |
   | `app/build/nc/route.ts` | The FN1 excerpt | I2 (a `build` segment below the root is scanned, D3) |
   | `build/route.ts` | The FN1 excerpt | Not scanned (outside `app/`, SC-3) |

3. The same pipeline on that root must report exactly those four findings. `afterAll` deletes the
   directory.
4. Real-tree wiring is proven without writes: the floor, the required paths, the independent-listing
   equality, and the **live PERMANENT entry**, a real file that must be flagged on every run (otherwise
   the stale-exemption assertion fails).

---

## Mutation-control plan (G8)

Run by hand after the guard is written, and **recorded here** with the command, the failing test name
and the observed message. For every row (never `git stash`):

```bash
cp "<file>" "$SCRATCH/<name>.bak" && md5sum "<file>"
# apply the mutation exactly as written
npx jest lib/security/__tests__/identity-surface.guard.test.ts --ci 2>&1 | grep -E "✕|●|Expected|Received" | head -20
cp "$SCRATCH/<name>.bak" "<file>" && md5sum "<file>"   # must equal the first md5
git status --short -- "<file>"                           # must print nothing
```

`$SCRATCH` is a directory outside the repository.

| # | File | Mutation | Expected |
|---|---|---|---|
| M1 | `app/api/audit/query/route.ts` | `:38` `.has(` → `.get(` | Red, I1, `:38` |
| M2 | `app/api/v6/generate-ir-intent-contract/route.ts` | After the gate, add a header read named `X-User_Id` | Red, I1 (case and separator variants; no session exemption) |
| M3 | `app/api/agents/route.ts` | Re-add the 2dd1186e^1 helper, unused | Red, I1 and I3; run the B1 guard too, also red |
| M4 | `app/api/test/generate-agent-v5-test-wrapper/route.ts` | Replace the gate and identity lines with the cddc1916 body (`:64-77`) | Red, I2 |
| M5 | `app/api/llm/context/route.ts` | Rename the `getUser(` call text | Red, I2 on its query read (the session source is load-bearing) |
| M6 | the guard | Delete the intake PERMANENT entry | Red: I2 finding and cap mismatch |
| M7 | the guard | Add a PERMANENT entry for a file that does not trip | Red: stale exemption and cap mismatch |
| M8 | `app/api/cron/process-queue/route.ts` | Unwrap the signature wrapper at the export | Red, I2 at `:412` |
| M9 | the guard file | Rename it with a `.off` suffix | `npm run test:security-guards` exits non-zero with the run-count message (G7) |
| M10 | any scanned `.ts` file | Add `'https://auth.example.com/api/oauth/token'` | Dead-route guard **green** (CR1); then `fetch('/api/oauth/token')`: **red** |
| M11 | new `app/zz-nc/route.ts` | The FN1 excerpt | Red, I2 on the real tree outside `app/api` (G1); file deleted after |

QA re-runs at least two independently (G8); M4 and M8 are the highest value.

---

## Proving the suites ran (G7)

**Jest's behaviour, measured under the same command shape:**

| Command | Exit | Output |
|---|---|---|
| `npx jest <one missing path> --ci` | **1** | `No tests found, exiting with code 1` / `Run with --passWithNoTests to exit with code 0` |
| `npx jest <one missing path> <one existing path> --ci` | **0** | `Test Suites: 1 passed, 1 total` |
| `npx jest --listTests <one missing path>` | **0** | prints nothing |

Jest fails only when **every** path is missing, and `--listTests` exits 0 even when it lists nothing.
Renaming one guard among several would leave a run green, so a count must be compared.

**Design.** One small Node script, `.github/ci/security-guards.mjs`, Node built-ins only (the
`jest-gate-check.mjs` precedent), holding the **single** suite list:

1. Refuse any extra argument, so `--passWithNoTests` cannot be appended through `npm run … --`.
2. Run `node node_modules/jest/bin/jest.js --listTests <paths>`, normalise to repo-relative POSIX
   paths, and require **set equality** with the list.
3. Run jest on the same paths with `--ci --json --outputFile=<temp>`; require
   `numTotalTestSuites === list.length` and `success === true`.
4. Print one line per suite with its test count.

It lives under `.github/ci/`, not `scripts/`: the scope rule skips a change confined to `scripts/`.

`package.json` gains one line: `"test:security-guards": "node .github/ci/security-guards.mjs"`. The
list, with A13 as recommended:

```text
lib/security/__tests__/identity-surface.guard.test.ts
app/api/plugins/__tests__/plugin-definition-egress.guard.test.ts
app/api/plugins/__tests__/dead-plugin-routes-removed.guard.test.ts
app/api/agents/__tests__/identitySource.guard.test.ts
```

---

## CI design and runtime

### Runtime numbers

**CI**, GitHub-hosted `ubuntu-latest`, two `main` pushes and two PRs on 2026-12-06:

| Run | Admin authz job | its `npm ci` | its guard step | `Build (next build)` | `Tests`, first shard to verdict |
|---|---|---|---|---|---|
| `main` push 8c52a11c | 92 s | 62 s | 12 s | 195 s | 263 s |
| `main` push da535b53 | 75 s | 49 s | 11 s | 239 s | 220 s |
| PR #746 | 106 s | — | — | 151 s | 283 s |
| PR #745 | 104 s | — | — | 176 s | 188 s |

The critical path is `Tests` or `Build`, 150–285 s. The admin authz job finishes 45–180 s before it,
and most of that job is `npm ci`.

**Local**, Windows, Node 22, warm:

| Command | Wall | Jest `Time:` | Tests |
|---|---|---|---|
| `npx jest <egress, dead-route, B1> --ci`, run 1 | 37.7 s | 23.0 s | 43 |
| same, run 2 | 29.8 s | 11.7 s | 43 |
| `npm run test:authz-guard` | 59.3 s | 54.0 s | 211 |
| `jest --listTests <3 paths>` | 2.4 s | — | — |
| Prototype identity scan, 520 route files | 7.7 s, 5.6 s of it tool start-up | — | — |

The admin step takes 54 s locally and 11–12 s in CI, a factor of about 4.5–5. On that basis
`test:security-guards` (four suites, the listing and the result check) should take **5–10 s in CI**;
the new guard reads 520 files against the admin guard's ~2,500.

### Placement: three options

G9 approved a separate workflow when nothing in CI ran these suites. That is no longer true, so the
placement goes back to SA with the numbers ([SQ-2](#open-questions-for-sa)).

| Option | What | CI time | Required-check work | Dev's view |
|---|---|---|---|---|
| **A**, as approved | New `.github/workflows/security-guards.yml`, job `Security guards` | A parallel job of about 70–90 s (checkout ~7 s, Node ~5 s, `npm ci` 49–62 s, step 5–10 s). Well inside the critical path; no added wall-clock time | Add `Security guards` on `main` **and** in the `production` ruleset, then prove it blocks | Clearest name and failure attribution; one more install per PR |
| **B** | A second step, `npm run test:security-guards`, in the existing `Admin authz surface guard` job | About +5–10 s on a job that finishes 45–180 s before the critical path; no new install | **None**: that check is already required on both | **Recommended.** It follows the SECURITY DEFINER precedent in that workflow's header ("the required check name is unchanged and no CI time is added"). Cost: the job name no longer says everything it covers, so the header lists both scripts |
| **C** | Nothing new: rely on `Gate tests (jest)` | Zero | None | Not enough alone: no exact-count check (G7). Deleting or renaming a guard shrinks the gate's own list and passes; its floors are bulk-deletion backstops |

Under any option the suites also keep running in the Jest gate, as the admin guard already does.

### Option A workflow, if chosen

A copy of `admin-authz-guard.yml`'s shape, so no new pattern:

| Element | Value |
|---|---|
| Triggers | `push: [main]`, `pull_request: [main, production]`, `merge_group: checks_requested`, `workflow_dispatch` |
| `paths:` filter | **None**, with the reason at the top of the header |
| Scope step | `.github/ci/non-deploying-change.sh`, same `BASE` / `MQ_BASE` handling |
| Job | id `security-guards`, name **`Security guards`**, with the rename warning |
| Permissions | `contents: read` |
| Concurrency | `security-guards-${{ github.ref }}`, cancel-in-progress |
| Node | Matches the admin guard: `NODE_VERSION: '18'`, `actions/setup-node@v4`, `cache: 'npm'`, `npm ci` ([SQ-3](#open-questions-for-sa)) |
| Checkout | `actions/checkout@v4`, `fetch-depth: 2` |
| Timeout | 15 minutes |
| Run step | `npm run test:security-guards` |
| Header | What each suite catches; why no `paths:` filter; "not a gate until it is a required check", with the exact job name; what green means (G4, G5, I4) |

### Option B change, if chosen

`admin-authz-guard.yml`: one step after `Run the admin authz surface guard`, same scope condition,
`run: npm run test:security-guards`; one header paragraph naming the four suites and stating that
either script failing turns `Admin authz surface guard` red. No trigger, job-name, permission or Node
change.

---

## Task A13: the B1 per-family guard

**Recommendation: keep `app/api/agents/__tests__/identitySource.guard.test.ts` and add it to
`test:security-guards`.**

| Reason | Detail |
|---|---|
| It is stricter than the repo-wide guard for its family | Its S-2 has no session exemption, so it closes G4 for `app/api/agents/**` |
| It also checks the header name held in a constant (S-1) and the helper name shape (S-3) | I1b would replicate the first; nothing replicates the second |
| It is cheap | 29 tests, about a second in CI |

The change is its header only: rewrite the "Interim" paragraph (`:26-27`) to record the decision and
point at the repo-wide guard. No rule change.

---

## Files to create / modify

| File | Action | Reason |
|---|---|---|
| `tests/helpers/guard-file-walk.ts` (or `tests/helpers/source-scan.ts`, per [SQ-9](#open-questions-for-sa)) | create / modify | Commit 1: `listSourceFiles(repoRoot, dir, exts)`, the two skip sets, `listEveryFileUnconditionally` |
| `lib/admin/__tests__/admin-authz-surface.guard.test.ts` | modify | Commit 1: import the walker. The D3 tests keep asserting on the imported sets, and on the independent listing's source text not naming the walker |
| `lib/security/__tests__/identity-surface.guard.test.ts` | create | The guard |
| `app/api/plugins/__tests__/dead-plugin-routes-removed.guard.test.ts` | modify | CR1; optionally move onto the shared walker ([SQ-9](#open-questions-for-sa)) |
| `app/api/agents/__tests__/identitySource.guard.test.ts` | modify | A13, header comment only |
| `.github/ci/security-guards.mjs` | create | G7 runner |
| `package.json` | modify | One line |
| `.github/workflows/security-guards.yml` | create | Option A only |
| `.github/workflows/admin-authz-guard.yml` | modify | Option B only |
| `docs/workplans/identity-sweep-slice-a-guard-workplan.md` | create | This document; later the mutation records |
| `docs/workplans/IDENTITY_SWEEP_WORKPLAN.md` | modify | Status pointer now; tick A13, B7 and B9 at merge |

No route file is modified.

---

## Task list

One commit per row. Each commit leaves every touched suite green.

- [ ] **1. Shared walker (G2).** Before: `npx jest lib/admin/__tests__/admin-authz-surface.guard.test.ts --ci --json --outputFile=<scratch>/before.json`. Extract; switch the admin guard. After: the same into `after.json`; sorted test names and pass counts identical. A one-off parity script (not committed) compares old and new walker output over `app`, `lib`, `components`, `hooks` and the SQL roots; empty diff. Both recorded here. `refactor(test): share the guard source-file walker`
- [ ] **2. Scanner and rules I1–I3** on the real tree, header text, floors, required paths, listing equality, allow-list, caps and stale check. **Blocked on SA's ruling on the [findings](#findings-for-sa-before-task-2).** `test(security): repo-wide identity guard (I1-I3)`
- [ ] **3. Fixtures**: shapes 1–5 and 4b, FN1–FN7, the eight-file comment corpus check. `test(security): identity guard fixtures`
- [ ] **4. Corpus negative control** in a temporary directory. `test(security): identity guard corpus negative control`
- [ ] **5. CR1** with its fixtures (and the move onto the shared walker if SA agrees). `test(plugins): dead-route guard ignores third-party token URLs (CR1)`
- [ ] **6. A13** header. `docs(test): keep the agents identity guard beside the repo-wide one`
- [ ] **7. `test:security-guards`** and its runner; check M9 by hand. `chore(test): test:security-guards with a run-count check (G7)`
- [ ] **8. CI**, Option A or B per SA. `ci: run the security guards`
- [ ] **9. Mutation controls** M1–M11, recorded here. Docs commit.
- [ ] **10. Verification** per the [test plan](#test-plan); status to Code Complete; hand to SA.

---

## Test plan

| Check | Bar |
|---|---|
| `npm run test:security-guards` | Green; prints four suites with their test counts |
| `npm run test:authz-guard` | Green, the same 211 tests as before commit 1 |
| Mutation controls M1–M11 | Each as expected and recorded; every file restored with an equal md5 |
| `Gate tests (jest)` on the PR; locally `npm run test:gate` | Green in CI. Locally, the de-duplicated failing set equals the base's (known CRLF-sensitive failures on Windows) |
| `npx tsc --noEmit`, filtered to touched files | No new errors, and the command finished (an out-of-memory crash prints no diagnostics) |
| `npx eslint` on changed files | No new errors |
| `npm run build` | Succeeds (ship drill step 1) |
| The new CI job or step | Reports on the PR, then on the `main` push after merge |

---

## Risks and rollback

| Risk | Likelihood | Mitigation |
|---|---|---|
| A false positive turns a required check red on an unrelated PR | Medium | Shapes 1–5 and 4b designed out with fixtures; scope-aware resolution; I4 parked; the message gives the fix. Measured today: no false positive over 520 files |
| Caps by equality make the check sensitive to other branches | Medium | Same rule and header warning as the admin guard; `main` requires up-to-date branches |
| An open PR adds an I1–I3 shape and goes red once this lands | Low | The guard working as intended; the message names the fix |
| The negative control disturbs other suites | Low | It writes nothing under the repository |
| A guard file is renamed or deleted and the check stays green | Low | The G7 runner (M9) |
| Node 18 in this job versus 22 elsewhere | Low | The suites use only `fs`, `path`, `os` and string work, and the Jest gate runs them on 22 |
| Green is read as "no identity hole possible" | Certain if unstated | The header says what green means and names G4, G5 and I4 |
| A regex literal in the new guard (under `lib/`), the shared walker (`tests/helpers/`) or the runner (`.github/ci/*.mjs`), none excluded from Tailwind's scan, forms a backslash-plus-hex escape that breaks `next build` | Low | `app/__tests__/tailwind-css-escape.guard.test.ts` reports it with `file:line` (green on this branch); `npm run build` is in the test plan |

**Rollback.** All additive except commit 1 (a move, proven by identical admin-guard results) and the
CR1 match rule. Reverting the guard, the runner, the `package.json` line and the workflow change
removes the slice. No route, migration, flag or data change.

---

## Open questions for SA

| # | Question | Dev's recommendation |
|---|---|---|
| **SQ-1** | The two cron [findings](#findings-for-sa-before-task-2): option (a), (b) or (c)? | (c), if the development-only narrowing is correct by design |
| **SQ-2** | CI placement A, B or C, given the [runtime numbers](#runtime-numbers) and that the Jest gate already runs the suites? | **B** |
| **SQ-3** | Node: match the admin guard (18, as briefed) or `.nvmrc` (22, the Jest gate and four other workflows)? | Match the admin guard now; move both to `.nvmrc` in a separate change |
| **SQ-4** | G3's pattern `/user[-_ ]?id/i` does not match `x-uid` or `x-actor-id`, which G3 names. Widen, and add I1b? Both find nothing today | Yes to I1b; widen to `/(?:user\|actor\|owner)[-_ ]?id\|\buid\b/i`. None of the header names read in route files today matches |
| **SQ-5** | Session sources: add `testSurfaceRouteGate(` and `constructWebhookEvent(`; drop `constructEvent(` (unused) and `createAuthenticatedServerClient(` (always beside `getUser(` today)? | Yes to all four |
| **SQ-6** | Negative control in a temporary directory instead of `app/api/` | Yes |
| **SQ-7** | Exemptions keyed by file, handler and exact read, not by file | Yes |
| **SQ-8** | Guard location `lib/security/__tests__/` (your optimisation note) or `app/api/__tests__/` | `lib/security/__tests__/` |
| **SQ-9** | Walker home: a new `tests/helpers/guard-file-walk.ts` or `source-scan.ts`? Move the dead-route guard onto it in this slice? | New small file; yes, in commit 5 |
| **SQ-10** | Widen I1 alone to all server source (`app`, `lib`, `middleware.ts`)? Finds nothing today; I2 and I3 stay route-only | Yes |
| **SQ-11** | The G7 runner is a new small script under `.github/ci/` (Mandatory Rule 7). Acceptable, or check inline in the workflow? | The script: one list, and it protects local runs too |
| **SQ-12** | Optional I2c (user-id-named dynamic segment, no session). None today | Include |

---

## User steps

1. **Approve the PR open and the merge.**
2. **If SA picks Option A:**
   1. Let the workflow run once on the PR, so GitHub offers the check name.
   2. Settings → Branches → the `main` rule → "Require status checks to pass" → add exactly
      **`Security guards`** (the job name, not the workflow name).
   3. Settings → Rules → the `production` ruleset → required status checks → add **`Security guards`**.
3. **If SA picks Option B:** no settings change; the guard runs inside `Admin authz surface guard`,
   already required on both.
4. **Prove it blocks (Q7), either option.** Open a throwaway PR adding a route file with
   `request.headers.get('x-user-id')`. Confirm the merge button is **blocked**, not merely that a check
   is red. Close it unmerged and record its number here. Until then no document may say this class
   "cannot recur"; the claim is "detected, locally and in CI".

---

## SA Review Notes

**Reviewed by SA — 2026-12-06**
**Status:** Approved with changes. Proceed to task 1 now. Task 2 may start once SC-1 to SC-5 are reflected
in this document; no further SA pass is needed for that. Code review follows task 10 as usual.

### Facts checked

| Claim | Result |
|---|---|
| 520 route files, two outside `app/api`, no `pages/` or `src/` | Confirmed (`git ls-files`, `ls`) |
| The OAuth callback takes the user from `getUser()` and requires the `state` user id to match | Confirmed on 323a30d3 (S11.5-1, 8e7a260a) |
| The egress, dead-route and B1 guards are in the Jest gate's list and none is quarantined | Confirmed (`jest --config jest.gate.config.js --listTests`; `jest-quarantine.json`). The 2026-09 "never once run in CI" line is superseded, as Dev says |
| `Admin authz surface guard` and `Gate tests (jest)` are required on `main` and in the `production` ruleset; `Security guards` is in neither | Confirmed (read-only `gh api`) |
| The two cron reads are honoured only in development and only narrow the sweep's own user set | Confirmed by reading both. The reads sit in `runJob` in each file (`GET = withCronRunRecord(…, runJob)`); `isAuthorizedCronRequest` is a shared-secret check, not a session |
| The admin guard imports `stripComments`; only the walker is duplicated; the dead-route walker skips `build` / `dist` / `coverage` at every depth | Confirmed |
| A13: keep the B1 guard and add it to the script | **Correct.** Its S-2 has no session exemption, so it is the only thing closing G4 for `app/api/agents/**`, and S-3 has no repo-wide equivalent |

### Rulings on the open questions

| # | Ruling |
|---|---|
| **SQ-1** | **(c)**, with SC-1. Narrow-only and development-only is correct by design, and both files carry the reasoning in their own comments. (a) is rejected: it blinds I2 to every cron route. (b) is not this slice's work |
| **SQ-2** | **B**, with SC-6. The job finishes 45 s or more before the critical path on every measured run, so +5–10 s adds no wall-clock time, and it needs no settings change. A is not rejected on merit; it costs an extra install and a settings change on two branches for no gain today. C alone fails G7 |
| **SQ-3** | **Node 18 in this slice.** No Node change rides along with a guard. Moving the admin job to `.nvmrc` is a separate follow-up (Node 18 is past end of life) |
| **SQ-4** | **Yes to both.** I1a and I1b use the widened name pattern (user, actor or owner id, or a bare `uid`). I1b stays **route files only** (SC-4). Re-measure with the final patterns before task 2 and record zero |
| **SQ-5** | **Yes to all four, and both exclusions.** Dropping `createAuthenticatedServerClient(` makes I2 stricter at zero cost today. Do **not** add `getSession(`: it reads the cookie without verifying it |
| **SQ-6** | **Yes, temporary directory.** Real-tree wiring is proven by the floor, the required paths, the independent listing, the live PERMANENT entries (three after SQ-1) and M11. Delete the directory with `rmSync(…, { recursive: true, force: true })` |
| **SQ-7** | **Yes**, with SC-2: never a line number in the key |
| **SQ-8** | **`lib/security/__tests__/`.** The directory already holds the security guards |
| **SQ-9** | **New `tests/helpers/guard-file-walk.ts`.** Move the dead-route guard onto it in this slice, as its own commit (SC-8) |
| **SQ-10** | **Yes for I1a only** (the `headers.get(<literal>)` read) over `app/`, `lib/` and `middleware.ts`, excluding `__tests__/`, `*.test.*`, `*.spec.*` and `tests/`. I1b, I2, I2c and I3 stay route-only (SC-4) |
| **SQ-11** | **Approved as a new small pattern** (Mandatory Rule 7), with SC-5. One list, protects local runs, follows the `jest-gate-check.mjs` precedent |
| **SQ-12** | **Include I2c**, own lists, caps 0 / 0, keyed by file. A route keyed by a user-id path segment with no session is the I2 defect in another place, and the first legitimate public one should be a signed review moment |

### Required changes

| # | Change | Where |
|---|---|---|
| **SC-1** | The two cron entries are PERMANENT, keyed `file` + `runJob` + the exact read, and each carries one extra condition: the stripped code of the same function must also contain `process.env.NODE_ENV === 'development'`. If the development gate is removed, the entry stops matching and the read becomes a finding. The development gate is the reason the entry is safe, so the entry checks for it. I2 PERMANENT cap is **3** | Allow-list, guard |
| **SC-2** | An exemption key is file, enclosing function name and the whitespace-normalised read text, with **exactly one** occurrence per key. **No line number**: a key with a line number turns a required check red when someone edits an unrelated line above it. "Handler" means the name of the outermost enclosing named function or exported `const`, so `runJob` for the crons and `GET` for intake | SQ-7, guard |
| **SC-3** | **Enumerate route files under `app/` only**, not from the repo root. Next.js serves route handlers only from `app/` (and from `pages/` / `src/`, which are already asserted absent). A root walk also reads `archive/`, `backups/`, `tests/` and any local untracked folder, so a stray `route.ts` there would fail the check locally or on a required check while Next would never serve it. The walker still takes the root as a parameter, and the root-only skip is relative to that parameter, not to a module constant. Test it on the temporary tree. Change the negative-control row `build/route.ts` to "outside `app/`, not scanned" | Mechanics 1, negative control |
| **SC-4** | **I1b is route-files-only.** Client pages under `app/` still *send* the header as an object key (`'x-user-id': user.id`), and they are out of scope by construction. A repo-wide I1b would be red on day one. Only the widened I1a read shape goes repo-wide (SQ-10) | I1 |
| **SC-5** | **The G7 runner compares what ran, not only what was listed.** Run jest once with `--ci --json --outputFile`. Require set equality between the list and the normalised `testResults[].name` paths, `success === true`, and at least one test in every suite. Refuse any extra argument and exit non-zero on any mismatch, naming the missing or extra path. Node built-ins only, valid on Node 18. The `--listTests` pre-check becomes optional | G7 |
| **SC-6** | **Option B details.** (1) The new step uses `if: ${{ !cancelled() && steps.scope.outputs.skip != 'true' }}`. Without `!cancelled()`, a red admin step silently skips the identity step, and one failure hides the other. (2) Name the step `Run the security guards (identity, plugin egress, dead routes, agents identity)`. The failing step's name is what tells a reader which script went red. (3) Header: a paragraph near the top saying the job runs two scripts and naming the suites in each. Fix the `permissions:` comment ("runs one Jest file"). Keep the rename warning and **do not rename the job** (that would un-gate both branches). (4) Record the step's real CI time after the first run. Over 30 s comes back to SA | Option B change |
| **SC-7** | **Known gaps become executable.** Add fixtures that assert the guard does **not** flag: (a) the G4 shape (a gated `GET` and an ungated `POST` reading `body.userId` in one file); (b) the G5 shape (an id inside an opaque, decoded parameter); (c) a body-id helper outside route files. Each gets a comment: closing the gap means flipping the assertion and updating the header. This replaces the real-route G4 mutation. Do not run or record one | Fixtures |
| **SC-8** | **Commit 1:** the D3 "two sides share no code" test must assert that `listEveryFileUnconditionally` does not contain the **new** walker's identifier as well as `walk(`. Otherwise it passes by construction once the walker is renamed. **Commit 5 splits** into 5a (the dead-route guard moves onto the shared walker; record its scanned-file count before and after, since `build` / `dist` / `coverage` below the root are now scanned) and 5b (CR1) | Task list |
| **SC-9** | **I2 also treats a parsed raw body as request-sourced:** a variable assigned from `await <x>.text()` and then passed to `JSON.parse(…)`, or `JSON.parse(await <x>.text())` directly. Many routes read the body that way, for size caps or signatures. Measure it in the prototype first. Any new hit comes back to SA as a finding, never as an exemption. Note: SC-9 is the one addition that could find something new | I2 |
| **SC-10** | **Comment-corpus check (fixture 1) is derived, not hard-coded.** Every scanned route file whose raw text names a header-shaped id but whose stripped text has no I1 finding counts toward the corpus. Assert a floor (at least 3) and no finding. A hard-coded eight-file list goes red when someone edits a comment in an unrelated PR | Fixtures |
| **SC-11** | **Document fixes:** the § D table says "(M9)" for process-queue and should say M8; the allow-list cap becomes 3; the guard header phrases the G5 worked example as historical (the plugin OAuth `state` before S11.5-1, now bound to the session), and also names, generically, the gaps the scan cannot reach: a body-id helper outside route files, an email-keyed lookup, and path / resource ids (the Q8 class). When commit 5 touches the dead-route guard, correct its comments saying the callback's `state` class "remains open". S11.5-1 closed it. Verify on the file before editing | This doc, guard header, dead-route guard |

### Mutation plan (G8)

The procedure (backup, md5 before and after, `git status` empty, command, failing test name and message
recorded) is sufficient. Add:

| # | File | Mutation | Expected |
|---|---|---|---|
| M12 | `app/api/cron/insight-detect/route.ts` | Duplicate the `searchParams.get('userId')` line inside `runJob` | Red: second occurrence of a pinned key (SC-2) |
| M13 | `app/api/cron/insight-hypotheses/route.ts` | Remove `&& process.env.NODE_ENV === 'development'` from the condition | Red: the entry no longer matches (SC-1) |
| M14 | — | `npm run test:security-guards -- --passWithNoTests` | Refused by the runner, non-zero exit |
| M11b | new `app/zz-nc/[userId]/route.ts` | A handler with no session source | Red, I2c; file and folder deleted after |

QA independently re-runs M4, M8 and one of M12 / M13.

### Commit split

Small enough, with SC-8's split of commit 5. Optional: commit 2 is the largest. If the diff passes about
600 lines, split it into 2a (the pipeline, mechanics, floors, required paths, listing equality, I1) and
2b (I2, I2c, I3, allow-list, caps).

### Proving it blocks (user step 4) under Option B

`Admin authz surface guard` was already shown to block merges when it was made required, so what is
left to prove is that the new step turns that job red on a bad route. A `workflow_dispatch` run on a
short-lived branch that adds a route reading a user-id header proves this without another PR. The
run must show the job red at the new step. Delete the branch afterwards and record the run in this
document. A throwaway PR is still acceptable but not required. Until one of the two is recorded, the
claim stays "detected, locally and in CI". *Recorded 2026-12-07 under [After merge](#after-merge-2026-12-07).*

### Disclosure check (public repo)

Passed. The gaps this document names are generic classes, the same ones the guard header names.
The routes it names are documented in their own comments.

### Optimisation suggestions

- The risk row on the Tailwind escape hazard should also name `tests/helpers/` and `.github/ci/*.mjs`.
  Neither is excluded by `@source not`. `npm run build` in the test plan catches a bad escape either way.
- The admin workflow header still says nothing else runs `npm test`. Since the Jest gate exists, a
  one-clause correction in the same commit as SC-6 is welcome but not required.
- The fixture-3/4/4b "live file asserted clean" checks: give each failure message a line saying that a
  deliberate move or delete means editing the list.

### Follow-ups (not this slice)

- Move `admin-authz-guard.yml` to `node-version-file: '.nvmrc'`.
- If the job's name ever changes to match its wider content, change the required check on `main` and in
  the `production` ruleset in the same window. That is a user action, so plan it then, not now.
- I4 stays parked under G6. The revisit condition is unchanged.

### Approval

[x] Workplan approved with changes SC-1 to SC-11. Task 1 may start now; task 2 after SC-1 to SC-5 are
reflected here.

---

## Implementation (Dev) — 2026-12-06

Built on `fix/identity-sweep-slice-a-guard` (base 323a30d3). **Nothing is staged or committed:** the
user reviews the diff first. The planned commits are kept as a [commit map](#commit-map) below. No
route, library or migration file changed.

### SA conditions, as built

| # | Done how |
|---|---|
| SC-1 | The two cron entries carry `guardedBy: "process.env.NODE_ENV === 'development'"`. **Stricter than asked, deliberately:** the condition must sit in an `if (…)` that also tests the variable the read is assigned to (`onlyUser`). `insight-detect`'s `runJob` holds a *second*, unrelated development-only condition, so "the function contains the text" would survive the removal of the `userId` gate. M13b proves the stricter check catches it |
| SC-2 | Key = file + outermost top-level declaration (`GET`, `runJob`) + the read with all whitespace removed. Exactly one match per key; no line number anywhere in the key (asserted) |
| SC-3 | Route files are listed under `app/` only; `listSourceFiles(root, dir, exts)` takes the root as a parameter and applies the root-only skip relative to it. The negative control's `build/route.ts` and `archive/app/api/old/route.ts` are not scanned; `app/build/nc/route.ts` is |
| SC-4 | I1b runs on route files only; I1a alone also reads non-test files under `app/`, `lib/` and `middleware.ts` (1,994 files) |
| SC-5 | `.github/ci/security-guards.mjs`: one `jest --ci --json --outputFile` run; set equality between the list and `testResults[].name`; `success === true`; at least one test per suite; refuses any extra argument (exit 2). Node built-ins only (`fs`, `os`, `path`, `url`, `child_process`), no API newer than Node 16 |
| SC-6 | Second step in `Admin authz surface guard`, named `Run the security guards (identity, plugin egress, dead routes, agents identity)`, `if: ${{ !cancelled() && steps.scope.outputs.skip != 'true' }}`. Header paragraph naming both scripts and their suites; `permissions:` comment fixed; the "nothing else runs `npm test`" clause corrected. Job name, triggers, Node 18 unchanged. Parsed with `js-yaml`: job `Admin authz surface guard`, `NODE_VERSION` 18, step order and `if:` as stated. **Real CI time of the step: owed after the first CI run** |
| SC-7 | Three known-gap fixtures assert NOT flagged: G4 (gated GET + ungated POST in one file), G5 (an id inside a decoded `state`), a body-id helper outside route files. The real-route G4 mutation was not run |
| SC-8 | The D3 test also asserts the independent listing's source does not contain `listSourceFiles`. 5a and 5b were built as separate steps; after SA's code review they are one commit (see the commit map) |
| SC-9 | Request-sourced now includes `JSON.parse(await <x>.text())` and `<v> = await <x>.text()` then `JSON.parse(<v>)`. `JSON.parse` of anything else is **not** a schema parse (the G5 fixture caught the first draft treating it as one). **Measured: SC-9 adds no finding**, and none even with the session check switched off. Nothing to bring back to SA |
| SC-10 | The comment corpus is derived: route files whose raw text names a header-shaped user id but whose stripped text does not. Floor 3; none has an I1 finding |
| SC-11 | § D table now says M8; allow-list cap 3; guard header gives G5 as historical (S11.5-1) and names the out-of-reach gaps generically; the dead-route guard's two "remains open" comments corrected after checking `app/oauth/callback/[plugin]/route.ts` (`getUser()` at `:310`, `state` user compared at `:323`; S11.5-1 is 8e7a260a). The G-2 paragraph's past-tense "stayed open as R4" is history and was left. Tailwind risk row widened per the optimisation note |

### Guard results on the tree

| Rule | Findings | Exempted | Unexempted |
|---|---|---|---|
| I1a (route files, plus 1,994 non-test files in `app/`, `lib/`, `middleware.ts`) | 0 | 0 | 0 |
| I1b (route files) | 0 | 0 | 0 |
| I2 | 3 | 3 | 0 |
| I2c | 0 | 0 | 0 |
| I3 | 0 | 0 | 0 |

520 route files scanned, equal to an independent listing of `app/`. Allow-list: three I2 PERMANENT
entries (booking intake `GET`; the two cron `runJob` reads with the development condition), cap 3;
every other list and cap is 0. The guard file has 68 tests.

### Commit 1 evidence (walker extraction)

| Check | Result |
|---|---|
| `npx jest lib/admin/__tests__/admin-authz-surface.guard.test.ts --ci --json` before and after | 127 passed / 0 failed both times; sorted test names and statuses identical |
| One-off parity script (not committed): old local `walk` vs `listSourceFiles` | Identical lists for `app` (1,404), `lib` (2,966), `components` (988), `hooks` (19), `supabase/migrations` (333), `supabase/SQL Scripts` (152): 5,862 files |

### 5a evidence (dead-route guard on the shared walker)

| | Files scanned |
|---|---|
| Before (its own walker, `build` / `dist` / `coverage` skipped at every depth) | 5,368 |
| After (shared walker) | **5,376** |

The eight newly read files are under `app/api/onboarding/build/` and `lib/business-os/insight/coverage/`,
which is exactly the D3 class. The guard is green after 5a (8/8) and after 5b (10/10); a new assertion
pins `app/api/onboarding/build/route.ts` as scanned.

### The runner

`npm run test:security-guards` on the tree: exit 0, last lines
`security-guards: expected 4 suites, 4 ran.` and `security-guards: OK. All 4 suites ran, 113 tests passed.`
(identity 68, agents 29, egress 6, dead-route 10). 17.8 s wall locally.

| Case | Behaviour |
|---|---|
| A suite missing (M9) | Jest alone: `Test Suites: 3 passed, 3 total`, exit 0. Runner: `suite did not run: lib/security/__tests__/identity-surface.guard.test.ts (moved, renamed or deleted? edit SUITES)`, **exit 1** |
| `-- --passWithNoTests` (M14) | `refusing extra arguments ["--passWithNoTests"]`, **exit 2**, Jest never started |
| A narrowing path as an argument | Same refusal, exit 2 |

### Mutation controls (G8)

Each run alone, through one script: back up the file outside the repository, record the md5, apply the
mutation with a `node -e` string replacement, run the command, restore from the backup, check `cmp`,
the md5 and `git diff --quiet` (tracked files). Every restore was byte-identical and every tracked file
came back clean against `HEAD`. Planted files were deleted with their folders.

| # | File | Mutation | Command | Observed |
|---|---|---|---|---|
| M1 | `app/api/audit/query/route.ts` | `.has('x-user-id')` → `.get(…)` | identity guard | Red: `FINDING I1a app/api/audit/query/route.ts:38 (GET) headers.get('x-user-id')`; the live shape-3 check also red |
| M2 | `app/api/v6/generate-ir-intent-contract/route.ts` | after `getUser()`, read header `X-User_Id` | identity guard | Red: `FINDING I1a …:65 (POST) headers.get('X-User_Id')` (session present, still red) |
| M3 | `app/api/agents/route.ts` | re-add the 2dd1186e^1 helper, unused | identity + agents guards | Red in both: `FINDING I1a …:20 (getUserIdFromRequest)`, `FINDING I3 …:19 getUserIdFromRequest`; agents guard `S-1 "x-user-id"`, `S-3 "getUserIdFromRequest"` |
| M4 | `app/api/test/generate-agent-v5-test-wrapper/route.ts` | remove both session calls, restore `userId` in the multi-line destructure | identity guard | Red: `FINDING I2 …:103 (POST) {enhancedPrompt,technicalWorkflow,userId,provider,model,skipDslBuilder,}=body` |
| M5 | `app/api/llm/context/route.ts` | `getUser()` → `getUserX()` | identity guard | Red: four `FINDING I2` lines (`searchParams.get('userId')`, `parsed.data.userId`) |
| M6 | the guard | delete the intake entry | identity guard | Red: `I2 PERMANENT: 2 entries, cap 3` and `FINDING I2 app/api/website/booking/intake/route.ts:60 (GET)` |
| M7 | the guard | add an entry for `app/api/agents/route.ts` | identity guard | Red: `I2 PERMANENT: 4 entries, cap 3` and `EXEMPTION … matches 0 findings, must match exactly 1` |
| M8 | `app/api/cron/process-queue/route.ts` | `? verifySignatureAppRouter(handler)` → `? handler` | identity guard | Red: `FINDING I2 …:412 (handler) body.user_id` |
| M9 | the guard file | rename to `.off` | `npm run test:security-guards` | Exit 1, see [the runner](#the-runner) |
| M10 | `lib/auth.ts` | (a) append `'https://auth.example.com/api/oauth/token'`; (b) append `fetch('/api/oauth/token')` | dead-route guard | (a) green 10/10; (b) red: `"lib/auth.ts: /api/oauth/token"` |
| M11 | new `app/zz-nc/route.ts` | multi-line `userId` destructure, no session | identity guard | Red: `FINDING I2 app/zz-nc/route.ts:3 (POST) {enhancedPrompt,userId,}=body` |
| M11b | new `app/zz-nc/[userId]/route.ts` | a handler with no session | identity guard | Red: `FINDING I2c app/zz-nc/[userId]/route.ts:1 (<module>) <path>` |
| M12 | `app/api/cron/insight-detect/route.ts` | duplicate the pinned read | identity guard | Red: two findings at `:300`/`:301` and `EXEMPTION … matches 2 findings` |
| M13 | `app/api/cron/insight-hypotheses/route.ts` | drop `&& process.env.NODE_ENV === 'development'` | identity guard | Red: `FINDING I2 …:111` and `EXEMPTION … no longer guarded by …` |
| M13b | `app/api/cron/insight-detect/route.ts` | same, in the file with a second development condition | identity guard | Red, same message (the SC-1 check is tied to the read's variable) |
| M14 | — | `npm run test:security-guards -- --passWithNoTests` | runner | Exit 2, refused |

QA re-runs M4, M8 and one of M12 / M13 (SA).

### Verification

| Check | Result |
|---|---|
| `npm run test:security-guards` | Green, 4 suites / 113 tests, count printed |
| Admin guard before and after commit 1 | 127/127 both, identical names |
| Neighbouring suites (`tailwind-css-escape`, `envConfigHardening`, `jest-no-network`, `jest-gate-check.g8`, `sheetjsPin`, all of `lib/security/__tests__`, the SECURITY DEFINER guard, the admin guard) | All green except `publicEndpointsAreThrottled.guard.test.ts`: 3 failures. That suite imports only `fs` and `path` and reads route files this diff does not touch, so its result cannot depend on this diff; the same guard was recorded failing on the base during the B6 review |
| eslint on the six new or changed source files | 0 problems |
| Workflow YAML | Parses (`js-yaml`); step `if:` as SC-6 |
| Full `tsc` (`rm -rf .next/types && NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p tsconfig.json`) Finished (exit 2, no out-of-memory or V8 trace; 2,652 output lines, 1,801 pre-existing `error TS` lines elsewhere). **0 errors in the touched files**; all five touched `.ts` files are in the program (`tsc --listFilesOnly`). The `.mjs` runner is outside `tsc` and linted instead |
| `npm run build` | Not run: no shipped file changed. The Tailwind escape hazard it would catch is covered by the green `tailwind-css-escape` guard |

### Commit map

The split for the release manager, **as finalised after SA's code review**: every commit is whole
files, so no hunk-level staging is needed. Order 1 → 2–4 → 5 → 6 → 7 → 8 → 9; each commit's suites are
green at that point (the runner in 7 lists only suites that exist by then).

| # | Message | Files |
|---|---|---|
| 1 | `refactor(test): share the guard source-file walker` | `tests/helpers/guard-file-walk.ts` (new); `lib/admin/__tests__/admin-authz-surface.guard.test.ts` (whole diff) |
| 2–4 | `test(security): repo-wide identity guard (I1-I3)` | `lib/security/__tests__/identity-surface.guard.test.ts` (new, whole file, including the post-review edits). One commit, as SA agreed |
| 5 | `test(plugins): dead-route guard on the shared walker, and CR1` | `app/api/plugins/__tests__/dead-plugin-routes-removed.guard.test.ts` (whole diff). 5a and 5b merged per SA |
| 6 | `docs(test): keep the agents identity guard beside the repo-wide one` | `app/api/agents/__tests__/identitySource.guard.test.ts` (header only) |
| 7 | `chore(test): test:security-guards with a run-count check (G7)` | `.github/ci/security-guards.mjs` (new); `package.json` (one line) |
| 8 | `ci: run the security guards in the admin authz job` | `.github/workflows/admin-authz-guard.yml` |
| 9 | `docs(workplans): identity sweep Slice A plan and records` | `docs/workplans/identity-sweep-slice-a-guard-workplan.md` (new); `docs/workplans/IDENTITY_SWEEP_WORKPLAN.md` (one status line) |

### Owed after the diff is approved

- The new step's real CI time on the first run (SC-6 (4); over 30 s goes back to SA).
- User step 4 under Option B: a `workflow_dispatch` run on a short-lived branch adding a route that reads a user-id header, showing the job red at the new step; record the run here.
- At merge: tick A13, B7 and B9 in the sweep workplan.

---

## SA Code Review

**Code Review by SA — 2026-12-06**
**Status:** Approved with changes. CR-1 and CR-2 are small edits to the guard file. Make them, re-run
`npm run test:security-guards`, then go to QA sign-off. No further SA pass is needed if the edits are as
written below. CR-3 is a ship-drill step, not a code change.

### Verification run by SA (read-only)

| Command | Result |
|---|---|
| `npm run test:security-guards` | Exit 0. 4 suites, 113 tests (identity 68, agents 29, egress 6, dead-route 10). Runner printed `expected 4 suites, 4 ran` |
| `npx jest lib/admin/__tests__/admin-authz-surface.guard.test.ts --ci` | 127 / 127, the same count as before commit 1 |
| `npx eslint` on the six changed source files | 0 problems |
| Probes of the exported `analyseRoute` / `evaluate`, run from a Jest config outside the repository (nothing written to the worktree) | Results in the findings below |

### SC compliance

| # | Verdict |
|---|---|
| SC-1 | **Right, and better than ruled.** Plain "the function contains the text" would be fooled in `insight-detect`: its `runJob` holds a second development-only condition, and M13b proves that. Two weak spots, neither blocking. (a) The assignment is matched on raw text, so a reformat of the pinned line breaks the entry: a line-wrapped `.get(\n 'userId'\n)` or a type annotation (`const onlyUser: string \| null = …`) turns it red. The key itself ignores whitespace. (b) `onlyUser \|\| process.env.NODE_ENV === 'development'` still passes. See S-1. Both edits would be to a pinned line, so a red there is acceptable |
| SC-2 | Correct: file + top-level name + read with whitespace removed, exactly one match, no line number. M12 and the duplicate-read fixture prove it |
| SC-3 | Correct: `collectRouteFiles(root)` lists `<root>/app` only, the root-only skip is relative to the root passed in, and the temporary tree checks `build/`, `archive/` and `app/build/` |
| SC-4 | Correct: I1b runs only in `analyseRoute`. `analyseSourceForHeaderReads` is I1a only |
| SC-5 | Correct: one `--json --outputFile` run; set equality on `testResults[].name`; `success`; at least one test per suite; extra arguments refused (exit 2); built-ins only. See S-4 |
| SC-6 | Correct: the step name and `if: ${{ !cancelled() && … }}` are as ruled; there is a header paragraph; the `permissions:` comment is fixed; job name, triggers and `NODE_VERSION: '18'` are unchanged. Real CI time is still owed |
| SC-7 | Correct: G4, G5 and the out-of-route helper fixtures all assert "not flagged" |
| SC-8 | Correct: the D3 test now also refuses `listSourceFiles`; 5a counts recorded (5,368 → 5,376) |
| SC-9 | Correct, with fixtures. `JSON.parse` of something other than the raw body is not treated as a schema parse |
| SC-10 | Correct: derived corpus, floor 3 |
| SC-11 | Done in the guard header and the dead-route guard. Two stale doc lines remain; see S-6 |

### Code Review Comments

1. **CR-1. `lib/security/__tests__/identity-surface.guard.test.ts:547` and `:552`: the floors are too tight for a required check. Priority: Medium.**
   - The route floor is 500 against 520 today, a margin of 20. Any cleanup PR that deletes 21 route files would turn `Admin authz surface guard` red, and that is a plausible PR: test surfaces and dead routes are being removed.
   - The non-route floor is 1,800 against 1,994. The comment on it says it should catch "an emptied scan, not drift".
   - The sibling guards keep wide margins: the admin guard has 500 against about 2,500, and the egress guard has 200 against about 500.
   - Edit: lower them to `toBeGreaterThanOrEqual(300)` and `toBeGreaterThanOrEqual(1000)`, and give each a message saying it is a vacuity floor, to be lowered rather than worked around if a deliberate deletion trips it. The independent-listing equality and the required paths still prove the wiring.
   - Also give the required-paths `it.each` (`:558-566`) the same "moved or deleted on purpose? edit this list" error the live false-positive list already has. `app/api/test/generate-agent-v5-test-wrapper/route.ts` is a test surface and a likely future deletion.

2. **CR-2. `:327-347` (I3): a function that returns a Response is treated as a helper handing out an identity. Priority: Medium.**
   - Handlers are recognised by HTTP method name only. A named handler passed to a wrapper (`export const GET = withX(handler)`; 24 route files use this shape, including both pinned crons) or a `handleX(body)` helper is therefore an I3 candidate.
   - If its return mentions the variable a read was assigned to, the rule fires, and it has no session exemption. Probed:
     - `async function handler(req) { await requireAdmin(l); const userId = …searchParams.get('userId'); return NextResponse.json({ userId }); }` gives `I3:handler`;
     - a `handleUpdate(body)` helper returning `NextResponse.json({ ok, t })` with `t = body.userId`, in a file that calls `getUser()`, gives `I3:handleUpdate`.
   - Both are legitimate admin-target shapes, so either would fail a required check, and the FIX text ("take the id from `getUser()`") would be the wrong advice.
   - Edit: in `returnsIt`, skip a return expression that starts with a response construction: `/^\s*(?:new\s+)?(?:Next)?Response\b/`.
   - Add the first probe as a must-NOT-flag fixture.
   - A function that returns a Response does not hand an identity to its caller, so I3 loses nothing: FN2 and the arrow-helper fixture still flag.

3. **CR-3. Ship drill step 1: `npm run build` was not run. Priority: Medium (process).**
   - This plan's own test plan requires it.
   - Three new files that the Tailwind scan reads hold regex literals with backslashes: the guard under `lib/`, `tests/helpers/` and `.github/ci/*.mjs`. The `tailwind-css-escape` guard is green, but it is a backstop, not the build.
   - Run `npm run build` (and filter `tsc` to touched files again after CR-1 and CR-2) before the push.

### Optimisation Suggestions (non-blocking)

- **S-1 (SC-1).**
  - Find the assigned variable on whitespace-squashed text, or reuse the guard's own `DECL` pattern, which already allows a type annotation. A reformat of a pinned line should then not go red.
  - Optionally require the condition to contain `<var>&&<required>` or `<required>&&<var>`, so that changing `&&` to `||` breaks the entry.
- **S-2 (session sources).** `SESSION_CALL` matches the name on any receiver, so `repo.getUser(body.userId)` counts as a session: probed, no I2 finding. Today every `getUser(` in a route file is either the bare call or `.auth.getUser(`, and every `requireAdmin(` is the bare call. So a pattern that accepts only those forms changes no result today and closes the hole: no `[\w$.]` before the name, or `.auth.` directly before `getUser`.
- **S-3 (I2 coverage, header honesty).** I2 reads only the names `userId`, `user_id` and `user-id`. I1 reads more: `ownerId`, `actorId` and `uid` reads are not flagged (probed). A body reached through a cast is not resolved unless the variable has a body-like name: `(await req.json()) as X` assigned to `data` is not resolved. The four live casts are all named `body`, so they are covered. Add one line to the header's "Also out of reach" naming both, so that green is not over-read.
- **S-4 (runner).** `assertionResults.length` counts skipped and todo tests, so a suite made entirely of `it.skip` passes "at least one test". Count `status === 'passed'` instead.
- **S-5 (I1b).** In a `.tsx` route, an apostrophe in JSX text (`<div>Don't</div>`) shifts the quote pairing, and I1b goes blind for the rest of that file (probed). There are no `.tsx` route files today. Name it in the header or skip that case; do not build more.
- **S-6 (docs).**
  - This document's Overview still says "no guard, workflow or script has been written".
  - The sweep workplan's Slice A line still says "awaiting SA review".
  - Update both in the docs commit.
  - The header's I4 line describes the Q8 ticket as "unauthenticated service-role read surfaces". "Resource-id ownership (the Q8 class)" says the same without describing an open class in a public file.
- Accepted as designed, no change needed: the body-name backstop and any `await x.json()` (including an outbound `fetch` response) count as request-sourced. A no-session route that reads `payload.userId` from a signed token, or `data.user_id` from a third-party response, would be flagged (probed). That needs a PERMANENT entry, which is the review moment the allow-list exists for.

### False-positive review (the main risk), summary

| Vector | Finding |
|---|---|
| CRLF / LF | Neutral. `prepare` normalises before stripping; this worktree is `w/crlf` and green, and CI is LF. SC-1 reads the normalised text. The CR1 regex has no newline sensitivity |
| Path separators | Every comparison goes through POSIX `toRel`, in the guard and in the runner |
| Walker order | Both route listings are `.sort()`ed; the dead-route offenders compare to `[]` |
| Untracked local folders | Locally, untracked route files appear on both sides of the equality, so no mismatch. CI sees tracked files only |
| Negative control leak | It writes only under `os.tmpdir()`, removed with `rmSync(force)`. A killed run leaves nothing in the repository. The runner's results directory is the same |
| Brittle matching | CR-1 and CR-2 above; SC-1 per S-1 |

### Walker extraction and 5a

- The root-only test changed from `path.dirname(full) === REPO_ROOT` to an equality of `path.resolve` on both sides. That is equivalent for the admin guard, whose `REPO_ROOT` is already normalised. Dev's parity script and SA's 127/127 rerun agree.
- 5a: the dead-route `SCAN_ROOTS` never include a root-level build directory, so the change only adds the eight `build/` and `coverage/` files below the root. The guard is green on them, so 5a cannot be red on `main` at merge.

### Node 18 (runner)

Only `node:child_process`, `node:fs` (`mkdtempSync`, `rmSync` from 14.14), `node:os`, `node:path`, `node:url` and `import.meta.url` in an `.mjs` file, plus `??`. Nothing newer than Node 16. The CR1 lookbehind needs Node 10 or later. Jest and ts-jest already run on 18 in this job.

### Commit map

- **Merge 5a and 5b** into one commit, `test(plugins): dead-route guard on the shared walker, and CR1`.
- Interactive `git add -p` is not available to the agents, and a hand-built `git apply --cached` patch is riskier than the gain. Both halves touch one file and both are tests.
- One commit for 2–4 is agreed.
- Keep the order 1 → 2–4 → 5 → 6 → 7 → 8 → 9: each commit's suites are green at that point, because the runner (7) lists only suites that exist by then.

### Code Approved for QA: Yes, conditional on CR-1 and CR-2 as written, with CR-3 before the push

---

## QA Testing Report

**QA — 2026-12-06**
**Verdict: PASS WITH NOTES.** One Medium bug in the runner (B1, the same issue as SA's S-4, shown here to be exploitable). No High bug. QA tested the tree **before** SA's CR-1 and CR-2 edits, so a smoke re-run is owed once they land.
**Test mode:** full
**Strategy used:** A (Jest: the guard's own exported analyser, driven from a Jest config outside the repo) and C (mutation scripts, runner exits, an all-LF copy of the tree). E2E does not apply: no UI.
**Focus:** security, schema (static guards), CI
**Skipped:** `npm run build` (SA's CR-3, owed by Dev before the push); the real CI step time (SC-6 (4), owed after the first CI run)
**Input source:** prompt keywords (TL brief), SA's G8 list

### Test Coverage

| # | Check | Result | Evidence |
|---|---|---|---|
| 1 | M4: `generate-agent-v5-test-wrapper` with `testSurfaceRouteGate(` and `getUser()` neutralised and `userId,` added back to the multi-line destructure | ✅ Red as expected | `● … I1a, I1b, I2, I2c, I3: no unexempted finding and no broken exemption`; `FINDING I2 app/api/test/generate-agent-v5-test-wrapper/route.ts:113 (POST) {enhancedPrompt,technicalWorkflow,userId,provider,model,skipDslBuilder,}=body`; 1 failed / 67 passed |
| 1 | M8: `process-queue` export `? verifySignatureAppRouter(handler)` changed to `? handler` | ✅ Red | `FINDING I2 app/api/cron/process-queue/route.ts:412 (handler) body.user_id`; 1 failed / 67 |
| 1 | M12 (QA variant): a second read under another name, `const auditedAs = …searchParams.get( 'userId' )`, with different spacing, in `insight-detect` `runJob` | ✅ Red | Findings at `:300` and `:301`; `EXEMPTION … matches 2 findings, must match exactly 1`; the "every PERMANENT entry is live" test also red; 2 failed / 66 |
| 1 | M13: `&& process.env.NODE_ENV === 'development'` removed in `insight-hypotheses` | ✅ Red | `FINDING I2 …insight-hypotheses/route.ts:111 (runJob)`; `EXEMPTION … no longer guarded by …`; 1 failed / 67 |
| 1 | Restore proof for every mutation | ✅ | Backed up outside the repo; `cmp` identical and md5 unchanged after restore (M4 `f8c3f03d…`, M8 `f53b6bc3…`, M12 `83abb134…`, M13 `9b7a3b9f…`); `git diff --quiet` clean for each tracked file |
| 2 | Runner green | ✅ | Exit 0; `expected 4 suites, 4 ran`; identity 68, agents 29, egress 6, dead-route 10; `OK. All 4 suites ran, 113 tests passed.`; 18.2 s wall |
| 2 | One suite missing: the dead-route guard renamed to `.off`, a different suite from Dev's M9 | ✅ | Jest alone: `Test Suites: 3 passed, 3 total`. Runner: `suite did not run: app/api/plugins/__tests__/dead-plugin-routes-removed.guard.test.ts (moved, renamed or deleted? edit SUITES)`, **exit 1**. Restored, `cmp` identical |
| 2 | `npm run test:security-guards -- --passWithNoTests` | ✅ | `refusing extra arguments ["--passWithNoTests"]`, **exit 2**; no Jest output at all |
| 2 | Extra path argument, and `node … -t foo` | ✅ | Both refused, exit 2 |
| 2 | A test changed to fail (egress floor `> 200` changed to `> 200000`) | ✅ | Exit 1; `FAIL …plugin-definition-egress…`; `Jest reported failure.` and `Jest exited 1.` |
| 2 | A skipped test or suite (`.skip`) | ❌ **B1** | See Bugs |
| 3 | Line endings. The worktree is `w/crlf` (autocrlf), so the CI-like direction is CRLF to LF. All three allow-listed files converted to LF together | ✅ Unchanged | 68 / 68 green; restored to CRLF; `cmp` identical; CR counts back (1113 / 235 / 237); `git diff --quiet` clean |
| 3 | Whole tree in LF, as CI sees it: `git -c core.autocrlf=false archive 323a30d3` plus Dev's 8 code files converted to LF, in a scratch directory with a junction, then `node .github/ci/security-guards.mjs` | ✅ | Exit 0, 4 suites, 113 tests, identical per-suite counts. Line endings do not change the result |
| 4 | Negative-control hygiene | ✅ | `git status --porcelain --untracked-files=all` is byte-identical before and after the identity suite. Nothing is left under `app/`. No `identity-guard-*` or `security-guards-*` folder is left in `os.tmpdir()`. The control's only `writeFileSync` (`:851`) writes under `fs.mkdtempSync(os.tmpdir())` (`:848`), which is removed with `rmSync(force)` (`:864`) (SQ-6) |
| 5 | Regression: admin guard, dead-route guard and agents guard, run explicitly on the base (`git archive 323a30d3` with a junction) and on the branch | ✅ | Base 164 / 164 (127 + 8 + 29). Branch 166 / 166 (127 + 10 + 29). The +2 are CR1's new tests |
| 5 | Broad sweep: `npx jest "[Gg]uard" --ci --json` (395 suites) on the base and on the branch | ✅ No new failure | Branch: 15 suites / 19 tests fail. The base fails the same 15 suites and the same test names (`diff` of the sorted sets is empty), plus 3 more that are artefacts of the scratch base, not of this diff: `tailwind-css-escape` and the SECURITY DEFINER O-1 tripwire call `git ls-files` (an archive has no `.git`), and one stray suite left over from an older scratch copy. `publicEndpointsAreThrottled` fails 3 on both, as Dev noted. Wall time: branch 6 m 25 s, base 4 m 54 s |
| 6 | Workflow | ✅ | Parsed with `js-yaml`. Job id `admin-authz-guard`, name `Admin authz surface guard`, **unchanged** from 323a30d3. `NODE_VERSION: '18'`. Triggers unchanged. `contents: read`. Step 5 is `Run the security guards (identity, plugin egress, dead routes, agents identity)` with `if: ${{ !cancelled() && steps.scope.outputs.skip != 'true' }}` and `run: npm run test:security-guards`. The npm script is `node .github/ci/security-guards.mjs`, as documented. Node 18: QA has no Node 18 binary locally; the static read agrees with SA's (built-ins only) |
| 7 | Ad-hoc false positives and false negatives | ⚠️ Edge cases | See below. Probes ran through the exported `analyseRoute` / `scanTree` / `evaluate` from a Jest config in the scratchpad. The one tree probe used a `mkdtemp` folder. Nothing was written to the repository |

### Issues Found

#### Bugs (must fix before commit)

1. **B1: the G7 runner passes when a guard's tests are skipped. This is SA's S-4, and it is exploitable.** File: `.github/ci/security-guards.mjs`. Severity: **Medium**.
   - **Steps to reproduce:**
     1. Change `it('I1a, I1b, I2, I2c, I3: no unexempted finding…'` to `it.skip(` in the identity guard.
     2. Also apply M8, a real I2 violation.
     3. Run `npm run test:security-guards`.
   - **Expected:** non-zero exit. The runner exists to prove each guard ran.
   - **Actual:** **exit 0**. Output: `Tests: 1 skipped, 112 passed` and `security-guards: OK. All 4 suites ran, 113 tests passed.` The per-suite line prints `FAIL` for the identity guard, yet the run is green.
   - **A whole suite skipped** (`describe.skip` on the egress guard) also gives exit 0: `Test Suites: 1 skipped … 3 of 4 total`.
   - **Cause:** the "at least one test" check uses `assertionResults.length`, which counts pending and todo tests. Jest's `success` is true when tests are skipped. The OK line also counts skipped tests as passed.
   - **Fix (Dev):**
     - Fail any suite that has an assertion with a status other than `passed`.
     - Fail when the suite status is not `passed`.
     - Count only `status === 'passed'` in the summary.
     - One line in the existing loop. It fits the CR-1 / CR-2 edit. The Jest gate does not catch a `.skip` either.

#### Performance Issues (should fix)

None. The new step is about 18 s locally. The CI time is owed (SC-6 (4)).

#### Edge Cases (nice to fix; none fires on today's tree)

Overlap with SA's notes is marked. Every item was probed through the guard's own code unless it says otherwise.

| # | Kind | Shape | Result | Note |
|---|---|---|---|---|
| E1 | FN | `const { userId } = Object.fromEntries(new URL(req.url).searchParams)`, no session | Not flagged | **New.** 15 route files use `Object.fromEntries(…searchParams)`. Most feed a Zod parse, which *is* resolved; the bare destructure is not |
| E2 | FN | Header-name constant **imported** from another module (`lib/headers.ts` exports `'x-user-id'`; the route calls `req.headers.get(USER_HEADER)`), on a temporary tree | Not flagged | **New.** I1b closes only a same-file constant. Worth one line in the header's "out of reach" |
| E3 | FN | A lib helper that aliases the headers: `const h = req.headers; return h.get('x-user-id')` | Not flagged by I1a in `lib/` | **New.** In a route file, I1b would catch the literal |
| E4 | FN | `req.json().then((b) => b.userId)`; nested `{ user: { id } } = await req.json()` | Not flagged | **New.** Low |
| E5 | FN | `usersRepo.getUser(userId)` with the id from the body | Not flagged | SA's S-2. No such method exists today |
| E6 | FN | `searchParams.get('uid')` / `'ownerId'`; `(await req.json()) as X` under a name that is not body-like | Not flagged | SA's S-3 |
| E7 | FN | SC-1: `if (onlyUser \|\| process.env.NODE_ENV === 'development')` **and** `if (onlyUser && !(process.env.NODE_ENV === 'development'))` | Still exempted | SA's S-1 covers `\|\|`. **The negated form is new.** A reviewer would see it on a pinned line. Low |
| E8 | FP | I1b on `h.delete('x-user-id')` (stripping a spoofed header before forwarding, a security-positive act) and on `h.set('x-user-id', u.id)`, in a route **with** `getUser()` | Flagged I1b | **New.** `.has(` is exempt, `.delete(` is not. Consider exempting `.delete(` too |
| E9 | FP | Any receiver's `.get('userId')` (a `Map`); `JSON.parse` of **any** `await x.text()`, for example a storage download; `.json()` of an outbound `fetch`; a Zod parse of a DB row; a `payload` object built in code. Each only in a route file with no session source | Flagged I2 | The `fetch` and `payload` cases are SA's "accepted as designed". The `Map`, `.text()` and DB-row parse cases are new. Each would need a PERMANENT entry, which is the designed review moment |
| E10 | FN | CR1 (dead-route guard): a reference to our own route by absolute URL, `fetch('http://localhost:3000/api/oauth/token')` or `https://<our-domain>/api/oauth/token` | Not counted | **New.** This is the trade-off CR1 makes deliberately. Evaluated on a copy of `referencesLiteral`, which is not exported |

Also seen, no action needed: the step has `!cancelled()`, so if `npm ci` fails it still runs and fails on a missing Jest. The job is already red at that point.

### Test Outputs / Logs

```text
$ npm run test:security-guards            # green
security-guards: expected 4 suites, 4 ran.
security-guards: OK. All 4 suites ran, 113 tests passed.          (exit 0)

$ (dead-route guard renamed .off) npm run test:security-guards
Test Suites: 3 passed, 3 total
security-guards: suite did not run: app/api/plugins/__tests__/dead-plugin-routes-removed.guard.test.ts (moved, renamed or deleted? edit SUITES)   (exit 1)

$ npm run test:security-guards -- --passWithNoTests
security-guards: refusing extra arguments ["--passWithNoTests"]. …   (exit 2)

$ (B1: it.skip on the I1-I3 test + M8 applied) npm run test:security-guards
Tests:       1 skipped, 112 passed, 113 total
  FAIL lib/security/__tests__/identity-surface.guard.test.ts (68 tests)
security-guards: OK. All 4 suites ran, 113 tests passed.          (exit 0)  <- B1

Guard sweep ("[Gg]uard", 395 suites): branch 15 failed suites / 19 tests; base the same 15 + 3 archive artefacts.
```

### Cleanup state

- **One deliberate exception to one-at-a-time.** B1's reproduction needed two files changed at once (the guard and `process-queue`). Each had its own backup, and each was restored and proven with `cmp`.
- **Every mutated file restored byte-identical**, with `git diff --quiet` clean where the file is tracked and not one of Dev's.
- **Renamed files are back.** No `.off` file remains.
- **Scratch extractions removed.** Both scratch directories (the base and the all-LF copy) had their `node_modules` junction removed with `(Get-Item).Delete()` first, and only then were the folders deleted. The shared `node_modules` is intact (jest present, 843 entries) and the worktree's junction is unchanged.
- **A pre-existing scratch folder was reused by mistake.** The scratchpad already held a `base` folder from an older session. The extraction overwrote it, apart from three stray files, which were copied to `scratchpad/base-preexisting-strays/` before the deletion.
- **Nothing stashed.** QA ran no `git stash`. The three entries already in `git stash list` were not touched.
- `git status --porcelain` is byte-identical to the start of QA and lists only Dev's 10 paths: 6 modified (`admin-authz-guard.yml`, `identitySource.guard.test.ts`, `dead-plugin-routes-removed.guard.test.ts`, `IDENTITY_SWEEP_WORKPLAN.md`, `admin-authz-surface.guard.test.ts`, `package.json`) and 4 untracked (`security-guards.mjs`, this workplan, `identity-surface.guard.test.ts`, `guard-file-walk.ts`). This report is the only QA edit, to this already-listed workplan.

### Final Status
- [ ] All acceptance criteria pass — ready for commit
- [x] Issues found — Dev must address before commit:
  - SA's CR-1 and CR-2 (pending);
  - B1, Medium: a one-line runner fix, recommended in the same edit;
  - CR-3: `npm run build` before the push.
  - Then QA re-runs smoke: `npm run test:security-guards` green, the B1 reproduction red, and M8 red.

---

## Post-review changes (Dev) — 2026-12-06

SA's code review (CR-1 to CR-3, S-2, S-3, S-5, S-6) and QA's B1 and E8, applied. Still nothing staged or
committed. The guard file now has 75 tests (68 before).

### Changes

| Item | Change | Proof |
|---|---|---|
| CR-1 | Floors lowered to 300 route files and 1,000 non-route files, each through a helper whose message says it is an emptied-scan floor, to be lowered (not worked around) after a deliberate deletion. The required-paths `it.each` now fails with "If it was moved or deleted on purpose, edit this list" | Guard green |
| CR-2 | `returnsIt` skips a return that starts with `/^\s*(?:new\s+)?(?:Next)?Response\b/`. Two must-NOT-flag fixtures: SA's admin probe (a named `handler` with `requireAdmin`, passed to `withCronRunRecord`, returning `NextResponse.json({ userId })`) and the `handleUpdate(body)` helper | With the skip reverted by hand (`!RESPONSE_RETURN.test(m[1]) &&` → `true &&`), both fixtures went red with `"I3"`; restored, `cmp` identical. FN2 (both rows) and the arrow-helper fixture still flag |
| QA B1 | Runner: a suite fails if its status is not `passed` or any test is not `passed`; only passed tests are counted and printed | See [B1 reproduction](#b1-reproduction) |
| S-2 | Session sources must be bare calls (nothing from `[\w$.]` before the name), or `.auth.getUser(`, or `.constructWebhookEvent(` (a method by design). Four fixtures (`repo.getUser(body.userId)` and `x.requireAdmin(…)` are not sessions; the bare call and `.auth.getUser()` are) | Over all 520 route files: 435 have a session source under the old pattern and 435 under the new; **0 files differ**. Today's results are unchanged |
| QA E8 | I1b also ignores a header-shaped literal that is the first argument of `.delete(` or `.set(`, like `.has(`: a removal or a write can never yield an identity. One must-NOT-flag fixture (`h.delete('x-user-id'); h.set('x-user-id', u.id)`) | One regex alternation; guard green |
| S-3, S-5 | Guard header "Also out of reach" now also names: other id names (`ownerId`, `uid`) outside I1's header rule; a cast body under a non-body variable name; `Object.fromEntries(searchParams)` destructuring; a header-name constant imported from another file; the JSX-apostrophe case for I1b in `.tsx` routes | Header text |
| S-6 | This Overview no longer says nothing was written; the sweep workplan's Slice A line reads "implemented, SA + QA reviewed, awaiting user diff approval"; the guard header's I4 line names the Q8 ticket as "resource-id ownership" | Text |
| Commit map | 5a and 5b merged into commit 5; order 1 → 2–4 → 5 → 6 → 7 → 8 → 9; every commit is whole files now | [Commit map](#commit-map) |

S-1 (the SC-1 assignment matched on raw text; `||` and negated forms) and QA's other edge cases were not
asked for and are left as recorded in the reviews.

### B1 reproduction

QA's reproduction, re-run: `it.skip` on the guard's `I1a, I1b, I2, I2c, I3: no unexempted finding…` test
**plus** M8 (the QStash wrapper removed in `process-queue`), then `npm run test:security-guards`:

```text
Tests:       1 skipped, 119 passed, 120 total
  FAIL lib/security/__tests__/identity-surface.guard.test.ts (74 passed, 1 not passed)
security-guards: suite status is 'focused', not 'passed': lib/security/__tests__/identity-surface.guard.test.ts
security-guards: test is 'pending', not 'passed' (a skip switches the guard off): … I1a, I1b, I2, I2c, I3: no unexempted finding and no broken exemption
exit=1
```

Both files restored from backups: `cmp` identical, md5 unchanged (`554eee0c…`, `f53b6bc3…`),
`git diff --quiet` clean for `process-queue`. A whole-suite skip (`describe.skip` on the egress guard) is
also red: `suite status is 'skipped'`, six `test is 'pending'` lines, `suite passed no tests`, exit 1;
restored, `cmp` identical.

### Verification after the changes

| Check | Result |
|---|---|
| `npm run test:security-guards` | Exit 0: `expected 4 suites, 4 ran`; agents 29, egress 6, dead-route 10, identity 75 passed; `OK. All 4 suites ran, 120 tests passed.` |
| Admin, dead-route and agents guards | 166 / 166 (127 + 10 + 29) |
| eslint on the six changed source files | 0 problems |
| Full `tsc` (`rm -rf .next/types && NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p tsconfig.json`) | Finished, no out-of-memory trace; 1,800 pre-existing errors elsewhere; **0 in the touched files** |
| `npm run build`, plain, in this worktree | `✓ Compiled successfully` (so the CSS / Tailwind step passed), then `Build error occurred` / `Error: Failed to collect page data for /api/admin/chat-usage`, after `Error: supabaseUrl is required.`. The worktree has no `.env`; `.github/workflows/build.yml` documents that the build "dies collecting page data" without the Supabase variables present. Not caused by this diff (no route file changed) |
| `npm run build` with the placeholder variables `build.yml` sets for CI (`https://ci.invalid`, `ci-not-a-real-key`, …; no real values) | **Exit 0**: `✓ Compiled successfully`, `✓ Generating static pages (332/332)`. No crash, no out-of-memory |
| `git status --porcelain` | The same 10 paths: 6 modified, 4 untracked |

---

## Commit Info

| Item | Value |
|---|---|
| Branch | `fix/identity-sweep-slice-a-guard`, cut from `origin/main` 323a30d3 |
| Commits | `2383d035` shared walker · `9eb0b3a8` identity guard · `3b43ec31` dead-route guard on the walker + CR1 · `a64a5776` agents guard header · `9539f907` runner + script · `9d3a8ad5` CI step · `64fb3d89` docs |
| PR | #751, into `main`. The user approved the diff and the merge |
| Merge commit | `bd89aef8`, 2026-12-06 |

---

## After merge (2026-12-07)

| Item | Result |
|---|---|
| Step time in CI | The new step took **5 s** on the PR's run (the architect's limit is 30 s). The admin guard step before it took 14 s |
| Blocking proof | A short-lived branch off `main` 29112aef added one route whose `GET` reads `x-user-id` from the request headers, and nothing else. A `workflow_dispatch` run of the admin authz workflow on that branch left `Admin authz surface guard` **red at the new step**, with `FINDING I1a app/api/zz-identity-guard-proof/route.ts:7 (GET) headers.get('x-user-id')`. The runner reported `expected 4 suites, 4 ran` and 1 failed, 119 passed. The admin guard step stayed green. The branch was deleted without a PR. That check is required on `main`, so a PR carrying such a route cannot merge |
| Sweep workplan | A13, B7 and B9 ticked in `IDENTITY_SWEEP_WORKPLAN.md` |

---

## Change History

| Date | Change | Details |
|------|--------|---------|
| 2026-12-06 | Created | Slice A plan re-verified against `main` 323a30d3. All gated rows are merged, so there are no PARKED exemptions: A2 and A11 are obsolete and B7 collapses here. A prototype of I1–I3 over 520 route files finds no I1 or I3 finding and three I2 reads with no session source: the § D intake GET (the one PERMANENT entry) and two cron routes, listed as findings for SA. The prototype run over the pre-sweep base flags every fixed request-identity row. `stripComments` is already shared; the walker is not (commit 1). The older guards already run in the required Jest gate, so CI placement goes back to SA with runtime numbers. 12 open questions. No code written. |
| 2026-12-06 | SA review | Approved with changes SC-1 to SC-11. SQ-1 (c) with a development-gate condition on the entry; SQ-2 Option B with `!cancelled()` on the new step; Node 18 kept; route enumeration under `app/` only; I1b route-only; the runner checks the suites that actually ran; known gaps written as fixtures; M12–M14 and M11b added. Blocking proof under B by a dispatch run |
| 2026-12-06 | Implemented (uncommitted) | Shared walker extracted (admin guard 127/127 before and after, walker parity over 5,862 files); identity guard with I1a, I1b, I2, I2c, I3, three PERMANENT I2 entries (cap 3), 68 tests; dead-route guard moved onto the walker (5,368 → 5,376 files) and CR1; agents guard kept (A13); `test:security-guards` runner; second step in the admin authz job. SC-1 built stricter than asked (tied to the read's variable). SC-9 measured: no new finding. Mutation controls M1–M14 (with M11b, M13b) recorded. Commit map written; nothing staged |
| 2026-12-06 | SA code review | Approved with changes. SC-1 to SC-11 verified; the SC-1 variable-tied check accepted. CR-1: lower the vacuity floors (routes 300, non-route 1,000) and add a message to the required-paths list. CR-2: I3 skips returns that build a Response, plus a fixture. CR-3: `npm run build` before the push. Merge commits 5a and 5b. Optimisations S-1 to S-6 are non-blocking |
| 2026-12-06 | Post-review changes (uncommitted) | CR-1 floors 300 / 1,000 with emptied-scan messages; CR-2 Response returns skipped by I3, with two fixtures proved red without the fix; QA B1 fixed (a skipped test or suite now fails the runner; reproduction red, exit 1); S-2 bare-call session sources (0 of 520 route files change); QA E8 `.delete(` / `.set(` ignored by I1b; S-3 / S-5 / S-6 text. Commit map: 5a + 5b merged. Runner 4 suites / 120 tests; tsc 0 errors in touched files; build exit 0 with CI's placeholder variables, plain local build fails collecting page data for lack of a `.env` |
| 2026-12-06 | Committed and merged (RM) | Seven commits; before the push the public-repo scan stopped on the "Disclosure check" paragraph, which was cut to two lines in commit 7. PR #751 merged as `bd89aef8` |
| 2026-12-07 | After merge | Step time 5 s. Blocking proven by a dispatch run on a short-lived branch (the check went red at the new step on an I1a finding); branch deleted. Commit Info filled in |
