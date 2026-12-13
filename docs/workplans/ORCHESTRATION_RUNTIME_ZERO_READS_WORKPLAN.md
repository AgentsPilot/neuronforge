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
| F-1 | The admin PUT accepts values the runtime cannot use well: `pilot_max_parallel_steps` 0 (runtime keeps the default), `agentkit_max_iterations` 0 (every AgentKit run stops before any work), `orchestration_budget_overage_threshold` below 1 (negative overage allowance). The runtime honours the last two because that is what the page shows; the PUT should refuse them (SA-5) |
| F-2 | Key-name mismatches: the page writes `agentkit_loop_detection_window` etc., but `runAgentKit.ts` reads `loop_detection_window`, `max_same_tool_repeats`, `max_tokens_per_iteration`, `max_total_execution_tokens`, `max_tool_response_chars`; `CompressionService` reads `orchestration_compression_*_${intent}`. Those page settings have no effect on agents. `pilot_max_steps`, `pilot_default_retry_count`, `pilot_circuit_breaker_threshold`, `pilot_retention_days` are read by nothing |
| F-3 | These readers call `createClient`/`supabase.from('system_settings_config')` directly (rule 1) |
| F-4 | Runtime defaults differ from the page's display defaults for missing rows (e.g. `maxTokensPerStep` 4000 vs 10000, intent `extract` 800 vs 1000) |

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-13 | Created | Findings Z-1..Z-6, fix, tests, SA and QA notes |
