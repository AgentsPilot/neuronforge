# Requirement: Retired Claude Models — Replace Live Defaults Before Launch

> **Last Updated**: 2026-12-09

**Created by:** BA
**Date:** 2026-12-08
**Status:** Slices 1, 2, 4 merged (PR #769); slice 3 applied on staging and production, its PR (#773) awaiting merge

## Overview

Anthropic has retired several Claude models that the app still names as live defaults, fallbacks and admin picker options. The API rejects a retired id with a 404 on every account, including the new production Anthropic key, so each of those call paths fails today. This requirement makes sure that no live call path, fallback default or admin picker names a retired Claude model, and that the database rows naming one are corrected. History (pricing rows, applied migrations, past session records) is kept. It is a launch fix for the production soft launch (champions cohort, 2026-12-07/08).

Source inventory: verified on 2026-12-08 against `origin/main` 9fcc15f8, against both databases (read-only SELECTs), and against Anthropic's model-deprecations page.

## Table of Contents

0. [Status](#0-status)
1. [Model status and replacement mapping](#1-model-status-and-replacement-mapping)
2. [Code inventory](#2-code-inventory)
3. [Database](#3-database)
4. [Proposed slices](#4-proposed-slices)
5. [Acceptance criteria](#5-acceptance-criteria)
6. [Open questions](#6-open-questions)
7. [Out of scope / follow-ups](#7-out-of-scope--follow-ups)
8. [SA Review](#sa-review)
9. [Change History](#change-history)

---

## 0. Status

| Slice | Scope | Stage |
|---|---|---|
| 1 | Runtime call paths, fallback defaults, `ANTHROPIC_MODELS` catalogue (launch blocker) | ✅ Merged (PR #769, 2026-12-08) |
| 2 | Admin/test picker options and static UI labels | ✅ Merged (PR #769), including S2-7: QA Bug 1, the agent-generation-config picker offering retired ids in production |
| 3 | DB rows migration package (staging, then production) | ✅ Applied on staging and production on 2026-12-09; checker 8 rows, C1–C5 `ok` on both. PR #773 awaiting merge. Renumbered to **20261151** (main took 20261145–20261150). Environment changes written by DO and approved by SA (R-7, ENV-1..ENV-8); pre-check and 2b checker re-run on both environments on 2026-12-08: as expected. PR open; Barak pastes the migration on staging, then production, **before** the PR merges (timing case 1) |
| 4 | Pino logging conversion of every file this fix touches | ✅ Merged (PR #769) |
| — | Claude Opus 4.5 in scope (scope widening) | ✅ Barak 2026-12-08: replace it now (slice 1) |

---

## 1. Model status and replacement mapping

| Model | Status | Retired / retires |
|---|---|---|
| `claude-3-*` (all), claude-2.x, instant | Retired | by 2026-04-20 |
| `claude-sonnet-4-20250514`, `claude-opus-4-20250514` | Retired | 2026-06-15 |
| `claude-opus-4-1-20250805` | Retired | 2026-08-05 |
| `claude-sonnet-4-5-20250929` (and `claude-sonnet-4-5`) | Retired | 2026-11-30 |
| `claude-opus-4-5-20251101` | **Deprecated** | **2027-01-22** (46 days after launch) |
| `claude-opus-4-6`, `claude-sonnet-4-6` | Active | not before Feb 2027 |
| `claude-haiku-4-5-20251001` | Active | "not sooner than 2026-10-15" — date passed; can be deprecated with 60 days' notice |

**BA proposal — replacement mapping (SA rules on it):**

| Retired family | Replacement |
|---|---|
| any Haiku 3 / 3.5 | `claude-haiku-4-5-20251001` (the id already keyed in `pricing.ts` / `context-limits.ts`) |
| any Sonnet 3.x / 4 / 4.5 | `claude-sonnet-4-6` |
| any Opus 3 / 4 / 4.1 / 4.5 | `claude-opus-4-6` (already the DB's `agent_generation` model in both environments) |

**Why not 5.x:** `lib/ai/providers/anthropicProvider.ts:166` always sends `temperature` (default 0.1). Claude 4.7 and later (Opus 4.7/4.8/5/5.5, Sonnet 5/5.5, Haiku 5.5) reject a non-default `temperature` with a 400. The 4.6 generation plus Haiku 4.5 are the only drop-in replacements without changing the provider. The SDK is `@anthropic-ai/sdk ^0.68`.

**Opus 4.5 (scope widening — needs Barak's yes):** `claude-opus-4-5-20251101` was not on the original retired list. It is deprecated and stops working on 2027-01-22. BA proposes including it now (`ANTHROPIC_MODELS.CLAUDE_45_OPUS`, `SemanticPlanGenerator.ts:755`) so the same failure does not recur 46 days after launch.

---

## 2. Code inventory

### Group 1 — live call path or fallback default (must change)

**1a. Real calls that name a retired model today (fail now)**

| Where | Model | Path |
|---|---|---|
| `lib/ai/providers/anthropicProvider.ts:80` `defaultModel = CLAUDE_45_SONNET` | sonnet-4-5 | used by `lib/agent-creation/thread-provider-config.ts:39` when a thread picks anthropic without a model |
| `ANTHROPIC_MODELS.CLAUDE_4_SONNET` callers | sonnet-4-20250514 | `app/api/analyze-prompt-clarity/route.ts:411`, `app/api/enhance-prompt/route.ts:251`, `app/api/generate-clarification-questions/route.ts:196`, `lib/agentkit/v4/core/step-plan-extractor.ts:105`, `lib/pilot/insight/BusinessInsightGenerator.ts:574` |
| `lib/pilot/shadow/ConstrainedSemanticValidator.ts:185` | sonnet-4-5 | calibration semantic validation |
| `lib/calibration/calibrationResultEmail.ts:14` `SUMMARY_MODEL` | sonnet-4-5 | calibration result email |
| `lib/orchestration/IntentClassifier.ts:714` | claude-3-sonnet | enhanced intent classification |
| `lib/agentkit/runAgentKit.ts:244, 254` | claude-3-haiku / 3-5-sonnet | AgentKit agent-level tier routing (fast / powerful) |

**1b. Fallback defaults (used when a DB row is missing or unreadable, or written on admin save)**

| Where | Model | Note |
|---|---|---|
| `lib/orchestration/RoutingService.ts:829–845, 882–884` | 3-haiku, 3-5-sonnet | DB has `orchestration_routing_*` = openai in both environments — fallback only |
| `lib/services/AISConfigService.ts:736, 750` | 3-5-haiku | `getModelRoutingConfig` has no callers — dormant |
| `lib/agentkit/v6/intent/generate-intent.ts:21, 44` | sonnet-4-5 | DB `agent_generation_ai_model` = `claude-opus-4-6` in both environments — fallback only |
| `lib/agentkit/v6/semantic-plan/SemanticPlanGenerator.ts:755` | opus-4-5 (deprecated) | when `config.model_name` unset and provider is anthropic |
| `app/api/admin/ais-config/route.ts:399, 426` | 3-5-haiku | `pilot_routing_tier2_model` is absent from `ais_system_config`, so the admin AIS page shows this default and a save writes it |
| `app/api/admin/orchestration-config/route.ts:76, 78` | 3-haiku, 3-5-sonnet | GET defaults; DB rows exist |
| `app/admin/orchestration-config/page.tsx:280, 282` | 3-haiku, 3-5-sonnet | initial UI state before load |
| `app/test-plugins-v2/page.tsx:1467` | sonnet-4-20250514 | default for the v5 test wrapper (admin-only test page) |
| `lib/agents/AgentExecutor.ts:132` | claude-3-sonnet | raw fetch to the Anthropic API; class has no runtime importer (type-only imports) — effectively dead (see Q3) |
| `app/api/generate-agent-v3/route.ts:243`, `app/api/generate-agent-v4/route.ts:365` | sonnet-4-20250514 | analytics **label** for a call made via `CLAUDE_4_SONNET` — must move with it |

### Group 2 — picker options / catalogue (replace or remove)

| Where | What |
|---|---|
| `lib/ai/providers/anthropicProvider.ts:17–38` | `ANTHROPIC_MODELS` — retired constants + Opus 4.5; no 4.6 constants exist yet |
| `app/admin/orchestration-config/page.tsx:221–225` (+ cost-tip copy `:705`) | model picker options |
| `app/admin/memory-config/page.tsx:611–613, 1121` | model picker options |
| `app/admin/helpbot-config/page.tsx:70–71` | model picker options |
| `app/test-plugins-v2/page.tsx:72–88` (+ comment `:689`) | test page model list |
| `app/admin/system-flow/page.tsx:88, 219, 443, 600, 713` | static diagram labels |

### Group 3 — history (keep, no change)

| Where | Why kept |
|---|---|
| `lib/ai/pricing.ts`, `lib/utils/usageTracker.ts`, `lib/ai/context-limits.ts` entries | price and limit lookups for historical rows (see Q4) |
| `supabase/SQL Scripts/*`, `supabase/migrations/*` | applied history |
| `lib/ai/pricing-research/**` tests + fixtures; other `__tests__` fixtures; `scripts/__tests__/check-bos-llm-literals.test.ts` | test data |
| `archive/**`, `components/orchestration-NOT-USED/**` | dead code |
| `scripts/*.ts` dev scripts (`test-*`, `analyze-*`, `initialize-*`) | developer tooling, not deployed |
| comments: `app/api/test/generate-agent-v5-test-wrapper/route.ts:59`, `app/api/v6/generate-semantic-grounded/route.ts:292` | comments only |

---

## 3. Database

Read-only SELECTs were run on **the staging project** and **the production project**; results are identical in both.

| Table / row | Value | Read by | Proposal |
|---|---|---|---|
| `model_routing_config`, tier `medium` | anthropic / `claude-3-5-haiku-20241022` | `AISConfigService.getModelRoutingConfig` — no callers; **dormant** | correct to `claude-haiku-4-5-20251001` |
| `system_settings_config` `orchestrator_fallback_model` | `"claude-sonnet-4"` | no app code (only `scripts/initialize-orchestrator-config.ts`, `scripts/test-orchestrator-config.ts`); **dormant** | correct to `claude-sonnet-4-6` |
| `ais_system_config` `pilot_routing_tier2_model` | **absent** (tier 1–3 keys all absent) | admin AIS route falls back to code default; a save writes it | no row write needed once slice 1 fixes the code default; checker confirms absent or active |
| `agent_prompt_workflow_generation_sessions.reviewer_ai_model` | staging: 9× sonnet-4-20250514, 1× sonnet-4-5; production: 0 | session history | keep |
| `ai_model_pricing` | retired-model price rows | pricing history | keep |
| `agent_prompt_threads.ai_model`, `user_preferences.default_model`, `agents.agent_config` / `pilot_steps`, `agent_intensity_metrics`, `memory_config`, `pricing_config`, `reward_settings` | 0 hits | — | none |

**Why correct dormant rows:** no app code reads them today, but a future reader (or a revived script) would pick up a retired id and fail. Correcting two rows is cheaper than finding that later.

**Package rules:** DB writes are pasted by Barak only. The package has four parts: (1) a read-only pre-check that prints the current values; (2) the migration (two `UPDATE`s scoped by key/tier); (3) a checker that **can fail** — it returns a failing row if any of the two rows still names a retired id, or if `pilot_routing_tier2_model` exists with a retired id; (4) a rollback restoring the exact pre-check values. Applied to the staging project first, then the production project.

---

## 4. Proposed slices

| # | Slice | Scope | Size |
|---|---|---|---|
| 1 | **Runtime call paths and fallback defaults** — launch blocker | Every group-1 row (1a + 1b), including the analytics labels that move with `CLAUDE_4_SONNET`; add 4.6 constants to `ANTHROPIC_MODELS` and resolve the retired ones per Q2; Opus 4.5 rows if Barak says yes. Form (config vs constants) per Q1; `AgentExecutor.ts` per Q3 | 🟢 |
| 2 | **Admin/test pickers and static labels** | Every group-2 row except the catalogue (done in slice 1): replace retired options with the mapped active ids, update cost-tip copy and system-flow labels | 🟢 |
| 3 | **DB rows migration package** | §3 package — pre-check, migration, checker, rollback; staging then production, pasted by Barak | 🟢 |

Each slice is its own PR. Slice 1 ships first; slices 2 and 3 are independent of each other.

---

## 5. Acceptance criteria

**Slice 1**
- [ ] A grep of app code (`app/`, `lib/`, `components/`, `hooks/`), excluding group-3 paths and tests, for `claude-3-|claude-sonnet-4-20250514|claude-opus-4-20250514|claude-opus-4-1-|claude-sonnet-4-5|claude-sonnet-4"` returns only group-2 hits (slice 2 pending) and no group-1 hit
- [ ] Same grep for `claude-opus-4-5` returns no hit — only if Barak approves the Opus 4.5 widening
- [ ] No group-1 file references a retired `ANTHROPIC_MODELS` constant (`CLAUDE_3_*`, `CLAUDE_35_*`, `CLAUDE_37_*`, `CLAUDE_4_*`, `CLAUDE_41_*`, `CLAUDE_45_SONNET`)
- [ ] `AnthropicProvider.defaultModel` is an active model per §1
- [ ] Typecheck clean on every touched file; `npm run build` succeeds
- [ ] One live Anthropic call through the provider default (staging) returns 200, not 404

**Slice 2**
- [ ] The slice-1 grep, now over all app code minus group-3 paths and tests, returns zero hits
- [ ] Each admin picker lists only active models; the system-flow page shows no retired name

**Slice 3**
- [ ] Pre-check output recorded for each environment before the write
- [ ] Checker returns zero failing rows on the staging project, then on the production project
- [ ] Rollback script reviewed and stored with the package
- [ ] History rows (`reviewer_ai_model`, `ai_model_pricing`) unchanged

---

## 6. Open questions

- [ ] **Q1** (raised by: BA | status: open, for SA) — CLAUDE.md rule 5 (no hardcoded model names): move these defaults to config/feature flags now, or swap the literals for named constants for this launch fix and file a follow-up for config?
- [ ] **Q2** (raised by: BA | status: open, for SA) — remove the retired `ANTHROPIC_MODELS` constants entirely, so the compiler finds every leftover caller, or keep them (e.g. marked retired)?
- [ ] **Q3** (raised by: BA | status: open, for SA) — `lib/agents/AgentExecutor.ts:132` makes a raw fetch to the Anthropic API but has no runtime importer: change it in slice 1, or leave it as dead code with a removal follow-up?
- [ ] **Q4** (raised by: BA | status: open, for SA) — keep or drop retired entries in `pricing.ts`, `usageTracker.ts`, `context-limits.ts`? The inventory proposes keeping them as history.
- [ ] **Q5** (raised by: BA | status: pending user input) — include Claude Opus 4.5 (retires 2027-01-22) in this scope? BA proposes yes. Needs Barak's yes (scope widening).
- [ ] **Q6** (raised by: BA | status: open, for SA) — the replacement mapping in §1 is a BA proposal; SA to confirm or amend.

---

## 7. Out of scope / follow-ups

- Moving to Claude 4.7+ / 5.x — needs the Anthropic provider to stop always sending `temperature`; the SDK (`^0.68`) is also old. Separate change.
- Haiku 4.5 has no firm retirement date (can be deprecated with 60 days' notice) — watch the deprecations page; the follow-up above removes the dependency.
- Config-driven model defaults, if Q1 chooses constants for now.
- Removing `lib/agents/AgentExecutor.ts`, if Q3 chooses to leave it.
- Dev scripts under `scripts/` that name retired ids — not deployed; update only when next touched.

## Notes on Integration Points

Anthropic provider (`lib/ai/providers/anthropicProvider.ts`) and every caller in §2; orchestration routing (`RoutingService`, admin orchestration config); AIS config (`AISConfigService`, admin AIS route); V6 intent and semantic-plan generation; calibration; AgentKit tier routing; Business insight generator. DB tables: `model_routing_config`, `system_settings_config`, `ais_system_config`.

---

## SA Review

**Reviewed by SA — 2026-12-08**
**Status:** ✅ Approved with conditions. Inventory corrections A-1 to A-4 belong to slice 1. Conditions C-1 to C-4 must hold before SA approves the workplan.

### Rulings on §6

| Q | Ruling |
|---|---|
| **Q1** — rule 5 | **Named constants now, config later.** Each group-1 literal becomes a reference to an `ANTHROPIC_MODELS` constant. The catalogue already exists and the group-1 callers already import it, so this is not a new pattern (rule 7 is met by this review). The repo already uses a literal fallback when it reads a DB setting (`SystemConfigRepository` `getString('agent_execution_ai_processing_model', 'claude-sonnet-4-6')`). Moving every default into `system_settings_config` now would mean new keys, a migration and admin UI on launch day, which is too much for this fix. **Exception:** `'use client'` pages must **not** import `lib/ai/providers/anthropicProvider.ts`, because that pulls the Anthropic SDK and the server-side analytics code into the browser bundle. They swap their literal ids in place (C-4). Config-driven defaults are FU-1. |
| **Q2** — retired constants | **Remove them.** Delete `CLAUDE_3_*`, `CLAUDE_35_*`, `CLAUDE_37_SONNET`, `CLAUDE_4_*`, `CLAUDE_41_OPUS` and `CLAUDE_45_SONNET` (and `CLAUDE_45_OPUS` if Q5 is yes). Add `CLAUDE_46_SONNET` (`claude-sonnet-4-6`) and `CLAUDE_46_OPUS` (`claude-opus-4-6`), and keep `CLAUDE_45_HAIKU`. **Limit:** a type error does not fail `next build` (`next.config.js` ignores them) and the repo already carries thousands of them, so removal only finds leftover callers if someone reads the output. Dev runs a full-repo `tsc --noEmit`, filters it for `ANTHROPIC_MODELS` (TS2339), records zero hits in the workplan, and confirms tsc did not die from running out of memory. **Test mocks:** four `jest.mock('@/lib/ai/providers/anthropicProvider', …)` factories hard-code `ANTHROPIC_MODELS: { CLAUDE_4_SONNET: 'claude-sonnet-test' }`: `app/api/analyze-prompt-clarity/__tests__/auth.test.ts`, `app/api/enhance-prompt/__tests__/auth.test.ts`, `app/api/generate-clarification-questions/__tests__/auth.test.ts` and `app/api/plugins/__tests__/no-secret-egress.test.ts`. The factories are untyped, so tsc and Jest stay green while the route quietly reads `undefined`. Rename the key in all four to the new constant. No other test pins a group-1 default. The retired ids under `app/admin/system-config/__tests__`, `supabase/migrations/__tests__` and `tests/helpers/bos-llm-literal-rules.ts` are price and fixture data, so they stay. |
| **Q3** — `AgentExecutor.ts` | **Leave it.** Nothing imports it at runtime; the only imports are of the `ExecutionContext` type, in the two `enrichClaudeContext.ts` files. Editing it would pull its `console.*` calls into scope for no runtime benefit. It moves from group 1b to group 3 (A-4). Deleting it is FU-2. |
| **Q4** — history entries | **Keep** the retired entries in `pricing.ts` and `context-limits.ts`: cost lookups for historical rows and the admin price tooling read them, and removing them fixes nothing live. **Do not touch `lib/utils/usageTracker.ts`**: nothing imports it anywhere. Deleting it is FU-3. |
| **Q6** — mapping | **Confirmed.** `claude-sonnet-4-6`, `claude-opus-4-6` and `claude-haiku-4-5-20251001` are all keys in `lib/ai/pricing.ts` and in both tables in `lib/ai/context-limits.ts` (context window, and max output 64,000 / 128,000 / 64,000), so cost and max-output lookups resolve. **SDK guard:** `@anthropic-ai/sdk` 0.68 refuses, in the client before any request is sent, a non-streaming `messages.create` whose `max_tokens` is above 21,333 ("Streaming is required…"). The guard applies because `AnthropicProvider` builds the client without a `timeout`. Per caller: `generate-intent.ts:54` caps at 16,000, so the new sonnet-4-6 fallback is safe. `StepExecutor.ts:2199–2202` also caps at 16,000, so the RoutingService fallbacks are safe. Every `SemanticPlanGenerator` route passes `max_tokens: 6000`, and its Anthropic branch defaults to 16,384, so it is safe. Every other slice-1 site passes a fixed 150–4,000. **Not safe:** `app/api/agent-creation/process-message/route.ts:672, 819` passes `getMaxOutputTokens(aiModel)` uncapped (see C-2), and so does `lib/agentkit/v4/v5-generator.ts:480` (admin test wrapper only; FU-4). **Cost note:** Haiku 3 to Haiku 4.5 is about 4× per token. That affects only fallback paths and the `runAgentKit` fast tier when agent-level routing is on, and is accepted. |
| **Slices** | **Slices 1 and 2 ship as one PR in two commits.** They share the mapping and the grep, and they touch the same files (`app/admin/orchestration-config/page.tsx` and `app/test-plugins-v2/page.tsx` are in both). Slice 2 is not cosmetic: a picker that still offers a retired id lets an admin save a model that returns 404 into live config. One PR also adds to the PR count once instead of twice. The slice numbers stay in §0 for tracking, and the PR's acceptance test is slice 2's zero-hit grep (as amended by C-3). |
| **Slice 3** | **In scope, as a separate migration package.** *Timing test* (`supabase-ops` §4): no deployed code reads either row, so the deployed code keeps working against the new values (test 1). Apply before the merge of the PR that carries the migration, after SA's review of the SQL and Barak's approval of the diff: staging first, then production. Nothing in slices 1–2 depends on it. Run it **after** the slice 1+2 PR merges so DB steps do not delay the launch blocker. **Rollback** is a known undo: restore the literal values from the pre-check. **Process** (`supabase-ops` §4): DO or the main session runs the pre-check and the checker through `execute_sql`. Barak pastes only the migration (and the rollback, if needed). Run the checker against the pre-apply state first and confirm it reports `FAIL` (step 2b). Dev confirms the column types with `business-os-schema-check` before writing the `UPDATE`s: `orchestrator_fallback_model` reads back as `"claude-sonnet-4"` with quotes, which suggests a jsonb column that needs a jsonb literal. DO adds the `## Environment changes` section to the workplan per `env-change-protocol`, and SA reviews it with the workplan. |
| **Rule 8** — V6 / pilot | **A one-line swap is enough.** The hits in `lib/agentkit/v6/` and `lib/pilot/` replace a model id in a fallback or default. None touches phase logic, adds plugin-specific rules or edits a prompt. V6 Work Protocol: Dev reads `V6_DOCS_INDEX.md`. SA checked `V6_OPEN_ITEMS.md` and no open item tracks these models, so no WP entry or Design Principles edit is needed. `SemanticPlanGenerator.ts:755` and `ProviderFallback.ts:81` are reached only through the deprecated Pipeline B routes, which are due for deletion: swap the id and change nothing else. Update the comments that go stale (`generate-intent.ts:21`, `SemanticPlanGenerator.ts:753–754`). |
| **Q5** — Opus 4.5 | **Barak decides.** SA recommends **yes**. The only users of `CLAUDE_45_OPUS` are the catalogue and one call site behind a deprecated route, so including it costs about two lines and removes a known failure date (2027-01-22). |

### Inventory corrections (slice 1, same mapping)

These sites name retired model families or invalid ids. The inventory missed them, so adding them corrects the inventory and does not widen scope.

| # | Where | Finding | Change |
|---|---|---|---|
| A-1 | `lib/agentkit/stage1-workflow-designer.ts:167`, `lib/agentkit/self-healing-repair.ts:78`, `lib/agentkit/v6/translation/NaturalLanguageCorrectionHandler.ts:165` | Read `ANTHROPIC_MODELS.SONNET_4`, a key that **does not exist**, so `model` is `undefined` and the call fails today. The TS2339 error is hidden because `next.config.js` ignores type errors. | `CLAUDE_46_SONNET` |
| A-1 | `lib/orchestration/CompressionService.ts:239, 271` | `ANTHROPIC_MODELS.HAIKU_35`: same problem, a key that does not exist | `CLAUDE_45_HAIKU` |
| A-1 | `lib/agentkit/v6/semantic-plan/SemanticSkeletonGenerator.ts:41` | `ANTHROPIC_MODELS.SONNET_4_5`: same problem | `CLAUDE_46_SONNET` |
| A-2 | `lib/agentkit/v6/utils/ProviderFallback.ts:81` | Returns `'claude-opus-4.5'`, which is not a valid id (dot instead of dash). It is the Pipeline B fallback default and fails today. | `claude-opus-4-6`, whatever Q5 decides |
| A-3 | `app/api/generate-agent-v3/route.ts:273` | `claude-haiku-3-20240307` is an analytics label for stage 2, which makes no LLM call | Leave as is (group 3). The stage-1 label at `:243` moves to sonnet-4-6, because stage 1 now calls it (A-1). |
| A-4 | `lib/agents/AgentExecutor.ts:132` | Dead code (Q3) | Move from group 1b to group 3 |

Slice 2 also covers the help text that names retired models: `app/admin/orchestration-config/page.tsx:705, 721, 736, 751, 1004` and `app/admin/memory-config/page.tsx:621`. The grep already catches these lines.

### Conditions

| # | Condition |
|---|---|
| **C-1** | **Logging rule.** The files this PR touches hold about 380 `console.*` calls. The largest are `runAgentKit.ts` 75, `app/api/admin/ais-config/route.ts` 75, `analyze-prompt-clarity/route.ts` 51 and `AISConfigService.ts` 35. Per CLAUDE.md § Logging, Dev lists each file and its count in the workplan and proposes converting it. Converting about 380 calls inside a launch fix would make the diff and the review many times larger. **SA recommends Barak explicitly declines the conversion for this cycle and it is filed as a follow-up (FU-6).** Without his explicit "no", any touched file left unconverted is a Fix Required at code review. TL should ask him now, together with Q5. |
| **C-2** | **Slice-1 live-call criterion.** "One live Anthropic call through the provider default returns 200" cannot pass through the real consumer. The only reader of `defaultModel` is the thread path (`process-message`), which sends 64,000 as non-streaming `max_tokens`, and the SDK refuses that. This is not a regression, since sonnet-4-5 was also 64,000. **Reword the criterion:** on staging, each of the three replacement ids returns 200 through `AnthropicProvider.chatCompletion` with a small `max_tokens`. The probe must be able to fail: a retired id would return 404. **Before launch,** TL or DO confirms that the production value of `agent_creation_ai_provider` is not `anthropic`. If it is, the thread path is a separate launch blocker: it needs a cap like `generate-intent`'s and comes back to SA. Capping elsewhere is FU-4. |
| **C-3** | **Grep criterion (§5).** Add `claude-opus-4\.5` and the names `ANTHROPIC_MODELS.SONNET_4`, `.SONNET_4_5` and `.HAIKU_35` to the patterns. Add the full-repo tsc filter from Q2 (zero `ANTHROPIC_MODELS` errors) and the four renamed test mocks. |
| **C-4** | No `'use client'` file imports `anthropicProvider.ts` (Q1). |

### Follow-ups to file

| # | Follow-up |
|---|---|
| FU-1 | Config-driven model defaults (CLAUDE.md rule 5) |
| FU-2 | Delete `lib/agents/AgentExecutor.ts` (move the `ExecutionContext` type out first) |
| FU-3 | Delete `lib/utils/usageTracker.ts` (nothing imports it) |
| FU-4 | Cap `max_tokens` on non-streaming Anthropic paths: `process-message` (`:672`, `:819`), `v5-generator.ts:480` and `IRFormalizer` (when given an Anthropic model) |
| FU-5 | Move to 4.7+ / 5.x (already listed in §7) |
| FU-6 | Convert the touched files to Pino, if Barak defers C-1 |

### Approval

[x] Requirement approved with A-1 to A-4 and C-1 to C-4. Dev may write the workplan: one PR for slices 1 and 2, with slice 3 as a separate migration package.

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-08 | Created | BA draft from the verified retired-models inventory; slices 1–3 proposed, awaiting SA; Opus 4.5 awaiting Barak |
| 2026-12-08 | SA reviewed | Approved with conditions. Q1: named constants now, config as a follow-up. Q2: remove the retired constants and rename four test mocks. Q3, Q4: leave. Q6: mapping confirmed. Slices 1 and 2 merged into one PR; slice 3 kept, applied after that PR. Inventory corrections A-1 to A-4 (six call sites using missing constants, one invalid id). Conditions C-1 to C-4 (logging decision, reworded live-call criterion, wider grep, no client import). Q5 still with Barak; SA recommends yes |
| 2026-12-08 | Status updated (TL) | Barak: Opus 4.5 in scope (Q5 yes) and console→Pino in this fix as slice 4. Slices 1, 2, 4 implemented, SA code-reviewed and QA passed; QA Bug 1 (agent-generation-config model selects offered retired ids, live in production) fixed as S2-7. Slice 3 package pre-checked and checker proven to fail on both environments; not applied |
| 2026-12-08 | Slices 1, 2, 4 merged; slice 3 renumbered (TL) | PR #769 merged slices 1, 2 and 4. Slice 3 moved to migration 20261151; DO wrote and SA approved its Environment changes (R-7); the read-only pre-check and checker were re-run on both environments. Slice-3 PR opened |
| 2026-12-09 | Slice 3 applied (TL) | Barak pasted migration 20261151 on staging, then on production. On both, the checker read 8 rows with C1–C5 `ok` and the history rows unchanged. Evidence is in the workplan, Environment changes steps 1 and 2. PR #773 awaits merge |
