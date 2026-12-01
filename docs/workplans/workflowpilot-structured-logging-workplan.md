# Workplan: WorkflowPilot Structured Logging

> **Last Updated**: 2026-11-30

**Developer:** Dev
**Requirement:** No BA requirement MD. This is the mandatory conversion in CLAUDE.md rule 3 and § Logging "Non-compliant files you touch". The user approved converting this file on 2026-11-30.
**Branch:** `refactor/workflowpilot-structured-logging`, cut by RM from `origin/main` at `5adc6b99`
**Date:** 2026-11-30
**Status:** Code Complete (slice X-2). Waiting for SA code review. Nothing is committed.

> **User decision, 2026-11-30:** C-1 ships **in this same PR**. Removing `responses` from the `APPROVAL_REJECTED` error details is the one declared non-logging line, and G-5 pins it.

## Overview

`lib/pilot/WorkflowPilot.ts` is the workflow execution engine. It has 3,346 lines and 210 `console.` matches. One match is in a comment (line 275), so there are **209 `console.*` calls**. This workplan converts all of them to the structured Pino logger. It does that without changing what the engine does.

The conversion is also a privacy fix. **24 of the calls print user or business content today.** They log step output data, the final output, resolved field values, the raw value a user typed into a parameter, LLM-written insight titles, step names and the agent name. They do this at `console.log`, which is printed in production. After the conversion, those calls log ids, counts, types and keys only. Three more calls print whole objects that hold no content, and those are cut down too.

The conversion is proved by the repo's own `scripts/check-logging-only-diff.ts`, which parses both versions and requires everything outside logging to be identical. A new source guard keeps `console.*` and the content shapes from coming back.

## Table of Contents

1. [Analysis Summary](#1-analysis-summary)
2. [Implementation Approach](#2-implementation-approach)
3. [Level Mapping](#3-level-mapping)
4. [Calls That Print Content](#4-calls-that-print-content)
5. [No Behaviour Change](#5-no-behaviour-change)
6. [The Guard Test](#6-the-guard-test)
7. [Verification Plan](#7-verification-plan)
8. [Size and Slicing](#8-size-and-slicing)
9. [Files to Create or Modify](#9-files-to-create-or-modify)
10. [Task List](#10-task-list)
11. [Questions for SA](#11-questions-for-sa)
12. [Out-of-Scope Observations (flagged, not fixed)](#12-out-of-scope-observations-flagged-not-fixed)
13. [Appendix A: Full Inventory](#13-appendix-a-full-inventory)
14. [SA Review Notes](#14-sa-review-notes)
15. [QA Testing Report](#15-qa-testing-report)
16. [Commit Info](#16-commit-info)
17. [Change History](#17-change-history)

---

## 1. Analysis Summary

### 1.1 The file today (origin/main `5adc6b99`)

| Fact | Value |
|---|---|
| Lines | 3,346 |
| `console.` matches | 210: 209 calls, plus 1 in a comment at line 275 |
| Calls by level | `log` 154, `error` 34, `warn` 19, `debug` 2 |
| Multi-line calls | 7 (lines 738, 943, 1836, 2351, 2907, 2987, 3207) |
| Pino already in the file | 3 places, all left alone: `repairLogger` (lines 277-323), `createLogger(...).warn` (line 376), `createLogger(...).error` (line 979). Their `module` is already `'WorkflowPilot'` |
| Module-level logger | None today |

### 1.2 The logger this lands on

| Fact | Source | What it means here |
|---|---|---|
| `@/lib/logger` resolves to `lib/logger.ts` | `lib/logger.ts` header | `createLogger({ module, service })` returns a child of one base logger |
| Production level is `info`. Every other environment is `debug` | `lib/logger.ts`, the `level:` line | **Every `debug` line in this plan is silent in production.** D-OI8 depends on this |
| Redaction is live (OI-9, 2026-10-03) | `lib/logger/config.ts`, `redact.paths` | Exact key names only (`token`, `password`, `apiKey`...), at most one level down. This is a backstop, not a licence to log objects. The plan never relies on it |
| Pino serialises `err` with the std serializer, and never throws on a cyclic object | Pino default | `{ err }` is safe for anything a `catch` receives |

### 1.3 Rule 8: V6 Work Protocol

`lib/pilot/` is V6 runtime code, so rule 8 applies.

- **Phase.** The change is in the runtime (`lib/pilot/`), and only in observability. No pipeline phase changes: not IntentContract, CapabilityBinderV2, IntentToIRConverter or ExecutionGraphCompiler. No DSL shape or step-execution semantics change. Nothing is plugin-specific.
- **Protocol docs.** This is not a V6 bug fix, so no WEAK_POINTS entry is opened or closed and `V6_OPEN_ITEMS.md` does not change. The runtime invariants in the skill (WP-10, 13, 29-31, 42, 45, 50, 52, 54) are in `StepExecutor`, `ParallelExecutor` and the plugins. None of them is touched.

### 1.4 Other code that reads this file

No test imports the real `WorkflowPilot`. Every test that names it mocks the module. Three tests read the **source text**, and the conversion must keep them green.

| Test | What it reads | Constraint on this change |
|---|---|---|
| `lib/pilot/__tests__/noCallerControlledDebugPath.guard.test.ts` | G-1: the raw file must not contain `[DEBUG]`, `Debug mode is NOT enabled` or `debugRunId is NOT set`. G-4: the `execute(` parameters | New messages must not contain `[DEBUG]`. The `execute(` signature is unchanged |
| `lib/business-os/entitlements/__tests__/tierLiteral.forbidden.test.ts` | Counts quoted tier names. `WorkflowPilot.ts` has a baseline of **exactly 1**, the comment at line 2777 | Add no quoted `'basic'`, `'growth'` or `'pro'`. Leave line 2777 alone |
| `lib/execution/__tests__/theOwnerReadsTheCause.test.ts` | `failedStepError` followed by `metadata?.error` within 400 characters | The failure return block (lines 1142-1219) has no `console.*` and is not touched |

### 1.5 Skills checked

| Skill | Applies? |
|---|---|
| `new-api-route`, `new-repository`, `new-plugin` | No: no route, repository or plugin is created |
| `tenant-isolation-guard` | No: no write and no caller-supplied id is added |
| `bos-llm-call-standards` | No: no LLM call is added or moved |
| `business-os-entitlements` | No import from that module. The tier-literal ratchet above still applies |
| `business-os-schema-check` | No: the plan makes no claim about a column |
| `v6-pipeline` | Yes: §1.3 |

---

## 2. Implementation Approach

### 2.1 One module logger

```typescript
import { createLogger, type Logger } from '@/lib/logger';

const logger = createLogger({ module: 'WorkflowPilot', service: 'workflow-pilot' });
```

This matches the siblings: `StepExecutor`, `ParallelExecutor`, `StateManager`, `ExecutionContext`, `PdfToImage` and `SchemaAwareDataExtractor` all use `{ module: '<File>', service: 'workflow-pilot' }`. The three inline Pino loggers already in the file stay as they are (Q-4).

### 2.2 The child-logger shape

Each method builds one child logger named `log` at its top. Every call in that method uses it, so ids are never repeated per call. The name `log` matters: `check-logging-only-diff.ts` normalises only receivers called `log` or `logger`, and only declarations that declare nothing else (§5.5). The calls use context first and the message second, and errors always go in as `{ err }`.

| Method | Binding | Where it comes from |
|---|---|---|
| `loadConfig` | the module `logger` | No run exists yet |
| `execute` | `let log = logger.child({ agentId: agent.id, runMode: runMode ?? 'production' })` as the first statement, then `log = log.child({ executionId })` straight after `stateManager.createExecution` (line 482) | Every line before line 482 has no execution id yet. Every closure in `execute` (memory loading, orchestration, the 5-second reconciliation `setTimeout`, the fire-and-forget `.then`s) is created after the reassignment, so it sees `executionId` |
| `executeSteps`, `executeParallelGroup`, `executeWorkflowSteps`, `updateAISMetrics` | `logger.child({ executionId: context.executionId, agentId: context.agentId })` | `ExecutionContext` has both as public fields |
| `buildFinalOutput` | as above, plus `method: 'buildFinalOutput'` | Replaces the `[buildFinalOutput]` tag in today's text. `method` is a standard field name in the logging guide |
| `executeSingleStep` | as above, plus `stepId: stepDef.id` | Every per-step line carries the step |
| `executeSubWorkflow`, `executeHumanApproval` | `{ executionId, agentId }` from the context, plus `stepId: step.id` | Inside a sub-workflow, the nested `executeSingleStep` binds the sub-context's execution id (`<parent>_<stepId>`), so those lines read as the nested run |
| `validateStepOutputAgainstSchema` | `{ executionId, agentId }` from the context, plus `stepId` (its parameter) | |
| `collectStepMetadata` | a new trailing parameter `log: Logger`, passed the `executeSingleStep` child | It has no context to read ids from. A trailing `log` parameter is the guide's documented pattern, and the checker strips both the parameter and the argument |
| `updateBaselineAndDetectAnomalies`, `summarizeForMemory`, `collectInsights` | `logger.child({ executionId, agentId })` from their parameters | |
| `resume` | `let log = logger.child({ executionId })`, then `log = log.child({ agentId: agent.id, runMode })` after `stateManager.resumeExecution` | Its per-step lines pass `{ stepId: step.id }` as a field, because they run inside one loop |
| `cancel` | `logger.child({ executionId })` | |

**`userId` is not bound.** No line logs it today, and the brief binds it only if it is already logged. It can be found from `executionId` in `agent_executions`. See Q-5.

**Field names:** camelCase (`executionId`, `agentId`, `stepId`), which matches what the sibling `lib/pilot/` files mostly use (94 `executionId` against 3 `execution_id`). Durations are `durationMs`.

### 2.3 Message text

Each message is a plain sentence with no emoji and no `[WorkflowPilot]` prefix, because `module` already carries that. Today's other tags become words. For example, `[ShadowAgent] Init failed (non-blocking):` becomes `'Shadow agent init failed (non-blocking)'`. Values move out of template strings and into fields. Nothing in the repo parses the old prefixes: the only other matches are three `archive/` scripts that print example strings.

### 2.4 Merges

Six runs of adjacent calls that print one event across several lines become one call each. This drops 15 calls, so 209 becomes 194.

| Merge | Calls | Lines | Becomes |
|---|---|---|---|
| M1 | 34-37 | 795-798 | `log.info({ tokensSaved, totalCost: m.totalCost.toFixed(4), budgetUtilizationPct: (m.budgetUtilization * 100).toFixed(1) }, 'Orchestration metrics')` |
| M2 | 39-41 | 814-816 | `log.debug({ orchestrationTokens, stepTokens }, 'Orchestration token breakdown')`. Call 42 (the discrepancy `warn`) stays inside its `if` |
| M3 | 152-156 | 2617-2621 | `log.debug({ timeSavedSeconds, timeSavedHoursPerWeek: timeSavedHoursPerWeek.toFixed(2) }, 'ROI metrics calculated')`. The hourly rate and the cost derived from it are dropped (§4) |
| M4 | 158-162 | 2627-2631 | `log.debug({ patternCount, businessInsightCount, confidenceMode, executionCount }, 'Insight analysis completed')` |
| M5 | 208-209 | 3342-3343 | `log.warn({ slotName, errorCount: errors.length, errorPaths: errors.map(e => e.split(':')[0]) }, 'Step output does not match data_schema')`. This **removes the `errors.forEach(...)` statement**, whose only job was logging |
| M6 | 131-132 | 2346-2347 | `log.debug({ hasOutputSchema: Boolean(outputSchema) }, 'Building final output')` |

Q-7 asks whether to merge or keep exactly one call for each old one.

### 2.5 `sanitizeForLogging` becomes dead

`private sanitizeForLogging(data, maxLength)` (lines 2293-2340) is called only from log arguments (calls 116, 133, 141 and 143) and from itself. After the conversion nothing calls it. The plan deletes it, because its only purpose was to make content logging shorter, and leaving it invites the next person to use it. Q-1 asks SA to confirm. `tsc` would not flag it, because `noUnusedLocals` is off.

---

## 3. Level Mapping

### 3.1 Rules

| Today | Becomes | Rule |
|---|---|---|
| `console.error` | `error` | All 34 stay at `error`, so nothing an operator alerts on today goes quiet |
| `console.warn` | `warn` | All 19 stay at `warn` (M5 makes two of them one) |
| `console.log`, run lifecycle | `info` | Start, completed, failed, paused, resumed, cancelled, final token count, orchestration metrics, shadow agent active or dormant, an approval created or decided, insights stored, anomalies found, and the resume decisions |
| `console.log`, per-step and per-field traces, config chatter, "about to" lines | `debug` | Every per-level, per-step, per-branch, per-field, per-input and per-insight line. **These are silent in production**, which is the point |
| `console.log`, a failure printed as a log | `warn` | Call 87 (sub-workflow failed but continuing) and call 103 (repair failed: step still failing) |
| `console.debug` | `warn` | Calls 52 and 147: a swallowed failure of the baseline and anomaly update. In Node, `console.debug` is `console.log`, so these print in production today. Mapping them to Pino `debug` would hide a real failure there. Q-2 |

### 3.2 Totals

| Level | Before | After |
|---|---|---|
| debug | 2 (`console.debug`) | 114 |
| info | 154 (`console.log`, all levels mixed) | 24 |
| warn | 19 | 22 (19 - 1 for M5, + 2 for calls 87 and 103, + 2 for calls 52 and 147) |
| error | 34 | 34 |
| **Calls** | **209** | **194** (15 merged away, §2.4) |

What production prints falls from all 209 call sites to 80 (`info`, `warn` and `error`). In Node, `console.debug` prints just as `console.log` does, so all 209 print today.

---

## 4. Calls That Print Content

### 4.1 Classes used in this section and in Appendix A

| Class | Meaning | Rule |
|---|---|---|
| **U** | Raw user or business data: step input or output, plugin results, a value the user typed, the final output, the owner's own figures | **Never logged, at any level** (the guide's owner-text rule) |
| **D** | Text the user wrote or an LLM derived from their data: agent name, step names, insight titles | D-OI8 would allow it at `debug`. The plan drops it anyway, because an id already identifies the same thing |
| **W** | A whole object with no content: config, schema, summary metadata | Reduced to counts or keys |
| E | An error object or error text | Kept, as `{ err }` or `{ error }`. See Q-3 for the residual risk |
| C | Structure: plugin, action, field and variable names, validation messages about types | Kept |
| I | Ids, counts, flags, enums, durations | Kept |
| L | Fixed text only | Kept |

Totals across the 209 calls: U 12, D 12, W 3, E 38, C 18, I 81, L 45.

### 4.2 Before and after for every flagged call (U, D and W: 27 calls)

| # | Line | Class | Prints today | After |
|---|---|---|---|---|
| 2 | 154 | W | `this.options`, the whole `PilotOptions` object (config only) | `debug { options }`: config holds no content. Kept as an object at `debug` |
| 3 | 200 | D | `agent.id` and **`agent.agent_name`** | `info`, `agentId` bound, name dropped |
| 8 | 383 | D | **`parser.visualize(plan)`: every step id and step name**, multi-line | `debug { totalSteps, estimatedDurationMs }`; `visualize` is not called |
| 58 | 943-948 | W | three counts, plus `full_summary: JSON.stringify(executionSummary, null, 2)` | `debug` with the three counts; the JSON is dropped |
| 77 | 1361 | D | step id and **step name** | `debug { stepType }`, `stepId` bound |
| 95 | 1757 | **U** | **`JSON.stringify(output.metadata, null, 2)`, which includes `parameter_error_details.problematicValue` (the raw value the user supplied) and the step error text** | `debug { metadataKeys: Object.keys(output.metadata), hasParameterErrorDetails: Boolean(output.metadata.parameter_error_details) }` |
| 101 | 1815 | D | **step name** | `debug`, `stepId` bound |
| 102 | 1836 | D | **step name** | `info`, `stepId` bound |
| 105 | 1905 | **U** | **step name and `decision.reason`**. `ResumeOrchestrator` builds reasons such as `Parameter error: <name> = "<problematicValue>" is invalid` and `Data shape repair applied: <proposal description>` | `info`, `stepId` bound, nothing else |
| 106 | 1912 | **U** | the same | the same |
| 116 | 2072 | **U** | **each sub-workflow input key and its resolved value**. An object value goes through `sanitizeForLogging` and is cut to 100 characters; **a string value is printed whole** | `debug { inputKey, valueType: typeof value }` |
| 132 | 2347 | W | the whole output schema, pretty-printed | merged into M6: `{ hasOutputSchema }` |
| 133 | 2351 | **U** | **every step's output `data`**, through `sanitizeForLogging` (strings over 200 characters are elided; shorter strings are kept whole) | `debug { stepCount: allStepOutputs.size, stepIds: Array.from(allStepOutputs.keys()) }` |
| 136 | 2367 | **U** | **each resolved output field value, unsanitised**: `console.log` inspects the object two levels deep, up to 100 array items, strings uncut | `debug { field: schema.name, valueType: typeof value }` |
| 141 | 2391 | **U** | **the whole final output** (schema path), sanitised, pretty-printed | `debug { fieldNames: Object.keys(output) }` |
| 143 | 2402 | **U** | **the whole final output** (all-steps path), the same way | `debug { stepIds: Object.keys(output) }` |
| 153 | 2618 | **U** | **the owner's hourly rate**, a figure they entered | dropped (M3) |
| 156 | 2621 | **U** | **the weekly cost saved**, which is the hourly rate times the time saved | dropped (M3) |
| 169 | 2751 | D | **`insight.title`**, which the LLM wrote from the owner's data | `debug { insightType: insight.type }` |
| 170 | 2762 | D | **`insight.title`** | `debug { insightType, insightId: existing.id }` |
| 171 | 2771 | D | **`insight.title`** | `debug { insightType }` |
| 172 | 2793 | D | **`insight.title`** and the new id | `debug { insightType, insightId: createResult.id }` |
| 174 | 2799 | D | **`insight.title`**, execution id and insight id | `error { insightType, insightId }`, `executionId` bound |
| 176 | 2805 | D | **`insight.title`** and the error | `error { insightType, err }` |
| 191 | 3080 | D | step id and **step name** | `debug { stepId }` |
| 194 | 3109 | **U** | **`JSON.stringify(result.metadata, null, 2)`**, as in 95 | `debug { metadataKeys: Object.keys(result.metadata ?? {}), hasParameterErrorDetails: Boolean(result.metadata?.parameter_error_details) }`. Why `?? {}`: §5.2 |
| 209 | 3343 | **U** | **each data_schema error. `ExecutionContext.validateValue` ends each message with `Value: <JSON.stringify(value).slice(0, 100)>`, the first 100 characters of the step's data** | merged into M5: `errorPaths` keeps only the text before the first `:`, which is the field path, so the value is never logged |

**Result:** 24 calls print content (12 U, 12 D). 3 more print whole objects with no content (W). After the conversion, no log argument **names** a content source at any level (G-3 enforces this).

**What still reaches the logs (C-4, SA review):** the E class. An error is logged as `{ err }` or `{ error }`, and its own message is written by the module that threw it, not by this file. Three sources are known: `ResumeOrchestrator`'s `Parameter error: <name> = "<problematicValue>" is invalid` (it becomes an `ExecutionError` message on the stop path); `StepExecutor.transformFilter`'s `Data: <first 100 characters>`; and `ConditionalEvaluator`'s condition text and its `{ right }` (a resolved value) in `details`. Postgres error `details` can also quote a row value. Pino's `err` serializer writes an error's `details` **in full**, at any depth, where `console.error` collapsed them at depth 2. The one case of that in this file, the approval `responses`, is removed by C-1; the rest is FU-5.

### 4.3 The worst five

Ranked by how much content they print and how often they run.

| Rank | Line(s) | Why |
|---|---|---|
| 1 | **2351** (call 133) | Every step's output data, on **every run, at `console.log`**. It runs **twice** per successful run, because `summarizeForMemory` calls `buildFinalOutput` again (line 2560), and again on the resume path |
| 2 | **2367** (call 136) | Each resolved output field, **unsanitised**: whole email bodies or sheet rows, inspected two levels deep |
| 3 | **2391 / 2402** (calls 141 and 143) | The whole final output, pretty-printed, also twice per run |
| 4 | **1757 / 3109** (calls 95 and 194) | Failed-step metadata, including **`problematicValue`: exactly what the user typed into the broken parameter** |
| 5 | **3343** (call 209) | The first 100 characters of a step's data, per schema error, per step, on every run that has a `data_schema`. Line 2072 (call 116, sub-workflow input values) is the same kind but runs only in sub-workflows |

---

## 5. No Behaviour Change

The rule: **everything outside the log calls stays identical, and every expression the new log arguments keep is evaluated exactly as before.** The only differences are evaluations the plan removes on purpose, listed in §5.3.

### 5.1 Expressions kept on purpose, because they can throw today

Inside a `try`, a log argument that throws sends the code to the `catch`. These expressions stay exactly as they are, so their throw behaviour does not change:

| Call | Expression | Inside |
|---|---|---|
| M1 (36, 37) | `orchestrationMetrics.totalCost.toFixed(4)`, `(… .budgetUtilization * 100).toFixed(1)` | the `try` at line 791. A missing `totalCost` sends it to the "Orchestration completion failed" `warn` today, and it still will |
| 44 | `reconciliationResult.discrepancyPercentage.toFixed(2)` | the reconciliation `try` |
| M3 (155) | `timeSavedHoursPerWeek.toFixed(2)` | the `collectInsights` `try` |
| 90 | `output.metadata.success` | `executeSingleStep` |
| 85, 86, 88 | `Date.now() - startTime` | `executeSingleStep` |
| 42 | `Math.abs(orchestrationTokens - stepTokens)` | inside its `if` |

### 5.2 New expressions must not throw where the old ones did not

Each new argument reads only values the old argument, or the code just before it, already used:

- **Call 95:** `Object.keys(output.metadata)` is safe, because line 1747 has already read `output.metadata.error`.
- **Call 194:** the resume path reads `result.metadata?.error`, so `metadata` may be `undefined` there. A bare `Object.keys(result.metadata)` would throw `TypeError` where `JSON.stringify(undefined)` did not. That throw would be caught at line 3128 and rethrown as an `ExecutionError`, which changes a run's outcome. Hence `Object.keys(result.metadata ?? {})` and `result.metadata?.parameter_error_details`.
- **Call 8:** uses `executionPlan.totalSteps` and `.estimatedDuration` (property reads), not `.parallelGroups.length`, which `visualize` never read.
- **Calls 133, 141, 143:** `allStepOutputs` is a `Map` (`ExecutionContext.getAllStepOutputs(): Map<string, StepOutput>`), and `output` is always an object literal, so `.size`, `.keys()` and `Object.keys` cannot throw.
- **M5:** `errors` is `string[]` (`validateAgainstSchema` returns `string[]`), so `.map` and `.split` cannot throw.

### 5.3 Evaluations removed, and the only reachable differences

| Removed | Calls | Could it change an outcome before? |
|---|---|---|
| `this.parser.visualize(executionPlan)` | 8 | No. It is pure string building, so removing it only saves CPU |
| `JSON.stringify(...)` in log arguments (6 call sites) | 58, 95, 116, 132, 141, 143, 194 | **Yes, in theory.** It throws on a cyclic value or a `BigInt`. At call 58 (inside the main `try`), and at calls 141 and 143 (`buildFinalOutput`, also inside that `try`), the throw **would fail the run**. At call 95, it would skip metadata persistence through the `catch` at line 1916. Removing these removes failure paths that only the logging created |
| `this.sanitizeForLogging(...)` | 116, 133, 141, 143 | **Yes, in theory.** It recurses with no cycle guard, so a cyclic step output overflows the stack, and a `RangeError` would fail the run (or mark the sub-workflow failed, at call 116). Removing it does the same as above |
| `x.message` replaced by `{ err: x }` | 24, 27, 38, 68, 150 | Only for `throw null` or `throw undefined`. In these five `catch` blocks, the log line is the **first** place `.message` is read, so a non-object throw raised a `TypeError` out of the `catch`. At call 27, that rejected `Promise.all` at line 676, **outside** the main `try`, so `execute()` itself rejected. With `{ err }` nothing throws. At calls 46, 124 and 130, the same `.message` is read again outside the log line, so nothing changes there. Q-6 |
| `hourlyRate` (read into a template) and `costSavedUsdPerWeek.toFixed(2)` | 153, 156 (M3) | No. Both are numbers (`getAgentHourlyRate` and number arithmetic), so neither read can throw. The two `const`s stay, because the insight writes still use them (C-4) |

No path that does not throw changes. Each removal above can only remove a failure that the logging itself caused.

### 5.4 Cost

Pino evaluates the argument object whether or not the level is enabled. After §5.3, no argument does anything expensive: no `JSON.stringify`, no recursion, no string building over data. So **no `logger.isLevelEnabled('debug')` guard is needed**. That matters, because a guard would add an `if` to the code, and the checker would then (correctly) report a non-logging change. The largest new argument is `stepIds` (one id per step).

Production also does less work. Today, every successful run stringifies every step output twice and the final output twice (§4.3, rank 1).

### 5.5 Mechanical proof: `check-logging-only-diff.ts`

| Check | Result |
|---|---|
| Base run, measured 2026-11-30: `npx tsx scripts/check-logging-only-diff.ts --base origin/main --file lib/pilot/WorkflowPilot.ts` on the untouched file | **Exit 0**, so no P0-C3 refusal. The base has no `log` or `logger` identifier outside logging; `this.auditTrail.log(...)` is a property name and does not count. It lists 26 calls inside log arguments, 19 of them `REVIEW` |
| Expected after the conversion (as corrected by C-4, for C-1 and C-2) | **Exit 1.** Removed lines: the 14 `__LOG__();` statements from M1-M4 and M6 (3 + 2 + 4 + 4 + 1); the one `errors.forEach(err => __LOG__());` statement from M5; the `sanitizeForLogging` method (Q-1 yes); and the `agent_name: agent.agent_name,` line of the `repairLogger.warn` argument (C-2). **Exactly one changed line, the one declared non-logging change (C-1):** the `APPROVAL_REJECTED` `throw` appears once as removed (with `responses: result.responses`) and once as added (without it). Nothing else is added |
| ~~If SA rules no merges (Q-7) and keeps `sanitizeForLogging` (Q-1)~~ | Not applicable: SA ruled Q-1 yes and Q-7 merge |

Everything else the plan adds is normalised away: the `import` (extended with `type Logger`), the module `const logger`, each method's `const log = logger.child(...)`, the two `log = log.child(...)` reassignments, `collectStepMetadata`'s `log` parameter, and the `log` argument at its one call site. The `REVIEW` list the checker prints for the new version is copied into §15 for SA to read line by line.

---

## 6. The Guard Test

**File:** `lib/pilot/__tests__/workflowPilotLogging.guard.test.ts` (new)

It follows `noCallerControlledDebugPath.guard.test.ts` and uses the shared helpers in `tests/helpers/source-scan.ts`:

1. Read the file and **normalise CRLF to LF first**. On Windows, checkouts are CRLF, and source scans that rely on a literal newline have gone red there before. None of the checks below depends on `\n`, but the normalisation keeps it that way.
2. `stripComments`, so prose about `console.log` cannot fail the test, and a commented-out call cannot pass it.
3. `blankStringLiterals` on top, for the code scaffold, so a message string cannot satisfy or defeat a check.

| Check | Asserts |
|---|---|
| **G-1** | The scaffold has no `console` followed by `.` or `[`, preceded by start-of-line or a character that is not an identifier character |
| **G-2** | The code declares `createLogger({ module: 'WorkflowPilot', service: 'workflow-pilot' })` |
| **G-3** | No argument list of a `log.` or `logger.` call at any level contains a content source. Each call is found on the scaffold, its parentheses are closed with `matchParen`, and the argument text is checked against: `JSON.stringify`, `sanitizeForLogging`, `visualize`, `agent_name`, `stepDef.name`, `step.name`, `insight.title`, `decision.reason`, `userInput`, `inputValues`, `hourlyRate`, `costSavedUsdPerWeek`, `problematicValue`, and `.data` not followed by an identifier character |
| **G-4** | `sanitizeForLogging` does not appear in the code (only if Q-1 is yes) |

**As built, with C-3** (`lib/pilot/__tests__/workflowPilotLogging.guard.test.ts`):

| Check | As built |
|---|---|
| G-1 | The bare identifier `console`, not preceded or followed by an identifier character, on the scaffold. This takes SA's optional suggestion: it also catches `console['log']` and `const c = console` |
| G-2 | `const logger = createLogger({ module: 'WorkflowPilot', service: 'workflow-pilot' });` found on the comment-stripped text, then confirmed as code on the scaffold at the same offset, so a string holding that text cannot satisfy it |
| G-3 | Every call of a level method (`trace`, `debug`, `info`, `warn`, `error` or `fatal`, then `(`) on **any receiver**, on the scaffold; the argument list is cut with `matchParen`. Patterns: `JSON.stringify`, `sanitizeForLogging`, `visualize`, `agent_name`, `step.name` / `stepDef.name` (any `[Ss]tep(Def)?` prefix), `.title`, `.reason`, `.description`, `.data`, `userInput`, `inputValues`, `hourlyRate`, `costSavedUsdPerWeek`, `problematicValue`, `finalOutput`, `memoryContext` (except `memoryContext.token_count`, see DV-2), `responses`, `comment`, bare `errors`, bare `value` (except `typeof value`), and, after SA code-review finding 1, bare `data` and bare `output` (except `Object.keys(output…)`, `Boolean(output…)` and `output.metadata.success` / `.executionTime` / `.error`; see DV-9). Every pattern is anchored "not followed by an identifier character". It also asserts more than 150 calls were scanned and none had unbalanced parentheses |
| G-4 | As above |
| G-5 | Every `new ExecutionError(` whose arguments carry `'APPROVAL_REJECTED'`: exactly one exists, and its argument list does not name `responses` |
| CRLF | The whole scan runs once on the LF text and once with every LF turned into CRLF; the verdict objects must be equal |
| Self-test | A second `describe` runs the scanner on small fragments: the string decoy, the template interpolation, the multi-line call, a non-`log` receiver, bare `errors` and `value` with their allowed reads, `memoryContext.token_count`, and `console['log']`. So the decoys stay pinned without re-running the mutation table |

**The regexes must not use the word-boundary or digit escapes.** A backslash before a hex digit, in any file Tailwind scans, breaks `next build` (`app/__tests__/tailwind-css-escape.guard.test.ts`). The existing guard already avoids them, using a negated character class instead.

**Mutation checks**, recorded in §15. The working file is first copied to a scratch location outside the repo. Each mutation is undone with `cp` from that copy, and a hash comparison confirms the file is restored. There is no `git stash` and no `git checkout`.

| Mutation | Expect |
|---|---|
| Add `console.log('x');` at the top of `cancel()` | G-1 red |
| Add `// console.log('x')` | G-1 stays green, which proves the comment stripping works |
| Add `log.debug({ v: JSON.stringify(context) }, 'x');` in `cancel()` | G-3 red |
| Add `log.debug({ n: stepDef.name }, 'x');` in `executeSingleStep` | G-3 red |
| Restore with `cp` | all green, hash equal to the pre-mutation copy |

---

## 7. Verification Plan

Run in this order. Each step gates the next.

| # | Check | Command | Pass when |
|---|---|---|---|
| V-1 | Jest, the pilot folder plus the two outside readers | `npx jest lib/pilot lib/business-os/entitlements/__tests__/tierLiteral.forbidden.test.ts lib/execution/__tests__/theOwnerReadsTheCause.test.ts --ci` | Same pass count as the T-1 baseline, plus the new guard. No new failure |
| V-2 | The guard's mutation checks | §6 | Every row as expected |
| V-3 | Logging-only diff | `npx tsx scripts/check-logging-only-diff.ts --base origin/main --file lib/pilot/WorkflowPilot.ts` | As §5.5 says, for the ruling SA gives on Q-1 and Q-7. `REVIEW` list read and pasted into §15 |
| V-4 | Typecheck | Delete `.next/types` if it exists. Run `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p tsconfig.json > <scratch>/tsc-after.txt 2>&1` | (a) **No OOM**: the output has diagnostics and no `JavaScript heap` or `FATAL ERROR` line. (b) **The semantic pass ran**: the total is in the T-1 baseline's range, not single digits. (c) **0 diagnostics** in `lib/pilot/WorkflowPilot.ts` and in the new test, with no change from baseline. Grep the whole output, never a `head` of it. (d) **Probe**: add `const _probe: number = 'x';` as the first statement of `cancel()`. tsc must report `TS2322` on `WorkflowPilot.ts`, and the total must go up by exactly one. Then restore with `cp` |
| V-5 | Build | `npm run build` | Exit 0. **Coordinate with the other Developer in this worktree**, because both builds would write the same `.next/` |
| V-6 | Hooks lint | `npm run lint:hooks` | Clean (`--max-warnings 0`) |
| V-7 | Grep | `grep -c "console\." lib/pilot/WorkflowPilot.ts` | `1`: the comment at line 275, which can stay. If SA would rather reach 0, its wording can change. Q-8 |

**No manual click-through.** The user's standing preference is not to ask for manual app runs on this app. The evidence is V-1 to V-6. QA may run one local agent execution with `npm run dev:pretty` to see the new lines, if they choose to.

---

## 8. Size and Slicing

The diff is about 209 call sites in one file: roughly 230 lines removed and 200 added, plus the method deletion and one new test of about 120 lines. That is big to read by hand. **It is one logical change, though, and `check-logging-only-diff.ts` turns its review into reading one short normalised diff (removed lines only) plus the `REVIEW` list.** That is how the 2,700-line Stripe webhook was converted.

**Recommendation: one PR.**

The split, if SA wants one:

| Slice | Contents | Downside |
|---|---|---|
| A | The 27 flagged calls (§4.2), G-3, and the `sanitizeForLogging` deletion | The file still has about 180 `console.*` calls, so G-1 cannot land yet. Rule 3 stays unmet until B |
| B | The remaining calls, G-1 and G-2 | Touches the same methods again, a second checker run, a second review |

---

## 9. Files to Create or Modify

| File | Action | Reason |
|---|---|---|
| `lib/pilot/WorkflowPilot.ts` | modify | Convert 209 `console.*` calls to Pino (§2 to §5). Delete `sanitizeForLogging` if Q-1 is yes. Add one trailing `log: Logger` parameter to `collectStepMetadata` |
| `lib/pilot/__tests__/workflowPilotLogging.guard.test.ts` | create | §6 |
| `docs/workplans/workflowpilot-structured-logging-workplan.md` | create | This document |

Nothing else changes. None of the three source readers in §1.4 needs editing, and the tier-literal baseline stays 1.

---

## 10. Task List

- [x] **T-1 Baselines**, recorded 2026-11-30 on the untouched branch at `5adc6b99` (§15.1). Re-run them only if `main` moves before implementation starts.
- [x] **C-4** Text corrections made before T-2: §4.2 closing sentence and residual, Q-3, call 116, calls 28 and 197, §5.3 new row, §5.5 expected result. **C-5:** §12 now names FU-1 to FU-6.
- [x] **T-2** Extend the import with `type Logger`, and add the module `logger` (§2.1).
- [x] **T-3** `loadConfig` and `execute`, calls 1-68: the child logger and its reassignment (§2.2), M1, M2. **C-2:** `agent_name` dropped from `repairLogger.warn` (only that field).
- [x] **T-4** Step execution, calls 69-130: `executeSteps`, `collectStepMetadata` (with its new `log` parameter), `executeSingleStep`, `executeParallelGroup`, `executeSubWorkflow`, `executeWorkflowSteps`, `executeHumanApproval`. **C-1:** `responses` removed from the `APPROVAL_REJECTED` details.
- [x] **T-5** `buildFinalOutput`, calls 131-143: M6, and the `sanitizeForLogging` deletion (Q-1 yes).
- [x] **T-6** Metrics, memory and insights, calls 144-178: M3, M4. See DV-1 for how the 15 insight lines were edited.
- [x] **T-7** `resume`, `cancel` and `validateStepOutputAgainstSchema`, calls 179-209: M5. The `?? {}` at call 194 is kept exactly as SA confirmed.
- [x] **T-8** The guard test (with C-3) and the mutation checks (§6, §15.3).
- [x] **T-9** V-1 to V-7 (§7). Results and the checker's `REVIEW` list in §15.2.
- [x] **T-10** Status to Code Complete, then hand to TL for SA code review.

### 10.1 Implementation notes (Dev, 2026-11-30)

| Item | As built |
|---|---|
| Files | `lib/pilot/WorkflowPilot.ts` modified (3,346 lines before, 3,382 after; `git diff --stat`: 330 insertions, 294 deletions, a modification, not a deletion). `lib/pilot/__tests__/workflowPilotLogging.guard.test.ts` created (246 lines). This workplan |
| Calls | 209 `console.*` calls become 194 Pino calls: `debug` 114, `info` 24, `warn` 22, `error` 34, exactly the §3.2 totals. `grep -c "console\."` on the file reads 1, the comment at line 284 (was 275), per Q-8 |
| Module logger | `createLogger({ module: 'WorkflowPilot', service: 'workflow-pilot' })`, with a three-line comment above it stating the content rule |
| Child loggers | As §2.2. `execute` binds `agentId` and `runMode ?? 'production'`, then `executionId` straight after `createExecution`; `resume` binds `executionId`, then `agentId` and `runMode` after `resumeExecution`. `collectStepMetadata` takes the trailing `log: Logger` parameter |
| C-1 | `{ errorCode: 'APPROVAL_REJECTED', approvalId: result.approvalId }`, with a two-line comment saying why `responses` is absent. `executeHumanApproval` still returns `responses`; nothing reads `details.responses` (SA grep) |
| C-2 | Only the `agent_name: agent.agent_name,` line is removed from the `repairLogger.warn` argument. `issues`, the service names and the two inline loggers are untouched (FU-6) |
| Call 194 | `Object.keys(result.metadata ?? {})` and `Boolean(result.metadata?.parameter_error_details)`, exactly as SA confirmed |
| Unchanged on purpose | The `costSavedUsdPerWeek` and `hourlyRate` `const`s (the insight writes use them); every expression in §5.1; the `execute(` signature; the tier comment; the failure return block |

### 10.2 Deviations

| # | Deviation | Why, and the check |
|---|---|---|
| **DV-1** | The 15 `console.*` lines in `collectInsights`' two insight loops (calls 164-178) were replaced by a short script, not by Edit. The brief said Edit only | The script read the file, replaced 15 exact strings (each asserted to occur exactly once, or it exits without writing), wrote the result to a temporary file next to it, and renamed that over the original. The target was never opened for writing before the new content existed. Checks after: CRLF preserved on every line (3,382 CRLF, 3,382 LF), the line count plausible, `git diff --stat` a modification, the checker clean for those lines. Every other edit used Edit |
| **DV-2** | G-3's `memoryContext` pattern allows `memoryContext.token_count` | SA listed `memoryContext` with no exception, but call 22 logs `{ tokenCount: memoryContext.token_count }`, an I-class number the plan kept. Any other use of `memoryContext` in a log argument is red (self-test pins both) |
| **DV-3** | G-1 bans the bare identifier `console`, not only `console.` and `console[` | SA's optional suggestion, taken: it also catches an alias such as `const c = console` |
| **DV-4** | G-3's step-name pattern matches any `[Ss]tep(Def)?.name`, not only `step.name` and `stepDef.name` | Catches `subStep.name`, `currentStep.name`. Stricter only |
| **DV-5** | The guard has a second `describe` that runs the scanner on small fragments (decoys, interpolation, multi-line, other receivers, bare `errors` / `value`, `console['log']`) | Pins C-3(d)'s decoys permanently; the mutation table (§15.3) still ran on the real file |
| **DV-6** | Field details beyond Appendix A: calls 189-196 in `resume` carry `{ stepId }` (as §2.2 says resume's per-step lines do); call 98 is `{ attempt, maxRetries, err }`; call 5 logs the existing `errorMessage` constant as its message; call 58's keys are camelCase (`dataSourceCount`, `dataWrittenCount`, `itemsProcessed`) | Ids, counts and fixed text only. No message is a template literal |
| **DV-7** | SA's other optional suggestions were not taken: `method` is still bound only in `buildFinalOutput`, and there is no check against template-literal messages | Not required. There are no template-literal messages in the file today |
| **DV-9** | After SA code review (finding 1): G-3 gains two patterns. **Bare `data`**: `data` not preceded by an identifier character or `.`, not followed by an identifier character. **Bare `output`**: the same anchoring, except when preceded by `Object.keys(` or `Boolean(` (optional whitespace), or followed by `.metadata.success`, `.metadata.executionTime` or `.metadata.error` (each not followed by an identifier character) | SA's probes S-D (`log.warn({ data })` in `validateStepOutputAgainstSchema`) and S-E (`log.debug({ output })` in `buildFinalOutput`) stayed green; G-3 is a deny-list. The allowed forms are exactly the uses in the file today: `Object.keys(output)` (×2), `Object.keys(output.metadata)`, `Boolean(output.metadata.parameter_error_details)`, `output.metadata.success`, `output.metadata.executionTime`, `output.metadata.error` (E class, FU-5). `output.metadata` on its own is red. Nothing in the file matches bare `data`. No backslash before a hex digit (grep 0). Two self-test cases added (each with a must-flag and a must-not-flag form). `WorkflowPilot.ts` unchanged (md5 `62ed4594…`) |
| **DV-8** | `origin/main` moved during the work (to a later merge). `git diff` between `5adc6b99` and it is empty for `lib/pilot/`, the checker and `tests/helpers/source-scan.ts`, so the checker was run with `--base 5adc6b99` | The base the workplan and SA measured |

---

## 11. Questions for SA

| # | Question | Dev default |
|---|---|---|
| **Q-1** | Delete `sanitizeForLogging`, which is dead after the conversion, and add G-4? | **Yes.** Its only use was shortening content for logs |
| **Q-2** | `console.debug` calls 52 and 147 (a swallowed baseline or anomaly failure): map them to `warn` (visible in production, as they are today) or to `debug` (the author's word, silent in production)? Call 52 is in practice unreachable, because the method catches everything inside itself | **`warn`** |
| **Q-3** | Error text: calls 87 and 93 log `result.error` and `metadata.error`, and every `catch` logs `{ err }`. Step error text can echo a value (an API error quoting an id, say). Pino's `err` serializer also copies an error's own properties, so an `ExecutionError`'s `details` comes along. For an approval rejection that includes `responses`. ~~`console.error(error)` prints all of this today, so the conversion makes nothing worse.~~ **Corrected (C-4):** that premise is wrong for nested `details`. `console.error` collapses an `ExecutionError` at depth 2 (`responses: [ [Object] ]`), while Pino's `err` serializer writes `details` in full, so an approver's free-text comment would have reached a production `error` line. C-1 removes `responses`; the error-message residual is FU-5 (§4.2). Keep it, or cut it to `{ errName, errCode }`? | **Keep** (SA: keep, with C-1). It is the main diagnostic, the same text is already stored on the step record, and cutting it is a wider change than this file |
| **Q-4** | The existing Pino `repairLogger.warn` (line 278) logs `agent_name` and the whole `structuralIssues` array. It is not `console.*`, so rule 3 does not cover it. Fold a fix in? | **No, follow-up.** The checker does not normalise `repairLogger`, so folding it in would put a real hunk in the "logging only" diff |
| **Q-5** | Bind `userId`? No line logs it today | **No.** `executionId` leads to it |
| **Q-6** | Accept `{ err }` in place of `.message` at five `catch` sites, removing a `TypeError` that `throw null` would cause (§5.3)? The strict alternative keeps `{ errMessage: x.message }` | **Accept.** `{ err }` is the repo standard |
| **Q-7** | Merges M1-M6 (the checker exits 1 with removed lines only) or strictly one call for each old one (the checker exits 0)? | **Merge.** One event, one line |
| **Q-8** | The comment at line 275 still says "console.log". Leave it (G-1 strips comments), or reword it so a plain grep reads 0? | **Leave it.** It describes history accurately |

---

## 12. Out-of-Scope Observations (flagged, not fixed)

The Dev rules say to flag deprecated patterns and not to extend them. None is touched here. SA named them as follow-ups (C-5); they stay out of this slice. Line numbers are on the base file (`5adc6b99`).

| FU | Line | Observation | Rule |
|---|---|---|---|
| **FU-1** | 308, 2003, 2603 | Direct Supabase calls in the engine (`agents` update, `agents` select, `execution_metrics` select) | CLAUDE.md rule 1 (repositories) |
| **FU-2** | 64-73 | A module-level service-role client (`supabaseAdmin`), undocumented | Security rules: service-role use should be documented where it is used |
| **FU-3** | 759 | `process.env.OPENAI_API_KEY!` passed straight to `UserMemoryService` | AI Provider Factory: no direct provider keys in feature code |
| **FU-4** | 765-766 | `JSON.stringify({ userInput, inputValues })` and the final output are passed to memory extraction. This is not logging, but it is worth knowing for privacy | Privacy, not a logging rule |
| **FU-5** | (other modules) | Error-text hygiene in the throwing modules: `ResumeOrchestrator`'s parameter-error reason, `StepExecutor`'s filter `Data:` preview, `ConditionalEvaluator`'s condition text and `{ right }`, `OutputValidator`'s integer value (§4.2) | The owner-text rule, at the source |
| **FU-6** | 277-323 | The `repairLogger` `issues` payload, its snake_case fields, and folding the three inline loggers into the module logger | Logging guide consistency |
| **FU-7** | guard test | QA E-1: the content check is a deny-list. Harden it against a level method taken by `.bind`, bracket access such as `stepDef['name']`, and a spread into the APPROVAL_REJECTED details | Guard strength |
| **FU-8** | `executeWorkflowSteps` | QA E-2: inline sub-workflows fail on `executionPlan.phases`, because `WorkflowParser.parse` returns no `phases`. Pre-existing; the base fails the same way | Correctness, pre-existing |

---

## 13. Appendix A: Full Inventory

Each row is one call, numbered in file order. **Was** is the `console` method and **Now** is the Pino level. Class is defined in §4.1. Bold text in "Prints today" marks content. "Bound" means the field comes from the child logger (§2.2), not from the call.

| # | Line | Was | Now | Class | Prints today | After |
|---|---|---|---|---|---|---|
| 1 | 151 | log | debug | L | fixed text | same message |
| 2 | 154 | log | debug | W | the whole PilotOptions object (config only, no content) | { options } |
| 3 | 200 | log | info | D | agent id and **agent_name** | agentId (bound); name dropped |
| 4 | 213 | log | debug | I | maxParallelSteps, timeout, caching | same three fields |
| 5 | 224 | error | error | L | fixed text (pilot disabled) | same message |
| 6 | 251 | log | debug | L | fixed text | same message |
| 7 | 335 | log | debug | I | pilot_steps or workflow_steps | { usingPilotSteps } |
| 8 | 383 | log | debug | D | **`parser.visualize(plan)`: every step id and step name** | { totalSteps, estimatedDurationMs }; `visualize` no longer called |
| 9 | 386 | log | debug | L | fixed text | same message |
| 10 | 458 | error | error | C | pre-flight errors, joined | { validationErrors } |
| 11 | 472 | warn | warn | C | pre-flight warnings, joined | { warnings } |
| 12 | 475 | log | debug | L | fixed text | same message |
| 13 | 540 | log | debug | I | slot count | { slotCount } |
| 14 | 550 | log | debug | I | runMode | runMode (bound) |
| 15 | 561 | log | info | I | agent id, why the shadow agent is active | { forcedByCalibration } |
| 16 | 563 | log | info | I | agent id | agentId (bound) |
| 17 | 567 | error | error | E | error object | { err } |
| 18 | 579 | error | error | E | error object | { err } |
| 19 | 595 | log | debug | I | executionId | executionId (bound) |
| 20 | 597 | error | error | E | error object | { err } |
| 21 | 612 | log | debug | L | fixed text | same message |
| 22 | 632 | log | debug | I | memory token count (already inside `if (memoryConfig.debug_mode)`) | { tokenCount }, still inside the `if` |
| 23 | 645 | warn | warn | L | fixed text | same message |
| 24 | 647 | warn | warn | E | `error.message` | { err } (see 5.3) |
| 25 | 664 | log | debug | L | fixed text | same message |
| 26 | 667 | log | debug | L | fixed text | same message |
| 27 | 670 | warn | warn | E | `error.message` | { err } (see 5.3) |
| 28 | 738-741 | warn | warn | C | output-validation errors: field names and types, **except that `OutputValidator` prints the value for a non-integer number** (`should be integer, got <value>`) (C-4) | { validationErrors }; the value residual is FU-5 |
| 29 | 751 | log | debug | I | memory tokens | { tokens } |
| 30 | 754 | error | error | E | error object | { err } |
| 31 | 769 | log | debug | I | executionId | executionId (bound) |
| 32 | 771 | error | error | E | error object | { err } |
| 33 | 778 | warn | warn | E | error object | { err } |
| 34 | 795 | log | info | I | merge M1 header | M1: one call { tokensSaved, totalCost, budgetUtilizationPct } |
| 35 | 796 | log | info | I | tokens saved | merged into M1 |
| 36 | 797 | log | info | I | total cost, `toFixed(4)` | merged into M1, `toFixed(4)` kept |
| 37 | 798 | log | info | I | budget utilisation, `toFixed(1)` | merged into M1, `toFixed(1)` kept |
| 38 | 801 | warn | warn | E | `error.message` | { err } (see 5.3) |
| 39 | 814 | log | debug | I | merge M2 header | M2: one call { orchestrationTokens, stepTokens } |
| 40 | 815 | log | debug | I | orchestration tokens | merged into M2 |
| 41 | 816 | log | debug | I | pilot tokens | merged into M2 |
| 42 | 818 | warn | warn | I | token difference | { tokenDifference }, stays inside its `if` |
| 43 | 822 | log | info | I | step, memory and total tokens | { stepTokens, memoryTokens, totalTokens } |
| 44 | 860 | error | error | I | discrepancy and percentage, `toFixed(2)` | { discrepancy, discrepancyPct }, `toFixed(2)` kept |
| 45 | 862 | log | debug | L | fixed text | same message |
| 46 | 868 | warn | warn | E | `error.message` | { err } |
| 47 | 875 | error | error | E | error object | { err } |
| 48 | 880 | log | debug | I | production_ready, insights_enabled, failed step count | same three fields |
| 49 | 882 | log | debug | I | executionId | executionId (bound) |
| 50 | 884 | error | error | E | error object | { err } |
| 51 | 887 | log | debug | I | production_ready, insights_enabled | same two fields |
| 52 | 903 | debug | warn | E | error object (`console.debug`) | { err }; level per Q-2 |
| 53 | 906 | log | info | I | executionId | executionId (bound) |
| 54 | 911 | log | debug | L | fixed text | same message |
| 55 | 922 | log | debug | L | fixed text | same message |
| 56 | 927 | log | debug | I | hardcoded value count | { hardcodedCount } |
| 57 | 929 | error | error | E | error object | { err } |
| 58 | 943-948 | log | debug | W | three counts plus `full_summary`: **the whole summary as pretty-printed JSON** | the three counts; `JSON.stringify` removed |
| 59 | 950 | log | debug | I | whether a collector existed | { hasCollector } |
| 60 | 1013 | error | error | E | whole error object | { err } |
| 61 | 1018 | error | error | L | fixed text | same message |
| 62 | 1045 | error | error | E | error object | { err } |
| 63 | 1052 | error | error | E | error object | { err } |
| 64 | 1072 | log | info | L | fixed text | same message |
| 65 | 1110 | log | debug | L | fixed text | same message |
| 66 | 1130 | log | debug | I | issue category, auto-repair flag | same two fields |
| 67 | 1135 | log | debug | I | hardcoded value count | { hardcodedCount } |
| 68 | 1138 | error | error | E | `error.message` | { err } (see 5.3) |
| 69 | 1232 | log | debug | I | level count | { levelCount } |
| 70 | 1236 | log | debug | I | level number, step count | same two fields |
| 71 | 1247 | log | debug | I | parallel step count | { stepCount } |
| 72 | 1253 | log | debug | L | fixed text | same message |
| 73 | 1287 | warn | warn | C | plugin and action name | { plugin, action } |
| 74 | 1302 | log | debug | C | plugin, action, item count | same three fields |
| 75 | 1305 | log | debug | C | plugin, action, item count | same three fields |
| 76 | 1310 | warn | warn | E | plugin, action, error object | { plugin, action, err } |
| 77 | 1361 | log | debug | D | step id and **step name** | stepId (bound), { stepType }; name dropped |
| 78 | 1387 | log | debug | I | step id | stepId (bound) |
| 79 | 1430 | log | debug | I | condition result (boolean) | { conditionResult } |
| 80 | 1440 | log | debug | I | branch name, step count | same two fields |
| 81 | 1460 | log | debug | I | branch name | { branch } |
| 82 | 1492 | log | debug | C | output variable name (a DSL name) | { outputVariable } |
| 83 | 1495 | log | debug | I | iteration count | { iterations } |
| 84 | 1527 | log | debug | C | output variable name | { outputVariable } |
| 85 | 1530 | log | debug | I | duration | { durationMs } |
| 86 | 1559 | log | debug | I | duration | { durationMs } |
| 87 | 1576 | log | warn | E | sub-workflow error text (was `console.log`) | { error } |
| 88 | 1612 | log | debug | I | duration, approved or rejected | { durationMs, approved } |
| 89 | 1668 | log | debug | C | output variable name | { outputVariable } |
| 90 | 1678 | log | debug | I | step id, success flag, step type | stepId (bound), { success, stepType } |
| 91 | 1683 | warn | warn | E | error object | { err } |
| 92 | 1698 | log | debug | I | duration | { durationMs } |
| 93 | 1721 | error | error | E | step error text (`metadata.error`) | { error }; see Q-3 |
| 94 | 1756 | log | debug | L | fixed text | same message |
| 95 | 1757 | log | debug | U | **`JSON.stringify(output.metadata)`: error text and `parameter_error_details.problematicValue`, the raw value the user supplied** | { metadataKeys, hasParameterErrorDetails } |
| 96 | 1781 | log | debug | L | fixed text | same message |
| 97 | 1785 | warn | warn | I | attempt number | { attempt, maxRetries } |
| 98 | 1797 | error | error | E | attempt number, error object | { attempt, maxRetries, err } |
| 99 | 1806 | error | error | L | fixed text | same message |
| 100 | 1809 | log | debug | L | fixed text | same message |
| 101 | 1815 | log | debug | D | **step name** | stepId (bound); name dropped |
| 102 | 1836-1838 | log | info | D | **step name** | stepId (bound); name dropped |
| 103 | 1860 | log | warn | L | fixed text (was `console.log`) | same message |
| 104 | 1869 | error | error | E | error object | { err } |
| 105 | 1905 | log | info | U | **step name and `decision.reason`, which can embed the raw parameter value** | stepId (bound) only |
| 106 | 1912 | log | info | U | **step name and `decision.reason`** | stepId (bound) only |
| 107 | 1921 | error | error | E | error object | { err } |
| 108 | 1933 | log | debug | L | fixed text | same message |
| 109 | 1974 | log | debug | I | success count, total | same two fields |
| 110 | 1990 | log | debug | I | sub-workflow step id | stepId (bound) |
| 111 | 1999 | log | debug | I | step count | { stepCount } |
| 112 | 2002 | log | debug | I | workflow id | { workflowId } |
| 113 | 2027 | log | debug | L | fixed text | same message |
| 114 | 2064 | log | debug | L | fixed text | same message |
| 115 | 2068 | log | debug | L | fixed text | same message |
| 116 | 2072 | log | debug | U | **each input key and its resolved value: an object cut to 100 characters, a string printed whole** (C-4) | { inputKey, valueType } |
| 117 | 2077 | log | debug | L | fixed text | same message |
| 118 | 2090 | log | debug | I | step count | { stepCount } |
| 119 | 2093 | log | debug | L | fixed text | same message |
| 120 | 2115 | log | debug | I | duration | { durationMs } |
| 121 | 2121 | log | debug | L | fixed text | same message |
| 122 | 2126 | log | debug | C | parent key and variable reference | { parentKey, subKey } |
| 123 | 2130 | log | debug | L | fixed text | same message |
| 124 | 2142 | error | error | E | `error.message` | { err } |
| 125 | 2163 | log | debug | I | phase number, step count | same two fields |
| 126 | 2191 | log | debug | I | step id | stepId (bound) |
| 127 | 2218 | log | info | I | approval request id | { approvalId } |
| 128 | 2228 | log | debug | L | fixed text | same message |
| 129 | 2239 | log | info | I | approved or rejected | { approved } |
| 130 | 2253 | error | error | E | `error.message` | { err } |
| 131 | 2346 | log | debug | L | merge M6 header | M6: one call { hasOutputSchema } |
| 132 | 2347 | log | debug | W | **the whole output schema as pretty-printed JSON** (field names and sources, no data) | merged into M6; `JSON.stringify` removed |
| 133 | 2351-2354 | log | debug | U | **every step's output `data`, through `sanitizeForLogging` (strings up to 200 characters)** | { stepCount, stepIds } |
| 134 | 2358 | log | debug | I | schema field count | { fieldCount } |
| 135 | 2365 | log | debug | C | output field name and source reference | { field, source } |
| 136 | 2367 | log | debug | U | **the resolved value of each output field, unsanitised** | { field, valueType } |
| 137 | 2370 | warn | warn | E | field name, source, error object | { field, source, err } |
| 138 | 2374 | log | debug | C | field name | { field } |
| 139 | 2383 | log | debug | I | last step id | { lastStepId } |
| 140 | 2386 | warn | warn | C | field name | { field } |
| 141 | 2391 | log | debug | U | **the whole final output, sanitised, pretty-printed** | { fieldNames } |
| 142 | 2396 | log | debug | L | fixed text | same message |
| 143 | 2402 | log | debug | U | **the whole final output, sanitised, pretty-printed** | { stepIds } |
| 144 | 2454 | log | debug | I | agent id | agentId (bound) |
| 145 | 2476 | log | debug | L | fixed text | same message |
| 146 | 2524 | log | info | I | anomaly count | { anomalyCount } |
| 147 | 2528 | debug | warn | E | error object (`console.debug`) | { err }; level per Q-2 |
| 148 | 2542 | log | debug | L | fixed text | same message |
| 149 | 2568 | log | debug | I | memory tokens | { memoryTokens } |
| 150 | 2570 | error | error | E | `error.message` | { err } (see 5.3) |
| 151 | 2589 | log | debug | I | executionId | executionId (bound) |
| 152 | 2617 | log | debug | I | merge M3 header | M3: one call { timeSavedSeconds, timeSavedHoursPerWeek } |
| 153 | 2618 | log | debug | U | **the owner's hourly rate** | dropped |
| 154 | 2619 | log | debug | I | time saved this run | merged into M3 |
| 155 | 2620 | log | debug | I | weekly hours saved, `toFixed(2)` | merged into M3, `toFixed(2)` kept |
| 156 | 2621 | log | debug | U | **weekly cost saved, derived from the owner's hourly rate** | dropped |
| 157 | 2624 | log | debug | I | agent id | agentId (bound) |
| 158 | 2627 | log | debug | I | merge M4 header | M4: one call { patternCount, businessInsightCount, confidenceMode, executionCount } |
| 159 | 2628 | log | debug | I | pattern count | merged into M4 |
| 160 | 2629 | log | debug | I | insight count | merged into M4 |
| 161 | 2630 | log | debug | I | confidence mode (enum) | merged into M4 |
| 162 | 2631 | log | debug | I | executions analysed | merged into M4 |
| 163 | 2634 | log | debug | L | fixed text | same message |
| 164 | 2668 | log | debug | C | `pattern.insight_type` (enum) | { insightType } |
| 165 | 2679 | log | debug | C | `pattern.insight_type` | { insightType } |
| 166 | 2687 | log | debug | C | insight type, category (enums) | { insightType, category } |
| 167 | 2706 | log | debug | C | `pattern.insight_type` | { insightType } |
| 168 | 2711 | error | error | E | insight type, error object | { insightType, err } |
| 169 | 2751 | log | debug | D | **`insight.title`, written by the LLM from the owner's data** | { insightType } |
| 170 | 2762 | log | debug | D | **`insight.title`** | { insightType, insightId } |
| 171 | 2771 | log | debug | D | **`insight.title`** | { insightType } |
| 172 | 2793 | log | debug | D | **`insight.title`** and insight id | { insightType, insightId } |
| 173 | 2797 | log | debug | I | insight id | { insightId } |
| 174 | 2799 | error | error | D | **`insight.title`**, execution id, insight id | { insightType, insightId } |
| 175 | 2802 | error | error | L | fixed text | same message |
| 176 | 2805 | error | error | D | **`insight.title`** and error object | { insightType, err } |
| 177 | 2810 | log | info | I | insight count | { insightCount } |
| 178 | 2812 | error | error | E | error object | { err } |
| 179 | 2902 | log | info | I | executionId | executionId (bound) |
| 180 | 2907-2911 | log | debug | I | completed and failed counts, current step id | same three fields |
| 181 | 2937 | log | info | I | executionId, why active | { forcedByCalibration } |
| 182 | 2941 | log | info | L | fixed text | same message |
| 183 | 2944 | error | error | E | error object | { err } |
| 184 | 2957 | log | debug | I | pilot_steps or workflow_steps | { usingPilotSteps } |
| 185 | 2974 | log | debug | L | fixed text | same message |
| 186 | 2978 | log | debug | L | fixed text | same message |
| 187 | 2987-2993 | log | info | I | five counts and the mode | same fields |
| 188 | 2996 | log | info | L | fixed text | same message |
| 189 | 3045 | log | debug | I | step id | { stepId } |
| 190 | 3058 | log | debug | I | step id | { stepId } |
| 191 | 3080 | log | debug | D | step id and **step name** | { stepId }; name dropped |
| 192 | 3088 | log | debug | L | fixed text | same message |
| 193 | 3108 | log | debug | L | fixed text | same message |
| 194 | 3109 | log | debug | U | **`JSON.stringify(result.metadata)`, as in 95** | { metadataKeys, hasParameterErrorDetails }, with `?? {}` (see 5.2) |
| 195 | 3117 | log | debug | L | fixed text | same message |
| 196 | 3129 | error | error | E | error object | { err } |
| 197 | 3207-3210 | warn | warn | C | output-validation errors, as call 28 (a non-integer value is printed) (C-4) | { validationErrors }; the value residual is FU-5 |
| 198 | 3238 | error | error | E | error object | { err } |
| 199 | 3248 | log | debug | I | memory tokens | { tokens } |
| 200 | 3251 | error | error | E | error object | { err } |
| 201 | 3256 | log | info | I | step, memory and total tokens | { stepTokens, memoryTokens, totalTokens } |
| 202 | 3263 | warn | warn | E | error object | { err } |
| 203 | 3266 | log | info | I | executionId | executionId (bound) |
| 204 | 3280 | error | error | E | whole error object | { err } |
| 205 | 3288 | log | info | L | fixed text | same message |
| 206 | 3321 | log | info | I | executionId | executionId (bound) |
| 207 | 3325 | log | info | L | fixed text | same message |
| 208 | 3342 | warn | warn | I | merge M5 header: step id, slot name | M5: one call { slotName, errorCount, errorPaths } |
| 209 | 3343 | warn | warn | U | **each data_schema error, which ends `Value: <first 100 characters of the step's data>`** | merged into M5: field paths only, the value is never logged |

---

## 14. SA Review Notes

### SA Review: Workplan (2026-11-30)

**Reviewed by:** SA
**Status:** APPROVED WITH CONDITIONS (C-1 to C-5). Dev may start T-2 once C-1's route is confirmed (see "Decision for the user" below). C-2 to C-5 are folded into the tasks they touch.

#### What SA verified against the file (origin/main, untouched)

| Check | Result |
|---|---|
| Counts | 3,346 lines; 210 `console.` matches; by method: `log` 155 (154 calls plus the comment at line 275), `error` 34, `warn` 19, `debug` 2. Per-method totals match the T-3 to T-7 ranges |
| Appendix A spot-check | **About 60 rows checked**, including all of the worst five (2351, 2367, 2391, 2402, 1757, 3109, 3343), plus 1-4, 7, 8, 10, 11, 13, 15, 22, 24, 27, 28, 34-44, 46, 52, 58, 73, 74, 77, 79-82, 87-95, 101-106, 112, 116, 122, 124, 127-143, 147, 150, 152-156, 164, 166, 169, 174, 176, 179-181, 187, 191, 193-197, 206-209. Line numbers, levels and classes are right. Two descriptions are understated, both in the safe direction (C-4): call 116 cuts only **objects** to 100 characters, a **string** value is printed whole; calls 28 and 197 are not "field names and types only", because `OutputValidator` prints the value for a non-integer number (`should be integer, got <value>`) |
| Rank 1 runs twice | Confirmed: `summarizeForMemory` calls `buildFinalOutput` again at line 2560 |
| Call 3343 / M5 | Confirmed: `ExecutionContext.validateValue` ends type errors with `Value: <first 100 characters>`. Every path is built from schema keys only (`slotName`, `.key`, `[0]`), never from data keys, so the text before the first `:` is always the path. A schema key that itself contains `:` only shortens the path. M5 is safe |
| Line 3109 `?? {}` | Correct and required. The resume path reads `result.metadata?.success` and `result.metadata?.error`, so `metadata` may be absent there; a bare `Object.keys` would throw into the `catch` at line 3128 and change the run's outcome. `?? {}` also covers `null` |
| Line 1757 | `Object.keys(output.metadata)` is safe: line 1747 already dereferences `output.metadata.error` |
| `throw null` sites (Q-6) | Confirmed. 24 (647) and 27 (670): the first non-optional `.message` read is the log line, and `Promise.all` at line 676 is outside the main `try` (which runs 699-1012). 38 (801) and 150 (2570) sit inside the main `try`; 68 (1138) sits inside the main `catch`. 46 (867 reads `.message?` first), 124 (2146) and 130 (2258) re-read `.message` outside the log, so nothing changes there. Measured with the installed Pino 10: `log.error({ err: null })` writes `"err":null` and does not throw |
| The three source readers | Stay green. The F8-1 guard reads raw text for `[DEBUG]` and two phrases, and the `execute(` parameter list, which the plan does not touch. The tier ratchet matches quoted tier names; the only one is the comment at line 2777, and `runMode ?? 'production'` is not a tier word. `theOwnerReadsTheCause` reads `failedStepError` at line 1202, in the return block with no `console.*` |
| Checker mechanics | `isLogCall` normalises only an identifier receiver named `log` or `logger`, so `repairLogger.*` and the two inline `createLogger(...).warn/.error` calls are compared as code on both sides. `let log = ...`, `log = log.child(...)`, a `log` parameter and a bare `log` argument are all stripped. The plan's shape fits |
| Redaction (OI-9) | **Live.** `lib/logger.ts` passes `loggerConfig.redact` to the base logger and documents the shadowing fix; `lib/logger/__tests__/redaction.liveLogger.test.ts` writes through that logger. The list is credential key names only (`token`, `apiKey`, `secret`, `otp`, `credential`...), top level and one level down. It does not touch `message`, `details`, `responses`, `comment` or any data key, so it is no defence for Q-3 |
| Production level | Hard-coded: `info` when `NODE_ENV` is `production`, else `debug`, with no `LOG_LEVEL` override in `lib/logger.ts`. Preview builds also run as `production`. Local and dev runs print `debug` against real accounts, which is why the content rule applies at every level |
| Child-logger shape | Matches the logging guide (`logger.child({...})` per method, trailing `log: Logger` parameter for a helper with no context) and the siblings (`StepExecutor`, `ParallelExecutor`, `StateManager`, `ExecutionContext` all use `{ module: '<File>', service: 'workflow-pilot' }`). `runMode ?? 'production'` equals the file's own `effectiveRunMode` (line 502). Closures capture the `let log` binding, not its value, so the reassignment order is not load-bearing, but it is harmless |

#### Q rulings

| # | Ruling | Reason |
|---|---|---|
| Q-1 | **Yes.** Delete `sanitizeForLogging`; add G-4 | Private, called only from log arguments and itself; its one purpose was shortening content for logs. `ResumeOrchestrator.ts` has its own copy, out of scope |
| Q-2 | **`warn`** | Both print in production today; a swallowed failure must stay visible, and call 52 is effectively unreachable so it adds no noise |
| Q-3 | **Keep `{ err }` and `{ error }`, with C-1.** The Dev's premise "the conversion makes nothing worse" is **wrong for nested `details`**: measured, `console.error` collapses an `ExecutionError` at depth 2 (`responses: [ [Object] ]`), while Pino's `err` serializer copies `details` and writes it in full, so an approver's free-text `comment` would reach a production `error` line. Redaction does not cover it. Error **messages** that embed content (below) are a residual that belongs to the throwing modules, not to this file | `{ err }` is the standard and the main diagnostic; the one regression is closed by C-1, the rest is FU-5 |
| Q-4 | **Partly yes (C-2).** Drop only the `agent_name` field from `repairLogger.warn`. Leave `issues`, the `structural-repair` and `calibration-coverage` service names and the two inline loggers as they are | The plan's own rule drops class D everywhere else; removing one field is a removed-only hunk, exactly like M1-M6. `issues` is DSL structure (step ids, types, descriptions), not run data |
| Q-5 | **No** | `executionId` leads to it; binding a user id onto every line adds identity to logs for no diagnostic gain |
| Q-6 | **Accept `{ err }`** | Verified above; it only removes a `TypeError` the logging itself caused |
| Q-7 | **Merge M1-M6** | One event, one line; the checker's removed-only diff makes each merge reviewable |
| Q-8 | **Leave the comment** | G-1 strips comments; V-7 expects 1 |

> **User decision on C-1's route (2026-11-30):** this same PR. Recorded in the header.

#### Content that still reaches logs through error text (record, do not fix here)

After the conversion, the remaining content path is the **E** class: an error's own message. These are written by the throwing modules, and fixing them is not a logging-only change:

- `ResumeOrchestrator` builds `Parameter error: <name> = "<problematicValue>" is invalid`. On `stop_execution` that string becomes an `ExecutionError` message (WorkflowPilot lines 1897 and 3123), which calls 104/107/196 and the main `catch` log via `{ err }`. So dropping `decision.reason` from calls 105-106 is right, but the same value still reaches `error` lines on the stop path, as it does today.
- `StepExecutor.transformFilter` puts `Data: <first 100 characters>` in its message; `ConditionalEvaluator` puts `JSON.stringify(condition)` in one message and `{ right }` (a resolved value) in `details`.
- Postgres error `details` can quote a row value (for example a unique-violation key).

§4.2's closing sentence ("no log argument holds content at any level") must be qualified accordingly (C-4).

#### Conditions

| # | Condition |
|---|---|
| **C-1** | **Close the `responses` regression.** At line 1624, the `APPROVAL_REJECTED` `ExecutionError` details carry `responses: result.responses`. SA grep: nothing in `lib/`, `app/` or `components/` reads `details.responses`, and the failure path does not persist `error.details`. Remove `responses` from that details object (keep `errorCode` and `approvalId`). This is **one declared non-logging line**: record it in §5.5 as the single expected added line in the checker's normalised diff, and add a G-5 assertion that the `APPROVAL_REJECTED` details do not name `responses`. The route (this PR or a separate one first) is the user's call; see below. Under either route, this PR does not merge while that line still carries `responses` |
| **C-2** | **Q-4 partial:** remove the `agent_name: agent.agent_name,` line from the `repairLogger.warn` argument (removed-only). Record it in §5.5's expected removed lines |
| **C-3** | **Harden the guard (§6):** (a) G-3 matches **any receiver** calling a level method (dot, then `info`, `warn`, `error`, `debug`, `trace` or `fatal`, then optional whitespace, then `(`). That covers `repairLogger`, the inline `createLogger(...)` calls and any future alias; today it matches nothing but logging (the `metadata?.error` reads have no `(`). (b) G-3 runs on the `blankStringLiterals` scaffold, so message text is blank and `${ }` interpolations stay visible. G-2 runs on the comment-stripped raw text, because the scaffold blanks the `'WorkflowPilot'` literal. (c) Every dotted pattern is anchored "not followed by an identifier character". Add these to the list: `.title`, `.reason`, `.description` (any receiver); `finalOutput`, `memoryContext`, `responses`, `comment`; bare `errors` (not preceded or followed by `.`, which guards M5's `Value:` leak while allowing `errors.length`, `errors.map` and `validationResult.errors`); and bare `value` except as `typeof value`. (d) Mutation rows to add: a string decoy `log.debug({}, 'JSON.stringify(x)')` stays green; `` `${JSON.stringify(x)}` `` inside an argument goes red; a multi-line call with the content on its second line goes red; `repairLogger.warn({ n: agent.agent_name }, 'x')` goes red; `{ errors }` in `validateStepOutputAgainstSchema` goes red; `{ value }` goes red while `{ t: typeof value }` stays green; `console['log']('x')` goes red (G-1); a changed `service` value goes red (G-2). (e) CRLF: the test runs its scan once on the file text and once on that text with every LF turned into CRLF, and asserts identical verdicts. (f) The new test's regexes keep the plan's rule: no backslash before a hex digit (so no word-boundary or digit escapes) |
| **C-4** | **Correct the text** before T-2: §4.2's closing sentence and Q-3 (the E-class residual above, and Pino's full-depth `details`); call 116 (strings printed whole); calls 28 and 197 (non-integer value printed); §5.3 add a row for the dropped `hourlyRate` and `costSavedUsdPerWeek.toFixed(2)` evaluations (number arithmetic, cannot throw); §5.5's expected result updated for C-1 and C-2 |
| **C-5** | **§12 follow-ups get names** and stay out of this slice: **FU-1** direct Supabase calls at lines 308, 2003 and 2603 (rule 1); **FU-2** the module-level service-role client at lines 64-73, undocumented (security rules); **FU-3** `OPENAI_API_KEY` passed to `UserMemoryService` at line 759 (provider factory); **FU-4** memory extraction receives `userInput`, `inputValues` and the final output (privacy, not logging); **FU-5** error-text hygiene in the throwing modules (`ResumeOrchestrator` parameter-error reason, `StepExecutor` filter `Data:` preview, `ConditionalEvaluator` condition text and `{ right }`, `OutputValidator` integer value); **FU-6** `repairLogger` `issues` payload, its snake_case fields, and folding the three inline loggers into the module logger |

#### Scope discipline

Confirmed: §12's direct Supabase calls, the service-role client and the env key stay out of this slice (C-5). None of them is a logging change, and folding any of them in would break the checker's logging-only proof.

#### Public-repo wording

The workplan has no local paths, personal names, emails, project refs, key prefixes or environment identifiers. The commit hash cited is this repository's own public history. Nothing to fix.

#### Optimisation suggestions (non-blocking)

- `method` is bound only in `buildFinalOutput`. Either bind it in every method's child or drop it, so the field means the same thing on every line.
- G-1 could ban the bare identifier `console` (not followed by an identifier character), which also catches `const c = console` and destructuring.
- A G-5-style check that no log call's message is a template literal with an interpolation would enforce §2.3 ("values move out of template strings") mechanically.

#### Decision for the user

C-1 is one line that is not logging: it stops an approver's written comment from being copied into the production error log, which the new logger would otherwise do. SA recommends it rides **in this PR**, declared in the checker output, so there is one PR rather than two. The alternative is a tiny separate PR merged first. Either way the conversion does not merge without it.

#### Approval

- [x] Workplan approved, conditions C-1 to C-5. Proceed to implementation once the user has chosen C-1's route.

### SA Code Review (2026-11-30)

**Reviewed by:** SA
**Status:** APPROVED. Code approved for QA. No condition blocks QA. V-5 (`npm run build` with the Supabase variables set) is still owed, and it gates the commit, not QA.

Scope: `git diff 5adc6b99 -- lib/pilot docs/workplans/workflowpilot-structured-logging-workplan.md`. The other slice's changes in the same worktree were not reviewed. `git diff 5adc6b99 origin/main` is empty for `lib/pilot/`, the checker, `tests/helpers/source-scan.ts` and `lib/logger*`, so DV-8's base holds.

#### Conditions C-1 to C-5, checked in the code

| # | Met? | Evidence |
|---|---|---|
| C-1 | ✅ | The `APPROVAL_REJECTED` `ExecutionError` details are `{ errorCode, approvalId }`, with a two-line comment saying why. `executeHumanApproval` still returns `responses`, so behaviour changes only in the error details. G-5 asserts there is exactly one such throw and that it does not name `responses`. The Dev's mutation (n) shows G-5 goes red |
| C-2 | ✅ | The checker's first hunk is exactly the one removed line, `agent_name: agent.agent_name,`. The rest of `repairLogger.warn` and both inline loggers are unchanged |
| C-3 | ✅ | (a) G-3 runs `LEVEL_CALL` on any receiver. (b) G-3 reads the scaffold. G-2 reads the comment-stripped text and then confirms the match on the scaffold. (c) Every listed pattern is present and anchored. (d) The Dev's §15.3 rows e to m. (e) The CRLF-equivalence test. (f) No backslash before a hex digit in the test, the engine or this workplan (grep count 0 in each) |
| C-4 | ✅ | The text is corrected in §4.2 (closing paragraph), Q-3, §5.3 (new row), §5.5, and Appendix A rows 28, 116 and 197 |
| C-5 | ✅ | §12 names FU-1 to FU-6. None of them is touched in the code |

#### No behaviour change other than C-1

- **Checker, re-run by SA:** `npx tsx scripts/check-logging-only-diff.ts --base 5adc6b99 --file lib/pilot/WorkflowPilot.ts` gives **exit 1** and `Logging calls: base 209, head 194`. The removed lines are exactly the expected set: the C-2 line; `__LOG__();` × 3 (M1), × 2 (M2), × 1 (M6), × 4 (M3), × 4 (M4); `errors.forEach(err => __LOG__());` (M5); and the 42-line `sanitizeForLogging` method. There is exactly one changed line, the C-1 `throw` (once removed, once added without `responses`), and no other added line. The head `REVIEW` list matches §15.2.
- **The diff, read hunk by hunk** (all 1,699 lines). Every hunk is a log call, a child-logger declaration, the import, the module logger, the `collectStepMetadata` parameter and argument, a comment, the method deletion, or C-1. There is no stray hunk.
- **Earlier dereferences the checker cannot see.** It strips child-logger declarations, so SA checked these by hand:
  - `executeSubWorkflow` and `executeHumanApproval` now read `context.executionId` before their `try`. Both are called only from `executeSingleStep`, which has already read `context.scope`.
  - `resume` now reads `agent.id` before the non-blocking orchestrator `try`. `StateManager.resumeExecution` throws when the agent is missing.

  So none of these can be reached with a null value.
- **`?? {}` on the resume path:** `Object.keys(result.metadata ?? {})` and `Boolean(result.metadata?.parameter_error_details)`, as ruled.
- **The five `throw null` sites** (memory load, orchestration init, orchestration complete, issue collection, summarize-for-memory) all log `{ err }`. In the memory-load `catch`, `isTimeout` and the scope signal use `error?.message`, so the old `error.message` in the log was the first unsafe read there, as §5.3 says.
- **Log arguments that could throw.** The kept `toFixed` calls are unchanged (§5.1). Every other argument reads a value the old line or the code just before it already read, or calls `Object.keys`, `Boolean`, `typeof`, `Map.keys()` or `string.split` on a value of known type. `existing.id` and `createResult.id` sit inside their `if`s.

#### Content hygiene

SA extracted all 201 level-method calls in the file: the 194 converted ones plus the 7 pre-existing Pino calls. Every argument list was read at every level, `debug` included.

- **No argument carries step data, outputs, typed values, names, titles, prompts, LLM text or approval text.**
- **Structure only:** `field: schema.name`, `source: schema.source`, `parentKey` and `subKey`, `outputVariable`, `plugin` and `action`. These are schema and DSL names.
- **`conditionResult`** is a `boolean` (`ConditionalEvaluator.evaluate(): boolean`).
- **`currentStep`** is a step id (`string | null`).
- **Pre-flight `validationErrors` and `warnings`:** `WorkflowValidator` builds them from step ids, types and references only.
- **`{ options: this.options }`** is configuration at `debug`, as approved (W).

Two residuals remain, both already recorded as FU-5 and not regressions: the E class (`{ err }`, `{ error: result.error }`, `{ error: output.metadata.error }`), and the output-validation non-integer value (rows 28 and 197).

No message is a template literal (grep: 0). `console` appears only in the line-284 comment (Q-8).

#### DV-1 (the 15 script-edited lines)

| Check | Result |
|---|---|
| Lines | Calls 164 to 178 read correctly in the diff: the pattern loop logs `insightType` and `category`, the business loop logs `insightType` and `insightId`, and the last two are the `info` count and the outer `{ err }`. `insightType` is the existing `const insightType = insight.type` in the loop. The `catch` uses `insight.type`, because that `const` is block-scoped to the `try` |
| Line count | 3,346 + 330 − 294 = 3,382, as measured |
| Line endings | The index is `i/lf` and the working tree `w/crlf` (`core.autocrlf=true`). Measured: 3,382 CRLF, 0 bare LF, 0 bare CR, final CRLF, no BOM, valid UTF-8. `git diff --ignore-cr-at-eol --stat` equals the plain stat, so there is no line-ending-only change |
| Stray changes | None. Every hunk outside the intended ones is accounted for above. No temporary file was left in `lib/pilot/` |

#### Rulings on DV-2 to DV-7

| # | Ruling |
|---|---|
| DV-2 | **Accepted.** `memoryContext.token_count` is a number logged inside the existing `debug_mode` `if`. Any other `memoryContext` read is red, and the self-test pins both |
| DV-3 | **Accepted.** This was SA's suggestion. It also caught SA's destructuring alias (mutation S-B below) |
| DV-4 | **Accepted.** Stricter only |
| DV-5 | **Accepted.** It keeps C-3(d)'s decoys pinned without re-running the table |
| DV-6 | **Accepted.** Every added field is an id, count, flag, enum, duration or structure name. `{ stepId }` on the resume per-step lines follows §2.2 |
| DV-7 | **Accepted.** `method` is bound only in `buildFinalOutput`. This is noted again below; it does not block. There are no template-literal messages today |

#### Guard mutations (SA's own, different from §15.3)

Method: the converted file was copied to a scratch location outside the repo. Each mutant was built there and copied over the file, then the guard was run. After each mutant the file was restored with `cp`, and `cmp` confirmed it was equal every time. The final md5 equals the pre-mutation copy, and the guard is green again (13/13).

| # | Mutation | Expected | Result |
|---|---|---|---|
| S-A | `log.warn({ preview: lastOutput.data }, 'x')` inside the `outputSchema.forEach` callback in `buildFinalOutput` (a nested closure) | G-3 red | **G-3 red** (`.data`) |
| S-B | `const { info: say } = globalThis.console; say('x');` in `cancel()` (destructured alias) | G-1 red | **G-1 red** |
| S-C | A multi-line `log.debug` in `executeSingleStep` with `snapshot: JSON.stringify(context.getStepOutput?.(stepDef.id))` on its third line | G-3 red | **G-3 red** (`JSON.stringify`) |
| S-F | `log.error({ t: insight?.title }, 'x')` (optional chaining) | G-3 red | **G-3 red** (`.title`) |
| S-D (probe) | `log.warn({ data }, 'x')` in `validateStepOutputAgainstSchema` (`data` is the step output) | expose any gap | **green: gap**, see suggestion 1 |
| S-E (probe) | `log.debug({ output }, 'x')` in `buildFinalOutput` (the final output) | expose any gap | **green: gap**, see suggestion 1 |

Source readers, re-run by SA: `npx jest` on the new guard, `noCallerControlledDebugPath.guard`, `tierLiteral.forbidden` and `theOwnerReadsTheCause` gives 4 suites passed, 43 tests passed.

#### Build (V-5)

**Ruled environmental, and unrelated to this diff.** SA did not build; it read the code path instead:

- `app/api/admin/execution-tiers/route.ts` imports `@/lib/supabaseAdmin` directly.
- That module throws `Missing Supabase environment variables` at load when the URL or the service-role key is unset.
- This worktree has only `.env.example`.
- `git diff 5adc6b99` is empty for that route, for `lib/supabaseAdmin.ts` and for `next.config.js`.
- `✓ Compiled successfully` came before "Collecting page data", so this file and the new test compiled.
- The new module-level `createLogger(...)` reads no environment variable that can throw. The engine's own module-level `createClient` is unchanged (FU-2).

**Owed before commit:** a build with the Supabase variables set, either the main session's build or CI's Build check.

#### Optimisation suggestions (non-blocking)

1. **G-3 is a deny-list, and two bare content identifiers pass it** (S-D and S-E). SA recommends adding:
   - a bare `data`, not preceded by an identifier character or `.` and not followed by an identifier character. Nothing in the file matches it today;
   - a bare `output`, also allowing `Object.keys(output)`, which lines 2396 and 2407 use.

   Each needs one self-test row. Fold this in if the test is touched again in this slice; otherwise it is a follow-up. Review stays the real gate either way: a deny-list cannot name every local.
2. `method` is bound only in `buildFinalOutput` (DV-7). Bind it everywhere or drop it, in a later pass.

#### Public-repo wording

The workplan, the new test and the added code comments contain no local paths, personal names, emails, project refs, key prefixes or environment ids. "Scratch location" and "this worktree" are generic. The commit hashes are this repository's public history.

#### Code Approved for QA

- [x] Yes. QA may start. V-5 (a build with the Supabase variables set) is owed before RM commits.

---

## 15. QA Testing Report

### 15.1 Baselines (T-1, Dev, 2026-11-30, untouched branch at `5adc6b99`)

| Check | Baseline |
|---|---|
| V-1 Jest (`lib/pilot` plus the two outside readers) | 37 suites: **32 pass, 5 fail**. 550 tests: 513 pass, 37 fail. All 5 failing suites are in `.github/ci/jest-quarantine.json`, so they fail before this change: `ConditionalEvaluator`, `ConditionalEvaluator.contains_any`, `StructuredTransforms`, `StructuredTransforms.wp33`, `StructuredTransforms.wp37`. **Pass condition after the change: the same 5 fail, nothing else fails, and the new guard suite passes** |
| V-3 checker | Exit 0 on the untouched file. 26 calls listed inside log arguments, 19 `REVIEW` |
| V-4 tsc | No `.next/types` present. **1,834 diagnostics in total** (the semantic pass ran: TS18046, TS18047 and TS18048 are present). The only TS1xxx is TS1501 (2 lines), the known regex-flag config diagnostic. No OOM. **0 diagnostics in `lib/pilot/WorkflowPilot.ts`** |

### 15.2 Dev verification (T-9, 2026-11-30)

| # | Check | Result |
|---|---|---|
| V-1 | `npx jest lib/pilot lib/business-os/entitlements/__tests__/tierLiteral.forbidden.test.ts lib/execution/__tests__/theOwnerReadsTheCause.test.ts --ci` | 38 suites: **33 pass, 5 fail**. 563 tests: **526 pass, 37 fail**. The 5 failing suites are exactly the T-1 quarantine list (`ConditionalEvaluator`, `ConditionalEvaluator.contains_any`, `StructuredTransforms`, `StructuredTransforms.wp33`, `StructuredTransforms.wp37`), with the same 37 failing tests. Against T-1: +1 suite and +13 tests, all from the new guard, all passing. `noCallerControlledDebugPath`, `tierLiteral.forbidden` and `theOwnerReadsTheCause` pass |
| V-2 | Mutation checks | Every row as expected (§15.3) |
| V-3 | `npx tsx scripts/check-logging-only-diff.ts --base 5adc6b99 --file lib/pilot/WorkflowPilot.ts` | **Exit 1**, as §5.5 (corrected by C-4) expects. `Logging calls: base 209, head 194`. Removed lines: the C-2 `agent_name` line; 3 + 2 `__LOG__();` (M1, M2); 1 (M6); 4 + 4 (M3, M4); `errors.forEach(err => __LOG__());` (M5); the 42-line `sanitizeForLogging` method. **One changed line, the declared C-1:** the `APPROVAL_REJECTED` `throw` once removed with `responses: result.responses` and once added without it. **No other added line** |
| V-4 | Typecheck: `.next/types` absent, `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p tsconfig.json` | (a) No OOM: no `JavaScript heap` or `FATAL ERROR` line. (b) The semantic pass ran: **1,834** diagnostics, the T-1 total exactly; TS18046/7/8/9 present (161), the only TS1xxx is TS1501 (2). (c) **0 diagnostics** in `lib/pilot/WorkflowPilot.ts` and in the new test (whole output grepped). (d) Probe: `const _probe: number = 'x';` as the first statement of `cancel()` gave `lib/pilot/WorkflowPilot.ts(3351,11): error TS2322` and a total of **1,835** (+1). Restored with `cp`; `cmp` equal |
| V-5 | `npm run build` (run after confirming no other `next build` was running, and no `.next/lock`) | **Exit 1, environmental, not this change.** `✓ Compiled successfully` (webpack, including this file and the test). It then failed at "Collecting page data" for `/api/admin/execution-tiers`: `lib/supabaseAdmin` logged `hasUrl: false, hasServiceRoleKey: false` and threw `Missing Supabase environment variables`. This worktree has no `.env.local` (only `.env.example`), so any route that builds a service-role client at import fails there; the change touches neither that route nor `lib/supabaseAdmin`. Not copied in, because that is an environment change with secrets. **Owed:** a build in an environment with the Supabase variables set (CI's Build check, or a worktree with `.env.local`) |
| V-6 | `npm run lint:hooks` | **Exit 0**, no findings (`--max-warnings 0`) |
| V-7 | `grep -c "console\." lib/pilot/WorkflowPilot.ts` | **1**: the comment, now at line 284 (Q-8) |

**The checker's `REVIEW` list for the new version** (37 calls inside logging, 23 marked `REVIEW`). Every `REVIEW` entry is one of: `createLogger(...)` (1), `logger.child(...)` / `log.child(...)` (15, object literals of ids only), `Date.now()` (3, kept from base), `Math.abs(orchestrationTokens - stepTokens)` (1, kept from base), `Array.from(allStepOutputs.keys())` (1, a `Map`'s keys). None has a side effect. The `ok` entries are `toFixed` (kept from base), `Object.keys`, `Boolean`, `allStepOutputs.keys()`, `errors.map(e => e.split(':')[0])` and `e.split(':')`.

```text
  REVIEW <module>:78  createLogger({ module: 'WorkflowPilot', service: 'workflow-pilot' })
  REVIEW <module>:205  logger.child({ agentId: agent.id, runMode: runMode ?? 'production' })
  REVIEW <module>:502  log.child({ executionId })
  ok     <module>:807  orchestrationMetrics.totalCost.toFixed(4)
  ok     <module>:808  (orchestrationMetrics.budgetUtilization * 100).toFixed(1)
  REVIEW <module>:830  Math.abs(orchestrationTokens - stepTokens)
  ok     <module>:880  reconciliationResult.discrepancyPercentage.toFixed(2)
  REVIEW <module>:1270  logger.child({ executionId: context.executionId, agentId: context.agentId })
  REVIEW <module>:1402  logger.child({ executionId: context.executionId, agentId: context.agentId, stepId: stepDef.id })
  REVIEW <module>:1573  Date.now()
  REVIEW <module>:1602  Date.now()
  REVIEW <module>:1655  Date.now()
  ok     <module>:1804  Object.keys(output.metadata)
  ok     <module>:1805  Boolean(output.metadata.parameter_error_details)
  REVIEW <module>:2004  logger.child({ executionId: context.executionId, agentId: context.agentId })
  REVIEW <module>:2040  logger.child({ executionId: parentContext.executionId, agentId: parentContext.agentId, stepId: step.id })
  REVIEW <module>:2212  logger.child({ executionId: context.executionId, agentId: context.agentId })
  REVIEW <module>:2243  logger.child({ executionId: context.executionId, agentId: context.agentId, stepId: step.id })
  REVIEW <module>:2347  logger.child({ executionId: context.executionId, agentId: context.agentId, method: 'buildFinalOutput', })
  ok     <module>:2352  Boolean(outputSchema)
  REVIEW <module>:2357  Array.from(allStepOutputs.keys())
  ok     <module>:2357  allStepOutputs.keys()
  ok     <module>:2396  Object.keys(output)
  ok     <module>:2407  Object.keys(output)
  REVIEW <module>:2459  logger.child({ executionId: context.executionId, agentId: context.agentId })
  REVIEW <module>:2499  logger.child({ executionId, agentId })
  REVIEW <module>:2550  logger.child({ executionId, agentId })
  REVIEW <module>:2597  logger.child({ executionId, agentId })
  ok     <module>:2630  timeSavedHoursPerWeek.toFixed(2)
  REVIEW <module>:2917  logger.child({ executionId })
  REVIEW <module>:2922  log.child({ agentId: agent.id, runMode })
  ok     <module>:3135  Object.keys(result.metadata ?? {})
  ok     <module>:3136  Boolean(result.metadata?.parameter_error_details)
  REVIEW <module>:3351  logger.child({ executionId })
  REVIEW <module>:3369  logger.child({ executionId: context.executionId, agentId: context.agentId, stepId })
  ok     <module>:3377  errors.map(e => e.split(':')[0])
  ok     <module>:3377  e.split(':')
```

### 15.3 Mutation checks (V-2)

The converted file was copied to a scratch location outside the repo first. Each mutated file was built there, copied over the real one, the guard run, and the scratch copy copied back; `cmp` confirmed the restore after every row. No `git stash`, no `git checkout`. Final md5 of the restored file equals the pre-mutation copy.

| # | Mutation | Expected | Result |
|---|---|---|---|
| a | `console.log('x');` at the top of `cancel()` | G-1 red | **G-1 red** |
| b | `// console.log('x')` | green | **green** |
| c | `log.debug({ v: JSON.stringify(context) }, 'x');` in `cancel()` | G-3 red | **G-3 red** (`JSON.stringify`) |
| d | `log.debug({ n: stepDef.name }, 'x');` in `executeSingleStep` | G-3 red | **G-3 red** (step name) |
| e | String decoy `log.debug({}, 'JSON.stringify(x)');` | green | **green** |
| f | `` log.debug({ v: `${JSON.stringify(x)}` }, 'x'); `` | G-3 red | **G-3 red** (`JSON.stringify`) |
| g | Multi-line call, `{ n: step.name }` on its second line | G-3 red | **G-3 red** (step name) |
| h | `repairLogger.warn({ n: agent.agent_name }, 'x');` | G-3 red | **G-3 red** (`agent_name`) |
| i | `{ errors, ... }` in `validateStepOutputAgainstSchema`'s warn | G-3 red | **G-3 red** (bare `errors`) |
| j | `log.debug({ value }, 'x');` in the sub-workflow input loop | G-3 red | **G-3 red** (bare `value`) |
| k | `log.debug({ t: typeof value }, 'x');` | green | **green** |
| l | `console['log']('x');` | G-1 red | **G-1 red** |
| m | The module logger's `service` changed | G-2 red | **G-2 red** |
| n | `responses: result.responses` put back in the `APPROVAL_REJECTED` details | G-5 red | **G-5 red** |
| o | A `sanitizeForLogging` method put back | G-4 red | **G-4 red** |
| p | The whole base file (`5adc6b99`) | red | **G-1, G-2, G-3, G-4 and G-5 red** (G-3 on its scan-count floor: the base has only 62 level-method calls) |
| — | Restore with `cp` | all green, hash equal | **restored after every row; md5 equal** |
| S-D | (SA probe, re-run after DV-9) `log.warn({ data }, 'x');` in `validateStepOutputAgainstSchema` | G-3 red | **G-3 red** (`bare data`); was green before DV-9 |
| S-E | (SA probe, re-run after DV-9) `log.debug({ output }, 'x');` in `buildFinalOutput` | G-3 red | **G-3 red** (`bare output`); was green before DV-9 |
| — | Restore with `cp` after each | `cmp` equal, green | **`cmp` equal after each; md5 `62ed4594…` unchanged; guard 15/15 green** |

The CRLF-equivalence test stayed green in every row.

After DV-9, the guard plus the three source readers (`noCallerControlledDebugPath.guard`, `tierLiteral.forbidden`, `theOwnerReadsTheCause`): **4 suites passed, 45 tests passed** (SA's 43, plus the 2 new self-test cases).

### 15.4 QA Report (QA, 2026-11-30)

**Test mode:** full
**Strategy used:** A and C. Jest source suites, the logging-only checker, `tsc` and hooks lint. A throwaway behaviour test drove the real `WorkflowPilot.execute()` end to end, with the data layer and every collaborator mocked and no network. It ran against both the head and the base.
**Focus:** security (content in logs), behaviour parity, guard strength
**Skipped:** V-5 `npm run build`. The main session runs it with the environment set.
**Input source:** TL brief, plus §7 of this workplan
**Independence:** every number below was measured by QA. The baseline is a `git archive 5adc6b99` extraction in a scratch folder outside the repo. The same commands ran there, and neither the Dev's nor the SA's figures were reused.

#### Results

| # | Check | Result |
|---|---|---|
| 1 | Jest: `npx jest lib/pilot lib/business-os/entitlements/__tests__/tierLiteral.forbidden.test.ts lib/execution/__tests__/theOwnerReadsTheCause.test.ts --ci`, head against the base extraction | **Head:** 38 suites (33 pass, 5 fail) and 565 tests (528 pass, 37 fail). **Base:** 37 suites (32 pass, 5 fail) and 550 tests (513 pass, 37 fail). The same 5 suites fail on both sides, and they are exactly the quarantine list: `ConditionalEvaluator`, `ConditionalEvaluator.contains_any`, `StructuredTransforms`, `StructuredTransforms.wp33`, `StructuredTransforms.wp37`. QA compared the two runs test by test: exactly **15** tests differ, and all 15 are the new guard's tests, all passing. No other test changed status. The readers pass on head: `noCallerControlledDebugPath.guard` (15), `tierLiteral.forbidden` (3), `theOwnerReadsTheCause` (12) |
| 2 | Checker: `npx tsx scripts/check-logging-only-diff.ts --base 5adc6b99 --file lib/pilot/WorkflowPilot.ts` | **Exit 1**, `Logging calls: base 209, head 194`, which matches §5.5 as corrected. The normalised diff has **1 added line and 59 removed lines**. The added line is the C-1 `throw` without `responses`, which is also the only changed line. The removed lines are the C-1 `throw` with `responses`, the C-2 `agent_name` line, 14 `__LOG__();` statements (M1 3, M2 2, M6 1, M3 4, M4 4), the M5 `errors.forEach(err => __LOG__());` statement, and the 42-line `sanitizeForLogging` method. The head `REVIEW` list (37 calls, 23 `REVIEW`) is identical to §15.2 |
| 3 | Behaviour test (below) | **No content in any WorkflowPilot log line at any level, debug and trace included, in all four scenarios.** Outcome parity with the base holds. The one difference is C-1 |
| 4 | Guard mutations (QA's own, below) | 6 of 6 go red as expected. 3 probes show deny-list gaps, all non-blocking (E-1) |
| 5 | Typecheck: `.next/types` deleted, then `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p tsconfig.json` | Took 1 min 34 s. No `JavaScript heap` or `FATAL ERROR` line. **1,834 diagnostics**, the same total as T-1. The semantic pass ran (TS18048 alone has 94). **0 diagnostics** in `lib/pilot/WorkflowPilot.ts` or in the new test, with the whole output grepped |
| 6 | `npm run lint:hooks` | Exit 0 (`--max-warnings 0`) |
| 7 | After everything | The md5 of `WorkflowPilot.ts` (`62ed4594…`) and of the guard (`d4e9d85c…`) equal the pre-QA copies. The guard and the three readers: **4 suites, 45 tests pass**. `git status` matches the start state, with no stray file. `grep -c "console\."` reads 1, the comment (Q-8) |

#### Behaviour test (step 3)

**What was mocked.** A throwaway Jest file, kept outside the repo, ran the real `WorkflowPilot.execute()` with the real `WorkflowParser`, `WorkflowValidator`, `ExecutionContext`, `ConditionalEvaluator` and `OutputValidator`. Everything else was mocked:

- the Supabase client;
- `StateManager`, `StepExecutor`, `ParallelExecutor`, `ErrorRecovery` and `ApprovalTracker`;
- memory, orchestration, audit, events, insights, baseline and anomaly, and token reconciliation (the 5-second timer was made to fire at once).

`@/lib/logger` was replaced by a real Pino logger at level **`trace`**, with the production `redact` list and the default `err` serializer, writing to an in-memory stream. Every `console.*` call was captured with the frame that made it.

**What the inputs carried.** Each scenario planted a `QASECRET` marker in:

- the agent name, the step names and the prompts;
- the typed input value;
- every step's output, the data_schema preview and the sub-workflow input values;
- the `problematicValue`, the resume `decision.reason` and the approval comment;
- the insight titles.

It also planted the owner's hourly rate (987.65) and the cost saved derived from it (6913.55).

**What was compared.** The same file ran against the base extraction, and three things were compared field by field: the return value, any throw, and every recorded call to the state manager, audit, events, approval and insights mocks. Timings and the stack were dropped before the comparison.

| Scenario | Paths exercised | Head: WorkflowPilot lines / content hits | Base: WorkflowPilot `console` lines / content hits | Outcome parity |
|---|---|---|---|---|
| Successful run (production) | action with `output_variable` and a data_schema mismatch (M5); conditional `then` branch; inline sub-workflow with `onError: 'continue'`; approval **approved**; schema output with and without `source`; memory with `debug_mode`; orchestration metrics (M1, M2); insights (M3, M4, pattern and business loops); anomalies; reconciliation discrepancy | 90 Pino, 0 `console` / **0** | 106 / **19** (agent name, the `visualize` plan, step names, the M5 `Value:` preview, sub-workflow input values, the resolved field value, the final output twice, the hourly rate, the cost saved, 3 insight titles) | Identical: `success: true`, the same output, steps and calls |
| Failed step (production) | step returns `success: false` with `parameter_error_details`, then the normal failure path | 16 / **0** | 16 / **3** | Identical: `success: false`, `failedStep`, `failedStepCode`, `failedStepError` |
| Failed step, resume `skip_step` (calibration) | shadow agent forced on; metadata persisted and verified (call 95); `decision.reason` (calls 105 and 106); execution summary collector | 54 / **0** | 61 / **8** (including the metadata JSON with `problematicValue`, and the reason) | Identical |
| Approval **rejected** (production) | `APPROVAL_REJECTED` thrown, main `catch`, `failExecution` | 24 / **0** | 24 / **4** | Identical, **except C-1**: `failExecution` receives `details = { errorCode, approvalId }` on head, and `{ errorCode, approvalId, responses: [ …comment… ] }` on base |

The head's `Execution failed` line serialises `err.details` as `{"errorCode":"APPROVAL_REJECTED","approvalId":"appr-qa-1"}`, so the comment is gone. As SA measured, the base's `console.error` did not print the comment either, because it collapsed the nested `details`. **The guard-gap probe P3 (below) re-adds `responses` through a spread, and the head's Pino `err` line then prints the approver's comment in full.** That confirms C-1 was needed.

The E-class residual (FU-5) was observed as predicted: the error message is logged as `err.message`.

The behaviour test also logged 0 content hits from other modules in these scenarios. That covers only these scenarios, not those modules.

**Not covered by the behaviour test:**

- `resume()` (calls 179-196, including the `?? {}` at call 194);
- `cancel()`;
- the parallel group, loop and scatter-gather branches;
- `executeWithTimeout`.

These are covered by the checker, SA's hand review and the guard only.

#### Mutation checks (QA's own, none in §15.3 or SA's table)

Method: each mutant was built from a scratch copy outside the repo and copied over `WorkflowPilot.ts`, then only the guard was run. The file was then restored with `cp`, and `cmp` was equal after every row.

| # | Mutation | Expected | Result |
|---|---|---|---|
| Q1 | `log.info({ why: decision.reason }, 'x')` in the `skip_step` case | G-3 red | **G-3 red** (`.reason`) |
| Q2 | `log.info({ r: finalApproval?.responses }, 'x')` after "Approval decided" (optional chaining) | G-3 red | **G-3 red** (`responses`) |
| Q3 | `log.debug({ v: inputValues }, 'x')` in `execute` | G-3 red | **G-3 red** (`inputValues`) |
| Q4 | `log.trace({ prompt: userInput }, 'x')` (the `trace` level) | G-3 red | **G-3 red** (`userInput`) |
| Q5 | `logger.fatal({ out: finalOutput }, 'x')` in `cancel` (module logger, `fatal`) | G-3 red | **G-3 red** (`finalOutput`) |
| Q6 | `` const s = `${console.log('x')}`; `` (`console` inside a template interpolation) | G-1 red | **G-1 red** |
| P1 (probe) | `const dbg = log.warn.bind(log); dbg({ data }, 'x');` in `validateStepOutputAgainstSchema` | expose any gap | **green: gap.** The behaviour test caught it (1 hit, the whole step output) |
| P2 (probe) | `log.debug({ n: stepDef['name'] }, 'x')` (bracket access with a string key, which the scaffold blanks) | expose any gap | **green: gap.** The behaviour test caught it (10 hits across 4 scenarios) |
| P3 (probe) | `{ errorCode: 'APPROVAL_REJECTED', approvalId: result.approvalId, ...result }` (spreads `responses` without naming it) | expose any gap | **green: G-5 gap.** The behaviour test caught it: the approver comment appears in the Pino `err` line |

The CRLF-equivalence test stayed green in every row.

#### Issues found

**Bugs**

1. **B-1: the `level` field overwrites Pino's own level** (Severity: **Low**). File: `lib/pilot/WorkflowPilot.ts`, `executeSteps`, `log.debug({ level, stepCount: steps.length }, 'Executing level')` (line 1277).
   - The base printed `Level ${level}` in the message text. The conversion made `level` a field, and Pino then writes two `level` keys in one JSON line. The behaviour test captured: `{"level":20,…,"level":0,"stepCount":1,"msg":"Executing level"}`.
   - JSON parsers and log processors keep the last key. These lines therefore read as levels 0, 1, 2, 3…, which are not Pino levels, and level-based filtering misfiles them.
   - Impact is limited: the line is `debug`, so production (`info`) never prints it. It shows up in dev and local logs.
   - This is the only reserved Pino key used as a field in the file. QA grepped for `level`, `msg`, `time`, `pid` and `hostname`.
   - **Fix:** rename the field, for example `{ stepLevel: level, … }`. The checker normalises log arguments, so its result does not change.
   - **Recommendation:** fix it in this slice, because it is a one-word change. It does not block on its own.

No High or Medium bug was found.

**Performance issues:** none. Removing `JSON.stringify` and `sanitizeForLogging` from the per-run path reduces work, as §5.4 says.

**Edge cases (non-blocking)**

1. **E-1: G-3 and G-5 are deny-lists, and the probes found three more shapes they miss:**
   - a level method taken by `.bind` (P1);
   - bracket access with a string key (P2);
   - a spread into the `APPROVAL_REJECTED` details (P3).

   Possible hardening for a later pass:
   - make G-5 also refuse any `...` inside that details object;
   - add a G-1-style ban on `.(trace|debug|info|warn|error|fatal).bind(` and on destructuring a level method.

   Review remains the real gate, as SA noted.
2. **E-2: pre-existing, out of scope, not caused by this slice.** `executeWorkflowSteps` iterates `executionPlan.phases`, but `WorkflowParser.parse` returns no `phases` (grep: no `phases` in `WorkflowParser.ts` or `types.ts`). As a result, **every inline sub-workflow fails** with `executionPlan.phases is not iterable`. This was observed identically on the base. Suggest a follow-up (FU-7), owned by whoever owns sub-workflows.

#### Final status

- [x] All checks pass. The behaviour test shows no content in any WorkflowPilot log line at any level, and outcome parity with the base apart from the declared C-1.
- [x] **Verdict: PASS.** No High or Medium bug is open. B-1 (Low) is recommended to be fixed in this slice before RM commits: a one-word field rename, after which the guard and the checker need a re-run. V-5 (the build with the environment set) is still owed by the main session.

---

## 16. Commit Info

_RM populates this section._

---

## 17. Change History

| Date | Change | Details |
|---|---|---|
| 2026-11-30 | Workplan created | Inventory of all 209 calls, the level mapping, the child-logger shape, 27 flagged calls with before and after, the no-behaviour-change analysis, the guard test, the verification plan, and Q-1 to Q-8 for SA |
| 2026-11-30 | SA workplan review: APPROVED WITH CONDITIONS | §14: Q-1 to Q-8 ruled; about 60 Appendix A rows spot-checked, including the worst five; C-1 removes approval `responses` from the rejection error's details (Pino would log approver comments in full); C-2 drops `agent_name` from `repairLogger`; C-3 hardens the guard; C-4 corrects the text; C-5 names follow-ups FU-1 to FU-6 |
| 2026-11-30 | User decision: C-1 in this PR | Recorded in the header and after the Q rulings |
| 2026-11-30 | Implemented (slice X-2): Code Complete | C-4 text fixes and C-5 follow-up names (§4.2, §5.3, §5.5, §11, §12, Appendix A rows 28, 116, 197). 209 `console.*` calls converted to 194 Pino calls (debug 114, info 24, warn 22, error 34); M1-M6 merged; `sanitizeForLogging` deleted; C-1 and C-2 applied. New guard G-1 to G-5 with C-3 hardening (§6 "As built"). Implementation notes and DV-1 to DV-8 in §10.1-10.2; V-1 to V-7, the checker's `REVIEW` list and the mutation table in §15.2-15.3 |
| 2026-11-30 | SA code review: APPROVED | §14 "SA Code Review": C-1 to C-5 verified in the code. Checker re-run: exit 1, the expected removed set plus the single C-1 line. All 201 level-method calls read for content. DV-1 verified (3,382 CRLF lines, no stray hunk). DV-2 to DV-7 accepted. SA mutations S-A, S-B, S-C and S-F go red; probes S-D and S-E (bare `data` and `output`) expose a deny-list gap, filed as a non-blocking suggestion. Build failure ruled environmental; V-5 is owed before commit |
| 2026-11-30 | SA finding 1 folded in (DV-9) | G-3 gains bare `data` and bare `output` (keys, `Boolean(...)` and the three `output.metadata` status fields allowed); two self-test cases. S-D and S-E now go red, restored with `cp` and confirmed with `cmp`. Guard 15/15; with the three source readers, 4 suites and 45 tests pass. `WorkflowPilot.ts` untouched |
| 2026-11-30 | QA: PASS (one Low bug) | §15.4. Measured independently against a `5adc6b99` extraction. Jest: head 33/5 suites and 528/37 tests, base 32/5 and 513/37, with the same 5 quarantined suites; the only 15 tests that differ are the new guard's, all passing. Checker: exit 1, 209 → 194, C-1 the only changed line. tsc: 1,834 diagnostics, 0 in the slice, no OOM. Hooks lint clean. An end-to-end behaviour test (success, failed step, resume skip, approval rejected; Pino at `trace`) found 0 content hits on head against 34 on base, and outcome parity apart from C-1. QA mutations Q1-Q6 go red; probes P1-P3 expose deny-list gaps (E-1). B-1 (Low): the `level` field duplicates Pino's `level` key in "Executing level". E-2: inline sub-workflows fail on `executionPlan.phases`; this is pre-existing and out of scope |
| 2026-11-30 | B-1 fixed | Line 1277: field renamed to `stepLevel: level`, so it no longer collides with Pino's `level` key. CRLF kept (3,382 lines). Guard and `noCallerControlledDebugPath` re-run: 2 suites and 30 tests pass. Checker unchanged: exit 1, 209 → 194. E-1 (deny-list hardening for `.bind`, bracket access and spread into the rejection details) and E-2 (inline sub-workflows) recorded as follow-ups FU-7 and FU-8 |
