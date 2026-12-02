# Workplan: Accounting for scheduled automation runs, slice X1-0 (tag each run's AI calls with the run)

> **Last Updated**: 2026-12-02

**Developer:** Dev
**Requirement:** [BUSINESS_OS_AUTOMATION_RUN_ACCOUNTING_REQUIREMENT.md](/docs/requirements/BUSINESS_OS_AUTOMATION_RUN_ACCOUNTING_REQUIREMENT.md): §12 (slice X1-0), §7 (user decisions and the scope lock), §18 (SA review 2026-12-01, binding), especially §18.1, §18.2, §18.3, §18.6 and §18.7
**Prior art:** slice 13's workplan `BUSINESS_OS_CREDIT_DEDUCTION_SLICE_13_WORKPLAN.md`, Part A ("13a-0"), with its SA workplan review, SA code review (CR-1) and QA report of 2026-11-03. It lives in an uncommitted worktree and was never merged. Read only.
**Branch:** `feature/bos-automation-run-accounting` (checked with `git branch --show-current`; base `origin/main` 2dd1186e). RM created it. Dev creates no branch and commits nothing.
**Date:** 2026-12-01
**Status:** Code Complete. SA conditions C-1 to C-9 folded in. Awaiting SA code review. C-10 met: the user answered Q-1 with A (accept) on 2026-12-02.

## Overview

X1-0 is the first slice of X-1, accounting for scheduled automation runs. It is **attribution only**. Every AI call a run makes already writes a `token_usage` row; X1-0 fills columns those rows already have, so each call says which run caused it: the run's grouping id (`session_id`, the pilot's session UUID), its agent id, its execution id, and the owner's account id where the call is recorded today against the platform account (`'system'`).

The calls themselves do not change: same calls, same models, same prompts, same timing, same cost, same stored memory content. No ledger write, no migration, no new `await`, nothing in `lib/pilot` compilation or the IR. Later slices depend on it: X1-2 pairs run rows by `session_id`, and X1-4b's usage scope counts a call only when its `sessionId` equals the run's grouping id.

One finding needs a ruling before the PR. Owners can read their own `token_usage` rows, and one owner page on screen (`/analytic`) groups those rows by agent; one owner-callable route also returns a cost-trend field that no screen renders (SA-K1). Attributing memory rows therefore changes how that page groups an owner's own memory cost (§5, Q-1).

## Table of Contents

- [1. Approved scope (quoted)](#1-approved-scope-quoted)
- [2. Verified as-built facts (2dd1186e)](#2-verified-as-built-facts-2dd1186e)
- [3. Logging (rule 3): per-file counts](#3-logging-rule-3-per-file-counts)
- [4. Implementation approach](#4-implementation-approach)
- [5. C-X1-c9: owner-visible readers of token_usage](#5-c-x1-c9-owner-visible-readers-of-token_usage)
- [6. Conditions: in X1-0 or deferred](#6-conditions-in-x1-0-or-deferred)
- [7. Files to create or modify](#7-files-to-create-or-modify)
- [8. Task list](#8-task-list)
- [9. Tests](#9-tests)
- [10. How QA verifies](#10-how-qa-verifies)
- [11. Must-nots](#11-must-nots)
- [12. Risks](#12-risks)
- [13. Open questions for SA](#13-open-questions-for-sa)
- [14. Estimate](#14-estimate)
- [15. Follow-ups (not in this slice)](#15-follow-ups-not-in-this-slice)
- [SA Review Notes](#sa-review-notes)
- [QA Testing Report](#qa-testing-report)
- [Commit Info](#commit-info)
- [Change History](#change-history)

---

## 1. Approved scope (quoted)

**SA's X1-0 row (§18.6), verbatim:**

> **X1-0** | Confirmed. Attribution only, through existing parameters. `lib/pilot`, `lib/memory` and `runAgentKit` changes are generic (rule 8). Consolidation and batch embeddings stay on the platform account | ≈ 1.25 d + agreed logging

**§12 contents of X1-0:** workflow AI steps, the memory summary and its embedding, user-memory extraction, the memory search embedding and the AgentKit memory path reached from the pilot carry the run's grouping id, agent, run and the owner (not `'system'`), through existing parameters (SQ-49 a, SA 2026-11-03). **Must not:** no ledger write, no cost or behaviour change, no migration, no owner-visible change; does not change when memory work runs.

> **Amended 2026-12-02 (user answer to Q-1: A, accept).** For X1-0, "no owner-visible change" reads: **nothing charged changes and no Business OS screen changes** (SA-4 wording). The agent platform app's `/analytic` page showing run memory cost under the agent that caused it, and the run's embedding calls on the owner, is accepted.

**SQ-49 (a):** filling ids on calls already recorded is attribution, not new tracking. `usageScope`'s mismatch rule is not relaxed.

**Conditions applied here (§18.7):**

> **C-X1-c8** | A source guard: nothing under `lib/pilot`, `lib/memory` or `lib/agentkit` imports from `lib/business-os/credits`, `lib/business-os/entitlements` or the AI action module | X1-0

> **C-X1-c9** | The X1-0 workplan checks every **owner-visible** reader of `token_usage` by account. Moving the run's embeddings from the platform account to the owner is expected to be admin-only (amendment 2026-11-03); confirm it, or name the reader | X1-0

**User decisions binding on this slice (2026-12-01):**

1. Tight focus, no scope widening. Anything else found goes to §15, never into the tasks.
2. Logging: convert to Pino only the `console.*` lines X1-0 actually changes; flag the remaining per-file counts as a follow-up; no whole-file conversion. This replaces slice 13's Part A0.
3. The user sees every diff before any commit and approves every PR open and merge.

**Platform design principles (rule 8).** The phase touched is the **DSL runtime** (`lib/pilot`'s step executor and run engine) plus the memory services and `runAgentKit` it calls. No V6 generation phase, no compiler or IR change. Nothing in the change knows about Business OS, a plugin or a product: the ids are values the run already holds, passed down through parameters.

---

## 2. Verified as-built facts (2dd1186e)

All read in this worktree on 2026-12-01. Line numbers are at 2dd1186e.

| # | Fact | Where |
|---|---|---|
| A-1 | `CallContext` already has `sessionId`, `agent_id`, `execution_id`. The provider writes them to `token_usage` and reports `sessionId` to the usage scope | `lib/ai/providers/baseProvider.ts:6-17`, `:123`, `:134-135`, `:165-166`, `:178`, `:190-191`, `:210-211` |
| A-2 | A non-UUID `user_id` (such as `'system'`) is recorded against the platform account, with a `warn`. A non-UUID `session_id` is recorded as null, with a `warn` | `lib/analytics/aiAnalytics.ts:129-145` |
| A-3 | The usage scope counts a call only when `call.sessionId === scope.groupId`; otherwise it is left out with one `warn`. The only scope opener in production code is the AI action module, and no Business OS path runs a pilot | `lib/ai/usageScope.ts:94`, `:127-133`; `lib/business-os/llm/aiActionAudit.ts` |
| A-4 | Workflow AI steps (`callLLMDirect`, `feature: 'ai_processing'`) record owner, `agent_id`, `execution_id`, **no `sessionId`**. Three callers, all holding the run's `ExecutionContext` | `lib/pilot/StepExecutor.ts:2261-2271`; method `:2118`; callers `:1958`, `:2387`, `:2499` |
| A-5 | The pilot's `runAgentKit` calls (decision and extraction steps) already pass `context.sessionId` and `context.executionId` | `StepExecutor.ts:2005-2012`, `:6287-6296` |
| A-6 | Plugin placeholder rows (`feature: 'pilot'`) already carry `session_id` and `execution_id` (K-1) | `StepExecutor.ts:1085-1092` |
| A-7 | The pilot's session id is `sessionId || crypto.randomUUID()`, set before the execution row, and held on `ExecutionContext.sessionId` | `lib/pilot/WorkflowPilot.ts:209`, `:517-521`; `lib/pilot/ExecutionContext.ts:37`, `:164` |
| A-8 | `executionId` is assigned before memory loads: `createExecution` at `:493`, memory load at `:635`. A disabled memory config skips the load only | `WorkflowPilot.ts:493`, `:623-635` |
| A-9 | Post-run memory work is fire-and-forget: `summarizeForMemory` at `:757` (main path) and `:3272` (resume path); user-memory extraction at `:769-776` (main path only). Both build their inputs inside `summarizeForMemory` (`:2544-2574`) or inline | `WorkflowPilot.ts` |
| A-10 | `MemorySummarizer` has four `memory_system` contexts: `summarizeExecution` `:152-159` (owner only, no `agent_id`); `generateEmbeddingsBatch` `:676-681` (`'system'`, no caller in `lib/` or `app/`); `generateEmbedding` `:781-786` (`'system'`, called by consolidation `MemoryConsolidationScheduler.ts:196`); `generateEmbeddingAsync` `:868-873` (`'system'`, called fire-and-forget from `:221` after every run summary). Only the first and last are on the run path | those lines; grep |
| A-11 | `UserMemoryService.extractMemoriesFromExecution(userId, agentId, executionId, …, agentDescription?)` builds a context with the owner only | `lib/memory/UserMemoryService.ts:181-209` |
| A-12 | `MemoryInjector.buildMemoryContext(agentId, userId, currentInput)` calls the private `getSemanticMemories` (`:92-97`), whose context records `userId: 'system'` | `lib/memory/MemoryInjector.ts:71-75`, `:290-305` |
| A-13 | `runAgentKit` runs its own memory path on every call: the load at `:297` (raced against 3 s), the fire-and-forget `summarizeExecutionAsync` at `:695-706`, defined at `:988-1046`. The summary input stores a made-up `execution_id: uuidv4()` (`:1008`), which also goes to the extraction (`:1040`). Parameters `sessionId` and `executionId` exist (`:154-155`) | `lib/agentkit/runAgentKit.ts` |
| A-14 | `runAgentKit` callers: the pilot (A-5, both ids), and the AgentKit branches of run-agent, `process-queue` and the sentinel webhook (session id, no execution id) | `app/api/run-agent/route.ts:404-407`; `app/api/cron/process-queue/route.ts:246`; `app/api/sentinel/webhook/[agentId]/route.ts:411` |
| A-15 | Five seconds after a completed pilot run, `TokenReconciliationService.reconcileExecution` sums **every** `token_usage` row with the run's `execution_id` and compares it with `agent_executions.logs.tokensUsed`. Above 5 % it writes `TOKEN_DISCREPANCY_DETECTED` at `critical`, `entityType: 'execution'`, on the owner's `user_id`. `execution` is `'owner'` in the owner-visibility map, so the entry reaches the owner's `/monitoring`. The select has no `feature` column today. **This is slice 13's CR-1, still present** | `WorkflowPilot.ts:870-894`; `lib/services/TokenReconciliationService.ts:77-107`, `:180-190`; `lib/audit/ownerVisibility.ts:44` |
| A-16 | On completion and on failure, `StateManager` calls `aggregate_execution_model_usage`, which sums `token_usage` by `execution_id` into `agent_executions.total_cost_usd`, `primary_model` and `models_used` | `lib/pilot/StateManager.ts:582`, `:765`; `supabase/migrations/20260629_execution_model_tracking.sql:92-160` |
| A-17 | No file under `lib/pilot`, `lib/memory` or `lib/agentkit` (tests included) imports anything from `lib/business-os`. The C-X1-c8 guard is green on day one | grep, no hits |
| A-18 | Guards that read the touched files: `workflowPilotLogging.guard.test.ts` (G-1 no `console` in WorkflowPilot; G-3 no content source in log arguments), `noCallerControlledDebugPath.guard.test.ts` (the `execute(` signature keeps 12 parameters), `tierLiteral.forbidden.test.ts` (WorkflowPilot pinned at 1), `theOwnerReadsTheCause.test.ts`. X1-0 adds no log line and no parameter to `execute` | `lib/pilot/__tests__/`, `lib/business-os/entitlements/__tests__/tierLiteral.forbidden.test.ts:71`, `lib/execution/__tests__/theOwnerReadsTheCause.test.ts` |
| A-19 | Every touched file is CRLF throughout | line count equals CRLF count |
| A-20 | Not on the X1-0 list, and still without a session id on a run (C-X1-c3): `orchestration` (`BaseHandler.ts:562-566` owner, agent, execution; `IntentClassifier.ts:192-196`, `:717-721` and `CompressionService.ts:229-230` on the platform account), `business_insights` (`BusinessInsightGenerator.ts:560-567`, owner and agent), `plugin_execution` (`chatgpt-research-plugin-executor.ts:135-139`, `'system'`) | those lines |

**What changed since slice 13's Part A was planned (base 7c0b328b):** `MemorySummarizer.ts` and `WorkflowPilot.ts` now log through Pino; every line number moved; `StepExecutor.ts`'s three commented-out `console` lines are gone. The approach, the call sites and CR-1 all still hold.

---

## 3. Logging (rule 3): per-file counts

Counted with a `console.(method)` text match, each hit then checked by hand.

| File | `console.*` live calls | By level | Lines X1-0 changes that hold a `console.*` call |
|---|---|---|---|
| `lib/pilot/WorkflowPilot.ts` | **0** (1 text match at `:284` is a comment) | — | 0 |
| `lib/pilot/StepExecutor.ts` | **27** | log 23, warn 3, error 1 | 0 |
| `lib/memory/MemorySummarizer.ts` | **0** | — | 0 |
| `lib/memory/UserMemoryService.ts` | **16** | log 6, error 10 | 0 |
| `lib/memory/MemoryInjector.ts` | **10** | log 6, error 3, warn 1 | 0 |
| `lib/agentkit/runAgentKit.ts` | **75** | log 54, error 13, warn 8 | 0 |
| `lib/services/TokenReconciliationService.ts` | **0** | — | 0 |
| New files (§7) | 0 | — | — |

**Plan:** no `console.*` line is on an edited line, so X1-0 converts none. If an edit does land on a `console.*` line, Dev converts that line only (context first, `{ err }` for errors, no user content) and lists it in the PR. The remaining counts (StepExecutor 27, UserMemoryService 16, MemoryInjector 10, runAgentKit 75: 128 calls) are flagged as follow-up F-1. The SA recount (XSQ-10) gave WorkflowPilot 210; #724 converted it since.

---

## 4. Implementation approach

**One small type carries the run's ids, passed through existing call parameters.** No global lookup and no AsyncLocalStorage (SQ-49 a). This is slice 13's approach, which SA approved and code-reviewed on 2026-11-03.

**File:** `lib/memory/runCallAttribution.ts` (new, zero imports)

```typescript
/** The run a memory call belongs to. Passed explicitly; never looked up. */
export interface RunCallAttribution {
  sessionId?: string;
  executionId?: string;
}

/** The CallContext fields that tie a call to its run. Absent stays absent. */
export function runCallFields(a: RunCallAttribution | undefined): { sessionId?: string; execution_id?: string } {
  return {
    ...(a?.sessionId ? { sessionId: a.sessionId } : {}),
    ...(a?.executionId ? { execution_id: a.executionId } : {}),
  };
}
```

**Rules:**

- A call context's `sessionId` and `execution_id` come **only** from the attribution object, never from `SummarizationInput.execution_id`. On the AgentKit path that field is the made-up `uuidv4()` stored in run memories (A-13), and it stays as it is.
- `agent_id` comes from the agent id the method already receives. `userId` comes from the owner id the method already receives.
- An unattributed caller (the manual scripts, consolidation) writes exactly what it wrote before, except that the search embedding takes the `userId` its caller already passes (§13 Q-6).
- `CallContext`, the provider, `aiAnalytics` and `usageScope` are not changed.
- The reconciliation (A-15) leaves `feature = 'memory_system'` rows out of its compared total and still reports them in `breakdown.memoryTokens`. Before X1-0 no memory row carried an `execution_id`, so this gives exactly the result it gave before. It is keyed on a feature name the platform already uses, not on Business OS. (Slice 13 CR-1, SA re-check 2026-11-03.)
- Code comments name the slice as "X-1 slice X1-0" and say why, never "slice 13a-0".

**Porting.** Slice 13's Part A code (75 insertions, 18 deletions across seven files, plus six test suites) is a reference only. It was written against 7c0b328b, so Dev re-applies each change by hand on today's files and never applies the old diff.

---

## 5. C-X1-c9: owner-visible readers of token_usage

**Result: the shift is not admin-only.** Owners can read their own rows: RLS policy `token_usage_owner_select` (`supabase/migrations/20261057_rls_disabled_tables_slice2b_token_usage.sql:159`). One owner page on screen, `/analytic`, reads them by account and groups them by agent, so it changes. One owner-callable route (`system-overview`) also returns a cost-trend field whose only renderer is not mounted on any screen (SA-K1, corrected 2026-12-01). SA's assumption is therefore not confirmed, and the readers are named below.

| Reader | Owner-visible? | Keyed on | Effect of X1-0 |
|---|---|---|---|
| `/analytic` page: `app/(protected)/analytic/page.tsx` via `lib/hooks/useAnalyticsData.ts:27-51` (browser client, all the owner's rows), grouped by `lib/utils/analyticsHelpers.ts:308-335` (`agent_id`, else `session_id`, else a system bucket). Linked from `app/(protected)/layout.tsx:559` | **Yes** | `user_id` | **Changes.** (a) Each run's embedding calls now appear on the owner, with their cost: two per run (search, summary), plus two more for each AgentKit-routed step, because each `runAgentKit` call runs its own memory cycle (SA-K2). (b) Memory summary and extraction rows move from the "system operation" bucket to the agent that caused them. Any session or agent id on those rows moves them, so this cannot be avoided by tagging fewer fields |
| `system-overview` cost trends: `app/api/v2/analytics/system-overview/route.ts:60` → `SystemAnalyticsService.getCostTrends` (`lib/services/SystemAnalyticsService.ts:362-400`) | **Not on any screen** (SA-K1). The route is owner-callable and returns `costTrends`, but its only renderer, `components/v2/analytics/AnalyticsDashboard.tsx` (`CostTrendsChart`), is imported nowhere; the `/v2/analytics` page defines its own component, and `ValueDelivered` does not read the field | `user_id` | **The JSON field changes; no screen does.** Rows with an `agent_id` count as "execution" cost, other rows as the "plugin" fallback. Memory rows move from the fallback to execution, and the embedding rows appear |
| `TOKEN_DISCREPANCY_DETECTED` audit entry (A-15) | **Yes** (`/monitoring`) | `execution_id` | **Would change** without the reconciliation fix: most memory-enabled runs would gain a new critical entry. **Neutralised by T-8** |
| `SystemAnalyticsService.getHeroMetrics` (`:225-246`) | Yes | `agent_executions.logs` | Unchanged: does not read `token_usage` |
| Owner Credits card (`app/api/business-os/usage/route.ts`) | Yes | the credit ledger | Unchanged: reads no `token_usage` |
| `/api/agents/[id]/executions?includeTokens=true` → `ExecutionRepository.getTokenUsageByExecutionIds` (`lib/repositories/ExecutionRepository.ts:115-129`) | Reachable by the owner | `execution_id` | Would now include memory rows. **No caller passes `true`**: the agent page passes `false` (`app/v2/agents/[id]/page.tsx:338`, `:467`). Latent only (F-6) |
| Agent intensity (`lib/utils/updateAgentIntensity.ts:365-368`, `:447-450`; `app/api/agents/[id]/intensity/route.ts:170-173`) | Yes | `agent_id` + `activity_type` | Unchanged: filters `agent_execution` or `agent_creation` |
| Chat budget (`lib/business-os/bizql/telemetry/ChatBudget.ts:160-163`) | Indirect | `feature` + `user_id` | Unchanged: the chat feature only |
| Agent creation (`app/api/create-agent/route.ts:356-372`) | Indirect | `session_id` + `activity_type` | Unchanged: creation sessions and creation activity types only |
| Data export (`lib/business-os/purge/descriptors.ts:1515`) | Would be | — | Unchanged: `token_usage` is excluded from the export |
| `agent_executions.total_cost_usd`, `primary_model`, `models_used` (A-16) | **No** | `execution_id` | Changes (in-run memory rows join the sum). Readers are admin-only: `app/admin/users/components/AllProductsUsage.tsx:57`, `app/api/admin/users/[id]/stats/route.ts`. No owner page reads these columns |
| Admin readers: `AdminTokenUsageAnalyticsRepository` (`/admin/ai-cost`), `TokenUsageRepository` and all its callers (header `:8-34`, admin routes and the leak-check cron), `/api/admin/token-usage*`, `/api/admin/dashboard`, `/api/admin/ais-config`, `/admin/learning-system`, `business_os_usage_summary` (admin LLM usage report only) | No | various | Expected admin-only shifts (amendment 2026-11-03): run-path embedding cost moves from the platform account to its owner. The leak check reads `business-os-*` features only and is unaffected |

`lib/utils/usageTracker.ts` reads `token_usage` but has no importer. The SQL comment on `business_os_usage_summary` (`supabase/migrations/20260929_usage_summary.sql:88`) says it feeds "the Business OS credits card"; the card reads the ledger, so the comment is stale (F-3).

**What this means.** The one affected page, `/analytic`, belongs to the agent platform app. It now shows the owner's own run memory cost grouped under the agent that caused it, plus small embedding calls that were recorded against the platform account before: two per run, plus two per AgentKit-routed step (SA-K2). The figures become more accurate, but they are owner-visible, and the user's decision says "no owner-visible change". This goes to SA as **Q-1** and, through TL and BA, to the user. Dev does not decide it. **The user answered A (accept) on 2026-12-02.**

---

## 6. Conditions: in X1-0 or deferred

| Condition / ruling | Where | Why |
|---|---|---|
| SQ-49 (a), SA amendment 2026-11-03 (summariser embedding, AgentKit memory path; consolidation and batch stay on the platform account) | **X1-0** | The slice itself |
| **C-X1-c8** (import guard) | **X1-0** (T-10b) | SA's table gates it on X1-0. It costs one test file, is green on day one (A-17), and protects every later slice |
| **C-X1-c9** (reader check) | **X1-0** (§5) | Done in this workplan; outcome is Q-1 |
| XSQ-10 (recount), XSQ-11 (re-verify) | **X1-0** (§2, §3) | Re-taken at 2dd1186e |
| Slice 13 SA rulings W13-6 (AgentKit path; stored id unchanged), W13-7 (zero-import module; batch/single embeddings stay; no `lib/business-os` import), W13-9 (no `await`, no timing change), W13-12 (no network), CR-1 (reconciliation) | **X1-0** | Re-verified against today's code (§2). Needed for the slice to be correct, not a widening |
| **C-X1-c3** (session id into `orchestration`, `plugin_execution`, `business_insights` calls) | **Deferred to X1-4b** | SA's §18.7 gates it on X1-4b, and §18.6 sizes it into X1-4b. It touches `lib/orchestration` (`BaseHandler.ts` 28 `console.*`, `CompressionService.ts` 7), `lib/pilot/insight` (`InsightAnalyzer.ts` 5) and `lib/server` (research plugin, 1), none on the §12 X1-0 list. Pulling it in would widen the slice against the scope lock. Its only requirement is to land before X1-4b goes live. See Q-3 for AC-X1-1's wording |
| C-X1-c2 (the post-run promise) | X1-4b | X1-0 must not change when memory work runs |
| XSQ-2 (grouping id on the manual route) | X1-4b | X1-0 uses whatever session id the pilot already has |
| C-X1-c1 (database read) | Before X1-3 | A read, not code |
| C-X1-c4 (SQ-55 feature guard) | X1-1 | Different guard, owned by the definition module |
| C-X1-c5, C-X1-c6, C-X1-c7 | X1-4b / X1-5 | Scheduler and route wiring |
| C-X1-c10 | BA | Requirement fold-ins |

---

## 7. Files to create or modify

| File | Action | Change |
|---|---|---|
| `lib/memory/runCallAttribution.ts` | create | The type and `runCallFields` (§4). Zero imports |
| `lib/pilot/StepExecutor.ts:2261-2271` | modify | `callLLMDirect` context adds `sessionId: context.sessionId`. Covers its three callers |
| `lib/memory/MemorySummarizer.ts:29-45` | modify | `SummarizationInput` gains optional `attribution?: RunCallAttribution` |
| `lib/memory/MemorySummarizer.ts:152-159` | modify | `summarizeExecution` context adds `agent_id: input.agent_id` and `...runCallFields(input.attribution)` |
| `lib/memory/MemorySummarizer.ts:221`, `:855-873` | modify | `generateEmbeddingAsync(memoryId, memory, owner)` with `owner = { userId, agentId, attribution }` from the input. Context: `userId: owner.userId` (was `'system'`), `agent_id`, `...runCallFields`. Private method, one caller |
| `lib/memory/MemorySummarizer.ts:676-681`, `:781-786` | **unchanged** | Batch and consolidation embeddings: not caused by a run |
| `lib/memory/UserMemoryService.ts:181-209` | modify | Trailing optional `attribution?`. Context adds `agent_id: agentId` and `...runCallFields(attribution)` |
| `lib/memory/MemoryInjector.ts:71-75`, `:92-97`, `:290-305` | modify | `buildMemoryContext(agentId, userId, currentInput, attribution?)`. The private `getSemanticMemories` gains `userId` and `attribution` after `threshold`. Context: `userId` (was `'system'`), `agent_id: agentId`, `...runCallFields` |
| `lib/pilot/WorkflowPilot.ts:635` | modify | `buildMemoryContext(…, { sessionId: finalSessionId, executionId })` |
| `lib/pilot/WorkflowPilot.ts:769-776` | modify | `extractMemoriesFromExecution(…, { sessionId: context.sessionId, executionId })` |
| `lib/pilot/WorkflowPilot.ts:2560-2574` | modify | The `summarizeExecution` input adds `attribution: { sessionId: context.sessionId, executionId }`. Covers both callers (`:757`, `:3272`) with no signature change |
| `lib/agentkit/runAgentKit.ts:297`, `:695-706`, `:988-1046` | modify | `buildMemoryContext(…, { sessionId, executionId })`. `summarizeExecutionAsync` gains a trailing `attribution` and passes it to `summarizeExecution` (input field) and `extractMemoriesFromExecution` (trailing argument). The stored `execution_id: uuidv4()` (`:1008`) and the id passed to the extraction (`:1040`) stay |
| `lib/services/TokenReconciliationService.ts:77-107` | modify | Select `feature` too. `memory_system` rows go into `breakdown.memoryTokens` and stay out of `tokenUsageTotal` |
| Tests (§9) | create | Seven suites and two guards |

**Not touched:** when memory work runs (`WorkflowPilot.ts:750-787`, `:3265-3280`, `runAgentKit.ts:695-706` keep their shape); `pilot.execute`'s signature; `usageScope.ts`; `baseProvider.ts`; `aiAnalytics.ts`; compilation and IR; the scheduler; run-agent; orchestration, insights and the research plugin (C-X1-c3, X1-4b).

---

## 8. Task list

- [x] ✅ **T-0** Confirm the branch (`git branch --show-current`) and base (`git log -1`). Re-run the §3 counts and paste them in the PR. Files: none.
- [x] ✅ **T-1** Add `runCallAttribution.ts` and its unit test. Files: `lib/memory/runCallAttribution.ts`, `lib/memory/__tests__/runCallAttribution.test.ts`.
- [x] ✅ **T-2** `callLLMDirect`: add `sessionId`. Files: `lib/pilot/StepExecutor.ts`.
- [x] ✅ **T-3** `MemorySummarizer`: the input field, the summary context, the async embedding's owner and ids. Files: `lib/memory/MemorySummarizer.ts`, `lib/memory/__tests__/MemorySummarizer.attribution.test.ts`.
- [x] ✅ **T-4** `UserMemoryService`: trailing `attribution`. Files: `lib/memory/UserMemoryService.ts`, `lib/memory/__tests__/UserMemoryService.attribution.test.ts`.
- [x] ✅ **T-5** `MemoryInjector`: trailing `attribution`; the search embedding on the owner. Files: `lib/memory/MemoryInjector.ts`, `lib/memory/__tests__/MemoryInjector.attribution.test.ts`.
- [x] ✅ **T-6** `WorkflowPilot`: the three call sites. Files: `lib/pilot/WorkflowPilot.ts`.
- [x] ✅ **T-7** `runAgentKit`: the memory path. Files: `lib/agentkit/runAgentKit.ts`, `lib/agentkit/__tests__/runAgentKit.memoryAttribution.test.ts`.
- [x] ✅ **T-8** Reconciliation: memory rows out of the compared total. Files: `lib/services/TokenReconciliationService.ts`, `lib/services/__tests__/TokenReconciliationService.memoryRows.test.ts`.
- [x] ✅ **T-9** `StepExecutor` unit test, if a cheap construction is possible; otherwise the guard covers it (§9). Files: `lib/pilot/__tests__/callLLMDirect.attribution.test.ts` (only if cheap). **Not written:** `callLLMDirect` is private and `StepExecutor` is not cheap to construct, so T-10a's L-1 rule covers its one `ai_processing` literal (owner, `agent_id`, `sessionId`), as §9 allows.
- [x] ✅ **T-10a** The run-path attribution guard. Files: `lib/pilot/__tests__/runCallAttribution.guard.test.ts`.
- [x] ✅ **T-10b** The C-X1-c8 import guard. Files: `lib/pilot/__tests__/theEngineImportsNoCredits.guard.test.ts`.
- [x] ✅ **T-11** Gates: the new suites; `npm run test:bos-llm` (usage-scope suites green and unedited); the `lib/pilot lib/memory lib/agentkit lib/execution lib/services lib/ai/__tests__` sweep, de-duplicated against main (only quarantined suites in `.github/ci/jest-quarantine.json` may fail); full `npx tsc --noEmit` on the real `tsconfig.json`, filtered to touched files and checked for an OOM crash; `npm run build`; `npm run lint`. No `npm install`. Files: none.
  **Results (2026-12-02):** new suites 8/8, 73 tests, green (with `aLostRaceKeepsItsMemory`: 9 suites, 76 tests). `test:bos-llm` 23 suites / 636 tests green. `test:bos-entitlements` 360 suites / 10,366 tests green. Sweep (`lib/pilot lib/memory lib/agentkit lib/execution lib/services lib/ai/__tests__`): 142 suites, 131 pass, 11 fail; 9 are quarantined, the other 2 are the Windows-only CRLF scans in F-10, which read no X1-0 file. Full `tsc --noEmit` (12 GB heap, no OOM, diagnostics printed to the end): no error on any changed line; touched files show only the pre-existing F-4 / F-11 errors; both scripts (Q-6) clean. ESLint on touched and new files: 0 errors on changed lines (10 pre-existing errors, F-9); new files 0 errors, warnings only (`any` in test mocks). `npm run build` with CI's placeholder env from `build.yml`: green, 331/331 pages (without env it compiled, then stopped collecting page data on missing Supabase vars, as CI's comment predicts). Tailwind CSS-escape guard green.
- [x] ✅ **T-12** PR evidence: `git diff --stat`; the grep showing no `await` added or removed (`git diff -- lib/pilot lib/memory lib/agentkit lib/services/TokenReconciliationService.ts` filtered on changed lines holding `await`); CRLF kept on every file; the expected admin shifts (R-2); Q-1's outcome. Files: none.
  **Evidence (2026-12-02):** `git diff --stat`: 7 files, 105 insertions, 19 deletions, plus 1 new source file and 8 new test files. No changed line holds `await` or `console`. CRLF kept: every modified file is CRLF on every line in the working tree; new files are LF (the repo stores LF). §3 recount unchanged: WorkflowPilot 0 live (1 comment), StepExecutor 27, MemorySummarizer 0, UserMemoryService 16, MemoryInjector 10, runAgentKit 75, TokenReconciliationService 0. Q-1: A, accept.

### Implementation notes (Dev, 2026-12-02)

How the conditions were folded in, and where the code differs from the plan text:

| # | Note |
|---|---|
| N-1 | **T-6** passes `context.sessionId` / `context.executionId` at all three `WorkflowPilot` sites (SA's optimisation suggestion), rather than `finalSessionId` at the memory load. Same values: the context is built from `finalSessionId` and `executionId` just before |
| N-2 | **T-8 (Q-2):** the `memory_system` check runs first and returns without adding to the compared total. The old `activity_type === 'memory_summarization'` branch is removed, as SA ruled (subsumed). Only `MemorySummarizer` writes that activity type, under `memory_system`, so nothing else moves bucket |
| N-3 | **T-10a exemptions** are keyed on file plus `activity_type` (`batch_embedding`, `single_embedding`), which are the two named `MemorySummarizer` methods' contexts. A test pins that exactly those two are exempt |
| N-4 | **C-4:** literal bounds come from the shared `extractBracedBody`, called on the literal with an empty `()` placed in front, so the literal is read as the "body". No second brace scanner. The literal is found by stepping back over `{` positions on the `blankStringLiterals` scaffold until one encloses the hit. Call bounds use `matchParen`. Comments are removed with `stripComments`, which leaves strings intact |
| N-5 | **C-2 / C-3:** pins and planted samples as conditioned: the `summarizeExecution(` pin is proved not to match `summarizeExecutionAsync(`; the summary check reads the first argument's object literal (inline, or the variable's literal), and a second-argument attribution is proved not to count; each guard has a CRLF sample, and each real file is also scanned as a CRLF copy with identical verdicts. No word-boundary or digit escape in any regex (checked with a grep for a backslash before a hex digit) |
| N-6 | **C-5:** the `runAgentKit` suite was built inside the timebox. Mocked seams, each explicit: `./agentkitClient`, `./convertPlugins`, `@/lib/server/plugin-executer-v2`, `@/lib/ai/providerFactory`, `@/lib/ai/providers/openaiProvider`, `SystemConfigService`, `MemoryConfigService`, `AuditTrailService` (with `log`), `@supabase/supabase-js`. Each test asserts the run succeeded and every expected call happened, so nothing passes on a failed call |
| N-7 | **C-6 / C-7:** covered in `MemorySummarizer.attribution.test.ts` (identical `messages`, no attribution in the stored row) and `TokenReconciliationService.memoryRows.test.ts` (batch path through `reconcileExecution`; a run with no memory rows gives the pre-change result) |
| N-8 | The new test files without imports carry `export {}`, so their top-level names do not collide with other script-style test files under the full typecheck |
| N-9 | **C-X1-c8 guard:** minimum non-test file counts per root are pinned well below today's (40 / 4 / 40), so an empty walk fails and ordinary file moves do not |
| N-10 | **Q-6:** `tsconfig.json` includes `**/*.ts`, so the full typecheck covers both scripts. No error is reported in either |

---

## 9. Tests

No test reaches the network (`tests/jest-no-network.ts`). Every provider and Supabase seam is mocked: `jest.mock('@/lib/ai/providerFactory')`, `jest.mock('@supabase/supabase-js')` for `MemorySummarizer`'s own client, `jest.mock('@/lib/supabaseServer')`; `MemoryConfigService` and `AuditTrailService` stubbed (with a `log` method, so the bounded audit flush cannot crash on the mock). `ALLOW_TEST_NETWORK` is never set.

| Test | Proves |
|---|---|
| `runCallAttribution.test.ts` | Both ids give both fields. Absent, empty or `null` gives no key at all. One id gives exactly one key. The module has zero imports (matches `import`, `require(`, `import(`) |
| `MemorySummarizer.attribution.test.ts` | With attribution: the chat context has `sessionId`, `agent_id`, `execution_id` and the owner; the async embedding context has the owner (never `'system'`) and the same ids. The ids come from `attribution`, not from `input.execution_id` (an input with a different `execution_id` proves it). Without attribution: no `sessionId` or `execution_id` key. The stored memory row's fields are the same as before |
| `UserMemoryService.attribution.test.ts` | Same for the extraction context. The existing seven-argument call behaves as before |
| `MemoryInjector.attribution.test.ts` | Semantic search on: the embedding context carries the owner and the ids. Search off, or no input: no embedding call. The three-argument call works, with the caller's `userId` |
| `runAgentKit.memoryAttribution.test.ts` | Through the real `runAgentKit`, summariser and extractor (fake timers, because the 3 s memory-race timer is never cleared): the load, summary, embedding and extraction contexts carry `sessionId` and `executionId` from the parameters; the summary context's `execution_id` is the parameter, not the stored uuid; with no `executionId` (the route branches), only `sessionId` is set |
| `TokenReconciliationService.memoryRows.test.ts` | The select includes `feature`. Step rows equal to `logs.tokensUsed` plus `memory_system` rows: reconciled, no audit call, memory shown in the breakdown. Control: a step-row excess still flags once, at `critical`. Fails against today's file |
| `runCallAttribution.guard.test.ts` (source guard, T-10a) | In `StepExecutor.ts`, `MemorySummarizer.ts`, `UserMemoryService.ts`, `MemoryInjector.ts` and `runAgentKit.ts`, with comments stripped by the shared `stripComments`: every object literal holding `feature: 'memory_system'` or `feature: 'ai_processing'` has no `userId: 'system'`, and has `sessionId` or `...runCallFields(`. The only exceptions are the two named `MemorySummarizer` methods (A-10), each with its reason. Each call site of `buildMemoryContext(`, `summarizeExecution(` and `extractMemoriesFromExecution(` in `WorkflowPilot.ts` and `runAgentKit.ts` passes an attribution, and the number of call sites per file is pinned at 1, so a new site fails. Literal counts pinned (memory 6 sites across the files, `ai_processing` 1), so a rule that matches nothing fails. A planted sample of each violation is matched first |
| `theEngineImportsNoCredits.guard.test.ts` (C-X1-c8, T-10b) | Walks every non-test `.ts` / `.tsx` file under `lib/pilot`, `lib/memory` and `lib/agentkit`. Collects every module specifier from static `import … from`, `export … from`, `import(` and `require(`, resolves relative ones against the file, and fails on any that lands in `lib/business-os/credits/`, `lib/business-os/entitlements/` or `lib/business-os/llm/aiActionAudit`. Planted samples (an alias import, a relative import, a dynamic import, a type-only import) are matched first. Pins a minimum file count per root, so an empty walk fails |
| Existing suites, unedited | `lib/ai/__tests__` usage-scope suites, `lib/business-os/llm/__tests__`, `lib/pilot/__tests__` (including `workflowPilotLogging.guard`, `noCallerControlledDebugPath.guard`), `lib/memory/__tests__/aLostRaceKeepsItsMemory.test.ts`, `lib/execution/__tests__`, `tierLiteral.forbidden.test.ts` |

Guard regexes use no word-boundary or digit escape: a backslash before a hex digit in a file Tailwind scans breaks `next build`. Negated character classes and lookarounds do the same job, as in `workflowPilotLogging.guard.test.ts`. `callLLMDirect` is private and `StepExecutor` is heavy to build, so T-10a covers it unless T-9 finds a cheap construction.

C-X1-c8's guard names the entitlements module as a path string only and imports nothing from it, and test files are exempt from the registration rule. `npm run test:bos-entitlements` is still run once at T-11, as the skill asks of any change near the module.

---

## 10. How QA verifies

**Before deploy:** every suite in §9; the T-11 gates; the no-`await` grep; one read of the diff confirming that only context fields, trailing parameters and the reconciliation total changed. A live pilot run needs real provider keys and the database, so it is not run locally. The real-run evidence comes from the production checks.

**Production, read-only, after the deploy time T that RM records.** QA runs these. `<platform account id>` is the value `platformAccountId()` returns. Each looks for violations, and query 0 first proves there is something to look at.

**C-9: schema-check before use.** QA confirms every table and column named below against the live schema first (`business-os-schema-check` skill) and states the ref checked. Dev changed `workflow_executions.created_at` to `started_at`, because that is the column the pilot writes (`lib/pilot/StateManager.ts`, `createExecution`, sets `started_at`; `ExecutionRepository` orders on it). Dev did not run a live check: the repo's migrations are not proof (skill rule 1), so QA's check is still required. Query 1's exemption list stays `batch_embedding` and `single_embedding` only; `async_embedding` must be attributed.

```sql
-- 0. Precondition: the window has runs and attributed memory rows.
select
  (select count(*) from workflow_executions where started_at > 'T') as pilot_runs,
  (select count(*) from token_usage
     where feature = 'memory_system' and execution_id is not null and created_at > 'T') as attributed_memory_rows;

-- 1. Run-path memory / ai_processing rows with no session, or on the platform account.
select tu.feature, tu.component, tu.activity_type, tu.user_id, tu.agent_id,
       tu.execution_id, tu.session_id, tu.created_at
from token_usage tu
where tu.feature in ('memory_system', 'ai_processing')
  and tu.created_at > 'T'
  and coalesce(tu.activity_type, '') not in ('batch_embedding', 'single_embedding')
  and (tu.session_id is null
       or tu.user_id = '<platform account id>'
       or (tu.execution_id is null
           and exists (select 1 from token_usage p
                       where p.session_id = tu.session_id and p.feature = 'pilot')))
order by tu.created_at desc
limit 100;

-- 2. One pilot run, one session. orchestration, business_insights and plugin_execution
--    are counted on their own (C-X1-c3 lands in X1-4b).
select tu.execution_id,
       count(distinct tu.session_id) filter (where tu.feature not in ('orchestration','business_insights','plugin_execution')) as sessions,
       count(*) filter (where tu.session_id is null and tu.feature not in ('orchestration','business_insights','plugin_execution')) as without_session,
       count(*) filter (where tu.feature in ('orchestration','business_insights','plugin_execution')) as deferred_rows
from token_usage tu
join workflow_executions we on we.id = tu.execution_id
where we.started_at > 'T'
group by tu.execution_id
having count(distinct tu.session_id) filter (where tu.feature not in ('orchestration','business_insights','plugin_execution')) <> 1
    or count(*) filter (where tu.session_id is null and tu.feature not in ('orchestration','business_insights','plugin_execution')) > 0
limit 30;

-- 3. The platform account stops receiving run-path memory rows.
select component, activity_type, count(*)
from token_usage
where feature = 'memory_system' and user_id = '<platform account id>' and created_at > 'T'
group by component, activity_type;

-- 4. The owner-visible gate: TOKEN_DISCREPANCY_DETECTED must not rise. Daily counts.
select date_trunc('day', created_at) as day, count(*) as discrepancies
from audit_trail
where action = 'TOKEN_DISCREPANCY_DETECTED'
  and created_at > 'T'::timestamptz - interval '7 days'
group by 1 order by 1;
```

Expected: 0 is above 0 on both counts (if attributed rows are 0 while runs are above 0, X1-0 is not live: check the deployed commit). 1 returns no rows; a null `execution_id` is allowed only on a session with no `pilot` row (the route AgentKit branches). 2 returns no rows. 3 shows only `batch_embedding` and `single_embedding`. 4 does not rise: **QA takes the 7-day before-count before the deploy**. A failure path: one run of an agent with memory disabled completes as before and loads no memory; its post-run summary and extraction still run, as they did before X1-0 (F-2).

---

## 11. Must-nots

- No change to when memory work runs. Nothing new is awaited; no promise is exposed (X1-4b).
- Nothing charged changes and no Business OS screen changes (amended must-not, user answer to Q-1, 2026-12-02). The `/analytic` regrouping is accepted.
- No usage scope, no `runAiAction`, no ledger write, no migration.
- No change to `usageScope`'s mismatch rule, `CallContext`, the provider, `aiAnalytics` or `pilot.execute`'s signature.
- No change to stored run-memory content (the AgentKit `execution_id: uuidv4()` stays).
- No global or async-local lookup of the session. Parameters only.
- Nothing in compilation or the IR. No plugin- or product-specific branch. No import from `lib/business-os` in `lib/pilot`, `lib/memory` or `lib/agentkit` (C-X1-c8).
- No new `console.*`; no whole-file conversion.
- No work on orchestration, insights or the research plugin (X1-4b).
- No edit to the requirement document (BA owns it). No write outside this worktree. No `npm install`, no `git stash`, no commit.

---

## 12. Risks

| # | Risk | Mitigation |
|---|---|---|
| R-1 | **Owner analytics pages regroup memory cost** (§5) | Q-1, decided before the PR. If the user does not accept it, X1-0 stops and comes back to SA; the change cannot be shaped to avoid it |
| R-2 | **Admin figures shift from T.** (a) Run-path embedding cost moves from the platform account to the owner (A-2). (b) `aggregate_execution_model_usage` (A-16) now sums the in-run memory rows (the pilot's search embedding and every `runAgentKit` step's memory cycle) into `total_cost_usd`, and can change `primary_model`. Post-run rows land later and are usually left out; `runAgentKit`'s fire-and-forget half lands at an unpredictable time, so the size varies per run | Expected; that is the point of attribution. Readers are admin-only (§5). Written in the PR so nobody reads it as a leak. QA query 3 confirms (a) |
| R-3 | **The reconciliation would flag most memory-enabled runs**, creating a new owner-visible critical audit entry (A-15) | T-8, its test, and QA query 4 with a before-count |
| R-4 | A non-UUID `session_id` in a run-agent body gives one extra `warn` per attributed call, and the row is stored with a null session (A-2) | Harmless. XSQ-2 (X1-4b) gives the boundary a server-checked UUID |
| R-5 | A second call site added later without attribution | T-10a pins one call site per name per file |
| R-6 | Line endings: an editor saving LF turns the whole file into a diff | CRLF checked at T-12 (A-19) |
| R-7 | A semantic merge conflict with other work in the pilot or memory files | RM syncs from `main` before the merge; T-11 is re-run after the sync |

---

## 13. Open questions for SA

- **Q-1 (blocks the PR, C-X1-c9). Owner-visible readers exist.** Owners can SELECT their own `token_usage` rows, and one owner page on screen, `/analytic`, groups them by agent (§5). (Corrected per SA-K1: the `/v2/analytics` cost-trend chart is not mounted on any screen; only the `system-overview` route's JSON field changes.) X1-0 moves each run's memory cost under the agent that caused it and adds the run's embedding calls, which were recorded against the platform account before: two per run, plus two per AgentKit-routed step (corrected per SA-K2). Tagging fewer fields does not avoid it: a session id alone also regroups the rows on `/analytic`. Options: **(A)** accept it as a truthful owner-visible change in the agent platform app's analytics, with the user's explicit yes; **(B)** also change `/analytic` to keep its old grouping, which widens the slice, touches two non-compliant files, and needs the user's yes under the scope lock. Dev leans to A, but this is the user's call because they decided "no owner-visible change". SA classified it PRODUCT (SA-4); the user's answer is C-10. **Answered 2026-12-02: A, accept.** No code change follows.
- **Q-2. The reconciliation fix (T-8) inside X1-0.** It is slice 13's CR-1, which SA ruled on 2026-11-03, and it is needed to keep the run's own audit trail unchanged. It is generic. Confirm it belongs in X1-0.
- **Q-3. C-X1-c3 stays in X1-4b, and AC-X1-1's wording.** AC-X1-1 says "every AI call made during a run". After X1-0, `orchestration`, `business_insights` and `plugin_execution` rows still have no session id, and two of them are still on the platform account (A-20). Confirm that X1-0 is judged against the §12 list, and that AC-X1-1 is closed by X1-0 plus X1-4b's C-X1-c3.
- **Q-4. C-X1-c8 guard scope.** Dev plans the three named targets only, with relative paths resolved, non-test files only, and all of `lib/agentkit` (including `v6`). Should it ban all of `lib/business-os` instead? Nothing imports it today (A-17).
- **Q-5. Attribution on the non-pilot `runAgentKit` callers.** The change is generic, so the AgentKit branches of run-agent, `process-queue` and the sentinel webhook also tag their memory calls (session id, owner) and move their embeddings to the owner. Those paths stay outside X-1's ledger (KI-X1-11). Confirm that this is accepted (it was accepted for slice 13, Q-1 2026-11-03).
- **Q-6. The two scripts that call memory methods without attribution** (`scripts/check-memory-status.ts`, `scripts/test-memory-integration.ts`) keep compiling (all new parameters are optional). The search embedding there now records the `userId` the script passes. Confirm that no change is needed.

---

## 14. Estimate

| Item | Size |
|---|---|
| Attribution (T-1 to T-7), re-applied by hand from slice 13's reference code | ≈ 0.75 d |
| Tests and the attribution guard (T-9, T-10a) | ≈ 0.5 d |
| Reconciliation fix and its test (T-8) | ≈ 0.25 d |
| C-X1-c8 guard (T-10b) | ≈ 0.15 d |
| Gates and PR evidence (T-11, T-12) | ≈ 0.25 d |
| Logging conversion | 0 (no changed line holds a `console.*` call) |
| **Total** | **≈ 1.9 d** (SA's ≈ 1.25 d plus the reconciliation fix and the C-X1-c8 guard, which SA's row did not size). If Q-1 comes back as B, add the reader changes, sized separately |

---

## 15. Follow-ups (not in this slice)

| # | Follow-up | Source |
|---|---|---|
| F-1 | **Rule 3**: `console.*` left in touched files: `StepExecutor.ts` 27, `UserMemoryService.ts` 16, `MemoryInjector.ts` 10, `runAgentKit.ts` 75. Propose a separate conversion when the user wants one | §3, user decision 2 |
| F-2 | A disabled memory config skips only the memory load. The post-run summary, its embedding and the extraction still run (`WorkflowPilot.ts:757`, `:769`, `:3272`; `runAgentKit.ts:695`). Decide before X1-4b whether "memory off" must stop all memory calls | slice 13 QA, true before X1-0 |
| F-3 | The `business_os_usage_summary` SQL comment says it feeds the Credits card; the card reads the ledger | §5 |
| F-4 | Pre-existing type errors in touched files, on lines X1-0 does not change: `runAgentKit.ts:3` (`openai` is not exported by `agentkitClient`, unused); `TokenReconciliationService.ts:189` (`'REVENUE_INTEGRITY'` is not a declared compliance flag); `createEmbedding` called on the base provider type in `MemoryInjector` and `MemorySummarizer`. **Confirmed at T-11 (2026-12-02), current lines:** `runAgentKit.ts:3` TS2305; `TokenReconciliationService.ts:197` TS2322; TS2339 at `MemoryInjector.ts:330`, `MemorySummarizer.ts:707`, `:812`, `:908`; plus `MemorySummarizer.ts:685` TS7006 (F-11). `WorkflowPilot.ts` and `StepExecutor.ts`: none | slice 13 review, re-checked |
| F-5 | The AgentKit summary stores a made-up `execution_id` in run memories (`runAgentKit.ts:1008`), and each decision or extraction step runs a full memory cycle of its own. A data change, and a cost source to trace at its root (SQ-56 family) | slice 13 Q-3 |
| F-6 | `/api/agents/[id]/executions?includeTokens=true` would now include memory rows in a run's tokens. No caller passes `true` | §5 |
| F-7 | Deprecated patterns seen, not extended: `StepExecutor.ts:1085` inserts into `token_usage` directly (rule 1); `MemorySummarizer.ts:94` builds its own service-role client | rule 1 |
| F-8 | `runAgentKit`'s 3 s memory-race timer is never cleared. The X1-0 `runAgentKit` suite fakes timers because of it | slice 13 code review |
| F-9 | **Pre-existing lint errors** in touched files, on lines X1-0 does not change: `runAgentKit.ts` `prefer-const` (1); `StepExecutor.ts` `@ts-ignore` (5) and `prefer-const` (2); `WorkflowPilot.ts` `prefer-const` (2). One warning sits on a changed line only because a trailing comma was added: `MemoryInjector.ts` `currentInput: any` (existing parameter) | T-11 lint, 2026-12-02 |
| F-10 | Two `lib/services` source-scan guards fail locally on Windows and are not quarantined: `aCancelledMeetingSaysWhetherItWasSent.guard.test.ts` and `bookingMailLandsOnTheJourney.guard.test.ts` (they match a literal newline against CRLF source). Neither reads an X1-0 file. Known local-vs-CI pattern; CI runs LF | T-11 sweep, 2026-12-02 |
| F-11 | `MemoryConsolidationScheduler.ts` (not touched) passes a Supabase client where `generateEmbedding` expects a string id (TS2345), and `MemorySummarizer.ts`'s batch method has an implicit-`any` parameter (TS7006). Both pre-existing | T-11 typecheck, 2026-12-02 |

Already scheduled in other slices, not follow-ups: C-X1-c3 (X1-4b), the post-run promise (X1-4b), the session id on every queue-row outcome (X1-4b).

---

## SA Review Notes

**Reviewed by SA — 2026-12-01** (workplan review, read-only, against the branch's base commit)
**Status:** APPROVED WITH CONDITIONS. Implementation may start on T-0 to T-12 once the conditions below are folded in. **The PR may not be opened until the user has answered Q-1** (a product question, below). Bound by the requirement's §18 and the user's scope lock (§7).

### SA-1. As-built facts: spot-check result

Checked in the code: A-4 / T-2 (`callLLMDirect` context: owner, agent, execution, no session id; three callers; `ExecutionContext.sessionId` present), A-10 / T-3 (four `memory_system` contexts in `MemorySummarizer`, the async embedding's single caller, consolidation as the single-embedding caller, no caller of the batch method in `lib/` or `app/`), A-11 / T-4, A-12 / T-5 (the search embedding records the platform account; `getSemanticMemories` has one caller), A-7, A-8, A-9 / T-6 (`finalSessionId` and `executionId` both assigned before the memory load; one `summarizeExecution` site serves both the main and resume paths; the resume path rebuilds its context with the stored session id, so it attributes correctly), A-13 / A-14 / T-7 (memory load, the one `summarizeExecutionAsync` call, the made-up stored id, five `runAgentKit` callers), A-15 / T-8 (the select, the sum of every row, the `critical` entry, `execution` visible to the owner), A-16, A-17 (no hit under the three roots), A-18, and the §3 counts. **All hold, line numbers included.** Six `memory_system` literals and one `ai_processing` literal, as the guard will pin. No other AI call site exists in `lib/memory`, and the other feature literals in `lib/pilot` are the known C-X1-c3 / C-X1-c4 ones.

Three corrections:

| # | Correction |
|---|---|
| **SA-K1** (§5, row 2) | **The `/v2/analytics` cost-trend chart is not on any screen.** The `/v2/analytics` page defines its own component; `components/v2/analytics/AnalyticsDashboard.tsx`, the only renderer of `CostTrendsChart`, is imported nowhere. The owner-callable `system-overview` route still returns `costTrends` in its payload, and `ValueDelivered` (which is rendered) does not read it. So the owner-visible effect is **one page, `/analytic`**, plus a JSON field no screen shows. Q-1 is framed on that basis below |
| **SA-K2** (§1 overview, §13 Q-1) | "Two embedding calls per run" is the minimum. Each `runAgentKit` call the pilot makes (decision and extraction steps) runs its own memory cycle (A-13, F-5), so it adds a search embedding and a summary embedding of its own, and its summary and extraction rows regroup too. Correct wording: two per run, plus two per AgentKit-routed step |
| **SA-K3** (A-19, R-6) | The touched files are CRLF **in the working tree only**; the repository stores them LF (`core.autocrlf` is on, `git ls-files --eol` shows `i/lf w/crlf`). An editor saving LF therefore does not produce a whole-file diff, so R-6 is low. The real line-ending hazard is the **source-scan guards**: they read CRLF locally and LF in CI (condition C-3) |

### SA-2. Scope lock

- **T-8 is needed for correctness in X1-0 (Q-2), so it is in scope.** `logs.tokensUsed` is the step-token total only (`ExecutionContext.totalTokensUsed`). Once memory rows carry the run's `execution_id`, the 5-second check sums them too. In-run memory rows (the pilot's search embedding, every AgentKit step's memory cycle) are always written by then, and the post-run summary usually is. Without T-8, a large share of memory-enabled runs would gain a new `critical` `TOKEN_DISCREPANCY_DETECTED` entry on the owner's `/monitoring`. That breaks two of X1-0's own must-nots ("no owner-visible change", "no behaviour change"). T-8 is generic (a platform feature name, not Business OS) and returns exactly the pre-X1-0 result, because no memory row carried an `execution_id` before.
- **T-10b is in scope**: C-X1-c8 is gated on X1-0 by §18.7.
- **T-1's helper is not a new pattern** needing a rule 7 ruling: it is a zero-import value helper, approved with slice 13.
- **Nothing else is beyond what attribution needs.** §15 holds the rest correctly. C-X1-c3 correctly stays in X1-4b.
- **Nothing needed is missing**, apart from the conditions below, which are test and wording corrections, not scope.
- **Rejected as widening:** Q-4's wider ban (see the ruling) and Q-1 option B, unless the user says yes to it.

### SA-3. Rulings Q-2 to Q-6 (TECHNICAL)

| Q | Ruling |
|---|---|
| **Q-2** | **T-8 stays in X1-0** (SA-2). Exactly this change: select `feature`; `memory_system` rows go to `breakdown.memoryTokens` and out of the compared total. Threshold, audit entry, severity, `entityType` and the other three buckets unchanged. The existing `memory_summarization` branch is subsumed, not kept as a second rule |
| **Q-3** | **Confirmed.** X1-0 is judged against the §12 list. AC-X1-1 is met by X1-0 plus X1-4b's C-X1-c3, and QA query 2 already isolates the three deferred features. TL asks the BA to note that split on AC-X1-1 (BA owns the requirement; Dev does not edit it) |
| **Q-4** | **The three named targets only**, as C-X1-c8 reads: `lib/business-os/credits/`, `lib/business-os/entitlements/`, `lib/business-os/llm/aiActionAudit`. A ban on all of `lib/business-os` would be a new policy for the engine that X1-0 does not need, so it falls under the scope lock. The guard's failure message names the condition and says an exception needs SA review |
| **Q-5** | **Accepted**, as for slice 13. The change is generic, so the AgentKit branches of run-agent, `process-queue` and the sentinel webhook also tag their memory calls and move their embeddings to the owner. No ledger, no behaviour change. The same `/analytic` regrouping applies to those runs, so **Q-1's answer covers them too**. They stay outside X-1's ledger (KI-X1-11) |
| **Q-6** | **No change needed.** Every new parameter is optional and trailing, so both scripts compile unchanged. Their search embedding now records the `userId` the script passes; they are manual developer tools, not a run path. T-11's typecheck covers them only if `scripts/` is in the `tsconfig` include; Dev confirms that and, if it is not, runs one `tsc --noEmit` on the two scripts |

### SA-4. Q-1: classification and SA's technical ruling

**Verified: the requirement's "no owner-visible change" does not hold for X1-0, and no version of attribution avoids it.** Owners can SELECT their own `token_usage` rows (RLS owner policy). `/analytic` (linked from the AgentsPilot app sidebar) loads all the owner's rows in the browser and groups them by `agent_id`, else `session_id`, else a "system operation" bucket (`extractAgentInfo`). Today the run summary and memory extraction rows carry the owner but no agent, so they fall into the system bucket, and the embeddings are not the owner's rows at all. After X1-0 they group under the agent, and the embeddings appear. Tagging a session id alone would be worse: each run would become its own bucket. Keeping the embeddings on the platform account contradicts SQ-49 (a), AC-X1-1 and the 2026-11-03 amendment. No Business OS screen and no credit figure reads `token_usage` (SA-K1, and §5 for the rest).

**Classification: PRODUCT.** It changes what an owner sees, against a user decision. Route it to the user through TL and BA, worded as in SA-6. Technical ruling on the options:

- **A (accept) is technically sound.** It needs no code, the page becomes accurate, and the must-not is amended to "no change to anything charged and no change on any Business OS screen".
- **B (keep the old grouping) widens scope.** It touches `lib/utils/analyticsHelpers.ts` (4 `console.*`) and `lib/hooks/useAnalyticsData.ts` (9), which brings rule 3 duties. It also hard-codes a feature name into a generic owner reader so that it can hide the owner's own rows, which goes against the design principles. Only `/analytic` would need changing (SA-K1). If the user chooses B, it ships as its own slice before the X1-0 deploy, not inside X1-0. About 0.5–0.75 d with its test.

### SA-5. Conditions (Dev folds in before or during implementation)

| # | Condition |
|---|---|
| **C-1** | **T-10a also requires `agent_id`** in every non-exempt `memory_system` / `ai_processing` literal (AC-X1-1 names the agent), as well as forbidding `userId: 'system'` and requiring `sessionId` or `...runCallFields(` |
| **C-2** | **T-10a's call-site pins check where the ids actually enter.** (a) In `runAgentKit.ts`, the `summarizeExecutionAsync(` call passes an attribution; the inner `summarizeExecution(` and `extractMemoriesFromExecution(` take it from that parameter. (b) For `summarizeExecution(`, the check is that the **input object literal** holds `attribution:` (in `WorkflowPilot.ts` the literal is inline; in `runAgentKit.ts` it is the `summarizationInput` variable), not that the call has a second argument. (c) The pin on `summarizeExecution(` must not match `summarizeExecutionAsync(`, and a planted sample proves it |
| **C-3** | **Line endings in both guards.** Normalise `\r\n` to `\n` once, before any scan, because the working tree is CRLF and CI is LF (SA-K3). Each guard includes one planted CRLF sample. No `\b` or `\d` in any regex (Tailwind scans `lib/**`) |
| **C-4** | **Reuse `tests/helpers/source-scan.ts`** (`stripComments`, `matchParen`, `extractBracedBody`) for comment stripping and object-literal bounds. Do not hand-roll a brace scanner or a regex spanning braces (rule 7: one implementation). Strip comments **without** blanking string literals, because the scan keys on the `'memory_system'` literal |
| **C-5** | **The `runAgentKit` suite lists every seam it mocks**: `./agentkitClient`, `@/lib/server/plugin-executer-v2`, `./convertPlugins`, `SystemConfigService`, `MemoryConfigService`, `AuditTrailService` (with `log`), the provider factory and `@supabase/supabase-js`, plus any other the import graph reaches. A test that passes only because a call failed does not count. Timebox it at 0.25 d. If the harness cannot be built in that time, report it to SA rather than dropping it: the fallback is C-2's pins plus the memory-service suites, decided by SA |
| **C-6** | **The prompt is unchanged.** `MemorySummarizer.attribution.test.ts` asserts that the `messages` sent are identical with and without `attribution` (the "same prompts" must-not), and that `attribution` never reaches `saveMemory`'s row |
| **C-7** | **T-8's test** also pins: `reconcileBatch` goes through the same method (it does today), and a run with no memory rows gives a result identical to today's |
| **C-8** | **§5 and §13 corrected** per SA-K1 and SA-K2 before the PR, so the PR describes one owner page and the true number of embedding calls |
| **C-9** | **QA's §10 SQL is schema-checked before use** (`business-os-schema-check` skill): `workflow_executions.created_at` is not visible in the repo's migrations (the pilot writes `started_at`). Use whichever column the live schema has. Query 1's exemption list stays `batch_embedding` and `single_embedding` only (`async_embedding` must be attributed) |
| **C-10** | **Q-1 answered by the user before the PR is opened.** If the answer is B, X1-0's code is unchanged and B is its own slice, sized and SA-reviewed separately. **Met 2026-12-02: the user answered A (accept).** |

### SA-6. Q-1 as a question for the user (TL/BA route it; wording ready to use)

> **The AgentsPilot "Analytics" page will start showing memory costs under the agent that caused them. Is that acceptable?**
>
> Every agent run does some background "memory" work: it writes a short note about the run and learns the owner's preferences. Today the AgentsPilot Analytics page lists the cost of that work on a separate "system operation" line, not under the agent. Two small lookups per run (more when a run has AI decision steps) are not on the owner's page at all, because they are booked to the platform account.
>
> The first accounting slice tags each of these with the run that caused it. That is what lets a run's full cost be counted later. A side effect: on that one page, the memory cost moves under the agent that caused it, and the small lookups appear, so the owner's total there rises slightly. Nothing is charged, no Business OS screen changes, and the credit balance does not move. You asked for "no change the owner can see", and this is one.
>
> | Option | What it means | Cost |
> |---|---|---|
> | **A. Accept it** | The page becomes more accurate: each agent shows what it really cost. No extra work | 0 days |
> | B. Keep the page as it is | We change the page to put memory costs back on the "system operation" line and hide the small lookups. It is extra work outside this slice's agreed scope, and it keeps the page less accurate on purpose | ≈ 0.5–0.75 day, as its own small slice |
>
> **SA recommendation: A.** It is a truthful correction on a page of the AgentsPilot app, which is parked, it costs nothing, and it does not touch Business OS or credits.

### SA-7. Tests, gates and estimate

- **No network:** the plan is sound, given C-5. No `ALLOW_TEST_NETWORK`.
- **C-X1-c8 guard (T-10b):** sound. It resolves `@/` and relative specifiers, covers static, re-export, dynamic and `require`, uses planted samples, and pins a minimum file count per root. Non-test files only is right.
- **T-10a:** sound with C-1 to C-4. The pinned literal counts (6 and 1) match today's code.
- **Gates (T-11):** accepted. A small slip: `test:bos-llm` runs `lib/business-os/llm/__tests__`; the usage-scope suites are in `lib/ai/__tests__`, which the sweep already includes. Running `test:bos-entitlements` once is harmless.
- **T-12's no-`await` evidence:** accepted. It is the right proof for W13-9.
- **Estimate:** **≈ 1.9 d accepted.** The difference from SA's ≈ 1.25 d is T-8 and T-10b, which the §18 row did not size. Q-1 option B, if chosen, is ≈ 0.5–0.75 d on top, as a separate slice.

### Optimisation Suggestions (non-blocking)

- T-6: pass `context.sessionId` / `context.executionId` at all three sites (rather than `finalSessionId` at one), so a reader sees one source.
- `runCallFields`' "empty or null gives no key" test is good. Keep the type `string | undefined` and do not widen it to accept `null`.

### Approval

- [x] As-built facts verified (three corrections, SA-K1 to SA-K3)
- [x] Scope lock checked: T-8 and T-10b needed; no widening
- [x] Q-2 to Q-6 ruled (TECHNICAL)
- [x] Q-1 classified PRODUCT; options ruled technically; question drafted (SA-6)
- [x] Workplan approved: proceed to implementation under C-1 to C-9
- [x] Q-1 answered by the user (C-10): **A, accept** (2026-12-02). The PR is no longer blocked on it

### Code review

**Code Review by SA — 2026-12-02** (read-only, uncommitted worktree on base 2dd1186e: 7 modified files, 1 new source file, 8 new test files)
**Status:** ✅ Code Approved. No blocking finding. The non-blocking items below may be folded in before the PR or left as follow-ups; none of them gates QA.

**What was checked, and how**

| Area | Result |
|---|---|
| **Same calls, same timing** | Every change is a context field, a trailing optional parameter, or an input field. The diff adds and removes no line holding `await` (0 / 0 on changed lines), and every fire-and-forget site keeps its shape (`WorkflowPilot.ts:760-790`, `runAgentKit.ts:703-715`). No new call, no new log line, no `console.*` on a changed line |
| **Prompts and stored rows unchanged** | `attribution` is read only by the call contexts. The two places that put `input` into the prompt (`MemorySummarizer.ts:351-352`) read `input.input` / `input.output`, never the whole object. `MemorySummarizer.attribution.test.ts` proves identical `messages` and no `attribution` in the saved row (C-6); the `runAgentKit` suite proves the stored `execution_id` is still the made-up id and never reaches a context |
| **Nothing charged changes** | The provider and `aiAnalytics` only write `token_usage`; a real owner id instead of `'system'` changes which account the row lands on (and drops one platform-account `warn` per call), nothing else. The usage scope is `AsyncLocalStorage`-bound and no Business OS path runs a pilot (A-3) |
| **C-1 to C-9** | All met. C-1: `AGENT_RE` in L-1, with a planted miss. C-2 (a)/(b)/(c): helper-parameter check, input-literal check (inline and the `summarizationInput` variable), second-argument sample proved not to count, `summarizeExecution(` proved not to match `…Async(`. C-3: CRLF normalised in `prepare()` and in T-10b's `specifiers()`; one CRLF planted sample per guard; no backslash before a hex digit in any new file (grep). C-4: `stripComments`, `blankStringLiterals`, `matchParen`, `extractBracedBody` reused (see CR-1). C-5: all named seams mocked, each test asserts `result.success` and every expected call. C-6, C-7: see above and T-8. C-8: §5 and §13 corrected. C-9: §10 on `started_at`, live check left to QA |
| **Scope lock** | Attribution, T-8 and the two guards only. Nothing from §15 or C-X1-c3 leaked in |
| **Rule 8** | `lib/pilot` gains one `sessionId` field and three object literals of ids the run already holds. No product, plugin or Business OS name. `runCallAttribution.ts` has zero imports. No import from `lib/business-os` under the three roots (T-10b green; 91 / 7 / 118 non-test files walked against floors of 40 / 4 / 40) |
| **Tenant isolation** | Every owner id on a new or changed context is one the method already used for the owner before X1-0: the pilot's `userId`, `runAgentKit`'s `userId` (run-agent: `user.id` from the verified session; sentinel: `agent.user_id` read server-side; `process-queue`: the queue row's owner), and `input.user_id` in the summariser, which already recorded the summary call. No caller-supplied id becomes an owner. See CR-4 for the session id |
| **T-8** | Correct, and exactly equivalent to before. Before X1-0 no `memory_system` row carried an `execution_id`, so the old `memory_summarization` branch never fired on a reconciled run; after X1-0 those rows are summed into `memoryTokens` and returned before the compared total (`TokenReconciliationService.ts:100-103`). `logs.tokensUsed` is unaffected: `memoryTokens` in `WorkflowPilot.ts:831` is set only if the fire-and-forget summary resolves before completion, which was equally true and equally uncounted in `token_usage` before. The test covers the selected column, a reconciled run with memory rows, a step-row excess still flagged once at `critical`, a run with no memory rows matching the pre-change result, a classifier excess still flagged, and the batch path through the same method |
| **Tests** | 8 suites, 73 tests, green when re-run by SA. No network: every Supabase and provider seam is mocked; the `runAgentKit` env values are placeholders and `createClient` is mocked. Guards can fail: each rule has a planted violation matched first, literal and call-site counts are pinned, the exemption list is pinned to exactly two names, and T-10b fails an empty walk. All new test paths fall inside `jest.config.js`'s `testMatch` |
| **Public-repo wording** | No project ref, key, secret location or real person in any new or changed line. Test ids are synthetic zero-UUIDs. §10 uses `<platform account id>` |

**Code Review Comments**

1. **CR-1** `lib/pilot/__tests__/runCallAttribution.guard.test.ts:70-75` — the `()`-prefix reuse of `extractBracedBody` (N-4). **Sound, mildly fragile.** Traced: `matchParen('()', 0)` returns 2, and `findBodyBrace` at 2 sees `{` at once, so its return-type branch can never trigger; the depth walk then runs on a string-blanked scaffold. Probed by SA against the shared helper: a `'}'` inside a string and a template `${ { … } }` both give the right bounds; a regex literal holding `}` (`/}/`) truncates the literal, a known limit of `blankStringLiterals` that no guarded context literal hits today. The fragility is that it leans on the internal contract of a handler-body extractor owned by the admin-authz guard: a future change to `findBodyBrace` could change what this returns. A consistent `null` fails closed (`'unparseable literal'`). It is a defensible reading of C-4 (one brace scanner, not two). Suggested, non-blocking: (a) add a planted sample with a `'}'` inside a string in the literal, so the string-awareness the trick depends on is pinned in this guard; (b) as a later, separate change, export a `matchBrace(scaffold, open)` sibling of `matchParen` from `tests/helpers/source-scan.ts` (that file's own rule requires `npm run test:authz-guard` after any edit, so not in this slice) — Priority: Low
2. **CR-2** `lib/pilot/__tests__/runCallAttribution.guard.test.ts:77-84` — `enclosingLiteral` steps outward when the innermost candidate ends before the hit. That is what lets a nested object before the key work, but if the innermost literal were ever mis-bounded (CR-1's regex case), the next enclosing `{` may be a function body, whose text can contain an unrelated `agent_id` / `sessionId`, so the rule would pass in the permissive direction. Not reachable with today's files. Optional hardening: reject a candidate whose text holds a second `feature:` key, or require the char before the `{` to be `=`, `(`, `,` or `:` — Priority: Low
3. **CR-3** `export {}` in the four import-free test files (`MemoryInjector`, `MemorySummarizer`, `UserMemoryService` attribution suites; `runAgentKit.memoryAttribution.test.ts`) — **sound, and in fact required.** `tsconfig.json` sets `isolatedModules: true`, under which a file with no import or export is error TS1208, not only a name-collision risk; the files load their subject with `await import(…)` after `jest.doMock`, so they have no static import to make them modules. Same idiom as `lib/ai/__tests__/pricing.slice7.test.ts`. Wording only: N-8 should name `isolatedModules` / TS1208 as the reason — Priority: Low
4. **CR-4** (tenant isolation, informational) `app/api/run-agent/route.ts:287` — on the pilot branch the session id is `provided_session_id || uuidv4()`, so it is caller-supplied, and X1-0 now copies it onto memory rows. It is a grouping id, never an owner id, and a forged value cannot reach another tenant's usage scope (the scope is `AsyncLocalStorage`, per request). Pre-existing, already R-4 and XSQ-2. It **must** be server-checked before X1-4b relies on `sessionId === groupId` — already scheduled there; no X1-0 action — Priority: Low
5. **CR-5** (owner-visible detail, informational) `lib/services/TokenReconciliationService.ts:194` — when a discrepancy fires for another reason, the audit entry's `details.breakdown.memoryTokens` is now non-zero where it was 0. The firing decision, severity and compared total are unchanged; only the breakdown is more accurate. Inside the amended must-not (nothing charged, no Business OS screen). Mention it in the PR beside R-2 — Priority: Low

### Optimisation Suggestions

- The L-1 "same verdicts on a CRLF copy" check (`runCallAttribution.guard.test.ts:428`) is near-tautological, because `prepare()` normalises first; it still pins that the normalisation exists, so keep it.
- `SESSION_RE` accepts `sessionId: undefined`. A structural guard cannot tell values apart and the unit suites cover the values, so no change.

### Code Approved for QA: Yes

QA: run the §9 suites and T-11 gates, read the diff once, and carry C-9 (live schema check before the §10 SQL, with the 7-day before-count for query 4 taken before the deploy).

## QA Testing Report

**QA — 2026-12-02**
**Test mode:** full (pre-deploy part; the §10 production checks run after RM records T)
**Strategy used:** A (Jest unit and source guards) + B-style differential runs (the same suites against an extract of base 2dd1186e) + mutation testing of the guards. No live pilot run: it needs provider keys and the database (§10)
**Focus:** pipeline, schema (source guards), security (tenant ids), performance (no new `await`)
**Skipped:** live schema check C-9 (no read-only Supabase tool in this QA session, see below); the production SQL (needs deploy time T); browser check (no UI in this slice)
**Input source:** prompt keywords (TL brief) + workplan §9 / §10
**Verdict:** **PASS WITH NOTES** (no bug; C-9 and the §10 checks owed; two Low edge notes)

### Test Coverage

| Acceptance criterion / check | Tested? | Result | Notes |
|---|---|---|---|
| New suites (8) + `aLostRaceKeepsItsMemory` | ✅ | Pass | 9 suites, 76 tests. Re-run with `NO_NETWORK_RECORD_DIR` set: recorder alive in 7 workers, **0 refused connections**. No new test sets `ALLOW_TEST_NETWORK` |
| Every test that imports a changed file (`jest --findRelatedTests` on the 7 modified + 1 new source file) | ✅ | Pass | 22 suites, 634 tests, including `run-agent`, `sentinel/webhook`, `run-agent-sandbox`, `cronAuth.failClosed`, `adminGate.writes`, `theOwnerReadsTheCause`, `theSchedulerRunsEachTickOnce`, `ParallelExecutor.*`. The "refused" strings in the log are planted test errors, not network refusals |
| Sweep `lib/pilot lib/memory lib/agentkit lib/execution lib/services lib/ai/__tests__` | ✅ | Pass (no regression) | 142 suites: 131 pass, 11 fail; 2,215 tests: 2,111 pass, 104 fail. All 11 fail identically on base (see baseline) |
| Workflow AI step carries `sessionId` (T-2) | ✅ | Pass | T-10a L-1; mutation M1 |
| Summary, async embedding, extraction, memory search carry owner + agent + run ids (T-3 to T-5) | ✅ | Pass | Unit suites; mutations M3, M6 |
| Ids come only from `attribution`, never from the stored `execution_id` | ✅ | Pass | `MemorySummarizer` and `UserMemoryService` "never takes the execution id from…" tests; `runAgentKit` "keeps the stored memory id…" |
| Pilot call sites pass attribution (T-6), `runAgentKit` path (T-7) | ✅ | Pass | T-10a C-1 pins; mutations M4, M6; route branch (session id only) tested |
| T-8 happy path: memory rows on the run are left out, no false discrepancy | ✅ | Pass | Passes on head; **fails on base** (differential below), so the test proves the fix |
| T-8 failure path: a run without memory rows is identical to today; a real excess still flags once at `critical` | ✅ | Pass | "gives the same result as before" and "still flags an excess exactly as before" pass on **both** base and head |
| Missing attribution keeps today's behaviour | ✅ | Pass with note | No `sessionId` / `execution_id` key is added (`runCallFields` absent/empty/null tests; three-argument `buildMemoryContext`; seven-argument extraction; summariser "without a run attribution"). See E-1 for owner/agent |
| Same prompts, stored row unchanged (C-6) | ✅ | Pass | Identical `messages` with and without attribution; no `attribution` key in the saved row |
| No `await` / `console.*` added or removed on changed lines | ✅ | Pass | `git diff -U0 -- lib` changed lines: 0 hits |
| C-X1-c8 import guard (T-10b) | ✅ | Pass | Mutations M2a, M2b |
| C-9 live schema check of §10 SQL columns | ⚠️ | **Owed** | See below |
| §10 production queries 0 to 4, and the 7-day before-count for query 4 | ⚠️ | **Owed** | Needs T from RM; the before-count must be taken **before** the deploy |

### Baseline comparison (step 2)

`git archive 2dd1186e` extracted into the QA scratch dir (no worktree, no junction; Jest run from the extract with `NODE_PATH` pointing at the worktree's `node_modules`). The extract is CRLF like the working tree, so the Windows-only scans behave the same.

| Check | Base 2dd1186e | Head (X1-0) |
|---|---|---|
| The 11 failing suites | 11 failed, 104 failed / 171 passed tests | 11 failed, 104 failed tests |
| Failing test names (`●` lines, de-duplicated) | 105 lines | 105 lines, **identical** (`diff` empty) |
| Any "Cannot find module" in either run | 0 | 0 |

9 of the 11 are on `.github/ci/jest-quarantine.json` (`v4-generator`, the three V6 suites, `ConditionalEvaluator` x2, `StructuredTransforms` x3). The other 2 (`aCancelledMeetingSaysWhetherItWasSent.guard`, `bookingMailLandsOnTheJourney.guard`) are the Windows CRLF scans (F-10); they read `BookingEmailService.ts`, `recordEmailSend.ts` and translation files, no X1-0 file. Independently, `jest --findRelatedTests` on every changed source file lists none of the 11.

### Mutation checks (step 3)

Each mutation was a single exact replacement on a backed-up file, restored with `cp -p` and checked with `cmp`.

| # | Mutation | Expected red | Result |
|---|---|---|---|
| M1 | `StepExecutor.ts`: drop `sessionId: context.sessionId` from the `callLLMDirect` context | T-10a | **Red**: L-1 › `StepExecutor.ts` › every non-exempt literal is attributed (1 failed / 33) |
| M2a | `lib/pilot/ExecutionContext.ts`: plant `import type { EntitlementService } from '@/lib/business-os/entitlements/EntitlementService'` | T-10b | **Red**: names the file, the specifier and `lib/business-os/entitlements` (1 failed / 11) |
| M2b | `lib/memory/MemoryInjector.ts`: plant a relative dynamic `import('../business-os/credits/adminCreditPercent')` | T-10b | **Red**: resolved to `lib/business-os/credits` (1 failed / 11) |
| M3 | `MemoryInjector.ts`: search embedding back to `userId: 'system'` | T-10a + unit | **Red**: guard and `MemoryInjector.attribution` (3 failed) |
| M4 | `WorkflowPilot.ts`: extraction call passes `undefined` instead of the ids | T-10a | **Red**: C-1 › WorkflowPilot pin |
| M5 | `TokenReconciliationService.ts`: remove `return sum;` (memory rows counted again) | T-8 suite | **Red**: 3 failed / 6 |
| M6 | `runAgentKit.ts`: `summarizeExecutionAsync` call passes `undefined` | T-10a + `runAgentKit` suite | **Red**: 4 failed (guard pin + 3 behavioural) |

**Restore proof:** after all mutations, `git diff --stat` is identical to the pre-QA snapshot (7 files, 105 insertions, 19 deletions), the SHA-256 of the full `git diff` is identical (`d98f8c33…`), `git status --porcelain` is identical, and every untracked file hashes the same except this workplan, which SA edited in parallel (its code review) before QA wrote this section.

### C-9: live schema check

**Owed.** This QA session had no read-only Supabase tool, so no column was checked live and nothing was written. The repo's migrations do not define `workflow_executions`, `token_usage` columns or `audit_trail`, so they cannot stand in (skill rule 1). Supporting only: `StateManager.ts:203`, `:553`, `:735` write `workflow_executions.started_at` and `:1059` orders on it. Before the §10 SQL runs, someone with read-only access confirms on the target ref: `workflow_executions.id`, `.started_at`; `token_usage.feature`, `.component`, `.activity_type`, `.user_id`, `.agent_id`, `.execution_id`, `.session_id`, `.created_at`, `.input_tokens`, `.output_tokens`; `audit_trail.action`, `.created_at`. Query 4's 7-day before-count must be taken before the deploy.

### Issues Found

#### Bugs (must fix before commit)
None.

#### Performance Issues (should fix)
None. No `await` added or removed; every fire-and-forget site keeps its shape.

#### Edge Cases (nice to fix)
1. **E-1 — §4's "an unattributed caller writes exactly what it wrote before" is wider than the code.** The summary context now always gains `agent_id`, the async embedding always moves from `'system'` to `input.user_id`, and the extraction always gains `agent_id`, with or without attribution; only the run keys depend on it. No production caller is unattributed (every `summarizeExecution` / `extractMemoriesFromExecution` / `buildMemoryContext` call in `app/` and `lib/` passes attribution; only `scripts/check-memory-status.ts` and `scripts/test-memory-integration.ts` do not, and they call `buildMemoryContext` only, covered by Q-6). Wording fix in §4 only — Low
2. **E-2 — the T-10a pins are per name, not per argument value.** `SESSION_RE` accepts `sessionId: undefined` (SA noted). Covered by the unit suites, which assert values — Informational

### Test Outputs / Logs

```text
New suites + aLostRaceKeepsItsMemory:  Test Suites: 9 passed, 9 total   Tests: 76 passed, 76 total
  (NO_NETWORK_RECORD_DIR set: 7 alive markers, 0 refusal lines)
Related to changed files:              Test Suites: 22 passed, 22 total  Tests: 634 passed, 634 total
Sweep (head):                          Test Suites: 11 failed, 131 passed, 142 total
                                       Tests: 104 failed, 2111 passed, 2215 total
Same 11 suites on base 2dd1186e:       Test Suites: 11 failed, 11 total  Tests: 104 failed, 171 passed, 275 total
Failing test names head vs base:       diff empty (IDENTICAL)
T-8 suite against base reconciliation: 4 failed, 2 passed (the 2 "no memory rows" cases pass on base and head)
```

### Final Status
- [x] All acceptance criteria testable before deploy pass — ready for the user's diff review and commit
- [ ] Issues found — Dev must address before commit
- Owed after this report: C-9 live column check, query 4's before-count (before the deploy), then §10 queries 0 to 4 from T

## Commit Info

*(RM populates this section, and records the production deploy time T, which QA's §10 checks start from.)*

| Item | Value |
|---|---|
| Branch | `feature/bos-automation-run-accounting` (base `2dd1186e`) |
| Code commit | `3a18cbb5` feat(pilot): tag each run's AI calls with the run (X-1 slice X1-0) |
| Docs commit | `61f1a796` docs(requirements): accounting for scheduled automation runs, X1-0 workplan |
| Sync with `main` | `17d2865a` merge of `origin/main` (#726, no file overlap); the 8 new suites re-run green (73 tests); typecheck of the touched files shows only errors that predate the branch |
| PR | #728, opened 2026-12-02, auto-merge OFF: the user approves the merge |
| Merge commit | pending |
| Production deploy time T | pending (owed before the deploy: C-9 live column check and the 7-day before-count) |

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-01 | Workplan created (Dev) | X1-0 planned against 2dd1186e from slice 13's Part A (re-verified; Part A0 dropped per the user's logging decision). C-X1-c8 guard placed in X1-0; C-X1-c3 left in X1-4b. C-X1-c9 reader check done: two owner pages read `token_usage` by account, raised as Q-1. Reconciliation fix (slice 13 CR-1) carried in. Six questions for SA. Estimate ≈ 1.9 d |
| 2026-12-01 | SA workplan review: APPROVED WITH CONDITIONS | Facts verified, three corrections (SA-K1: the `/v2/analytics` cost chart is not on any screen, so one owner page is affected; SA-K2: two embeddings per run plus two per AgentKit step; SA-K3: CRLF in the working tree only). T-8 and T-10b ruled needed. Q-2 to Q-6 ruled. Q-1 classified PRODUCT, recommendation A, question drafted for the user; the PR waits for the answer. Conditions C-1 to C-10. Estimate ≈ 1.9 d accepted |
| 2026-12-02 | Implementation (Dev): code complete | T-0 to T-12 done, C-1 to C-9 folded in (notes N-1 to N-10). T-9 not written (the guard covers it, as §9 allows). §5 and §13 corrected per SA-K1 / SA-K2 (C-8); §10 SQL moved to `started_at`, live schema check left to QA (C-9). Gates green apart from pre-existing and quarantined failures. Follow-ups F-9 to F-11 added |
| 2026-12-02 | Q-1 answered by the user: A, accept (C-10 met) | `/analytic` will show memory cost under the agent that caused it, and the run's embedding calls on the owner. The must-not is reworded to "nothing charged changes and no Business OS screen changes" (SA-4). No code change follows |
| 2026-12-02 | SA code review: Code Approved | No blocking finding. C-1 to C-9 met; scope lock, rule 8 and tenant isolation hold; T-8 exact. Five Low comments (CR-1 to CR-5): the `()`-prefix brace reuse is sound but leans on the authz helper's contract; `export {}` is required by `isolatedModules`; the caller-supplied session id stays an X1-4b item. Approved for QA |
| 2026-12-02 | QA: PASS WITH NOTES | New suites 9 / 76 green, 0 network refusals; 22 related suites / 634 tests green; sweep's 11 failures identical to base 2dd1186e by test name. Mutations M1 to M6 all turned the guards or suites red; files restored byte-exact. T-8 differential: memory-row cases fail on base and pass on head; no-memory-row cases pass on both. C-9 live check and the §10 production queries owed. E-1 (§4 wording) Low |
| 2026-12-02 | RM: committed, PR #728 opened | Code `3a18cbb5`, docs `61f1a796`, `origin/main` merged in `17d2865a`. Auto-merge off; the user approves the merge |
