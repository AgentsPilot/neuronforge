# Workplan: Retired Claude Models — Replace Live Defaults Before Launch

> **Last Updated**: 2026-12-08

**Developer:** Dev
**Requirement:** [RETIRED_CLAUDE_MODELS_REQUIREMENT.md](/docs/requirements/RETIRED_CLAUDE_MODELS_REQUIREMENT.md) (SA-approved with conditions, 2026-12-08)
**Date:** 2026-12-08
**Branch:** `fix/retired-claude-model-defaults` (renamed per SA R-6)
**Line references:** measured at `origin/main` 9fcc15f8 (the worktree HEAD)
**Status:** Code Complete (slices 1+2 and slice-3 files written; Q5 rows applied but separable, see [Commit Info](#commit-info); slice 4 (C-1 console→Pino) code complete; QA Bug 1 fixed as S2-7 + task 5.7, SA code-approved (task 5.8))

## Overview

Anthropic has retired several Claude models that the app still names as live call targets, fallback defaults and admin picker options; every call naming one returns 404. This workplan implements the SA-approved requirement in two packages: **one PR** carrying slice 1 (runtime call paths, fallback defaults, the `ANTHROPIC_MODELS` catalogue) and slice 2 (admin/test pickers and static labels) as **two commits**, then a **separate migration package** (slice 3) that corrects two dormant database rows. The mapping is SA-confirmed (Q6): Haiku → `claude-haiku-4-5-20251001`, Sonnet → `claude-sonnet-4-6`, Opus → `claude-opus-4-6`. Server code references `ANTHROPIC_MODELS` constants (Q1); `'use client'` pages swap literal ids in place (C-4). Claude Opus 4.5 work is isolated in rows marked **Q5-dependent** so it can be dropped if Barak says no.

## Table of Contents

1. [Analysis Summary](#analysis-summary)
2. [Implementation Approach](#implementation-approach)
3. [Slice 1 — runtime call paths, fallbacks, catalogue (commit 1)](#slice-1--runtime-call-paths-fallbacks-catalogue-commit-1)
4. [Slice 2 — pickers and static labels (commit 2)](#slice-2--pickers-and-static-labels-commit-2)
5. [Q5-dependent rows (Claude Opus 4.5)](#q5-dependent-rows-claude-opus-45)
6. [C-1 Logging — console.* counts (slice 4)](#c-1-logging--console-counts-slice-4)
7. [C-2 Live-call criterion and the thread-path check](#c-2-live-call-criterion-and-the-thread-path-check)
8. [Verification plan (slices 1+2)](#verification-plan-slices-12)
9. [Slice 3 — DB rows migration package](#slice-3--db-rows-migration-package)
10. [Dev findings for SA / TL](#dev-findings-for-sa--tl)
11. [Files to Create / Modify](#files-to-create--modify)
12. [Task List](#task-list)
13. [Environment changes](#environment-changes)
14. [SA Review Notes](#sa-review-notes) — [SA Workplan Review](#sa-workplan-review)
15. [QA Testing Report](#qa-testing-report)
16. [Commit Info](#commit-info)
17. [SA Code Review — slices 1–3](#sa-code-review--slices-13)
18. [SA Code Review — slice 4](#sa-code-review--slice-4)
19. [SA Code Review — S2-7 and 5.7](#sa-code-review--s2-7-and-57)
20. [SA Review — Environment changes (R-7)](#sa-review--environment-changes-r-7)
21. [Change History](#change-history)

---

## Analysis Summary

| Area | Touched |
|---|---|
| AI provider catalogue | `lib/ai/providers/anthropicProvider.ts` — `ANTHROPIC_MODELS`, `AnthropicProvider.defaultModel` |
| Live call sites (group 1a + A-1) | prompt-clarity / enhance / clarification routes, v4 step-plan extractor, business insight generator, calibration validator + email, intent classifier, AgentKit tier routing, v3 stage-1 designer, self-healing repair, V6 NL correction handler, V6 skeleton generator, compression service |
| Fallback defaults (group 1b + A-2) | `RoutingService`, `AISConfigService`, V6 `generate-intent`, V6 `ProviderFallback`, admin AIS and orchestration routes, orchestration-config page initial state, test-plugins-v2 v5-wrapper default, v3/v4 analytics labels |
| Pickers / labels (group 2) | orchestration-config, memory-config, helpbot-config, test-plugins-v2, system-flow (all `'use client'`) |
| Tests | four `jest.mock('@/lib/ai/providers/anthropicProvider', …)` factories |
| DB (slice 3) | `model_routing_config` (tier `medium`), `system_settings_config` (`orchestrator_fallback_model`); `ais_system_config` read-only check |
| Not touched (SA rulings) | `lib/ai/pricing.ts`, `lib/ai/context-limits.ts` (Q4 keep), `lib/utils/usageTracker.ts` (Q4, FU-3), `lib/agents/AgentExecutor.ts` (Q3/A-4, FU-2), dev scripts, applied migrations |

**V6 / pilot (CLAUDE.md rule 8):** the hits in `lib/agentkit/v6/` and `lib/pilot/` are model-id swaps in a default or fallback — no phase logic, no prompt, no plugin-specific rule. **Phase named per the Dev role:** none of the four V6 phases is changed. `generate-intent.ts` is the IntentContract-generation phase's LLM fallback model; `SemanticPlanGenerator.ts`, `SemanticSkeletonGenerator.ts` and `ProviderFallback.ts` are on the deprecated Pipeline B routes (SA: swap the id, change nothing else); `NaturalLanguageCorrectionHandler.ts` is a translation helper; `lib/pilot/shadow/ConstrainedSemanticValidator.ts` and `lib/pilot/insight/BusinessInsightGenerator.ts` are calibration / insight helpers outside the compiler. Dev read `V6_DOCS_INDEX.md` and the `v6-pipeline` skill §4; SA confirmed no `V6_OPEN_ITEMS.md` entry tracks these models, so no WP entry is written.

**Entitlements / BOS LLM standards:** no touched file imports `lib/business-os/entitlements/` or `lib/business-os/llm/callCatalog.ts`, so neither skill's gate applies. `npm run check:bos-llm-literals` is still run as a guard (its scope is "files that import the call catalog"; none of ours do).

---

## Implementation Approach

1. **Catalogue first (Q2).** Add `CLAUDE_46_OPUS` / `CLAUDE_46_SONNET`, remove every retired constant, keep `CLAUDE_45_HAIKU`. After this edit every leftover caller is a TS2339 in the full-repo `tsc` run — that run is the guard (`next build` ignores type errors).
2. **Server sites reference constants (Q1).** Files that do not yet import the catalogue gain `import { ANTHROPIC_MODELS } from '@/lib/ai/providers/anthropicProvider';`. Each such file was checked for client reachability: no `'use client'` file imports any of them directly or one hop up (`lib/orchestration/index.ts`, `OrchestrationService`, `StepExecutor`, `ais-helpers`, `AgentIntensityService`, `updateAgentIntensity`, `lib/agentkit/v6/intent/index.ts`). No import cycle: `anthropicProvider.ts` depends only on `baseProvider`, `pricing`, `context-limits`, `aiAnalytics`, `usageScope` and repositories, none of which import a touched module.
3. **Client pages swap literals (C-4).** `orchestration-config`, `memory-config`, `helpbot-config`, `system-flow` have `'use client'` on line 1; `test-plugins-v2` has it on line 2 after a filename comment (a comment may precede the directive, so it is still a client module). None of them imports the provider, and none will.
4. **Comments that go stale are updated in the same edit** (SA rule 8 note: `generate-intent.ts:21`, `SemanticPlanGenerator.ts:753–754`; plus the inline ones listed per row). Historical-narrative comments are **not** rewritten — see [F-4](#f-4-two-historical-comments-will-trip-the-zero-hit-grep).
5. **Two commits, one PR, overlapping files.** `orchestration-config/page.tsx` and `test-plugins-v2/page.tsx` carry hunks of both slices. Interactive staging (`git add -p`) is not available to RM in this environment, so Dev implements slice 1 first and saves `git diff` of the slice-1 state as a patch in the scratchpad before starting slice 2. At commit time (after review and the user's diff approval) RM runs `git apply --cached <slice-1 patch>` → commit 1 → stage the rest → commit 2. Dev does not commit.

---

## Slice 1 — runtime call paths, fallbacks, catalogue (commit 1)

Notation: `AM` = `ANTHROPIC_MODELS`. "Import" means add `import { ANTHROPIC_MODELS } from '@/lib/ai/providers/anthropicProvider';` alongside the file's existing imports.

| # | File | Line(s) | Before → After |
|---|---|---|---|
| S1-1 | `lib/ai/providers/anthropicProvider.ts` | 15–39 | Catalogue becomes: `CLAUDE_46_OPUS: 'claude-opus-4-6'`, `CLAUDE_46_SONNET: 'claude-sonnet-4-6'`, `CLAUDE_45_OPUS: 'claude-opus-4-5-20251101'` (kept until the Q5 row says otherwise, comment "Deprecated — retires 2027-01-22"), `CLAUDE_45_HAIKU: 'claude-haiku-4-5-20251001'`. **Removed:** `CLAUDE_45_SONNET`, `CLAUDE_41_OPUS`, `CLAUDE_4_OPUS`, `CLAUDE_4_SONNET`, `CLAUDE_37_SONNET`, `CLAUDE_35_SONNET`, `CLAUDE_35_HAIKU`, `CLAUDE_3_OPUS`, `CLAUDE_3_SONNET`, `CLAUDE_3_HAIKU`. Header comment (the *why*): retired ids are removed so the compiler finds leftover callers; 4.7+ is not listed because this provider always sends `temperature`, which 4.7+ rejects (FU-5). `AnthropicModelName` type unchanged (derives from the object; no external user). |
| | | 80 | `readonly defaultModel = ANTHROPIC_MODELS.CLAUDE_45_SONNET;` → `readonly defaultModel = ANTHROPIC_MODELS.CLAUDE_46_SONNET;` |
| S1-2 | `app/api/analyze-prompt-clarity/route.ts` | 411 | `model: ANTHROPIC_MODELS.CLAUDE_4_SONNET,` → `model: ANTHROPIC_MODELS.CLAUDE_46_SONNET,` (import exists, line 19) |
| S1-3 | `app/api/enhance-prompt/route.ts` | 251 | `AM.CLAUDE_4_SONNET` → `AM.CLAUDE_46_SONNET` (import exists, line 8) |
| | | 247 | log text `'… (Claude Sonnet 4)'` → `'… (Claude Sonnet 4.6)'` (stale text only; the call stays `console.log` pending C-1) |
| S1-4 | `app/api/generate-clarification-questions/route.ts` | 196 | `AM.CLAUDE_4_SONNET` → `AM.CLAUDE_46_SONNET` (import exists, line 5) |
| S1-5 | `lib/agentkit/v4/core/step-plan-extractor.ts` | 105 | `AM.CLAUDE_4_SONNET` → `AM.CLAUDE_46_SONNET` (import exists, line 18) |
| S1-6 | `lib/pilot/insight/BusinessInsightGenerator.ts` | 574 | `model: ANTHROPIC_MODELS.CLAUDE_4_SONNET,  // Using Claude 4 Sonnet (fast and capable for insights)` → `model: ANTHROPIC_MODELS.CLAUDE_46_SONNET,  // Claude Sonnet 4.6 (fast and capable for insights)` |
| S1-7 | `lib/pilot/shadow/ConstrainedSemanticValidator.ts` | 185 + import | `model: 'claude-sonnet-4-5-20250929', // Fast + accurate` → `model: ANTHROPIC_MODELS.CLAUDE_46_SONNET, // Fast + accurate` |
| S1-8 | `lib/calibration/calibrationResultEmail.ts` | 14 + import | `const SUMMARY_MODEL = 'claude-sonnet-4-5-20250929';` → `const SUMMARY_MODEL = ANTHROPIC_MODELS.CLAUDE_46_SONNET;` (comment at 12–13 stays true: it still mirrors the validator) |
| S1-9 | `lib/orchestration/IntentClassifier.ts` | 714 + import | `model: 'claude-3-sonnet-20240229', // Use Sonnet …` → `model: ANTHROPIC_MODELS.CLAUDE_46_SONNET, // Use Sonnet …` |
| S1-10 | `lib/agentkit/runAgentKit.ts` | 244 + import | `selectedModel = 'claude-3-haiku-20240307';` → `selectedModel = ANTHROPIC_MODELS.CLAUDE_45_HAIKU;` |
| | | 254 | `selectedModel = 'claude-3-5-sonnet-20241022';` → `selectedModel = ANTHROPIC_MODELS.CLAUDE_46_SONNET;` (passes no `max_tokens`; provider default is 4,096, below the SDK's 21,333 non-streaming guard) |
| S1-11 | `lib/orchestration/RoutingService.ts` | 829, 837 + import | `model: 'claude-3-haiku-20240307',` → `model: ANTHROPIC_MODELS.CLAUDE_45_HAIKU,` (inline "Claude Haiku" comments stay true) |
| | | 845 | `model: 'claude-3-5-sonnet-20241022',` → `model: ANTHROPIC_MODELS.CLAUDE_46_SONNET,` |
| | | 882, 883 | `'claude-3-haiku-20240307'` → `ANTHROPIC_MODELS.CLAUDE_45_HAIKU` |
| | | 884 | `'claude-3-5-sonnet-20241022'` → `ANTHROPIC_MODELS.CLAUDE_46_SONNET` |
| S1-12 | `lib/services/AISConfigService.ts` | 750 + import | `medium: { model: 'claude-3-5-haiku-20241022', provider: 'anthropic' as const },` → `medium: { model: ANTHROPIC_MODELS.CLAUDE_45_HAIKU, provider: 'anthropic' as const },` |
| | | 736 (comment) | `- medium: { model: 'claude-3-5-haiku-20241022', … }` → `- medium: { model: 'claude-haiku-4-5-20251001', … }` (documents the DB row slice 3 writes) |
| S1-13 | `lib/agentkit/v6/intent/generate-intent.ts` | 44 + import | `modelName = modelName \|\| 'claude-sonnet-4-5-20250929';` → `modelName = modelName \|\| ANTHROPIC_MODELS.CLAUDE_46_SONNET;` (capped at 16,000 at :54, SDK-safe) |
| | | 21 (comment) | `3. Hardcoded defaults: anthropic / claude-sonnet-4-5-20250929` → `3. Code defaults: anthropic / ANTHROPIC_MODELS.CLAUDE_46_SONNET (claude-sonnet-4-6)` |
| S1-14 | `app/api/admin/ais-config/route.ts` | 399 + import | `tier2Model: 'claude-3-5-haiku-20241022',` → `tier2Model: ANTHROPIC_MODELS.CLAUDE_45_HAIKU,` |
| | | 426 | `tier2.model \|\| 'claude-3-5-haiku-20241022'` → `tier2.model \|\| ANTHROPIC_MODELS.CLAUDE_45_HAIKU` |
| S1-15 | `app/api/admin/orchestration-config/route.ts` | 76 + import | `modelFast: 'claude-3-haiku-20240307',` → `modelFast: ANTHROPIC_MODELS.CLAUDE_45_HAIKU,` |
| | | 78 | `modelPowerful: 'claude-3-5-sonnet-20241022',` → `modelPowerful: ANTHROPIC_MODELS.CLAUDE_46_SONNET,` |
| S1-16 | `app/admin/orchestration-config/page.tsx` (`'use client'`) | 280 | `modelFast: 'claude-3-haiku-20240307',` → `modelFast: 'claude-haiku-4-5-20251001',` (literal, C-4) |
| | | 282 | `modelPowerful: 'claude-3-5-sonnet-20241022',` → `modelPowerful: 'claude-sonnet-4-6',` |
| S1-17 | `app/test-plugins-v2/page.tsx` (`'use client'`, line 2) | 1467 | `setSelectedModel('claude-sonnet-4-20250514');` → `setSelectedModel('claude-sonnet-4-6');` |
| S1-18 | `app/api/generate-agent-v3/route.ts` | 243 + import | analytics label `model_name: 'claude-sonnet-4-20250514',` → `model_name: ANTHROPIC_MODELS.CLAUDE_46_SONNET,` — **verified a real call:** stage 1 is `stage1-workflow-designer.ts`, which calls Sonnet (S1-20). The `0.003 / 0.015` per-1K cost constants at 251–252 equal Sonnet 4.6's price and stay. |
| | | 273 | **No change (A-3, verified).** `'claude-haiku-3-20240307'` labels stage 2; `lib/agentkit/stage2-parameter-filler.ts` makes no model call (no `model`, `chatCompletion` or `messages.create` in the file). Group 3. |
| S1-19 | `app/api/generate-agent-v4/route.ts` | 365 + import | analytics label `model_name: 'claude-sonnet-4-20250514',` → `model_name: ANTHROPIC_MODELS.CLAUDE_46_SONNET,` — **verified a real call:** the label describes `stage1_step_plan`, made by `StepPlanExtractor` (S1-5) via `v4-generator.ts:105`. Only this one label exists in the v4 route. |
| S1-20 | `lib/agentkit/stage1-workflow-designer.ts` (A-1) | 167 | `model: ANTHROPIC_MODELS.SONNET_4,` (non-existent key → `undefined`) → `model: ANTHROPIC_MODELS.CLAUDE_46_SONNET,` |
| | | 165 (comment) | `// Call Claude Sonnet 4 with tool use …` → `// Call Claude Sonnet 4.6 with tool use …` |
| S1-21 | `lib/agentkit/self-healing-repair.ts` (A-1) | 78 | `AM.SONNET_4` → `AM.CLAUDE_46_SONNET` |
| | | 76 (comment) | `// Ask Sonnet 4 to fix …` → `// Ask Sonnet 4.6 to fix …` |
| S1-22 | `lib/agentkit/v6/translation/NaturalLanguageCorrectionHandler.ts` (A-1) | 165 | `… : ANTHROPIC_MODELS.SONNET_4` → `… : ANTHROPIC_MODELS.CLAUDE_46_SONNET` |
| S1-23 | `lib/orchestration/CompressionService.ts` (A-1) | 239, 271 | `ANTHROPIC_MODELS.HAIKU_35` → `ANTHROPIC_MODELS.CLAUDE_45_HAIKU` (see [F-7](#f-7-compressionservice-max_tokens-is-input-proportional) on its `max_tokens`) |
| S1-24 | `lib/agentkit/v6/semantic-plan/SemanticSkeletonGenerator.ts` (A-1) | 41 | `config.model \|\| ANTHROPIC_MODELS.SONNET_4_5` → `config.model \|\| ANTHROPIC_MODELS.CLAUDE_46_SONNET` |
| S1-25 | `lib/agentkit/v6/utils/ProviderFallback.ts` (A-2) | 81 + import | `return provider === 'anthropic' ? 'claude-opus-4.5' : 'gpt-5.2'` → `return provider === 'anthropic' ? ANTHROPIC_MODELS.CLAUDE_46_OPUS : 'gpt-5.2'` (regardless of Q5) |
| S1-26 | `app/api/analyze-prompt-clarity/__tests__/auth.test.ts` | 35 | `ANTHROPIC_MODELS: { CLAUDE_4_SONNET: 'claude-sonnet-test' },` → `ANTHROPIC_MODELS: { CLAUDE_46_SONNET: 'claude-sonnet-test' },` |
| S1-27 | `app/api/enhance-prompt/__tests__/auth.test.ts` | 35 | same rename |
| S1-28 | `app/api/generate-clarification-questions/__tests__/auth.test.ts` | 32 | same rename |
| S1-29 | `app/api/plugins/__tests__/no-secret-egress.test.ts` | 136 | same rename (this mock serves `analyze-prompt-clarity`) |

Confirmed exhaustive for constants: a repo-wide grep for `ANTHROPIC_MODELS.<KEY>` finds exactly the 12 property reads above (S1-1 :80; S1-2..S1-6; S1-20..S1-24, with CompressionService counted twice) plus `AutomationAdvisor.ts:900` (`CLAUDE_45_HAIKU`, active, unchanged). `IRFormalizer.ts` and `SemanticPlanGenerator.ts` import the catalogue without reading it. No other `jest.mock` of the provider exists.

---

## Slice 2 — pickers and static labels (commit 2)

All five files are `'use client'`: literal ids in place, no provider import (C-4). Retired options are replaced by the three active ids; no new UI.

| # | File | Line(s) | Before → After |
|---|---|---|---|
| S2-1 | `app/admin/orchestration-config/page.tsx` | 221–225 (`AVAILABLE_MODELS.claude`) | Five options (3.5 Sonnet, 3.5 Haiku, 3 Haiku, 3 Opus, 3 Sonnet) → three, in the mapped order of the originals so the first slot stays a Sonnet: `{ value: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6 (Best Balance)', tier: 'powerful' }`, `{ value: 'claude-haiku-4-5-20251001', label: 'Claude Haiku 4.5 (Fastest)', tier: 'fast' }`, `{ value: 'claude-opus-4-6', label: 'Claude Opus 4.6 (Premium)', tier: 'powerful' }`. (`tier` is not read anywhere; kept for shape.) This list feeds the AgentKit **Default Model** select (:984) and the tier pickers' fallback when the catalogue has not loaded (:158). See [F-2](#f-2-the-orchestration-tier-pickers-will-still-offer-retired-ids). |
| | | 705 | `Using claude-3-haiku for Fast tier, claude-3-5-haiku for Balanced, and claude-3-5-sonnet for Powerful provides …` → `Using claude-haiku-4-5 for Fast and Balanced tiers and claude-sonnet-4-6 for Powerful provides …` (rest of sentence unchanged) |
| | | 721 | `Recommended models: claude-3-haiku (fastest, cheapest), gpt-4o-mini (good balance), claude-3-5-haiku (newest fast model).` → `Recommended models: claude-haiku-4-5 (fastest Claude), gpt-4o-mini (good balance).` |
| | | 736 | `Recommended models: claude-3-5-haiku (excellent capability-to-cost ratio), gpt-4o-mini, claude-3-sonnet.` → `Recommended models: claude-haiku-4-5 (excellent capability-to-cost ratio), gpt-4o-mini, claude-sonnet-4-6.` |
| | | 751 | `Recommended models: claude-3-5-sonnet (best overall), gpt-4o (strong reasoning), claude-3-opus (maximum capability).` → `Recommended models: claude-sonnet-4-6 (best overall), gpt-4o (strong reasoning), claude-opus-4-6 (maximum capability).` |
| | | 1004 | `Recommended: claude-3-5-haiku for best balance …. … Use claude-3-5-sonnet for most capable reasoning.` → `Recommended: claude-haiku-4-5 for best balance …. … Use claude-sonnet-4-6 for most capable reasoning.` |
| S2-2 | `app/admin/memory-config/page.tsx` | 611–613 (summarization, "Claude Models" optgroup) | 3 Haiku / 3.5 Haiku / 3.5 Sonnet → `<option value="claude-haiku-4-5-20251001">Claude Haiku 4.5 (Fastest, Good Quality)</option>`, `<option value="claude-sonnet-4-6">Claude Sonnet 4.6 (Highest Quality)</option>`, `<option value="claude-opus-4-6">Claude Opus 4.6 (Premium)</option>` |
| | | 621 | `…, claude-3-haiku for fastest processing, …` → `…, claude-haiku-4-5 for fastest processing, …` |
| | | 1121 (user extraction) | `<option value="claude-3-5-haiku-20241022">Claude 3.5 Haiku</option>` → `<option value="claude-haiku-4-5-20251001">Claude Haiku 4.5</option>` (1:1 — this select had one Claude option; Dev does not add Sonnet/Opus here unless SA wants the three everywhere) |
| S2-3 | `app/admin/helpbot-config/page.tsx` | 70–71 | `{ value: 'claude-3-haiku-20240307', label: 'Claude 3 Haiku', … }`, `{ value: 'claude-3-5-sonnet-20241022', label: 'Claude 3.5 Sonnet', … }` → `{ value: 'claude-haiku-4-5-20251001', label: 'Claude Haiku 4.5', provider: 'anthropic' }`, `{ value: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6', provider: 'anthropic' }` (1:1; same "only if SA wants three" note) |
| S2-4 | `app/test-plugins-v2/page.tsx` | 71–88 (`anthropic` list) | Keep line 72 per the Q5 row. 73 `claude-sonnet-4-5-20250929` → `{ value: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6 (Best Balance)' }`; 74 Haiku 4.5 unchanged; **add** `{ value: 'claude-opus-4-6', label: 'Claude Opus 4.6 (Most Intelligent)' }` as the first entry (it is `MODELS_BY_PROVIDER.anthropic[0]`, the default when a template names anthropic without a model, :1461); **delete** 75–88 (4.1 Opus, 4 Opus, 4 Sonnet, 3.7 Sonnet, 3.5 Sonnet, 3.5 Haiku, 3 Opus, 3 Sonnet, 3 Haiku and their series comments); series comment 71 → `// Claude 4.6 / 4.5 Series` |
| | | 689 (comment) | `// Anthropic: "claude-opus-4-20250514", "claude-sonnet-4-20250514", "claude-3-5-sonnet-20241022", "claude-3-5-haiku-20241022"` → `// Anthropic: "claude-opus-4-6", "claude-sonnet-4-6", "claude-haiku-4-5-20251001"` |
| S2-5 | `app/admin/system-flow/page.tsx` | 443 | `review_model: 'claude-sonnet-4',` → `review_model: 'claude-sonnet-4-6',` |
| | | 600 | `model: 'claude-3-5-haiku-20241022 (from routing)',` → `model: 'claude-haiku-4-5-20251001 (from routing)',` |
| | | 713 | `primary_model: 'claude-3-5-haiku-20241022',` → `primary_model: 'claude-haiku-4-5-20251001',` |
| S2-7 (QA Bug 1, R-2 pattern) | `app/api/admin/agent-generation-config/route.ts` | GET, after the `ai_model_pricing` read (:51–60) | The route served every `ai_model_pricing` row with `retired_date IS NULL`, which in production includes 10 retired Claude ids (TL's read-only SELECT). Now: `import { ANTHROPIC_MODELS }`; `const callableAnthropicModels = new Set<string>(Object.values(ANTHROPIC_MODELS))`; rows are kept when `provider !== 'anthropic'` or `model_name` is in the set; a comment says why. The query result is renamed `pricedModels`, and `available_models: models \|\| []` becomes `available_models: models` (the filter starts from `pricedModels ?? []`). `ai_model_pricing`, `pricing.ts` and the page are not touched. **Test:** new `app/api/admin/agent-generation-config/__tests__/availableModels.test.ts` (3 cases, modelled on the R-2 test, fixture = the 10 live retired rows + the 3 callable ids + one openai row) |

---

## Q5-dependent rows (Claude Opus 4.5)

**Status: Barak said YES (2026-12-08, relayed by TL).** Both rows are applied and folded into slice 1 (S1-Q5) and slice 2 (S2-Q5) as placed below. `ProviderFallback.ts` (A-2) moves to Opus 4.6 regardless — it was an invalid id, not an Opus 4.5 question.

| # | File | Line(s) | Before → After |
|---|---|---|---|
| S1-Q5 (commit 1) | `lib/ai/providers/anthropicProvider.ts` | catalogue | delete `CLAUDE_45_OPUS: 'claude-opus-4-5-20251101'` |
| | `lib/agentkit/v6/semantic-plan/SemanticPlanGenerator.ts` | 753–755 | `// Use Opus 4.5 as default for best workflow understanding` / `return 'claude-opus-4-5-20251101'` → `// Use Opus 4.6 as default for best workflow understanding` / `return ANTHROPIC_MODELS.CLAUDE_46_OPUS` (import already at :30; comment 754 unchanged) |
| S2-Q5 (commit 2) | `app/test-plugins-v2/page.tsx` | 72 | delete `{ value: 'claude-opus-4-5-20251101', label: 'Claude 4.5 Opus (Most Intelligent)' }` |
| | `app/admin/system-flow/page.tsx` | 85, 88, 219 | description `…uses Claude Opus 4.5 to…` → `…uses Claude Opus 4.6 to…`; `model: 'claude-opus-4-5-20251101',` → `model: 'claude-opus-4-6',`; `model: 'gpt-5.2 or claude-opus-4-5',` → `model: 'gpt-5.2 or claude-opus-4-6',` |
| | `app/api/v6/generate-semantic-grounded/route.ts` | 292 (comment, group 3) | `claude-opus-4-5-20251101 for Anthropic` → `claude-opus-4-6 for Anthropic` — the comment describes `SemanticPlanGenerator`'s default and goes stale with S1-Q5 (SA's stale-comment rule) |

Q5 is yes, so no Opus 4.5 follow-up is needed.

---

## C-1 Logging — console.* counts (slice 4)

**Barak approved the conversion on 2026-12-08 as its own slice 4 (own commit, own SA review).** It is done: every count below is now **0**. See [Slice 4 implementation notes](#slice-4-implementation-notes-dev-2026-12-08). Counts are `console.` occurrences at 9fcc15f8 (`grep -o "console\." <file> \| wc -l`). Re-counted before slice 4 started: all 17 match. Three of the 384 sat inside comments (commented-out `console.log` lines in `analyze-prompt-clarity`, `enhance-prompt` and `generate-clarification-questions`), so the AST finds 381 calls; slice 4 removed the three comments too.

| File | console.* | Slice |
|---|---|---|
| `lib/agentkit/runAgentKit.ts` | 75 | 1 |
| `app/api/admin/ais-config/route.ts` | 75 | 1 |
| `app/api/analyze-prompt-clarity/route.ts` | 51 | 1 |
| `lib/services/AISConfigService.ts` | 35 | 1 |
| `app/api/enhance-prompt/route.ts` | 23 | 1 |
| `app/api/generate-clarification-questions/route.ts` | 22 | 1 |
| `lib/orchestration/RoutingService.ts` | 21 | 1 |
| `lib/agentkit/stage1-workflow-designer.ts` | 14 | 1 |
| `lib/agentkit/self-healing-repair.ts` | 11 | 1 |
| `lib/agentkit/v6/utils/ProviderFallback.ts` | 11 | 1 |
| `app/api/generate-agent-v3/route.ts` | 10 | 1 |
| `lib/agentkit/v6/translation/NaturalLanguageCorrectionHandler.ts` | 10 | 1 |
| `app/api/admin/orchestration-config/route.ts` | 8 | 1 |
| `lib/ai/providers/anthropicProvider.ts` | 7 | 1 |
| `lib/orchestration/CompressionService.ts` | 7 | 1 |
| `app/admin/orchestration-config/page.tsx` | 2 | 1 + 2 |
| `app/admin/memory-config/page.tsx` | 2 | 2 |
| `lib/agentkit/v4/core/step-plan-extractor.ts` | 0 | 1 |
| `lib/pilot/insight/BusinessInsightGenerator.ts` | 0 | 1 |
| `lib/pilot/shadow/ConstrainedSemanticValidator.ts` | 0 | 1 |
| `lib/calibration/calibrationResultEmail.ts` | 0 | 1 |
| `lib/orchestration/IntentClassifier.ts` | 0 | 1 |
| `lib/agentkit/v6/intent/generate-intent.ts` | 0 | 1 |
| `lib/agentkit/v6/semantic-plan/SemanticPlanGenerator.ts` | 0 | Q5 |
| `lib/agentkit/v6/semantic-plan/SemanticSkeletonGenerator.ts` | 0 | 1 |
| `app/api/generate-agent-v4/route.ts` | 0 | 1 |
| `app/test-plugins-v2/page.tsx` | 0 | 1 + 2 |
| `app/admin/helpbot-config/page.tsx` | 0 | 2 |
| `app/admin/system-flow/page.tsx` | 0 | 2 |
| `app/api/v6/generate-semantic-grounded/route.ts` | 0 | Q5 |
| four test files (S1-26..S1-29) | 0 each | 1 |
| **Total** | **384** in 17 files | |
| `app/api/admin/agent-generation-config/route.ts` (added after QA Bug 1; Barak: every file this fix touches gets console→Pino) | 5 → 0 | 2 (S2-7) + 4 |

`app/admin/agent-generation-config/page.tsx` (2 `console.*`) is not touched by this fix, so it is left as found.

---

## C-2 Live-call criterion and the thread-path check

**Thread-path check — done by TL, recorded here.** On 2026-12-08 the TL read `system_settings_config.agent_creation_ai_provider` in both environments with a read-only SELECT: it is `openai` (model `gpt-5.2`) in **the staging project and the production project**. The thread path (`process-message`, uncapped `max_tokens`) therefore never reaches `AnthropicProvider.defaultModel` at launch, so it is not a launch blocker; capping it stays FU-4.

**Reworded slice-1 live-call criterion (SA C-2):** on staging, each of `claude-sonnet-4-6`, `claude-opus-4-6`, `claude-haiku-4-5-20251001` returns 200 through `AnthropicProvider.chatCompletion` with `max_tokens` ≤ 16.

Probe design (run by TL / DO / main session — Dev does not hold the key; nothing is committed):
- A throwaway `tsx` script in the session scratchpad constructs `new AnthropicProvider(<staging Anthropic key from env>, stubAnalytics)` where `stubAnalytics = { trackAICall: async () => {} }`, so the call goes through the real provider and SDK but writes no analytics row to the database.
- Calls `chatCompletion({ model, messages: [{ role: 'user', content: 'Reply with OK.' }], max_tokens: 16 }, { userId: 'system', feature: 'retired-model-probe' })` for each of the three ids.
- **Negative control (proves it can fail):** the same call with `claude-3-5-haiku-20241022` must reject with a 404 `not_found_error`. A probe whose control also returns 200 is void.
- Records per id: HTTP outcome and the `model` echoed back. Evidence goes in the QA report, with no key or account detail.

---

## Verification plan (slices 1+2)

### V-0 Preflight — node_modules (BLOCKED right now)

`node_modules` is **missing** in this worktree (checked 2026-12-08). Worktrees normally get a junction to a shared `node_modules`. Dev **will not install** (shared-folder hazard). TL to create the junction (or say which shared folder to use); until then V-1, V-3, V-4, V-5 cannot run. Code edits do not depend on it.

### V-1 Full-repo typecheck — baseline first, so the filter can fail

1. **Before any edit** (baseline): `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p tsconfig.json > <scratchpad>/tsc-before.txt 2>&1; echo "exit=$?"`.
2. **After slices 1+2:** same command → `tsc-after.txt`.
3. **Did not die — evidence recorded for each run:** exit code is `0` or `2` (not `134`/`137`, not a signal); the file contains no `FATAL ERROR`, `heap limit` or `JavaScript heap out of memory`; it contains semantic diagnostics (`error TS2xxx`), not only `TS1xxx` parse errors (a parse error anywhere makes tsc skip the semantic pass for everything); the total `error TS` count is recorded.
4. **Catalogue filter (Q2, as corrected in [F-1](#f-1-the-tsc-filter-as-worded-cannot-fail)):** `grep "error TS2339" <file> | grep -E "readonly CLAUDE_"` — a TS2339 against the catalogue prints the object type (`{ readonly CLAUDE_45_OPUS: …`), not the word `ANTHROPIC_MODELS`. **Baseline must show the 6 A-1 errors** (`SONNET_4` ×3, `HAIKU_35` ×2, `SONNET_4_5` ×1) — that proves the filter works. **After must show 0.** Both counts go in the workplan.
5. **Touched files:** for each file in [Files to Create / Modify](#files-to-create--modify), the count of `error TS` lines naming it in `tsc-after.txt` must be ≤ its count in `tsc-before.txt`, and no diagnostic may be new. Per-file before/after table recorded.

### V-2 Grep criteria (§5 widened per C-3)

Run from the worktree root; each must print nothing.

```bash
# (a) retired ids in app code, minus group 3
grep -rnE "claude-3-|claude-sonnet-4-20250514|claude-opus-4-20250514|claude-opus-4-1-|claude-sonnet-4-5|claude-sonnet-4[\"']|claude-opus-4\.5|ANTHROPIC_MODELS\.(SONNET_4|SONNET_4_5|HAIKU_35)([^A-Z0-9_]|$)" \
  app lib components hooks --include=*.ts --include=*.tsx --include=*.js \
  | grep -vE "__tests__/|\.test\.|^lib/ai/pricing\.ts:|^lib/ai/context-limits\.ts:|^lib/utils/usageTracker\.ts:|^lib/ai/pricing-research/|^components/orchestration-NOT-USED/|^lib/agents/AgentExecutor\.ts:|^app/api/test/generate-agent-v5-test-wrapper/route\.ts:59:"
# (a-Q5) only if Q5 = yes: add  |claude-opus-4-5  to the pattern in (a)

# (b) retired catalogue keys anywhere, tests included (the four mocks must be renamed)
grep -rnE "CLAUDE_(3|35|37|4|41)_[A-Z]|CLAUDE_45_SONNET" app lib components hooks tests --include=*.ts --include=*.tsx
# (b-Q5) only if Q5 = yes: add  |CLAUDE_45_OPUS

# (c) C-4: no client file imports the provider
grep -rlE "providers/anthropicProvider['\"]" app components hooks lib --include=*.ts --include=*.tsx | xargs -r grep -lE "^\s*['\"]use client['\"]"
```

Notes: `claude-sonnet-4["']` widens the requirement's `claude-sonnet-4"`, which misses the single-quoted `system-flow:443` ([F-3](#f-3-the-5-grep-misses-a-single-quoted-claude-sonnet-4)). Two historical comments (`app/admin/orchestration-config/page.tsx:173`, `lib/orchestration/RoutingService.ts:635`) will print in (a) until SA rules on [F-4](#f-4-two-historical-comments-will-trip-the-zero-hit-grep); if SA classes them group 3, add `^app/admin/orchestration-config/page\.tsx:173:` and `^lib/orchestration/RoutingService\.ts:635:` to the exclusion. `app/api/v6/generate-semantic-grounded/route.ts:292` is only matched by (a-Q5) and is updated by S2-Q5.

### V-3 Jest (named paths; not the whole gate — the gate's ignore patterns misbehave inside `.claude` worktrees on Windows)

| Test | Why |
|---|---|
| the four S1-26..S1-29 files | renamed mocks |
| `lib/orchestration/__tests__/IntentClassifier.test.ts` | module now loads the real provider module (it mocks only `providerFactory`) |
| `lib/calibration/__tests__/calibrationResultEmail.test.ts` | top-level `SUMMARY_MODEL` now reads the catalogue at import |
| `lib/agentkit/__tests__/runAgentKit.memoryAttribution.test.ts` | runAgentKit import |
| `app/api/v6/generate-ir-intent-contract/__tests__/auth.test.ts`, `app/api/agents/[id]/intensity/__tests__/auth.test.ts` | import generate-intent / AISConfigService |
| `app/api/admin/__tests__/adminGate.writes.test.ts`, `lib/admin/__tests__/admin-authz-surface.guard.test.ts` | admin routes touched |
| `app/admin/helpbot-config/__tests__/embeddingReadOnly.render.test.tsx`, `app/api/admin/helpbot-config/__tests__/embeddingLock.test.ts` | helpbot page touched |
| `app/api/v6/generate-semantic-grounded/__tests__/route.test.ts`, `app/api/test/generate-agent-v5-test-wrapper/__tests__/auth.test.ts`, `app/api/test/analyze-prompt/__tests__/auth.test.ts` | adjacent routes |
| `lib/pilot/__tests__/` (folder) | StepExecutor imports AISConfigService / orchestration |
| `lib/ai/pricing-research/__tests__/livePriceWrites.guard.test.ts`, `scripts/__tests__/check-bos-llm-literals.test.ts` | catalogue / literal guards |

Plus `npm run check:bos-llm-literals`. Note for QA: none of the four mocked tests asserts the model sent, so the rename cannot turn them red; V-1 step 4 is the real guard for those routes.

### V-4 Build

`NODE_OPTIONS=--max-old-space-size=8192 npm run build` succeeds. A failure in `next/font` downloads is the known flake, not this change — re-run once and say so.

### V-5 Live call

The C-2 probe above, on staging, by TL / DO / main session.

---

## Slice 3 — DB rows migration package

**Separate package, authored after the slice 1+2 PR merges** (SA: DB steps must not delay the launch blocker). Branch created by RM at that time. **No SQL is written in this workplan.**

### Files

| # | File | Content (prose — SQL is written at authoring time) |
|---|---|---|
| S3-1 | `supabase/migrations/<NNNNNNNN>_retired_claude_model_rows.sql` | One `BEGIN; … COMMIT;`. Two `UPDATE`s, each scoped by key/tier **and** by the old value, so a re-run or a hand-fixed row updates nothing: (1) `public.model_routing_config` → `model_name` = `claude-haiku-4-5-20251001` where `complexity_tier = 'medium'` and `provider = 'anthropic'` and `model_name = 'claude-3-5-haiku-20241022'` (plus `updated_at = now()` only if the pre-check shows the column exists); (2) `public.system_settings_config` → `value` = the jsonb string `"claude-sonnet-4-6"`, `updated_at = now()`, where `key = 'orchestrator_fallback_model'` and `value` equals the jsonb string `"claude-sonnet-4"`. A `DO` post-condition raises if either row still names its old id (direct boolean test, no select-and-assign). Header states timing (below), what it changes, read-back, and that no deployed code reads either row. |
| S3-2 | `supabase/SQL Scripts/<NNNNNNNN>_retired_claude_model_rows_rollback.sql` | One `BEGIN; … COMMIT;` restoring the **exact pre-check values** (`claude-3-5-haiku-20241022`; jsonb `"claude-sonnet-4"`), each `UPDATE` scoped to rows that hold the new value, with a post-condition. Known undo: these are scalar values, no data is lost. |
| S3-3 | `scripts/precheck-retired-claude-model-rows.sql` | Read-only, one `WITH … SELECT`, numbered `ok`/`FAIL` gate rows + marked info rows: table present (`to_regclass`) ×2; column types via `pg_attribute` + `format_type` — `system_settings_config.value` is `jsonb`, `model_routing_config.model_name` is text-like, and whether `model_routing_config.updated_at` exists (info, decides the S3-1 clause); exactly one `medium` row, reading `anthropic` / `claude-3-5-haiku-20241022` (prints the values); exactly one `orchestrator_fallback_model` row, value jsonb string `"claude-sonnet-4"` (prints `value::text` and `jsonb_typeof`); `ais_system_config` `pilot_routing_tier2_model` absent or present (info, prints the value if present). **History info rows:** count of `agent_prompt_workflow_generation_sessions` by `reviewer_ai_model` and count of retired-id rows in `ai_model_pricing`, so the checker can prove them unchanged. Header states the gate-row count. |
| S3-4 | `scripts/check-retired-claude-model-rows-migration.sql` | Read-only, numbered gate rows that **can fail**: (C1) the `medium` row is `anthropic` / `claude-haiku-4-5-20251001`; (C2) no `model_routing_config` row names a retired id (regex over the §1 retired families); (C3) `orchestrator_fallback_model` is jsonb `"claude-sonnet-4-6"`; (C4) `pilot_routing_tier2_model` is absent, or present and naming no retired id; (C5) still exactly one `medium` row and one `orchestrator_fallback_model` row. Info rows: the two history counts, to compare with the pre-check. No raising lookups (`to_regclass`, not `::regclass`). Header: gate-row count, what to do on `FAIL`. **Step 2b:** run on the pre-apply state, C1, C2 and C3 must read `FAIL`. |
| S3-5 | `supabase/migrations/__tests__/retired-claude-model-rows.migration.test.ts` | Migration text test: one `BEGIN`/`COMMIT` in migration and rollback; ASCII only, no BOM, LF; the word "into" absent file-wide; no psql meta-commands; each `UPDATE` carries both its key/tier and its old-value predicate; the rollback restores exactly the pre-check literals; the header states the timing; the checker has the stated number of gate rows and the step-2b note; `.gitattributes` has an `eol=lf` line for each of the four SQL files. |
| S3-6 | `.gitattributes` | four `text eol=lf` lines (migration, rollback with `SQL[[:space:]]Scripts`, pre-check, checker), matching the existing pattern |

### Migration number

`origin/main` (9fcc15f8) ends at **20261144**; no `supabase/held` file and none of the 40 most recently updated remote branches uses 20261145 or above. Candidate: **20261145**. TL reserves it in the coordination file (not readable from this worktree) and Dev re-checks `origin/main` at authoring time, since slice 3 starts only after the slice 1+2 PR merges. `migrationNumberUnique.guard.test.ts` must pass.

### Column types — what the repo proves, and what it cannot

| Column | Repo evidence | Status |
|---|---|---|
| `system_settings_config.value` | `supabase/baseline/seed-export.psql` refuses unless `value` is `jsonb`; `20260212_agent_generation_config.sql` inserts jsonb literals (`'"gpt-4o-mini"'`); `20261067_…` uses `jsonb_set(value, …)` | **jsonb — confirmed.** The read-back `"claude-sonnet-4"` with quotes is a jsonb string; the `UPDATE` compares and writes jsonb. |
| `system_settings_config.key`, `updated_at` | same files (`key` checked by seed-export; `updated_at = now()` in 20261067) | confirmed |
| `model_routing_config.complexity_tier`, `model_name`, `provider` | **no `CREATE TABLE` in any repo migration** (the table predates the migrations folder); names known only from `AISConfigService.ts:757` and the seed copy | **types unconfirmed** — the S3-3 pre-check gates on them; Dev also asks TL/DO for a read-only `pg_attribute` read before writing S3-1 (`business-os-schema-check`). `updated_at` existence unknown. |
| `ais_system_config.config_key`, `config_value` | admin AIS route `JSON.parse(item.config_value)` implies text | read-only in this package; the pre-check prints the type |

### DB facts — read by TL, 2026-12-08 (read-only SELECTs, both environments identical)

These replace the "types unconfirmed" and "`updated_at` existence unknown" entries in the table above.

| Table | Columns |
|---|---|
| `model_routing_config` | `id` uuid NOT NULL default `gen_random_uuid()`, `complexity_tier` text NOT NULL, `model_name` text NOT NULL, `provider` text NOT NULL, `description` text, `created_at` / `updated_at` timestamptz default `now()`. **There is no `is_active` column.** |
| `system_settings_config` | `id` uuid, `key` text NOT NULL, `value` jsonb NOT NULL, `category` text NOT NULL, `description` text, `created_at` / `updated_at` timestamptz default `now()`, `updated_by` uuid |

| Row | Current value (staging and production) |
|---|---|
| `model_routing_config` tier `medium` | provider `'anthropic'`, model_name `'claude-3-5-haiku-20241022'` |
| `system_settings_config` key `orchestrator_fallback_model` | `value` = jsonb string `"claude-sonnet-4"` |

### Timing and process (SA ruling + `supabase-ops` §4)

- **Timing test answer: (1)** — no deployed code reads either row, so the deployed code keeps working against the new values. Apply **before the slice-3 PR merges**, after SA's review of the SQL and Barak's approval of the diff: **staging first, then production**. Nothing in slices 1–2 depends on it.
- **Who:** DO or the main session runs the pre-check (all `ok`), then the checker on the pre-apply state (step 2b: C1–C3 `FAIL`), via `execute_sql` inside `begin read only; …; commit;`. **Barak pastes only the migration** (and the rollback, only if needed). Then the checker (all `ok`, full row count) and advisors.
- **Seed checker side effect (information):** both rows sit in tables hashed by `scripts/check-baseline-seed.sql` (S06, S08). Updating both environments identically keeps them comparable; `updated_at = now()` differs per environment, which that checker already treats as admin-edit drift (its forward rule 6), not a failure.
- **Acceptance:** pre-check output recorded per environment before the write; checker zero `FAIL` on staging, then production; rollback reviewed and stored; history info rows equal to the pre-check.

---

## Dev findings for SA / TL

### F-1 The tsc filter as worded cannot fail

Q2 asks Dev to filter the `tsc` output "for `ANTHROPIC_MODELS` (TS2339)". A TS2339 against an `as const` object prints the object's **type**, e.g. `Property 'SONNET_4' does not exist on type '{ readonly CLAUDE_45_OPUS: …`, not the identifier `ANTHROPIC_MODELS`. A grep for the word would return zero hits even with every A-1 bug still present. V-1 step 4 filters on `readonly CLAUDE_` instead and proves it on the baseline (6 hits before, 0 after). SA to confirm.

### F-2 The orchestration tier pickers will still offer retired ids

Slice 2's criterion "each admin picker lists only active models" cannot hold for the three **tier** pickers on `/admin/orchestration-config`. Their options come from the route's `availableModels`, built from `inCodeTokenPrices()` (`lib/ai/pricing.ts` `FALLBACK_PRICING`), which keeps every retired id under Q4. Editing `AVAILABLE_MODELS` only changes the fallback used before the catalogue loads. Options: (a) the route drops retired ids from `availableModels` (needs a retired-id list in code — a small new pattern, SA call); (b) amend the criterion to "hand-written picker lists", and accept that the catalogue-driven tier pickers still offer them until FU-1. Dev has **not** planned (a). SA to rule.

### F-3 The §5 grep misses a single-quoted `'claude-sonnet-4'`

The requirement pattern `claude-sonnet-4"` misses `review_model: 'claude-sonnet-4'` at `system-flow/page.tsx:443`. V-2 uses `claude-sonnet-4["']`.

### F-4 Two historical comments will trip the zero-hit grep

`app/admin/orchestration-config/page.tsx:173` and `lib/orchestration/RoutingService.ts:635` name `claude-3-haiku-20240307` / `claude-3-5-sonnet-20241022` while describing a past misconfiguration. Rewriting them would falsify the history they record. Dev proposes classing both as group 3 (comments) and adding them to the V-2 exclusion. SA to rule.

### F-5 Two commits in one PR with overlapping files

See Implementation Approach step 5: RM cannot use interactive staging here, so the split is a saved slice-1 patch applied with `git apply --cached`. Flagged for RM.

### F-6 Branch

The worktree is on `claude/retired-claude-model-defaults-06aedf`, which does not match `fix/[issue-slug]`, and the requirement names no branch. Dev did not create or rename anything. TL / RM to rule before code starts (rename to e.g. `fix/retired-claude-models`, or accept).

### F-7 CompressionService max_tokens is input-proportional

SA's Q6 note lists slice-1 sites as passing "a fixed 150–4,000". `CompressionService.ts:240` passes `targetTokens + 100`, where `targetTokens = originalTokens × (1 − targetRatio)`. For a large input it can exceed the SDK's 21,333 non-streaming guard on Haiku 4.5. Not a regression (Haiku 3.5's 8,192 output limit made the same input fail with a 400), and `runAgentKit` (no `max_tokens`, provider default 4,096) is safe. Proposed as an addition to FU-4, no change here.

### F-8 Observations, out of scope (no change planned)

- `RoutingService.getDefaultModelConfig` `costPerToken` values (832, 840, 848) are Haiku 3 / Sonnet prices; after the swap the fast/balanced fallback estimate is about 4× low. Estimates only, fallback path only.
- The AgentKit **Default Model** select on `/admin/orchestration-config` already misdisplays: the stored value (`gpt-5.2`) is not among `AVAILABLE_MODELS.openai`, so the browser shows the first option, and a save writes it. Pre-existing; S2-1 keeps a Sonnet in the first slot so the behaviour does not get more expensive.
- `anthropicProvider.ts:231, 237` log raw model output with `console.log` (part of C-1).
- Adding a top-level read of `ANTHROPIC_MODELS` (`calibrationResultEmail.ts` `SUMMARY_MODEL`) means any future `jest.mock` of the provider without that key throws at import. No such mock exists today.

---

## Files to Create / Modify

| File | Action | Reason |
|---|---|---|
| `lib/ai/providers/anthropicProvider.ts` | modify | S1-1, S1-Q5 |
| `app/api/analyze-prompt-clarity/route.ts` | modify | S1-2 |
| `app/api/enhance-prompt/route.ts` | modify | S1-3 |
| `app/api/generate-clarification-questions/route.ts` | modify | S1-4 |
| `lib/agentkit/v4/core/step-plan-extractor.ts` | modify | S1-5 |
| `lib/pilot/insight/BusinessInsightGenerator.ts` | modify | S1-6 |
| `lib/pilot/shadow/ConstrainedSemanticValidator.ts` | modify | S1-7 |
| `lib/calibration/calibrationResultEmail.ts` | modify | S1-8 |
| `lib/orchestration/IntentClassifier.ts` | modify | S1-9 |
| `lib/agentkit/runAgentKit.ts` | modify | S1-10 |
| `lib/orchestration/RoutingService.ts` | modify | S1-11 |
| `lib/services/AISConfigService.ts` | modify | S1-12 |
| `lib/agentkit/v6/intent/generate-intent.ts` | modify | S1-13 |
| `app/api/admin/ais-config/route.ts` | modify | S1-14 |
| `app/api/admin/orchestration-config/route.ts` | modify | S1-15 |
| `app/admin/orchestration-config/page.tsx` | modify | S1-16, S2-1 |
| `app/test-plugins-v2/page.tsx` | modify | S1-17, S2-4, S2-Q5 |
| `app/api/generate-agent-v3/route.ts` | modify | S1-18 |
| `app/api/generate-agent-v4/route.ts` | modify | S1-19 |
| `lib/agentkit/stage1-workflow-designer.ts` | modify | S1-20 |
| `lib/agentkit/self-healing-repair.ts` | modify | S1-21 |
| `lib/agentkit/v6/translation/NaturalLanguageCorrectionHandler.ts` | modify | S1-22 |
| `lib/orchestration/CompressionService.ts` | modify | S1-23 |
| `lib/agentkit/v6/semantic-plan/SemanticSkeletonGenerator.ts` | modify | S1-24 |
| `lib/agentkit/v6/utils/ProviderFallback.ts` | modify | S1-25 |
| four `__tests__` files (S1-26..S1-29) | modify | mock key rename |
| `lib/agentkit/v6/semantic-plan/SemanticPlanGenerator.ts` | modify (Q5 only) | S1-Q5 |
| `app/admin/memory-config/page.tsx` | modify | S2-2 |
| `app/admin/helpbot-config/page.tsx` | modify | S2-3 |
| `app/admin/system-flow/page.tsx` | modify | S2-5, S2-Q5 |
| `app/api/v6/generate-semantic-grounded/route.ts` | modify (Q5 only) | S2-Q5 comment |
| Slice 3: migration, rollback, pre-check, checker, text test, `.gitattributes` | create / modify | S3-1..S3-6 (separate package) |

---

## Task List

**Before code**
- ✅ 0.1 SA reviews this workplan (incl. F-1, F-2, F-4) — approved with R-1..R-7
- ✅ 0.2 Barak answers Q5 and C-1 (via TL) — Q5 yes; C-1 yes, as its own slice 4
- ✅ 0.3 Branch renamed to `fix/retired-claude-model-defaults` (R-6); `node_modules` junction present (V-0 unblocked)
- ✅ 0.4 V-1 baseline `tsc` run recorded (before any edit) — see [Implementation notes](#implementation-notes-dev-2026-12-08)

**Slice 1 (commit 1)** — 29 file rows + 1 Q5 row
- ✅ 1.1 S1-1 catalogue + default model
- ✅ 1.2 S1-2..S1-15 server call sites and fallbacks
- ✅ 1.3 S1-16, S1-17 client initial state / default (literals)
- ✅ 1.4 S1-18, S1-19 analytics labels
- ✅ 1.5 S1-20..S1-25 A-1 / A-2 sites
- ✅ 1.6 S1-26..S1-29 test mocks
- ✅ 1.7 S1-Q5
- ✅ 1.8 Slice-1 patch saved (after Q5, per R-5a) — path in [Commit Info](#commit-info)

**Slice 2 (commit 2)** — 5 file rows + S2-6 (R-2) + 1 Q5 row
- ✅ 2.1 S2-1..S2-5
- ✅ 2.2 S2-Q5
- ✅ 2.3 S2-6 (R-2): Anthropic `availableModels` filtered to `ANTHROPIC_MODELS`; co-located test
- ✅ 2.4 C-1 conversion — moved to its own slice 4 (see below)
- ✅ 2.5 S2-7 (QA Bug 1): Anthropic `available_models` in `agent-generation-config/route.ts` filtered to `ANTHROPIC_MODELS`; new co-located test, shown red against the unfiltered route; `slice2-s27.patch` saved (Commit Info)

**Verification**
- ✅ 3.1 V-1 after-run; did-not-die evidence; catalogue filter 6 → 0; per-file table
- ✅ 3.2 V-2 greps (a), (b), (c) empty (Q5 variants included, F-4 text-anchored exclusions)
- ✅ 3.3 V-3 Jest paths + `check:bos-llm-literals` (pre-existing failures listed in the notes)
- ✅ 3.4 V-4 `npm run build` — see the notes for the env caveat
- ⬜ 3.5 V-5 live probe on staging (TL / DO / main session) incl. negative control
- ⬜ 3.6 Requirement §0 status updated (TL/BA); add the two F-4 comments to group 3 (R-3)

**Slice 3 (separate package)** — 6 file rows. Files written now at the TL's request; the apply still waits for SA review, R-7 and Barak's diff approval
- ✅ 4.1 Next free number re-checked: **20261145**, later **taken on main** by `20261145_client_send_decisions` (main also used 20261146–20261150); slice 3 renumbered to **20261151** on 2026-12-08 after checking `origin/main`, every remote branch and every local worktree (`origin/main` 9fcc15f8 ends at 20261144; no remote branch, worktree or `supabase/held` file uses ≥ 20261145). ⬜ TL reserves it in the coordination file
- ✅ 4.2 Column types read by TL (recorded above)
- ✅ 4.3 S3-1..S3-6 written; text test + number guard green
- ⬜ 4.4 SA reviews the SQL; Barak approves the diff
- ⬜ 4.5 Staging: pre-check → 2b → paste → checker → advisors
- ⬜ 4.6 Production: same
- ⬜ 4.7 Requirement §0 + this workplan updated

**Slice 4 (own commit, own SA review)** — console→Pino, 17 files, 384 occurrences, Barak approved 2026-12-08
- ✅ 5.1 Counts re-checked against the C-1 table (all 17 match); slice-1+2 base export saved outside the repo
- ✅ 5.2 17 files converted (384 → 0); logging only, no model id or behaviour changed — see [Slice 4 implementation notes](#slice-4-implementation-notes-dev-2026-12-08)
- ✅ 5.3 Logging-only proof (`scripts/check-logging-only-diff.ts`), full-repo tsc, Jest, `check:bos-llm-literals`
- ✅ 5.4 `slice4.patch` saved and verified (Commit Info)
- ⬜ 5.5 SA reviews slice 4
- ⬜ 5.6 QA; Barak approves the diff; RM commit 3
- ✅ 5.7 `app/api/admin/agent-generation-config/route.ts`: 5 `console.error` → `requestLogger.error` (context first, `{ err }`), the same pattern as `orchestration-config/route.ts`; `slice4-agc.patch` saved (Commit Info). The page's 2 calls are left (page not touched)
- ✅ 5.8 SA reviews S2-7 and 5.7. Approved, see [SA Code Review — S2-7 and 5.7](#sa-code-review--s2-7-and-57). CR5-1 (Low) is pre-existing and goes to a follow-up

### Implementation notes (Dev, 2026-12-08)

**V-1 tsc** (`NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p tsconfig.json`)

| Run | Exit | OOM markers | `error TS` lines | TS2xxx | R-1 filter hits |
|---|---|---|---|---|---|
| Before (no edits) | 2 | 0 | 1,798 | 1,364 | **6** — all TS2339 (`SONNET_4` ×3, `HAIKU_35` ×2, `SONNET_4_5` ×1) |
| After slices 1+2 | 2 | 0 | 1,792 | 1,358 | **0** |

Grouped by file and error code, the only differences between the two runs are those 6 removed errors. The remaining position-stripped text differences are the same errors with union members printed in a different order (tsc prints unions in type-creation order, which shifts when imports change); the counts per file and per code are identical. Per touched file, after ≤ before everywhere, with no new diagnostic. Errors that were already there in touched files are left alone: `runAgentKit.ts` 1, `generate-agent-v3/route.ts` 2, `stage1-workflow-designer.ts` 1, `self-healing-repair.ts` 1, `NaturalLanguageCorrectionHandler.ts` 2, `CompressionService.ts` 3, `memory-config/page.tsx` 6, `helpbot-config/page.tsx` 13.

**V-2 greps:** (a) with the Q5 pattern included, (b) with `CLAUDE_45_OPUS` included, and (c) all print nothing. **R-3:** SA's example fragment "came to hold" is on line 172, not on the hit line 173, so the exclusion is anchored on the hit line's own text: `^app/admin/orchestration-config/page\.tsx:[0-9]+:.*against provider .openai.: an impossible pair`. RoutingService: `.*a call that cannot succeed` (the line moved 635 → 636 as SA predicted). v5 wrapper: `^app/api/test/generate-agent-v5-test-wrapper/route\.ts:[0-9]+:.*Model name \(e\.g\., "claude-sonnet-4-20250514"\)`. On the baseline, each removes exactly 1 line. C-4 was checked one hop and two hops out: no `'use client'` file imports any module that now imports the provider.

**V-3 Jest** (named paths, run from the worktree): 21 suites, 706 tests. 705 pass; the 1 failure is `IntentClassifier › Confidence Threshold › should cache confidence threshold`. **That failure was already there:** it fails the same way with HEAD's `IntentClassifier.ts` swapped in, and passes when run alone (an ordering problem: the `from` call count builds up from earlier tests). `lib/pilot/__tests__`: 23 suites, 451 tests, 37 failing in 5 suites (`ConditionalEvaluator*` ×2, `StructuredTransforms*` ×3). They fail on `context.isConditionalCoercionEnabled is not a function` and on transform fixtures, and no touched module appears in any failure trace. None of those suites imports a touched module directly; they import `ConditionalEvaluator`, `ExecutionContext` and `StructuredTransforms`. They were not re-run on HEAD. No suite was silently skipped. `check:bos-llm-literals`: 69 files, 0 violations.

**R-2 test location:** `adminGate.writes.test.ts` states that handler behaviour beyond the gate is deliberately not tested there, and that the file is used unchanged as a regression oracle. So, per R-2's alternative, the assertion lives in `app/api/admin/orchestration-config/__tests__/availableModels.test.ts`. That file also proves pricing still holds retired ids, so the filter is what removes them, and that every other provider is served unchanged.

**F-9 (new finding, already there, not fixed):** `stage1-workflow-designer.ts:166` and `self-healing-repair.ts:77` call `provider.chatCompletionWithTools`, which no provider defines (repo-wide grep; tsc TS2339). Those two A-1 sites therefore throw a TypeError at runtime whatever the model is. The id swap is correct but does not make them work. The S1-18 premise ("stage 1 calls Sonnet") holds for the model id only. For SA / TL to decide whether to file it.

**V-4 build:** see [Commit Info](#commit-info).

### Slice 4 implementation notes (Dev, 2026-12-08)

**Scope held:** logging only. No model id, no control flow, no return value, no status code and no response body changed. Slices 1–3 files outside these 17 were not opened for editing; the slice-3 SQL and `docs/requirements` are untouched. Nothing was staged, stashed or committed.

**Counts** (`grep -o "console\." <file> | wc -l`, before = the slices-1+2 state):

| File | Before | After |
|---|---|---|
| `lib/agentkit/runAgentKit.ts` | 75 | 0 |
| `app/api/admin/ais-config/route.ts` | 75 | 0 |
| `app/api/analyze-prompt-clarity/route.ts` | 51 | 0 |
| `lib/services/AISConfigService.ts` | 35 | 0 |
| `app/api/enhance-prompt/route.ts` | 23 | 0 |
| `app/api/generate-clarification-questions/route.ts` | 22 | 0 |
| `lib/orchestration/RoutingService.ts` | 21 | 0 |
| `lib/agentkit/stage1-workflow-designer.ts` | 14 | 0 |
| `lib/agentkit/self-healing-repair.ts` | 11 | 0 |
| `lib/agentkit/v6/utils/ProviderFallback.ts` | 11 | 0 |
| `app/api/generate-agent-v3/route.ts` | 10 | 0 |
| `lib/agentkit/v6/translation/NaturalLanguageCorrectionHandler.ts` | 10 | 0 |
| `app/api/admin/orchestration-config/route.ts` | 8 | 0 |
| `lib/ai/providers/anthropicProvider.ts` | 7 | 0 |
| `lib/orchestration/CompressionService.ts` | 7 | 0 |
| `app/admin/orchestration-config/page.tsx` | 2 | 0 |
| `app/admin/memory-config/page.tsx` | 2 | 0 |
| **Total** | **384** | **0** |

No exceptions. Three of the 384 were commented-out `console.log` lines (`analyze-prompt-clarity` :361 inside a commented block, `enhance-prompt` :292, `generate-clarification-questions` :107–109); they were deleted. 381 were real calls.

**Patterns used — all copied from code already in the repo, none new:**

| Where | Pattern | Precedent |
|---|---|---|
| Server modules and classes | module-level `const logger = createLogger({ module })` or `({ service })` for service classes; V6 files use `({ module: 'V6', service })` | `lib/agentkit/v6/ambiguity-detection/detector.ts` (`{ module: 'V6', service }`) |
| Route handlers | `const correlationId = req.headers.get('x-correlation-id') \|\| crypto.randomUUID(); const requestLogger = logger.child({ correlationId });` as the handler's first statements | the `new-api-route` skill and ~520 routes; `ais-config` and `orchestration-config` already had it, and their handlers reuse the existing `requestLogger` |
| Helpers in route files outside a handler (`extractJSON`, `parseAIResponse`, `logError`, `parseAndValidateLLMResponse`) | the module `logger` (no correlation id) — threading `requestLogger` through would change their signatures | — |
| `runAgentKit` | one child per run, `const log = logger.child({ agentId, userId, executionId, sessionId })`, so every line of a run carries its ids | `log` is the request-logger name the logging guide recommends |
| `'use client'` pages | `import { clientLogger } from '@/lib/logger/client'; const logger = clientLogger.child({ module: 'Admin…Page' })` | 20+ admin client components, e.g. `app/admin/audit-trail/page.tsx`, `app/admin/environment/page.tsx` |

Levels: `console.error` → `error`, `console.warn` → `warn`, `console.log` → `info` for lifecycle events, `debug` for per-item traces, config dumps and the former "DEBUG" blocks. Errors are always `{ err }`.

**What is no longer logged verbatim** (sizes, counts, keys or ids instead): system and user prompts (`analyze-prompt-clarity`, `enhance-prompt`, `generate-clarification-questions`, `stage1-workflow-designer`, `runAgentKit`); raw and parsed model output (`anthropicProvider.chatCompletionJson` — the F-8 item —, the three prompt routes, `runAgentKit` final response); the clarification request body; user input, input values, tool-call parameters and plugin results in `runAgentKit` (parameter **names** only); the correction handler's user message; agent names and schemas (user-authored). Multi-line banners (`=====` lines, the 72-line AIS statistics printout, the AgentKit execution summary, the stage-1 prompt dump) became one structured line each.

**Logging-only proof.** `scripts/check-logging-only-diff.ts` (`compareSources`) was run per file through a scratch wrapper, because its `--base` must be a git ref and the base here is the slices-1+2 state. The wrapper fed it the saved export as base and the worktree as head. Two modes:

- **strict**: the script as written. 10 files are identical. The other 7 differ only because log statements were merged or removed, which the script counts as statement changes.
- **loose**: the script's own `normaliseSource` on both sides, then dropping lines that are exactly `__LOG__();` (a whole-statement log call). **16 of 17 files are identical.** The 17th is `analyze-prompt-clarity`, where the only difference is deliberate: the `logError('AI_RESULT_PARSING', …)` call passed `{ responsePreview: rawContent.slice(0, 500), fullResponse: rawContent }` (model output, verbatim), and now passes `{ responseLength: rawContent.length }`. `logError` is a logging helper, so the script cannot see that this argument is logging.
- Symmetric pre-transforms (applied to both sides, so they cannot hide an edit): `requestLogger.<level>(` was read as `log.<level>(`; the canonical `const correlationId = … || crypto.randomUUID();` line was dropped; and two imports were dropped: `import { log } from 'console'` (dead, unused, removed from `analyze-prompt-clarity`) and `import { clientLogger } from '@/lib/logger/client'` (the two pages). Without them, the script refuses `ais-config`, `orchestration-config` and `analyze-prompt-clarity` (P0-C3: their base already uses `logger.child` / `log`).
- Calls inside log arguments that the script marks `REVIEW` were all read by eye. All are pure: `Math.*`, `Array.isArray`, `Array.from`, `.includes`, `.filter`, header reads, `isValidUUID`, `estimateTokens`, `Date.now()`, and logger setup.

**V-1 tsc** (same command): exit 2, no OOM markers, 1,800 `error TS` lines (1,366 TS2xxx), against 1,792 after slices 1+2. **All 8 extra lines are in `.next/types/**`**, the route-type files `next build` generates. They were created by the V-4 build runs (15:57), after the slices-1+2 tsc run (15:43), so the earlier run never saw them. One of them names `generate-clarification-questions/route.ts`, because the route exports `buildClarifySystemPrompt` (already exported in the base, line 86). Outside `.next/`, the two runs are identical once positions are stripped. Per touched file, the counts are unchanged: `runAgentKit` 1, `generate-agent-v3` 2, `stage1-workflow-designer` 1, `self-healing-repair` 1, `NaturalLanguageCorrectionHandler` 2, `CompressionService` 3, `memory-config` 6, others 0.

**V-3 Jest** (named paths, from the worktree): the V-3 list plus every suite that imports or reads a touched file, plus 9 suites whose `@/lib/logger` mock may lack `createLogger`. Those 9 are included because the 15 touched server modules now call `createLogger` at import, and widely imported ones (`anthropicProvider`, `AISConfigService`, `RoutingService`) would throw at import under such a mock. **35 suites, 1,143 tests: 1,142 pass.** The 1 failure is the known `IntentClassifier › … › should cache confidence threshold`, which fails on HEAD too; `IntentClassifier.ts` is not a slice-4 file. `lib/pilot/__tests__`: 23 suites, 451 tests, 37 failing in the same 5 suites as before (`ConditionalEvaluator*` ×2, `StructuredTransforms*` ×3), with the same counts. `runCallAttribution.guard` (which source-scans `runAgentKit.ts`) passes. `check:bos-llm-literals`: 69 files, 0 violations; its Jest suite passes.

**Tests touched: none.** No test asserted `console` output. Four suites mock `@/lib/logger` (`availableModels`, `adminGate.writes`, `intensity/auth`, `no-secret-egress`), and all four already provide `info/warn/error/debug/child`. `adminGate.writes` asserts that no denial log line contains `@`; no new line logs before the admin gate. `runAgentKit.memoryAttribution.test.ts` spies on `console` only to silence output, and asserts nothing about it. Its comment ("runAgentKit and the memory services still log through console") is now half out of date; it was left alone because test files are outside this slice.

**Left as found (non-logging code is frozen):** `parseAIResponse` in `analyze-prompt-clarity` still declares `isDevEnv`, which only the removed preview line read. The two `if (isDevEnv) { … }` blocks in the prompt routes keep their guards.

---

## Environment changes

*Written by DO, 2026-12-08, per `env-change-protocol` and `supabase-ops` §4 (R-7). SA reviews it before anything is applied. The C-2 probe is a read-only call, not an environment change, so it stays in the QA report (R-7).*

### Pre-apply runs (DO, 2026-12-08)

All runs went through `execute_sql` inside `begin read only; …; commit;`. Neither file has a `SET` line.

| Run | Staging Supabase project | Production Supabase project |
|---|---|---|
| Pre-check (`scripts/precheck-retired-claude-model-rows.sql`) | **13 rows.** Gates 1–8 `ok`. Row 6: `anthropic / claude-3-5-haiku-20241022`. Row 7: `"claude-sonnet-4"` (string). Row 9: high `openai / gpt-4o`, low `openai / gpt-4o-mini`, medium `anthropic / claude-3-5-haiku-20241022`. Row 11: tier-2 key absent, `config_value` is `text`. Row 12: 3 reviewer models, 54 sessions (`claude-sonnet-4-20250514` 9, `claude-sonnet-4-5-20250929` 1, `gpt-5.2` 44). Row 13: 18 | **13 rows.** Gates 1–8 `ok`. Rows 6, 7, 9, 10 and 11 are identical to staging. Row 12: no sessions. Row 13: 18 |
| Checker, step 2b (`scripts/check-retired-claude-model-rows-migration.sql`) | **8 rows.** C1, C2 and C3 `FAIL`. C4 `ok` (absent). C5 `ok` (1 medium row, 1 fallback row). Rows 7–8 equal pre-check rows 12–13 | **8 rows.** C1, C2 and C3 `FAIL`. C4 and C5 `ok`. Rows 7–8 equal pre-check rows 12–13 |
| SQ-1 sweep for `claude-opus-4-5` (column names checked in `pg_attribute` first: `system_settings_config.value` jsonb, `ais_system_config.config_value` text) | **0 hits** across 218 `system_settings_config` rows and 59 `ais_system_config` rows. Pre-check rows 9 and 11 hold no `claude-opus-4-5` | **0 hits** (218 and 59 rows). Rows 9 and 11 hold no `claude-opus-4-5` |
| SQ-1 control (to show the sweep can hit) | The same `value::text ~` form finds the fallback row for `claude-sonnet-4`: 1 hit | 1 hit |

**Reader check behind the timing answer** (`git grep` on `origin/main` and `origin/production`, the two deployed branches). The only reader of `model_routing_config` is `AISConfigService.getModelRoutingConfig`. Its only callers are the two manual scripts `scripts/test-phase3-*.ts`, which are not deployed. Nothing in `app/`, `lib/`, `components/` or `hooks/` reads `orchestrator_fallback_model`.

### Common to both steps

| Field | Value |
|---|---|
| What | Migration `20261151`: two `UPDATE`s in one transaction. The `medium` routing row goes to `claude-haiku-4-5-20251001`. `orchestrator_fallback_model` goes to the jsonb `"claude-sonnet-4-6"`. Each value has its own gate rows in the checker (C1 and C2 for the routing row, C3 for the setting), so the two changes are not batched behind one check |
| When | **Before merge** of the slice-3 PR. Timing test, case **1**: the deployed code keeps working against the new values because no deployed code reads either row (reader check above). This holds for both the code on `main` (staging) and the code on `production`. Pre-conditions: SA has reviewed this section **and** Barak has approved the slice-3 diff. Order: staging, then production |
| Exact action | Barak opens the SQL editor of the named environment, pastes the full contents of `supabase/migrations/20261151_retired_claude_model_rows.sql`, and runs it once. Nothing else is pasted. He reports success or the error text. An error inside the single `BEGIN; … COMMIT;` means nothing was applied: DO re-runs the checker to confirm the pre-apply state, and the rollback is **not** pasted |
| Probe | The checker, through the wrapper. Pass: **8 rows**, C1–C5 `ok`, and rows 7–8 equal pre-check rows 12–13. Fewer than 8 rows is a failure. The probe can fail: today's 2b run reads C1–C3 `FAIL` in both environments |
| How to undo | `supabase/SQL Scripts/20261151_retired_claude_model_rows_rollback.sql`. The undo is known (SA ENV-2): the rollback restores both values exactly, so it may be pasted in the same sitting, but **only on an SA ruling**, never automatically. A migration error means nothing was applied, so there is no rollback. On a checker `FAIL` after a successful apply: re-read the failing row once, then **stop, apply nothing more, and escalate to SA and Barak**. There is no blind rollback. The undo is known: the two old values are the pre-check literals above, and the rollback restores exactly those, guarded to rows that hold the new value. Only `updated_at` is not restored. Once SA agrees, Barak pastes the rollback in the same sitting, and DO re-runs the checker, which must show the 2b shape again (C1–C3 `FAIL`) |
| Advisors | **Not run, and not needed for this change (SA to confirm).** The migration changes two values and no catalog object: no table, column, policy, grant, function or index. Advisor lints read only the catalog, so a before/after advisor comparison cannot fail because of this change, and a probe that cannot fail is not evidence (`env-change-protocol` step 5). This departs from the `supabase-ops` §2 wording "every migration apply" |
| Side effect | `scripts/check-baseline-seed.sql` hashes both tables. `updated_at = now()` differs per environment, and that checker treats the difference as admin-edit drift, not a failure (see Slice 3 § Timing) |

### Step 1: apply 20261151 on the staging Supabase project

| Field | Value |
|---|---|
| Where (by role) | The staging Supabase project |
| Tier | Reversible write with a known undo. Barak executes it, per the `supabase-ops` §4 paste flow |
| Before-state | Pre-check 13 rows, gates `ok`. Checker 2b: 8 rows, C1–C3 `FAIL` (table above, 2026-12-08) |
| Evidence | Advisors: not run (SA ENV-1). `updated_at` before the paste (ENV-5): routing row `medium` 2025-11-07 07:32:43Z, `orchestrator_fallback_model` 2025-11-04 19:21:04Z. Checker after the apply: **8 rows**, C1–C5 `ok`. The `medium` row reads `anthropic / claude-haiku-4-5-20251001` and the fallback reads `"claude-sonnet-4-6"`. Rows 7–8 equal pre-check rows 12–13, so the history is untouched. Both rows' `updated_at` is 2026-12-09 08:00:23Z, one transaction. The first reported paste had not applied (the rows were unchanged on re-read). The second paste applied |
| Executed by | Barak (paste). The main session (pre-check and checker) |
| Date | 2026-12-09 |

### Step 2: apply 20261151 on the production Supabase project

Runs only after step 1's checker reads all `ok`. DO re-runs the pre-check (all gates `ok`) and the 2b checker on production on the day of the apply, because the values above may have changed by then.

| Field | Value |
|---|---|
| Where (by role) | The production Supabase project |
| Tier | Production. SA reviews this plan first, and Barak executes it |
| Before-state | Re-run on the day of the apply (2026-12-09). Pre-check: 13 rows, gates 1–8 `ok`. Checker 2b: 8 rows, C1–C3 `FAIL`, C4–C5 `ok` |
| Evidence | Advisors: not run (SA ENV-1). `updated_at` before the paste (ENV-5): routing row `medium` 2025-11-07 07:32:43Z, `orchestrator_fallback_model` 2025-11-04 19:21:04Z. Checker after the apply: **8 rows**, C1–C5 `ok`. The `medium` row reads `anthropic / claude-haiku-4-5-20251001` and the fallback reads `"claude-sonnet-4-6"`. Rows 7–8 equal pre-check rows 12–13 (no sessions, 18 retired price rows), so the history is untouched. Both rows' `updated_at` is 2026-12-09 19:14:44Z, one transaction. Production then had configuration tables from the baseline and no user data |
| Executed by | Barak (paste). The main session (pre-check and checker) |
| Date | 2026-12-09 |

---

## SA Review Notes

See [SA Workplan Review](#sa-workplan-review) below.

---

## SA Workplan Review

**Reviewed by SA — 2026-12-08**
**Status:** 🔄 Approved with changes. Dev applies R-1 to R-7 to this workplan, then implements. SA does not need a second workplan pass; SA checks R-1 to R-7 at code review.

### Checked against the requirement's SA Review

| Item | Result |
|---|---|
| Q1 (constants on server, literals on client) | ✅ S1 rows reference `ANTHROPIC_MODELS`; S1-16, S1-17 and slice 2 use literals in `'use client'` files |
| Q2 (remove retired constants, rename four mocks) | ✅ S1-1, S1-26 to S1-29. Filter amended by R-1 |
| Q3, Q4 (leave `AgentExecutor.ts`, `pricing.ts`, `context-limits.ts`, `usageTracker.ts`) | ✅ none in the file list |
| Q6 mapping and the SDK guard | ✅ spot-checked: `runAgentKit` sends no `max_tokens` (provider default 4,096); `CompressionService` is F-7 |
| A-1 to A-4 | ✅ S1-18 to S1-25. A-3 verified: stage 2 makes no model call |
| C-2 | ✅ reworded criterion, thread-path read recorded (`openai` in both environments), probe has a negative control |
| C-3 | ✅ V-2 (a) and (b) carry the wider patterns. SA ran (a) on the baseline: every hit maps to an S1, S2 or Q5 row, plus the two F-4 comments. A sweep for every `claude-<family>-<n>` form in app code found no form the pattern misses |
| C-4 | ✅ V-2 (c) |
| Rule 8 (V6 / pilot) | ✅ id swaps only; phase named; Pipeline B sites change only the id |
| Q5 separable | ✅ isolated in S1-Q5 and S2-Q5. R-2 follows the catalogue, so it needs no Q5 row |
| C-1 | ✅ counts listed (384 in 17 files); implement **without** the conversion. If Barak has not explicitly declined it by code review, each of the 17 files is Fix Required (FU-6 otherwise) |

### Rulings on Dev findings

| # | Ruling |
|---|---|
| **F-1** | **Accepted, and widened.** SA confirmed it with the shared `tsc` on a copy of the catalogue: a missing key prints the object type (`… does not exist on type '{ readonly CLAUDE_45_OPUS: …`), never `ANTHROPIC_MODELS`. **But a leftover retired constant is reported as TS2551, not TS2339**, because tsc finds a close name and adds "Did you mean 'CLAUDE_46_SONNET'?". That covers `CLAUDE_4_SONNET`, `CLAUDE_45_SONNET` and `CLAUDE_3_HAIKU` after the edit. Only the A-1 keys (`SONNET_4`, `HAIKU_35`, `SONNET_4_5`) stay TS2339. The planned `grep "error TS2339"` would therefore miss exactly the leftovers it exists to catch. See R-1 |
| **F-2** | **Option (a): filter in the route.** Narrowing the criterion would leave a picker on a live config page offering ids that return 404, which is the reason slice 2 ships at all. See R-2 for exactly how. **This is not a new pattern:** it adds no retired-id list. It uses the catalogue Q2 has just reduced to callable ids as the allow-list for one provider, and pricing stays the source for everything else. SA approves it here under rule 7. **The trade-off:** `pricing.ts` keeps its retired rows (Q4), so `RoutingService.providerOfModel` still derives a provider for a stored retired id and runtime behaviour does not change. The only effect is that the picker stops offering them. A direct POST could still save a retired id, but only an admin can do that, and it is not a path the page offers |
| **F-3** | **Accepted.** `claude-sonnet-4["']` replaces the requirement's `claude-sonnet-4"` |
| **F-4** | **Accepted: both are group 3.** They record a past misconfiguration, and rewriting them would falsify it. **The exclusion must use the line's text, not a line number** (R-3), because S1-11 adds an import to `RoutingService.ts`, which moves `:635` |
| **F-5** | **Accepted, with safeguards** (R-5). `orchestration-config/route.ts` now overlaps too (S1-15 + S2-6) |
| **F-6** | **Confirmed:** rename to `fix/retired-claude-model-defaults` before the first commit. It is a local branch with no remote yet, so `git branch -m` is enough. Update the header line 8 and drop the "TL/RM to rule" note (R-6) |
| **F-7** | **Accepted: no change here, and FU-4 is extended.** `targetTokens + 100` can exceed 21,333 on a large input. Today the call already fails (the model is `undefined`), so this is not a regression, and the existing catch rethrows the error |
| **F-8** | **Noted, no change.** (1) The `costPerToken` figures are fallback estimates only; they go with FU-1. (2) The Default Model select showing the wrong value was already there; S2-1 keeps a Sonnet first, so it does not get worse. (3) This is part of C-1. (4) Correct: V-3 already runs `calibrationResultEmail.test.ts`, which guards it |

### Required changes before implementing

| # | Change |
|---|---|
| **R-1** | **V-1 step 4 and task 3.1:** filter on the message, not the error code: `grep -E "error TS[0-9]+: Property '[A-Za-z0-9_]+' does not exist on type '\{ readonly CLAUDE_" <file>`. The baseline must show the 6 A-1 errors and the after-run must show 0, both recorded. Record the codes the baseline hits carry, which should all be TS2339. SA's probe of TS2551 (above) is the evidence that the code-agnostic filter catches renamed-away constants. Dev does not need a mid-edit tsc run |
| **R-2** | **New row S2-6 (commit 2), `app/api/admin/orchestration-config/route.ts`, GET `availableModels` loop (~:349–353):** for the `anthropic` provider only, keep the ids that are values of `ANTHROPIC_MODELS`. Build `new Set<string>(Object.values(ANTHROPIC_MODELS))` once; the import is already added by S1-15. Leave every other provider unchanged. Update the block comment at ~:332–347 to say *why* Anthropic is the exception: pricing keeps retired ids as history (Q4), so "can be billed" no longer means "can be called" for Anthropic, and the provider catalogue is the callable list. Do **not** touch `pricing.ts` or `RoutingService.providerOfModel`. **Test:** extend `app/api/admin/__tests__/adminGate.writes.test.ts`, or a co-located GET test if that harness cannot reach the GET cheaply, with one assertion: `availableModels.anthropic` includes `claude-sonnet-4-6` and has no id matching `^claude-3-\|claude-sonnet-4-20250514\|claude-sonnet-4-5`. Add it to V-3. **Criterion wording (slice 2):** "no admin picker offers a retired **Claude** id". Retired OpenAI and Google ids in the same lists are out of scope |
| **R-3** | **V-2 (a) exclusions for F-4:** match on file plus a fixed fragment of the line, e.g. `^app/admin/orchestration-config/page\.tsx:[0-9]+:.*came to hold` and `^lib/orchestration/RoutingService\.ts:[0-9]+:.*a call that cannot succeed`. Confirm on the baseline that each one removes exactly one line. Do the same for the existing `generate-agent-v5-test-wrapper/route.ts:59` exclusion (file untouched, so the line-number form survives, but use the text form for consistency). Add both comments to the requirement's group 3 when §0 is updated (task 3.6) |
| **R-4** | **Slice 3, using the DB facts recorded above:** (a) S3-1 sets `updated_at = now()` on **both** rows unconditionally (the column exists in both tables), and leaves `updated_by` untouched; drop "only if the pre-check shows the column exists". (b) The S3-3 type gates stay, as drift guards; they no longer decide the SQL. Task 4.2 is done (TL read). (c) **S3-3 also prints every `model_routing_config` row (tier / provider / model_name) as info, and adds a gate row that FAILs if any row *other than* `medium` names a retired id.** The S3-4 checker C2 checks the whole table, but the migration fixes only `medium`. An unseen retired row in another tier would make the checker fail after an irreversible-looking apply. If that gate fails, stop and return to SA. (d) Do not reference an `is_active` column anywhere |
| **R-5** | **F-5 split safeguards:** (a) Q5 must be answered before the slice-1 patch is saved; if it arrives later, regenerate the patch. (b) Write the patch to an absolute path that Dev records in this workplan (Commit Info). RM may run in another session, where the scratchpad can differ or be cleared. (c) RM runs `git apply --cached --check <patch>` first, then `git apply --cached`, then confirms `git diff --cached --stat` lists only slice-1 files before commit 1. After commit 1, `git diff --stat` must list only slice-2 hunks. (d) If the patch is lost, RM stops and TL decides. A single commit naming both slices is acceptable then; two commits are for traceability, not correctness |
| **R-6** | **F-6:** rename the branch to `fix/retired-claude-model-defaults`; update the header line 8 |
| **R-7** | **Environment changes** is still a placeholder. It does **not** block slices 1+2. DO fills it per `env-change-protocol` (two steps, staging then production, before-state = the S3-3 pre-check, probe = the S3-4 checker with the 2b FAIL run, rollback = S3-2). SA reviews it with the slice-3 SQL, **before** anything is applied. The C-2 probe is a read-only verification call, not an environment change. It may stay out of that section, but its result goes in the QA report as planned |

### Optimisation suggestions (do not block)

- `TierModelSelect` (orchestration-config page): if a tier ever stores an id that R-2 now filters out, its amber note says "has no price row", which is wrong for a retired id. Today no tier stores a Claude id, so this is a wording fix for later.
- `app/api/admin/orchestration-config/route.ts` calls Supabase directly through a service-role `createClient` (CLAUDE.md rule 1). The problem predates this change, and R-2 does not widen it. TL may file it with the other repository-pattern follow-ups.

### Approval

[x] Workplan approved with R-1 to R-7. Dev may implement slices 1+2 once R-1 to R-6 are written into the workplan, the branch is renamed, and the V-1 baseline is recorded. Q5 and C-1 stay with Barak. Implement without the C-1 conversion, and keep the Q5 rows separable. Slice 3 waits for the merge and for R-4 and R-7.

---

## QA Testing Report

**QA — 2026-12-08** (this is the QA Report for slices 1, 2 and 4 in code, and the slice-3 text guard)
**Test mode:** full
**Strategy used:** A (Jest, named suites), C (greps, full-repo tsc, and a throwaway live-probe script), E-style source reading for the UI pickers. D (browser click-through) could not run, because this worktree has no env for a full build.
**Focus:** api, ui, schema, security (C-4), plus the live provider call
**Skipped:** the browser click-through (owed after deploy, see below); the slice-3 SQL runs against a database (read-only runs belong to DO, the paste to Barak); `npm run build` (V-4: CI decides)
**Input source:** TL brief (prompt) plus the V-1..V-5 plan above
**State tested:** the worktree as it stands: slices 1+2, CR-2 (`^claude-opus-4-5` is in `availableModels.test.ts:57`), slice 4, and the slice-3 files. QA did not stage, stash, commit or edit any source. The index is empty, and `git status` shows the same 43 entries as before the run.
**Re-run after the CR4 edits:** while QA was running, Dev applied CR4-1, CR4-2 and CR4-3 (`runAgentKit.ts:739` and `NaturalLanguageCorrectionHandler.ts:67` now use `?.length ?? 0`; the dead `isDevEnv` is gone from `parseAIResponse`) at 16:45. That was after QA's first tsc run (16:38) and the named Jest run (ended 16:44). QA then re-ran on the new state. Full-repo tsc: exit 2, 0 OOM, 1,800 lines, R-1 0, per-file+code counts **identical** to the first run. The suites that touch the three files (`runAgentKit.memoryAttribution`, `runCallAttribution.guard`, `analyze-prompt-clarity` auth, `no-secret-egress`, `test/analyze-prompt` auth): **5/5 suites, 52/52 tests**. `console.` is still 0 in all three files, and V-2 (a)(b)(c) are still 0. The figures below are from the first run unless marked.

### Test Coverage

| Acceptance criterion / check | Tested? | Result | Evidence |
|---|---|---|---|
| V-2 (a): no retired id in app code outside group 3, with the Q5 pattern included | ✅ | Pass | 3 raw hits before exclusions, all text-anchored group-3 comments (`orchestration-config/page.tsx:176`, `RoutingService.ts:647`, the v5 wrapper `:59`). Each R-3 exclusion removes exactly 1 line → **0** |
| Sweep of every `claude-*` literal in `app lib components hooks` outside group 3 | ✅ | Pass | Only the 3 comments above, the A-3 label `generate-agent-v3/route.ts:280` (group 3) and a sentence-final `claude-sonnet-4-6.` are left. Every other id is one of the 3 active ids |
| V-2 (b): retired catalogue keys, `CLAUDE_45_OPUS` included, tests included | ✅ | Pass | **0** |
| V-2 (c) / C-4: no `'use client'` file imports the provider | ✅ | Pass | **0** of 30 importers |
| Catalogue and `defaultModel` (Q2, Q5) | ✅ | Pass | `ANTHROPIC_MODELS` = opus-4-6, sonnet-4-6, haiku-4-5-20251001. 35 property reads: `CLAUDE_46_SONNET` 21, `CLAUDE_45_HAIKU` 12, `CLAUDE_46_OPUS` 2. `defaultModel` = `claude-sonnet-4-6` (read back at runtime in V-5) |
| Slice 4: no `console.` left in the 17 C-1 files | ✅ | Pass | **0** (HEAD: 384). No other modified file contains `console.` either |
| V-1: full-repo tsc did not die | ✅ | Pass | exit 2, 0 OOM markers, 1,800 `error TS` lines (1,366 TS2xxx, so the semantic pass ran). 0 TS1xxx in touched files |
| V-1: R-1 filter | ✅ | Pass | **0** now; Dev's baseline file gives 6 with the same filter, so the filter can fail |
| V-1: no new diagnostics in touched files (excluding `.next/types/**`) | ✅ | Pass | Per file+code, the only differences from the HEAD baseline are the 6 removed TS2339 (self-healing 2→1, stage1 2→1, SkeletonGenerator 1→0, NLCorrection 3→2, Compression 5→3). Position-stripped text: no new message in any touched file. The ~70 repo-wide text differences outside touched files are union members printed in a different order; the per-file+code counts are identical. The 8 `.next/types` lines are build artefacts (Dev's note confirmed; `buildClarifySystemPrompt` is already exported at HEAD) |
| V-3: Jest, named suites | ✅ | Pass (known failure only) | **31 suites, 999 tests: 998 pass.** The 1 failure is the known `IntentClassifier › Confidence Threshold › should cache confidence threshold`. List: the 4 renamed-mock auth tests, IntentClassifier, calibrationResultEmail, runAgentKit.memoryAttribution, generate-ir-intent-contract auth, intensity auth, adminGate.writes, admin-authz-surface guard, helpbot render + embeddingLock, generate-semantic-grounded route, v5-wrapper auth, test/analyze-prompt auth, livePriceWrites guard, check-bos-llm-literals, **availableModels**, **retired-claude-model-rows migration text test (50/50)**, **migrationNumberUnique guard**, **runCallAttribution guard**, plus 9 suites that reference a touched module (agent-executions/stats, help-bot-v2, run-agent, sentinel webhook, catalogueDrift, tierLiteral.forbidden, emailIsInlineStyled, run-agent-schema, rls-disabled-tables-slice2) |
| V-3: `lib/pilot/__tests__` | ✅ | Pass (known failures only) | 23 suites, 451 tests: **37 failed / 414 passed**, in exactly the 5 known suites (`ConditionalEvaluator*` ×2, `StructuredTransforms*` ×3). The same counts SA measured on HEAD |
| A guard can fail (a different one from SA's R-2 proof) | ✅ | Pass | The worktree's `retired-claude-model-rows.migration.test.ts` was run with cwd = a **scratch copy** of the 4 SQL files + `.gitattributes`. Unmutated copy: 50/50 green. Copy with the old-value predicate (`AND value = '"claude-sonnet-4"'::jsonb`) removed from the settings `UPDATE`: **1 failed / 49 passed**, failing `scopes the settings UPDATE by key AND the old jsonb value…`. The worktree's migration is untouched (it still holds the predicate) |
| Entitlements gate | n/a | — | No touched file imports `lib/business-os/entitlements/` (Dev's note), so `test:bos-entitlements` does not apply |
| V-5 / C-2: live call through `AnthropicProvider.chatCompletion` | ✅ | Pass | See below |
| Slice 2: the four named admin pickers offer no retired Claude id | ✅ (source) | Pass | See the manual-check section below |
| Slice 2 / R-2 wording: **no** admin picker offers a retired Claude id | ✅ (source) | **Fail, out of the inventory** | `/admin/agent-generation-config`, see Bug 1 |
| `npm run build` (V-4) | ❌ | Not run | Needs env that this worktree lacks; CI's Build is the deciding check |

### V-5 live probe (happy path + failure path)

Throwaway `tsx` script (`<session scratchpad>/qa/probe-v5.ts`, not in the repo). It imports the worktree's `lib/ai/providers/anthropicProvider.ts` and builds `new AnthropicProvider(key, stubAnalytics)`, where `stubAnalytics.trackAICall` only counts calls. The Supabase env is pointed at a dead loopback port, so no DB row can be written. The key is read from the main checkout's `.env.local` and is never printed: the script prints only `key present: true`. Each call is `max_tokens: 16`, `temperature: 0.1` (passed explicitly; the provider also defaults to it), a one-word prompt. Run 2026-12-08.

| Model | Outcome | `model` echoed |
|---|---|---|
| `claude-sonnet-4-6` | **200**, finish `stop` | `claude-sonnet-4-6` |
| `claude-opus-4-6` | **200**, finish `stop` | `claude-opus-4-6` |
| `claude-haiku-4-5-20251001` | **200**, finish `stop` | `claude-haiku-4-5-20251001` |
| `claude-3-5-haiku-20241022` (negative control) | **404** `not_found_error` | — |

The stub tracker was called 4 times (3 successes and 1 failure), so the calls went through `callWithTracking` and no analytics row was written. The runtime catalogue read back as the 3 active ids, and `defaultModel` as `claude-sonnet-4-6`. The control proves the probe can fail. **Caveat:** the key is the main checkout's local key. QA did not establish whether it is the staging or the production account. Anthropic retirements apply to every account, so the result carries over.

### Manual critical path (UI): source check, click-through owed

The app cannot be run here, so each picker was checked by reading its source:

| Page | Picker | Options now |
|---|---|---|
| `/admin/orchestration-config` | AgentKit Default Model (`AVAILABLE_MODELS.claude`, :223–226) and the tier pickers' fallback before the catalogue loads (:161) | sonnet-4-6, haiku-4-5-20251001, opus-4-6. Initial state :281/:283 = haiku-4-5 / sonnet-4-6 |
| | Tier pickers (route `availableModels`) | Anthropic is filtered to `ANTHROPIC_MODELS` values (`route.ts:359–364`). `availableModels.test.ts` is green, it asserts no `RETIRED_CLAUDE` id (opus-4-5 included), and SA showed it goes red without the filter |
| `/admin/memory-config` | summarisation (:614–616), user extraction (:1124) | haiku-4-5-20251001, sonnet-4-6, opus-4-6 / haiku-4-5-20251001 |
| `/admin/helpbot-config` | model list (:70–71) | haiku-4-5-20251001, sonnet-4-6. `embeddingReadOnly.render.test.tsx` renders the page green |
| `/test-plugins-v2` | anthropic list (:72–74), v5 default (:1453) | opus-4-6, sonnet-4-6, haiku-4-5-20251001 / sonnet-4-6 |
| `/admin/system-flow` | static labels | opus-4-6 (:88, :219), sonnet-4-6 (:443), haiku-4-5-20251001 (:600, :713) |

**Owed after deploy (staging):** open each of the five pages as an admin, open every Claude dropdown, and confirm that no retired id is listed and that the tier pickers load from the route (not the fallback). Do not save anything.

### Issues Found

#### Bugs (must fix before commit)

1. **`/admin/agent-generation-config` still offers retired Claude ids, which a save writes into live V6 generation config.** File: `app/api/admin/agent-generation-config/route.ts:51–56` (feeds `app/admin/agent-generation-config/page.tsx:186–196`). Severity: **Medium**. Not a regression: the page is untouched and outside the requirement's §2 inventory. It is the same class as F-2, which SA ruled must be fixed ("no admin picker offers a retired **Claude** id").
   - Steps to reproduce: as an admin, open `/admin/agent-generation-config` and open any of the three "Model" selects (requirements / semantic / formalization).
   - Expected: only callable Claude ids under ANTHROPIC.
   - Actual (from the code plus repo evidence, not yet seen live): the options are every `ai_model_pricing` row with `retired_date IS NULL`. `retired_date` marks a superseded **price**, not a retired model. `supabase/SQL Scripts/20261010_ai_model_pricing_retire_duplicate_rows.sql:53–58` requires that exactly one active row stays for `claude-3-5-sonnet-20241022` and `claude-3-haiku-20240307`, and the requirement §3 says retired-model price rows are kept. Choosing one and saving writes a 404 model into the agent-generation settings (the DB value is `claude-opus-4-6` today, so nothing is broken until someone saves).
   - For SA to rule: fix in this PR (filter Anthropic rows to `ANTHROPIC_MODELS`, the same R-2 pattern) or file it as a follow-up. A one-line read-only `select model_name from ai_model_pricing where provider='anthropic' and retired_date is null` by DO would confirm it live.
   - **Confirmed live by TL** (read-only SELECT, production): 10 retired Claude ids listed next to the 3 callable ones.
   - **Fixed by Dev (S2-7):** the GET now keeps an Anthropic row only if its `model_name` is a value of `ANTHROPIC_MODELS`; other providers pass through unchanged. New test `app/api/admin/agent-generation-config/__tests__/availableModels.test.ts` (3/3 green). Against the unfiltered HEAD route, run from a scratch copy, the "no retired one" case goes red and lists exactly the 10 live retired ids. The route's 5 `console.*` calls were also converted (task 5.7). Lands in commit 2 (`slice2-s27.patch`) and commit 3 (`slice4-agc.patch`).
   - **Re-tested by QA, 2026-12-08: PASS.**
     - `npx jest app/api/admin/agent-generation-config app/api/admin/orchestration-config`: **2 suites, 6/6 pass** (`agent-generation-config/__tests__/availableModels.test.ts` 3/3; the R-2 test 3/3).
     - Happy path: the test shows the Anthropic list holds the 3 callable ids (`claude-sonnet-4-6`, `claude-opus-4-6`, `claude-haiku-4-5-20251001`) and no id matching `RETIRED_CLAUDE` (the Q5 `^claude-opus-4-5` included), and a fixture guard proves the retired rows are in the input. Failure path: the openai row passes through unchanged (case 3).
     - `modelsError` path, read in the code: on an error the route logs it (`route.ts:59–61`) and carries on. `pricedModels` is `null`, `(pricedModels ?? []).filter(...)` gives `[]`, and the response is **200** with `success: true` and `available_models: []`, the same as before the fix. QA added no test: one more case would change a file inside `slice2-s27.patch`, and RM would then need that patch rebuilt for a single branch that two reviewers have already read.
     - `grep -n "console\." app/api/admin/agent-generation-config/route.ts`: **0**.
     - **Sweep for other model pickers** (`ai_model_pricing` and `claude-` across `app/` and `components/`, plus `ANTHROPIC_MODELS`, `availableModels` and `listPricedModels` across `app` and `lib`): **no new bug.**
       - `ai_model_pricing` is read in `app/` only by this route and the pricing admin views (`/admin/system-config`, `api/admin/system-config/pricing`, `api/admin/model-pricing/*`). Those views legitimately show past rows. `system-flow/page.tsx:615` is a static label.
       - The Business OS model picker (`lib/business-os/llm/modelOptions.ts`) asks `checkModelForCall` for each candidate, and every call allows only `['openai']` (`modelSettingsPolicy.ts:30`), so it offers no Claude id.
       - Every hardcoded Claude option in `app/` is one of the 3 active ids. That covers orchestration-config, memory-config, helpbot-config, test-plugins-v2, the system-flow labels and the agent-generation-config page defaults.
       - Two leftovers are not bugs. `generate-agent-v3/route.ts:280` is the A-3 group-3 analytics label, already recorded. `components/orchestration-NOT-USED/components/testing/StepTestRunner.tsx:160` is a simulated test reply and `:440` is a free-text placeholder (`claude-3-sonnet`), so neither makes a model call. That component is still reachable through `/orchestration`, which imports the NOT-USED tree.

#### Performance Issues (should fix)

None found.

#### Edge Cases (nice to fix)

None new. The open items F-7 (CompressionService `max_tokens`), F-9 (`chatCompletionWithTools`, FU-7) and FU-4 stand as recorded.

### Test Outputs / Logs

Raw outputs are in `<session scratchpad>/qa/`: `tsc-qa.txt`, `jest-named.txt`, `jest-pilot.txt`, `grep-a-raw.txt`, and `guardfail\` (the mutated scratch copy).

```text
Test Suites: 1 failed, 30 passed, 31 total
Tests:       1 failed, 998 passed, 999 total      (IntentClassifier cache test, known)
Test Suites: 5 failed, 18 passed, 23 total         (lib/pilot, the 5 known suites)
Tests:       37 failed, 414 passed, 451 total
tsc: exit=2, OOM markers 0, error TS 1800, R-1 filter 0
```

### Unverified

- The `npm run build` page-data step (CI decides, V-4).
- The browser click-through of the five pickers (owed after deploy).
- ~~Bug 1 against the live `ai_model_pricing` rows (repo evidence only).~~ TL confirmed it live. The fix is verified by Jest on a fixture of those 10 live rows, and seeing it in the browser is part of the click-through owed after deploy (add `/admin/agent-generation-config` to the pages listed above).
- Which Anthropic account the probe key belongs to.
- Slice-3 SQL behaviour on a database. The text guard is green and proven able to fail; the pre-check, the step-2b checker and the apply are DO's and Barak's.

### Final Status
- [x] All acceptance criteria pass — ready for commit (**QA re-test 2026-12-08:** Bug 1 fixed and re-tested PASS, and the sweep found no new bug. CR-1 (`slice2.patch`) and the amended RM sequence still apply. The browser click-through is still owed after deploy and now covers 6 pages, including `/admin/agent-generation-config`)
- [ ] ~~Issues found~~ (superseded by the re-test above) — the named scope (slices 1, 2 and 4, V-1..V-5) passes. **Bug 1 (Medium)** is outside the inventory but fails the slice-2 wording, so SA must rule (fix now or follow-up) before RM commits. CR-1 (`slice2.patch`) is still owed to RM. No High-severity bug is open.

---

## Commit Info

*RM populates the commit details. Dev recorded the split below (R-5) and the slice-4 patch; nothing is staged or committed.*

### Patches for the commit split (R-5b)

| Patch | Absolute path | Content |
|---|---|---|
| Slice 1 | `<session scratchpad>/dev/slice1.patch` | 30 files: the 27 slice-1-only files in full, plus the slice-1 hunks of the 3 mixed files. Includes S1-Q5 |
| Slices 1+2 | `<session scratchpad>/dev/slice1-2.patch` | 35 files: the full current diff of slices 1 and 2, including the new R-2 test. Excludes slice-3 files and `docs/` |
| Slice 2 (CR-1) | `<session scratchpad>/dev/slice2.patch` | Incremental from the slice-1 state to the slices-1+2 state (CR-1). Not made in the S2-7 pass; recorded here because S2-7 stacks on it |
| Slice 2, S2-7 (QA Bug 1) | `<session scratchpad>/dev/slice2-s27.patch` | 2 files: `app/api/admin/agent-generation-config/route.ts` (the filter, import and comment only, **no** logging change) and the new `app/api/admin/agent-generation-config/__tests__/availableModels.test.ts`. Neither file is in any other patch. LF, `a/` `b/` paths |
| Slice 4 | `<session scratchpad>/dev/slice4.patch` | 17 files: the console→Pino conversion only, **incremental on top of the slices-1+2 state** (not on HEAD). LF line endings, `a/` `b/` paths |
| Slice 4, agent-generation-config | `<session scratchpad>/dev/slice4-agc.patch` | 1 file: the 5 `console.error` → `requestLogger.error` hunks in `app/api/admin/agent-generation-config/route.ts`, **incremental on top of `slice2-s27.patch`**. LF, `a/` `b/` paths |

**S2-7 patch checks (Dev).** `slice2-s27.patch` was made with `git diff HEAD` on the route (saved before step B started) plus a `git diff --no-index /dev/null` new-file hunk for the test, whose header already carries the `b/` repo path. On a `git archive HEAD` export outside the repo, `git apply --check` passes on its own, and it also passes after `slice1.patch` and then `slice2.patch` are applied. `slice4-agc.patch` is `git diff --no-index` between LF copies of the export with `slice2-s27.patch` applied and of the converted worktree route, with its header paths rewritten to the repo path. On that export, `git apply --check` then `git apply` reproduces the worktree route exactly (line endings normalised). Nothing was staged.

**How `slice4.patch` was made (never via the index).** A `git archive HEAD` export of the 35 slice-1+2 files, with `slice1-2.patch` applied, was saved outside the repo before slice 4 started; all 17 files in it matched the worktree. The patch is `git diff --no-index` between LF copies of that export and of the converted worktree files. Verified on a fresh export: `slice1-2.patch` then `git apply --check slice4.patch` then `git apply` reproduces the worktree exactly for all 17 files (line endings normalised), and `git apply` reports no whitespace warnings.

Dev verified both patches against a `git archive HEAD` export outside the repo. Both apply cleanly. `slice1-2.patch` reproduces the worktree exactly for all 35 files (line endings normalised). After `slice1.patch` alone, the only files that still differ from the final state are the 7 slice-2 files plus the new test. The 3 mixed files after slice 1 equal the hand-built slice-1 versions. The scratchpad is session-local: if RM runs elsewhere and the patches are gone, R-5d applies.

**RM sequence (R-5c):** `git apply --cached --check slice1.patch` → `git apply --cached slice1.patch` → `git diff --cached --stat` must list only the 30 slice-1 files → commit 1. Then stage the rest of slices 1+2 (7 modified files + `app/api/admin/orchestration-config/__tests__/availableModels.test.ts`) → commit 2. The slice-3 files and the docs are not in either commit.

**Commit 3 (slice 4), only after slice 4's own SA review, QA and Barak's diff approval:** with commits 1 and 2 in place, `git apply --cached --check slice4.patch` → `git apply --cached slice4.patch` → `git diff --cached --stat` must list exactly the 17 files above → commit 3. After commit 3, `git diff` on those 17 files must be empty.

**S2-7 amendment to the RM sequence (QA Bug 1).** Commit 2 is staged from **both** `slice2.patch` and `slice2-s27.patch`: `git apply --cached --check` and then `git apply --cached` for each one, in that order. `git diff --cached --stat` must then list the CR-1 files plus `app/api/admin/agent-generation-config/route.ts` and `app/api/admin/agent-generation-config/__tests__/availableModels.test.ts`. Commit 3 is staged from `slice4.patch` and then `slice4-agc.patch`, so it lists 18 files (the 17 plus the agent-generation-config route). After commit 3, `git diff` on the route and the new test must be empty. Never `git add` the route: its working-tree copy already carries the step-B logging edits, which belong to commit 3.

### Files by slice

| Slice | Files |
|---|---|
| **1 only** (27) | `lib/ai/providers/anthropicProvider.ts` (S1-1 + S1-Q5), `app/api/analyze-prompt-clarity/route.ts`, `app/api/enhance-prompt/route.ts`, `app/api/generate-clarification-questions/route.ts`, `lib/agentkit/v4/core/step-plan-extractor.ts`, `lib/pilot/insight/BusinessInsightGenerator.ts`, `lib/pilot/shadow/ConstrainedSemanticValidator.ts`, `lib/calibration/calibrationResultEmail.ts`, `lib/orchestration/IntentClassifier.ts`, `lib/agentkit/runAgentKit.ts`, `lib/orchestration/RoutingService.ts`, `lib/services/AISConfigService.ts`, `lib/agentkit/v6/intent/generate-intent.ts`, `app/api/admin/ais-config/route.ts`, `app/api/generate-agent-v3/route.ts`, `app/api/generate-agent-v4/route.ts`, `lib/agentkit/stage1-workflow-designer.ts`, `lib/agentkit/self-healing-repair.ts`, `lib/agentkit/v6/translation/NaturalLanguageCorrectionHandler.ts`, `lib/orchestration/CompressionService.ts`, `lib/agentkit/v6/semantic-plan/SemanticSkeletonGenerator.ts`, `lib/agentkit/v6/utils/ProviderFallback.ts`, `lib/agentkit/v6/semantic-plan/SemanticPlanGenerator.ts` (S1-Q5), the 4 mock tests (S1-26..S1-29) |
| **1 + 2** (3 mixed) | `app/admin/orchestration-config/page.tsx` (S1-16 initial state; S2-1 list + help text), `app/test-plugins-v2/page.tsx` (S1-17 v5-wrapper default; S2-4 + S2-Q5 list, `:689` comment), `app/api/admin/orchestration-config/route.ts` (S1-15 import + GET defaults; S2-6 `availableModels` filter + comment) |
| **2 only** (4 + 1 new) | `app/admin/memory-config/page.tsx`, `app/admin/helpbot-config/page.tsx`, `app/admin/system-flow/page.tsx` (S2-5 + S2-Q5), `app/api/v6/generate-semantic-grounded/route.ts` (S2-Q5 comment), new `app/api/admin/orchestration-config/__tests__/availableModels.test.ts` (R-2) |
| **2, S2-7** (QA Bug 1) | `app/api/admin/agent-generation-config/route.ts` (filter, import, comment), new `app/api/admin/agent-generation-config/__tests__/availableModels.test.ts`. The route's 5 logging hunks belong to slice 4 (commit 3) |
| **3** (separate package, not in either commit) | `supabase/migrations/20261151_retired_claude_model_rows.sql`, `supabase/SQL Scripts/20261151_retired_claude_model_rows_rollback.sql`, `scripts/precheck-retired-claude-model-rows.sql` (8 gates + 5 info rows), `scripts/check-retired-claude-model-rows-migration.sql` (5 gates + 3 info rows; C1–C3 FAIL on today's values), `supabase/migrations/__tests__/retired-claude-model-rows.migration.test.ts`, `.gitattributes` (+4 `eol=lf` lines) |
| **4** (commit 3, after its own SA review) | console→Pino in the 17 C-1 files: `lib/agentkit/runAgentKit.ts`, `app/api/admin/ais-config/route.ts`, `app/api/analyze-prompt-clarity/route.ts`, `lib/services/AISConfigService.ts`, `app/api/enhance-prompt/route.ts`, `app/api/generate-clarification-questions/route.ts`, `lib/orchestration/RoutingService.ts`, `lib/agentkit/stage1-workflow-designer.ts`, `lib/agentkit/self-healing-repair.ts`, `lib/agentkit/v6/utils/ProviderFallback.ts`, `app/api/generate-agent-v3/route.ts`, `lib/agentkit/v6/translation/NaturalLanguageCorrectionHandler.ts`, `app/api/admin/orchestration-config/route.ts`, `lib/ai/providers/anthropicProvider.ts`, `lib/orchestration/CompressionService.ts`, `app/admin/orchestration-config/page.tsx`, `app/admin/memory-config/page.tsx`. All 17 are also slice-1 or slice-2 files, so commit 3 must be staged from `slice4.patch` (`git apply --cached --check` → `git apply --cached`), never with `git add`. Because these 17 working-tree files already carry the slice-4 edits, commit 2 must also be staged from a patch, not `git add` (SA CR-1). No test file changes in slice 4 |

### Q5 hunks (Barak said yes; folded in, listed here for traceability)

| Slice | File | Hunk |
|---|---|---|
| 1 | `lib/ai/providers/anthropicProvider.ts` | `CLAUDE_45_OPUS: 'claude-opus-4-5-20251101'` removed from the catalogue |
| 1 | `lib/agentkit/v6/semantic-plan/SemanticPlanGenerator.ts` :753, :755 | comment "Opus 4.5" → "Opus 4.6"; `return 'claude-opus-4-5-20251101'` → `return ANTHROPIC_MODELS.CLAUDE_46_OPUS` |
| 2 | `app/test-plugins-v2/page.tsx` | the `claude-opus-4-5-20251101` option removed (Opus 4.6 is now first) |
| 2 | `app/admin/system-flow/page.tsx` :85, :88, :219 | "Claude Opus 4.5" → "4.6"; `'claude-opus-4-5-20251101'` → `'claude-opus-4-6'`; `'gpt-5.2 or claude-opus-4-5'` → `'gpt-5.2 or claude-opus-4-6'` |
| 2 | `app/api/v6/generate-semantic-grounded/route.ts` :292 | comment `claude-opus-4-5-20251101` → `claude-opus-4-6` |

### V-4 build

**Not proven green locally. CI's build is the deciding check.** `NODE_OPTIONS=--max-old-space-size=8192 npm run build` ran three times. All three printed `✓ Compiled successfully` (webpack compile of every route and page, touched ones included), with no OOM and no V8 trace. All three then stopped at "Collecting page data", because this worktree has no `.env.local` and untouched routes build clients at module scope. Run 1, no env: `supabaseUrl is required` (`/api/admin/execution-tiers`). Run 2, placeholder Supabase values: `OPENAI_API_KEY` missing (`/api/business-os/chat-v2`). Run 3, placeholder provider keys: `QSTASH_CURRENT_SIGNING_KEY` missing (`/api/cron/process-queue`). Placeholders were non-secret dummy strings passed only on the command line; no real key was used and nothing was written. None of the three routes is touched by this change.

---

## SA Code Review — slices 1–3

**Code Review by SA — 2026-12-08**
**Status:** ✅ Code Approved (slices 1+2), with conditions CR-1 and CR-2 to be met before RM commits. QA may start now. ✅ The slice-3 SQL is approved for the read-only pre-check and checker runs. The migration paste still waits for R-7 and Barak's diff approval.

**How it was reviewed.** Slice 4 (console.* to Pino) is being edited in the same worktree files, so SA reviewed slices 1+2 from the frozen patches (`slice1.patch`, `slice1-2.patch`, see [Commit Info](#commit-info)). Each patch was applied to its own `git archive HEAD` export (9fcc15f8) outside the repo. The slice-3 files were read in place. SA's exports, and the `node_modules` junctions used for Jest, are removed. The worktree index was not touched.

### What SA checked

| Item | Evidence | Result |
|---|---|---|
| Mapping, all rows | Every S1-1..S1-29, S1-Q5, S2-1..S2-6 and S2-Q5 hunk is in the patch as the row describes. No hunk goes beyond the planned rows. The id swap is the only behaviour change, except R-2's filter, which was intended. | ✅ |
| No retired id left | SA swept every `claude-*` literal in `app/ lib/ components/ hooks/` (tests, `pricing-research`, `orchestration-NOT-USED` excluded). Retired ids remain only in group 3: `pricing.ts`, `context-limits.ts`, `usageTracker.ts`, `AgentExecutor.ts:132`, the A-3 label `generate-agent-v3/route.ts:274`, and the three text-anchored comments (R-3). V-2 (a) with the Q5 pattern prints only those three comments, which the R-3 exclusions remove. (b) and (c) print nothing | ✅ |
| Catalogue (Q2, Q5) | `ANTHROPIC_MODELS` = `CLAUDE_46_OPUS`, `CLAUDE_46_SONNET`, `CLAUDE_45_HAIKU`. All 35 `ANTHROPIC_MODELS.<KEY>` reads in `app/` and `lib/` name one of the three. The four `jest.mock` factories are the only mocks of the provider, and all four are renamed | ✅ |
| C-4, followed transitively | SA walked the static import graph (value imports only) from all 687 `'use client'` files in `app/`, `components/` and `hooks/`. None reaches `anthropicProvider.ts`, at HEAD or after the change. The walk can find a path: the same walk finds 263 client files that reach `lib/supabaseClient.ts` | ✅ |
| R-1 | SA re-filtered Dev's tsc output with the R-1 pattern: 6 hits before (all TS2339), 0 after. Both runs exit 2 with no OOM marker. `error TS` lines go from 1,798 to 1,792 | ✅ |
| R-2 | `availableModels.test.ts` passes. To check that it can fail, SA put the slice-1 route back (no filter): 1 of its 3 cases goes red. The filter applies to `anthropic` only, and the block comment says why | ✅ |
| R-3, R-6 | The exclusions use the line's text, not its number. The branch is `fix/retired-claude-model-defaults` | ✅ |
| Patch split (F-5, R-5) | Both patches pass `git apply --cached --check` against a throwaway index built from HEAD (`GIT_INDEX_FILE`, not the real index). The slice-1 export and the slices-1+2 export differ in exactly the 7 slice-2 files plus the new test. Slice 1 stands alone: slice 2 adds no symbol, and the route import that S1-15 uses is in slice 1 | ✅, but see CR-1 |
| Jest, slices 1+2 | 13 suites from the V-3 list, plus the R-2 test, the slice-3 text test and `migrationNumberUnique`. The V-3 suites pass 540 of 541 tests; the one failure is the `IntentClassifier` cache test. The R-2 test, the text test and the number guard pass 59 of 59 | ✅ |
| Failures already on HEAD | SA ran both on the HEAD export. `IntentClassifier.test.ts`: 1 failed, 22 passed (the same test). `lib/pilot/__tests__`: 37 failed, 414 passed, in the same 5 suites (`ConditionalEvaluator*` ×2, `StructuredTransforms*` ×3). **Confirmed: these failures were there before this change** | ✅ |
| C-1 | Barak approved the conversion as slice 4, with its own commit and its own SA review. **So it is not a Fix Required here.** The slice-4 review checks the 17 files and 384 calls | n/a |

### Code Review Comments

| # | Where | Comment | Priority |
|---|---|---|---|
| **CR-1** | [Commit Info](#commit-info), RM sequence | **The commit split has to change now that slice 4 shares the tree.** The sequence "stage the rest of slices 1+2 (7 modified files + test) → commit 2" uses `git add`. That would sweep slice-4 Pino edits into commit 2: `orchestration-config/page.tsx` (2 calls), `orchestration-config/route.ts` (8) and `memory-config/page.tsx` (2). **Fix:** Dev saves an incremental `slice2.patch` (from the slice-1 state to the slices-1+2 state: the 7 files plus the new test) at an absolute path and records it in Commit Info. RM then runs `git apply --cached --check slice2.patch`, then `git apply --cached slice2.patch`, and confirms that `git diff --cached --stat` lists exactly those 8 files before commit 2. Commit 3 is slice 4, after its own SA review. R-5d still applies if a patch is lost. This blocks RM, not QA | High |
| **CR-2** | `app/api/admin/orchestration-config/__tests__/availableModels.test.ts:56` | `RETIRED_CLAUDE` does not cover the Q5 decision. Add `^claude-opus-4-5` to it. `claude-opus-4-5-20251101` is a pricing key that is not in the catalogue, so the filter already removes it, but no assertion would catch it coming back. This is a one-token change. Fold it into `slice2.patch` (CR-1) so it lands in commit 2 | Low |
| 3 | `lib/services/AISConfigService.ts:5` | **Observation, no change.** This service used to have only type imports. It now imports the provider module itself (the SDK, `pricing`, then `AiModelPricingRepository`, then `supabaseServer` at module scope). Every importer already reaches `supabaseServer`, the `intensity` auth test passes, and no client file reaches it (C-4 walk), so it is accepted under Q1. It goes away with FU-1 | Low |

### Ruling on F-9 (`chatCompletionWithTools` does not exist)

**Out of scope here. File it as follow-up FU-7.** TL files it.

- **It was already broken.** HEAD's tsc reports the same TS2339, and the two call sites already failed on the `undefined` model. Nothing regresses, and S1-20 and S1-21 fix only the model id, as A-1 asked.
- **It is not a live path.** Both call sites are reached only through `generateAgentTwoStage`, from `/api/generate-agent-v3`. The only in-app caller of v3 is the admin test page `app/test-plugins-v2`. No production UI calls it, so it is not a launch blocker.
- **The fix is not a model-id swap.** It needs a tool-use method on the provider (a provider change) or a rewrite of both callers onto `chatCompletion` with tools. That is a design decision outside this fix.
- **FU-7:** decide what happens to the v3 two-stage path. Either delete it with the deprecated v1/v2 routes, or port `stage1-workflow-designer` and `self-healing-repair` to the provider's supported call. Until then, the S1-18 analytics label is correct for the model id only.

### Slice 3 SQL review

| Check | Result |
|---|---|
| **Paste safety** (`paste-safety.md`): migration and rollback | ✅ ASCII only, no BOM, LF (`git check-attr eol` = `lf` for all four files; `.gitattributes` has one line each). The word "into" is absent from all four files. No psql meta-command. One `BEGIN; … COMMIT;` in each. The `DO` post-conditions use a direct `IF EXISTS` test, not select-and-assign |
| **Single transaction, idempotent** | ✅ Each `UPDATE` is scoped by tier or key (and provider) **and** by the old value. The post-condition raises only if an old value is still there, so a re-run changes nothing and passes |
| **R-4** | ✅ (a) `updated_at = now()` on both rows; `updated_by` untouched. (b) The type gates are kept as drift guards (pre-check rows 3–5). (c) Pre-check row 8 gates on a retired id in any tier other than `medium`, and row 9 prints every routing row. (d) No `is_active` anywhere, and the text test pins that |
| **Rollback** | ✅ It restores the exact pre-check literals: `claude-3-5-haiku-20241022` and the jsonb `"claude-sonnet-4"`. It touches only rows that hold the new value, and it has a post-condition. `updated_at` is not restored; the header says so, and that is accepted (the values are what matter) |
| **Checker can fail** (`checker-pattern.md`) | ✅ SA traced it against today's values (`medium` = anthropic / `claude-3-5-haiku-20241022`; fallback = jsonb `"claude-sonnet-4"`). **C1 FAIL** (wrong model). **C2 FAIL** (`3-` matches). **C3 FAIL** (`"claude-sonnet-4"` ≠ `"claude-sonnet-4-6"`). C4 ok (the tier-2 row is absent). C5 ok. After the apply all five read ok, given pre-check row 8 was ok. The bare `claude-sonnet-4` inside the jsonb text matches `(sonnet\|opus)-4([^-0-9.])` because the next character is `"`. `claude-sonnet-4-6` does not match. The text test pins both directions. The header states 8 rows (5 gates + 3 info) and the step-2b expectation. No raising regclass cast |
| **Pre-check** | ✅ 8 gates and 5 info rows, as the header states. It finds the tables with `to_regclass`. The info rows for the two history tables are mirrored in checker rows 7–8 |
| **Public-repo rule** | ✅ No project ref, URL or email; environments are named by role. The text test enforces it |
| **Header timing** | ✅ Case 1: apply before the slice-3 PR merges, after SA review and Barak's diff approval, staging then production. This matches the ruling. Per that ruling, run it after the slice 1+2 PR merges. That is a sequencing choice, not a technical dependency |

**Approval of the SQL:** approved for DO or the main session to run the **pre-check and the step-2b checker** (read-only, inside `begin read only; … commit;`) on staging and production now. **The migration paste waits for:** (1) R-7: DO fills [Environment changes](#environment-changes) and SA reviews it; (2) Barak's diff approval of the slice-3 files.

**SQ-1 (Q5 follow-through; does not block the read-only runs).** Barak's Q5 yes came after BA's DB inventory, and that inventory searched for the retired families only. The package pattern deliberately does not match `claude-opus-4-5`. So, when DO runs the pre-check:

1. Read rows 9 and 11 for `claude-opus-4-5`.
2. Run one read-only sweep of `system_settings_config.value::text` and `ais_system_config.config_value::text` for `claude-opus-4-5`.
3. Any hit: record it and return to SA. That row stops working on 2027-01-22 and belongs in this package. Zero hits: record that and go on.

### Optimisation Suggestions

- The pre-check could print both rows' `updated_at` as an info row, so the record holds the full before-state that the rollback cannot restore.
- `app/test-plugins-v2/page.tsx`: the label `Claude 4.5 Haiku (Fastest)` (unchanged) and the new `Claude Opus 4.6 …` labels put the name and the version in different orders. Cosmetic only.

### Code Approved for QA: Yes

This covers slices 1+2 at the frozen `slice1-2.patch` state. CR-1 and CR-2 are needed before RM commits. These are still owed: V-5 (the live probe on staging with the negative control, by TL / DO), and the CI build, which is the deciding check per V-4.

---

## SA Code Review — slice 4

**Code Review by SA — 2026-12-08**
**Status:** ✅ Code Approved (slice 4), with one condition, CR4-1, to be met before RM stages commit 3. QA may start now. CR4-2 is optional and can go in the same change.

**How it was reviewed.** SA rebuilt the state from scratch rather than trusting the worktree. SA made a `git archive HEAD` export (9fcc15f8) of the 35 slice-1+2 files outside the repo, then ran `git apply --check` and `git apply` with `slice1-2.patch` and then `slice4.patch`. Both applied cleanly. All 17 slice-4 files then equal the worktree once line endings are normalised. SA read all 2,923 lines of `slice4.patch` hunk by hunk. The worktree index was not touched. Nothing was staged, stashed or committed.

### What SA checked

| Item | Evidence | Result |
|---|---|---|
| Count | `grep -c "console\."` = 0 in all 17 files | ✅ |
| Logging only | Every hunk swaps a `console.*` call for a logger call, adds a logger import or setup line, or adds a comment. No model id, branch, `return`, status code, response body or signature changes. SA re-ran Dev's `check17.ts` wrapper against SA's own base export and got the same result: strict mode IDENT for 10 files; loose mode IDENT for 16 of 17. The 17th, `analyze-prompt-clarity`, differs only in the `logError` context. **The tool has a blind spot.** It folds a whole log statement into `__LOG__()`, so it cannot see a new *property access* inside log arguments that could throw. SA therefore read every new argument expression by eye. Only one can newly throw on a reachable path (CR4-1) | ✅ with CR4-1 |
| `logError('AI_RESULT_PARSING', …)` → `{ responseLength }` | **Accepted.** `logError` is a logging-only helper: its body is one `logger.error` call and it has no other effect, so changing its argument cannot change behaviour. The removed `fullResponse` was the model's verbatim analysis of the user's prompt. Logging it is what C-1 and CLAUDE.md § Logging forbid. `rawContent` is non-null there because the `!rawContent` branch returns earlier | ✅ |
| Pattern fidelity | Server files use a module-level `createLogger({ module })` or `({ service })`; the V6 files use `{ module: 'V6', service }`, the same as `ambiguity-detection/detector.ts`. Context comes first and the message second, and errors go in as `{ err }` throughout. The four route handlers that had no logger (`analyze-prompt-clarity`, `enhance-prompt`, `generate-clarification-questions`, `generate-agent-v3`) now open with the canonical `correlationId` + `requestLogger` pair. It is the line from SYSTEM_LOGGING_GUIDELINES § API Route Logging and appears in 441 routes. All four handlers run on the Node runtime. `ais-config` and `orchestration-config` reuse the `requestLogger` that each handler already declares. `runAgentKit` uses one child logger per run carrying agent, user, execution and session ids | ✅ |
| Client pages | `@/lib/logger/client` re-exports `clientLogger` from `lib/logger.ts` (`createLogger({ service: 'client' })`). That file configures pino's `browser` option, and 61 client files already import it (for example `app/admin/audit-trail/page.tsx` and `app/admin/environment/page.tsx`, both with `clientLogger.child({ module })`). This is the established pattern and adds no new server code to the bundle | ✅ |
| Sensitive data | Every new call with a variable payload was checked. Prompts, model output (including the F-8 `chatCompletionJson` dump), the clarification request body (formerly `console.log(body)`), user input, input values, tool-call parameter values, plugin results, the correction message and agent names are now logged as lengths, counts, keys or ids. Two items are logged as before, and both are acceptable. (1) `runAgentKit` "Tool call failed" still carries `result.error`, the plugin's error text. It was logged before, and the audit row at `:800` stores the same string. (2) `ais-config` logs admin config (`perStepRouting`, `growthThresholds`, `updateResult`), which is non-personal config | ✅ |
| Levels | Lifecycle events log at `info` and per-item traces at `debug`. Per-step `RoutingService` records and metrics, the AIS dumps, prompt sizes and parse steps are `debug`, which is off in production (`info`). The per-call `info` lines are bounded: one per provider call, routing decision or tool call, and `runAgentKit` caps iterations. That matches what `console.log` already printed, so the volume does not grow. Fallback paths went up to `warn` (`getFallbackRanges`, `ProviderFallback` secondary). That is sensible | ✅ |
| Merged banners | The **AIS statistics printout** keeps every numeric field: agents, token-usage records split four ways, creation and execution counts, the by-type map, the token totals, both sample records (input and output tokens) and the final UI figures with averages. Only the derivable per-sample "Total" is gone. The "IMPORTANT NOTES" text moved into a code comment. The sample agent ids are now full ids, not 8-character prefixes, which is fine because they are ids. The **AgentKit execution summary** keeps model, provider, routing on/off, reasoning, iterations, maximum, tool calls with successes, the three token figures and duration. The agent name was dropped on purpose; `agentId` is in the child bindings. **Stage 1** drops the full prompt dump on purpose. No operationally important field is lost | ✅ |
| Rule 8 (`lib/agentkit/v6/**`) | `ProviderFallback` and `NaturalLanguageCorrectionHandler` change logging only: strict-identical in the checker, no phase logic touched | ✅ |
| Tests | SA ran 40 suites, 1,201 tests, **all pass**. The set covered `lib/ai/__tests__` (including `providerFactory.complete`), all 24 of `lib/business-os/llm/__tests__`, the three prompt-route auth tests, `run-agent`, `lib/agentkit/__tests__`, `availableModels`, `adminGate.writes`, `intensity/auth` and `runCallAttribution.guard`. Dev's own 35-suite run is recorded above. **Logger mocks:** 604 test files mock `@/lib/logger`, and all 604 define `createLogger`, so no touched module can throw at import. 100 mocks lack `child` or `debug`. None of them reaches a code path in these 17 files: the tests that reference a touched module are exactly the ones run above. No test asserted on `console` output. `runAgentKit.memoryAttribution` only silences it | ✅ |
| tsc | Dev's slice-4 run: exit 2, no OOM marker. Per file, the errors in touched files are all pre-existing non-logging ones: F-9 `chatCompletionWithTools`, `AuditSeverity`, CompressionService `TS7053`/`TS2741`, NLCH `TS2322`, `agentkitClient` | ✅ |

### Code Review Comments

| # | Where | Comment | Priority |
|---|---|---|---|
| **CR4-1** | `lib/agentkit/runAgentKit.ts:739` | **The one new throw path.** `argumentsLength: toolCall.function.arguments.length` sits inside the `JSON.parse` catch. If `arguments` is `undefined`, `JSON.parse` throws, and then `.length` throws a TypeError out of the catch. The outer catch would fail the whole run, where before it continued with `parameters = {}`. This is reachable in principle: `anthropicProvider.ts:468` builds `arguments: JSON.stringify(block.input)`, which is `undefined` when a `tool_use` block has no `input`. **Fix:** `toolCall.function.arguments?.length ?? 0`. Regenerate `slice4.patch` afterwards. This blocks RM commit 3, not QA | Medium |
| CR4-2 | `lib/agentkit/v6/translation/NaturalLanguageCorrectionHandler.ts:67` | `request.userMessage.length` runs before the `try`. The only caller (`update-workflow-plan`) rejects a falsy message first, and the type is `string`, so no current path throws. `?.length ?? 0` would make it robust for free. Optional; fold it into the CR4-1 change if you make one | Low |
| CR4-3 | `app/api/analyze-prompt-clarity/route.ts:201` | `const isDevEnv` in `parseAIResponse` is now dead: its only reader was the removed preview line. Slice 4 made it dead, so deleting it is part of this slice's cleanup. The SA "no unused variables" check applies. Optional; it is not a behaviour change, and the "frozen non-logging code" caution does not cover a declaration with no readers | Low |

### Optimisation Suggestions

- `analyze-prompt-clarity` `logError`, and the module-level helpers in the three prompt routes, log without `correlationId`, so the `CLAUDE_FETCH` / `AI_RESULT_PARSING` / `UNEXPECTED_ERROR` lines cannot be joined to their request. Dev's reason is valid: threading the logger through would change the helper signatures, which this slice must not do. Passing `requestLogger` as an optional last parameter is the fix, but in a later change, not this slice.
- `lib/agentkit/__tests__/runAgentKit.memoryAttribution.test.ts:191`: the comment "runAgentKit … still log through console" is now half stale. It is a one-line test-comment fix for whoever next touches the file.
- These are not in scope and were not touched, so this is not a Fix Required: `app/api/v6/update-workflow-plan/route.ts` and `lib/agentkit/v6/logical-ir/schemas/extended-ir-validation.ts` (both on the correction path) still use `console.*`. They are candidates for the C-1-style sweep.

### Code Approved for QA: Yes

This covers slice 4 at the current `slice4.patch` state. RM may stage commit 3 only after CR4-1 is fixed and `slice4.patch` is regenerated, and after Barak has approved the diff. The CR-1 and CR-2 conditions from the slices 1–3 review still stand for commits 1 and 2.

---

## SA Code Review — S2-7 and 5.7

**Code Review by SA — 2026-12-08**
**Status:** ✅ Code Approved (S2-7 and 5.7). No blocking finding.

### What SA checked

| Check | Result |
|---|---|
| S2-7 matches R-2 | Same rule as `orchestration-config/route.ts:359–364`: a `Set` built from `Object.values(ANTHROPIC_MODELS)`, Anthropic rows kept only if in it, every other provider passed through, with a comment that says why. `ai_model_pricing`, `pricing.ts` and the page are untouched | ✅ |
| `models \|\| []` → `models` | Safe. `models` is now always an array, built from `pricedModels ?? []`. On a `modelsError` the response is still `[]`, as before | ✅ |
| The test can fail | The fixture holds the 10 live retired ids plus the 3 callable ones, and the first case guards that. Without the filter, the "no retired one" case gets all 10 back and fails `toEqual([])`, which agrees with Dev's red run. The third case pins the other-provider pass-through. SA's run: this test and the R-2 test, 2 suites, 6/6 | ✅ |
| 5.7 logging | All 5 calls are `requestLogger.error`, context first, `{ err }`, plus `settingKey` (a config key, not PII) in the PUT loop. `requestLogger` is defined in both handlers: GET `:29`, PUT `:144`, each a `logger.child({ correlationId })`. 0 `console.*` left in the route | ✅ |
| Patch split | `slice2-s27.patch` holds the filter only, with no logging hunk. `slice4-agc.patch` holds the 5 logging hunks only | ✅ |
| RM sequence | SA replayed it on a HEAD export: `slice1` → `slice2` → `slice2-s27` → `slice4` → `slice4-agc`. Each one applied with `--check` and then for real. The route and the new test come out **identical** to the worktree (CR stripped). This sequence is coherent: `slice4.patch` does not touch this route, so `slice4-agc.patch` applies on top of commit 2 | ✅ |

### Code Review Comments

| ID | Location | Finding | Priority |
|---|---|---|---|
| CR5-1 | `app/api/admin/agent-generation-config/route.ts` PUT | This existed before the fix and is not a defect of it. The PUT has no Zod schema and does not check the model against the callable list, so a hand-made request can still save a retired id. R-2 has the same scope (picker only), so the two routes stay consistent. The route also calls Supabase directly (rule 1). Both belong in a follow-up, not this PR | Low |

### Code Approved for QA: Yes

QA does not need to re-run more than the new test, which SA has already run green. RM may stage commits 2 and 3 in the amended order once Barak has approved the diff. The CR-1, CR-2 and CR4-1 conditions still apply as recorded above.

---

## SA Review — Environment changes (R-7)

**Reviewed by SA — 2026-12-08**
**Status:** ✅ Approved. R-7 is met. Steps 1 and 2 of [Environment changes](#environment-changes) are cleared for Barak to execute at their stated point, once he has approved the slice-3 diff (not yet recorded in this doc; that gate still stands).

### Rulings

| # | Point | Ruling |
|---|---|---|
| **ENV-1** | Advisors not run (DO open point 1) | **Accepted, for this migration only.** Both statements are `UPDATE`s of two values; no table, column, policy, grant, function, index or trigger changes, so a before/after advisor comparison cannot fail because of this change. A probe that cannot fail is not evidence (`env-change-protocol` step 5). Conditions: (a) each step's Evidence field says "Advisors not run: values-only DML, no catalog object changed (SA ruling ENV-1)", so the gap is recorded, not silent; (b) this is not a precedent for DDL, function bodies, grants, or DML on catalog or policy-bearing objects; (c) the `supabase-ops` §2 wording ("every migration apply") is unchanged here. A one-line carve-out for values-only DML is a separate skill follow-up, if TL wants one |
| **ENV-2** | Which rollback rule applies, and when the rollback may be pasted (DO open point 2) | **The known-undo case, but pasted only on SA's ruling.** The `supabase-ops` §4 data-rewriting branch exists because a rollback there restores the shape and not the rows. Here it restores the rows exactly: two scalar values captured by the pre-check, guarded to rows holding the new value; only `updated_at` is lost (see ENV-5). So this is **not** "No known undo", and the rollback may be pasted **in the same sitting**. It is still **not** pasted automatically on a checker `FAIL`: after a committed apply, a `FAIL` on C1 (row changed by hand, so the `UPDATE` matched nothing), C2, C4 or C5 is not caused by this migration, and the rollback would then only put the retired id back on the correct fallback row. Sequence: (a) migration error → nothing applied → DO re-runs the checker, no rollback (as the plan says); (b) checker `FAIL` → re-read the row once → stop, report the rows to SA and Barak → SA rules; if the ruling is rollback, Barak pastes `supabase/SQL Scripts/20261151_retired_claude_model_rows_rollback.sql` in the same sitting and DO re-runs the checker, which must show the 2b shape (C1–C3 `FAIL`, C4–C5 `ok`, 8 rows); (c) production does not start while staging is unresolved. DO's procedure already matches this; DO corrects the one sentence in "How to undo" that names the data-rewriting branch, when filling Evidence (wording only, not blocking) |

### Findings

| # | Finding | Result |
|---|---|---|
| **ENV-3** | Renumber 20261145 → 20261151 | ✅ Only the number changed. SA diffed the five files against the pre-renumber copies with `20261145` replaced by `20261151`: rollback, pre-check, checker and text test are identical. The migration differs only where QA's red-proof copy had the old-value predicate removed; the worktree file keeps the predicate SA approved. No stray `20261145` in the five files. `origin/main` (cd1fefe0) ends at 20261150. Text test plus number guard: 2 suites, 56/56 |
| **ENV-4** | Header timing vs plan; reader check | ✅ The migration header says case 1, before the slice-3 PR merges, after SA review and the user's diff approval, staging then production. That agrees with the plan and with the `supabase-ops` §4 timing test. SA re-ran the reader check on `origin/main` and `origin/production`: `getModelRoutingConfig` has no caller in `app/`, `lib/`, `components/` or `hooks/`, nothing there names `orchestrator_fallback_model`, and no `like('key', …)` prefix read covers it |
| **ENV-5** | Before-state of `updated_at` (Low, not blocking) | The rollback cannot restore `updated_at`, and the pre-check does not print it. DO records both rows' `updated_at` (one read-only select) in each step's Evidence, just before the paste |
| **ENV-6** | Two changes in one step | ✅ Accepted. One transaction, but each value has its own gate rows (C1/C2 and C3), so neither change hides behind the other's check |
| **ENV-7** | Number reservation (Low) | TL keeps 20261151 reserved in the coordination file until the PR merges. If main takes it after the paste, only the file name changes: the migration is idempotent and the ledger is not used |
| **ENV-8** | Plan complete enough for Barak | ✅ Per environment, Barak is told one thing: paste the full contents of `supabase/migrations/20261151_retired_claude_model_rows.sql` in the SQL editor of the staging Supabase project (then, separately, the production one) and run it once. He reports success, or the exact error text. DO runs everything else: the day-of pre-check and 2b checker on production, the checker after each paste (8 rows, C1–C5 `ok`, rows 7–8 equal pre-check rows 12–13), and the Evidence fields. Order: staging, then production only after staging reads all `ok`. Public-repo rule: environments named by role, no ref, URL or key text |

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-08 | Created | Dev workplan for the SA-approved requirement: slices 1+2 as one PR in two commits (29 + 5 file rows, plus one Q5-dependent row each), slice 3 as a separate migration package (6 files). C-1 counts listed, conversion pending Barak. C-2 thread-path read recorded. Findings F-1..F-8 raised for SA / TL. |
| 2026-12-08 | SA workplan review | Approved with changes R-1..R-7. F-1 widened: filter on the message, not the code (leftover retired constants surface as TS2551). F-2: Anthropic `availableModels` filtered to `ANTHROPIC_MODELS` values in the orchestration-config route (new S2-6, plus a test). F-3, F-4 (text-anchored exclusions), F-5 (patch safeguards), F-7, F-8 accepted. F-6: branch to `fix/retired-claude-model-defaults`. Slice-3 DB facts recorded (no `is_active`; `updated_at` on both tables); pre-check gains a gate on non-`medium` retired rows. Q5 and C-1 still with Barak |
| 2026-12-08 | Dev implemented | Branch renamed (R-6). Slices 1+2 implemented, including S2-6 (R-2) and both Q5 rows (Barak: yes). Slice-3 files written (migration 20261145, rollback, pre-check, checker, text test, `.gitattributes`). V-1: R-1 filter 6 → 0, no OOM. V-2 (a)(b)(c) empty. V-3: 705/706 tests pass, and the 1 failure also fails on HEAD. The build compiles, but page-data collection needs env this worktree does not have. Patches `slice1.patch` and `slice1-2.patch` saved (Commit Info). C-1 moved to slice 4 (placeholder, not started). New finding F-9 (`chatCompletionWithTools` does not exist) |
| 2026-12-08 | SA code review, slices 1–3 | Slices 1+2 approved for QA, reviewed from the frozen patches. Checked: mapping, catalogue, no retired id left outside group 3, C-4 followed transitively (0 of 687 client files reach the provider), R-1 (6 → 0), R-2 (the test goes red without the filter), the patches apply to a HEAD index, and the failures already on HEAD (IntentClassifier 1; lib/pilot 37 in 5 suites). Before RM: CR-1, an incremental `slice2.patch` so slice-4 edits stay out of commit 2; CR-2, `^claude-opus-4-5` added to the R-2 test regex. F-9 ruled out of scope (FU-7: the v3 two-stage path, reached only from the admin test page). C-1 is not a Fix Required (it is slice 4). Slice-3 SQL approved for the read-only pre-check and checker runs; the checker FAILs C1–C3 on today's values. The paste waits for R-7 and Barak's diff approval. SQ-1: sweep for `claude-opus-4-5` during the pre-check |
| 2026-12-08 | Dev implemented slice 4 | console→Pino in the 17 C-1 files, 384 → 0, no exceptions; logging only. Prompts, model output and user data are now logged as sizes, counts, keys or ids. Patterns copied from existing code (module `createLogger`, canonical `correlationId` + `requestLogger`, `clientLogger.child` on the two client pages). `check-logging-only-diff` loose mode: 16/17 identical, and the 17th differs only in the deliberate `logError` context (raw model output → length). tsc: per-file counts unchanged, and the +8 total is all `.next/types` build artefacts. Jest: 1,142/1,143 named and 414/451 pilot, both identical to the failures already there. `check:bos-llm-literals` 0. No test changed. `slice4.patch` saved (incremental on slices 1+2) and verified; RM commit 3 sequence added. CR-1 and CR-2 are slice-1/2 items, so they are not done here |
| 2026-12-08 | SA code review, slice 4 | Approved for QA. SA rebuilt the state (a HEAD export, then `slice1-2.patch`, then `slice4.patch`), which equals the worktree for all 17 files. SA read the full patch and re-ran Dev's checker against SA's own base, with the same result (loose 16/17; the 17th is the `logError` context, accepted). 0 `console.*` in all 17 files. SA's Jest run: 40 suites, 1,201/1,201 pass; all 604 logger mocks define `createLogger`. Patterns, sensitive-data handling, levels, the merged banners and rule 8 are all ✅. **CR4-1 (Medium, blocks commit 3):** `runAgentKit.ts:739` `arguments.length` can throw out of the parse catch, so use `?.length ?? 0` and regenerate `slice4.patch`. CR4-2 (NLCH `:67` `?.length`) and CR4-3 (dead `isDevEnv` in `parseAIResponse`) are optional |
| 2026-12-08 | QA report | Full QA of slices 1, 2 and 4 (and the slice-3 text guard) on the worktree, re-run after the CR4-1..3 edits. V-2 (a)(b)(c) 0 hits; `console.` in the 17 files 0 (HEAD 384). tsc: exit 2, no OOM, R-1 filter 0, no new diagnostic in touched files, both runs identical. Jest: 31 named suites 998/999, and lib/pilot 414/451; both match the failures already on HEAD. The 5 suites touching the CR4 files: 52/52. The migration text guard goes red on a mutated scratch copy (1/50). V-5 live probe through `AnthropicProvider.chatCompletion`: sonnet-4-6, opus-4-6 and haiku-4-5 return 200 with the model echoed; the `claude-3-5-haiku` control returns 404 `not_found_error`. The four named pickers are clean (source). Bug 1 (Medium, outside the inventory): `/admin/agent-generation-config` lists retired Claude ids from `ai_model_pricing`; SA to rule. Click-through owed after deploy |
| 2026-12-08 | Dev fixed QA Bug 1 (S2-7 + slice-4 addition) | TL confirmed the bug live in production (10 retired Claude ids). **Step A (S2-7, commit 2):** `agent-generation-config/route.ts` GET keeps an Anthropic `ai_model_pricing` row only if its `model_name` is a value of `ANTHROPIC_MODELS` (the R-2 pattern); other providers are unchanged; `ai_model_pricing`, `pricing.ts` and the page are untouched. New test `agent-generation-config/__tests__/availableModels.test.ts`, 3/3; against the unfiltered HEAD route in a scratch copy, 1 case goes red listing exactly the 10 live retired ids. `slice2-s27.patch` saved; it applies to a HEAD export alone and after `slice1.patch` + `slice2.patch`. **Step B (slice 4, commit 3):** the route's 5 `console.error` → `requestLogger.error` (`{ err }`, plus `settingKey` in the PUT loop); the page's 2 left (page not touched). `slice4-agc.patch` saved and shown to reproduce the worktree route. Jest: the new test and the R-2 test 6/6; `app/api/admin` 88 suites, 2,723/2,723. tsc: exit 2, no OOM, 1,800 `error TS` lines (the same total as QA's run), 0 in either touched file. RM sequence amended (Commit Info). SA to review S2-7 and 5.7 |
| 2026-12-08 | SA code review, S2-7 and 5.7 (task 5.8) | Approved. The S2-7 filter matches R-2, `available_models: models` is safe (it is always an array), and the test's fixture guard and "no retired one" case make it able to fail; SA's run of this test plus the R-2 test passed 6/6. The 5.7 logging follows the rules (context first, `{ err }`, no PII), with `requestLogger` defined in GET `:29` and PUT `:144`. SA replayed `slice1` → `slice2` → `slice2-s27` → `slice4` → `slice4-agc` on a HEAD export, and the route and test come out identical to the worktree, so the RM sequence is coherent. CR5-1 (Low, pre-existing): the PUT has no Zod schema or model check and calls Supabase directly; it goes to a follow-up |
| 2026-12-08 | QA re-test, Bug 1 | PASS. The agent-generation-config and orchestration-config `availableModels` tests: 2 suites, 6/6. Happy path (callable ids present, no retired id) and failure path (the openai row passes through) are both covered. Read in the code, the `modelsError` path still returns 200 with `available_models: []`; QA added no test, to keep `slice2-s27.patch` stable. 0 `console.` in the route. The sweep for other model pickers (`ai_model_pricing`, `claude-` and the catalogue readers) found no new bug: the pricing views show history legitimately, the BOS picker is openai-only, and every hardcoded Claude option is active. The NOT-USED `StepTestRunner` mock string is noted only. Final Status set to ready for commit, and the click-through owed after deploy gains `/admin/agent-generation-config` |
| 2026-12-08 | Renumbered slice 3; scratchpad paths removed (TL) | Main took 20261145–20261150 while this PR was open, so the slice-3 migration, rollback, text test, pre-check and checker headers and the `.gitattributes` block move to **20261151** (no remote branch or local worktree uses it; the migration text test and the number guard pass). The pre-check and checker results above are unaffected: only the number in comments and messages changed. Local scratchpad paths in this doc are now written as `<session scratchpad>/…`: the Windows backslash paths tripped the Tailwind CSS-escape guard in CI and named a local user folder in a public repo |
| 2026-12-08 | DO: Environment changes (R-7) + pre-apply runs | DO wrote Environment changes: 2 steps (staging, then production), timing case 1 (before merge, after SA review and Barak's diff approval), the checker as the probe, the data-rewriting rollback rule (stop and escalate on `FAIL`; the undo is known), and advisors not run for a values-only change (SA to confirm). Fresh read-only runs on both projects: pre-check 13 rows with gates `ok`; checker 2b 8 rows with C1–C3 `FAIL` and C4–C5 `ok`; SQ-1 `claude-opus-4-5` sweep 0 hits in both tables, with a control that shows the sweep can hit. Reader check on `origin/main` and `origin/production`: the only reader of `model_routing_config` is called from manual scripts only |
| 2026-12-08 | SA review: Environment changes (R-7) | Approved; steps 1 and 2 cleared for Barak once he approves the slice-3 diff. ENV-1: advisors not run is accepted for this values-only DML (recorded in Evidence, no precedent for DDL). ENV-2: a known undo, so the rollback may be pasted in the same sitting, but only on an SA ruling after a checker `FAIL`, never automatically. ENV-3: renumber verified, only the number changed (text test + number guard 56/56). ENV-4: header timing and reader check agree with the plan. ENV-5: record both rows' `updated_at` before each paste (Low). ENV-7: keep 20261151 reserved (Low) |
