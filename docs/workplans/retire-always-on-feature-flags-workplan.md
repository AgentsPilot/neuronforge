# Workplan: Retire five always-on feature flags

> **Last Updated**: 2026-12-07

**Developer:** Dev
**Branch:** `refactor/retire-always-on-feature-flags` (worktree `neuronforge-retire-flags`, off `origin/main` e671ce3e)
**Requirement:** user instruction 2026-12-06 (no requirement MD — a mechanical flag retirement): *"retire these feature flags: NEXT_PUBLIC_MOVE_TO_CALIBRATION_AFTER_AGENT_CREATION, NEXT_PUBLIC_USE_AI_DATA_LAYER, NEXT_PUBLIC_USE_NEW_AGENT_CREATION_UI, NEXT_PUBLIC_USE_THREAD_BASED_AGENT_CREATION, NEXT_PUBLIC_USE_V6_AGENT_GENERATION. all these flags are true always. let's have the code just go through the true path and the 'false/null' path can stay and marked as deprecated and will be removed some day."*
**Date:** 2026-12-06
**Status:** Code Complete (SA fixes applied, awaiting SA re-review)

## Overview

All five flags are set to `true` on every deployment. This change makes every reader take the true path unconditionally and stops the code reading the five variables anywhere. The legacy (false/unset) paths are **not deleted**: each is kept and marked deprecated, to be removed in a later cleanup. Behaviour of the live (true) path is unchanged.

---

## Analysis Summary

| Flag | Reader | Call sites | Legacy (false) path |
|---|---|---|---|
| `NEXT_PUBLIC_USE_V6_AGENT_GENERATION` | `isV6AgentGenerationEnabled()` | `app/v2/agents/new/page.tsx` `createAgent()` | The V4 generator branch: `POST /api/generate-agent-v4` + V2.0 `agent_config` |
| `NEXT_PUBLIC_MOVE_TO_CALIBRATION_AFTER_AGENT_CREATION` | `isMoveToCalibrationAfterCreationEnabled()` | `app/v2/agents/new/page.tsx` (post-create prompt, Setup Progress step 8); `app/v2/agent-list/page.tsx` (calibration gate) — **the second site was not in the brief; found by grep** | Auto-redirect to `/agents/{id}` 300 ms after create; agent list opens every agent with no calibration gate; no step-8 box |
| `NEXT_PUBLIC_USE_THREAD_BASED_AGENT_CREATION` | `isThreadBasedAgentCreationEnabled()` | `components/agent-creation/useConversationalBuilder.ts`, `components/agent-creation/conversational/hooks/useThreadManagement.ts` (and, through its return value, `useConversationalFlow.ts`) | Sequential 3-API flow (analyze / clarify / enhance) — all on the already-`@deprecated` `/agents/new/chat` surface |
| `NEXT_PUBLIC_USE_NEW_AGENT_CREATION_UI` | `isNewAgentCreationUIEnabled()` | `components/agent-creation/AgentBuilderParent.tsx` | Render the V1 `ConversationalAgentBuilder` instead of `ConversationalAgentBuilderV2` (also `/agents/new/chat` only) |
| `NEXT_PUBLIC_USE_AI_DATA_LAYER` | `isAIDataLayerEnabled()` (no callers) + **inline** `=== 'true'` reads | `app/api/business-os/chat-v2/route.ts` POST guard + GET health `enabled` | POST answers 400 "AI Data Layer is not enabled"; GET reports `enabled: false` |

No DB tables, migrations, providers or plugins are touched. `.env.example` does not list any of the five, so it needs no change.

---

## Implementation Approach

### How each legacy path is preserved

The brief asked to prefer extracting a legacy else-branch into a named `@deprecated` function over leaving `if (true)`. Two constraints shape how that is applied:

- **Next.js forbids extra exports from `page.tsx` and `route.ts`** (the build's type check rejects unknown page/route export fields), and an uncalled non-exported function trips `@typescript-eslint/no-unused-vars`.
- Some legacy branches are trivial (a refusal, a 300 ms redirect, choosing a different component), and some are interleaved with the true path.

So the rule is:

| Legacy branch shape | Preserved as |
|---|---|
| **Substantial logic** (the V4 generation branch, ~80 lines) | Moved verbatim into an exported `@deprecated` function in a sibling module, `app/v2/agents/new/legacyV4AgentGeneration.ts`, which nothing calls. |
| **Parameterised helper** (`getCalibrationGate`) | The `gateOn` parameter stays with a default of `true`; callers stop passing it. The `!gateOn` early return stays, commented `DEPRECATED`. |
| **Trivial branch inside a page/route** (calibration auto-redirect, chat-v2 400 refusal, V1 component choice) | Kept verbatim in a `// DEPRECATED (flag X retired 2026-12-06): legacy path, kept until removal` comment block at the site — an uncalled function here could not be exported and would only add a lint warning. |
| **Interleaved branches in already-`@deprecated` hooks** (`useConversationalBuilder`, `useThreadManagement`) | The flag read becomes a constant `true` with a `DEPRECATED` comment; every legacy branch stays in place. **Why not extract:** the legacy 3-API functions are *also* reached from the true path — `useConversationalBuilder` falls back to them when the thread flow throws — so they are not dead code, and rewriting ~10 interleaved branches across a 1,100-line hook that is itself slated for removal risks a behaviour change for no gain. `useConversationalFlow.ts` keeps reading `useThreadFlow` from the hook's return value, unchanged. |

### Flag readers

**Removed**, not deprecated. After the call sites change, nothing calls them; a deprecated reader that still read env would keep the variable "live" for the catalogue drift guard, and one hard-wired to `true` would be a misleading API. `getFeatureFlags()` (a debug helper with no production consumer) drops the five keys. A retirement comment in `featureFlags.ts` records the removal, matching the existing `NEXT_PUBLIC_USE_V6_PIPELINE_A` / `USE_AGENT_GENERATION_ENHANCED_TECHNICAL_WORKFLOW_REVIEW` retirement notes.

### Admin environment catalogue

Following the `SUPABASE_URL` precedent (retired, still set on some environments): the five entries stay, re-described as **`Retired: …`**, with `consumedBy: { by: 'environment-page' }` (so the drift guard fails if code reads them again) and expectation **optional** everywhere, because the Vercel values still exist until DevOps removes them. They change from `flag(...)` to `config(..., 'identifier')`: a flag entry must be backed by a reader in K-5, and there is none any more. A later slice can make them forbidden (`X`) after the Vercel removal, as `ADMIN_EMAILS` was.

---

## Files to Create / Modify

| File | Action | Reason |
|------|--------|--------|
| `lib/utils/featureFlags.ts` | modify | Remove the five readers; retirement note; drop keys from `getFeatureFlags()`; reword the V6 Review Mode note that referred to the V6 flag |
| `app/v2/agents/new/page.tsx` | modify | V6 path unconditional; calibration prompt + step 8 unconditional; legacy redirect kept in a DEPRECATED comment |
| `app/v2/agents/new/legacyV4AgentGeneration.ts` | create | The V4 branch moved verbatim into an exported `@deprecated` function, uncalled |
| `app/v2/agent-list/page.tsx` | modify | Calibration gate always on; `gateOn` param defaults to `true`, legacy branch kept |
| `components/agent-creation/AgentBuilderParent.tsx` | modify | Always render `ConversationalAgentBuilderV2`; V1 choice kept in a DEPRECATED comment |
| `components/agent-creation/useConversationalBuilder.ts` | modify | Thread flow pinned on; legacy branches kept |
| `components/agent-creation/conversational/hooks/useThreadManagement.ts` | modify | Thread flow pinned on; legacy guards kept |
| `app/api/business-os/chat-v2/route.ts` | modify | No flag check; legacy 400 kept in a DEPRECATED comment; GET reports `enabled: true` |
| `app/api/generate-agent-v4/route.ts` | modify | Comment only: no live caller now |
| `lib/admin/environment/catalogue.ts` | modify | Five entries become retired config entries |
| `lib/admin/environment/__tests__/catalogue.test.ts` | modify | Drop five READERS rows; K-6 list gains the five retired names; new K-10 pin |
| `lib/utils/__tests__/featureFlags.test.ts` | modify | Remove tests of removed readers; move the parse cases onto `parseBooleanFlag`; `getFeatureFlags` tests assert the retired keys are gone |
| `lib/business-os/llm/__tests__/modelSettings.off.chat.test.ts` | modify | Stop setting the retired env var (proves chat-v2 no longer needs it) |
| `tests/v6-regression/scenarios/*-v2ui-pipeline-a/scenario.json` (4) | **left as is** | Their `feature_flags` block is capture-time provenance (it also still lists the retired `NEXT_PUBLIC_USE_V6_PIPELINE_A`); no script reads it |
| `docs/FEATURE_FLAGS.md` | modify | Mark five flags retired, Change History row |
| `docs/V2_Thread-Based-Agent-Creation-Flow.md`, `docs/Calibration/POST_CREATION_CALIBRATION_FLOW.md`, `docs/Calibration/CALIBRATION_OVERVIEW.md`, `docs/V2_TEST_PAGE_SCOPE.md`, `docs/v6/V6_OPEN_ITEMS.md` | modify | Living docs that described the gate |
| `.claude/skills/agent-creation-flow/SKILL.md`, `.claude/skills/v6-pipeline/SKILL.md` | modify | One line each said V4 is the fallback "when the flag is off" |

Historical workplans, requirements, completion reports and `archive/` are left as they are.

---

## Task List

- ✅ Step 1: Read CLAUDE.md, `agent-creation-flow` skill, `docs/FEATURE_FLAGS.md`; grep every reader and env read
- ✅ Step 2: Write this workplan
- ✅ Step 3: `page.tsx` — V6 unconditional; V4 branch → `legacyV4AgentGeneration.ts`
- ✅ Step 4: `page.tsx` — calibration prompt and step 8 unconditional; legacy redirect kept as comment
- ✅ Step 5: `agent-list/page.tsx` — gate always on
- ✅ Step 6: `AgentBuilderParent.tsx`, `useConversationalBuilder.ts`, `useThreadManagement.ts`
- ✅ Step 7: `chat-v2/route.ts`, `generate-agent-v4/route.ts` comment
- ✅ Step 8: `featureFlags.ts` readers removed
- ✅ Step 9: catalogue + tests; featureFlags tests; chat test (regression scenarios left as provenance)
- ✅ Step 10: Docs and skills
- ✅ Step 11: Typecheck (filtered), `lint:hooks`, Jest suites, final grep
- ✅ Step 12 (SA item 1): `agentData` and `v6IrConfigDefaults` declared `const` where assigned; the `let` lines removed. Also `resolvedInputs` → `const` (a `prefer-const` error already on `main`, in the same block)
- ✅ Step 13 (SA item 2): the "clarificationAnswers with IDs" object moved off the live path into `generateAgentDataViaLegacyV4()`, built from its params (the `clarificationAnswers` param is gone)
- ✅ Step 14 (SA item 3): `console.*` → Pino `clientLogger.child({ module })` in the two live pages: `app/v2/agents/new/page.tsx` (46 → 0) and `app/v2/agent-list/page.tsx` (3 → 0). Context first, message second, errors as `{ err }`. No owner data: the prompt, Phase 1–3 responses, the user's feedback text, agent names and the plan are no longer logged — only ids, counts, plugin keys and statuses. The redundant "Full error details" log (with stack) was folded into the `{ err }` log above it. The three deprecated-surface files are untouched, pending the user's decision
- ✅ Step 15 (SA item 4): the "Feature flag - useThreadFlow" log line in `useConversationalBuilder.ts` deleted
- ✅ Step 16 (SA item 6): `catalogue.test.ts` K-10 moved after K-9; the readers-are-gone assertion runs once, outside the per-name loop
- ✅ Step 17 (SA optimisation): ESLint on the touched files added to the Test Plan and run — 0 errors. `featureFlags.test.ts` `require()` calls (45 `no-require-imports` errors on `main`) replaced with static imports, since every reader reads env at call time

---

## Risks

| Risk | Mitigation |
|---|---|
| A deployment where one of the five was actually **off** changes behaviour | The user states all five are true everywhere. Notable: the Business OS chat-v2 route read its flag **strictly** (`=== 'true'`); anywhere it was `1` or `TRUE` the route used to answer 400 and now serves. DevOps can confirm against Vercel before merge. |
| Moving the V4 branch out of the component changes the V6 path | The V6 block is moved out of its `if` and de-indented only; no statement inside it changes. Reviewable with `git diff -w`. |
| The catalogue drift guard flags the retired names | Covered by the `consumedBy: environment-page` marker; the guard runs in the Jest suites below. |
| `useConversationalFlow.ts` depends on `useThreadFlow` | Still returned by `useThreadManagement`, now always `true`; the consumer is untouched. |

---

## Test Plan

1. `npx tsc --noEmit -p tsconfig.json`, filtered to the touched files; confirm the run printed diagnostics and did not OOM.
2. `npm run lint:hooks`.
2b. `npx eslint` on every touched source file — 0 errors required; warnings compared against the same files on `origin/main` (new vs pre-existing).
3. Jest: `lib/utils`, `lib/admin/environment`, `lib/business-os/llm/__tests__/modelSettings.off.chat.test.ts`, `components/agent-creation`, `app/v2/agents/new`, plus any `__tests__` beside touched files.
4. Final grep: zero reads of the five names in `app/ lib/ components/ hooks/`.
5. QA manual check (later): `/v2/agents/new` creates an agent through V6 and shows the calibration prompt; `/v2/agent-list` shows calibration badges; Business OS chat-v2 answers.

---

## Follow-ups (out of scope)

| # | Item | Owner |
|---|---|---|
| F-1 | Remove the five variables from every Vercel environment (Production, Preview, Development) and from developers' `.env.local`, under the `env-change-protocol` skill. `.env.example` does not list them. | DevOps |
| F-2 | After F-1, make the five catalogue entries forbidden (`X`) so a leftover value is flagged, as was done for `ADMIN_EMAILS`. | Dev |
| F-3 | Delete the deprecated legacy paths: `legacyV4AgentGeneration.ts` (+ `/api/generate-agent-v4` and `lib/agentkit/v4/` if nothing else needs them), the DEPRECATED comment blocks, the `gateOn` parameter, and the whole `/agents/new/chat` surface. | Dev |
| F-4 | `console.*` conversion of the three deprecated `/agents/new/chat` files (`useConversationalBuilder.ts` 102, `AgentBuilderParent.tsx` 24, `useThreadManagement.ts` 15) — **the user chose "Skip them" (2026-12-06)**. They stay unconverted until F-3 deletes them; if F-3 is dropped, convert them then. The two live pages were converted in this change. | Dev |

---

## SA Review Notes

**Code Review by SA — 2026-12-06**
**Status:** 🔄 Fix Required (small; one item waits on the user)

The workplan was written and implemented in one pass, with no SA workplan review first. For a mechanical retirement I accept that afterwards, and the approach rulings are below.

### Approach rulings

- **Keeping legacy code as DEPRECATED comment blocks and a sibling `@deprecated` module is accepted** for this retirement. It is what the user asked for ("can stay and marked as deprecated"). It is not a new code pattern, because the comment blocks and the module are temporary until F-3. Comment blocks are fine only for short branches. Anything longer goes in a sibling module, as was done for V4.
- **Removing the five readers instead of deprecating them is accepted.** A reader that still read the env var would make the catalogue drift guard treat the name as live again.
- **Catalogue treatment is accepted.** The entries become `config` + `identifier`, OPTIONAL, and carry `consumedBy: environment-page`. This follows the `SUPABASE_URL` precedent, and F-2 changes them to X/X/X later, as was done for `ADMIN_EMAILS`. The catalogue, drift-guard, featureFlags and chat tests all pass: 6 suites, 225 tests.
- **Leaving the regression `scenario.json` files unchanged is accepted.** Their `feature_flags` block only records how each scenario was captured, and no script reads it.

### Verified

- `git diff -w` on `page.tsx`: the V6 block only loses `if (useV6) {` and `} else { …V4… }`. No statement inside the block changes. The calibration prompt and Step 8 now always run, which is the same as when the flag was on.
- `legacyV4AgentGeneration.ts` matches the `origin/main` else-branch exactly. The only differences are that closure values now arrive as parameters, the result is returned, and `console.log` became `clientLogger.debug`.
- `agent-list`: `getCalibrationGate(agent)` defaults `gateOn` to `true`, which matches the flag-on behaviour.
- `AgentBuilderParent`: it always renders V2, with the same props as the old true branch.
- The thread hooks: `useThreadFlow` is pinned to `true`. The `: boolean` annotation avoids TS2367.
- chat-v2: the POST guard is removed and GET reports `enabled: true`. The old check was strict (`=== 'true'`), so this changes behaviour only on a deployment where the value was `1`/`TRUE`. The user says the flag was on everywhere, so nothing changes. DO should confirm the exact value under F-1.
- There are zero `process.env` reads of the five names in `app/ lib/ components/ hooks/ scripts/ tests/`. `getFeatureFlags()` has no consumer outside tests. Filtered `tsc` shows no new errors in the touched files. The `AgentBuilderParent` errors were there before the change: same props, same types.

### Code Review Comments

1. `app/v2/agents/new/page.tsx:1348`, `:1399` — **new ESLint `prefer-const` errors.** `let v6IrConfigDefaults` and `let agentData` used to be assigned inside the if/else blocks. They are now assigned once, in the same scope where they are declared. Declare each one as `const` where it is assigned, and drop the `let` lines at about 1287–1291. No CI job runs full `npm run lint`, so nothing would catch this later, but the change introduced it. — Priority: Medium
2. `app/v2/agents/new/page.tsx:1272` — **dead code: `clarificationAnswers`** is now unused, because only the V4 body used it (new `no-unused-vars` warning). The V6 path does not read it. Move it next to the legacy path: either `generateAgentDataViaLegacyV4` builds it from its params, or the DEPRECATED comment records it. Do not build it on every create for nothing. — Priority: Low
3. **`console.*` in touched files (CLAUDE.md § Logging):** `app/v2/agents/new/page.tsx` (46), `app/v2/agent-list/page.tsx` (3), `components/agent-creation/AgentBuilderParent.tsx` (24), `components/agent-creation/useConversationalBuilder.ts` (103), `components/agent-creation/conversational/hooks/useThreadManagement.ts` (15). F-4 flags them correctly, but the user has to answer before this goes to QA: convert them, or explicitly decline. **SA recommendation:** convert the two live files (`page.tsx`, `agent-list/page.tsx`). For the three files on the deprecated `/agents/new/chat` surface, ask the user to decline, because F-3 deletes them. — Priority: High (process gate, not a code defect)
4. `components/agent-creation/useConversationalBuilder.ts:~67` — the line `console.log('🎛️ Feature flag - useThreadFlow:', …)` now logs a constant under a "Feature flag" label. Delete it or reword it, whichever fits the outcome of item 3. — Priority: Low
5. `components/agent-creation/AgentBuilderParent.tsx:380` — `handleReturnToSmartBuilder` is now unused (new `no-unused-vars` warning). It is documented as kept for the legacy path, so this is accepted until F-3. — Priority: Low (no action)
6. `lib/admin/environment/__tests__/catalogue.test.ts:199–216` — K-10 sits before K-9, and the `featureFlags` key assertion is inside the per-name loop, so it runs five times. Move it out of the loop, and optionally reorder. — Priority: Low

### Optimisation Suggestions
- Add the source-level check from item 1 to the Test Plan: run `npx eslint` on the touched files. This change surfaced lint errors that neither `tsc` nor `lint:hooks` catches.

### Code Approved for QA: No. Yes once items 1–2 are fixed and the user has answered item 3 (convert, or explicitly decline). Items 4–6 are optional.

---

**Code Re-review by SA — 2026-12-07**
**Status:** ✅ Code Approved (with nits)

### Resolution of the first-pass items
| # | Item | Status |
|---|---|---|
| 1 | `prefer-const` on `agentData` / `v6IrConfigDefaults` | ✅ Fixed. Both are `const` where they are assigned. The only change in the V6 block is the declaration keyword. The `any` cast now has a comment. |
| 2 | Dead `clarificationAnswers` | ✅ Fixed. `generateAgentDataViaLegacyV4` builds it from `builderClarificationAnswers`, with the same fields as the `origin/main` "Step 1" object. The live path no longer builds it. |
| 3 | `console.*` in touched files | ✅ Resolved. The two live pages are converted (`page.tsx` 46→0, `agent-list/page.tsx` 3→0). For the three deprecated `/agents/new/chat` files, **the user chose "Skip them" (2026-12-06)**: they stay unconverted, tracked as F-4, and F-3 deletes them. That is an explicit decline, which CLAUDE.md § Logging allows. |
| 4 | Stale "Feature flag" log line | ✅ Fixed |
| 5 | Unused `handleReturnToSmartBuilder` | Accepted until F-3 |
| 6 | K-10 placement / loop | ✅ Fixed |

### Pino conversion check (both pages)
- **No owner data in logs.** Where the old calls logged the prompt, the feedback text or whole LLM responses, the new calls log only a length, a count or `success`. Examples: `promptLength`, `feedbackLength`, `missingInputCount`, and `{ success }` in place of `data`. Ids, plugin keys, the provider and model in `aiConfig`, and the server's `error` string are fine.
- **Errors are passed as `{ err }` throughout.** The old "Full error details" `console.error` (message + stack) is folded into `{ err }`, which carries the same information. `.catch(err => logger.warn({ err, agentId }, …))` remains non-blocking.
- **No behaviour change.** Leaving out the console and logger lines, `git diff -w` shows only the flag retirement, the `const` changes and comments. The `resolvedInputs` change from `let` to `const` is safe, because the object is mutated and never reassigned, and `tsc` agrees. The `clientLogger.child({ module })` pattern is already used by admin pages.
- One expected side effect: `logger.debug` calls are filtered by client log level, whereas `console.log` always printed. That is the intent of the standard, not a regression.

### featureFlags.test.ts static imports
Env is still read at call time. Every reader in `featureFlags.ts` and `parseBooleanFlag` reads `process.env.X` inside the function; there is no module-level env const. The `beforeEach` replaces `process.env` with a fresh copy, and readers called after that see the new object, so static imports are sound. No `require(` remains.

### Verification (SA-run)
- Jest: `lib/utils`, `lib/admin/environment`, `app/v2/agents/new`, `app/v2/agent-list` and `modelSettings.off.chat` all pass: **14 suites, 317 tests**.
- ESLint on the touched page, legacy and test files: **0 errors**, warnings only, and none of them new apart from item 5.
- The live pages have no `console.` left.

### Nits (non-blocking)
- `lib/utils/__tests__/featureFlags.test.ts`, `beforeEach`: `jest.resetModules()` and its "fresh imports" comment no longer do anything with static imports. Drop the call or reword the comment.
- `lib/utils/__tests__/featureFlags.test.ts:~260`: one test still uses `jest.requireActual('fs'/'path')`, although the file now imports `readFileSync`/`join` statically. Use the static imports for consistency.

### Code Approved for QA: Yes

## QA Testing Report

**QA — 2026-12-07**
**Test mode:** full
**Strategy used:** A (Jest unit + source guards) and B (the chat-v2 route driven through Jest with mocked seams). Also the full Jest gate compared against an `origin/main` baseline, ESLint, filtered `tsc` and `next build`. There is no manual browser check because the AgentsPilot app is parked for manual testing.
**Focus:** all (api, ui source, schema/catalogue)
**Skipped:** e2e/manual click-through (parked app, per the brief). Test Plan item 5 is therefore covered by source checks only, as noted below.
**Input source:** prompt keywords (QA brief) + workplan Test Plan

### Results per step

| # | Step | Result | Numbers |
|---|---|---|---|
| 1 | Targeted Jest: `lib/utils`, `lib/admin/environment` (incl. `catalogueDrift.guard`), `app/v2/agents/new`, `app/v2/agent-list` (has no tests), `modelSettings.off.chat`, `components/agent-creation` (has no tests), plus every suite that imports `featureFlags`, names the five variables, or source-scans the touched files (found by grep: `clientBoundary.guard`, `api/admin/environment/route`, `issue-reports/route`, `dead-plugin-routes-removed.guard`, `issueReportSupportConfig`, `testCleanupSecret`, `run-agent-schema`, `envConfigHardening.guard`, `temporaryEarlyOutcomeFlag.guard`, `check-bos-llm-literals`) | ✅ PASS | **24 suites, 770 tests, 0 failures** |
| 2 | Full Jest gate (`npm run test:gate -- --maxWorkers=4 --json`, the CI command without sharding) | ✅ PASS (no new failures) | Branch: 2,274 suites, 19 failed / 29 failed tests / 34 skipped / 55,661 passed. All 20 non-passing suites were re-run on an `origin/main` (e671ce3e) `git archive` in the scratchpad and fail **identically** there: same 20 suites, same per-suite failure counts. **New failures: 0.** None of the 20 is related to this change (contact-drawer and booking source guards, pricing adapter, onboarding, throttling and similar; most are the known Windows CRLF source-scan class). Results come from the JSON output, so each suite counts once. |
| 3 | `npm run lint:hooks` | ✅ PASS | exit 0, `--max-warnings 0` |
| 3b | ESLint on the 13 touched/new `.ts(x)` files, compared with the `origin/main` versions under the same config (via `--stdin`) | ✅ PASS | **0 errors** (main: 46, i.e. 45 `no-require-imports` in `featureFlags.test.ts` + 1 `prefer-const` in `page.tsx`). Warnings: **73** (main: 72). The net +1 is `no-unused-vars` on `handleReturnToSmartBuilder` in `AgentBuilderParent.tsx` (SA item 5, accepted). The `no-explicit-any` that moved from `page.tsx` (27→26) into `legacyV4AgentGeneration.ts` (1) nets to zero. |
| 4 | `tsc --noEmit -p tsconfig.json` (8 GB heap), filtered to touched files | ✅ PASS | The run completed and printed diagnostics (1,805 repo-wide, pre-existing; no heap/OOM trace). Touched files: **8 errors, all in `AgentBuilderParent.tsx`** (lines 213, 223, 228, 427, 509, 511, 537, 538). All 8 are on code the diff does not change: the V2 builder props are identical to `origin/main`'s true branch. **0 errors** in the other 12 files, including the new `legacyV4AgentGeneration.ts`. |
| 5 | `npm run build` | ✅ PASS | With the CI placeholder env from `build.yml`: **exit 0**, "Compiled successfully", full route table printed. (A first run without any env failed only at "collect page data for /api/admin/dashboard" with `supabaseUrl is required`, after compiling successfully. That is environmental: the worktree has no `.env.local`. CI supplies the same placeholders.) |
| 6a | V6 used unconditionally; nothing reads the env vars | ✅ PASS (source check) | Grep of `app lib components hooks scripts tests middleware.ts next.config.js` for the five names and five reader names: **0 `process.env` reads and 0 reader calls**. What remains is comments, the five retired catalogue entries, the tests asserting the readers are gone, and the 4 provenance `scenario.json` files. `page.tsx` `createAgent()` goes straight to `fetch('/api/v6/generate-ir-intent-contract')` with no branch. `generateAgentDataViaLegacyV4` has no importer. `getCalibrationGate(agent)` is called at all 3 sites without `gateOn`, so the default `true` applies. `useThreadFlow` is pinned `true`. `featureFlags.test.ts` asserts the five readers are `undefined` on the module, and the catalogue K-10 pin plus the drift guard pass. |
| 6b | chat-v2 POST serves without the flag; GET reports `enabled: true` | ✅ POST covered by test / ⚠️ GET source-only | **POST, happy path:** `modelSettings.off.chat.test.ts` T3-G no longer sets `NEXT_PUBLIC_USE_AI_DATA_LAYER`, and `chat-v2 answers the sentence in en/he/es` gets **200** (on `main` this would have been the 400 "not enabled"). **POST, failure paths:** unauthenticated → 401, malformed body (`message: ''`) → 400 (Zod). **GET:** no test exists. The source returns `enabled: isEnabled` with `const isEnabled = true`, and no env read remains. |

### Test Coverage
| Acceptance Criterion (user instruction 2026-12-06) | Tested? | Result | Notes |
|---|---|---|---|
| Code takes the former true path for all five flags | ✅ | Pass | Steps 6a/6b; Jest suites green |
| Nothing reads the five variables any more | ✅ | Pass | Grep = 0 reads; drift guard + K-10 + featureFlags "readers gone" tests |
| Legacy (false) paths kept and marked deprecated | ✅ | Pass | `legacyV4AgentGeneration.ts` (`@deprecated`, uncalled), DEPRECATED comment blocks in page, agent-list, AgentBuilderParent, chat-v2, both thread hooks |
| No regression elsewhere | ✅ | Pass | Gate: 0 new failures vs `origin/main`; build green; lint/tsc no new errors |
| Live pages logging moved to Pino (SA item 3) | ✅ | Pass | 0 `console.` in `app/v2/agents/new/page.tsx`, `app/v2/agent-list/page.tsx`, `legacyV4AgentGeneration.ts`. A spot grep found no prompt, feedback or response payloads in log context. |

### Issues Found

#### Bugs (must fix before commit)
None.

#### Performance Issues (should fix)
None.

#### Edge Cases / Coverage gaps (nice to fix)
1. **chat-v2 GET has no test.** `enabled: true` is verified by reading the source only. A two-line Jest case (`GET()` → `data.enabled === true`) would pin it until F-3. — Low
2. **No unit coverage for the client pages' create flow or the agent-list gate.** `app/v2/agent-list` has no tests and `page.tsx` `createAgent()` is untested. V6-unconditional is proven only by grep and source reading. It is acceptable for a mechanical retirement, and the manual check (Test Plan item 5) stays owed for whenever the app is un-parked. — Low
3. A local `next build` with no env file fails at page-data collection. That is pre-existing and environmental, not this change. Use the CI placeholders when building locally. — Info

### Test Outputs / Logs
```text
Targeted:  Test Suites: 24 passed, 24 total | Tests: 770 passed, 770 total
Gate:      Test Suites: 19 failed, 2255 passed, 2274 total | Tests: 29 failed, 34 skipped, 55661 passed, 55724 total
Baseline (origin/main e671ce3e, same 20 suites): Test Suites: 19 failed, 1 passed, 20 total | Tests: 29 failed, 34 skipped, 335 passed
           -> failing-suite list and per-suite failure counts identical (diff empty)
lint:hooks: exit 0
eslint touched: 0 errors / 73 warnings (main 46 / 72)
tsc filtered: 8 errors, all AgentBuilderParent.tsx, unchanged lines (pre-existing)
next build (CI placeholder env): EXIT=0, Compiled successfully
```

### Final Status
- [x] All acceptance criteria pass — ready for commit
- [ ] Issues found — Dev must address before commit

**Verdict: APPROVED.** There are no bugs. The two coverage gaps are Low and optional.

## Commit Info

_RM to populate._

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-06 | Created | Workplan written, implementation done in the same pass (mechanical retirement). |
| 2026-12-07 | SA fixes | SA items 1, 2, 3 (live pages only), 4 and 6 addressed (Steps 12–17); ESLint on touched files added to the Test Plan. ESLint on the 13 touched source files: 0 errors (`main`: 46), 73 warnings (`main`: 72). Jest 29 suites / 686 tests pass; `lint:hooks` pass; filtered `tsc` unchanged (8 errors in `AgentBuilderParent.tsx`, all pre-existing). |
| 2026-12-07 | QA | QA Testing Report added. APPROVED: targeted Jest 24/770 green; gate 0 new failures vs `origin/main`; lint:hooks, ESLint (0 errors), filtered tsc and `next build` pass. Two Low coverage gaps noted. |
