# V6 CORS Wildcard Removal — Workplan

> **Last Updated**: 2026-12-12

## Overview

Nine routes under `app/api/v6/` answer the CORS preflight with
`Access-Control-Allow-Origin: '*'`. This workplan finds out who needs cross-origin
access to each, removes the wildcard, puts the one route that genuinely serves another
origin (`/api/auth/handoff`) behind a single shared helper, and adds a Jest guard so
`'*'` cannot come back. Branch: `fix/v6-cors-wildcard`, cut from `origin/main` at
`19a16c7a`.

Related: the SA review in `MARKETING_APP_DB_ACCESS_SCOPING.md` plans slice **NF-2**, a
marketing CORS helper for `/api/contact` and `/api/newsletter/subscribe`. NF-2 should
reuse the helper built here rather than write its own.

---

## 1. Findings

### 1.1 What the nine routes do today

Each route exports an `OPTIONS` handler that returns the three headers below. The
`POST` responses carry **no** CORS header, so today a foreign page can pass the
preflight and send a request, but cannot read the reply.

```text
Access-Control-Allow-Origin: *
Access-Control-Allow-Methods: POST, OPTIONS
Access-Control-Allow-Headers: Content-Type, Authorization
```

### 1.2 Who calls them (read from `origin/main` of both repos)

| Route | Auth today | Callers found | Cross-origin caller? |
|---|---|---|---|
| `compile-workflow` | `getUser()` | docs + `archive/public/test-v6.html` (not served) | None |
| `execute-test` | `requireAdmin()` | docs + `archive/` | None |
| `formalize-to-ir` | **none** | docs + `archive/` | None |
| `generate-ir-fast-path` | **none** | docs + `archive/` | None |
| `generate-ir-semantic` | **none** | Comments only (`app/v2/agents/new/page.tsx`, `generate-ir-intent-contract`); no live caller (SA correction) | None |
| `generate-semantic-grounded` | `getUser()` | docs + one test | None |
| `generate-semantic-plan` | **none** | docs | None |
| `ground-semantic-plan` | **none** | docs | None |
| `update-workflow-plan` | **none** | docs + `archive/` | None |

- **Marketing repo** (`agentspilot-marketing`, `origin/main` `520416c`): no reference to
  `/api/v6/` at all. Its only call to this app is `lib/authHandoff.ts` →
  `/api/auth/handoff`.
- **Scripts and server code** call these routes from Node, where CORS does not apply.
- `archive/` is excluded from the build (`tsconfig.json`) and is not under `public/`.

**Verdict: nobody needs cross-origin access to any of the nine.** The fix is to remove
the `OPTIONS` handlers outright, not to allow-list. With no `OPTIONS` export, Next.js
answers a preflight itself with `Allow:` and no CORS headers, so a cross-origin browser
request is refused at the preflight. Same-origin callers send no preflight and are
unaffected.

### 1.3 The one route that does serve another origin

`app/api/auth/handoff/route.ts` already allow-lists the marketing origin by hand. It
sends `Access-Control-Allow-Origin: 'null'` for an unknown origin. That literal is a
known anti-pattern: sandboxed iframes and `data:` pages send `Origin: null`, so the
header **matches** them. The route's `POST` rejects any foreign origin with 403, so it
is not exploitable today, but the helper should omit the header instead.

### 1.4 Out of scope, noted for a follow-up

Six of the nine routes (`formalize-to-ir`, `generate-ir-fast-path`,
`generate-ir-semantic`, `generate-semantic-plan`, `ground-semantic-plan`,
`update-workflow-plan`) have **no authentication**, and middleware does not
authenticate `/api/*`. Anyone can call them from anywhere (curl needs no CORS) and
spend LLM money. That is a bigger issue than the CORS header and needs its own scope.
Five of the touched files use `console.*` (see §5).

---

## 2. Design

### 2.1 Shared helper — `lib/security/cors.ts`

```typescript
export interface CorsPolicy {
  /** Exact origins, e.g. marketingOrigin(). Never '*'. */
  allowedOrigins: readonly string[];
  methods: string;          // 'POST, OPTIONS'
  allowHeaders: string;     // 'authorization, content-type, x-correlation-id'
  maxAgeSeconds?: number;
}

/** CORS headers for this request. ACAO only when the Origin is on the list. */
export function corsHeaders(request: Request, policy: CorsPolicy): Record<string, string>;

/** 204 preflight response built from corsHeaders. */
export function corsPreflight(request: Request, policy: CorsPolicy): NextResponse;

/** True when the request has no Origin, or one on the list. */
export function isAllowedOrigin(request: Request, policy: CorsPolicy): boolean;

/** H5: add the headers to a response built elsewhere (e.g. a rate-limit 429). */
export function withCors<T extends Response>(response: T, request: Request, policy: CorsPolicy): T;
```

Rules the helper enforces:

| # | Rule |
|---|---|
| H1 | `'*'` or `'null'` in `allowedOrigins` throws at call time — a policy can never be a wildcard. Each origin must also be `scheme://host[:port]` (no path, no trailing slash); an empty list throws. Matching is exact string equality (SA condition 4). |
| H2 | An Origin not on the list gets **no** `Access-Control-Allow-Origin` header (not `'null'`). |
| H3 | `Vary: Origin` is always set, so a cache never serves one origin's answer to another. |
| H4 | No `Access-Control-Allow-Credentials` — no caller needs cookies cross-origin. Adding it later is a new pattern for SA. |
| H5 | Every response from a CORS route carries the headers — 401, 403, 429 and 500 included. Spread `corsHeaders()` into each response, or wrap one built elsewhere with `withCors()` (SA condition 3). |

Origins come from `lib/utils/origins.ts` (`marketingOrigin()`), never a literal at the
call site.

### 2.2 Changes

| # | File | Change |
|---|---|---|
| C1 | `lib/security/cors.ts` | New helper (§2.1). |
| C2 | 9 × `app/api/v6/*/route.ts` | Delete the `OPTIONS` handler and its comment banner. Nothing else in these files changes. |
| C3 | `app/api/auth/handoff/route.ts` | Replace the hand-rolled `corsHeaders` with the helper; origin check uses `isAllowedOrigin`. Behaviour is the same except an unknown origin now gets no ACAO header instead of `'null'`. |
| C4 | `app/api/v6/generate-semantic-grounded/__tests__/route.test.ts` | T4 imports `OPTIONS`, which no longer exists. Rewrite T4 to assert the module exports no `OPTIONS`. |
| C5 | `lib/security/__tests__/cors.test.ts` | Unit tests for H1–H5 (incl. origin shape and `withCors` on a 429): allowed origin echoed; foreign origin → no ACAO; `Origin: null` → no ACAO; no Origin → no ACAO; `'*'`/`'null'` in policy throws; `Vary: Origin` present. |
| C6 | `lib/security/__tests__/cors-wildcard.guard.test.ts` | Source guard (§2.3). |
| C7 | `app/api/auth/handoff/__tests__/route.test.ts` (new) | None existed (SA condition 2). Covers: marketing preflight echoed with Max-Age 600, exact allow-headers, `Vary`; foreign and `null` origins get no ACAO; foreign `POST` → 403 with `Vary`, no ACAO, token never read; no-Origin `POST` passes; 401 and 500 still carry the headers (H5). |
| C8 | `lib/security/__tests__/testSurfaceRoutes.test.ts` | Drop the `T-8 OPTIONS` row (it imported the deleted export), with a comment saying why; narrow the method type to `'GET' \| 'POST'` (SA condition 1). |

### 2.3 The guard (C6)

Scans every `.ts/.tsx/.js/.jsx/.mjs/.cjs` file under `app/` and `lib/` plus `middleware.ts`,
`next.config.js` and `vercel.json`, with the shared `tests/helpers/guard-file-walk`
walker. Test files (`__tests__/`, `*.test.*`) are excluded. Content is read with CRLF
normalised.

| # | Rule |
|---|---|
| G1 | No file sets `Access-Control-Allow-Origin` to `*` in any form: object key (`'…': '*'`), `headers.set('…', '*')`, `headers.append`, index assignment, `{ key, value }` (next.config.js / vercel.json), tuple, raw `name: *` line; any quote style, any spacing including newlines, case-insensitive header name (SA condition 5). |
| G2 | No scanned file names `Access-Control-Allow-Origin` at all except `lib/security/cors.ts` — the exemption list is asserted to be exactly that one path (SA conditions 6, 7). That makes "one shared helper" enforced rather than hoped for. |
| G3 | Negative control: the G1 matcher is run against a list of bad samples (each form above) and must catch every one, and against good samples (helper call, `'null'`-free echo) and must catch none — so the guard cannot pass by matching nothing. |
| G4 | The walk found > 100 files under `app/api/` and under `lib/`, and `middleware.ts`, `next.config.js`, `vercel.json` exist — a named file that is missing fails, it is not skipped (SA condition 8). |

---

## 3. Tasks

| # | Task | Status |
|---|---|---|
| T1 | Write `lib/security/cors.ts` + unit tests (C1, C5) | ✅ |
| T2 | Remove the 9 `OPTIONS` handlers (C2) | ✅ |
| T3 | Move `auth/handoff` onto the helper; new route test; fix `testSurfaceRoutes` (C3, C7, C8) | ✅ |
| T4 | Rewrite the grounded-route T4 test (C4) | ✅ |
| T5 | Add the guard (C6); prove it fails on the pre-fix tree | ✅ |
| T6 | Typecheck the touched files; run the touched suites | ✅ Full `tsc --noEmit` completed (no OOM; 1742 errors repo-wide, all pre-existing). Zero errors in any new or edited test/helper file or in handoff. The 41 errors in the nine v6 route files are all on lines above the deleted OPTIONS blocks (highest: line 756), so line numbers are unchanged and none come from this diff. Five suites, 104 tests green. SA code condition 1 applied: G1 now scans the helper too. |

---

## 4. Test plan

- `npx jest lib/security/__tests__/cors lib/security/__tests__/cors-wildcard lib/security/__tests__/testSurfaceRoutes app/api/v6/generate-semantic-grounded app/api/auth/handoff`
- Guard red-then-green: run it against `origin/main` content (expect G1 to fail the 9 v6
  routes and G2 to fail 10 files: the 9 plus handoff — SA condition 9), then against the branch (expect green).
- `npx tsc --noEmit` filtered to the touched files.
- No network: everything above is pure source/unit.

---

## 5. Logging note (CLAUDE.md § Logging)

The task removes only the `OPTIONS` block from each v6 route. Files touched that still
use `console.*`: `generate-ir-semantic` (93), `formalize-to-ir` (18),
`update-workflow-plan` (12), `ground-semantic-plan` (6), `generate-semantic-plan` (5).
Converting ~134 calls in V6 pipeline routes would swamp a security diff, so the
proposal was a separate follow-up PR — flagged to Barak for a decision.

**Decision (Barak, 2026-12-12):** first "convert now", later superseded by "drop it" when the routes were approved for deletion — see §6.

---

## 6. Logging conversion — dropped

Barak first chose to convert the five files' `console.*` calls in this PR (see §5). The conversion was written (134 calls → 0, plus a guard), but before it was reviewed, the follow-up session `add-auth-to-six-unauthen` (workplan `V6_UNAUTHENTICATED_ROUTES_WORKPLAN.md`, branch `fix/v6-unauthenticated-routes`) had SA approval to **delete** all five routes, as they have no login check and no live caller. Converting files that are about to be deleted is wasted review, so **Barak decided on 2026-12-12 to drop the conversion** and ship this PR with the CORS fix only. The unreviewed patch is kept outside the repo, in the side-session notes folder, as `v6-pino-conversion.patch`.

Merge note: this PR deletes the `OPTIONS` handler from those files, and the auth PR deletes the files. Whichever merges second hits a modify/delete conflict and **keeps the deletion**.

---

## SA Review — Workplan

**Reviewed by SA — 2026-12-12**
**Status:** APPROVED WITH CONDITIONS — fix the conditions below in the workplan, then implement. No re-review of the workplan needed; SA checks them at code review.

### What SA verified independently (both repos at `origin/main`)

| Claim | Result |
|---|---|
| Only `auth/handoff` + the nine v6 routes name `Access-Control-Allow-Origin` in `app/`, `lib/`, `middleware.ts`, `next.config.js`, `vercel.json` | Confirmed |
| No cross-origin caller of the nine | Confirmed. Marketing (`520416c`) has no `/api/v6` reference; its only call into this app is `lib/authHandoff.ts` → `/api/auth/handoff`. No absolute `https://…/api/v6` URL anywhere; nothing in `public/` (only mockups and a `.well-known` file); no browser extension or manifest in either repo. Only Node callers (`scripts/qa-v6-execution-layer.ts`, tests). |
| §1.2 row `generate-ir-semantic` "called by `app/v2/agents/new/page.tsx` and the `generate-ir-intent-contract` route" | **Wrong, harmlessly.** Both are comments only; the page calls `/api/v6/generate-ir-intent-contract`. The route has no live caller at all. Correct the row. |
| Next.js 14.2 with no `OPTIONS` export | Next auto-answers `OPTIONS` with `204` + an `Allow:` header and no CORS headers. A cross-origin JSON POST then fails its preflight; same-origin `fetch` sends no preflight. Deleting the exports is correct. |
| Tests that reference the deleted `OPTIONS` exports | **Two, not one.** C4 covers `generate-semantic-grounded`. **Missed:** `lib/security/__tests__/testSurfaceRoutes.test.ts:101` imports `executeTest.OPTIONS` (the `T-8 OPTIONS` row). It will become `undefined` and the suite crashes. |
| A handoff route test exists (C7) | **None exists** (`app/api/auth/handoff/` has no `__tests__`). C7 is a no-op as written, so C3 would change an untested cross-origin auth route. |

### Conditions

1. **Add the missed test.** New change row: delete the `T-8 OPTIONS /api/v6/execute-test` row from `lib/security/__tests__/testSurfaceRoutes.test.ts`, with a one-line comment saying why. SA ruling on the side effect: once the gated `OPTIONS` goes, Next's auto-`OPTIONS` answers `204` to anyone, so `OPTIONS` reveals that `execute-test` exists. That is **accepted**. The other four gated test surfaces (T-3, T-4, T-7, T-10) have no `OPTIONS` export and already behave like this. `POST` stays gated, and that is what the gate protects.
2. **Replace C7 with a new handoff route test** (`app/api/auth/handoff/__tests__/route.test.ts`, Supabase and logger mocked, no network). Cover: preflight from the marketing origin echoes it, `Max-Age: 600`, `Vary: Origin`; preflight from a foreign origin and from `Origin: null` has **no** ACAO; `POST` from a foreign origin → 403 **with** `Vary` and no ACAO; `POST` with no `Origin` passes the origin check. Handoff behaviour must otherwise be identical, including `Max-Age 600` and the exact allow-headers list.
3. **Add helper rule H5: every response from a CORS route carries `corsHeaders`.** This means `401`, `403`, `429` and `500` too, not only the preflight and the happy path. Without ACAO on the real response, the browser hides the reply (and the status) from the caller. Handoff already does this. NF-2 needs it written down because `rateLimit()` builds its own `429`. Either document "spread `corsHeaders()` into every response" in the helper's JSDoc, or add a small `withCors(response, request, policy)`. Dev's choice, but one of them must exist and C5 tests it.
4. **Helper rule H1 also validates the shape of each origin**: `scheme://host[:port]`, no path, no trailing slash. Otherwise a misconfigured `NEXT_PUBLIC_MARKETING_URL` silently matches nothing. `marketingOrigin()` already strips trailing slashes, so this is a backstop. Comparison stays exact string equality, with no prefix or suffix matching. C5 gets one case for it.
5. **G1 must catch the key/value form.** `next.config.js` `headers()` and `vercel.json` express headers as `{ key: 'Access-Control-Allow-Origin', value: '*' }`, which none of the listed forms (object key, `.set`, `.append`) matches. Add it, plus the tuple form `[['Access-Control-Allow-Origin', '*']]`, to G1 and to the G3 bad-sample list. A practical matcher: the header name, case-insensitive, followed within a short window (newlines allowed) by a `'*'`, `"*"` or `` `*` `` literal.
6. **The helper vs. G1.** If the H1 rejection code in `lib/security/cors.ts` trips G1, exempt that one file by exact path. Assert that the exemption list is exactly `['lib/security/cors.ts']`, so it cannot grow silently.
7. **Widen G2 from `app/api/` to the whole scanned set** (`app/`, `lib/`, `middleware.ts`, `next.config.js`, `vercel.json`), excluding only `lib/security/cors.ts`. There are zero other hits today, so there is no false-positive cost, and it closes "set ACAO from a lib helper that isn't the shared one". G2 is textual, so a comment naming the header also trips it. That is accepted: the v6 comment banners are being deleted, and route comments should say "CORS" rather than spell out the header.
8. **G4: also assert that `middleware.ts`, `next.config.js` and `vercel.json` exist.** A file named explicitly must fail when missing, not be skipped. The `app/api/` count is 811 today, so `> 100` is fine.
9. **Correct the red-then-green expectation in §4.** On `origin/main`, G2 fails **10** files (the nine v6 routes plus handoff), not 1.
10. **After deleting each `OPTIONS` block, remove any import it alone used** (for example `randomUUID` or `NextResponse`, if `POST` doesn't use them). No dead imports in the diff.

### Rulings

- **Q4 (migrate `auth/handoff` in this PR): IN.** The helper has no other consumer once the nine exports are deleted. Shipping it unused would be an unreviewed pattern with no real caller, and G2 can't go green without the migration. The migration is about 20 lines plus a test (condition 2). It does the extraction NF-2 asked for ("behaviour-identical for handoff"), so NF-2 shrinks to: apply the helper to `/api/contact` and `/api/newsletter/subscribe`, plus `subject`. The one behaviour change, an unknown origin now getting no ACAO instead of `'null'`, is a strict tightening, so SA accepts it. Update NF-2's row in `MARKETING_APP_DB_ACCESS_SCOPING.md` to point at `lib/security/cors.ts` when this merges.
- **Q3 (helper fit for NF-2 / location):** `lib/security/cors.ts` is approved. It sits beside `rateLimit.ts` and is the SA-approved pattern for any marketing-callable route (Rule 7). With H5, the API covers NF-2: `isAllowedOrigin` gives "403 on a present but mismatched Origin" and lets an absent Origin through. Note for NF-2, not this PR: a browser sends `Origin` on every `POST`, even same-origin. Any in-app caller of a CORS-pinned route therefore needs `platformOrigin()` in the policy. `/api/contact` has no in-app caller today; NF-2 must re-check. H4 (no credentials) is approved.
- **Q5 (guard):** sound once conditions 5 to 8 are met. Use `listSourceFiles` from `tests/helpers/guard-file-walk.ts`. Excluding test files is correct: the guard's own bad samples would otherwise trip it.
- **Q6 (defer `console.*` conversion): APPROVED TO DEFER, if Barak agrees explicitly.** This PR only deletes lines from those files. Converting about 134 calls in V6 pipeline routes would bury a security diff. CLAUDE.md § Logging requires flag, propose and convert unless the user declines, so Barak's answer must be recorded here. If he says defer, file the follow-up (five files and their counts) before RM opens the PR. Also reconcile §1.4 ("four of those files") with §5 (five files).

### Approval
[x] Workplan approved, subject to conditions 1–10. Proceed to implementation.

---

## SA Review — Code

**Code Review by SA — 2026-12-12**
**Status:** APPROVED WITH CONDITIONS

SA ran the five suites: 5 suites, 104 tests, all green. SA did not run `tsc` (Dev's background run is still going).

### Workplan conditions

| # | Condition | Result |
|---|---|---|
| 1 | Drop T-8 `OPTIONS` row, with a comment | Met. Method type narrowed to `'GET' \| 'POST'` |
| 2 | Handoff route test | Met, and goes further: covers 401 and 500 too (H5), and checks the token is never read on a 403 |
| 3 | H5 / `withCors` | Met. JSDoc documents it, and `withCors` is tested on a 429 and a 403 |
| 4 | H1 origin shape | Met. 6 bad shapes throw. Port is accepted. Matching is exact equality, and prefix, trailing-slash and scheme variants are all refused |
| 5 | G1 catches key/value and tuple | Met. Both are in the G3 bad samples |
| 6 | Exempt the helper from G1 **only if it trips G1** | **Not met as worded.** `lib/security/cors.ts` does not trip G1 (SA checked), but it is exempt from G1 anyway. See finding 1 |
| 7 | G2 widened to the whole scanned set | Met |
| 8 | G4 named files must exist | Met |
| 9 | §4 red-then-green says 10 files | Met. Dev's red-proof matches it |
| 10 | No dead imports | Met. Every import in the nine routes is still used. `randomUUID` and `testSurfaceRouteGate` are still used by `execute-test` `POST`. `DeclarativeLogicalIR` in `generate-ir-fast-path` was already unused on `origin/main`, so it is not from this diff |

### Findings

1. **`cors-wildcard.guard.test.ts` G1 — apply G1 to the helper too.** Priority: Medium. **Required.** G2 already flags every file except the helper. With the helper also exempt from G1, G1 checks nothing G2 misses. Scanning `lib/security/cors.ts` with G1 is the only thing that gives G1 a job: it stops a later edit that puts a wildcard literal into the helper. Keep `EXEMPT` for G2 only. (The exemption-list assertion stays as it is.)
2. **G1 false negatives (accepted, with reason).** SA probed these forms, and G1 misses all of them: `{ value: '*', key: '…' }` (value before key), `origin ?? '*'`, and an inline comment between the arguments. In every scanned file except the helper, G2 catches them anyway, because G2 flags any mention of the header. So nothing gets through outside the helper. Inside the helper, review and the H2 unit tests (a foreign origin gets no allow-origin header) are the backstop. Optional: add the value-before-key form to G3 and widen the regex. No other file in the repo names the header today (`supabase/functions` and `scripts` included), and there is no `pages/` or `src/` directory.
3. **Handoff: should `corsHeaders()` sit before `try`? Ruling: acceptable, no change.** A malformed `NEXT_PUBLIC_MARKETING_URL` makes H1 throw, and the route returns a bare 500 with no CORS headers. That fails closed: no allow-origin is sent and no code is minted. The old code failed silently instead, matching nothing. Moving the call inside `try` gains nothing, because the `catch` needs the same headers and would throw the same way. `OPTIONS` behaves the same. The only cost is that Next logs this error itself, not through Pino. That is a config fault, found on the first request after deploy.
4. **Rule 7 / new pattern.** `lib/security/cors.ts` is the pattern SA approved under Q3. It has exactly one consumer (handoff), and G2 enforces it. No other new pattern is introduced.
5. **Logging.** `cors.ts`, the handoff route and the new tests have no `console.*`. The five v6 routes still use it (§5). **Required before RM opens the PR (from Q6):** record Barak's explicit answer on deferring the conversion in this doc. If he says defer, file the follow-up issue (five files plus counts). §1.4 now says five, so it agrees with §5.
6. **No hardcoded origins.** The policy origin comes from `marketingOrigin()`. The tests use `marketing.example` behind a mock. Clean.
7. **Test quality (could a test pass vacuously?).** G3 bad samples and good samples run the real `WILDCARD` regex, so G1 cannot pass by matching nothing. G4 sets a minimum file count and requires the named files to exist. T4 reads `OPTIONS` off the same module namespace whose `POST` the other tests in that file use, so a wrong import would break them. Handoff tests assert `mockInsert` / `mockGetUser` call counts on both the 200 path and the 403 path. The `EXEMPT` equality assertion only compares a constant with itself, but that is its purpose: widening the list forces a visible change to the test. No vacuous test found.
8. **Low / optional.** `withCors` *sets* `Vary: Origin`, which overwrites any `Vary` already on the wrapped response. Appending would be safer when NF-2 wraps responses from elsewhere. `ORIGIN_SHAPE` compares case-insensitively, but the match itself is exact. So an upper-case host in the env var passes H1 and then matches no browser Origin, because browsers send the host in lower case. The `http` scheme is allowed (needed for localhost).
9. **T6 open.** Record the filtered `tsc` result for the touched files before QA.

### Code Approved for QA: Yes, with conditions
Fix finding 1 (no SA re-review needed; QA confirms G1 now scans `lib/security/cors.ts` and the guard is still green). Record the `tsc` result (finding 9) and Barak's logging decision (finding 5) before RM.

---

## QA Report

**QA — 2026-12-12**
**Test mode:** full · **Strategy:** A (Jest unit + source guard) plus mutation testing · **Focus:** security, api
**Skipped:** live browser check (the app is not running, as the brief said) · **Input source:** prompt

### Checks

| # | Check | Result |
|---|---|---|
| 1 | `npx jest app/api/v6 lib/security app/api/auth/handoff` (16 suites, which covers all 5 named in the brief) | 15 suites pass, 367 tests. 1 suite fails, unrelated, see below |
| 2 | Removed `OPTIONS` exports: nothing in `app/api/v6` still names `OPTIONS` or a CORS header; every v6 test passes (`compile-workflow`, `execute-test`, `generate-ir-intent-contract`, `generate-semantic-grounded` incl. T4) | ✅ Pass |
| 3 | SA condition (finding 1): G1 now scans `lib/security/cors.ts` (mutation b) and the guard is green on the real tree | ✅ Pass |
| 4 | Handoff happy path: marketing origin gets the code plus CORS headers; OPTIONS echoes the marketing origin | ✅ Pass |
| 5 | Handoff failure paths: foreign origin → 403, `Origin: null` → 403, both with `Vary` and no allow-origin, refused before the token is read; 401 and 500 still carry CORS headers (H5) | ✅ Pass |
| 6 | No network: the handoff test mocks `@supabase/supabase-js`, `@/lib/supabaseServer`, `@/lib/logger` and `@/lib/utils/origins`; `tests/jest-no-network.ts` is in the shared `setupFiles`; every suite passed with it on | ✅ Pass |

### Mutations (each restored from a scratchpad backup; `git diff` and `git status --porcelain` were byte-identical to the starting baseline afterwards)

| # | Mutation | Expected | Actual |
|---|---|---|---|
| a | Wildcard allow-origin object key added to `app/api/v6/compile-workflow/route.ts` | G1 and G2 fail | ✅ G1 and G2 failed |
| b | Wildcard allow-origin object key added to `lib/security/cors.ts` | G1 fails | ✅ G1 failed (G2 correctly exempts the helper) |
| c | `corsHeaders` echoes `'null'` for an unlisted origin | cors.test and handoff test fail | ✅ 8 cors.test + 5 handoff tests failed |
| d | `Vary: 'Origin'` removed from `corsHeaders` | tests fail | ✅ 4 cors.test + 5 handoff tests failed |

### Issues found

**Bugs:** none.

**Unrelated failure, already there before this change:** `lib/security/__tests__/publicEndpointsAreThrottled.guard.test.ts` fails 3 cases (`app\api\book\manage\[token]\calendar`, `app\api\public\consent-copy`, `app\api\public\invoice\[id]\pay`). This diff touches none of those files or that guard. The backslash paths match the known Windows-worktree path-separator problem, so it most likely passes in CI. It does not block this change.

**Not verified by QA:** `tsc` (SA finding 9). `npx tsc --noEmit -p .` cannot run in this worktree: it stops at `TS2688 Cannot find type definition file for 'jest' / 'node'`, before any type checking. Run the typecheck from a checkout with a full `node_modules`, or rely on the CI type-check job.

### Final status
- [x] All acceptance criteria tested pass. **Verdict: PASS.** Before RM: record `tsc` (finding 9) and Barak's logging decision (finding 5), as SA required.

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-12 | Created | Findings, design, guard, tasks |
| 2026-12-12 | Barak approved CORS diff | Committed as commit 1 |
| 2026-12-12 | Logging conversion dropped | The five routes are being deleted by the auth follow-up (§6) |
