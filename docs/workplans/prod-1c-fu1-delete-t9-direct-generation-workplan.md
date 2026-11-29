# Workplan: PROD-1c F-2 FU-1, Delete T-9 (`POST /api/v6/test-direct-generation`)

> **Last Updated**: 2026-11-29

**Developer:** Dev
**Requirement:** FU-1 (and FU-2) in the [F-2 workplan](/docs/workplans/prod-1c-f2-admin-only-test-surfaces-workplan.md) §10. Parent: [PROD-1c A-1 workplan](/docs/workplans/prod-1c-app-url-public-host-test-gating-workplan.md) §19, F-2 row
**Branch:** `fix/prod-1c-fu1-delete-t9` (created by RM from `origin/main` at `9642e5c8`; confirmed by Dev with `git branch --show-current` before the first edit)
**Baseline read:** `9642e5c8` (PRs #706 to #709 on top of `f2e165fe`; SA N-1). Every file:line below was re-derived from that commit; the facts held unchanged
**Date:** 2026-11-28
**Status:** Code Complete (Dev), not committed. SA approved the workplan with conditions N-1 and N-3, both folded in. V-1 and V-5 run by Dev; V-2 to V-4 left for QA / the main session (section 8)

## Overview

An unused test route is removed. `app/api/v6/test-direct-generation/route.ts` (T-9 in the PROD-1c inventory) has no caller in the repository; F-2 made it admin-only on every deployment and the user decided to delete it in a follow-up. This slice deletes the route and its own test file, drops its row from the shared test-surface route test, lowers one guard floor by exactly one, and updates the docs that list it. Deleting it also retires the rule 2, 5 and 6 debts recorded as FU-2. No library code, migration, environment or UI changes.

## Table of Contents

1. [Approved scope (verbatim)](#1-approved-scope-verbatim) · 2. [Analysis](#2-analysis) · 3. [Decisions for SA](#3-decisions-for-sa) · 4. [Files to delete / modify](#4-files-to-delete--modify) · 5. [Task list](#5-task-list) · 6. [Test plan](#6-test-plan) · 7. [Risks and rollback](#7-risks-and-rollback) · 8. [Implementation notes](#8-implementation-notes-dev-2026-11-29) · [SA Review Notes](#sa-review-notes) · [QA Testing Report](#qa-testing-report) · [Commit Info](#commit-info) · [Change History](#change-history)

---

## 1. Approved scope (verbatim)

From the user, 2026-11-28, recorded as FU-1 in the F-2 workplan §10:

> delete `app/api/v6/test-direct-generation/route.ts` in a later follow-up slice

FU-2 in the same table: T-9's hardcoded model name (rule 5), missing Zod validation (rule 2) and uncommented `any` (rule 6) all predate A-1; "With FU-1, deleting the route would retire all three".

---

## 2. Analysis

| Area | Finding (on `9642e5c8`) |
|---|---|
| Callers | **None.** `git grep test-direct-generation` hits only the route, its `__tests__/auth.test.ts`, `lib/security/__tests__/testSurfaceRoutes.test.ts` (import `:98`, HANDLERS row `:109`), docs, and a history comment in `lib/agentkit/v6/compiler/PilotNormalizer.ts:4`. No hit in `middleware.ts`, `next.config.js`, `vercel.json`, `tsconfig.json`, `package.json`, `jest.config*`, `.github/` or ESLint configs. Its last caller, a static file under `public/`, was deleted by A-1 |
| Route imports | `PluginManagerV2`, `WorkflowPostValidator`, `ProviderFactory` / `PROVIDERS`, `CallContext` (type), `requireAdmin`, `createLogger`, `testSurfaceRouteGate` (`route.ts:1-8`). All are imported elsewhere, so none is orphaned and no lib file is deleted. After the deletion `WorkflowPostValidator` is still used by scripts only (`scripts/qa-v6-execution-layer.ts`, `scripts/test-v6-gmail-complaints.ts`, `scripts/test-v6-gmail-expense-full.ts`); no production path imports it (SA N-4). It stays: V6 lib, out of scope |
| Usage tags | `feature: 'v6_test'` (`:736`, `:778`, `:834`) appears nowhere else in `lib/`, `app/`, `scripts/`, `supabase/`. Historical usage rows keep the tag; nothing reads it |
| Test surface size | G-9's walk (`lib/__tests__/envConfigHardening.guard.test.ts:357`) finds exactly **11** route files today (re-counted with the same segment rule); T-9 is one. After: **10** |
| G-9 R1 floor | `:708` `expect(surface.routes.length).toBeGreaterThanOrEqual(11)` → **10**. The G-9 file header (`:24-34`) states no count: no change |
| T-12 reason text | `:274` "Outside the approved F-2 list (T-3 to T-10)". That names the list as approved, which stays true: **leave it** |
| `testSurfaceRoutes.test.ts` | Header `:2-3` "T-3, T-4 and T-7 to T-10 (T-5 and T-6 were deleted in F-8)" → add "T-9 in F-2 FU-1". Remove import `:98` and row `:109`. The `WorkflowPostValidator` mock (`:81-87`) served T-9 only: remove. The `providerFactory` mock (`:77-80`): no remaining handler reaches it at runtime (T-4 imports only the type `ProviderName`, and its generator is mocked). See D-2 |
| Gate module comment | `lib/security/testSurfaceGate.ts:9` "the `app/api/v6/*test*` routes": still true (`execute-test` remains). No change |
| Jest gate floors | Removes 1 suite and 25 tests (T-9's 16; 9 rows in `testSurfaceRoutes`). `.github/ci/jest-quarantine.json` floors are 800 suites / 15 500 tests; QA reads the G7 margin in the CI log |
| Docs | `docs/admin/ADMIN_IDENTIFICATION_AND_ACCESS.md:273` lists the route in the gated-surface row (Last Updated `:3`, Change History `:599`). `docs/v6/V6_API_REFERENCE.md:452-456` has a two-line section for it; that doc has **no** Last Updated or Change History. A-1 workplan §19 F-2 row `:757` names T-9. F-2 workplan §10 FU-1 `:386`, FU-2 `:387`. `docs/V2_TEST_PAGE_SCOPE.md` and `docs/BUSINESS_OS_TEST_PAGE_SCOPE.md` do **not** mention it (grep): no change |
| Left as history | A-1 workplan §5 inventory and QA rows; `docs/workplans/IDENTITY_SWEEP_WORKPLAN.md:1519`; `PilotNormalizer.ts:4` (D-1) |
| Skills / rules | No API route is created, no repository, plugin, LLM call, entitlements import or schema claim. V6 protocol: no pipeline phase is touched; T-9 was a test harness around it |

---

## 3. Decisions for SA

| # | Question | Recommendation |
|---|---|---|
| D-1 | `PilotNormalizer.ts:4` "Extracted from test-direct-generation route" | **Leave it.** It is true history, and editing a V6 lib file for a comment widens the slice into V6 code |
| D-2 | `providerFactory` mock and `work.llm` in `testSurfaceRoutes.test.ts` | **Keep both**, with a one-line comment that no remaining handler calls it and it stays as the no-network seam. Free to keep, and the header's "no LLM" promise stays enforced if a route later gains a real import. Alternative: remove the mock and `work.llm` together |
| D-3 | `V6_API_REFERENCE.md` section | **Remove the section and its `---`**, as the brief says. The doc's `fetch-plugin-data` entry is a strike-through tombstone instead; T-9 was a test endpoint with no documented contract, so a tombstone adds nothing |
| D-4 | `V6_API_REFERENCE.md` has no header block or Change History | **Do not retrofit** in this slice (the 2026-09-21 removal did not either). Alternative: add `> **Last Updated**` and a one-row Change History |
| D-5 | A guard that keeps the route deleted | **None**, as F-8. A file re-added at that path sits under a `test` segment, so G-9 R2 already requires the gate on it |

---

## 4. Files to delete / modify

| File | Action | Reason |
|---|---|---|
| `app/api/v6/test-direct-generation/route.ts` | delete | The approved scope |
| `app/api/v6/test-direct-generation/__tests__/auth.test.ts` | delete | Tests only the deleted route |
| `lib/security/__tests__/testSurfaceRoutes.test.ts` | modify | Header wording; drop import `:98`, row `:109`, the `WorkflowPostValidator` mock; D-2 comment |
| `lib/__tests__/envConfigHardening.guard.test.ts` | modify | G-9 R1 floor 11 → 10 (`:708`) |
| `docs/admin/ADMIN_IDENTIFICATION_AND_ACCESS.md` | modify | Drop the route from `:273`; Last Updated; Change History row at the tail (N-3) |
| `docs/v6/V6_API_REFERENCE.md` | modify | Remove the section `:452-454` and one of its two `---` (D-3) |
| `docs/workplans/prod-1c-app-url-public-host-test-gating-workplan.md` | modify | §19 F-2 row `:757`: append "T-9 was then deleted in F-2 FU-1 (2026-11-29)" with a link to this workplan; Last Updated; Change History row |
| `docs/workplans/prod-1c-f2-admin-only-test-surfaces-workplan.md` | modify | §10 FU-1 `:386` and FU-2 `:387` marked ✅ done with the same pointer; Last Updated (N-3); Change History row |

---

## 5. Task list

- ✅ 1. Confirm the branch with `git branch --show-current` (`fix/prod-1c-fu1-delete-t9` at `9642e5c8`); record it in this header; re-derive every file:line (N-1)
- ⬜ 2. Delete `.next/types/` (stale build output); run the baseline typecheck (section 6, V-3). Left for QA / the main session: the before-run must use a clean `9642e5c8` tree
- ✅ 3. Delete the route directory (`route.ts` and `__tests__/auth.test.ts`) with `git rm`; the empty directory is gone
- ✅ 4. Edit `testSurfaceRoutes.test.ts` per section 4 and the D-2 ruling
- ✅ 5. Lower the G-9 R1 floor to 10
- ✅ 6. Re-grep `test-direct-generation` and `directGeneration` outside `docs/`: only `PilotNormalizer.ts:4` remains (D-1)
- ✅ 7. Update the four docs per section 4 and the D-3 / D-4 rulings
- ⬜ 8. Run the test plan: V-1 and V-5 done (section 8); V-2 to V-4 owed

---

## 6. Test plan

| # | Check | Pass when |
|---|---|---|
| V-1 | `npx jest lib/security/__tests__/testSurfaceRoutes.test.ts lib/__tests__/envConfigHardening.guard.test.ts` | Green. `testSurfaceRoutes` runs 9 fewer tests than on `main`; G-9 R1 passes at 10 |
| V-2 | `npm run test:authz-guard` | Green, same count as `main` |
| V-3 | Typecheck before and after: delete `.next/types/`, then `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p tsconfig.json` | Finished (diagnostics printed; no `FATAL ERROR` / `heap out of memory`). No error names a deleted file; errors in the two modified test files are a subset of the baseline |
| V-4 | `npm run build` with the CI placeholder env from `.github/workflows/build.yml` | Exit 0, no OOM; the route table no longer lists `/api/v6/test-direct-generation`, still lists `/api/v6/execute-test` |
| V-5 | Mutation: set the G-9 R1 floor back to 11 | R1 goes red with 10 found, then restore |

---

## 7. Risks and rollback

| # | Risk | Mitigation |
|---|---|---|
| R-1 | Something outside the repository calls the route | It has been admin-only on every deployment since F-2, its only in-repo caller went in A-1, and the user approved the deletion. A caller would now get Next's 404 |
| R-2 | A missed reference breaks the build or a test | Grep in section 2 covers code, config and CI; V-1, V-3, V-4 |
| R-3 | The Jest gate's G7 floors | 1 suite and 25 tests removed against floors of 800 / 15 500; QA confirms the margin stays positive |

**Rollback:** revert the one commit. There is no migration, environment change or data write.

---

## 8. Implementation notes (Dev, 2026-11-29)

Built as approved, with D-1 to D-5 as recommended and N-1, N-3, N-4 folded in.

| Item | What was done |
|---|---|
| Deletion | `git rm` of `route.ts` (933 lines) and `__tests__/auth.test.ts` (243 lines); the directory no longer exists |
| `testSurfaceRoutes.test.ts` | Header now reads "T-3, T-4, T-7, T-8 and T-10 (T-5 and T-6 were deleted in F-8, T-9 in F-2 FU-1)". Import and HANDLERS row removed; `WorkflowPostValidator` mock removed. The `providerFactory` mock and `work.llm` stay, with the comment "T-4 still imports from this module (a type only), and the mock means the real one can never load" (D-2) |
| G-9 | R1 floor 11 → 10. T-12 reason text unchanged |
| Docs | Admin doc row, Last Updated 2026-11-29, Change History row appended at the tail. `V6_API_REFERENCE.md`: section and one `---` removed, so `fetch-plugin-data` and `execute-test` keep one separator between them. A-1 §19 F-2 row pointer, Change History row, Last Updated. F-2 §10 FU-1 and FU-2 ✅ with a pointer, Change History row, Last Updated |
| Re-grep | Outside `docs/`, only `PilotNormalizer.ts:4` names the route (D-1) |
| Diff size | `git diff HEAD --numstat`: only the lines listed above changed in each modified file; no file shrank beyond its intended edit |

| # | Result |
|---|---|
| V-1 | ✅ 2 suites, 191 tests passed. `testSurfaceRoutes` alone: 54 (63 on `main`, so 9 fewer, as planned) |
| V-5 | ✅ Floor set back to 11: G-9 R1 red with "Expected: >= 11, Received: 10"; restored to 10 |
| V-2, V-3, V-4 | ⬜ Owed: `test:authz-guard` (N-5: same count as `main`, stop if not), the typecheck before / after, and the build with the CI placeholder env |

---

## SA Review Notes

**Reviewed by SA — 2026-11-29**
**Status:** ✅ Approved with conditions (no blocking findings; the conditions are N-1 and N-3)

### What SA re-verified

Checked against `f2e165fe` and again against `origin/main` at `9642e5c8`, which has moved on since the workplan was written (see N-1).

| Claim | SA finding |
|---|---|
| No caller | Confirmed. `git grep` for `test-direct-generation` and `directGeneration` over every tracked file outside `docs/` finds only the route, its `__tests__/auth.test.ts`, `testSurfaceRoutes.test.ts` (import and HANDLERS row) and the `PilotNormalizer.ts:4` comment. Nothing in `components/`, `hooks/`, `scripts/`, `public/`, `tests/`, `.github/`, `.claude/`, `middleware.ts`, `next.config.js`, `vercel.json` or `package.json` |
| Nothing orphaned | Confirmed for the eight imports. Each is still imported elsewhere. One nuance is in N-4 |
| Usage tags | `v6_test` appears nowhere outside the route except in workplan text. The F-2 review already established that the nightly Business OS leak check does not read it |
| G-9 surface 11 → 10 | Confirmed by applying G-9's segment rule (`TEST_SEGMENT`, route files, `__tests__` excluded) to the tracked `app/` tree: 11 on both commits, and T-9 is one of them. The R1 floor ends up equal to the count, as it is today |
| `testSurfaceRoutes` −9 tests | Confirmed: three deployments × three `it.each(HANDLERS)` blocks = 9 cases per row |
| Remaining handlers and `providerFactory` | Confirmed. T-3, T-7, T-8 and T-10 do not import it. T-4 imports only `ProviderName`, which is a `type` export. No remaining handler constructs `WorkflowPostValidator` |
| Jest gate G1 / G5 | Both are computed from the file lists, not pinned, and the T-9 suite is not on the quarantine list. Deleting it changes neither |
| Jest gate G7 floors | `minSuites` 800, `minTests` 15,500 (`.github/ci/jest-quarantine.json`). The latest gate figures recorded in the repo are about 2,125 to 2,135 suites and about 52,900 tests (PROD-1c A-1 and PROD-1b.3 QA rows, local runs). That is a margin of about 1,300 suites and 37,000 tests, so losing 1 suite and 25 tests does not matter. The exact CI count cannot be known locally, so **QA reads the G7 line from this PR's CI log** and records it |
| Docs | `V6_API_REFERENCE.md` has the two-line section only, with no ToC entry. `V2_TEST_PAGE_SCOPE.md` and `BUSINESS_OS_TEST_PAGE_SCOPE.md` do not mention the route. `testSurfaceGate.ts:9` ("the `app/api/v6/*test*` routes") stays true |
| Public-repo hygiene | The workplan has no attack narrative, personal names, local paths or worktree names. It names environments by role. Keep it that way in the four doc edits and the commit message |

### Rulings

1. **D-1: agreed, leave `PilotNormalizer.ts:4` as it is.** It is a true statement of history, and editing a V6 lib file only for a comment pulls V6 code into the slice for no gain.
2. **D-2: agreed, keep the `providerFactory` mock and `work.llm`.** Remove the `WorkflowPostValidator` mock, which served T-9 only. The one-line comment should give the real reason the module is still imported: T-4 imports `ProviderName` from it. That is a type, but the mock means the real module can never load, whatever the transpiler does with the import. The `PROVIDERS` key may stay.
3. **D-3: agreed.** Remove the section and one of its two `---` separators, so that `fetch-plugin-data` and `execute-test` keep exactly one separator between them. No tombstone.
4. **D-4: agreed, do not retrofit** the header block or a Change History table onto `V6_API_REFERENCE.md` in this slice.
5. **D-5: agreed, no "stays deleted" guard.** A file re-added at that path is under a `test` segment, so G-9 R2 requires the gate on it. Any other path gets its own review.

### Findings

- **N-1 (condition): the baseline has moved.** `origin/main` is now `9642e5c8` (PRs #706 to #709 are on it). Four of this slice's files changed there: `envConfigHardening.guard.test.ts` (the R1 floor is now at `:708` and the T-12 reason at `:274`), `ADMIN_IDENTIFICATION_AND_ACCESS.md`, the A-1 workplan and the F-2 workplan. The facts in section 2 still hold on `9642e5c8`. RM branches from the current `origin/main`. Dev re-derives every file:line in sections 2 and 4 from the branch before editing, and refreshes the "Baseline read" line.
- **N-2: G7 margin.** See the table above. QA records the CI G7 line (suites and tests against 800 / 15,500) in the QA report.
- **N-3 (condition): doc headers.** The F-2 workplan row in section 4 must also bump its `Last Updated` if the edit lands on a later date (it is a living doc). In `ADMIN_IDENTIFICATION_AND_ACCESS.md`, append the new Change History row at the tail, where recent rows go.
- **N-4: `WorkflowPostValidator` becomes script-only.** After the deletion, nothing in `app/` or `lib/` outside its own file imports it; only `scripts/` and `archive/` do. That is not orphaned, so do not delete it (V6 lib, out of scope). Change section 2's wording from "still used elsewhere" to "still used by scripts only; no production path imports it", so a later reader does not take it as production code.
- **N-5: test plan.** V-1 to V-5 are proportionate. V-4 (build) is the ship drill's step 1, so keep it. V-2 should show the same count as `main`, because T-9 is outside `app/api/admin` and its own `requireAdmin` is not on the authz register. If the count differs, stop and report it.

### Approval
[x] Workplan approved — proceed to implementation, with N-1 and N-3 folded in

### SA Code Review

**Code Review by SA — 2026-11-29** (uncommitted working tree on `fix/prod-1c-fu1-delete-t9`, base `9642e5c8`; build and typecheck left to QA)
**Status:** ✅ Approved — code approved for QA. No blocking findings

1. **Deletion — OK.** `route.ts` and `__tests__/auth.test.ts` are staged as deleted and the `app/api/v6/test-direct-generation/` directory no longer exists on disk.
2. **`testSurfaceRoutes.test.ts` matches D-2 — OK.** The import, the T-9 HANDLERS row and the `WorkflowPostValidator` mock are gone. The `providerFactory` mock and `work.llm` stay. The new comment is accurate: T-4 (`app/api/test/generate-agent-v5-test-wrapper/route.ts:41`) imports `ProviderName`, a type, with a plain `import { … }` rather than `import type`, so "the mock means the real one can never load" is the right reason. `work.llm` is still in the `Object.entries(work)` not-called loop, so the header's "no LLM" promise stays enforced. The header now names T-3, T-4, T-7, T-8 and T-10, which matches the remaining rows.
3. **G-9 R1 floor — OK.** The floor is 10. SA recounted with G-9's own rule (route files under `app/`, `__tests__` excluded, any segment matching `TEST_SEGMENT`) against the index after the deletion: exactly 10 routes, so the floor still equals the real count. V-5 (red at 11) is recorded in section 8. The T-12 reason text is unchanged, as the workplan says.
4. **Docs meet N-3, D-3 and D-4 — OK.** `ADMIN_IDENTIFICATION_AND_ACCESS.md`: Last Updated 2026-11-29, the route is gone from the gated-surface row, and the new Change History row is the last row. The 2026-11-27 row that names the route is history, so it is correctly left alone. Both workplans: Last Updated bumped and the new rows added at the end of Change History. In the F-2 workplan the rows were already out of date order, but the new row is still last. `V6_API_REFERENCE.md`: the section and one `---` are removed, `fetch-plugin-data` and `execute-test` keep exactly one separator, and no header or Change History was added (D-4).
5. **No remaining reference — OK.** Outside `docs/`, `git grep test-direct-generation` hits only the D-1 comment in `lib/agentkit/v6/compiler/PilotNormalizer.ts:4`. `testSurfaceGate.ts` and the G-9 file name neither the route nor T-9.
6. **Public-repo hygiene — OK.** SA checked the added lines in all six modified files and the whole of this workplan. They contain no attack narrative, personal names, local or user paths, worktree names, keys or project refs. The A-1 F-2 row's existing sentence about LLM spend on previews was there before this change and is not new text.
7. **Line endings in `envConfigHardening.guard.test.ts` — does not matter.** `git ls-files --eol` shows the index at LF. The working copy is LF, while the other touched files are CRLF on disk (`core.autocrlf=true`, no `.gitattributes` rule for `.ts`). With autocrlf, the commit stores LF either way. The diff is the same one line with or without `--ignore-cr-at-eol`, and CI checks out LF on Linux. No action is needed, and nobody should rewrite the file only to change its line endings.
8. **Standards — OK.** Neither touched test file contains `console.*`. No route, repository, plugin, LLM call, entitlements import or schema claim is added, so no skill checklist applies. Nothing is left as dead code: the unused mock was removed along with its route.
9. **Low, bookkeeping only.** The header `Status` line and section 5 tasks 2 and 8 still show V-2 to V-4 as owed. QA or TL should update them when the QA report lands. N-2 (the CI G7 line) and N-5 (`test:authz-guard` count equal to `main`) are still QA's to record.

### Optimisation Suggestions
- None.

### Code Approved for QA: Yes

---

## QA Testing Report

**QA — 2026-11-29**
**Test mode:** full (V-1 to V-5 from section 6, plus SA N-2 and N-5)
**Strategy used:** A (Jest: the two touched suites and the authz guard), C (typecheck and production build as scripts). No UI, so no browser check
**Focus:** security (test-surface gate), regression
**Skipped:** none. V-5 was re-confirmed by counting, not by changing code (see below)
**Input source:** the trigger prompt (V-1 to V-5, N-2, N-5)
**Tree tested:** `fix/prod-1c-fu1-delete-t9`, uncommitted, on `9642e5c8`. The two route files are staged as deleted; everything else is unstaged

### Test Coverage

| # | Check | Command | Result | Status |
|---|---|---|---|---|
| V-1 | Touched suites green; `testSurfaceRoutes` 9 fewer tests | `npx jest lib/security/__tests__/testSurfaceRoutes.test.ts lib/__tests__/envConfigHardening.guard.test.ts` (and again with `--json`) | Exit 0. 2 suites, 191 / 191 passed. Per suite: `testSurfaceRoutes` 54 / 54, `envConfigHardening.guard` 137 / 137. G-9 R1 passed. 54 = 6 HANDLERS rows × 9 cases; on `main` it is 7 rows × 9 = 63, so 9 fewer, as planned | ✅ PASS |
| V-2 | `test:authz-guard` green, same count as `main` (N-5) | `npm run test:authz-guard` | Exit 0. "Test Suites: 2 passed, 2 total; Tests: 203 passed, 203 total". Same as the 203 the F-2 workplan §13 records for `main`. Neither guard file mentions `test-direct-generation` (grep), so this change could not alter the count | ✅ PASS |
| V-3 | Typecheck: no error names a deleted file; the touched test files have no new errors | `.next/types/` deleted (no `.next/` existed), then `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p tsconfig.json` | Ran to the end: exit 2, 2,707 lines, 1,841 `error TS` (the known repo backlog). No `FATAL ERROR` or `heap out of memory`. Semantic diagnostics (TS2339, TS18047 …) are present, so the semantic pass ran. **0** diagnostics name `test-direct-generation` or `directGeneration`; **0** in `testSurfaceRoutes.test.ts`; **0** in `envConfigHardening.guard.test.ts`. Zero is a subset of any baseline, so no before-run on `main` was needed | ✅ PASS |
| V-4 | Build with the CI placeholder env | `npm run build` with the env block from `.github/workflows/build.yml` (`NODE_OPTIONS=--max-old-space-size=6144`, `NEXT_TELEMETRY_DISABLED=1`, `.invalid` Supabase URL, placeholder keys for Supabase, OpenAI, Stripe, QStash) | Exit 0. "Compiled successfully", "Generating static pages (329/329)". The warnings are the usual Edge Runtime notices for `@supabase/supabase-js` via `lib/security/onboardingVerdict.ts`, which this change does not touch. No OOM, no font flake. The route table has 19 `/api/v6/` rows: `/api/v6/execute-test` is listed, `/api/v6/test-direct-generation` is not (0 hits in the log). `.next/server/app/api/v6/` has no `test-direct-generation` directory | ✅ PASS |
| V-5 | The R1 floor is tight | Counted again with G-9's own rule (`TEST_SEGMENT`, `route.(ts\|tsx\|js)`, `__tests__` excluded) over `git ls-tree 9642e5c8 app` and over the branch index | `main`: 11 route files (T-9 is one); branch: 10. The floor (10) equals the count, so a floor of 11 fails with 10 found. That matches Dev's mutation run ("Expected: >= 11, Received: 10"). No code was changed for this | ✅ PASS |
| N-2 | Jest gate G7 margin in CI (floors 800 suites / 15,500 tests) | The G7 line in the PR's Jest gate log | ⬜ **Owed.** The PR is not open yet. Record here: `G7: <suites> suites / <tests> tests against 800 / 15,500` from the CI run. Expected change from this slice: −1 suite, −25 tests | ⬜ Pending |
| Extra | No reference to the route is left outside `docs/` | `git grep -n -e test-direct-generation -e directGeneration -- . ':!docs'` | One hit only: `lib/agentkit/v6/compiler/PilotNormalizer.ts:4`, the history comment kept by D-1. `app/api/v6/test-direct-generation/` is gone | ✅ PASS |

### Issues Found

#### Bugs (must fix before commit)
None.

#### Performance Issues (should fix)
None.

#### Edge Cases (nice to fix)
None. One note: Git warns that `lib/__tests__/envConfigHardening.guard.test.ts` is LF in the working tree (`i/lf w/lf`) while `testSurfaceRoutes.test.ts` is CRLF (`i/lf w/crlf`). The index is LF for both, so the commit is LF either way and nothing breaks. No action needed.

### Test Outputs / Logs

```text
V-1  Test Suites: 2 passed, 2 total / Tests: 191 passed, 191 total   (testSurfaceRoutes 54, envConfigHardening.guard 137)
V-2  PASS supabase/__tests__/security-definer-surface.guard.test.ts
     PASS lib/admin/__tests__/admin-authz-surface.guard.test.ts
     Test Suites: 2 passed, 2 total / Tests: 203 passed, 203 total
V-3  TSC_EXIT=2, 1841 "error TS", 0 FATAL/heap; 0 in the touched files; 0 naming test-direct-generation
V-4  ✓ Compiled successfully / ✓ Generating static pages (329/329) / BUILD_EXIT=0
     /api/v6/execute-test listed; /api/v6/test-direct-generation: 0 hits
V-5  G-9 route count: 9642e5c8 = 11, branch = 10
```

### Final Status
- [x] All acceptance criteria pass — ready for commit (the CI G7 line, N-2, is recorded after the PR opens)
- [ ] Issues found — Dev must address before commit

---

## Commit Info

| Item | Value |
|---|---|
| Branch | `fix/prod-1c-fu1-delete-t9` |
| Commit | `ba4809c8` refactor: delete unused test route POST /api/v6/test-direct-generation (PROD-1c FU-1) |
| Merge of `origin/main` | `6abaf412` (main at `7ca69b23`; one Change History conflict in the A-1 workplan, both sides kept) |
| PR | [#714](https://github.com/AgentsPilot/neuronforge/pull/714), not merged; the merge waits for the user's approval |

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-11-28 | Workplan created (Dev) | Baseline `f2e165fe`. No caller; no import orphaned; G-9 surface 11 → 10. Five decisions for SA (D-1 to D-5). No code changed |
| 2026-11-29 | Implementation (Dev) | On `fix/prod-1c-fu1-delete-t9`, baseline `9642e5c8`; file:lines re-derived (N-1), `WorkflowPostValidator` wording per N-4, doc headers per N-3. T-9 route and test deleted; `testSurfaceRoutes` row, import and `WorkflowPostValidator` mock removed, `providerFactory` mock kept with its reason (D-2); G-9 R1 floor 10; four docs updated. V-1 191 / 191 passed, V-5 red then restored. V-2 to V-4 owed. Not committed |
| 2026-11-29 | Committed and PR opened (RM) | Commit `ba4809c8`, merge of `origin/main` `6abaf412`, PR #714. Not on auto-merge |
