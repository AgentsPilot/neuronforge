# Requirement: Accounting for scheduled Business OS automation runs (X-1)

> **Last Updated**: 2026-12-01

**Created by:** BA
**Date:** 2026-12-01
**Status:** Draft. Builds on decisions BD-27 to BD-34 (decided by the user 2026-11-02) and SA rulings SQ-48 to SQ-58 (2026-11-02, amended 2026-11-03). Six new product decisions (XD-1 to XD-6) DECIDED by the user 2026-12-01, all as recommended, with a scope lock (§7). Twelve new technical questions (XSQ-1 to XSQ-12) wait for SA. Not Approved: needs user or TL sign-off. **SA review 2026-12-01: APPROVED WITH CONDITIONS; XSQ-1 to XSQ-12 ruled (§18).**

## Overview

Business OS installs automations for an owner. They run as agents, on a schedule or when the owner presses "run now". Each run can make AI calls. No ledger entry is recorded for scheduled runs today: neither the Business OS credit ledger nor the legacy Pilot-Credit ledger is written. This requirement records each automation run in the Business OS credit ledger at its measured AI cost, on the owner's one balance, like every other piece of work Business OS does for the owner.

This is follow-up **X-1** from PROD-1c F8-3. The same work was scoped on 2026-11-02 as "slice 13" of the [credit deduction requirement](/docs/requirements/BUSINESS_OS_LLM_DEDUCTION_LAYER_REQUIREMENT.md). The user accepted every recommendation then (BD-27 to BD-34), and SA ruled the technical questions (SQ-48 to SQ-58). That text was never committed. **This document restates those decisions and rulings so it stands alone**, re-checks each against today's `main`, and brings to the user only what is new, changed or still open.

Citation rule in this document: "decided 2026-11-02 (slice 13 scoping, uncommitted)" means the user's decision of that date. "SA 2026-11-02" or "SA 2026-11-03" means the SA ruling or amendment of that date. Neither is reopened here unless a section says so.

---

## Table of Contents

1. [Where this comes from](#1-where-this-comes-from)
2. [Facts today (re-checked against main)](#2-facts-today-re-checked-against-main)
3. [Decisions already taken (BD-27 to BD-34)](#3-decisions-already-taken-bd-27-to-bd-34)
4. [SA rulings already taken (SQ-48 to SQ-58)](#4-sa-rulings-already-taken-sq-48-to-sq-58)
5. [What changed since slice 13 was scoped](#5-what-changed-since-slice-13-was-scoped)
6. [The user's questions, and where each is answered](#6-the-users-questions-and-where-each-is-answered)
7. [Decisions for the user (XD-1 to XD-6)](#7-decisions-for-the-user-xd-1-to-xd-6)
8. [Open questions for SA (XSQ-1 to XSQ-12)](#8-open-questions-for-sa-xsq-1-to-xsq-12)
9. [User stories](#9-user-stories)
10. [Functional requirements](#10-functional-requirements)
11. [Non-functional requirements](#11-non-functional-requirements)
12. [Slices](#12-slices)
13. [Acceptance criteria](#13-acceptance-criteria)
14. [Known issues](#14-known-issues)
15. [Out of scope / future roadmap](#15-out-of-scope--future-roadmap)
16. [Open questions](#16-open-questions)
17. [Notes on integration points](#17-notes-on-integration-points)
18. [SA review (2026-12-01)](#18-sa-review-2026-12-01)
19. [Change History](#change-history)

---

## 1. Where this comes from

| Step | Date | What happened |
|---|---|---|
| Slice 13 scoping | 2026-11-02 | BA scoped "charging Business OS automation runs in credits" as slice 13 of the credit deduction requirement |
| User decisions | 2026-11-02 | BD-27 to BD-34: every BA recommendation accepted |
| SA review | 2026-11-02 | APPROVED WITH CONDITIONS. SQ-48 to SQ-58 ruled. A new sub-slice 13a-0 added. Three blocking findings for the charge slice (B-S13-1 to B-S13-3) |
| SA amendment | 2026-11-03 | From the slice 13 workplan review: more call sites, a wider feature list, where the report lives, what the post-run wait must cover |
| User, workplan order | 2026-11-03 | Attribution first, then the logging conversion, so measurement can start sooner |
| Not committed | — | The scoping, the SA review and the workplan exist only in an uncommitted worktree. The committed requirement on `main` does not contain slice 13 |
| PROD-1c F8-3 | 2026-11 | Made the engine choice on the manual run route server-only. Raised follow-up X-1: accounting for scheduled runs |
| User | 2026-12-01 | "Build on slice 13." |

**Mapping of names.** Slice 13's sub-slices map to this document's slices as follows: 13a-0 → X1-0, 13a → X1-1, the dependency slice → X1-2, the allowance revisit → X1-3, 13b → X1-4a and X1-4b, 13c → X1-5. X1-6 is new.

---

## 2. Facts today (re-checked against main)

Read against `main` at 06478e23 on 2026-12-01. Code only; no database read. Figures are kept out of this document.

| # | Fact | Where |
|---|---|---|
| F-1 | Scheduled runs go through the scheduler pass, which claims queued rows and calls `WorkflowPilot.execute` directly, as the agent's owner (`agent.user_id`). No system identity is involved | `lib/execution/scheduledAgentRunner.ts` (`executeOne`) |
| F-2 | No ledger entry is recorded for a scheduled run. The scheduler writes neither `business_os_credit_charges` nor `credit_transactions`, and has never done so (user's check of git history, 2026-11-30) | same file |
| F-3 | The scheduler passes no session id to the pilot, so the pilot mints its own. On a failed attempt, the queue row stores no execution id | `scheduledAgentRunner.ts` (`pilot.execute(…)`, `markFailed`) |
| F-4 | Since commit 6e885a48, an authentication failure is terminal on the first attempt. Other failures retry up to the attempt limit. Before running, the scheduler now checks the plan's connections and skips the run when one is not usable. It also refreshes a stale plan before running | `scheduledAgentRunner.ts` (`isAuthFailure`, `connectionsReady`, `currentPlanIfStale`) |
| F-5 | The scheduler's limits are unchanged: 10 runs drained per pass, in series; a 90-second lease that must exceed the route's 60-second limit | `scheduledAgentRunner.ts` (`DRAIN_PER_PASS`, `LEASE_SECONDS`) |
| F-6 | Workflow AI steps (`feature: 'ai_processing'`, `component: 'step_executor_direct'`) record the owner, the agent and the run's execution id, but **no session id** | `lib/pilot/StepExecutor.ts` (`callLLMDirect`) |
| F-7 | Memory calls still carry no agent, run or session id. The run summary and user-memory extraction record the owner only. The memory search embedding still records `userId: 'system'`, so it lands on the platform account | `lib/memory/MemorySummarizer.ts`, `lib/memory/UserMemoryService.ts`, `lib/memory/MemoryInjector.ts` |
| F-8 | Memory summarisation and user-memory extraction still run after the run returns (fire-and-forget) | `lib/pilot/WorkflowPilot.ts` (step 8 of `execute`) |
| F-9 | Plugin calls write placeholder rows to `token_usage` (`feature: 'pilot'`, a flat token count, zero cost). They are not provider spend | `StepExecutor.ts` |
| F-10 | The pilot writes its own `agent_executions` row with `execution_type: 'manual'` hard-coded, for every run, including scheduled ones. The scheduler's queue row says `'scheduled'`. The scheduler's claim is scoped to `'scheduled'` rows so the pilot's row is never mistaken for queued work | `scheduledAgentRunner.ts` (comment above `pilot.execute`); `lib/pilot/StateManager.ts` |
| F-11 | The manual run route now validates its body with Zod (PROD-1c F8-1). `session_id` is a plain optional string, deliberately not `.uuid()`, so no working caller gets a new 400 | `lib/validation/run-agent-schema.ts` |
| F-12 | The manual run route no longer reads a `user_id` from the body; the run's identity is the session user only (PROD-1c F8-2, pinned by a guard test) | same file; `app/api/run-agent/__tests__/runAgentBoundary.guard.test.ts` |
| F-13 | The engine is chosen by server config only (PROD-1c F8-3). The legacy balance check and the legacy token charge still run on the manual route only, for both engines | `app/api/run-agent/route.ts` |
| F-14 | The sentinel webhook now refuses any caller without the shared secret (a deployment gate, not per-tenant). It still runs the agent detached from the request, after replying | `app/api/sentinel/webhook/[agentId]/route.ts` |
| F-15 | The credit ledger is unchanged. `service` and `action_type` are format-checked, not closed lists. `triggered_by` allows `owner`, `scheduled`, `external`. `action_id` is unique. No migration is needed for a new action type | `supabase/migrations/20261015_business_os_credit_charges.sql` |
| F-16 | No automation-run definition module, policy or run boundary exists yet in `lib/business-os/credits/` or `lib/execution/`. Slice 13's code was never built | directory listings |
| F-17 | The automation catalogue still declares no audience. It has grown since slice 13: it now includes the client-reply drafting automation in two provider variants, a sheet import and a refund assessment | `lib/business-os/automations/types.ts` |
| F-18 | Enforcement is still off. Slices 9, 10 and 12 of the credit deduction requirement (the balance check, pause or degrade at zero, the caps) are not built. Nothing is refused for credits today | committed credit deduction requirement, status line |
| F-19 | The credit history (diary) is parked (BD-17) and ships dark behind an off-by-default flag. The owner sees the Credits card's percentage only | same |
| F-20 | The operator Costs & credits report lives on `/admin/ai-cost`, tab "Summary & checks". The leak check and the Health spend tile read only `business-os-*` features | SA 2026-11-03; `lib/business-os/credits/creditLeakCheck.ts` |
| F-21 | The credit pricing doc's benchmark of 2026-11-03 found agent runs to be the largest recurring AI cost for an active automation account, and said to re-run the allowance sizing (D4) before agent runs reach the ledger | [pricing doc §4b](/docs/architecture/BUSINESS_OS_CREDIT_PRICING.md#4b-benchmark-2026-11-03) |

---

## 3. Decisions already taken (BD-27 to BD-34)

All eight were decided by the user on 2026-11-02 (slice 13 scoping, uncommitted), every one as the BA recommended. They are restated here in neutral words and re-checked against today's code. **None is reopened.** Where today's code or new background bears on one, the "Re-check" column says so, and any new choice is in §7.

| # | Decision (as decided) | Re-check 2026-12-01 |
|---|---|---|
| **BD-27** | Business OS automation runs are recorded in Business OS credits, at their **measured AI cost**, from the same one pool as every other Business OS action (BD-12). A run costs what its AI calls cost, after it ran (BD-1). Not a flat fee per run | Holds |
| **BD-28** | **One owner, one balance.** For a Business OS account, an agent run draws only on Business OS credits and no longer on the legacy Pilot-Credit balance, nor its balance check. Every other account is unchanged. Reached in two steps shipped in the same release: the Business OS entry first, then leaving the legacy balance. Business OS code still never reads or writes Pilot-Credit tables (B-8, RD-2, FR-14); the change is the agent path declining the legacy step for a Business OS account. Existing legacy balances are left as they are (FR-35). **Which runs count: every run of a Business OS account**, whether installed from the catalogue or built in the AgentsPilot app | Holds. The user's request names scheduled runs; this decision covers manual runs too. Whether to keep that scope is **XD-1** |
| **BD-29** | **One run = one action.** The run is charged the measured cost of every AI call it caused, **memory calls included**, whether it succeeded or failed (FR-8). Plugin calls count as zero: their token figure is a placeholder, never converted to credits. A non-AI step joins only once it has a measured cost of its own, through the "Adding a future chargeable service" rules. A run with no AI call costs 0 (FR-7). A retried run that spent again is charged for what it spent (FR-9) | Holds. The cost mix has shifted toward workflow AI steps (§5, C-X1-4); the rule does not depend on the mix |
| **BD-30** | **The trigger is what started the run.** "Run now" is `owner`. A run started by its schedule, including mailbox polling, is `scheduled`. A run started by an inbound event is `external`. Both of the last two show as "automatic". **What the owner sees: the Credits card's percentage only**, moving on its next refresh, with no new wording. A per-automation "credits this period" figure, or turning the diary on, are follow-ups if owners ask | Holds. Q6 asks about this again; see **XD-5** |
| **BD-31** | **The rule at zero, for when enforcement exists.** Automations that write to the owner's clients keep running, and their spend is recorded as overspend (FR-20: no client-facing automation is stopped by an exhausted allowance). Automations that work only for the owner pause, with the same explanation as the owner's assistant. Plus a per-account daily cap on automation runs, sized in slice 12 from real data. Nothing is refused until slices 9, 10 and 12 exist; this requirement only records each automation's audience so those slices can apply the rule | Holds. Enforcement is still off (F-18) |
| **BD-32** | **Measure first, then revisit the allowances (D4) before automation runs reach the card**, with at least 30 days of automation data per active account, through the pricing doc's §6 procedure. The revisit looks at a busy automation's monthly credits, the trial's one-off total, and whether D4's "about 3× a heavy month" still holds | Holds as a gate. Whether existing records already meet the "30 days" part is **XD-2** |
| **BD-33** | **From go-live only.** Nothing before the charge slice goes live is entered in the ledger. No `token_usage` row is converted. Legacy balances are not refunded, zeroed or migrated | Holds |
| **BD-34** | **The owner's message.** Nothing in the product; the user writes personally to the current Founding Partners whose percentage will move | Holds while every account is a test, demo or friendly account. Re-confirm at go-live: **XD-6** |

**Not in scope, as decided with slice 13:** charging for creating an agent; the `insight_automations` system (SA found it makes no AI call of its own, SQ-57); the legacy `credit_transactions` insert issue; enforcement (S-5); selling credits; any change for an account that is not a Business OS account.

---

## 4. SA rulings already taken (SQ-48 to SQ-58)

All TECHNICAL, ruled by SA 2026-11-02 and amended 2026-11-03. Restated briefly. The "Today" column is the BA re-check; SA confirms it under XSQ-11.

| # | Ruling | Today |
|---|---|---|
| **SQ-48** Account test | Use slice 11's `isBusinessOsTenant` unchanged (a business profile, an onboarding message or a plan row), on the **agent row's owner**, read on the server once per run at the run boundary, no cache across requests (one scheduler pass may remember it per owner). `null` = no Business OS entry plus one `error` log, and legacy behaviour kept. The platform account is never a Business OS account. The importer is registered (`business-os-entitlements`) | Holds |
| **SQ-49** Memory calls joined to the run | Filling ids on calls already recorded is **attribution, not new tracking** (BD-10). (a) Every AI call in a run carries the run's grouping id as `sessionId`, plus agent, execution and the real owner instead of `'system'`, through existing parameters (X1-0). (b) The pilot exposes its post-run memory promise; the run boundary awaits it inside the run's scope, within a budget (X1-4b). `usageScope`'s mismatch rule is not relaxed | Holds. Not built (F-6, F-7, F-8) |
| **SQ-50** Ids | The **grouping id is the pilot's session id**: a server-checked UUID known before the run. The scheduler mints one per attempt. On the manual route, the body's `session_id` is used only if it is a UUID. The execution id is never the grouping id. The **action id** is `runAiAction`'s own, per invocation, and is the idempotency key. `service = 'ai'`. No migration, no column | Partly changed: the manual route has Zod now, but `session_id` is not `.uuid()` (F-11). See **XSQ-2** |
| **SQ-51** One hook | **One boundary function in `lib/execution/`**, called by the manual route (both engine branches) and by `scheduledAgentRunner.executeOne`. It asks **one policy function** in `lib/business-os/credits/` whether the owner is a Business OS account and which action type applies; for a Business OS account it wraps the run in `runAiAction`, so the measurement is the in-memory call list, never a re-read of `token_usage`. Nothing in `lib/pilot` compilation or the IR. The sentinel webhook, `process-queue` and the test and calibration paths are not wired (each a known issue). New pattern approved; SA reviews the workplan | Holds |
| **SQ-52** Declared facts | **Two action types**: `automation_run` (owner-facing) and `automation_run_client` (client-facing, template fallback declared `'missing'`). A new **required** `audience` field on every catalogue entry, with a guard test. An agent with no catalogue tag is `owner`. The policy resolves it from the agent's tags on the server. No new `BOS_LLM_AREAS` entry: a charge-and-diary area list extends it with `automations` | Holds, but the catalogue has changed shape (F-17). See **XSQ-4** |
| **SQ-53** Retries | The key stays the action id per invocation. The queue row id is what stays the same across a redelivery; it goes on the Pino line, not the ledger. A reaped or killed-and-retried run spends again, so it is a new action (FR-9). A manual double submit is two runs. The scheduler already meets `durable-queue-drain` | Holds. Fewer retries now (F-4) |
| **SQ-54** Never harm a run | `runAiAction`'s write budgets unchanged. The post-run memory wait has its own budget, never throws, always clears its timer. **The scheduler pass must provably fit its 60 seconds** with the new waits, or the lease reclaims a live run and runs it twice; SA prefers a deadline check before each claimed run. NI-1 to NI-4 unedited, NI-5 re-run, plus new agent-path proofs | Holds. The pre-run connection check (F-4) adds time to each run; see **XSQ-3** |
| **SQ-55** One definition | **One exported module** in `lib/business-os/credits/` holds the positive list of agent-run AI features (`memory_system`, `ai_processing`, `agentkit_execution`, `orchestration`, `business_insights`, `plugin_execution`), with `pilot` at zero. The report and the monitoring slice both import it. A guard fails on any unclassified `feature:` literal in `lib/pilot`, `lib/memory`, `lib/orchestration`, `lib/server` or `runAgentKit.ts`. Comparison on the effective service. The leak check pairs by `session_id`, so monitoring lands after X1-0 | Holds |
| **SQ-56** Empty runs | A follow-up outside this work: the pilot may skip memory work when a run did nothing. X1-1 measures the size of that saving | Holds |
| **SQ-57** `insight_automations` | No AI call of its own. Nothing to scope | Holds |
| **SQ-58** Leaving the legacy balance | For a Business OS account, the manual route skips the **whole** legacy balance check and the legacy token charge. That is the only place either runs. `account_frozen` is untouched but no longer gates a Business OS account's runs (nothing sets it today). A pin test shows any other account's legacy calls are unchanged | Holds (F-13). Only if XD-1 keeps the full scope |

**SA blocking findings, still binding on the charge slice:** B-S13-1 (the run's calls must reach its scope: attribution plus the awaited memory work), B-S13-2 (a server-checked UUID grouping id), B-S13-3 (the scheduler pass fits its time limit).

**SA amendment 2026-11-03, still binding:** X1-0 also covers the summariser's own embedding and the AgentKit memory path reached from the pilot; consolidation and batch embeddings stay on the platform account (not caused by a run). The report's run set comes from the pilot's `workflow_executions`. The scheduler records the attempt's session id on its queue row on **every** outcome, so a failed attempt can be linked. After X1-0, run-path embedding cost moves from the platform account to its owner, and an execution's recorded cost starts to include its memory rows; both are admin-only shifts, not leaks.

---

## 5. What changed since slice 13 was scoped

Slice 13 was read against `main` 7c0b328b. Today's `main` is about a month newer. Each item says what it changes.

| # | Change | Effect on this work |
|---|---|---|
| **C-X1-1** | The manual route now has a Zod body schema (F8-1), but `session_id` is a plain string by design | B-S13-2 is half met. The `.uuid()` part conflicts with F8-1's "no new 400" choice. **XSQ-2** |
| **C-X1-2** | The manual route no longer reads a body `user_id` (F8-2) | Slice 13's KI-41 (the queue branch read the account from the request) is closed. **XSQ-7** confirms |
| **C-X1-3** | The user's background says every AI call of these runs is in `token_usage` with owner, agent and execution id. Slice 13 said memory rows carry none of those | Both hold, for different features. Workflow AI steps carry them (F-6). Memory calls still do not, and the memory search embedding is recorded on the platform account (F-7). A count keyed on agent id or on `step_executor_direct` sees only workflow AI steps. **XSQ-1** (fact question) |
| **C-X1-4** | The cost mix has moved. Slice 13 found memory calls to be most of the cost. Today, workflow AI steps carry most of it (the user's background; pricing doc §4b), after per-step model routing reached these plans | The bulk of the cost is already attributed per owner, agent and run. X1-0 is still required for the charge, but matters less for measurement. Feeds **XD-2** |
| **C-X1-5** | The scheduler changed (6e885a48 and later): authentication failures are terminal at once; unusable connections skip the run before it starts; stale plans are refreshed first | Fewer repeated runs. A skipped run makes no AI call, so it has nothing to record. SQ-53 holds. The pre-run check adds time inside the 60-second pass (**XSQ-3**) |
| **C-X1-6** | Line references in slice 13's verified facts (V13-1, V13-9, V13-15, C-S13-7) have moved | The workplan re-verifies every reference. No ruling depends on a line number |
| **C-X1-7** | The catalogue has grown, and client-reply drafting is now catalogue entries in two provider variants | SQ-52's note that the mailbox channel is "not a catalogue entry" may be stale. **XSQ-4** |
| **C-X1-8** | The sentinel webhook is now behind a shared-secret gate. It still runs detached | SQ-51's reason for leaving it out still holds. **XD-3** |
| **C-X1-9** | The pricing doc's 2026-11-03 benchmark already asks for the D4 re-run before agent runs reach the ledger | Consistent with BD-32. **XD-2** |
| **C-X1-10** | The user verified the label: scheduled runs appear as `execution_type = 'manual'` in `agent_executions` | Slice 13 knew this and worked around it (the report reads the scheduler's own row). Fixing it is new: **XD-4**, **XSQ-6** |
| **C-X1-11** | The committed credit deduction requirement still says agent work is never entered in the Business OS ledger (§4 Scenario 3, §6, §8, §16) | Once this requirement is approved, those rows get a dated pointer here, old wording kept as superseded (§17) |
| **C-X1-12** | Part of the `console.*` debt in the memory services appears to have been converted since slice 13 counted it | The rule 3 counts are re-taken before X1-0 (**XSQ-10**) |

No change found contradicts a user decision (BD-27 to BD-34).

---

## 6. The user's questions, and where each is answered

| # | Question | Answer | Source |
|---|---|---|---|
| Q1 | Which ledger and which action type? | `business_os_credit_charges`, `service = 'ai'`, action type `automation_run` (owner-facing) or `automation_run_client` (client-facing), from a required `audience` on each catalogue entry. No legacy ledger write (B-8). No migration | Decided: BD-12, BD-13, BD-28. SA: SQ-50, SQ-52. New: **XSQ-4** (audience on the grown catalogue) |
| Q2 | What a run costs: actual AI spend, a flat amount, or both? Do plugin calls cost anything? | Actual measured AI spend only, memory calls included, converted at the credit value. No flat fee. Plugin calls count as zero until a plugin has a measured cost of its own | Decided: BD-27 (A), BD-29 (A) |
| Q3 | When does the charge happen, and how does it stay idempotent on a retry? | Once per run, when the run (and its awaited memory work) ends. The key is a fresh action id per attempt. A retried attempt that spent again is a new entry for its new spend; the same attempt written twice gives one entry. The scheduler already meets `durable-queue-drain` | Decided: BD-29. SA: SQ-50, SQ-53, SQ-54. New: **XSQ-3** (time budget re-check) |
| Q4 | What happens when the balance is too low? What does the owner see? | Today nothing is refused: enforcement is off. When it exists: client-facing automations keep running and the spend is recorded as overspend; owner-only automations pause with the assistant's explanation; a daily per-account cap is sized in slice 12. The card never shows a negative figure; it shows 0% left. The owner sees the card's percentage | Decided: BD-31, BD-30. No new item |
| Q5 | Is the sentinel webhook in scope? | No, as ruled by SA: its run is detached from the request and needs its own fix first. Recorded as a known issue; the extended leak check reports its spend | SA: SQ-51. New: **XD-3** asks the user to confirm |
| Q6 | Does it show in the owner's credit history and the admin finance pages? | Owner: the Credits card's percentage moves; the diary stays parked (BD-17). Admin: a read-only automation-spend section on the AI cost page, and the entries appear in every admin view that already reads the ledger | Decided: BD-30, BD-17. SA 2026-11-03 (report location). New: **XD-5**, **XSQ-8** |
| Label | Scheduled runs are recorded with `execution_type = 'manual'`. Fix it here? | The accounting does not depend on the label: the trigger is set at the run boundary. Fixing it is a separate small slice, if the user wants it | New: **XD-4**, **XSQ-6** |

---

## 7. Decisions for the user (XD-1 to XD-6)

Only what is new, changed or still open. Each has options and a BA recommendation. The user decides.

> **DECIDED by the user 2026-12-01: all six as recommended** — XD-1 A (every run of a Business OS account, and those accounts leave the legacy balance), XD-2 A (the 30-day step is met once the C-X1-c1 database check confirms coverage), XD-3 A (sentinel stays out), XD-4 A (the label fix is slice X1-6), XD-5 A/A (owner: card % only; admin: the AI cost page section, Finance page unchanged), XD-6 A (a personal note at go-live).
>
> **Scope lock (user, 2026-12-01).** The user asked for a tight focus on this problem and no widening of scope as the work goes along. The scope is §12's slices X1-0 to X1-6 as SA re-sized them (§18.6), under C-X1-c1 to C-X1-c10. Anything found along the way that is not needed to make those slices correct goes to §15 or a follow-up list, never into a slice. A change to this scope needs the user's explicit yes.
>
> **X1-0 owner-visible effect (user, 2026-12-02: accepted, option A).** Once a run's memory calls carry the run's ids, the owner's agent Analytics page shows memory cost under the agent that caused it, and the run's lookups appear on the owner. For X1-0, "no owner-visible change" therefore reads: nothing charged changes and no Business OS screen changes. Detail: the X1-0 workplan, SA review Q-1.

### XD-1 — Scope: every automation run, or scheduled runs only?

On 2026-11-02 the scope was every run of a Business OS account, started by the clock or by hand, plus moving those accounts off the legacy balance (BD-28). The request for X-1 names scheduled runs.

| Option | What it means | For | Against |
|---|---|---|---|
| **A. Keep slice 13's full scope** | Scheduled and hand-started runs both go to the Business OS ledger. Business OS accounts stop using the legacy balance (X1-5) | One owner, one balance, one rule. The same automation is treated the same whether the clock or the owner started it. The hidden legacy balance can no longer stop an owner's "run now" (KI-X1-3) | About 1 day more (X1-5). Touches the manual run route again |
| B. Scheduled runs only | Only clock-started runs go to the Business OS ledger. Hand-started runs stay on the legacy balance | Smaller change | Two balances for one owner. "Run now" and the schedule follow different rules for the same automation. The hidden legacy stop stays |

**BA recommendation: A**, as already decided in BD-28. This is a confirmation, not a new choice; the BA will not narrow it without the user's yes.

### XD-2 — The "measure for 30 days" step: already met, or start a fresh window?

BD-32 says: measure at least 30 days of automation spend per active account, then revisit the allowances before runs reach the card. Slice 13 planned to start that window only after X1-0 tags memory calls with their run. Since then, records exist for about two months, and the largest part of the cost (workflow AI steps) already carries owner, agent and run (C-X1-4).

| Option | What it means | For | Against |
|---|---|---|---|
| **A. Treat it as met per account, after SA checks the data** | SA confirms what the existing records cover (XSQ-1), including the memory calls that carry the owner but not the run. The allowance revisit (X1-3) runs on that data now. X1-0 still ships before the charge | Saves about a month. Two months of data is more than BD-32 asked for. The revisit needs the monthly figure per account, which the records can give, not the per-run split | A small part of memory spend (the search embedding) sits on the platform account and must be estimated, not counted |
| B. Keep the original order | Ship X1-0, then measure a fresh 30 days, then revisit | Every call counted exactly | About a month's delay for little extra accuracy |
| C. Skip the revisit | Go straight to the charge | Fastest | Against BD-32. Owners' percentages could fall sharply; the pricing doc already says the smallest plan's allowance may be too low for an active automation account |

**BA recommendation: A.**

### XD-3 — The sentinel webhook: confirm it stays out

The sentinel webhook also runs agents, started by an outside system. SA ruled it out of scope on 2026-11-02 because its run is detached from the request, so a ledger entry written inside it would be detached too. Since then the route gained a shared-secret gate; per-agent secrets are a separate piece of work. The run is still detached.

| Option | For | Against |
|---|---|---|
| **A. Keep it out; scope it later with its per-agent authentication work** | No change to an uncertain route. The extended leak check (X1-2) reports its spend, so nothing is hidden from us | Runs started this way are not in the owner's credits until that later work |
| B. Bring it in now | Every run path covered | It first needs the detached-run fix and its own review. Adds days and risk to this work |

**BA recommendation: A.**

### XD-4 — The `execution_type` label on scheduled runs

Every run writes a record that says `manual`, even when the schedule started it. The scheduler's own queue record says `scheduled`, so the truth is stored, but in a second row. The ledger entry will carry the right trigger either way (BD-30), so the accounting does not need the label fixed.

| Option | For | Against |
|---|---|---|
| **A. Fix it here, as its own small last slice (X1-6)** | Run history and admin views tell the truth. Reports stop needing the workaround | About 1 day. Touches the shared engine's run record, and must not confuse the scheduler's queue (SA, XSQ-6) |
| B. A separate follow-up outside this requirement | Keeps this requirement to accounting only | The wrong label stays until someone schedules the follow-up |
| C. Leave it | No work | Every report that reads the label stays wrong |

**BA recommendation: A**, independent of the charge slices so it never delays them.

### XD-5 — What the owner and the admin see

**Owner.** BD-30 decided: the Credits card's percentage only. The credit history (diary) is parked (BD-17).

| Option | For | Against |
|---|---|---|
| **A. Card only, as decided** | No new screen. Consistent with BD-17 | An owner whose percentage falls after an automation runs has no breakdown |
| B. Add "credits used this period" per automation on the automations list (a follow-up) | Answers "why did my percentage fall?" where the owner looks after automations | New owner-facing wording in three languages. Better decided once real figures are known |
| C. Turn the diary on | Every entry visible | Reverses BD-17 |

**BA recommendation: A now, B as a follow-up** once the first month of real entries is known.

**Admin.** The ledger entries appear in every admin view that already reads the ledger. A read-only automation-spend section is added to the AI cost page (X1-1).

| Option | For | Against |
|---|---|---|
| **A. AI cost page section plus the existing ledger views; no change to the Finance page** | Reuses what exists. The Finance page is about money received, not cost | One more place to look for automation spend |
| B. Also add automation spend to the Finance page | One page for everything | The Finance page mixes payments and cost; new design work |

**BA recommendation: A.** SA confirms which admin views read the ledger (XSQ-8).

### XD-6 — The owner message on the day it changes

BD-34 decided a personal note from the user, because every account was a test, demo or friendly account.

| Option | For | Against |
|---|---|---|
| **A. Keep BD-34, re-checked at go-live** | No code. Right while all accounts are known to the user | — |
| B. A one-time in-product notice, if any paying owner exists at go-live | Reaches owners the user does not know personally | A new UI pattern |

**BA recommendation: A.** At go-live, if any account is a paying customer the user does not know personally, the BA brings B back as a decision.

---

## 8. Open questions for SA (XSQ-1 to XSQ-12)

Technical only. Each has a BA-suggested resolution. None blocks the user's decisions. XSQ-1 blocks X1-3 if XD-2 is A.

- [x] **XSQ-1 — What the existing records cover** (raised by: BA, 2026-12-01 | status: **ruled by SA 2026-12-01, code part answered; the read-only database part is owed before X1-3 (§18, C-X1-c1)** | blocks: X1-3). The user's background and slice 13 disagree on what a run's records carry (C-X1-3). *Suggested resolution:* SA confirms from the code, and with a read-only query, which AI features a scheduled run writes today; which carry owner, agent and run; which carry the owner only; and which land on the platform account. SA also checks whether memory summarisation is switched on for these runs in the memory config, and whether `orchestration`, `business_insights` or `plugin_execution` ever appear on them. Figures go to the private note only.
- [x] **XSQ-2 — The grouping id on the manual route** (raised by: BA | status: **ruled by SA 2026-12-01: suggested resolution accepted, extended to the AgentKit branch (§18)** | blocks: X1-4b). SQ-50 required `.uuid()` and a 400; F8-1 kept `session_id` a plain string so no working caller gets a new 400 (C-X1-1). *Suggested resolution:* no new 400. The run boundary uses the body's `session_id` as the grouping id only when it is a UUID; otherwise it mints a server UUID and passes that as the pilot's session id. SA checks the effect on live-progress correlation, which keys on the same id.
- [x] **XSQ-3 — The scheduler's time budget, re-checked** (raised by: BA | status: **ruled by SA 2026-12-01: replaced by a claim-one-at-a-time deadline loop (§18)** | blocks: X1-4b). The pre-run connection check and plan refresh now run inside each attempt (C-X1-5), before the new waits SQ-54 adds. *Suggested resolution:* the X1-4b workplan proves the worst-case pass fits 60 seconds with all of them, without moving the 60 / 90 pair; SA's preferred deadline check before each claimed run (releasing claims not started) stays the default.
- [x] **XSQ-4 — Audience on the grown catalogue** (raised by: BA | status: **ruled by SA 2026-12-01: accepted; the mailbox channel still exists beside the catalogue (§18)** | blocks: X1-4a). New entries exist, two of them variants of one job in a variant group (C-X1-7). *Suggested resolution:* every entry declares `audience`; a guard also checks that all entries in one variant group declare the same audience. SA confirms whether a separately tagged mailbox channel still exists beside the catalogue entries, and what it declares.
- [x] **XSQ-5 — Test runs on the manual route** (raised by: BA | status: **ruled by SA 2026-12-01: accepted, no product angle (§18)** | blocks: X1-4b). The manual route runs `execution_type: 'test'` in calibration mode. Slice 13 left calibration paths out, but this one passes through the same route. *Suggested resolution:* treat it like any hand-started run (the owner pressed it and the spend is real, BD-1), so it gets a ledger entry with trigger `owner`. If SA sees a product angle (for example, owners testing a new automation), it goes to the user through the BA.
- [x] **XSQ-6 — Correcting the label safely** (raised by: BA | status: **ruled by SA 2026-12-01: suggested resolution NOT accepted; one row per run instead, re-sized (§18)** | blocks: X1-6). The pilot's run record says `manual` for every run, and the scheduler's claim relies on that to tell its queue rows apart (F-10). *Suggested resolution:* the trigger reaches the pilot through the options object that replaces the positional parameters, and the pilot writes it. The scheduler's claim is narrowed so it can never match a pilot-written row (for example, by status and lease as well as type). SA rules the exact guard and whether other readers of the label change behaviour.
- [x] **XSQ-7 — Confirm KI-41 is closed** (raised by: BA | status: **ruled by SA 2026-12-01: confirmed closed (§18)** | blocks: nothing). F8-2 removed the body `user_id` (C-X1-2). *Suggested resolution:* SA confirms the queue branch now takes the account from the session, and slice 13's KI-41 is closed.
- [x] **XSQ-8 — Which admin views will show the new entries** (raised by: BA | status: **ruled by SA 2026-12-01: all resolve through the declarations; the new area needs labels (§18)** | blocks: nothing). *Suggested resolution:* SA lists the admin views that read the ledger (per-account credits, AI activity, the Costs & credits report) and confirms each shows the two new action types without change, or names the label work needed.
- [x] **XSQ-9 — Other run paths still present** (raised by: BA | status: **ruled by SA 2026-12-01: treat both as reachable known paths (§18)** | blocks: X1-2). `process-queue` and `run-scheduled-agents-direct` still exist. *Suggested resolution:* SA confirms whether either is reachable in production today, so the known-issues list and the leak check name them correctly.
- [x] **XSQ-10 — Logging debt recount** (raised by: BA | status: **ruled by SA 2026-12-01: recounted, order stands (§18)** | blocks: X1-0). Some memory services now use the Pino logger (C-X1-12). *Suggested resolution:* Dev recounts the `console.*` calls in every file X1-0 touches; the user's 2026-11-03 order (attribution first, then conversion) stands.
- [x] **XSQ-11 — Re-verify slice 13's verified facts** (raised by: BA | status: **ruled by SA 2026-12-01: re-verified, changes recorded (§18)** | blocks: X1-0). *Suggested resolution:* SA re-reads V13-1 to V13-18 and the 2026-11-03 amendment against today's `main` and records any that changed. The BA re-check in §4 is a starting point only.
- [x] **XSQ-12 — The legacy execution quota** (raised by: BA | status: **ruled by SA 2026-12-01: a generic caller option, in X1-5 (§18)** | blocks: X1-5). Slice 13's KI-38: a legacy run-count limit in the shared engine applies to every run, scheduled ones included. No account has a limit set today. *Suggested resolution:* in line with BD-28 ("one owner, one balance"), a Business OS account skips this limit too. Because it lives in the shared engine, not the manual route, SA rules where the skip goes and whether it belongs in X1-5 or its own slice.

---

## 9. User stories

- As a Business OS owner, I want the work my automations do to count against my one credit balance, so that my balance tells the truth about the work done for me.
- As a Business OS owner, I want a run that made no AI call to cost nothing, and a run to cost only what it actually spent, so that I am never charged for cost that did not exist.
- As a Business OS owner, I want an automation that writes to my clients to keep running even when my credits run out (once limits are enforced), so that my clients are never left without an answer.
- As a Business OS owner, I want one balance, not two, so that I never meet a limit I cannot see or top up.
- As an operator, I want to see automation spend per account, by feature, trigger and agent, so that allowances can be sized on real use before owners' percentages move.
- As an operator, I want the nightly leak check to report any automation spend with no ledger entry, so that a missed entry is caught the next day.
- As an operator, I want each run's trigger to be recorded truthfully, so that reports need no workaround.

---

## 10. Functional requirements

Restated from slice 13's FR-51 to FR-59, renumbered for this document, with new items marked.

1. **FR-X1-1 (FR-51)** A run belongs to a Business OS account when the account test of SQ-48 says so, applied to the agent row's owner on the server, once per run. When the test cannot answer, no Business OS entry is written and one `error` line is logged.
2. **FR-X1-2 (FR-52)** One run is one ledger entry, at the measured AI cost of every call it caused, memory calls included, recorded as `automation_run` or `automation_run_client` from the catalogue entry's required `audience`.
3. **FR-X1-3 (FR-53)** Plugin calls count as zero. A placeholder token count is never converted. The cost comes from the run's own in-memory list of calls, never from re-reading `token_usage`.
4. **FR-X1-4 (FR-54)** Writing the entry never changes a run's result, never throws into the run, and stays within the agreed time budgets.
5. **FR-X1-5 (FR-55)** The trigger is what started the run: `owner`, `scheduled` or `external`.
6. **FR-X1-6 (FR-56)** The account comes from the agent row on the server, never from a request.
7. **FR-X1-7 (FR-57)** Entries start at go-live. Nothing earlier is entered.
8. **FR-X1-8 (FR-58)** Only if XD-1 is A: Business OS accounts leave the legacy token charge and the legacy balance check. Every other account is unchanged.
9. **FR-X1-9 (FR-59)** Every AI call made during a run, memory calls included, carries the run's grouping id, the agent, the run and the owner's account id (never `'system'`), through existing parameters. This changes no cost and no run behaviour.
10. **FR-X1-10 (new, SQ-55)** One shared definition of "agent-run AI spend" is used by the operator report and the monitoring slice, guarded so a new AI feature on the run path cannot go unclassified.
11. **FR-X1-11 (new, SA 2026-11-03)** The scheduler records each attempt's session id on its queue row on every outcome, success or failure.
12. **FR-X1-12 (new, only if XD-4 is A)** A run's own record states the trigger that started it.

---

## 11. Non-functional requirements

- **Performance:** a scheduler pass still fits within its 60-second limit at the worst case, with no change to the 60 / 90 pair (B-S13-3). The ledger write and the memory wait have fixed budgets (SQ-54).
- **Security:** the account is always the agent row's owner, read on the server (FR-X1-6). Service-role writes are tenant-safe (`tenant-isolation-guard` skill). Admin surfaces gate with `requireAdmin` as the first statement. Nothing in the ledger holds prompts, model output or owner text.
- **Correctness:** the same attempt written twice gives one entry (unique action id). A real retry that spent again is a new entry. Plugin placeholders are never money.
- **Reuse:** `runAiAction`, the existing ledger and its record function, the slice 11 account test, the existing report page and the existing leak check. No migration (N-S13-4); if a workplan finds it needs one, the number is agreed with the user before any SQL is written.
- **Observability:** every entry and every failed write has one Pino line with account, agent, run and queue row. One audit entry per recorded run, which archiving already handles.
- **Logging:** files touched follow rule 3: flag, propose, convert with the user's approval.
- **Testability:** NI-1 to NI-4 unedited, NI-5 re-run, new proofs that a hung or failing write, a hung memory promise or a failing policy read leaves the run unchanged.
- **Accessibility:** no new owner-facing UI in these slices. The admin section follows the admin layout standard.

---

## 12. Slices

Small, numbered, a few days each, each shipped alone. Nothing is refused in any slice; enforcement stays off. Every PR is opened and merged with the user's approval.

| Slice | Scope title | Contents | Must not | Depends on | Size |
|---|---|---|---|---|---|
| **X1-0** (13a-0) | **Tag each run's AI calls with the run** | Workflow AI steps, the memory summary and its embedding, user-memory extraction, the memory search embedding and the AgentKit memory path reached from the pilot carry the run's grouping id, agent, run and the owner (not `'system'`), through existing parameters (SQ-49 a, SA 2026-11-03) | No ledger write, no cost or behaviour change, no migration, no owner-visible change. Does not change when memory work runs | XSQ-10, XSQ-11 | ≈ 1.25 d, plus any agreed logging conversion |
| **X1-1** (13a) | **Measure automation spend, read-only** | A section on `/admin/ai-cost`, "Summary & checks": per Business OS account and window, agent runs and their AI cost by feature, trigger and agent, in credits. Built on the shared definition module and its guard (SQ-55). Runs from the pilot's `workflow_executions`; trigger from the scheduler's own row; failed attempts before X1-0 shown as a counted "not linked" line | No write of any kind, no change to the run path, no migration. `requireAdmin` first. Repository reads only | Can run beside X1-0. Per-agent split of memory rows only for runs after X1-0 | ≈ 2 d |
| **X1-2** (dependency) | **Monitoring sees agent spend** | The nightly leak check and the Health "Recorded AI cost" tile count Business OS accounts' agent-run AI features, from the same definition module | No ledger write. No change to the charge path | After X1-0 (pairing by session id); XSQ-9 | ≈ 1.5 d (SA sizes) |
| **X1-3** | **Revisit the allowances (D4)** | The pricing doc's §6 procedure with automation spend added to each plan's heavy month. Recorded in its revision log. The user decides any new numbers | No code unless the user changes a number | XD-2; XSQ-1; X1-1 if XD-2 is B | Analysis, ≈ 0.5 d, plus the user's decision |
| **X1-4a** | **Declare automation runs as chargeable actions (inert)** | The two action types with en / he / es labels, the required catalogue `audience` and its guards, the charge-and-diary area list, and the policy function in `lib/business-os/credits/` with its registered account-test import. Nothing calls the policy yet | No run-path change. No ledger write | XSQ-4 | ≈ 1.5 d |
| **X1-4b** | **Record a ledger entry per automation run** | The one run boundary in `lib/execution/`, called by the scheduler and the manual route (both engines). The grouping id (XSQ-2). The post-run memory promise awaited within its budget. The scheduler deadline check. Session id on every queue-row outcome (FR-X1-11). New proofs | No refusal, no pre-check, no card wording change, no historical entries. Non-Business OS accounts untouched. Legacy charge still runs on manual runs until X1-5. Sentinel, `process-queue` and test paths not wired | X1-0, X1-2 merged, X1-3 decided, X1-4a; B-S13-1 to B-S13-3 answered in its workplan; SA workplan review | ≈ 2.5 d |
| **X1-5** (13c) | **Business OS accounts leave the legacy balance** | Only if XD-1 is A. On the manual route, a Business OS account skips the legacy balance check and the legacy token charge. A pin test shows every other account is unchanged. The execution quota per XSQ-12 | No change to legacy balances, `account_frozen`, `credit_transactions` history or any other account | X1-4b; same release, straight after | ≈ 1 d |
| **X1-6** | **Record the true trigger on each run** | Only if XD-4 is A. The pilot's run record carries the trigger that started the run; the scheduler's claim cannot match it | No change to the ledger, the queue's behaviour or any figure | XSQ-6. Independent of X1-4 | ≈ 1 d |
| **Total** | | | | | **≈ 11 d** of build, plus any logging conversion and the user's allowance decision |

**Order.** X1-0 and X1-1 first, in parallel. X1-2 after X1-0. X1-3 as soon as its data is ready (now, if XD-2 is A). X1-4a any time; X1-4b only after X1-0, X1-2 and X1-3. X1-5 in the same release as X1-4b, never before it, so a manual run always has a ledger entry in one system or the other. X1-6 whenever SA has ruled XSQ-6.

---

## 13. Acceptance criteria

- [ ] **AC-X1-1 (AC-57, X1-0)** For a Business OS account, every AI call made during a run, memory calls included, is recorded with the run's grouping id, the agent, the run and the owner's account id (not `'system'`). No ledger or totals row changes. The run's result, steps and cost are the same as before.
- [ ] **AC-X1-2 (AC-47, X1-1)** For a Business OS account and window, the admin report shows its agent runs and their AI cost by feature, in credits, matching a direct read-only count. Plugin rows count as 0. A non-Business OS account does not appear. No row is written. A non-admin gets 403. The trigger comes from the scheduler's own row, never from the pilot's row. Memory rows from before X1-0 show as one unsplit figure per account.
- [ ] **AC-X1-3 (AC-56, X1-2)** The leak check and the Health spend tile include Business OS accounts' agent-run AI spend. A test account with one run that has no ledger entry is reported.
- [ ] **AC-X1-4 (new, X1-4a)** Every catalogue entry declares an audience; a guard fails on a missing one and on two variants of one job that disagree. Both action types carry labels in en, he and es, enforced by the existing type check.
- [ ] **AC-X1-5 (AC-48, X1-4b)** A run of a Business OS account that made AI calls writes exactly one ledger entry: `service = 'ai'`, the run's grouping id, its own action id, the trigger, the outcome. Its cost equals the sum of every AI call the run caused, memory calls included. A run with only plugin calls is 0. A failed run is entered at what it spent.
- [ ] **AC-X1-6 (AC-49, X1-4b)** Writing the same attempt twice gives one entry. A retried attempt that made new calls is entered for them.
- [ ] **AC-X1-7 (AC-50, X1-4b)** With the write forced to fail, throw or hang, the run completes with the same result and the scheduler's row is unchanged; one `error` line names account, run and action id; the added delay stays within budget. The leak check reports it that night.
- [ ] **AC-X1-8 (AC-51, X1-4b)** A run by a non-Business OS account writes no Business OS entry, and its legacy behaviour is unchanged.
- [ ] **AC-X1-9 (AC-52, X1-4b)** "Run now" is entered as `owner`, a scheduled run as `scheduled`. The card reflects a scheduled run on its next refresh, with no new wording.
- [ ] **AC-X1-10 (AC-53, X1-4b)** The account on an entry is the agent row's owner, read on the server. A request naming another account or agent changes nothing.
- [ ] **AC-X1-11 (AC-54, X1-4b)** On go-live day, no earlier run is entered, and no `token_usage` row is converted.
- [ ] **AC-X1-12 (new, X1-4b)** The worst-case scheduler pass, with every new wait, is shown to fit 60 seconds; a claimed run that cannot start before the deadline is released, not run late.
- [ ] **AC-X1-13 (AC-55, X1-5)** For a Business OS account, a manual run writes no legacy charge, is never refused by the legacy balance check, and leaves the legacy balance unchanged. For any other account, the same run makes the same legacy calls with the same arguments before and after (pinned by a test).
- [ ] **AC-X1-14 (new, X1-6)** A scheduled run's own record states `scheduled`, a manual run's states `manual`. The scheduler never claims a pilot-written row. No other figure changes.

---

## 14. Known issues

| Id | Description | Status |
|---|---|---|
| **KI-X1-1** (KI-28) | No ledger entry is recorded for scheduled automation runs today | Open: closed by X1-4b |
| **KI-X1-2** (KI-29) | Memory calls cannot be tied to their run from the records; the memory search embedding sits on the platform account | Open: closed by X1-0 |
| **KI-X1-3** (KI-31) | The legacy balance check can refuse a Business OS owner's "run now" on a balance they cannot see or top up. It does not apply to scheduled runs | Open: closed by X1-5 if XD-1 is A |
| **KI-X1-4** (KI-30) | Plugin rows carry a placeholder token figure. The legacy charge counts it; Business OS credits do not, so the two systems disagree on the same run, by design | Informational |
| **KI-X1-5** (KI-32) | Mailbox polling runs are `scheduled`, not `external`, so slice 12's stranger cap (which counts `external`) would not see an inbox flood | Open: for slice 12 |
| **KI-X1-6** (KI-33) | The owner sees the percentage fall with no per-automation breakdown | Accepted with BD-17; follow-up per XD-5 B |
| **KI-X1-7** (KI-34) | Between X1-4b and X1-5, a manual run is entered in both systems. Same release, so the window is short; the legacy balance holds no money | Accepted |
| **KI-X1-8** (KI-35) | A busy automation can use up a trial's one-off total | Open: X1-3 |
| **KI-X1-9** (KI-36) | Until X1-2 lands, a run with no ledger entry is not caught by monitoring | Open: X1-2 before X1-4b |
| **KI-X1-10** (KI-38) | A legacy run-count limit in the shared engine applies to every run. None is set today | Open: XSQ-12 |
| **KI-X1-11** (KI-39) | Some run paths are outside this work: the sentinel webhook, `process-queue`, and the sandbox, calibration and test-run paths. The leak check reports their AI spend | Accepted. Each needs its own scoping. Sentinel per XD-3 |
| **KI-X1-12** (KI-40) | One audit entry per recorded run | Accepted: archiving handles the volume |
| **KI-X1-13** (new) | Every run's own record says `manual`, whatever started it | Open: X1-6 if XD-4 is A |
| **KI-X1-14** (new) | Existing measurements keyed on agent id see workflow AI steps but not memory calls, so they understate run cost | Open: XSQ-1, then X1-0 |
| Closed | Slice 13's KI-41 (the manual route's queue branch read the account from the request) | Closed by PROD-1c F8-2, pending XSQ-7 |

---

## 15. Out of scope / future roadmap

- Enforcement at zero (slices 9, 10, 12 of the credit deduction requirement). BD-31 sets the rule they will apply.
- The automation run cap (slice 12).
- A per-automation credits figure for owners (XD-5 B), and the parked diary (BD-17).
- The sentinel webhook (XD-3), `process-queue` and the test and calibration paths (KI-X1-11).
- Skipping memory work on empty runs (SQ-56).
- Charging for creating an agent.
- Any non-AI cost on a run (a paid plugin API), until it has a measured cost through the "Adding a future chargeable service" rules.
- The legacy `credit_transactions` insert issue.
- Any change for an account that is not a Business OS account.

---

## 16. Open questions

- [ ] XD-1 to XD-6 (raised by: BA | status: pending user input). See §7.
- [x] XSQ-1 to XSQ-12 (raised by: BA | status: ruled by SA 2026-12-01; XSQ-1's database read still owed before X1-3). See §8 and §18.

---

## 17. Notes on integration points

- **Run paths.** `lib/execution/scheduledAgentRunner.ts` (`executeOne`); `app/api/run-agent/route.ts` (both engine branches, the legacy check and charge). New: one run boundary in `lib/execution/`.
- **Engine, attribution only.** `lib/pilot/WorkflowPilot.ts` (session id, post-run memory promise), `lib/pilot/StepExecutor.ts` (`callLLMDirect`), `lib/memory/MemorySummarizer.ts`, `lib/memory/UserMemoryService.ts`, `lib/memory/MemoryInjector.ts`, `lib/agentkit/runAgentKit.ts`. Nothing in compilation or the IR. `lib/pilot/StateManager.ts` for X1-6 only.
- **Measurement.** `lib/ai/usageScope.ts`; `runAiAction` in `lib/business-os/llm/aiActionAudit.ts` (the action declarations); `lib/business-os/llm/aiChargeRecorder.ts`.
- **Ledger.** `business_os_credit_charges` and its record function (unchanged, no migration). The charge repository.
- **Policy and definition.** New modules in `lib/business-os/credits/`. The account test from `lib/business-os/entitlements/` (registered importer).
- **Catalogue.** `lib/business-os/automations/types.ts` and its entries (the `audience` field).
- **Monitoring and reports.** `lib/business-os/credits/creditLeakCheck.ts`; the Health spend tile; `/admin/ai-cost` "Summary & checks".
- **Tables read.** `token_usage`, `agent_executions`, `workflow_executions`, `agents`, and the tables the account test reads. Written: `business_os_credit_charges` and its totals, through the existing function only.
- **Documents to amend once approved.** The [credit deduction requirement](/docs/requirements/BUSINESS_OS_LLM_DEDUCTION_LAYER_REQUIREMENT.md) §4 Scenario 3, §6, §8 and §16 rows get a dated pointer here, old wording kept as superseded. The [pricing doc](/docs/architecture/BUSINESS_OS_CREDIT_PRICING.md) §6 and revision log after X1-3.
- **Skills.** `bos-llm-call-standards`, `business-os-entitlements`, `tenant-isolation-guard`, `durable-queue-drain`, `new-repository`, `new-api-route`, `business-os-schema-check`.

---

## 18. SA review (2026-12-01)

*(SA, 2026-12-01. Reviews §1 to §17 against the code at `origin/main` 06478e23. Read-only: no code written. The read-only database query that XSQ-1 asks for could not be run in this review; it is listed as owed (C-X1-c1) and its exact form is in the private findings note. BA text above is unchanged except the XSQ status markers in §8 and §16. BD-27 to BD-34 are not reopened: none is made impossible by today's code.)*

**Verdict: APPROVED WITH CONDITIONS.** The direction holds, it builds cleanly on slice 13, and it still needs **no migration**. Every BA fact in §2 checks out, with four small corrections (§18.2). Three findings change the build: (1) the post-run work the run boundary must wait for is wider than slice 13 listed, because the business-insights step also runs after the run returns on hand-started runs (C-X1-c2); (2) the scheduler's time budget cannot be proven by adding worst cases, because a run itself has no upper bound, so XSQ-3 is answered with a deadline loop that claims one run at a time (C-X1-c5); (3) XSQ-6's suggested approach to the label guards the wrong thing, and the label is already visible to owners, so X1-6 is re-scoped and re-sized. X1-0, X1-1 and X1-4a can go to Dev. X1-4b waits for its own SA workplan review, as before.

### 18.1 Verified as-built, and slice 13's facts re-checked (XSQ-11)

Slice 13's V13-1 to V13-18 and the 2026-11-03 amendment, re-read against today's code. "Holds" means the claim is still true; line numbers have moved and are not repeated.

| # | Today |
|---|---|
| V13-1 | **Holds.** The scheduler pass calls `WorkflowPilot.execute` directly, behind the server-only scheduler flag. No `CreditService` call on that path |
| V13-2 | Holds (history) |
| V13-3 | **Holds.** The legacy check and the legacy charge exist only in `app/api/run-agent`, the check before the agent is read, the charge in the shared logging block of both engines. Both fail open. The route and `CreditService` have no `console.*` |
| V13-4 | Holds. Both guard tests still exist |
| V13-5 | **Holds, one addition.** run-agent's queue branch sits after a block that always returns once either engine has run, so in practice it is not reached today (it is not removed, and nothing here depends on it). See XSQ-7, XSQ-9 |
| V13-6 | Holds. `usageScope` counts a call only when its `sessionId` equals the scope's grouping id; a late call is dropped |
| V13-7 | **Holds**, with one correction: the plugin placeholder rows **do** carry the run's session id; the workflow AI step does not. `agentkit_execution` calls carry owner, agent, execution and session |
| V13-8 | **Holds, wider.** Memory summarisation and user-memory extraction run after `execute` returns. **New:** the business-insights step (`business_insights`) also runs after the run returns, on hand-started runs of production-ready agents only. The scheduler builds its agent object without the production-ready and insights flags, so scheduled runs never reach that step |
| V13-9 | **Changed.** run-agent's body is Zod-validated (F-11). The pilot branch passes the body's `session_id` (or a new UUID) as the pilot's session id; the AgentKit branch mints its own and ignores the body's. The pilot still uses `sessionId \|\| randomUUID()` |
| V13-10 | Holds |
| V13-11 | **Holds.** `AiTrigger` `'user' \| 'scheduled' \| 'external'` maps to the ledger's `'owner' \| 'scheduled' \| 'external'` in the charge resolver. Write budget 1.5 s, low-line read 0.5 s. `action_type` and `service` are format-checked; `UNIQUE (action_id)`; the record function is `SECURITY INVOKER`, executable by the service role only, and takes the account as a parameter |
| V13-12 | Holds. `BOS_LLM_AREAS` has grown by one area (money given back to clients) since slice 13; still the Layer 2 model-settings list |
| V13-13 | **Changed** (XSQ-4). The catalogue has grown and has a variant group. The mailbox channel is still a separately tagged agent beside the catalogue |
| V13-14 | Holds. `isBusinessOsTenant` is unchanged |
| V13-15 | **Holds, plus.** 60 s route limit, 90 s lease, 10 runs per pass in series. New inside each attempt: a stale-plan refresh (one read, maybe one write) and a connection check whose token refresh is bounded at 5 s per connection |
| V13-16 | Holds |
| V13-17 | Holds (not re-derived; no change found in the files named) |
| V13-18 | **Changed** (XSQ-10, table below) |
| Amendment 2026-11-03 | **Holds.** The summariser's own embedding is still fire-and-forget and records the platform account; the AgentKit memory path is unchanged; consolidation and batch embeddings stay on the platform account |

### 18.2 Corrections to the BA's facts

| # | Correction |
|---|---|
| **K-1** (F-9, C-X1-3) | Plugin placeholder rows carry the run's session id. And a count keyed on agent id sees the workflow AI steps **and** the `agentkit_execution` calls, not the workflow AI steps alone. Memory calls are still missing from it, so KI-X1-14 stands |
| **K-2** (F-8, §17) | The post-run fire-and-forget AI work is memory summarisation (and its embedding), user-memory extraction **and** the business-insights step. The last fires on hand-started runs of production-ready agents only; scheduled runs never reach it |
| **K-3** (XSQ-6, XD-4) | The claim and the reaper are already scoped by status (`pending`, `running`) as well as by type, and the pilot's own rows are written already terminal, so narrowing the claim adds nothing. The real hazards are elsewhere (XSQ-6 ruling). Also, the label **is** owner-visible today: the latest-run card and the agent list show "Scheduled" or "Manual" from it |
| **K-4** (§12) | X1-2 also depends on the shared definition module (SQ-55), which X1-1 ships, not only on X1-0. X1-4b also depends on X1-4a (said in the table, missing from "Order"). X1-5 no longer touches the manual route alone (XSQ-12) |

### 18.3 XSQ rulings (all TECHNICAL)

| XSQ | Ruling | Reason |
|---|---|---|
| **XSQ-1** | **From the code**, the AI features a scheduled run can write today: <br>• `ai_processing` (workflow AI steps): owner, agent, execution; no session id. <br>• `agentkit_execution` (decision and extraction steps through `runAgentKit`): owner, agent, execution, session id. <br>• `memory_system`: the run summary and user-memory extraction carry the owner only; the summariser's embedding and the memory search embedding (from the pilot and from `runAgentKit`) record the platform account. All of it runs only while the global memory setting is on. <br>• `orchestration`: only when orchestration switches on for the run; no session id. <br>• `plugin_execution`: only from the research plugin's summariser; platform account. <br>• `business_insights`: never on a scheduled run (K-2). <br>• `pilot`: the placeholder, zero cost. <br>**The database part is owed** (C-X1-c1): which of these actually appear for these runs, the memory setting's live value, and the size of the platform-account embeddings. Figures go to the private note only | The code fixes what each call records. Only the database can say which calls happened. A monthly total per account can be built from the owner-attributed rows; the platform-account embeddings can only be estimated |
| **XSQ-2** | **Accepted, no new 400.** The run boundary owns the grouping id. It uses the body's `session_id` only if it parses as a UUID, checked inside the boundary, not by the route schema; otherwise it mints a server UUID. That value is passed to the pilot as its session id. **Extended to the AgentKit branch:** the boundary passes its grouping id into `runAgentKit` in place of the branch's own. Live progress is unaffected: every working caller already sends a browser-generated UUID. A UUID reused across two runs only shares a grouping id; each run is still its own entry, because the action id is minted per invocation | F8-1's "no new 400" and B-S13-2's "server-checked UUID" are both met. The action id, not the grouping id, is the idempotency key (SQ-50) |
| **XSQ-3** | **Replaced: a deadline loop, not a worst-case sum.** The pass claims **one run at a time** (the existing claim with a batch of 1, up to `DRAIN_PER_PASS` times) and **stops claiming** once elapsed time passes a start deadline. The deadline is 60 s minus the post-run wait budget, the charge budgets, the audit flush budget (C-X1-c6) and a margin; the workplan sets the value and pins it with a test. Nothing is claimed that will not be started, so nothing needs releasing and `retry_count` stays truthful. 60 / 90 unchanged | A sum of worst cases cannot be proven: a run itself has no upper bound, and the connection check can add 5 s per connection. A run that outlives the function is the existing reaper case (SQ-53). Claiming in batches of one costs a few extra round trips and needs no new repository write or migration |
| **XSQ-4** | **Accepted.** `audience` is a required field on every catalogue entry. A guard checks that every entry declares one and that entries sharing a variant group agree. **The mailbox channel still exists** as a separately tagged agent beside the catalogue; its audience is declared beside its tag constant, under the same guard. The policy resolves it in this order: the per-automation tag, then the mailbox tag; an agent with no Business OS tag is `owner` (SQ-52). A per-automation tag naming an id no longer in the catalogue resolves to `client` and logs a warning. The X1-4a workplan lists every entry with its audience and a one-line reason from what its plan writes; any entry that is not clear from its plan goes to the user through the BA | One declaration per fact. Resolving an unknown id toward `client` follows BD-31: under enforcement, client-facing work is never the thing stopped |
| **XSQ-5** | **Accepted.** A run started on the manual route with `execution_type: 'test'` goes through the same boundary as any hand-started run: trigger `owner`, the same action types. The boundary never uses the run mode or the body's `execution_type` to decide whether to record. No product question arises | BD-1 and BD-29 already settle it: the spend is real and the owner started it |
| **XSQ-6** | **Suggested resolution not accepted** (K-3). If the pilot wrote `'scheduled'`: (a) the two readers that take the newest `'scheduled'` row per agent and read its `result` to tell an owner an automation has stopped would read the pilot's row instead; (b) the pilot's rows would enter the one-run-per-tick unique index; (c) every count of scheduled runs would double. **Ruling, if XD-4 is A: one row per run.** The pilot completes the caller's existing run record instead of inserting a second row, through a generic caller option; nothing about the scheduler or Business OS enters `lib/pilot`. The queue row's claim columns are left to the scheduler. The workplan lists every reader of `execution_type` and pins the two owner-facing readers above. **Re-sized to ≈ 2–3 d.** Still independent of X1-4 | The StateManager's own comment names one row per run as the proper fix. A second row with the true label puts the pilot's records into the queue's namespace |
| **XSQ-7** | **Confirmed closed.** The schema does not declare `user_id`, so it is stripped; a guard test pins that the route never reads one; the queue branch passes the session user. That branch is in practice not reached today (V13-5) | — |
| **XSQ-8** | The admin views that read the ledger: the per-account credit views, the AI activity view and its drill-down, the Costs & credits report, the leak check, and the owner's Credits card (plus the parked diary). **All** resolve an action type to its area and label through `AI_ACTION_DECLARATIONS` (via `effectiveFields`), so the two new types appear without change once declared. **Label work needed:** the new `automations` area needs a display label wherever an area is shown, and the declaration's `area` type widens to the charge-and-diary area list (SQ-52). The X1-4a workplan lists every reader that assumes `BosLlmArea`. The Finance page reads none of this | One source for labels. `typecheck:bos-llm` already enforces labels per action type |
| **XSQ-9** | **Treat both as reachable known paths.** `run-scheduled-agents-direct` is not in the deployment's cron schedule, but it is a live route behind the cron secret, running the legacy AgentKit path. `process-queue` is a live, signature-gated receiver; it is treated as reachable whatever enqueues to it today. Both are named in KI-X1-11 and in the leak check's known-path list | A route that answers is a path. Naming it costs nothing; the leak check reports its spend |
| **XSQ-10** | **Recounted.** `console.*` today: `WorkflowPilot.ts` 210, `StepExecutor.ts` 27, `MemorySummarizer.ts` **0** (now on Pino), `UserMemoryService.ts` 16, `MemoryInjector.ts` 10, `runAgentKit.ts` 75. Clean: `scheduledAgentRunner.ts`, `StateManager.ts`, `ScheduledExecutionRepository.ts`, run-agent, the sentinel route, `BusinessInsightGenerator.ts`. Also touched by X1-4b's threading: `InsightAnalyzer.ts` 5, `CompressionService.ts` 7, orchestration `BaseHandler.ts` 28, the research plugin executor 1, `ExecutionService.ts` 6. Rule 3 applies per touched file. The user's order (attribution first, then conversion) stands | C-X1-12 confirmed |
| **XSQ-11** | Re-verified in §18.1 | — |
| **XSQ-12** | **A generic caller option, shipped in X1-5.** The quota check lives in the shared engine (`StateManager.createExecution`), which must not learn about Business OS (rule 8). The pilot gains a generic option to skip the legacy execution quota; only the run boundary sets it, from the policy's answer, for a Business OS account. Because the quota applies to every pilot run, X1-5 now covers the scheduler's call as well as the manual route. The run counter's increment is left unchanged. +≈ 0.25 d on X1-5, with a pin test that any other account's quota check is unchanged. Whether any Business OS account has a quota set today is re-checked in the private note before X1-5 | Same change as leaving the legacy balance (BD-28); one place decides, one release |

### 18.4 Slice 13 rulings still relied on

SQ-48, SQ-49, SQ-51, SQ-52, SQ-53, SQ-55, SQ-56, SQ-57 and SQ-58 **hold** against today's code, with these amendments: SQ-50 as XSQ-2; SQ-54's scheduler part replaced by XSQ-3 (its budgets stay); SQ-49 (b) widened by C-X1-c2; SQ-55's guard by C-X1-c4; SQ-58 extended to the scheduler call for the quota only (XSQ-12). B-S13-1 to B-S13-3 still bind X1-4b.

### 18.5 The user's decisions (XD-1 to XD-6)

All six are **genuine product decisions** (scope, a user-set gate, what owners and admins see, how owners are told). None is reclassified. Two contain a technical sub-question, which SA rules so the user is not asked it:

| XD | SA note |
|---|---|
| XD-1 | Product. Recommendation A is technically sound; X1-5 is ≈ 1.25 d with XSQ-12 |
| XD-2 | Product: accept an estimate now, or wait for exact data. **Technical part ruled:** existing records can give a monthly total per account from the owner-attributed rows (workflow AI steps, AgentKit calls, the run summary and memory extraction); the two embeddings recorded on the platform account must be estimated. Option A is technically sound **once the owed database read (C-X1-c1) confirms it**. If that read shows the memory setting was off or the platform-account share is small, A is stronger still |
| XD-3 | Product. A is sound: the route's gate is a deployment secret, not per account, and its run is detached. Bringing it in needs per-agent authentication and a run that stays inside the request first |
| XD-4 | Product (the label is owner-visible today, K-3). **Technical part ruled** (XSQ-6): option A's "for" column holds, but its size is ≈ 2–3 d, not 1 d, and it needs one row per run |
| XD-5 | Product. A / A is sound: the admin views pick up the new types through the declarations (XSQ-8) |
| XD-6 | Product. A is sound |

### 18.6 The slice plan

| Slice | Ruling | Size |
|---|---|---|
| **X1-0** | Confirmed. Attribution only, through existing parameters. `lib/pilot`, `lib/memory` and `runAgentKit` changes are generic (rule 8). Consolidation and batch embeddings stay on the platform account | ≈ 1.25 d + agreed logging |
| **X1-1** | Confirmed. Ships the SQ-55 definition module and its guard. `requireAdmin` first; repository reads only (rule 1); no write | ≈ 2 d |
| **X1-2** | Confirmed. After X1-0 **and** X1-1 (K-4) | ≈ 1.5 d |
| **X1-3** | Confirmed. After C-X1-c1 | ≈ 0.5 d + decision |
| **X1-4a** | Confirmed, inert. Adds XSQ-4's guards, XSQ-8's area labels, the policy and its registered entitlements import | ≈ 1.5 d |
| **X1-4b** | Confirmed, **re-sized**. Adds C-X1-c2, C-X1-c3, C-X1-c5, C-X1-c6 and the session id on every queue-row outcome | ≈ 3–3.5 d |
| **X1-5** | Confirmed, widened by XSQ-12 | ≈ 1.25 d |
| **X1-6** | Re-scoped per XSQ-6 | ≈ 2–3 d |
| **Total** | | **≈ 13–14 d**, plus logging conversion and the user's allowance decision |

- **Order.** As §12, with K-4: X1-2 after X1-0 and X1-1; X1-4b after X1-0, X1-2, X1-3 and X1-4a; X1-5 in the same release as X1-4b, never before it.
- **Migrations: none.** The attempt's session id goes into the queue row's existing `result` JSON, merged rather than overwritten, on completed, failed, skipped-after-start and crashed outcomes. The ledger, its CHECKs and its record function are used unchanged. If a workplan finds it needs a migration, the number is agreed with the user before any SQL (N-S13-4).
- **Rule 7, patterns approved here:** the run boundary in `lib/execution/` (SQ-51); the charge-and-diary area list (SQ-52); **claiming one run at a time under a deadline** (XSQ-3); **one trailing options object on `pilot.execute`** for the new generic options (quota skip, the run record to complete). No new positional parameters, and existing callers are unchanged. The post-run promise is returned on the result, not passed in.
- **Rule 8.** Nothing Business OS-specific or plugin-specific enters `lib/pilot` compilation, the IR, `lib/memory` or `runAgentKit`. Enforced by C-X1-c8.
- **Tenant isolation** (`tenant-isolation-guard`). The record function runs as the service role and takes the account as a parameter, so **the run boundary is the isolation boundary.** The account is always the agent row's owner, read on the server and scoped by owner. In the scheduler, that is the re-read scoped to the queue row's server-written owner. On the manual route, it is the agent read scoped to the session user. The boundary passes that account to `runAiAction` explicitly and never takes one from the body, the queue row's payload or a tag. The policy's reads (the account test, the agent's tags) are scoped to that owner. AC-X1-10's test (another account's agent id changes nothing) is required. The sentinel route stays out partly because its gate is not per account (XD-3).
- **`durable-queue-drain`.** The scheduler keeps its claim (`SKIP LOCKED`, lease, reaper); only the batch size per claim call changes (XSQ-3). The effect's key is the action id per invocation; a reaped retry that spends again is a new entry (SQ-53). No new queue.

### 18.7 Conditions

| # | Condition | Gates |
|---|---|---|
| **C-X1-c1** | The owed read-only database check for XSQ-1 (which features appear for these runs; the memory setting's live value; the platform-account embedding share), run before X1-3, figures in the private note only | X1-3, XD-2 A |
| **C-X1-c2** | The pilot's post-run promise covers **every** post-run AI call: memory summarisation and its embedding, user-memory extraction, the business-insights step and `runAgentKit`'s per-step memory. It is exposed generically on the result and awaited by the boundary inside the run's scope, within the SQ-54 budget | X1-4b |
| **C-X1-c3** | Session threading into `orchestration`, `plugin_execution` and `business_insights` calls made during a run lands before X1-4b goes live, so the scope collects them rather than warning on each | X1-4b |
| **C-X1-c4** | The SQ-55 guard classifies every `feature:` literal it scans. Two literals in `lib/pilot` today are not on the run path (`automation_advisor`, behind its own advisor route, and `calibration`, behind the batch calibration route); they are listed explicitly as not-run-path, so the guard is green on day one and still fails on any new literal | X1-1 |
| **C-X1-c5** | XSQ-3's deadline loop. AC-X1-12 reads: "a run that cannot start before the deadline is not claimed in this pass" | X1-4b |
| **C-X1-c6** | The scheduler pass ends with one bounded audit flush (the existing bounded-flush helper's budget), counted inside the deadline, so each run's audit entry is not left queued when the function freezes | X1-4b |
| **C-X1-c7** | On the manual route, the account test is read **once** per request, before the legacy check, and that answer is passed to the boundary. No second read | X1-5 (and X1-4b's wiring) |
| **C-X1-c8** | A source guard: nothing under `lib/pilot`, `lib/memory` or `lib/agentkit` imports from `lib/business-os/credits`, `lib/business-os/entitlements` or the AI action module | X1-0 |
| **C-X1-c9** | The X1-0 workplan checks every **owner-visible** reader of `token_usage` by account. Moving the run's embeddings from the platform account to the owner is expected to be admin-only (amendment 2026-11-03); confirm it, or name the reader | X1-0 |
| **C-X1-c10** | BA fold-ins: K-1 to K-4 into §2, §5, §12 and §14; AC-X1-12 per C-X1-c5; AC-X1-14 per XSQ-6; XD-4's sizes; KI-X1-11 names both paths of XSQ-9 | Before the X1-4a and X1-6 workplans |

### 18.8 Optimisation suggestions (non-blocking)

- `executeOne` still reads and updates `agents` directly through the service-role client (rule 1). X1-4b touches that function: the Dev should flag it in the workplan and propose moving those two calls behind the agent repository.
- run-agent's queue branch and the "legacy immediate path" below it are, in practice, not reached (V13-5). A separate clean-up can remove them; not in this work.

### 18.9 Approval

- [x] XSQ-1 to XSQ-12 ruled (TECHNICAL). XSQ-1's database part owed (C-X1-c1).
- [x] Slice 13's facts and rulings re-verified (§18.1, §18.4). No BD made impossible.
- [x] XD-1 to XD-6 confirmed as product decisions; the technical parts of XD-2 and XD-4 ruled.
- [x] Slices confirmed with K-4's order, new sizes, no migration.
- [ ] X1-0, X1-1 and X1-4a workplans may start once the user has decided XD-1 to XD-6 and C-X1-c10 is folded in.
- [ ] X1-4b workplan: SA review required (rule 7); it must answer B-S13-1 to B-S13-3 and C-X1-c2, c3, c5, c6.

---

## Change History

| Date | Change | Details |
|------|--------|---------|
| 2026-12-01 | Created (BA) | Follow-up X-1 from PROD-1c F8-3. Restates slice 13's decisions BD-27 to BD-34 (user, 2026-11-02) and SA rulings SQ-48 to SQ-58 (2026-11-02, amended 2026-11-03), which were never committed, so this document stands alone. Re-checked against `main` 06478e23: twelve changes found (C-X1-1 to C-X1-12), none contradicting a user decision. Maps the user's six questions and the label question to their answers. New: XD-1 to XD-6 for the user, XSQ-1 to XSQ-12 for SA, slices X1-0 to X1-6, AC-X1-1 to AC-X1-14, KI-X1-1 to KI-X1-14. Figures and sensitive detail kept out of this document |
| 2026-12-01 | SA review: APPROVED WITH CONDITIONS (§18) | XSQ-1 to XSQ-12 ruled (TECHNICAL); XSQ-1's database part owed before X1-3. Slice 13's V13-1 to V13-18 re-verified; SQ-48 to SQ-58 hold with amendments (XSQ-2, XSQ-3, XSQ-12). Corrections K-1 to K-4. XD-1 to XD-6 confirmed as product decisions; the technical parts of XD-2 and XD-4 ruled. XSQ-6's approach replaced by one row per run; X1-6 re-sized to about 2–3 d. New conditions C-X1-c1 to C-X1-c10, including the business-insights step in the post-run wait, a claim-one-at-a-time deadline loop and a bounded audit flush. Total re-sized to about 13–14 d. No migration |
| 2026-12-01 | User decisions XD-1 to XD-6; scope lock | All six decided as recommended. The user asked for a tight focus: scope is fixed at slices X1-0 to X1-6; anything else found goes to §15 or a follow-up list unless the user says yes (§7) |
| 2026-12-02 | User decision: X1-0 Q-1 option A | The agent Analytics page regrouping caused by X1-0's attribution is accepted; X1-0's must-not narrowed to "nothing charged changes, no Business OS screen changes" (§7) |
