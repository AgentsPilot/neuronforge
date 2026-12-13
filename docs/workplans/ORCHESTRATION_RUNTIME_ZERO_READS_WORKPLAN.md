# Orchestration Runtime Zero Reads — Workplan

> **Last Updated**: 2026-12-13

## Overview

PR #796 made `/admin/orchestration-config` load a stored 0 as 0 and save only what the admin changed. The agent runtime still read several of the same `system_settings_config` rows with `|| default`, so an admin who saved 0 (temperature 0, a routing weight of 0) saw 0 on the page while agents ran with the default. This change makes the runtime readers keep a stored 0, and keeps the default only for a missing or unparseable value. Follow-up F-1 in `ORCHESTRATION_CONFIG_SAVE_SAFETY_WORKPLAN.md`.

---

## 1. Findings

Swept every runtime reader of the 52 keys in `ORCHESTRATION_CONFIG_FIELDS` (`lib/admin/orchestrationConfig/mapping.ts`). Staging (2026-12-12, from the #796 audit) stores numbers as jsonb strings (`"0.1"`) and the strategy as JSON text.

| # | Reader | Keys | Before | Stored 0 on staging shape (`"0"`) |
|---|---|---|---|---|
| Z-1 | `lib/agentkit/agentkitClient.ts` | `agentkit_temperature`, `agentkit_max_iterations`, `agentkit_timeout_ms` | `parseFloat(v) \|\| default` after `JSON.parse` | ❌ became the default (0 → 0.1) |
| Z-2 | `lib/orchestration/RoutingService.ts` (strategy) | `orchestration_routing_strategy_balanced` | `aisWeight \|\| 0.6`, `stepWeight \|\| 0.4` | ❌ became the default |
| Z-3 | `lib/pilot/PilotConfigService.ts` | `pilot_max_execution_time_ms`, `pilot_max_parallel_steps` | `parseInt(v) \|\| default` | ❌ became the default |
| Z-4 | `lib/orchestration/RoutingService.ts` (tiers) | `orchestration_routing_fast/balanced_tier_max_score` | `parseFloat(v \|\| '3.0')` | ✅ kept (`"0"` is truthy); ❌ a jsonb number 0 became the default; `"abc"` became NaN |
| Z-5 | `lib/orchestration/TokenBudgetManager.ts` (limits) | `orchestration_max_tokens_per_step/_per_workflow`, `orchestration_budget_overage_threshold`, `token_budget_critical_step_multiplier` | `parseInt(v \|\| '4000')` | Same as Z-4 |
| Z-6 | `lib/orchestration/TokenBudgetManager.ts` (intents) | `orchestration_token_budget_*` | `parseInt(v)` | ✅ kept; `"abc"` became NaN |

Other readers of the 52 keys need no change: booleans (`=== true`, `getBoolean`), text (`unquote(...) \|\| default` — an empty model name should fall back), and `getAllocationStrategy` (validated list).

Not read by the runtime at all (no change possible here — see §5): `agentkit_max_tool_response_chars`, `agentkit_loop_detection_window`, `agentkit_max_same_tool_repeats`, `agentkit_max_tokens_per_iteration`, `agentkit_max_total_execution_tokens`, `pilot_max_steps`, `pilot_default_retry_count`, `pilot_circuit_breaker_threshold`, `pilot_retention_days`, `orchestration_compression_target_ratio/_min_quality/_aggressiveness`.

---

## 2. Fix

| File | Change |
|---|---|
| `lib/utils/numberOrDefault.ts` *(new)* | `numberOrDefault(value, fallback)` — the value when it is a finite number, else the fallback. No coercion: callers keep their own `parseFloat`/`parseInt`, so parsing behaviour is unchanged except that 0 is kept and NaN falls back |
| `lib/agentkit/agentkitClient.ts` | Z-1 via `numberOrDefault` |
| `lib/orchestration/RoutingService.ts` | Z-2, Z-4 via `numberOrDefault` |
| `lib/orchestration/TokenBudgetManager.ts` | Z-5, Z-6 via `numberOrDefault`; an intent row only fills an intent the loader asked for |
| `lib/pilot/PilotConfigService.ts` | Z-3 via `numberOrDefault`, with one deliberate exception below |

**The one exception — `pilot_max_parallel_steps` below 1 keeps the default.** `ParallelExecutor.chunkArray` advances through the steps by this number; 0 would never advance (and the old code passed a negative value straight through). This is the only key where a stored 0 is not used; it is logged at warn. The admin PUT still accepts 0 for it — see F-1.

**0 meanings now honoured:** `pilot_max_execution_time_ms` 0 = no time limit (`WorkflowPilot` applies the timeout only when `> 0`); `agentkit_max_iterations` 0 = the loop does not run; budget limits 0 = no tokens allowed. All are what the admin page shows after saving 0.

**Logging (CLAUDE.md, non-compliant files touched):** `agentkitClient.ts` (3 `console.*`), `TokenBudgetManager.ts` (24) and `PilotConfigService.ts` (3) are converted to Pino. Per-step chatter (usage tracked, prediction per step) is at `debug`.

---

## 3. Tests

| File | Proves |
|---|---|
| `lib/utils/__tests__/numberOrDefault.test.ts` | 0 kept; missing/NaN/Infinity → default; no coercion |
| `lib/agentkit/__tests__/agentkitClient.config.test.ts` | Z-1 through `getAgentkitConfig()`: `"0"` and `0` kept; missing and unparseable → defaults |
| `lib/orchestration/__tests__/RoutingService.configReads.test.ts` | Z-2 (either weight 0 kept; missing row, bad weight, non-JSON → defaults) and Z-4 (0 kept as number and string; `getTierFromAIS(0)` with fast 0 → `balanced`) |
| `lib/orchestration/__tests__/TokenBudgetManager.configReads.test.ts` | Z-5, Z-6: 0 kept (number and string); missing and unparseable → runtime defaults |
| `lib/pilot/__tests__/PilotConfigService.configReads.test.ts` | Z-3: execution time 0 kept; missing/unparseable → defaults; parallel steps 0 and −2 → default |

**Results (2026-12-13):** 31/31 pass. Run against the pre-change readers, 14 of them fail — every "stored 0 is kept" case, including the staging shape `"0"` for Z-1 and Z-3. Scoped typecheck of the 11 touched files: clean (the only errors are 2 pre-existing ones in the untouched `lib/pilot/insight/MemoryManager.ts`). ESLint: no errors in new files; the remaining error in `RoutingService.ts` (`require` at line ~106) is pre-existing and untouched.

---

## 4. Reviews

### SA review (2026-12-13)

| # | Point | Verdict |
|---|---|---|
| SA-1 | **The fix is not in the working tree now.** Reviewed from `git diff` at ~09:58; at 09:59:14–16 the four source files (`agentkitClient.ts`, `RoutingService.ts`, `TokenBudgetManager.ts`, `PilotConfigService.ts`) were rewritten back to `HEAD` content: `git diff` is empty, none imports `numberOrDefault`. The new helper and the five tests are still present. This was the Q-3 "run against the old readers" step. The diff was back by 10:01:11, with the same stats as reviewed (4 files, +99/−86). Before commit, re-run the five suites on the restored tree | ✅ Resolved (re-run tests) |
| SA-2 | Correctness (reviewed diff): every changed read keeps 0 as both a jsonb number and the staging string `"0"`, and defaults on missing, empty or unparseable values. Non-zero values parse exactly as before (`parseInt`/`parseFloat` kept). `agentkitClient` still runs `JSON.parse` first, so `"0.1"` still becomes 0.1. The intent filter (`fallback === undefined`) matches the old key list, because `configKeys` is built from `intentTypes` | ✅ |
| SA-3 | `numberOrDefault` in `lib/utils`: does not coerce, so `Number(null)` can never turn into 0. No existing equivalent in `lib/`. It is the right choice over importing the admin `parseStoredValue` | ✅ |
| SA-4 | `pilot_max_parallel_steps` < 1 keeps the default, with a warning. This is right: `chunkArray` with 0 never finishes, and a negative value used to pass through unchanged. `defaultTimeout` 0 is safe: `WorkflowPilot` applies a timeout only when `> 0`, and the merge with constructor overrides is a spread, not `\|\|` | ✅ |
| SA-5 | 0 now reaches places where it stops work: `agentkit_max_iterations` 0 means every AgentKit run hits "max iterations" with no work done; `orchestration_budget_overage_threshold` < 1 gives a negative `overageLimit`. The budget keys already kept a string `"0"`, so that part is not new. This is what the admin page shows, so it is correct here. Widen F-1 to name these keys | Note (F-1) |
| SA-6 | Strategy weights: a non-number weight inside the JSON (for example `"0.6"`) now takes the default instead of passing through as a string. The admin writes numbers and staging holds numbers, so this is a fix, not a regression | ✅ |
| SA-7 | Sweep: re-grepped all numeric keys in `ORCHESTRATION_CONFIG_FIELDS` across `lib/`, `app/` and `components/`. Only these four files read them, so nothing was missed. `CompressionService` has the same `parseFloat(v \|\| '0.5')` shape, but on keys with an intent suffix that the page never writes. Fix it when F-2 rewires those keys | ✅ |
| SA-8 | Pino conversion (3 + 24 + 3 calls): `{ err }` key, context first, per-step chatter at `debug`. Compliant | ✅ |
| SA-9 | Tests run the real readers through a mocked Supabase seam, with no network. Access to private members carries a reasoned eslint comment. Both stored shapes are covered, and the 14 cases that fail before the fix show the tests catch the bug | ✅ |
| SA-10 | Rules 1 and 4 (direct `createClient`/`from` on a global config table) were already broken before this change and are tracked as F-3. Under rule 8, the change to `lib/pilot/` only touches the config reader. No hardcoded models or plugin logic added | ✅ |

**Overall: Approved for QA.** No code change required. Before commit, re-run the five suites on the restored tree (SA-1) and add the SA-5 keys to F-1.

**Dev response (2026-12-13):** SA-1 — the reset was the deliberate "tests fail on the old readers" check (Q-3); files restored, diff unchanged (4 files, +99/−86), the five suites re-run on the restored tree: 31/31 pass. SA-5 — added to F-1.

### Dev notes for SA

- Helper `numberOrDefault` vs reusing `parseStoredValue` from the admin mapping: chose a neutral helper so the runtime does not import an admin module, and so each reader keeps its own `parseInt`/`parseFloat` (`parseStoredValue` uses `Number()`, which reads legacy rows like `"1.5"` for an integer key differently).
- No coercion in the helper on purpose: `Number(null)` is 0, which would turn a null weight into 0.
- `lib/pilot/` touched (rule 8): config reader only — no DSL, compiler or executor change.
- Staging check (read-only, `AgentsPilot-dev`, 2026-12-13): all 22 numeric keys these readers use are jsonb strings and none holds 0 or an unparseable value, so no running agent changes behaviour on merge.

### QA report (2026-12-13)

| # | Check | Result |
|---|---|---|
| Q-1 | Happy path: stored 0 reaches the runtime for every fixed reader | ✅ Jest (§3) |
| Q-2 | Failure path: missing and unparseable values keep the defaults | ✅ Jest (§3) |
| Q-3 | Tests catch the bug: run against the old readers | ✅ 14 fail before, 0 after |
| Q-4 | No regression in neighbouring suites (`lib/pilot`, `lib/orchestration`, `lib/agentkit`, `lib/admin/orchestrationConfig`, `lib/utils`) | ✅ 54 suites, 852 pass, 55 fail — all 55 in 7 suites on the CI quarantine list. Run with and without this change, those 7 suites fail exactly the same tests |
| Q-5 | Manual click-through | Not needed: the agent platform is parked; automated tests are the agreed bar |

**Q-4 note:** the older `TokenBudgetManager.test.ts` is quarantined (`.github/ci/jest-quarantine.json`) and fails on `main` before this change (its Supabase mock has no `.eq`); not touched here.

---

## 5. Follow-ups (not done here)

| # | Item |
|---|---|
| F-1 | ✅ Done in slice 2 (§6). The admin PUT accepted values the runtime cannot use well: `pilot_max_parallel_steps` 0 (runtime keeps the default), `agentkit_max_iterations` 0 (every AgentKit run stops before any work), `orchestration_budget_overage_threshold` below 1 (negative overage allowance). The runtime honours the last two because that is what the page shows; the PUT should refuse them (SA-5) |
| F-2 | ✅ The five AgentKit names done in slice 2 (§6); compression and the four unread `pilot_*` keys still open. Key-name mismatches: the page writes `agentkit_loop_detection_window` etc., but `runAgentKit.ts` reads `loop_detection_window`, `max_same_tool_repeats`, `max_tokens_per_iteration`, `max_total_execution_tokens`, `max_tool_response_chars`; `CompressionService` reads `orchestration_compression_*_${intent}`. Those page settings have no effect on agents. `pilot_max_steps`, `pilot_default_retry_count`, `pilot_circuit_breaker_threshold`, `pilot_retention_days` are read by nothing |
| F-3 | These readers call `createClient`/`supabase.from('system_settings_config')` directly (rule 1) |
| F-4 | Runtime defaults differ from the page's display defaults for missing rows (e.g. `maxTokensPerStep` 4000 vs 10000, intent `extract` 800 vs 1000) |

---

## 6. Slice 2 — F-1 and the five AgentKit key names (2026-12-13)

Requested after #798 merged: "do F-1 and fix the 5 wrong names". Branch `fix/orchestration-config-limits-and-agentkit-keys`.

### 6.1 The five AgentKit names (F-2, part)

`runAgentKit.ts` read `loop_detection_window`, `max_same_tool_repeats`, `max_tokens_per_iteration`, `max_total_execution_tokens`, `max_tool_response_chars`. The page writes the same settings as `agentkit_<name>`, so a value saved on the page never reached an agent.

**Staging (read-only, 2026-12-13):** both sets of rows exist, with the same values (3, 3, 50000, 200000, 8000). The page's rows are jsonb strings in category `orchestration`; the older rows are jsonb numbers in category `agentkit_protection`, last written 2025-11-04. The in-code defaults match those values too. Production was not read (the brief rules it out).

**Fix:** new `lib/agentkit/agentkitLimits.ts`. `readAgentkitLimit` reads the page's key first, then the older key, then the default; an unparseable row counts as absent (`numberOrDefault`). Because of the fallback, a database holding only the older rows behaves exactly as before, whatever production holds. On staging nothing changes until an admin saves a different value on the page. The five `SystemConfigService.getNumber` calls in `runAgentKit.ts` now use it.

The older rows are now only a fallback. Deleting them is a later cleanup, once production is confirmed to have the page's rows (F-5).

### 6.2 F-1 — the save refuses values that stop agent runs

`ORCHESTRATION_CONFIG_FIELDS` gains `min` (0 unless set), on nine keys. Both the PUT schema and the page's pre-save check (`changeProblem`, message "… must be at least N.") enforce it.

| Key | Minimum | Why |
|---|---|---|
| `pilot_max_parallel_steps` | 1 | 0: `ParallelExecutor.chunkArray` never advances (the runtime keeps the default anyway) |
| `agentkit_max_iterations` | 1 | 0: every AgentKit run stops before doing any work |
| `orchestration_budget_overage_threshold` | 1 | Below 1 the overage allowance, `allocated × (threshold − 1)`, is negative |
| `agentkit_max_tool_response_chars` | 1 | 0: every tool result reaches the model cut to nothing |
| `agentkit_max_same_tool_repeats` | 2 | 0 or 1: the first tool call already counts as a loop and stops the run |
| `agentkit_max_tokens_per_iteration` | 1 | 0: every run stops at its first model call |
| `agentkit_max_total_execution_tokens` | 1 | Same |
| `orchestration_max_tokens_per_step` | 1 | 0: every step's token budget is 0, so each orchestrated model call goes out with `max_tokens` 0 (added after SA2-5) |
| `orchestration_max_tokens_per_workflow` | 1 | Same (SA2-5) |

The last four are new to F-1: they only matter now that 6.1 makes the page's values reach agents.

Left at 0 on purpose: `pilot_max_execution_time_ms` (0 = no time limit), `agentkit_temperature`, `agentkit_loop_detection_window`. A loop-detection window smaller than the repeats limit turns loop detection off; enforcing that needs a check across two fields, and the PUT sends only changed keys (F-6).

### 6.3 Tests

| File | Proves |
|---|---|
| `lib/agentkit/__tests__/agentkitLimits.test.ts` *(new)* | Runs through the real `SystemConfigService` with a mocked Supabase. The page key wins over the older key; a stored 0 is kept; the older key is used when the page key is absent; the default when neither exists; an unparseable row counts as absent; all five read under the page's key; every page key is one the admin map knows |
| `lib/admin/orchestrationConfig/__tests__/mapping.test.ts` | +4 cases: each value below its minimum is refused; each minimum itself, and the deliberate 0s, are accepted; the set of keys with a minimum is pinned; the page explains the problem before the PUT |

**Results:** the AgentKit tests, the admin orchestration-config suites and `adminGate.writes` give 7 suites, 423/423 passing (after the SA2-5 change and the extra fallback test). Against the old `mapping.ts`, the 3 new mapping cases fail. The `lib/pilot` guard tests (attribution, logging, credits) pass, 59/59. Scoped typecheck: the touched files are clean except `runAgentKit.ts(3)` `openai` not exported by `agentkitClient`, which is pre-existing and untouched. ESLint: the touched files have no new errors; the `prefer-const` error at `runAgentKit.ts:457` is pre-existing and untouched.

### 6.4 SA review

**Code review by SA, 2026-12-13.** Both test files re-run: 2 suites, 35/35 passing.

| # | Point | Verdict |
|---|---|---|
| SA2-1 | **Fallback vs the cache.** The older key is read with the default as its fallback, then the page key with that result as its fallback. A missing row is cached as absent, a failed read is not cached and returns the fallback. So a failed read of the page key falls back to the older key, never to a wrong value. For a database with only the older rows, a jsonb number or a missing row gives the same value as before. | ✅ Correct |
| SA2-2 | **One difference for older-only databases:** an unparseable older row (a non-numeric string, or an object) used to give `NaN`, which quietly turned that check off (`x > NaN` is always false). It now gives the default. That is safer, and it is the documented intent. | ✅ Accept |
| SA2-3 | A page-key row holding jsonb `null` reads as 0 (`Number(null)`) and wins over the older key. The PUT cannot write `null`, and no migration seeds these keys, so it cannot happen today. | Low, no action |
| SA2-4 | **Minimums for the five AgentKit limits and the three F-1 keys.** Checked against the code: `max_same_tool_repeats` 0 or 1 flags the first call as a loop (`slice(-0)` is the whole array), so 2 is right. Iterations, tokens per iteration and total tokens at 0 stop the run. `PilotConfigService` already refuses a parallel-steps value below 1. Overage at 1 gives an allowance of 0, which is fine. The window, temperature, `pilot_max_execution_time_ms` and `agentkit_timeout_ms` are right to stay at 0 (the timeout is parsed but nothing reads it). Per-intent token budgets of 0 are harmless (`get(intent) \|\| 1000`). | ✅ Correct |
| SA2-5 | **Two minimums are missing.** `orchestration_max_tokens_per_step` and `orchestration_max_tokens_per_workflow` at 0 make every budget `allocated` and `remaining` 0. Each handler then calls the model with `Math.min(context.budget.remaining, N)`, which is 0 (and `BaseHandler.callLLM` also falls through to 0), so every orchestrated step fails. Slice 1 already made the runtime honour a stored 0 here, so this is the same kind of bug as F-1. **Required:** give both a minimum of 1 in `MINIMUMS`, add them to the pinned set and to the below-minimum case in `mapping.test.ts`, and add a row for each to the §6.2 table. A small workflow budget split across many steps can still round to 0 per step; that is out of scope. | 🔄 Fix required |
| SA2-6 | **Could a save of an unrelated field be refused?** No. The page sends only `diffOrchestrationConfig(loaded, config)`, the PUT schema makes every key `.optional()`, and `changeProblem` runs only on those changes. A stored value below a new minimum is refused only when someone edits that field. | ✅ Confirmed |
| SA2-7 | **Rules.** No `console.*` in any touched file. Zod covers the PUT. No hardcoded model names. No new pattern: a spec field drives both the schema and the page check, the same way `integer` already does. | ✅ |
| SA2-8 | The new `agentkitLimits.ts` adds a consumer of `SystemConfigService`, which is `@deprecated` and queries the table directly (rule 1). That is acceptable here: it swaps one-for-one with the calls it replaces, and keeping the same cache is what makes SA2-1 hold. Move it with the other readers under F-3. | Low, add to F-3 |
| SA2-9 | **Tests.** Meaningful: they run through the real `SystemConfigService` with a mocked Supabase seam, cover page-key-wins, a kept 0, older-only, neither row and unparseable rows, and pin every page key to the admin map (a renamed key would fail). The minimum cases fail on the old `mapping.ts`. Gap, not blocking: no test for "page-key read error → older key". `runAgentKit` wiring is a direct substitution and is not tested. | ✅ Adequate |
| SA2-10 | *Optimisation suggestion:* the older key is read even when the page key exists. It is cached, so the cost is one query per key per 5 minutes. Not worth changing before F-5 drops the fallback. | Style only |

**Overall: approved with changes.** Fix SA2-5 (two minimums, test pins, §6.2 rows), then go to QA. No second SA pass is needed if the diff is limited to that.

**Dev response (2026-12-13):** SA2-5 done: checked that `Math.min(…, maxTokensPerStep)` gives a 0 budget, and `BaseHandler` then sends `max_tokens: Math.min(remaining, 4096)` = 0. Both keys are now in `MINIMUMS`, the test pins and the §6.2 table. Also added the test SA noted as missing: a failed read of the page key falls back to the older key.

### 6.5 QA report

| # | Check | Result |
|---|---|---|
| Q2-1 | Page key reaches the runtime for all five limits | ✅ Jest |
| Q2-2 | No behaviour change where only the older rows exist | ✅ Jest (fallback case) |
| Q2-3 | Missing or unparseable values give the defaults; a failed read of the page key falls back to the older key | ✅ Jest |
| Q2-4 | The save refuses each value below its minimum, accepts the minimum, and keeps 0 where 0 is a real choice | ✅ Jest (schema and page helper) |
| Q2-5 | Tests catch the bug | ✅ The 3 F-1 cases fail on the old mapping. `agentkitLimits` is new code; its "page key wins" case pins the rename |
| Q2-6 | Manual click-through | Not needed: the agent platform is parked |

### 6.6 New follow-ups

| # | Item |
|---|---|
| F-5 | Once production is confirmed to hold the `agentkit_*` rows, delete the five older `agentkit_protection` rows and drop the fallback |
| F-6 | Loop detection is silently off when `agentkit_loop_detection_window` is below `agentkit_max_same_tool_repeats`. That needs a check across the two fields |
| F-7 | `runAgentKit.ts` imports `openai` from `agentkitClient`, which no longer exports it. A pre-existing type error |

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-13 | Slice 2 | F-1 (minimums on the save) and the five AgentKit key names; F-5..F-7 added |
| 2026-12-13 | Created | Findings Z-1..Z-6, fix, tests, SA and QA notes |
