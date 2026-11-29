# Workplan: PROD-1c F8-1, Remove the Caller-Controlled Debug Path from the Run Routes and the Pilot Engine

> **Last Updated**: 2026-11-29

**Developer:** Dev
**Requirement:** Follow-up F8-1 (with F8-2 and F8-3) of [PROD-1c F-8](/docs/workplans/prod-1c-f8-delete-run-debugger-workplan.md) § 12. PR #704 (F-8) is **merged** (`f2e165fe`). The approved scope is the TL brief of 2026-11-28, quoted in section 1. No GitHub issue was filed for F8-1: it is being fixed directly, so there is none to link
**Branch:** `fix/run-agent-debugmode` (created by RM from `origin/main`; now at `f2e165fe`; confirmed by Dev with `git branch --show-current`)
**Baseline read:** planned on `26ba52f4`, implemented on `f2e165fe`. SA re-checked every file:line in sections 2 to 7 on `f2e165fe` (#704 touches none of this slice's files), so the references below hold for both
**Date:** 2026-11-28
**Status:** Committed (`619798a8`), PR #711 open against `main`, not merged (merge needs Barak's separate OK). SA approved the workplan with changes RC-1 to RC-8, all applied (see "Implementation Notes (Dev)")

## Overview

`POST /api/run-agent` and `POST /api/run-agent-sandbox` take `debugMode` and `debugRunId` straight from the request body, with no Zod schema, and hand them to `WorkflowPilot.execute()`. With `debugMode: true` the engine creates or reuses an in-memory session under the caller's id, and before every step it waits a hardcoded 5 seconds (`lib/pilot/WorkflowPilot.ts:1412-1414`), so any signed-in user can add 5 s of serverless time to each step of their run. Since F-8 removes the debugger UI, nothing legitimate sends these fields. This slice removes the path end to end: both routes get a Zod schema that does not carry the fields, the engine loses its debug hooks, `context.scope.debugRunId` and the `debugRunId` result field go, and `lib/debug/DebugSessionManager.ts` is deleted. It also removes the two `console.log` lines that fire on every normal run (`:218`) and every normal step (`:1421`).

---

## Table of Contents

1. [Approved scope](#1-approved-scope)
2. [Analysis summary](#2-analysis-summary)
3. [V6 Work Protocol record](#3-v6-work-protocol-record)
4. [Route validation design](#4-route-validation-design)
5. [The `execute()` signature: every caller](#5-the-execute-signature-every-caller)
6. [Files to create / modify / delete](#6-files-to-create--modify--delete)
7. [Tests and guards](#7-tests-and-guards)
8. [Documentation](#8-documentation)
9. [`console.*` in touched files](#9-console-in-touched-files)
10. [Verification plan](#10-verification-plan)
11. [Sequencing, risks, rollback](#11-sequencing-risks-rollback)
12. [Observed, out of scope](#12-observed-out-of-scope)
13. [Task list](#13-task-list)
14. [Decisions for SA](#14-decisions-for-sa)
15. [Open questions for the user](#15-open-questions-for-the-user)
16. [SA Review Notes](#sa-review-notes)
17. [Implementation Notes (Dev)](#implementation-notes-dev)
18. [QA Testing Report](#qa-testing-report)
19. [Commit Info](#commit-info)
20. [Change History](#change-history)

---

## 1. Approved scope

From the TL brief (2026-11-28). The user asked for the whole issue to be fixed. Any narrowing is raised in section 15, not done silently.

1. `/api/run-agent` and `/api/run-agent-sandbox` stop accepting `debugMode` / `debugRunId` (reject or strip, decided with Zod, CLAUDE.md rule 2) and stop returning `debugRunId`.
2. `WorkflowPilot` loses the per-step pause, the caller-chosen session, the event emits and the cleanup by id.
3. The two unconditional `console.log` lines go (CLAUDE.md rule 3). The rest of `WorkflowPilot.ts` is flagged, and converting it is a question for the user.
4. The debug hooks leave `WorkflowPilot`, `lib/debug/DebugSessionManager.ts` is deleted once nothing imports it, and `context.scope.debugRunId` goes (`lib/pilot/types.ts`, `ExecutionContext.ts`, the sub-workflow comment).

---

## 2. Analysis summary

| # | Fact | Where |
|---|---|---|
| A-1 | `run-agent` has **no Zod schema**. The body is a typed cast (`const body: RunAgentRequest = await req.json()`), read **before** auth | `app/api/run-agent/route.ts:35-46`, `:93-106` |
| A-2 | `run-agent` passes the body values to the engine as positions 7 and 8, logs `debugRunId` when on, and returns `debugRunId` | `:269-271`, `:304-305`, `:745` |
| A-3 | `run-agent-sandbox` has **no Zod schema** either (typed cast plus two hand-written checks). It is development-only (`NODE_ENV !== 'development'` returns 404) and authenticated | `app/api/run-agent-sandbox/route.ts:18-36`, `:44-49`, `:61-73`, `:88-102` |
| A-4 | The sandbox passes the values on, logs `debugMode` as a logger field, and returns `debugRunId` | `:83`, `:149-158`, `:193` |
| A-5 | With `debugMode`, the engine uses the caller's id or a new UUID, and **reuses** an existing session under that id | `lib/pilot/WorkflowPilot.ts:201-216` |
| A-6 | Per step, it emits `step_start` (including the full `stepDef` config), **waits 5 s** (`setTimeout(resolve, 5000)`), then calls `checkPause` | `:1396-1422` |
| A-7 | **Correction to the brief:** the 5 s wait is in `WorkflowPilot.ts:1412-1414`, not in `DebugSessionManager`. `DebugSessionManager.checkPause` is an empty placeholder that returns at once | `lib/debug/DebugSessionManager.ts:52-58` |
| A-8 | Events (step outputs, plugin and action names) are pushed into a module-level `Map` that is unbounded per session. After F-8 nothing reads it | `WorkflowPilot.ts:1768-1780`, `:1798-1810`, `:1931-1944`; `DebugSessionManager.ts:12`, `:45-50` |
| A-9 | Cleanup deletes the session **by id**, on success and on failure, so a run that chose another run's id deletes that run's session | `WorkflowPilot.ts:931-934`, `:1082-1085` |
| A-10 | Unconditional per-run log `Debug mode is NOT enabled` and per-step log `debugRunId is NOT set` | `:218`, `:1421` |
| A-11 | `debugRunId` lives on the per-execution scope, its factory, the result type, a comment in `ExecutionContext`, and the sub-workflow scope comment | `lib/pilot/types.ts:68`, `:93`, `:1007`; `lib/pilot/ExecutionContext.ts:140`; `WorkflowPilot.ts:545`, `:1021`, `:2164` |
| A-12 | `DebugSessionManager` is imported by `WorkflowPilot.ts:56` and by the two debug routes that PR #704 deletes; `lib/security/__tests__/testSurfaceRoutes.test.ts:58` mocks it (also removed by #704). Nothing else (grep of `.ts/.tsx/.js/.mjs`, excluding `node_modules`, `.next`, `archive`) | see section 11 for the ordering this forces |
| A-13 | `pilot.resume()` (used by `app/api/calibrate/resume/route.ts:259`) never reads debug state; the scope it gets has `debugRunId: null` | `WorkflowPilot.ts:3006` |
| A-14 | The only client that ever sent the fields is `app/test-plugins-v2/page.tsx:2490-2491`, `:2632-2633`, which #704 removes. No other caller sends them, and no component other than that page and `hooks/useDebugStream.ts` (also deleted by #704) reads `debugRunId` from a response | grep |

Phase being fixed (CLAUDE.md rule 8, `v6-pipeline` skill): **Runtime orchestration (`lib/pilot/WorkflowPilot.ts`) and the HTTP boundary in front of it.** Not IntentContract, binding, IR conversion or compilation. The root cause is the boundary accepting an unvalidated engine switch, so the fix is at the boundary (Zod) and in the engine hook that obeys it. No plugin-specific logic is involved.

---

## 3. V6 Work Protocol record

Done before writing this plan, per `.claude/skills/v6-pipeline/SKILL.md` § 4:

| Step | Result |
|---|---|
| Read `docs/v6/V6_DOCS_INDEX.md` Tier 1 order | Done. This slice is runtime cleanup, not a pipeline weak point |
| Read `V6_DESIGN_PRINCIPLES.md` (12 principles, anti-patterns A to J) | Done. No anti-pattern applies. Principle 11 ("defense in depth must not hide failures") is respected: nothing here swallows an error |
| Check `V6_OPEN_ITEMS.md` | No open item covers the debug path, so there is nothing to remove there |
| Check `V6_WORKFLOW_DATA_SCHEMA_WORKPLAN_EXECUTION_WEAK_POINTS.md` | AUDIT-1 (Change History, 2026-05-10) lists `lib/debug/DebugSessionManager.ts` as an `eb22311` victim with a "static-vs-instance API mismatch with WorkflowPilot — separate issue, deferred". This slice closes it by deleting the file |
| Section 5 runtime invariants (WP-10, WP-13, WP-29..31) | Untouched: the slice removes code only inside `if (debugRunId)` blocks and the debug setup |
| After the fix | Add a Change History row to WEAK_POINTS that closes the AUDIT-1 deferred item; fix the `debugMode` example in `V6_EXECUTION_GUIDE.md:677-686` (task T-11) |

---

## 4. Route validation design

### 4.1 Reject or strip

| Option | Behaviour for `{ debugMode: true }` | Cost |
|---|---|---|
| **Strip (recommended)** | Zod `z.object` (default mode) drops unknown keys. The run proceeds normally and the field has no effect | None for callers. `AgentRunForm.tsx:34-38` already sends an undeclared `user_prompt`, which a strict schema would refuse |
| Reject with `.strict()` | 400 for **any** undeclared key | Breaks `components/dashboard/AgentRunForm.tsx` (sends `user_prompt`) |
| Reject only these two keys | A bespoke refine that 400s when either key is present | A new pattern (CLAUDE.md rule 7) for fields that nothing legitimate sends after #704; a stale pre-#704 tab of `/test-plugins-v2` would get a 400 instead of a normal run |

Recommendation: **strip.** It makes the fields inert, which is the security goal, and changes nothing for any real caller.

### 4.2 The `run-agent` schema

New file `lib/validation/run-agent-schema.ts` (CLAUDE.md: Zod schemas in `lib/validation/`, `-schema.ts` suffix). A route file may only export Next route fields, so the schema cannot live in `route.ts` if a test is to import it.

Types are kept as loose as today's runtime use, so no caller that works today gets a new 400. Every body shape in the repo was checked:

| Field | Schema | Why that loose |
|---|---|---|
| `agent_id` | `z.string().min(1)` | The only required field. Today a missing id fails later at the repository; it now fails as 400 (D-2) |
| `input_variables` | `z.record(z.unknown()).optional()` | `useAgentSandbox.ts:978` can send `undefined`, which `JSON.stringify` drops, so no key arrives; the route keeps its `= {}` default. **As built:** `.optional()`, not nullable (SA's optional suggestion): no in-repo sender sends `null`, and refusing it stops a `null` reaching `Object.keys(input_variables)` in the queue path |
| `override_user_prompt` | `z.string().optional()` | **As built:** `.optional()`; no sender sends `null` |
| `execution_id` | `z.string().optional()` | Not `.uuid()`: the frontend generates it and the route does not check it today |
| `use_queue`, `use_agentkit` | `z.boolean().optional()` | |
| `execution_type` | `z.string().optional()` | Values seen: `manual`, `run`, `test` |
| `user_id` | `z.string().nullish()` | `lib/hooks/useAgentExecution.ts:158` sends `null`. See OF-1 |
| `session_id` | `z.string().optional()` | |

Route changes: read the body **after** auth (as in the `new-api-route` skill), `req.json()` inside a try so malformed JSON is a 400 instead of a 500, `safeParse`, and on failure `{ success: false, error: 'Invalid request', details: dev-only }` with status 400. The destructured names stay the same, in particular `user_id: provided_user_id`, because `lib/repositories/__tests__/userSubscriptionsWriteLockdown.qa.test.ts:181-188` scans for them. Remove `debugMode`/`debugRunId` from the interface (the interface is deleted; the destructuring reads `parsed.data`), the `if (debugMode)` log (`:269-271`), the two arguments (`:304-305`, replaced per section 5), and the response key (`:745`).

**Logging on the 400 path (RC-5).** Before parsing there is no session id to correlate on, so the route builds `parseLogger` with a generated `correlationId` (plus `method` and `userId`). A body that is not JSON logs at `warn` with `{ issues: [{ code: 'invalid_json', path: [] }] }`; a schema failure logs at `warn` with `{ issues }` reduced to `code` and `path` (an issue's message can quote the refused value). No body value is logged. The raw Zod issues go only into the development-guarded `details`. After a good parse the route builds its request logger exactly as before, with `correlationId = provided_session_id || uuidv4()`, `agentId` and `executionType`, so SSE correlation does not change.

### 4.3 The `run-agent-sandbox` schema

In the same file, `RunAgentSandboxRequestSchema`: `agent_name` (must be non-blank when trimmed, stored as sent, which is what the hand-written check did), `pilot_steps` (`z.array(z.unknown()).min(1)`, then cast to `WorkflowStep[]` with a comment: the DSL shape is validated by the engine, and duplicating it here would drift), `plugins_required` (`z.array(z.string())`, default `[]`), `system_prompt`, `user_prompt` (default `''`), `input_schema`, `output_schema` (`z.array(z.unknown()).optional()`), `input_variables` (record, default `{}`). It replaces the hand-written checks at `:88-102`. The order stays: development guard, auth, then parse. Remove `debugMode` from the logger child (`:83`), the two arguments (`:156-157`), and the response key (`:193`).

**RC-8:** the `input_schema` / `output_schema` casts to `InputSchema[]` / `OutputSchema[]` sit with the `pilot_steps` cast under one rule-6 comment: the engine owns those shapes and validates them, and Zod checks only that each is an array. **RC-5:** the sandbox uses one generated `correlationId` for the whole request (it has no session id); the parse failure is logged the same way as in 4.2, and the request logger is a child of the parse logger with `agentName` and `stepCount` added after a good parse.

### 4.4 Response shape

For every legitimate caller the wire format does not change: `debugRunId` was `undefined` whenever debug was off, and `NextResponse.json` drops `undefined` keys. `WorkflowExecutionResult.debugRunId` (`types.ts:1006-1007`) is removed.

---

## 5. The `execute()` signature: every caller

Signature (`WorkflowPilot.ts:177-194`): `execute(agent, userId, userInput, inputValues, sessionId?, stepEmitter?, debugMode?, providedDebugRunId?, providedExecutionId?, runMode?, calibrationRound?, calibrationOwnerEmail?)`, positions 1 to 12.

Found by grepping every file that names `WorkflowPilot` for `.execute(`. `pilot.resume()` is not a caller.

| # | Caller | Args | 7 debugMode | 8 debugRunId | 9 execId | 10 runMode | 11 round | 12 email | If 7 and 8 were removed and this call were **not** updated (option B) |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `app/api/run-agent/route.ts:297` | 10 | body `debugMode` | body `debugRunId` | `execution_id` | `'calibration'`/`'production'` | | | `boolean` into `string`: tsc error. Edited in this slice anyway |
| 2 | `app/api/run-agent-sandbox/route.ts:149` | 8 | body `debugMode` | body `debugRunId` | | | | | tsc error. Edited in this slice anyway |
| 3 | `app/api/sentinel/webhook/[agentId]/route.ts:359` | 5 | | | | | | | Unaffected |
| 4 | `app/api/v2/calibrate/batch/route.ts:1875` | 12 | `false` | `undefined` | `undefined` | `'batch_calibration'` | `++calibrationRound` | `user.email` | tsc error (arity and `boolean` into `string`). At runtime, `runMode` would be lost and the round would land in the owner-email slot |
| 5 | `app/api/v6/execute-test/route.ts:150` | 7 | `false` | | | | | | tsc error; at runtime `false` would land in `providedExecutionId` |
| 6 | `lib/execution/scheduledAgentRunner.ts:692` (the **production scheduler**) | 10 | `undefined` | `undefined` | `undefined` | `'production'` | | | **Silent.** `'production'` lands in `calibrationOwnerEmail` (a `string`, so tsc accepts it) and `runMode` becomes `undefined`: strict variable resolution turns off (`WorkflowPilot.ts:513`). The Jest pin `theSchedulerRunsEachTickOnce.test.ts:815` checks `calls[0][9]` and would **still pass** |
| 7 | `lib/pilot/shadow/DryRunValidator.ts:79` | 12 | `false` | `undefined` | `undefined` | `'batch_calibration'` | `calibrationRound` | `calibrationOwnerEmail` | Same as #4 |
| 8 | `scripts/debug-receptionist.ts:197` | 11 | `undefined` | `undefined` | `undefined` | `undefined` | `'production'` | | **Already shifted today:** one `undefined` too many, so `runMode` is `undefined` and `'production'` is in the round slot. tsc already reports it (`:222`, TS2345) |
| 9 | `scripts/debug-refund-agent.ts:148` | 11 | as #8 | | | | | | **Already shifted today** (tsc `:171`, TS2345) |
| 10 | `scripts/run-receptionist-live.ts:93` | 10 | `undefined` | `undefined` | `undefined` | `'production'` | | | **Silent**, as #6 |
| 11 | `scripts/test-agent-execution-direct.ts:119` | 10 | `true` | `undefined` | `undefined` | `'calibration'` | | | tsc error |
| 12 | `scripts/test-live-agent-execution.ts:478` | 10 | `false` | `undefined` | `undefined` | `'production'` | | | tsc error |
| 13 | `scripts/test-workflowpilot-execution.ts:164` | 10 | `false` | `undefined` | `undefined` | `'production'` | | | tsc error |
| 14 | `scripts/test-workflow-with-missing-from.ts:448` | 1 | | | | | | | Already broken (wrong constructor, TS2554); not touched |
| 15 | `docs/v6/V6_EXECUTION_GUIDE.md:677-686` (doc example) | 7 | `true` | | | | | | Doc only, T-11 |

tsc is not a build gate here (`next.config.js` ignores type errors), so "tsc error" means "caught only if someone runs tsc".

### 5.1 Options

| Option | What | Silent-shift risk | Churn |
|---|---|---|---|
| **A (recommended)** | Keep positions 7 and 8 as ignored, `@deprecated` placeholders (`_removedDebugMode?: boolean`, `_removedDebugRunId?: string`), read nowhere. JSDoc says why they stay | **None.** No position moves | Callers #1 and #2 pass `undefined` instead of body values. The `false`/`undefined` literals in #4, #5, #7, #11-#13 stay valid and harmless; they are not edited |
| B | Delete both parameters and update every caller | **High.** #6 and #10 shift silently if missed or mis-counted, and the existing Jest pin would not notice | 12 call sites, 1 test pin, 1 doc |
| C | Delete both and move positions 7+ into one options object `{ executionId?, runMode?, calibrationRound?, calibrationOwnerEmail? }` | Low after the change, since named fields end the class of bug (#8 and #9 show it has already happened). Any caller that is not updated becomes an arity error in tsc, but at runtime it would still lose `runMode`, and tsc does not gate the build | 12 call sites, 1 test pin, 1 doc, plus a source guard that no `WorkflowPilot` `.execute(` call has more than 7 arguments |

**Recommendation: A for F8-1.** It removes the behaviour completely with no change to the meaning of any other argument, and keeps a security fix small and reviewable. C is the right end state for the signature and is proposed as its own slice (Q-2). It is a public engine API change across the scheduler, calibration and the dry-run validator, and should not ride on a security fix.

Also proposed in this slice (D-3): fix the existing shift in #8 and #9 by removing the extra `undefined` (one line each). These are local scripts, but they run against live accounts, and today they run with `runMode` undefined.

---

## 6. Files to create / modify / delete

| File | Action | Reason |
|---|---|---|
| `lib/validation/run-agent-schema.ts` | create | Both Zod schemas (section 4) |
| `app/api/run-agent/route.ts` | modify | Auth before body; Zod; drop debug fields, log and response key; pass `undefined` in positions 7 and 8 |
| `app/api/run-agent-sandbox/route.ts` | modify | Zod in place of the hand-written checks; drop debug fields, logger field and response key; call with 6 args |
| `lib/pilot/WorkflowPilot.ts` | modify | Remove the import (`:56`), the setup block (`:200-219`), `context.scope.debugRunId` (`:545`), both cleanups (`:930-934`, `:1081-1085`), the result field (`:1020-1021`), the step-start block (`:1396-1422`), three emits (`:1767-1781`, `:1797-1811`, `:1930-1944`); rename params 7 and 8 to placeholders and fix the JSDoc (`:160-176`); update the comments at `:221-225` and `:2164` |
| `lib/pilot/types.ts` | modify | Remove `debugRunId` from `ExecutionScope` (`:68`), its factory (`:93`), and `WorkflowExecutionResult` (`:1006-1007`) |
| `lib/pilot/ExecutionContext.ts` | modify | Comment only (`:140`) |
| `lib/debug/DebugSessionManager.ts` | **delete** | No importer once `WorkflowPilot` stops and #704 is merged (section 11). `lib/debug/` becomes empty and disappears |
| `lib/pilot/__tests__/ExecutionContext.test.ts` | modify | Section 7 |
| `scripts/debug-receptionist.ts`, `scripts/debug-refund-agent.ts` | modify (D-3) | Remove one `undefined` each so `'production'` reaches `runMode` |
| New tests | create | Section 7 |
| Docs | modify | Section 8 |

Not touched: the sentinel webhook, calibrate/batch, execute-test, `DryRunValidator`, the scheduler and the other scripts (option A keeps them valid).

---

## 7. Tests and guards

Grep of `__tests__/`, `tests/` and `scripts/test-dsl-execution-simulator/` for `debugMode`, `debugRunId`, `DebugSessionManager` and the `execute(` positions:

| File | Reference | Change |
|---|---|---|
| `lib/pilot/__tests__/ExecutionContext.test.ts` | `:311` Sc1 asserts `scope.debugRunId` is `null` | Replace with `expect(ctx.scope).not.toHaveProperty('debugRunId')` |
| same | `:382` Sc3, `:398-400` Sc4, `:419-423` Sc5 use `debugRunId` as the mutable probe of scope sharing and isolation | Use `memoryLoadFailed` (`{ reason: 'error', message: … }`) as the probe; the assertions stay the same |
| `lib/execution/__tests__/theSchedulerRunsEachTickOnce.test.ts:815` | pins `execute.mock.calls[0][9] === 'production'` | **Unchanged under option A.** (Under B or C it would need changing, and as written it cannot detect a missed scheduler edit) |
| `lib/security/__tests__/testSurfaceRoutes.test.ts:58-76` | `jest.mock('@/lib/debug/DebugSessionManager')` | Removed by #704, which is merged (`f2e165fe`). Nothing to do |
| `app/api/v6/execute-test/__tests__/auth.test.ts` | reads `calls[0][0]` and `[1]` only | Unaffected |
| `app/api/sentinel/webhook/[agentId]/__tests__/route.test.ts` | passes args through | Unaffected |
| `lib/repositories/__tests__/userSubscriptionsWriteLockdown.qa.test.ts:181-188`, `userSubscriptionsWriteLockdownMigration.test.ts:200-205`, `paymentTablesWriteLockdownMigration.test.ts:400-410` | scan `run-agent/route.ts` source for `creditService.x(user.id …)`, `provided_user_id`, `new CreditService(supabaseServer)` | Must still pass: keep those names and lines as they are |
| `scripts/test-dsl-execution-simulator/`, `tests/` | no references | None |

New:

| File | Covers |
|---|---|
| `lib/validation/__tests__/run-agent-schema.test.ts` | Every in-repo `/api/run-agent` body shape parses (agent list, agent page, run page, `AgentList`, `AgentRunForm` with its extra `user_prompt`, `useAgentSandbox`, `PilotTestButton`, `agentRunner`, `useAgentExecution` with `user_id: null`, the tester); `debugMode`/`debugRunId` are **absent** from the parsed output; missing `agent_id` and wrong types fail. Same for the sandbox schema |
| `app/api/run-agent-sandbox/__tests__/route.test.ts` | With `NODE_ENV=development` and mocked `supabaseServerAuth`, `@/lib/pilot` and `PluginTokenService`: a body with `debugMode: true, debugRunId: 'x'` runs; `execute` receives `undefined` in positions 7 and 8 and exactly 6 arguments; the response has no `debugRunId` key. Also 401 without a session, 400 on invalid input, 404 outside development |
| `lib/pilot/__tests__/noCallerControlledDebugPath.guard.test.ts` | Source guard. **G-1** `WorkflowPilot.ts`, `types.ts` and `ExecutionContext.ts` name no `DebugSessionManager` and no `debugRunId` (comment-stripped), and `WorkflowPilot.ts` has no `setTimeout(resolve, 5000)`, neither log string from A-10, and no `[DEBUG]`. **G-2** `lib/debug/DebugSessionManager.ts` does not exist. **G-3** neither route names `debugMode`/`debugRunId` (comment-stripped), each calls its schema's `.safeParse(`, and each `pilot.execute(` call has nothing but `undefined` (or nothing) in positions 7 and 8. **G-4 (RC-2)** `execute()` has exactly 12 parameters; 7 and 8 are `_removedDebugMode` / `_removedDebugRunId`; 9 to 12 are `providedExecutionId`, `runMode`, `calibrationRound`, `calibrationOwnerEmail`; each placeholder appears exactly once in the comment-stripped file and not in the method body. **Mechanics (RC-3):** CRLF normalised first; `stripComments`, `blankStringLiterals`, `matchParen` and `extractBracedBody` from `tests/helpers/source-scan.ts`; only the top-level comma split is local |
| `app/api/run-agent/__tests__/route.test.ts` (**RC-4**) | No session plus a body that is not JSON: 401 (proves the body is read after auth). Session plus not-JSON: 400, `success: false`. Missing `agent_id`: 400. `use_queue: 'yes'`: 400. No `details` key when `NODE_ENV` is `production`; `details` present in `development`. On every one of these, no repository, `CreditService`, `WorkflowPilot`, queue, AgentKit, PDF or intensity code runs (all mocked as recorders). All seams mocked at module level, no network |

**Deviation from the `new-api-route` checklist, recorded per SA D-4:** the `/api/run-agent` happy path (debug fields stripped before `execute`) is covered by the schema test, guard G-3 and QA's local run V-6, not by the route test. Reaching `execute` through this route needs about 15 mocks.

**Mutation check of the guard (done by Dev):** (1) deleting the two placeholder parameters: 4 tests fail; (2) reading `_removedDebugMode` in the method body: 1 fails; (3) passing a body value in position 7 of the run-agent call: 1 fails. All three files restored byte-for-byte (`cmp`) and the guard re-run green.

---

## 8. Documentation

| Doc | Change |
|---|---|
| `docs/v6/V6_EXECUTION_GUIDE.md:672-693` | Remove the "debug mode" example and its feature list (it describes breakpoints that never existed) |
| `docs/v6/V6_WORKFLOW_DATA_SCHEMA_WORKPLAN_EXECUTION_WEAK_POINTS.md` | Change History row (newest first): AUDIT-1's deferred `DebugSessionManager` item closed by deletion, F8-1 |
| `docs/V2_TEST_PAGE_SCOPE.md` | Checked on `f2e165fe`: #704 already removed the run-agent row's debug mention; the one remaining hit (`:1101`) is a history line saying the tester no longer sends the fields. No change |
| `docs/AGENT_SANDBOX_DEBUGGER.md` | **RC-7 (D-5 as changed):** stays in place. A dated note under "Not Yet Implemented (Future)" and under "Phase 1: Backend Integration" says the `DebugSessionManager` backend and debug routes were built, then removed in F-8 and F8-1, and that those steps are withdrawn |
| [PROD-1c F-8 workplan](/docs/workplans/prod-1c-f8-delete-run-debugger-workplan.md) § 12 | Note at the top of section 12 that F8-1 to F8-3 are taken by this slice, plus a Change History row |

---

## 9. `console.*` in touched files

Per CLAUDE.md § Logging, "Non-compliant files you touch":

| File | `console.*` calls | This slice |
|---|---|---|
| `lib/pilot/WorkflowPilot.ts` (3,451 lines) | **222** | Removes 12, all in the deleted debug blocks (`:203`, `:207`, `:213`, `:215`, `:218`, `:933`, `:1084`, `:1400`, `:1413`, `:1417`, `:1419`, `:1421`). **210 remain**, including per-step ones such as `:1392` (`→ Executing:`). Converting the rest is Q-1 |
| `app/api/run-agent/route.ts`, `app/api/run-agent-sandbox/route.ts`, `lib/pilot/types.ts`, `lib/pilot/ExecutionContext.ts`, the test file | 0 | Compliant |
| `scripts/debug-receptionist.ts`, `scripts/debug-refund-agent.ts` | 2 each | CLI scripts outside `lib/`, `app/` and `components/`, so not covered by the rule. Left as they are |

So after this slice a normal run no longer prints the two **debug** lines, but it **still** prints other per-step `console.log` lines until the follow-up below is done.

**User decision (Q-1, Barak, 2026-11-28, verbatim from the question dialog): "Next slice (Recommended)".** The remaining 210 `console.*` calls in `lib/pilot/WorkflowPilot.ts` are converted in their own PR right after this one. This is the user's explicit "follow-up" answer under CLAUDE.md § Logging (flag, propose, convert unless the user says otherwise), so SA code review should not count `WorkflowPilot.ts` as a Fix Required for the remaining calls. After this slice the file has **210** (measured).

---

## 10. Verification plan

| # | Check | Done when |
|---|---|---|
| V-1 | **Typecheck baseline**, on the rebased branch before any edit: `rm -rf .next/types`, then `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p tsconfig.json > before.txt` | The run finished: it ends with diagnostics and no V8 / heap stack trace. Record the total and the lines for touched files |
| V-2 | Same command after the change, `> after.txt`; diff lines filtered to the touched files in section 6 | No new error in a touched file. Expected to disappear: `scripts/debug-receptionist.ts:222` and `scripts/debug-refund-agent.ts:171` (D-3). Again, check it did not OOM |
| V-3 | `npm run build` | Succeeds |
| V-4 | Jest: `npx jest lib/pilot/__tests__ lib/validation/__tests__ app/api/run-agent app/api/run-agent-sandbox lib/execution/__tests__ app/api/sentinel app/api/v6/execute-test lib/security/__tests__ lib/__tests__/envConfigHardening.guard.test.ts lib/repositories/__tests__ --ci` | All pass, or any failure is shown to also fail on clean `main` |
| V-5 | `npm run typecheck:bos-llm` (the required CI type job) | Passes |
| V-6 | **Behavioural, QA, local dev server** (no user click-through): (a) run one existing harmless agent through `/api/run-agent`; the server log contains neither `Debug mode is NOT enabled` nor `debugRunId is NOT set`; (b) send the same request with `"debugMode": true, "debugRunId": "<another run's id>"`; total time is not about 5 s × steps longer than (a), the response has no `debugRunId`, the log has no `[DEBUG]` lines; (c) post the sandbox with `debugMode: true`: same result | Recorded in the QA report with timings |
| V-7 | Grep: no `debugMode`, `debugRunId` or `DebugSessionManager` left in `app/`, `lib/`, `components/`, `hooks/`, except the two `_removed…` placeholders and the in-house `false`/`undefined` literals listed in section 5 | Recorded |
| V-8 | **V6 regression (RC-6, `v6-pipeline` skill § 9.3), QA:** `npx tsx --import ./scripts/env-preload.ts tests/v6-regression/run-regression.ts` | Phase A and Phase D green. If it cannot run in QA's environment, the QA report says why, rather than skipping it silently. V-6 counts as the § 9.4 smoke run |
| V-9 | `npm run lint:hooks` | Clean |

---

## 11. Sequencing, risks, rollback

- **Dependency on #704: met.** #704 is merged (`f2e165fe`), which removed the two debug routes and the test mock that imported `DebugSessionManager`. The only importer left was `WorkflowPilot.ts`, so the module is deleted in this slice. The D-6 fallback is dropped (SA ruling D-6).
- **Risk: a caller depends on `debugRunId` in a response.** None found (A-14). Low.
- **Risk: the new schema refuses a body that works today.** Mitigated by loose types and a test of every in-repo body shape. The one intended change: a missing `agent_id` becomes a 400 (D-2).
- **Risk: the engine edit drops code outside the debug blocks.** `WorkflowPilot.ts` is large, and the edits are deletions of whole `if (debugRunId)` blocks. Review the diff by hunk; Jest `lib/pilot/__tests__` plus V-6 confirm that runs still complete.
- **Rollback:** a single revert. There is no migration, flag or data change.

---

## 12. Observed, out of scope

| # | Observation | Proposed owner |
|---|---|---|
| OF-1 | **`/api/run-agent` queue path uses a body-supplied `user_id`.** `const executionUserId = provided_user_id \|\| user.id` (`app/api/run-agent/route.ts:821`) becomes the `user_id` of the new execution row (`:849`) and the queue job's user (`:875`). The agent itself is looked up as the session user (`:179`), so this records and queues a run of your own agent under any user id you name. The same IDOR class as the identity sweep. The queue publisher is believed dead, which limits reach but does not fix it | TL: Q-3 |
| OF-2 | `components/dashboard/AgentRunForm.tsx:37` sends `user_prompt`, which the route has never read (it reads `override_user_prompt`), so that form's prompt is silently ignored today. The schema keeps ignoring it, so no behaviour changes | TL, low |
| OF-3 | `scripts/test-workflow-with-missing-from.ts` is wholly stale (wrong constructor, `execute({})`, 15+ tsc errors) | TL: archive or delete |
| OF-4 | `app/api/run-agent/route.ts` returns raw `details: runningError.message` without the development guard (e.g. `:829`) | TL, with OF-1 |

---

## 13. Task list

| # | Task | Status |
|---|---|---|
| T-0 | SA reviews this workplan (APPROVED WITH CHANGES, RC-1 to RC-8); #704 merged (`f2e165fe`); branch at `f2e165fe` | ✅ |
| T-1 | V-1 typecheck baseline | ✅ |
| T-2 | `lib/validation/run-agent-schema.ts` plus its test | ✅ |
| T-3 | `app/api/run-agent/route.ts` (section 4.2, RC-5) plus its route test (RC-4) | ✅ |
| T-4 | `app/api/run-agent-sandbox/route.ts` (section 4.3, RC-5, RC-8) plus its route test | ✅ |
| T-5 | `WorkflowPilot.ts`: remove the debug blocks, placeholders for 7 and 8 (option A), JSDoc (RC-2 wording) and comments | ✅ |
| T-6 | `types.ts`, `ExecutionContext.ts` | ✅ |
| T-7 | Delete `lib/debug/DebugSessionManager.ts` (after the V-7 grep) | ✅ |
| T-8 | `ExecutionContext.test.ts` probe change | ✅ |
| T-9 | Source guard `noCallerControlledDebugPath.guard.test.ts` (RC-2, RC-3), mutation-checked | ✅ |
| T-10 | D-3: fix the argument shift in the two debug scripts | ✅ |
| T-11 | Docs (section 8, RC-7) | ✅ |
| T-12 | V-2, V-4 (targeted), V-7, V-9 by Dev. V-3 (`npm run build`) and V-5 left to the main session / QA, see Implementation Notes | 🟡 |
| T-13 | Hand to SA (code review), then QA (V-6, V-8) | ⬜ |

---

## 14. Decisions for SA

| # | Decision | Dev recommendation |
|---|---|---|
| D-1 | Strip or reject `debugMode`/`debugRunId` | Strip (4.1) |
| D-2 | `agent_id` required in Zod (missing becomes a 400 instead of a later failure) | Yes |
| D-3 | Fix the existing shift in `scripts/debug-receptionist.ts` and `scripts/debug-refund-agent.ts` in this slice | Yes, one line each |
| D-4 | Is the schema test, the source guard and QA's V-6 enough, or is a full `/api/run-agent` route test required? | Enough for this slice |
| D-5 | Archive `docs/AGENT_SANDBOX_DEBUGGER.md` | Yes |
| D-6 | If #704 slips: ship without the file deletion, then delete in a follow-up | Wait for #704 instead |
| D-7 | **`execute()` signature: option A (placeholders) now, C (options object) as a separate slice** | A (section 5.1) |

SA rulings (see SA Review Notes): D-1, D-2, D-3, D-7 approved; D-4 changed (RC-4: add the run-agent 401/400 route test); D-5 changed (RC-7: keep the doc, add a dated note); D-6 resolved (delete in this slice).

---

## 15. Open questions for the user

| # | Question | Dev recommendation |
|---|---|---|
| Q-1 | `lib/pilot/WorkflowPilot.ts` has 222 `console.*` calls; this slice removes the 12 debug ones. Convert the remaining **210** to Pino now, in this slice, or as a follow-up? | A **separate follow-up slice**. It is the V6 engine's main file, and mixing a 210-line logging conversion into a security fix makes both hard to review. Until then, normal runs still print some per-step lines |
| Q-2 | **Scope note:** under the recommended option A, the two debug parameters stay in `execute()` as ignored placeholders, so the other arguments keep their positions. Taking them out entirely means changing the signature for the scheduler, calibration and the dry-run validator. OK to leave that, as an options object, to a follow-up slice? | Yes. The debug **behaviour** is fully gone in this slice either way |
| Q-3 | OF-1: the run route's queue path takes a `user_id` from the request body and records the run under it. Fold the fix into this slice (the new schema already touches that field), or a separate slice? | **Separate slice**, so this one stays the debug-path fix. It is quick, and the schema here makes it easy |

**User answers (Barak, 2026-11-28, verbatim from the question dialog):**

| # | Answer | Effect |
|---|---|---|
| Q-1 | "Next slice (Recommended)" | The remaining 210 `console.*` in `WorkflowPilot.ts` are converted in their own PR right after this one. Only the 12 debug ones are removed here. This is the user's explicit follow-up decision under CLAUDE.md § Logging (section 9) |
| Q-2 | "Unused placeholders (Recommended)" | Option A, with guard G-4 pinning the slots. The options object is a later slice |
| Q-3 | "Its own slice next (Recommended)" | OF-1 is recorded only, not fixed here |

---

## SA Review Notes

### SA Review (workplan)

**Reviewed by SA, 2026-11-28**, on `fix/run-agent-debugmode` at `f2e165fe` (origin/main, PR #704 merged)
**Status:** APPROVED WITH CHANGES. Dev may implement once RC-1 to RC-8 are folded into this plan. Q-1 must be answered by the user before SA code review (see Q-1 below).

#### Facts checked against the code

| Claim | Result |
|---|---|
| #704 changes none of this slice's files | ✅ `git diff --name-only 26ba52f4 f2e165fe` touches only the debug routes, debug components, `hooks/useDebugStream.ts`, the tester page, two tests and docs. Every file:line in sections 2 to 7 still holds on `f2e165fe` |
| D-6: `DebugSessionManager` importers | ✅ On `f2e165fe` the only importer is `lib/pilot/WorkflowPilot.ts:56`. `app/api/debug/` is gone and `testSurfaceRoutes.test.ts` no longer mocks the module. Deleting it in this slice is safe once T-5 lands |
| A-6 / A-7: 5 s wait in `WorkflowPilot.ts:1412-1414`; `checkPause` is empty | ✅ `:1414` `await new Promise(resolve => setTimeout(resolve, 5000))`; `DebugSessionManager.ts:52-58` returns at once |
| A-10: the two unconditional logs, 12 debug `console.*` lines, 222 in the file | ✅ Counted (`:203`, `:207`, `:213`, `:215`, `:218`, `:933`, `:1084`, `:1400`, `:1413`, `:1417`, `:1419`, `:1421`); file total 222, 3,451 lines |
| A-1: `run-agent` reads the body before auth, no Zod | ✅ `:93` before `getUser()` |
| Section 5 caller table | ✅ All 15 rows re-counted. No caller missed: every `new WorkflowPilot(` in `app/`, `lib/`, `scripts/` is in the table (`calibrate/resume` uses `resume()` only) |
| Row 6: silent shift in `scheduledAgentRunner.ts:692` under B | ✅ Five `undefined`s then `'production'` as argument 10. With 7 and 8 removed, argument 10 is `calibrationOwnerEmail` (a `string`, so tsc accepts it), `runMode` is `undefined`, and `isStrictResolution = … && runMode === 'production'` (`:513`) turns off; `effectiveRunMode` still defaults to `'production'`, which is why nothing would look wrong. The pin `theSchedulerRunsEachTickOnce.test.ts:815` reads the raw `calls[0][9]` and would still pass |
| Rows 8 and 9: existing shift in the two debug scripts | ✅ Six `undefined`s then `'production'` as argument 11 (`calibrationRound: number`): TS2345 today, `runMode` undefined at run time |
| `.strict()` would break `AgentRunForm` | ✅ `components/dashboard/AgentRunForm.tsx:34-38` sends `user_prompt`, which no schema field declares |
| Every in-repo `/api/run-agent` body parses under 4.2 | ✅ Checked all nine senders (tester `:2354`, agent list, agent page, run page, `AgentList`, `AgentRunForm`, `useAgentSandbox`, `PilotTestButton`, `agentRunner`, `useAgentExecution`). None sends `debugMode`/`debugRunId` after #704 |
| No reader of `debugRunId` in a response, no other debug switch on the run routes | ✅ grep of `app/ lib/ components/ hooks/ types/` |

#### Rulings

| # | Ruling | Reason |
|---|---|---|
| D-1 | **Approved: strip.** | Zod's default object mode is the existing pattern, makes both fields inert, and changes nothing for any real caller. A bespoke "reject these two keys" refine is a new pattern for fields nothing sends; `.strict()` breaks `AgentRunForm` |
| D-2 | **Approved.** | `agent_id` is the one field the route cannot run without; a 400 at the boundary is rule 2 |
| D-3 | **Approved.** | One line each, same signature table, and the scripts run against live accounts with `runMode` wrongly undefined. V-2 must show both TS2345s gone |
| D-4 | **Changed: not enough as written. See RC-4.** | `/api/run-agent` is the production route and the slice changes its order (body after auth) and adds a 400 path. The `new-api-route` checklist wants 401 + 400 + happy path. The 401 and 400 cases return before any repository work, so they need only the auth mock. The happy path (debug fields stripped before `execute`) can stay with the schema test, the source guard and V-6. Record that as an explicit deviation |
| D-5 | **Changed: do not archive. See RC-7.** | The page the doc describes (`app/v2/sandbox/[agentId]/page.tsx`) still exists, and the F-8 SA review (its D-6(c)) ruled to leave this doc. What goes stale is only its "future work" pointing at `DebugSessionManager`. A dated note fixes that without moving a doc for a live page |
| D-6 | **Resolved: delete in this slice.** | #704 is on `main` (`f2e165fe`); the only importer left is `WorkflowPilot.ts`. Drop the fallback from section 11 |
| D-7 | **Approved: option A in this slice, with RC-2. C is a separate slice (Q-2). B is rejected.** | B is a silent production regression risk: the scheduler and `run-receptionist-live` shift without a tsc error and the existing pin cannot catch it. C is the right end state, but it changes the engine API for the scheduler, calibration and the dry-run validator, which does not belong inside a security fix. A removes the behaviour completely and moves no argument. Its one weakness is that a later "cleanup" that deletes the placeholders becomes option B. RC-2 makes that fail CI |
| Schema placement | **Approved.** | `lib/validation/run-agent-schema.ts` follows `app-version-schema.ts` / `oauth-callback-schema.ts`. A `route.ts` cannot export it. Keep it free of server imports. Zod 3.25 accepts `z.record(z.unknown())` |
| Test plan | **Sufficient with RC-2 to RC-4.** | Schema test plus sandbox route test plus source guard plus the new 401/400 run-agent route test, and V-6 for the run-agent happy path. The `ExecutionContext.test.ts` probe swap to `memoryLoadFailed` is correct: the field is on `ExecutionScope` and Sc6 already uses that shape |

#### Required changes

1. **RC-1, baseline and dependency.** Update the header (`Requirement`: #704 merged; `Baseline read`: `f2e165fe`, and say the line references were re-checked), mark section 11's hard dependency as met, delete the D-6 fallback, and set T-0 to show that #704 is merged. If TL filed the GitHub issue for F8-1 (F-8 SA review N-1), link it in the header.
2. **RC-2, pin the signature (D-7).** The source guard must also check that `execute()` has exactly 12 parameters, that parameters 7 and 8 are the `_removed…` placeholders, and that parameter 10 is `runMode`. Then deleting the placeholders without moving to an options object fails CI instead of silently shifting the scheduler. The placeholder JSDoc must say the positions are load-bearing, must not be deleted, and go away only through the options-object slice.
3. **RC-3, guard mechanics.** Build the guard on `tests/helpers/source-scan.ts` (`stripComments`, `matchParen`), not a new hand-rolled parser (rule 7). Normalise CRLF before matching, because source scans for a literal newline break on Windows checkouts. Run the "placeholders not read in the body" check on the comment-stripped method body. Each placeholder should appear exactly once in the stripped source.
4. **RC-4, `/api/run-agent` route test (D-4).** Add `app/api/run-agent/__tests__/route.test.ts`: (a) no session plus a malformed JSON body returns 401 (this proves the body is read after auth); (b) session plus malformed JSON returns 400 with `success: false`; (c) session plus missing `agent_id` returns 400; (d) session plus a wrong type (for example `use_queue: 'yes'`) returns 400; and `details` is absent when `NODE_ENV` is not `development`. Mock seams at module level as needed (`@/lib/supabaseServerAuth`, `@/lib/supabaseServer`): no test may reach the network. Record in section 7 that the happy path is covered by the schema test, the guard and V-6, as a deviation from the `new-api-route` checklist.
5. **RC-5, the 400 path's logging.** Today the request logger is built from body fields (`agent_id`, `session_id` as `correlationId`). With the body read after auth, build the child logger with a generated `correlationId` before parsing, log a parse failure at `warn` with `{ issues }` only (no body values), then re-child with `agentId` / `executionType` after a successful parse. Keep `correlationId = provided_session_id || uuidv4()` for the success path so SSE correlation does not change. Do the same in the sandbox route. Raw Zod issues go only into the development-guarded `details`.
6. **RC-6, V6 Work Protocol § 9.** Add to section 10: run `npx tsx --import ./scripts/env-preload.ts tests/v6-regression/run-regression.ts` and require Phase A + D green (§ 9.3; this slice touches the runtime and `lib/pilot/types.ts`). If it cannot run in this environment, record why in the QA report instead of skipping it silently. V-6 counts as the § 9.4 smoke run.
7. **RC-7, D-5 as changed.** Leave `docs/AGENT_SANDBOX_DEBUGGER.md` in place. Under "Not Yet Implemented" and "Phase 1: Backend Integration", add one dated note: the `DebugSessionManager` backend and debug routes were built, then removed in PROD-1c F-8 and F8-1, because a request-body debug switch let any signed-in caller slow every step; those steps are withdrawn. Update section 8 to match.
8. **RC-8, casts (rule 6).** In the sandbox schema, the casts of `input_schema` / `output_schema` to `InputSchema[]` / `OutputSchema[]` get the same one-line reason as the `pilot_steps` cast (the engine owns the DSL shape).

#### Optimisation suggestions (non-blocking)

- `input_variables`: no in-repo sender sends `null` (`JSON.stringify` drops `undefined`, so `useAgentSandbox` sends no key). `.optional()`, or `.nullish().transform(v => v ?? {})`, would stop a `null` reaching the engine. Today's cast lets it through too, so this is not a regression either way.
- Under option A, leave the `false, // debugMode` literals in calibrate/batch, execute-test and `DryRunValidator` alone, as planned. Editing them pulls those files under the `console.*` rule for no behavioural gain.

#### Scope check (the user asked for the whole debugMode issue)

The plan narrows scope nowhere beyond what it already surfaces: Q-2 (placeholders stay), Q-1 (the other 210 `console.*` in `WorkflowPilot.ts`, which approved scope item 3 already makes a user question) and Q-3 (OF-1, a different defect class). The debug **behaviour** is fully removed: the routes, the engine hooks, the scope field, the result field and the module. OF-2 to OF-4 are unrelated to debugMode and correctly parked with TL.

#### SA recommendations on the user questions

| # | SA recommendation |
|---|---|
| Q-1 | **A separate logging slice, done next, in its own PR.** 210 conversions across the V6 engine's main file would bury a security diff. This needs the user's explicit "follow-up" before SA code review. Without it, CLAUDE.md § Logging makes the touched file a Fix Required at code review |
| Q-2 | **Agree with Dev: option A now, the options object (C) as its own slice.** If the user wants the parameters gone in this slice, the answer is C here, never B. C means rewriting the scheduler pin to the named field and adding the guard on the argument count |
| Q-3 | **A separate slice, next and small, with OF-4 folded in.** It is an IDOR (the identity-sweep class), not part of the debug path, and the user's standing preference is one goal per PR. Its reach is reduced but not removed by the dead queue publisher, so it should not wait behind unrelated work |

### Approval
[x] Workplan approved, conditional on RC-1 to RC-8 being folded into the plan. No second SA pass is needed for the plan edits; SA checks them at code review

### SA Code Review

**Code Review by SA, 2026-11-29**, on `fix/run-agent-debugmode`, uncommitted diff against `f2e165fe` (`git diff -M f2e165fe` plus the 6 untracked files)
**Status:** APPROVED WITH FIXES. Code approved for QA now. F-1 and F-2 are doc-only and go in before RM commits; they need no second SA pass.

#### What SA checked independently

| Check | Result |
|---|---|
| RC-1 | ✅ Header, § 11 and T-0 updated; D-6 fallback gone; no issue to link |
| RC-2 | ✅ G-4 pins 12 params, `_removedDebugMode` / `_removedDebugRunId` at 7 and 8, and 9 to 12 by name (`noCallerControlledDebugPath.guard.test.ts:132-161`). JSDoc at `lib/pilot/WorkflowPilot.ts:167-174` says the slots are load-bearing and go only with the options-object slice |
| RC-3 | ✅ Built on `tests/helpers/source-scan.ts`; CRLF normalised (`:43`); placeholder count runs on comment-stripped source; no backslash-hex in the guard (`:81-83` explains why) |
| RC-4 | ✅ `app/api/run-agent/__tests__/route.test.ts`: 401 + not-JSON (proves body after auth), 400 not-JSON, 400 missing `agent_id`, 400 `use_queue: 'yes'`, `details` absent in production and present in development; every past-the-boundary seam is a recorder and none fires |
| RC-5 | ✅ `app/api/run-agent/route.ts:96-120` and `app/api/run-agent-sandbox/route.ts:46-70`: fresh `correlationId` before parsing, `warn` with `{ code, path }` only, raw issues only in dev-guarded `details`. run-agent's request logger is rebuilt exactly as before (`:135-142`, `provided_session_id \|\| uuidv4()`), so SSE correlation is unchanged |
| RC-6 | ✅ V-8 in § 10, owned by QA |
| RC-7 | ✅ Dated note in both places in `docs/AGENT_SANDBOX_DEBUGGER.md`; doc not moved |
| RC-8 | ✅ One rule-6 comment over all three casts (`app/api/run-agent-sandbox/route.ts:80-85`) |
| Rule 2 | ✅ Both routes `safeParse` the whole body before any business logic; strip mode per D-1 |
| Rule 3 | ✅ No `console.*` in either route, the schema or the new tests. `WorkflowPilot.ts` 222 → 210 (measured), the remainder is the user's Q-1 follow-up, so not counted |
| Rule 6 | ✅ No new `any`; the three casts are commented |
| Rule 8 / V6 Work Protocol | ✅ § 3 recorded; fix sits in runtime + HTTP boundary, no plugin-specific logic; WEAK_POINTS row and `V6_EXECUTION_GUIDE.md` updated. § 9.3 regression (V-8) and § 9.4 smoke (V-6) still owed by QA |
| Error format | ✅ New 400s are `{ success: false, error: 'Invalid request', details: dev-only }`. The 401 `{ error: 'Unauthorized' }` shape is pre-existing and unchanged |
| No-network rule | ✅ Both route tests mock `@/lib/supabaseServerAuth` (and `@/lib/supabaseServer`, repositories, CreditService, pilot, queue, AgentKit, PDF, intensity, audit) at module level; the schema test and guard are pure |
| Engine deletions | ✅ Read hunk by hunk: every removed line is inside the debug setup, an `if (debugRunId)` block, the result field or the import. No `context.scope.debugRunId` reader remains anywhere in `lib/` (grep). `memoryConfig.debug_mode` (`WorkflowPilot.ts:631`) is server config, not caller input, and is untouched |
| Tests run by SA | Guard 15/15; schema, both route tests, `ExecutionContext`, `theSchedulerRunsEachTickOnce`, the three `run-agent` source-scan lockdown tests and the Tailwind escape guard: **9 suites, 210/210 pass**. `npx eslint` on the touched files: 0 errors (the 2 `prefer-const` errors in `WorkflowPilot.ts:482`, `:505` exist on `f2e165fe` at `:498`, `:521`) |

#### `execute()` call sites, each read at the call (not from § 5)

| Call site | Args | Position 9 / 10 / 11 / 12 | Verdict |
|---|---|---|---|
| `app/api/run-agent/route.ts:311` | 10 | `execution_id` / `'calibration'\|'production'` | ✅ unchanged; 7 and 8 now literal `undefined` |
| `app/api/run-agent-sandbox/route.ts:139` | 6 | none | ✅ |
| `app/api/sentinel/webhook/[agentId]/route.ts:359` | 5 | none | ✅ untouched |
| `app/api/v2/calibrate/batch/route.ts:1875` | 12 | `undefined` / `'batch_calibration'` / `++calibrationRound` / `user.email` | ✅ untouched |
| `app/api/v6/execute-test/route.ts:150` | 7 | none (`false` lands in the ignored slot 7) | ✅ untouched |
| `lib/execution/scheduledAgentRunner.ts:692` | 10 | `undefined` / `'production'` | ✅ untouched |
| `lib/pilot/shadow/DryRunValidator.ts:79` | 12 | `undefined` / `'batch_calibration'` / `calibrationRound` / `calibrationOwnerEmail` | ✅ untouched |
| `scripts/debug-receptionist.ts:197`, `scripts/debug-refund-agent.ts:148` | 10 | `undefined` / `'production'` | ✅ D-3 fixed: `'production'` now reaches `runMode` |
| `scripts/run-receptionist-live.ts:93`, `test-agent-execution-direct.ts:119`, `test-live-agent-execution.ts:478`, `test-workflowpilot-execution.ts:164` | 10 | `undefined` / runMode | ✅ untouched |

#### Guard mutation spot-check (SA)

Two mutations Dev did not try, applied together, files snapshotted first:
1. `app/api/run-agent-sandbox/route.ts`: a 7th argument `true` after `stepEmitter`. **G-3 went red** (`Expected: "undefined"`, `Received: "true"`).
2. `lib/pilot/WorkflowPilot.ts`: `await new Promise(r => setTimeout(r, 5000));` after `const stepEmitter = context.scope.stepEmitter;`. **G-1 stayed green.** See F-3.

Both files restored from the snapshot; `sha256sum -c` OK for both, the `git diff -M f2e165fe` of the two files hashes identical to before, guard back to 15/15.

#### Request-shape behaviour

| Shape | Result |
|---|---|
| Unauthenticated caller | Before: the body was read first, but the 401 came immediately after, before any use of it; the only difference is that a non-JSON body without a session was an uncaught 500 and is now a 401. No internal or cron caller POSTs here: the queue publishes to `/api/cron/process-queue` (`lib/queues/qstashQueue.ts:97`, `:158`), `vercel.json` has no `run-agent` cron, and the `scripts/` that POST to `localhost:3000/api/run-agent` carry no cookie, so they got 401 before too |
| Queue path (`use_queue: true`) | Same. `useAgentExecution` sends `user_id: null`, which `.nullish()` accepts, so `provided_user_id \|\| user.id` resolves as before (OF-1 is unchanged, per Q-3) |
| SSE / live-update session id | Same: `session_id` from `app/v2/agents/[id]/page.tsx:503` and `run/page.tsx:588` is `crypto.randomUUID()`, it reaches both the logger `correlationId` and `sessionId` (`:284`) exactly as before |
| `execution_id` resume | Same: passed at position 9 (`:320`). No in-repo sender sends it today |
| Calibration (`execution_type: 'test'`) | Same: position 10 still maps `'test'` to `'calibration'` (`:321`) |
| Response fields | Only `debugRunId` is gone. Grep of `app/ lib/ components/ hooks/ types/` finds no reader of `debugRunId` in any response, and the sandbox response keeps every other key |

#### Rulings on Dev's deviations

| # | Deviation | Ruling |
|---|---|---|
| 1 | Sandbox 400s use the standard error format | **Approved.** It is the CLAUDE.md format; the route is development-only and the tester validates both fields client-side first (`app/test-plugins-v2/page.tsx:2400-2416`), so no caller sees the new wording |
| 2 | `agent_name` not trimmed | **Approved.** Matches the old check (`!agent_name?.trim()` then stored raw), pinned by the schema test |
| 3 | Guard also refuses `[DEBUG]` in `WorkflowPilot.ts` | **Approved.** No legitimate line uses it today, and the Pino conversion (Q-1) will not need it. The Q-1 slice should know the tripwire exists |
| 4 | No run-agent happy-path route test | **Approved**, as ruled in D-4; the schema test, G-3 and V-6 cover it |
| 5 | `input_variables` / `override_user_prompt` are `.optional()`, so `null` is refused | **Approved.** SA read every sender: `test-plugins-v2/page.tsx:2354` (`agentOverridePrompt \|\| undefined`), `agent-list/page.tsx:297`, `agents/[id]/page.tsx:504` (object or `agent.config \|\| {}`), `agents/[id]/run/page.tsx:723` (`formData` state), `AgentList.tsx:838`, `AgentRunForm.tsx:31`, `useAgentSandbox.ts:976` (object or `undefined`, dropped by `JSON.stringify`), `PilotTestButton.tsx:145`, `useAgentExecution.ts:152` (no `input_variables`), `lib/agentRunner.ts:8` (typed `Record`; no in-repo caller), and the three `scripts/` senders (`{}`). None sends `null`. One edge: see F-4 |

#### Findings

| # | File:line | Finding | Priority |
|---|---|---|---|
| F-1 | `docs/v6/V6_WORKFLOW_DATA_SCHEMA_WORKPLAN_EXECUTION_WEAK_POINTS.md:3`; `docs/workplans/prod-1c-f8-delete-run-debugger-workplan.md:3` | Both docs gained a 2026-11-28 Change History row but their `Last Updated` lines still say 2026-07-16 and 2026-11-27. Bump both (the same nit as C-1 in the F-8 review). **Fix before commit** | Low |
| F-2 | `docs/v6/V6_WORKFLOW_DATA_SCHEMA_WORKPLAN_EXECUTION_WEAK_POINTS.md:3968` | The new row says "(PROD-1c F8-1, uncommitted)". It goes stale the moment RM commits; drop the word or have RM replace it with the PR number. **Fix before commit** | Low |
| F-3 | `lib/pilot/__tests__/noCallerControlledDebugPath.guard.test.ts:97` | The 5 s check pins only the old literal `setTimeout(resolve,5000)`; SA's mutation with `r` passed it. Not blocking: the security property (no caller value reaches positions 7/8, the placeholders are unread, nothing names `debugRunId`) is pinned by G-3 and G-4, and a wait with no caller switch is not this defect. Optional: a regex such as `/setTimeout\([^,]+,\s*5000\)/` on the comment-stripped source | Low, optional |
| F-4 | `app/test-plugins-v2/page.tsx:2341`, `:2424` | The tester sends whatever JSON the developer types for input variables. Typing `null` or an array used to run (test mode coerced `null` to `{}`); it is now a 400. Admin-only development tester, hand-typed input, and the 400 is the correct answer. Recorded, no change | Info |

#### Pre-existing, outside this diff (not counted)

`app/api/run-agent/route.ts:261` reads `profiles` with a direct `supabase.from()` (rule 1), and `:842`, `:880` return raw `details` without the development guard (OF-4). Neither is touched or worsened here; both belong with the OF-1 / OF-4 slice.

#### Still owed before RM

V-3 (`npm run build`) and V-5 (`npm run typecheck:bos-llm`) by the main session; V-6 and V-8 by QA. F-1 and F-2.

#### Optimisation suggestions

- The run-agent 401 (`:85`) is still `{ error: 'Unauthorized' }` without `success: false`. Worth aligning in the OF-1 / OF-4 slice, not here.

#### Code Approved for QA: Yes

---

## Implementation Notes (Dev)

**Implemented 2026-11-28 on `fix/run-agent-debugmode` at `f2e165fe`. Not committed, not staged, nothing stashed, no `npm install`.**

### What changed

| File | Change | Lines (`git diff --stat`, or `wc -l` for new files) |
|---|---|---|
| `lib/validation/run-agent-schema.ts` | **new**: `RunAgentRequestSchema`, `RunAgentSandboxRequestSchema` | 57 |
| `app/api/run-agent/route.ts` | Auth first, then `req.json()` in a try (400 on bad JSON), `safeParse` (400 with dev-only `details`), RC-5 parse logger; interface deleted; debug log, the two args (now `undefined` placeholders) and the response key removed | 79 changed |
| `app/api/run-agent-sandbox/route.ts` | Same boundary; hand-written checks replaced; RC-8 casts under one rule-6 comment; logger field, args and response key removed; `execute` now gets 6 args | 101 changed |
| `lib/pilot/WorkflowPilot.ts` | Import, setup block, `context.scope.debugRunId`, both cleanups, result field, the per-step block (the 5 s wait), four emits removed; params 7 and 8 renamed `_removedDebugMode` / `_removedDebugRunId` with the RC-2 JSDoc; comments fixed. `console.*` 222 → 210 | 135 changed (mostly deletions) |
| `lib/pilot/types.ts` | `ExecutionScope.debugRunId`, its factory entry, `WorkflowExecutionResult.debugRunId` removed | -5 |
| `lib/pilot/ExecutionContext.ts` | Comment | 2 changed |
| `lib/debug/DebugSessionManager.ts` | **deleted** (no importer left; `lib/debug/` is gone) | -74 |
| `lib/pilot/__tests__/ExecutionContext.test.ts` | Sc1 asserts the field is absent; Sc3 to Sc5 probe with `memoryLoadFailed` | 17 changed |
| `scripts/debug-receptionist.ts`, `scripts/debug-refund-agent.ts` | D-3: one extra `undefined` removed in each, so `'production'` reaches `runMode` | -1 each |
| `lib/validation/__tests__/run-agent-schema.test.ts` | **new** | 131 |
| `app/api/run-agent/__tests__/route.test.ts` | **new** (RC-4) | 137 |
| `app/api/run-agent-sandbox/__tests__/route.test.ts` | **new** | 136 |
| `lib/pilot/__tests__/noCallerControlledDebugPath.guard.test.ts` | **new** (RC-2, RC-3) | 162 |
| `docs/v6/V6_EXECUTION_GUIDE.md` | Debug-mode example replaced by a "removed" note | 22 changed |
| `docs/v6/V6_WORKFLOW_DATA_SCHEMA_WORKPLAN_EXECUTION_WEAK_POINTS.md` | Change History row closing AUDIT-1's deferred item | +1 |
| `docs/AGENT_SANDBOX_DEBUGGER.md` | RC-7 dated note, in two places | +6 |
| `docs/workplans/prod-1c-f8-delete-run-debugger-workplan.md` | § 12 note plus a Change History row | +3 |

Untouched, as instructed: the `false, // debugMode` literals in calibrate/batch, execute-test and `DryRunValidator`, and every other `scripts/` file.

### RC-1 to RC-8

| RC | Done |
|---|---|
| RC-1 | Header updated; § 11 dependency marked met; D-6 fallback dropped; module deleted in this slice; no issue to link |
| RC-2 | Guard G-4 pins 12 params, the placeholders at 7 and 8, `runMode` at 10 (and 9, 11, 12 by name). The JSDoc says the positions are load-bearing and go away only with the options-object slice |
| RC-3 | Built on `tests/helpers/source-scan.ts` (`stripComments`, `blankStringLiterals`, `matchParen`, `extractBracedBody`); CRLF normalised first; each placeholder appears exactly once after comments are stripped, and not in the method body |
| RC-4 | `app/api/run-agent/__tests__/route.test.ts`: 401 for no session plus bad JSON, 400 for bad JSON, 400 for no `agent_id`, 400 for `use_queue: 'yes'`, no `details` outside development (present in development). Every seam mocked; nothing past the boundary runs |
| RC-5 | Both routes build a parse logger with a generated `correlationId`, and log a parse failure at `warn` with `{ issues }` reduced to code and path. run-agent then builds its request logger as before (`provided_session_id` or a new UUID, plus `agentId` and `executionType`); the sandbox makes a child with `agentName` and `stepCount` |
| RC-6 | V-8 added to § 10, owned by QA |
| RC-7 | Doc kept in place with the dated note (§ 8) |
| RC-8 | Casts carry the rule-6 reason |
| Optional | `input_variables` is `.optional()` (so is `override_user_prompt`); `null` is refused |

### Deviations from the plan

- **Sandbox 400 bodies changed wording.** The two hand-written messages (`agent_name is required`, `pilot_steps must be a non-empty array`) became the standard `{ success: false, error: 'Invalid request', details }` with `details` only in development. The route is development-only, and the tester is its only caller.
- **`agent_name` is not trimmed by the schema.** The plan said "trimmed". The schema refuses a blank name but keeps it as sent, which is what the old check did.
- **Guard G-1 also forbids `[DEBUG]`** in `WorkflowPilot.ts`. The plan did not list that check.
- **The run-agent happy path has no route test**, as SA ruled under D-4 (recorded in § 7).

### Verification by Dev

| # | Result |
|---|---|
| V-1 | Before any edit, with `.next/types` deleted, `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p tsconfig.json`: finished in 16m09s, exit 2, **1841** errors, no heap or OOM message. In touched files: `app/api/run-agent/route.ts` 5 (repository typing, pre-existing), `ExecutionContext.test.ts` 1 (`makeAgent`), `scripts/debug-receptionist.ts:222` TS2345, `scripts/debug-refund-agent.ts:75` TS2352 and `:171` TS2345 |
| V-2 | Same command after the edits, before any build: finished in 13m24s, exit 2, **1839** errors, no heap or OOM message. Compared by file and error code, the **only** difference is the two TS2345 in the debug scripts, now gone. No new error anywhere. The other touched-file errors are the same pre-existing ones (the run-agent lines moved by +14). Outputs are in the session scratchpad, folder `f8-1` (`tsc-before.txt`, `tsc-after.txt`) |
| V-4 | New and touched suites (schema, both route tests, the guard, `ExecutionContext`, `theSchedulerRunsEachTickOnce`): **6 suites, 156 tests, all pass**. Wider set (`lib/pilot/__tests__`, `lib/validation`, both run routes, `lib/execution/__tests__`, sentinel, execute-test, `lib/security/__tests__`, `envConfigHardening`, `lib/repositories/__tests__`, the Tailwind escape guard): 196 suites, 190 pass, 4482 of 4522 tests. The 6 failing suites are not from this slice. Five are in `.github/ci/jest-quarantine.json` (`StructuredTransforms.test`, `.wp33`, `.wp37`, `ConditionalEvaluator.test`, `.contains_any`). `publicEndpointsAreThrottled.guard.test.ts` fails only on Windows: its `UNGATED` keys use forward slashes while `path.relative` returns backslashes, and the 3 routes it reports are not in this diff |
| V-7 | Grep of `app/ lib/ components/ hooks/ types/ scripts/ tests/` for `DebugSessionManager` and `lib/debug`: no hits. `debugMode` / `debugRunId` remain only in comments (route headers, JSDoc), the guard, the tests, and the untouched in-house literals |
| V-9 | `npm run lint:hooks`: clean |
| Guard mutation | See § 7: each of three mutations turns the guard red; files restored byte-for-byte |

**Left to the main session or QA:** V-3 (`npm run build`), V-5 (`npm run typecheck:bos-llm`), V-6 (local dev-server behaviour check) and V-8 (the V6 regression run).

---

## QA Testing Report

**QA — 2026-11-29**
**Test mode:** full
**Strategy used:** A + B (Jest: schema, both route tests, source guard, lockdown and source-scan suites), C (`npm run build`, `typecheck:bos-llm`, the V6 regression runner), D-lite (curl against a local `next dev` with placeholder env; no browser flow exists for this slice)
**Focus:** api, security, pipeline
**Skipped:** a signed-in pilot run for V-6 (a) to (c), and V-8 Phase D. Both are impossible offline; reasons and the substitute cover are below
**Input source:** TL brief (prompt) plus section 10 of this workplan
**Base / tree:** `f2e165fe` plus the uncommitted F8-1 diff (19 entries in `git status`, unchanged by QA). Dev's tsc V-1/V-2 was not repeated, as briefed

### Verdict per V-item

| V-item | Result | Evidence |
|---|---|---|
| V-3 `npm run build` | ✅ PASS | CI placeholder env, `NODE_OPTIONS=--max-old-space-size=6144`. Exit 0, `✓ Compiled successfully`, no heap or V8 trace in the log. The route table lists `ƒ /api/run-agent` and `ƒ /api/run-agent-sandbox`. No `/api/debug` route exists; the only `debug` route listed is the unrelated, pre-existing `/api/v2/debug/data-check` |
| V-5 `npm run typecheck:bos-llm` | ✅ PASS | `635 files in scope, 11 errors, 0 new (252.0s)`, `typecheck-bos-llm: passed`, exit 0. The first attempt ran with the default Node heap at the same time as the build and died with `JavaScript heap out of memory`. The re-run uses the CI job's own setting (`.github/workflows/bos-llm-typecheck.yml:122`, `--max-old-space-size=6144`). Local resource limit, not a code issue (E-3) |
| V-4 Jest, new and touched suites | ✅ PASS | **15 suites, 282/282:** `run-agent-schema`, both route tests, `noCallerControlledDebugPath.guard`, `ExecutionContext`, `theSchedulerRunsEachTickOnce`, `theSchedulerUsesTheExecutionLedger`, the lockdown and source-scan suites that read `app/api/run-agent/route.ts` (`paymentTablesWriteLockdownMigration`, `userSubscriptionsWriteLockdown.qa`, `userSubscriptionsWriteLockdownMigration`, `aTokenRequestIsNeverCached.guard`, `accountFrozenWriters.guard`, `freeTierExpiration.rd9.guard`, `filterOptions`) and `tailwind-css-escape.guard` |
| V-4 `npm run test:authz-guard` | ✅ PASS | 2 suites, 203/203 |
| V-4 `lib/pilot/__tests__` (wide) | ✅ PASS (no regressions) | 20 suites: 15 pass, and 5 fail (37 tests). All 5 are in `.github/ci/jest-quarantine.json`: `StructuredTransforms.test`, `.wp33`, `.wp37`, `ConditionalEvaluator.test`, `.contains_any`. Not regressions. `publicEndpointsAreThrottled` (F-9, Windows-only) was not in the QA set |
| V-6 behavioural, dev server | ⚠️ PARTIAL PASS | `next dev` on port 3019 with placeholder env (`NODE_ENV=development`). Results below. A signed-in run is impossible: the placeholder Supabase URL cannot issue a session, so (a) to (c) with timings could not run. Cover listed below |
| V-7 grep | ✅ PASS | `app/ lib/ components/ hooks/ types/`, `.ts`/`.tsx`/`.js`, tests excluded: `DebugSessionManager` has no hits. `debugMode` / `debugRunId` remain only in comments (`run-agent/route.ts:90-91`, `run-agent-sandbox/route.ts:43`, `lib/validation/run-agent-schema.ts:6-7`) and in the in-house literals of section 5 (`v2/calibrate/batch/route.ts:1882-1883`, `v6/execute-test/route.ts:157`, `DryRunValidator.ts:86`). **No reader of `debugRunId` on any run response** anywhere in `app/`, `components/`, `hooks/`, `lib/` |
| V-8 V6 regression | ⛔ NOT RUNNABLE (pre-existing harness breakage, not this slice) | Ran three times; details below. Compile and Phase A ran. **Phase D cannot run offline on this base**, for three pre-existing reasons, all in files this diff does not touch. Compile and Phase A import none of the code this slice changes |
| Diff review: `debugMode: true` cannot change engine behaviour | ✅ PASS | See below |

### V-6 detail (curl, no session)

| # | Request | Result | Notes |
|---|---|---|---|
| A | `POST /api/run-agent`, body `not json {` | **401** `{"error":"Unauthorized"}` | Was an uncaught 500 before (the body was parsed before auth). The 93.7 s is first-compile time; a warm repeat takes about 0.4 s. The dev log shows `POST /api/run-agent 401` and no `SyntaxError` or `⨯` |
| B | `POST /api/run-agent`, `{"agent_id":"x","debugMode":true}` | **401** `{"error":"Unauthorized"}` in 0.60 s | |
| C | `POST /api/run-agent-sandbox`, body `not json {` | **401** `{"error":"Unauthorized"}` | The dev-only gate **passes** under `next dev` (no 404). The route checks auth before reading the body, so with no session the malformed body never reaches the 400 path. The 400 `{success:false,error:'Invalid request'}` shape is pinned by `app/api/run-agent-sandbox/__tests__/route.test.ts` ("400s a body that is not JSON") |
| D | `POST /api/run-agent-sandbox`, `{agent_name, pilot_steps:[{}], debugMode:true, debugRunId}` | **401** in 0.32 s | |

The dev log has no `[DEBUG]`, `Debug mode` or error lines. The server was stopped afterwards (port 3019 free).

**Cover for the signed-in half of V-6, which could not run:**
- **Sandbox route test**, "ignores debugMode and debugRunId": the engine gets neither field and the response names neither.
- **Schema test:** both schemas drop `debugMode` and `debugRunId`.
- **Guard:**
  - G-3: both routes pass literal `undefined` at `execute()` positions 7 and 8.
  - G-4: the placeholders are unread inside `execute()`.
  - G-1: no `debugRunId`, no 5-second wait and no `[DEBUG]` in the engine.
- **Partial Phase D run** (see V-8): `WorkflowPilot.execute()` ran from its start to `StateManager.createExecution` (`WorkflowPilot.ts:482`) and printed no `Debug mode is NOT enabled` line. On `f2e165fe` that line was printed unconditionally at the start of every run (`WorkflowPilot.ts:218` there).

### V-8 detail

The runner was run three times, with the CI placeholder env and no `.env.local`, so it could reach no real database and make no LLM call:

| Run | Outcome | Cause |
|---|---|---|
| 1 | Aborted at the plugin smoke gate | The gate's 60 s timeout (`tests/v6-regression/run-regression.ts:550`) ran out while the build was compiling. Run on its own, the gate **passes** (27 suites run, 12 skipped for missing credentials, 276 tests) but takes 61.5 s wall time on this machine, cold (E-2) |
| 2 | 0/18 | No env, so `lib/supabaseServer.ts:30` throws at import in every Compile |
| 3 | 0/18 overall. Compile 13/18 (the failures are scenario data, not code: 4 `v2ui` scenarios have no `intent-contract.json`, and `gmail-scatter-attachment-extract` is missing a scenario file). Phase A 9 PASS, 4 FAIL (`unresolved_ref` in compiled DSL, for example `{{contracts_folder.folder_id}}`). Phase D 0/9 | Phase D crashes; see the list below |

**Why Phase D cannot run (pre-existing, E-1).** QA peeled the layers with **scratchpad-only shims**: a `NODE_PATH` stub for `server-only`, and a `require` hook adding `.maybeSingle()` to the mock. Nothing in the repo was changed or installed. Each layer is a separate pre-existing breakage:
1. `lib/business-os/credits/creditLowLine.ts:47` has `import 'server-only'`, which does not resolve outside Next (`node_modules/server-only` is absent). It is reached through `lib/server/plugin-executer-v2.ts` during **mock setup, before `WorkflowPilot` is imported**. It dates from a78be5ba (2026-10-04).
2. With that stubbed, `execute()` fails at its first config read (`WorkflowPilot.ts:216`). The cause is `SystemConfigService.ts:106`, which calls `.maybeSingle()`, a method the Phase D mock (`scripts/test-dsl-pilot-simulator/mocks/mock-supabase.ts`) never had. It dates from 6df79536 (2026-09-04).
3. With that shimmed too, `execute()` reaches `StateManager.createExecution` (`StateManager.ts:213`). That call uses its own module-level `supabaseAdmin` client, not the injected mock, so it fails with `fetch failed` against the placeholder host.

None of `lib/business-os/`, `lib/server/`, `lib/services/SystemConfigService.ts`, `lib/pilot/StateManager.ts` or `scripts/test-dsl-pilot-simulator/` is in this diff (checked with `git diff --quiet f2e165fe`).

**Why Compile and Phase A results are independent of this slice.** Neither `lib/agentkit/v6/`, `scripts/test-dsl-execution-simulator/` nor `scripts/test-complete-pipeline-with-vocabulary.ts` imports `WorkflowPilot`, `ExecutionContext`, `makeEmptyExecutionScope` or `@/lib/pilot`. The one `lib/pilot` import they have, `reconcileInputsToDsl.ts`, is untouched. The only other change they can see is a type-only field removal in `lib/pilot/types.ts`. The Phase A `unresolved_ref` failures are compiler output in the parked V6 pipeline.

**What covers the runtime change instead:**
- Guard G-1 to G-4.
- The sandbox route test, which runs the real route with a mocked engine and asserts what `execute()` receives.
- `ExecutionContext.test.ts`, which pins the scope shape without `debugRunId`.
- Dev's tsc V-2: no new errors, and the two script TS2345 errors are gone.
- V-3, the build.
- The partial Phase D run: `execute()` ran its first ~480 lines on the real engine with no debug output.

### Diff review

- **`debugMode: true` cannot change engine behaviour:**
  - Both routes now read the body through `RunAgentRequestSchema` / `RunAgentSandboxRequestSchema` (`.safeParse`, default strip mode), and neither schema declares the fields.
  - The only `pilot.execute(` calls are `run-agent/route.ts:311-322`, which passes literal `undefined, undefined` at 7 and 8, and `run-agent-sandbox/route.ts:139-146`, which passes 6 args.
  - In `WorkflowPilot.ts`, `_removedDebugMode` / `_removedDebugRunId` appear only in the parameter list (G-4). `DebugSessionManager`, `context.scope.debugRunId` and the 5 s `setTimeout` are gone, along with all four `emitEvent` blocks and both cleanup blocks.
  - Even if a future schema declared the fields, positions 7 and 8 are read nowhere.
- **`run-agent` order:** `getUser()` now runs before `req.json()` (`route.ts:80-85` and then `:98-107`), as shown by curl A.
- **Response:** `debugRunId` is removed from both responses. `WorkflowExecutionResult.debugRunId` is removed from the types, so a reader would now be a tsc error, and V-7 finds none.
- **Scripts (D-3):** `debug-receptionist.ts` / `debug-refund-agent.ts` now put `'production'` at position 10 (`runMode`), which is correct against the 12-parameter signature.
- No new `console.*` added. No direct Supabase call added. No secrets.

### Issues Found

#### Bugs (must fix before commit)
None.

#### Performance Issues (should fix)
None. The 5 s × steps wait that `debugMode` could switch on is removed.

#### Edge Cases / follow-ups (not caused by this slice; for TL to file)
1. **E-1, the V6 regression Phase D harness cannot run on `main`.** The three layers are listed above: `lib/business-os/credits/creditLowLine.ts:47` (`server-only`), the mock missing `.maybeSingle()` (`scripts/test-dsl-pilot-simulator/mocks/mock-supabase.ts`, against `lib/services/SystemConfigService.ts:106`), and `lib/pilot/StateManager.ts:213` using a module-level admin client the mock cannot replace. Until it is fixed, no slice can meet the "Phase A and Phase D green" bar of `v6-pipeline` § 9.3 in an environment without credentials. Severity: Medium (test infrastructure).
2. **E-2, the regression runner's 60 s plugin smoke gate is tighter than a cold Windows run (61.5 s)** (`tests/v6-regression/run-regression.ts:550`). The runner also needs `.env.local` (`lib/supabaseServer.ts:30` throws at import), and worktrees have none. Severity: Low.
3. **E-3, `typecheck:bos-llm` runs out of memory at the default Node heap locally.** CI sets 6144 MB (`.github/workflows/bos-llm-typecheck.yml:122`). Local runs need the same `NODE_OPTIONS`. Severity: Low (documentation of the local command).
4. Already recorded by SA, not re-counted: the run-agent 401 is still `{ error }` without `success: false`, and F-4 (the tester's hand-typed `null` input variables now get a 400).

### Test Outputs / Logs

All logs are in the session scratchpad, folder `f8-1-qa`: `build.log`, `bos-llm.log`, `v6-regression.log`, `v6-regression-2.log`, `v6-regression-3.log`, `phaseD-aliexpress*.log`, `dev.log`.

```text
V-3   ✓ Compiled successfully ... ƒ /api/run-agent ... ƒ /api/run-agent-sandbox ... EXIT=0
V-5   typecheck-bos-llm: 635 files in scope, 11 errors, 0 new (252.0s) / passed / EXIT=0
Jest  Test Suites: 15 passed, 15 total / Tests: 282 passed, 282 total
authz Test Suites: 2 passed, 2 total / Tests: 203 passed, 203 total
V-6   A 401 | B 401 | C 401 (dev gate passed) | D 401
V-8   Phase D: Fatal error: Error: Cannot find module 'server-only' (require stack: creditLowLine.ts <- ... <- plugin-executer-v2.ts)
```

The `tests/v6-regression/output/` folder the runner created (gitignored) was removed afterwards. The worktree status is unchanged apart from this report.

### Final Status
- [x] All acceptance criteria that can be verified in this environment pass. No bugs found. Ready for commit, subject to TL accepting V-8 as recorded (Phase D blocked by pre-existing harness breakage E-1) and V-6 as partial (signed-in run impossible with placeholder env; cover listed)
- [ ] Issues found — Dev must address before commit

---

## Commit Info

| Item | Value |
|---|---|
| Branch | `fix/run-agent-debugmode` |
| Slice commit | `619798a8` fix(security): remove the caller-controlled debugMode path from run-agent (PROD-1c F8-1), 19 files |
| Sync | `852bb872` merge of `origin/main` (`cd271013`, #708) into the branch, no conflicts |
| PR | [#711](https://github.com/AgentsPilot/neuronforge/pull/711), base `main`, auto-merge **not** enabled |
| Approval | Barak approved the diff in chat on 2026-11-29; merge not yet approved |

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-11-29 | Committed, PR opened (RM) | Slice commit `619798a8` (19 files); `origin/main` (`cd271013`) merged in as `852bb872`, no conflicts; PR #711 opened against `main`, auto-merge off. Not merged |
| 2026-11-29 | QA | No bugs. V-3 build, V-5 bos-llm and V-7 pass; Jest 15 suites 282/282 plus authz-guard 203/203. V-6 partial: four unauthenticated curls give 401; a signed-in run is impossible with placeholder env. V-8 not runnable: Phase D blocked by pre-existing harness breakage (E-1). Follow-ups E-1 to E-3 |
| 2026-11-29 | SA code review | Approved with fixes; code approved for QA. RC-1 to RC-8 done; all 12 `execute()` call sites re-read; deviations 1 to 5 approved. Guard spot-check: a 7th sandbox arg turns G-3 red; a `setTimeout(r, 5000)` passes G-1 (F-3, optional). F-1/F-2: doc Last Updated bumps and a stale "uncommitted" before commit. SA ran 9 suites, 210/210 |
| 2026-11-28 | Implemented, Code Complete (Dev) | On `f2e165fe`. tsc 1841 to 1839 (only the two script TS2345 gone, no new errors); the 6 new and touched suites pass 156/156; `lint:hooks` clean. See Implementation Notes |
| 2026-11-28 | SA workplan review folded in; user answers recorded | RC-1 to RC-8 applied to the plan; Q-1 "Next slice", Q-2 "Unused placeholders", Q-3 "Its own slice next" (verbatim in section 15) |
| 2026-11-28 | SA workplan review | Approved with changes RC-1 to RC-8, on `f2e165fe` (#704 merged). D-1, D-2, D-3 approved; D-4 changed (add a 401/400 run-agent route test); D-5 changed (annotate, do not archive); D-6 resolved (delete in this slice); D-7 option A approved with a signature-pinning guard, B rejected. Q-1 to Q-3 left to the user with SA recommendations |
| 2026-11-28 | Workplan created | Dev, from the F8-1/F8-2/F8-3 follow-ups of PROD-1c F-8. Baseline `26ba52f4`; no code changed |
