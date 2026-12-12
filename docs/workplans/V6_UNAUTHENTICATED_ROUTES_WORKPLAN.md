# V6 Unauthenticated Routes — Delete or Gate

> **Last Updated**: 2026-12-12

## Overview

Six `app/api/v6/*` routes have no auth gate, and middleware does not authenticate `/api/*` (`middleware.ts`). Anyone on the internet can POST to them and spend our LLM money. This slice decides, per route, whether to **delete** it (no live caller) or **gate** it (`getUser()` for a user route, `requireAdmin()` for a test/dev surface), and adds a Jest guard so a v6 route without a gate fails CI.

Found during the CORS wildcard removal (`fix/v6-cors-wildcard`, [V6_CORS_WILDCARD_REMOVAL_WORKPLAN.md](/docs/workplans/V6_CORS_WILDCARD_REMOVAL_WORKPLAN.md) §1.4). Read from `origin/main` @ `19a16c7a`.

Branch: `fix/v6-unauthenticated-routes`.

---

## 1. Findings

### 1.1 Every v6 route, gated or not

| Route | Gate on `origin/main` | In this slice? |
|---|---|---|
| `agents/[agentId]/executions/[executionId]` | `getUser()` | — |
| `behavior-rules` | `supabase.auth.getUser()` | — |
| `compile-workflow` | `getUser()` | — |
| `data-decisions`, `data-decisions/[id]/respond` | `supabase.auth.getUser()` | — |
| `execute-test` | `requireAdmin()` + test-surface gate | — |
| `generate-ir-intent-contract` | `getUser()` | — |
| `generate-semantic-grounded` | `getUser()` | — |
| `insights`, `insights/[id]`, `insights/[id]/apply` | `supabase.auth.getUser()` | — |
| **`formalize-to-ir`** | **none** | ✅ the six |
| **`generate-ir-fast-path`** | **none** | ✅ the six |
| **`generate-ir-semantic`** | **none** | ✅ the six |
| **`generate-semantic-plan`** | **none** | ✅ the six |
| **`ground-semantic-plan`** | **none** | ✅ the six |
| **`update-workflow-plan`** | **none** | ✅ the six |
| **`generate-workflow-validated`** | **none** | ➕ found here — see §1.3 |
| **`requirements-lineage`** | **none** | ➕ found here — see §1.3 |

### 1.2 Who calls them

Searched the whole tree at `origin/main` for each path, with and without the `/api/v6/` prefix, and for any import of the route modules.

| Route | Live caller | Only mentioned in | What it spends |
|---|---|---|---|
| `formalize-to-ir` | none | docs; a comment in `generate-semantic-grounded` | LLM (`IRFormalizer`) |
| `generate-ir-fast-path` | none | docs | LLM (`IRFormalizer`) |
| `generate-ir-semantic` | none | comments in `app/v2/agents/new/page.tsx`, `generate-ir-intent-contract`, `featureFlags.ts`; `archive/public/test-v6-declarative.html` | LLM, full pipeline with provider fallback (several calls per request) |
| `generate-semantic-plan` | none | docs | LLM (`SemanticPlanGenerator`) |
| `ground-semantic-plan` | none | docs | `GroundingEngine` |
| `update-workflow-plan` | none | docs; `archive/public/test-v6.html` | LLM (correction handler + translator) |
| `generate-workflow-validated` | none | docs; `archive/public/test-v6-declarative.html` | LLM, full `V6PipelineOrchestrator` |
| `requirements-lineage` | none | docs | LLM (`HardRequirementsExtractor` is LLM-based) |

- `archive/public/` is **not served** — Next only serves `/public`. Those two HTML files were archived 2026-05-20 ([V6_OPEN_ITEMS.md](/docs/v6/V6_OPEN_ITEMS.md)).
- No test imports any of the eight route modules. No config (`vercel.json`, middleware, security route lists) names them.
- Six of the eight already carry `@deprecated` JSDoc, and [V6_OPEN_ITEMS.md](/docs/v6/V6_OPEN_ITEMS.md) has an open, unblocked item "Delete Pipeline B HTTP endpoints" listing them. The live creation flow uses `generate-ir-intent-contract` (gated).

### 1.3 The two extra routes

`generate-workflow-validated` and `requirements-lineage` were not in the CORS list of nine, so they were not in the brief. They are the same hole — ungated, LLM-spending, no caller. The guard in §3 would fail on them, so they cannot be left as they are. Proposed: delete them in the same sweep. **This widens the brief by two routes. ✅ Barak confirmed 2026-12-12: "ok, delete all eight".**

---

## 2. Decision per route (proposed — SA to rule)

| Route | Decision | Why |
|---|---|---|
| `formalize-to-ir` | 🗑 Delete | No caller; deprecated Pipeline B |
| `generate-ir-fast-path` | 🗑 Delete | No caller; deprecated Pipeline B |
| `generate-ir-semantic` | 🗑 Delete | No caller (comments only); deprecated Pipeline B |
| `generate-semantic-plan` | 🗑 Delete | No caller; deprecated Pipeline B |
| `ground-semantic-plan` | 🗑 Delete | No caller; deprecated Pipeline B |
| `update-workflow-plan` | 🗑 Delete | No caller (archived HTML only); extended-IR prototype |
| `generate-workflow-validated` | 🗑 Delete | No caller; deprecated Pipeline B |
| `requirements-lineage` | 🗑 Delete | No caller; debug-only endpoint |

Gating none of them: gating a dead route leaves code nobody runs that still has to be kept compiling and reviewed. If one is ever needed again it comes back from git history, behind a gate the guard enforces.

**Out of scope (follow-ups, already tracked in V6_OPEN_ITEMS.md):**
- `generate-semantic-grounded` — Pipeline B too, but it is gated and has tests. Its deletion stays with the existing open item.
- The Pipeline B library code (`SemanticPlanGenerator`, `IRFormalizer`, `GroundingEngine`, translation handlers). Deleting routes only; the library stays until its own item.

---

## 3. The Jest guard

**File:** `app/api/v6/__tests__/routeAuthGate.guard.test.ts`

- Walks `app/api/v6/**/route.ts`.
- Parses each with the TypeScript compiler API and finds every exported HTTP handler (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`) — as a function declaration or an exported `const`. `OPTIONS` and `HEAD` are exempt (preflight, no work).
- Each handler's own body must call one of the accepted gates, **and** the file must import it from the right module:

| Gate | Import |
|---|---|
| `getUser()` | `@/lib/auth` |
| `requireAdmin(...)` | `@/lib/admin/requireAdminRoute` |
| `<client>.auth.getUser()` | `createAuthenticatedServerClient` from `@/lib/supabaseServerAuth` |

- A handler with no gate fails with the file and the handler name.
- **Cannot pass vacuously:** asserts it found at least the current number of route files and handlers (floor).
- **Proves it can fail:** a self-test runs the checker on three inline sources — no gate, a gate in a different function, a `getUser` imported from the wrong module — and expects each to be rejected; and on a gated source, expected to pass.
- Text-only (no imports of the routes), so it reaches no network and adds well under a second to the gate.

Not checked (said plainly): that the gate's result is **used** (a handler could call `getUser()` and ignore `null`). Every current route returns 401 on a missing user; the existing per-route tests cover that behaviour.

---

## 4. Tasks

| # | Task | Status |
|---|---|---|
| T1 | Delete the eight route folders (§2) | ⬜ |
| T2 | Add the guard (§3); run it red on `origin/main` first (must list the eight), then green after T1 | ⬜ |
| T3 | Docs: V6_OPEN_ITEMS.md — mark the endpoint-deletion item done for the routes removed, leave `generate-semantic-grounded` open; V6_API_REFERENCE.md — note the removed endpoints at the top | ⬜ |
| T4 | Typecheck the touched files; run the guard and the v6 test folder | ⬜ |

No `console.*` conversions: every file that had them is deleted.

---

## 5. Overlap with `fix/v6-cors-wildcard`

That branch (unmerged, commit `27db8527`) edits **six** of the eight files deleted here (the six from the brief; the two extra routes have no CORS block). Whichever merges second gets a modify/delete conflict on those six; the resolution is to keep the deletion. Its `cors-wildcard.guard.test.ts` floors on `> 100` files under `app/api/`, so deleting eight cannot break it.

It also edits three **gated** routes (`compile-workflow`, `execute-test`, `generate-semantic-grounded`). Whichever branch merges second must re-run `routeAuthGate.guard.test.ts` on the merged result, to prove the CORS edits did not move a gate. That session has been told the six are being deleted and is dropping its Pino conversion of them.

---

## 6. SA Review

**Reviewed by SA — 2026-12-12** (read at `19a16c7a`)
**Status:** APPROVED WITH CONDITIONS

### What I checked myself

| Claim | Result |
|---|---|
| The eight have no gate | Confirmed. None of the eight imports `@/lib/auth`, `requireAdminRoute` or `supabaseServerAuth`, and none calls `getUser` / `requireAdmin`. |
| The eight have no live caller | Confirmed. `git grep` over every tracked file outside `docs/` for each path (with and without `/api/v6/`): the only hits are comments (`app/v2/agents/new/page.tsx:61,1288`, `lib/utils/featureFlags.ts:38,43`, `generate-ir-intent-contract/route.ts:15`, `generate-semantic-grounded/route.ts:62,246`) and the two `archive/public/*.html` files. No dynamic construction: the only `v6/${…}` in the tree is the exchange-rate API URL in `CurrencyService.ts`. No module imports any of the eight route files, and no route file exports anything but `POST`/`OPTIONS`. |
| `archive/public` is not served | Confirmed. Next serves only `/public`; `git ls-files public` has no v6 file; `vercel.json` and `next.config.js` have no rewrite to `archive/`. |
| The other eleven are gated | Confirmed — 11 files, 16 handlers: `getUser()` from `@/lib/auth` (executions GET, compile-workflow POST, intent-contract POST, grounded POST); `const supabase = await createAuthenticatedServerClient()` then destructured `await supabase.auth.getUser()` (behavior-rules GET/POST, data-decisions GET/POST, respond POST, insights GET, insights/[id] GET/PATCH/DELETE, apply POST); `requireAdmin(requestLogger)` (execute-test POST). |
| §5 "edits seven of the eight" | **Wrong — six.** `fix/v6-cors-wildcard` (`27db8527`) touches formalize-to-ir, generate-ir-fast-path, generate-ir-semantic, generate-semantic-plan, ground-semantic-plan, update-workflow-plan. The two extra routes have no CORS block. Its guard floors on `> 100` files under `app/api/` (there are 518), so deleting eight cannot break it. |

### Rulings

- **R1 — Delete all eight; gate none.** Agreed. Same reasoning as the identity sweep Slice 0 precedent (`dead-plugin-routes-removed.guard.test.ts`): no caller, and a deleted route cannot regress.
- **R2 — Widening to `generate-workflow-validated` and `requirements-lineage`: approved on the merits** (same hole, both spend LLM money, the guard cannot go green with them). It is still a scope change, so Barak's explicit yes is recorded here before T1.
- **R3 — Guard location** `app/api/v6/__tests__/routeAuthGate.guard.test.ts` is right: `jest.config.js` `testMatch` collects `**/__tests__/**/*.ts`, `jest.gate.config.js` spreads that config, and the quarantine list does not name it.

### Conditions

1. **Barak confirms the widening (R2)** before T1; note it in this doc.
2. **Fix §5** to say six files, and add: the CORS branch also edits three *gated* routes (compile-workflow, execute-test, generate-semantic-grounded). Whichever branch merges second re-runs this guard on the result — the CORS edits must not have moved a gate.
3. **Guard fails closed on any export shape it cannot verify.** Checked methods are `GET POST PUT PATCH DELETE` **and `HEAD`** — only `OPTIONS` is exempt. An exported `HEAD` runs code like any other handler (Next only falls back to `GET` when `HEAD` is absent). `export const POST = wrap(fn)`, `export { h as POST }`, `export { POST } from '…'` and `export default` each **fail** with a message, rather than being skipped.
4. **The gate call must be in the handler's own body.** The walk goes into blocks, `try`, `if` and `await` expressions, but stops at nested function-likes (arrow functions, function expressions, methods). Otherwise a gate inside a callback that is never called would pass.
5. **Resolve gates by local binding, not by text.** Read the import declarations, so `import { getUser as g } from '@/lib/auth'` then `g()` passes, and a `getUser` declared locally or imported from anywhere else fails. A namespace import fails closed.
6. **The `.auth.getUser()` form needs the receiver tied to the cookie client.** The receiver must be an identifier bound *in the same handler* to `await createAuthenticatedServerClient()` (imported from `@/lib/supabaseServerAuth`). A file-level import is not enough: as written, §3 would pass `supabaseServer.auth.getUser()` (service role, no session) in a file that merely imports the auth client somewhere.
7. **Floor by name, not by count.** On `origin/main` there are 19 files, so "the current number" is ambiguous. Use a `REQUIRED_FILES` list of the 11 surviving route paths, which must all be scanned, plus `handlers >= 16`. Compare POSIX paths: `relative(...).split(sep).join('/')`, so the `[agentId]`/`[id]` folders and Windows separators compare equal.
8. **Self-test cases** (each must be rejected, alongside §3's three): an ungated `HEAD`, a wrapper export (`export const POST = wrap(...)`), `supabaseServer.auth.getUser()` with the auth client imported but not used, and a gate only inside a nested arrow. One correctly gated source in each of the three gate shapes must pass.
9. **File matching and CRLF.** Match `route.(ts|tsx|js|mjs)` and skip `__tests__/`. Parsing with the TS compiler API makes CRLF irrelevant. If any regex is added, normalise `\r\n` first (the Windows literal-newline trap).
10. **Add the guard to `SUITES` in `.github/ci/security-guards.mjs`**, so the required authz job proves it ran (a rename cannot turn it green by matching nothing). It joins the existing single Jest call — no new job and no measurable time added.
11. **Docs and comments that become false:**
    - (a) **V6_OPEN_ITEMS.md**: the item lists 7 routes. Mark the 6 deleted here as done, leave `generate-semantic-grounded` open, and note the two extra deletions.
    - (b) **V6_API_REFERENCE.md**, **V6_OVERVIEW.md**, **V6_DEVELOPER_GUIDE.md** and **V6_PIPELINE_A_MIGRATION.md**: a short "removed on <date>, see this workplan" banner where each presents these endpoints as callable. Do not rewrite them.
    - (c) Code comments that say the Pipeline B endpoints "remain in code": `app/v2/agents/new/page.tsx:1288`, `lib/utils/featureFlags.ts:43`, and `generate-semantic-grounded/route.ts:246`, which tells the client to call the deleted `formalize-to-ir`. None of these files has any `console.*` call, so touching them triggers no logging conversion.

### Not required

- Adding the eight paths to `dead-plugin-routes-removed.guard.test.ts`: the new guard already fails any ungated reintroduction, and a gated one is acceptable.
- Checking that the gate's result is used (§3 "Not checked"): accepted as stated.

### Approval
[x] Workplan approved — proceed to implementation once condition 1 is recorded; conditions 2–11 are checked at code review.

---

## 7. SA Code Review

**Code Review by SA — 2026-12-12** (working tree on `19a16c7a`, uncommitted)
**Status:** APPROVED WITH ONE FIX (finding 1). Findings 2–3 are cheap hardening and should go in with it. 4–6 are notes only.

### Conditions from §6

| # | Result |
|---|---|
| C1 | ✅ Recorded in §1.3. |
| C2 | ✅ §5 says six and has the re-run instruction. |
| C3 | ⚠️ HEAD is checked and only OPTIONS is exempt. Wrappers, export lists, `export *`, `export * as ns`, `export default`, `export =` and destructured exports all fail. **Two shapes still pass silently.** See finding 1. |
| C4 | ✅ `walkOwnBody` stops at every function-like, classes included. A gate in a parameter default is rejected too (tested by hand). |
| C5 | ✅ Resolved from the import declarations. Aliases pass. Lookalikes, wrong modules, namespace imports, default imports and type-only imports fail. The gap is shadowing **inside** the handler: see finding 2. |
| C6 | ✅ The receiver must be bound in the same handler to `await createAuthenticatedServerClient()`. A service-role `.auth.getUser()` and a module-level client are rejected. The gap is reassignment: see finding 3. |
| C7 | ✅ **15 is right; my 16 was wrong.** A recount of the exports gives 15 checked handlers in the 11 files: executions 1, behavior-rules 2, compile-workflow 1, data-decisions 2, respond 1, execute-test 1, intent-contract 1, grounded 1, insights 1, insights/[id] 3, apply 1. Paths compare in POSIX form. |
| C8 | ✅ All four required rejections are present, plus the original three and more. Each of the three gate shapes has a passing case. |
| C9 | ✅ `route.(ts\|tsx\|js\|mjs)`, skips `__tests__` (an `_`-prefixed folder is not routable anyway). No regex runs on the source, so CRLF does not matter. |
| C10 | ✅ Added to `SUITES`. `node .github/ci/security-guards.mjs` runs it in the existing single Jest call. |
| C11 | ✅ (a) the OPEN_ITEMS row is accurate: six of seven, plus the two extras, with grounded still open. (b) The banners are present in all four docs, with a Change History row in PIPELINE_A_MIGRATION. (c) All three named comments are fixed. None of the three code files has a `console.*` call. |

I ran the guard: 21/21 green. I also fed it hand-written sources through `checkRouteSource` from a scratch script, without changing the repo. The findings below come from that.

### Code Review Comments

1. **`routeAuthGate.guard.test.ts`, the export loop: two export shapes are skipped silently. Priority: Medium. MUST FIX (C3).**
   - `export import POST = impl.POST` (a TS import-alias export) returns `{handlers: [], violations: []}`.
   - In a `route.js`/`.mjs` file, `exports.POST = …` / `module.exports = { POST }` does the same.

   Both export a handler the guard never sees. Neither is likely to be written by accident, but C3 asked for fail-closed on **any** shape the guard cannot read. Fix:
   - (a) Fail on any `ImportEqualsDeclaration` that has an export modifier.
   - (b) In `.js`/`.mjs` files, fail on any assignment to `exports.*`, `module.exports` or `module.exports.*`.
   - Add one self-test for each.

   Optionally add (c), a per-file check that every `REQUIRED_FILES` entry yields at least one handler. Today a file whose exports all became unreadable would only be caught if the total fell below 15.
2. **Same file, `isGated`: a gate name shadowed inside the handler still passes. Priority: Low.**
   - `export async function POST() { const getUser = () => ({id:1}); getUser(); … }` is accepted.
   - So is a parameter named `getUser`.

   Fix: in the handler, collect the names of variable and parameter declarations. If one of them equals a gate's local name, or equals the client identifier bound in the same handler, treat that name as not a gate. Add one self-test.
3. **Same file, pass 1 (client binding): reassignment passes. Priority: Low.** `let s = await createAuthenticatedServerClient(); s = supabaseServer; await s.auth.getUser()` is accepted. All 10 current call sites use `const`. Fix: accept the binding only when the declaration list is `const`. Add one self-test.
4. **The order of the gate is not checked. Note only.** `await spend(); await getUser()` passes. This falls under the "Not checked" limitation accepted in §3. Please extend the header comment from "acts on the gate's result" to "acts on it, or calls it before doing the work", so the next reader knows.
5. **False rejections, accepted.** An overloaded `export function POST` (the signature has no body) and `export const POST = (async () => {…}) satisfies H` are rejected. Both fail closed, no current route uses either, and the messages say what to change. No action.
6. **Two stale comments outside C11(c). Priority: Low, optional.** `app/v2/agents/new/page.tsx:61` and `generate-ir-intent-contract/route.ts:15` still say the response envelope is shared with `/api/v6/generate-ir-semantic`. As history they are true, but they point at a route that no longer exists. A "(deleted 2026-12-12)" suffix would be enough. Not blocking.

### Other questions from the Dev

- **`publicEndpointsAreThrottled.guard.test.ts` failure: unrelated.** It fails three cases, all naming `app\api\book\…` / `app\api\public\…` with backslashes. That is the guard comparing a Windows path against its POSIX allow-list. This diff touches nothing under `app/api/book`, `app/api/public` or `lib/security`. It is pre-existing and Windows-only; CI runs on Linux.
- **The `tsc` result** is still owed. Filter it to the touched files: the guard, the three commented files and `security-guards.mjs`. A deleted route can only surface as an import error elsewhere. I found no importer, but the `tsc` run is the proof.

### Optimisation Suggestions
- None beyond the findings.

### Code Approved for QA: Yes, after finding 1 is fixed (with self-tests) and the filtered `tsc` is clean. Findings 2–3 are recommended in the same pass. They need no re-review beyond the Dev pasting the green guard run.

---

## 8. QA Report

**QA — 2026-12-12** (working tree on `19a16c7a`, uncommitted; `origin/main` is now `73e6f04b`, which adds only three unrelated docs deletions)
**Test mode:** full
**Strategy used:** A (Jest guard and self-tests) + C (failure-path mutations of the tree, then reverted) + build
**Focus:** security, api
**Skipped:** browser check. There is no UI change; the only UI file edit is a comment.
**Input source:** prompt from TL

**Verdict: PASS WITH NOTES.** No bugs. Notes N-1 and N-2 are about the local environment, not the change.

### Test Coverage

| Check | Tested? | Result | Notes |
|---|---|---|---|
| Guard passes on the tree | ✅ | Pass | `node .github/ci/security-guards.mjs`: "OK. All 5 suites ran, 146 tests passed". `routeAuthGate.guard.test.ts` 26 passed. |
| v6 and security Jest folders | ✅ | Pass (1 unrelated failure) | `npx jest app/api/v6 lib/security --ci`: 13/14 suites, 350/353 tests. The 3 failures are all in `publicEndpointsAreThrottled.guard.test.ts`. See N-1. |
| Guard fails on a restored deleted route | ✅ | Pass | `git checkout origin/main -- app/api/v6/generate-semantic-plan` made the guard fail 1/26: `"app/api/v6/generate-semantic-plan/route.ts — POST: no auth gate in the handler's own body"`. After `git rm -rq`, `git status` again showed all eight `D` and matched the starting state line for line. |
| Guard fails when a surviving route loses its gate | ✅ | Pass | In `compile-workflow/route.ts` I replaced `const user = await getUser()` with `const user = null as any`. The guard failed 1/26: `"app/api/v6/compile-workflow/route.ts — POST: no auth gate in the handler's own body"`. After `git checkout -- <file>`, `git diff` on the file is empty. |
| No dangling references | ✅ | Pass | I grepped the whole tree, excluding `node_modules`, `.next`, `.git`, `docs/` and `archive/`, for each of the eight route names. Every hit is a comment: `generate-semantic-grounded/route.ts:62,246`, `generate-ir-intent-contract/route.ts:15`, `app/v2/agents/new/page.tsx:61,1288`, `lib/utils/featureFlags.ts:38,43`. There are no imports and no `fetch` calls. The only dynamic `v6/${…}` URL is the exchange-rate API in `CurrencyService.ts`. |
| Ship drill step 1: `npm run build` | ✅ | Pass | Exit 0. "Compiled successfully", 323/323 static pages, "Collecting build traces" finished. No OOM. The route table lists exactly the 11 surviving `/api/v6/*` routes and none of the eight. See N-2 for the env setup. |
| Jest gate picks up the guard | ✅ | Pass | `npx jest --config jest.gate.config.js --listTests` lists `app\api\v6\__tests__\routeAuthGate.guard.test.ts`. No config or quarantine list names it. |

### Issues Found

#### Bugs (must fix before commit)
None.

#### Performance Issues (should fix)
None.

#### Edge Cases / Notes
1. **N-1: the `publicEndpointsAreThrottled.guard.test.ts` failure is not caused by this change.** It fails 3 cases, all naming `app\api\book\manage\[token]\calendar`, `app\api\public\consent-copy` and `app\api\public\invoice\[id]\pay`. The test scans only `app/api/book/manage`, `app/api/public`, `app/api/proposal` and `app/api/contact`, and it compares `path.relative()` output (backslashes on Windows) against POSIX keys. `git diff HEAD -- app/api/book app/api/public lib/security` is empty. So running it here runs `origin/main`'s exact code and inputs, and this run is the baseline. The failure is Windows-only, and CI runs on Linux.
2. **N-2: a plain local build fails in this worktree for env reasons.** The worktree has no `.env.local`, so the first `npm run build` compiled cleanly but then failed at "Collecting page data". First it was `/api/admin/chat-usage` (supabaseUrl is required), then `/api/cron/process-queue` (QSTASH_CURRENT_SIGNING_KEY). Neither route is touched. I re-ran with placeholder values for those env names only, with no real secrets and no file written to the repo (script: `C:\Users\Barak\AppData\Local\Temp\claude\s\195941945856\scratchpad\placeholder-env.sh`), and the build passed. Vercel and CI supply the real env.

### Test Outputs / Logs

```text
security-guards: OK. All 5 suites ran, 146 tests passed.
  ok   app/api/v6/__tests__/routeAuthGate.guard.test.ts (26 passed)

npx jest app/api/v6 lib/security --ci
Test Suites: 1 failed, 13 passed, 14 total     (FAIL = publicEndpointsAreThrottled, N-1)
Tests:       3 failed, 350 passed, 353 total

# restored generate-semantic-plan
  ● every app/api/v6 handler has an auth gate › has no ungated handler
    +   "app/api/v6/generate-semantic-plan/route.ts — POST: no auth gate in the handler's own body",
Tests:       1 failed, 25 passed, 26 total

# compile-workflow gate removed
    +   "app/api/v6/compile-workflow/route.ts — POST: no auth gate in the handler's own body",
Tests:       1 failed, 25 passed, 26 total

npm run build (placeholder env)
 ✓ Compiled successfully
 ✓ Generating static pages (323/323)
EXIT=0
```

### Final Status
- [x] All acceptance criteria pass — ready for commit
- [ ] Issues found — Dev must address before commit

The tree is back in its starting state. `git status` matches the snapshot taken before QA, and `compile-workflow/route.ts` shows no diff.

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-12 | Created | Findings, per-route proposal, guard design |
