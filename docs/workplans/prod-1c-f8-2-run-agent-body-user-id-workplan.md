# Workplan: PROD-1c F8-2, `/api/run-agent` Stops Trusting a Body `user_id` and Stops Leaking Raw Errors

> **Last Updated**: 2026-11-29

**Developer:** Dev
**Requirement:** Follow-up F8-2 of [PROD-1c F8-1](/docs/workplans/prod-1c-f8-1-run-agent-debugmode-workplan.md): OF-1 and OF-4 in its section 12, Q-3 (Barak: "Its own slice next") and SA's Q-3 recommendation to fold OF-4 in. The 401 shape is SA's F8-1 code-review optimisation note. No GitHub issue was filed
**Branch:** `fix/run-agent-body-user-id` (created by RM from `origin/main` `838ea65f`, which includes PR #711; confirmed by Dev with `git branch --show-current`)
**Baseline read:** `838ea65f`. Every file:line below is on that commit
**Date:** 2026-11-29
**Status:** Code Complete, not committed. SA approved the workplan with RC-1 to RC-8, all applied (see "Implementation Notes (Dev)")

## Overview

`POST /api/run-agent` destructures `user_id` from the request body (`app/api/run-agent/route.ts:130`). In the queue branch, `const executionUserId = provided_user_id || user.id` (`:834`) becomes the new execution row's `user_id` (`:862`) and the queue job's user (`:888`). The agent itself is loaded as the session user (`:197`). So the queue path takes the identity of the run from the body instead of the session, and the queue consumer runs a job as the user it names (section 3). This is the identity-sweep IDOR class. The same route returns raw `error.message` text to the client in seven places (OF-4), and its 401 body has no `success: false`. This slice fixes all three in `route.ts`, its schema and its tests. It does not remove the queue branch, which the user parked (FU-D6f-a / ClickUp S11.9).

---

## 1. Approved scope

| # | In scope | Source |
|---|---|---|
| S-1 | OF-1: the queue branch uses the session user only. No body value can name the user of an execution row or a queue job | F8-1 Q-3, user answer |
| S-2 | OF-4: no raw error text reaches the client outside development, in `POST` or `GET` of this route | F8-1 SA Q-3 |
| S-3 | The 401 body becomes `{ success: false, error: 'Unauthorized' }` | F8-1 SA code review |
| S-4 | Tests for S-1 to S-3 in `app/api/run-agent/__tests__/route.test.ts` and the schema test | TL brief |

Out of scope, recorded only: the direct `supabase.from('profiles')` read (`:260-264`, CLAUDE.md rule 1), and everything in section 9.

---

## 2. Analysis summary

| # | Fact | Where |
|---|---|---|
| A-1 | The schema declares `user_id: z.string().nullish()`, so any string passes and reaches `parsed.data` | `lib/validation/run-agent-schema.ts:36-37` |
| A-2 | Body `user_id` is destructured as `provided_user_id` and read **once**, at `:834`. Every other write in the route already uses `user.id` | `route.ts:130`, `:834`; grep of `user_id` in the file |
| A-3 | `executionUserId` goes to `executionRepository.create({ user_id })` and to `addManualExecution(agent.id, executionUserId, …)` | `:862`, `:886-892` |
| A-4 | **The queue branch is unreachable today.** The unified block (`:429-807`) returns or rethrows whenever `executionResult` is truthy. `pilot.execute()` returns `Promise<WorkflowExecutionResult>` and `runAgentKit()` returns `Promise<AgentKitExecutionResult>`, and a throw from either returns 500 at `:335` / `:419`. So `:809` onward, and the legacy path at `:925` onward, never run. This is QK-2 in `DEVOPS_AGENT_REQUIREMENT.md:2101`, re-checked on `838ea65f` | `route.ts:224-425`; `lib/pilot/WorkflowPilot.ts:199`; `lib/agentkit/runAgentKit.ts:156` |
| A-5 | **The branch would also crash before the write.** `ExecutionRepository` has no `create`, `findRunningByAgentId` or `findForStatusQuery`; commit `eb223116` (2026-04-10) deleted all three. The route still calls them at `:476`, `:837`, `:860` and `:1191`. See F-1 for what this breaks on live paths | `lib/repositories/ExecutionRepository.ts` (methods: `findByAgentId`, `findById`, `countByAgentId`, `getTokenUsage*`, `findRecentByAgentId`, `updateLogs`) |
| A-6 | The queue branch also needs `NODE_ENV !== 'development'`, `VERCEL_ENV`, `QSTASH_URL` and `QSTASH_TOKEN` | `route.ts:812-815` |
| A-7 | So OF-1 is latent behind three locks (A-4, A-5, A-6). It is still the wrong identity source, and S11.9 may wire the queue back in, so it is fixed at the line now | — |

Phase being fixed (CLAUDE.md rule 8): none of the V6 phases. This is the HTTP boundary of the run route. Nothing in `lib/agentkit/v6/` changes. In `lib/pilot/`, only the error class of one throw changes (RC-1): the execution-quota error in `lib/pilot/StateManager.ts` becomes an `ExecutionError`, and its message text stays byte-identical. See "V6 Work Protocol record" in the Implementation Notes.

---

## 3. What the queue consumer does with the user id

The route's `executionUserId` becomes the job's `user_id` (`lib/queues/qstashQueue.ts:73-105`; `route.ts:886-892`). The consumer, `app/api/cron/process-queue`, treats that field as the identity of the run:

| Fact | Where |
|---|---|
| The consumer uses a service-role client and loads the agent by id | `app/api/cron/process-queue/route.ts:17-27`, `:192-196` |
| It runs the job as `job.user_id`: that user's plugin connections, and any output the agent delivers is delivered as that user | `:274-283`; `lib/utils/runAgentWithContext.ts:250-256` |
| Logs and stats are written under `job.user_id` | `:82-126`, `:321` |

So the publisher must name the session user. If the branch were reachable, a wrong `user_id` would make another user's account the identity of the run, which is critical-class. The locks in A-4 to A-6 are what keep it from being live today. The identity sweep classified the consumer as "machine-to-machine, Public" (`IDENTITY_SWEEP_WORKPLAN.md:137`, `:225`) on the assumption that the payload's `user_id` is trustworthy. This slice makes that assumption true at the only publisher. F-3 records the consumer-side check.

---

## 4. Callers and senders

### 4.1 Every in-repo sender of `POST /api/run-agent`

| # | Sender | Sends `user_id` | `use_queue` | Reads on error | Depends on the old 401 shape |
|---|---|---|---|---|---|
| 1 | `app/test-plugins-v2/page.tsx:2354` | no | no | `result.error` | no |
| 2 | `app/v2/agent-list/page.tsx:297` | no | `true` | `errorJson.error \|\| errorJson.message` | no |
| 3 | `app/v2/agents/[id]/page.tsx:504` | no | no | `result.error \|\| result.message` | no |
| 4 | `app/v2/agents/[id]/run/page.tsx:731` | no | `false` | `parsedError.error \|\| parsedError.message` | no |
| 5 | `components/agents/AgentList.tsx:838` | no | `true` | `errorJson.error \|\| errorJson.message` | no |
| 6 | `components/dashboard/AgentRunForm.tsx:31` | no | no | `data.error` | no |
| 7 | `components/dashboard/AgentSandBox/useAgentSandbox.ts:991` | no | `true` | `response.text()` on `!ok` | no |
| 8 | `components/dev/PilotTestButton.tsx:145` | no | no | `JSON.stringify(execResult)` | no |
| 9 | `lib/agentRunner.ts:8` (**no importer**) | no | no | `res.statusText` | no |
| 10 | `lib/hooks/useAgentExecution.ts:152` `useExecuteAgent` (**no importer**) | **`user_id: userId \|\| null`** (`:158`) | `true` | `result.success`, `result.error` | no |
| 11-13 | `scripts/test-approval-workflow.ts:129`, `scripts/test-full-pilot-workflow.ts:515`, `scripts/test-pilot-simple.ts:92` | no | no | print the body. They send no cookie, so they always got 401 | no |

`GET /api/run-agent` callers: `components/agents/AgentList.tsx:336` and `:660`. Both read only `data.success` and `data.error`.

**Results:**
- The only sender of `user_id` is row 10, a hook that nothing imports. No live caller sends the field.
- No server-side, admin or cron code POSTs to this route. The queue publishes to `/api/cron/process-queue`, `vercel.json` has no `run-agent` cron, and the scripts carry no session. The paths that legitimately act for another user are separate routes with their own gates: `v2/calibrate/batch` (admin identity resolution, `:94-201`) and `v6/execute-test` (`requireAdmin`, session only). **No legitimate caller queues a run for another user.**
- No caller reads the 401 body's key set or the absence of `success`. Adding `success: false` is additive.
- One client matches on error text (corrected per SA FC-6 / RC-3). `app/v2/agents/[id]/run/page.tsx:425` and `:1033` look for `'execution limit'`, `'Upgrade your plan'`, `'quota'` and `'insufficient'` in the `error` it reads from this route (`:757`), and on a match show **Go to Billing**. Of the L-x rewrites in 5.2, only L-1 can carry those strings, through the execution-quota message (`StateManager.ts:157`). RC-1 keeps that message reaching the client byte-identical. No other rewrite changes a string the page matches on: L-2 to L-7 never carried them.

---

## 5. Design

### 5.1 OF-1: the identity source

- Delete `user_id` from `RunAgentRequestSchema` (D-1). Zod's default mode strips it, so row 10's `user_id: null`, or any string, parses and has no effect. Nothing gets a new 400.
- In `route.ts`, remove `user_id: provided_user_id` from the destructure and remove `executionUserId`. `:862` and `:888` use `user.id`, like every other write in the file. Once the field is gone from the schema type, `parsed.data.user_id` gives a local tsc error. That is a signal only, not a guard: no CI job type-checks this file (SA FC-8). The pin is the RC-4 source guard.
- Add a short comment at the queue call. It should say the consumer runs a job as its `user_id` (section 3), so the job's user must be the session user.

### 5.2 OF-4: the raw-error leaks

Every place this route sends exception or database text to the client:

| # | Line | Today | After |
|---|---|---|---|
| L-1 | `:337` pilot catch (live) | `error: error.message \|\| 'Workflow pilot execution failed'` | D-4: the engine's own `WorkflowError` message passes through. Anything else gets the fixed string. The raw message goes in dev-only `details`. The WorkflowErrors that escape `execute()` are the pre-execution ones (SA D-4 analysis): pilot disabled (handled at `:331`), no steps (`WorkflowPilot.ts:338`), parser validation (`WorkflowParser.ts:42`), pre-flight (`:457`), and after RC-1 the execution-quota error (`StateManager.ts:157`). A code comment at the catch records the invariant (RC-2) |
| L-2 | `:421` AgentKit catch (live) | `error: error.message \|\| 'AgentKit execution failed'` | `error: 'AgentKit execution failed'`, raw message in dev-only `details` |
| L-3 | `:842` running check (queue, dead) | `details: runningError.message` | dev-guarded, `success: false` |
| L-4 | `:880` create record (queue, dead) | `details: executionError?.message` | dev-guarded, `success: false` |
| L-5 | `:917` enqueue (queue, dead) | `details: queueError.message` | dev-guarded, `success: false` |
| L-6 | `GET :1200` | `details: error.message` | dev-guarded, `success: false` |
| L-7 | `GET :1217` (live: every call reaches it today, F-1) | `message: error.message` | `details`, dev-guarded, `success: false`. `error: 'Internal server error'` stays |

All use the CLAUDE.md pattern `details: process.env.NODE_ENV === 'development' ? … : undefined`. The server-side logs already carry `{ err }` at each site, so nothing is lost for debugging. The queue branch is never entered in development (`:812`), so its `details` can never show. The standard guard is kept there anyway, so every site in the file follows one greppable rule (D-3).

Not leaks, so unchanged: `:174-176`/`:183` (`executionCheck.reason` is a fixed sentence written for the user), `:1000` (goes to the DB log, not the client), `:805` (a rethrow, so Next returns its own generic 500).

### 5.3 The 401

`:85` becomes `{ success: false, error: 'Unauthorized' }`. The other error bodies in the file that lack `success: false` are recorded in F-5, not changed (D-5).

---

## 6. Files to create / modify

| File | Action | Reason |
|---|---|---|
| `lib/validation/run-agent-schema.ts` | modify | Remove `user_id` and its comment. Add a header paragraph saying why it is not declared (S-1) |
| `app/api/run-agent/route.ts` | modify | 5.1, 5.2 (with the RC-2 comment), 5.3. Imports `WorkflowError` from `@/lib/pilot/types` (not `@/lib/pilot`, which the route test mocks) |
| `lib/pilot/StateManager.ts` | modify | RC-1: the execution-quota throw becomes `new ExecutionError(<same message>, undefined, { reason: 'execution_quota_exceeded' })`, like the `pilot_disabled` precedent (`WorkflowPilot.ts:240`). Message text byte-identical |
| `app/api/run-agent/__tests__/runAgentBoundary.guard.test.ts` | **create** | RC-4 source guard (section 7) |
| `app/api/run-agent/__tests__/route.test.ts` | modify | Section 7 |
| `lib/validation/__tests__/run-agent-schema.test.ts` | modify | "keeps every declared field" drops `user_id`. New: `'user_id' in RunAgentRequestSchema.shape` is false, and a body `user_id` (another id, or `null`) parses and is dropped. Row 10 keeps parsing |
| `lib/repositories/__tests__/userSubscriptionsWriteLockdown.qa.test.ts` | modify (comment only) | `:186` said "The body does carry `user_id: provided_user_id`", which went stale. The two `not.toMatch` assertions stay as a second net for the credit calls |

None of these files has a `console.*` call (counted: 0 in each, `StateManager.ts` included), so CLAUDE.md § Logging adds nothing. `lib/hooks/useAgentExecution.ts` (9 `console.*`) is deliberately not touched (D-2).

---

## 7. Tests

### 7.1 The source guard (RC-4, replaces T-Q1, T-Q2 and T-E2)

`app/api/run-agent/__tests__/runAgentBoundary.guard.test.ts`. CRLF is normalised, comments are stripped with `stripComments`, and values are cut on the `blankStringLiterals` scaffold (`tests/helpers/source-scan.ts`).

| # | Asserts |
|---|---|
| B-1 | `route.ts` names none of `provided_user_id`, `executionUserId`, `parsed.data.user_id`, `body.user_id` |
| B-2 | There is exactly one `addManualExecution(` call, and its second argument is `user.id` |
| B-3 | Every `user_id:` value in the file is `user.id`. One named exception: `agent.user_id` on the agent object handed to the engine (`pilotAgent`), which appears exactly once. The agent was loaded with `findById(agent_id, user.id)`, and the guard asserts that call is present (deviation DV-1) |
| B-4 | No `NextResponse.json` body has `<x>.message` in `error`, `message` or `details` unless the value starts with the `process.env.NODE_ENV === 'development'` guard. One exception: the pilot catch's `error`, in the exact form `isEngineError && error.message ? error.message : '…'`, and the guard asserts that `isEngineError` is bound to `instanceof WorkflowError`. The audit `details:` is not a response body, so it is not scanned |
| B-5 | The 401 has the standard shape. In `StateManager.ts`, the quota message is thrown by `new ExecutionError(`, still contains "Upgrade your plan to continue running agents.", and carries `reason: 'execution_quota_exceeded'` (RC-1's source assertion) |

The header says the queue branch is dead and why the rule is pinned by source rather than by a test that forces its way in.

### 7.2 The route test

The repository mocks now record construction **and** take per-test methods (`Object.assign` from an `impl` map). No method that the real classes lack is mocked: the queue branch is not exercised (RC-4). The seven boundary tests keep their assertions; one is new (T-E1).

| # | Test | Setup | Asserts |
|---|---|---|---|
| T-E1 | The 401 body | no session | `toEqual({ success: false, error: 'Unauthorized' })` |
| T-E3 | L-2 | agent without steps, `runAgentKit` rejects `Error(MARKER)` | prod: the body equals `{ success: false, error: 'AgentKit execution failed', agentkit: true }` and has no marker. Dev: `details` is the marker |
| T-E4a | RC-6 | agent with `pilot_steps`, `pilot_enabled` true | the `profiles` read goes through a mocked `from().select().eq().single()` chain (called once). `execute` receives `_user_timezone` from that row, so the path is not passing because of a caught TypeError |
| T-E4b | L-1, a pre-flight `ValidationError` | `execute` rejects it | its message is the `error`, with no `details` in prod |
| T-E4c | RC-1, the quota `ExecutionError` | `execute` rejects it with the StateManager text | the `error` is the text verbatim, and contains `'execution limit'` and `'Upgrade your plan'` |
| T-E4d | L-1, a plain `Error('Failed to create workflow execution: MARKER')` | — | prod: `{ success: false, error: 'Workflow pilot execution failed', pilot: true }`, no marker |
| T-E4e | the same in development | — | `details` contains the marker |
| T-E5 | L-7, RC-5 | `createAuthenticatedServerClient` rejects `Error(MARKER)` | prod: `{ success: false, error: 'Internal server error' }`, no marker. Dev: `details` is the marker, and there is no `message` key |

Every seam is mocked at module level (`@/lib/supabaseServerAuth`, `@/lib/supabaseServer`, the repositories, `CreditService`, `@/lib/pilot`, the queue, AgentKit, the legacy runner, PDF, intensity, audit). `@/lib/pilot/types` is imported for real: it has only type imports, so the error classes reach nothing.

### 7.3 Other suites that read this route or StateManager

| Suite | Effect |
|---|---|
| `lib/pilot/__tests__/noCallerControlledDebugPath.guard.test.ts` | Reads `route.ts` for `RunAgentRequestSchema.safeParse(` and the `execute()` positions. Neither changed. Run, no edit |
| `lib/repositories/__tests__/userSubscriptionsWriteLockdown.qa.test.ts` | Comment only. Also reads `StateManager.ts` (its `executionService` calls are unchanged). Run |
| `lib/repositories/__tests__/userSubscriptionsWriteLockdownMigration.test.ts`, `paymentTablesWriteLockdownMigration.test.ts` | Pin `new CreditService(supabaseServer)`, unchanged. Run, no edit |
| `app/api/run-agent-sandbox/__tests__/route.test.ts`, the schema test | Run |
| `npx jest lib/pilot` | The `v6-pipeline` skill § 9.2 for a runtime change. No suite there imports `StateManager` directly (grep); the run covers anything that reaches it through `WorkflowPilot` |

---

## 8. Verification

Outputs go to the session scratchpad folder `f8-2/` (`C:/Users/Barak/AppData/Local/Temp/claude/3e631436997d9a5c/9e37608a-7ad9-412d-988e-481fd06d2202/scratchpad/f8-2/`, written with forward slashes on purpose: a backslash followed by hex breaks the Tailwind scan).

| # | Check | Done when |
|---|---|---|
| V-1 | **Baseline, before editing:** `rm -rf .next/types`, then `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p tsconfig.json` → `tsc-baseline.txt` | Taken at planning time, see section 8.1 |
| V-2 | The same command after editing → `tsc-after.txt`. Filter both to the touched files and diff | No new error in a touched file. The run ended with diagnostics and no V8 stack trace (no OOM). It reports semantic `TS2xxx` errors, which proves the semantic pass ran (a parse error elsewhere would skip it) |
| V-3 | `npm run build` with the CI placeholder env from `.github/workflows/build.yml:140-150` | Exit 0 |
| V-4 | `NODE_OPTIONS=--max-old-space-size=6144 npm run typecheck:bos-llm` | Clean. The slice touches no BOS file, so this only proves nothing broke |
| V-5 | `npx jest` on the suites in 7.3 plus the route, guard and schema tests, and `npx jest lib/pilot` | All pass. Mutation check (RC-4): restore the body `user_id` read and the guard goes red; restore the files from a snapshot and verify with `cmp` |
| V-6 | `npm run test:authz-guard` | Passes. No admin route is touched |
| V-7 | `npx eslint` on the touched files, and `npm run lint:hooks` | No new error |

**Full or scoped typecheck: full.** A scoped run (a temporary tsconfig listing only the touched files) would still type-check everything they import, so it saves little time. It would also not be the same command as the baseline, so the diff would compare unlike runs. The full run also catches any importer of the changed `RunAgentRequest` type (there is none today: grep), and it is the only form whose "semantic pass ran" check means anything.

### 8.1 Baseline (V-1)

Taken on `838ea65f`, before any edit, after deleting `.next/types`. Files in the scratchpad folder: `tsc-baseline.txt`, `touched-baseline.txt`, `jest-baseline.txt`, `eslint-baseline.txt`.

| Measure | Value |
|---|---|
| Completed | Yes. It ended with diagnostics and `exit=2`. There was no heap or V8 trace (grep: 0), so it did not OOM |
| Total `error TS` | 1,839 (1,401 `TS2xxx`, so the semantic pass ran) |
| In the files this slice touches | **5, all in `app/api/run-agent/route.ts`:** TS2339 `create` at `:476` and `:860`, `findRunningByAgentId` at `:837`, `findForStatusQuery` at `:1191` (these confirm A-5), and TS2345 at `:691` (`updateLogs` given a logs object where it expects `Partial<Execution>`, F-1 (3)). None in the schema or the tests |
| Jest, the 7 suites in 7.2 | 7 passed, 119/119 |
| ESLint, the 5 files | 0 errors, 21 warnings |

After the edit, `:837`, `:860` and `:1191` stay as TS2339. Fixing them is F-1, not this slice. V-2 passes if the touched-file set is these 5 (line numbers may shift) and nothing new.

---

## 9. Observed, out of scope

| # | Finding | Same bug as OF-1? | Proposed owner |
|---|---|---|---|
| F-1 | **High, live.** `ExecutionRepository.create`, `findRunningByAgentId` and `findForStatusQuery` were deleted in `eb223116` (2026-04-10), but the route still calls them. (1) Some runs reach `executionRepository.create` (`:476`) and throw a `TypeError`, and the catch at `:794` skips the post-run bookkeeping after it. Which runs, and the effect, are in the billing follow-up slice (tracked privately). (2) Every `GET` (`AgentList.tsx:336`, `:660`) throws at `:1191` and returns 500, so the history and running badge never load. (3) `executionRepository.updateLogs` (`:691`) passes the logs object as the **row patch** (`.update(logs)`, `ExecutionRepository.ts:201-203`). Its keys are not columns, so the update fails, is logged and is ignored. The pilot's adjusted-token figures are never stored, and the response falls back to raw tokens (`:742-752`). tsc reports all of this (TS2339 and TS2345, section 8.1), and `next.config.js` ignores it. This slice deliberately leaves `executionRepository.create` and the 5 tsc errors in `route.ts` untouched | No. A repository regression | TL: raise with the user. The billing follow-up slice (tracked privately), using the `new-repository` skill. Needs a live-data check |
| F-2 | `GET /api/run-agent` never authenticates. It relies on RLS through the cookie client and passes no `user_id` filter (`:1187-1195`, rule 4) | No. Missing gate | With F-1 |
| F-3 | `/api/cron/process-queue` runs a job as `job.user_id` without checking that the agent belongs to that user (`:192-196`). The signature protects the payload, not its truth. Defence in depth would run as `agent.user_id`, or refuse a mismatch | Same chain, consumer end. Not exploitable without a publisher | S11.9 (the queue decision) |
| F-4 | `runAgentKit` puts `Execution failed: ${error.message}` into `response` (`lib/agentkit/runAgentKit.ts:972`), and the route returns it as `message` on a 200 (`:758`). Provider error text reaches the client by that path | No. Same leak class as OF-4, in `lib/` | TL. It changes a shared executor, so not here |
| F-5 | Error bodies in this route still without `success: false`: `:173`, `:182` (403), `:201` (404), `:828`, `:831` (400), `:848` (409), `:1150` (500), `GET :1174`, `:1182` (400) | No | TL, low. Additive whenever the route is next touched |
| F-6 | `lib/hooks/useAgentExecution.ts` and `lib/agentRunner.ts` have no importer | No | TL: delete with S11.9 or a cleanup slice |
| F-7 | Rule 1: `supabase.from('profiles')` at `:260-264` | No | Recorded per the brief |

### 9.1 Sibling run and queue routes

| Route | Identity source | Same bug? |
|---|---|---|
| `app/api/run-agent-stream/route.ts:43`, `:54` | Session. The body has only `execution_id`, `session_id`, `agent_id`. Reads `workflow_executions` through the anon-key cookie client with no `user_id` filter (`:77-84`, RLS only). 17 `console.*` | No. Rule 4 and logging only |
| `app/api/run-agent-sandbox/route.ts:36`, `:100` | Session (`user.id`) | No |
| `app/api/agent-stream/route.ts:173` | Session for every write (`:208`, `:235`, `:261`, `:298`, `:319`) | No |
| `app/api/agent-chains/run/route.ts:31`, `:41`, `:72` | Session | No |
| `app/api/run-scheduled-agents/route.ts:76-85` | Cron secret, fail-closed. No longer dispatches through QStash | No |
| `app/api/run-scheduled-agents-direct/route.ts:71`, `:126`, `:145` | `agent.user_id` from the DB | No |
| `app/api/sentinel/webhook/[agentId]/route.ts:240`, `:361` | `agent.user_id` from the DB. The anonymous trigger is the separate Sentinel item | No |
| `app/api/v6/execute-test/route.ts:18-25` | Session plus `requireAdmin`. `body.user_id` was removed by the sweep | No (already fixed) |
| `app/api/cron/process-queue/route.ts:165` | `job.user_id` from a signed payload | The consumer end of OF-1 (F-3) |
| `lib/queues/qstashQueue.ts:73` `addManualExecution` | Whatever its caller passes. The only live caller is `run-agent:886`. Also called by `agentQueue.add` (`qstashQueue.ts:303-311`, no importer) and two `scripts/`, none of them live (SA FC-7) | The publisher of OF-1, fixed here |

Seen in the grep but not run or queue routes, so not assessed in depth:
- Some `app/api/agents/**` routes still take identity from a request header. They are already tracked as Slice B of [IDENTITY_SWEEP_WORKPLAN.md](/docs/workplans/IDENTITY_SWEEP_WORKPLAN.md) and are a different vector, so they are not assessed here.
- `app/api/v6/compile-workflow/route.ts:130` passes `body.userId` to the compiler. `v6/generate-semantic-grounded/route.ts:208` requires `body.userId`. Neither runs or enqueues an agent.

---

## 10. Task list

| # | Task | Status |
|---|---|---|
| T-0 | SA reviews this workplan: APPROVED WITH CHANGES, RC-1 to RC-8 | ✅ |
| T-1 | V-1 baseline | ✅ (section 8.1) |
| T-2 | Schema: drop `user_id`, update the schema test | ✅ |
| T-3 | Route: 5.1 (identity), 5.2 (L-1 to L-7, RC-2 comment), 5.3 (401) | ✅ |
| T-3b | RC-1: `StateManager.ts` quota throw becomes an `ExecutionError`, text byte-identical | ✅ |
| T-4 | Route test: the mock refactor and T-E1, T-E3, T-E4a to T-E4e, T-E5 (RC-5, RC-6). T-Q1, T-Q2, T-E2 dropped per D-6 | ✅ |
| T-4b | RC-4 source guard `runAgentBoundary.guard.test.ts`, mutation-checked | ✅ |
| T-5 | The stale comment in `userSubscriptionsWriteLockdown.qa.test.ts:186` | ✅ |
| T-6 | V-2 to V-7, including the guard mutation check | ✅ (Implementation Notes) |
| T-7 | Hand to SA (code review), then QA | ⬜ |

---

## 11. Decisions for SA

| # | Decision | Dev recommendation |
|---|---|---|
| D-1 | Drop `user_id` from the schema, or keep it accepted and ignored | **Drop.** Zod strips it, so no sender gets a new 400. Kept-and-ignored leaves a typed field that invites reuse. (Corrected per SA FC-8: the local tsc error on `parsed.data.user_id` is not a guard, because no CI job type-checks this file. The RC-4 source guard is the pin.) `.strict()` stays rejected (F8-1 D-1: `AgentRunForm` sends `user_prompt`) |
| D-2 | Also stop `lib/hooks/useAgentExecution.ts` sending `user_id: null` | **No.** Nothing imports the hook (F-6), D-1 makes the field inert, and editing the file pulls its 9 `console.*` calls under CLAUDE.md § Logging for no behaviour change |
| D-3 | Fix the queue branch's identity and leaks, but keep the branch (it is dead, A-4) | **Yes.** Removing it is FU-D6f-a / S11.9, which the user parked. Use the standard dev guard even where development cannot reach (L-3 to L-5), so the whole file follows one rule |
| D-4 | L-1, the pilot 500: (a) leave as is, (b) always a fixed string, (c) pass through only the engine's own `WorkflowError` messages | **(c).** The WorkflowErrors that escape `execute()` are only the pre-execution ones (corrected per SA RC-2): pilot disabled (handled at `:331`), no steps (`WorkflowPilot.ts:338`), parser validation (`WorkflowParser.ts:42`), pre-flight (`:457`), and after RC-1 the execution-quota error (`StateManager.ts:157`). Those describe the owner's own agent and are what the owner needs to see. Anything else (a DB error from `createExecution`, a `TypeError`) is internal. (b) would hide the pre-flight message from owners. (a) leaves a leak. `instanceof ExecutionError` already has precedent (`WorkflowPilot.ts:1918`) |
| D-5 | Align only the 401 (as briefed), or every non-standard error body in the file | **Only the 401, plus the bodies 5.2 already rewrites.** The rest is F-5 |
| D-6 | The queue tests reach the branch through an executor mocked to resolve `undefined`, and repository methods the real class lacks (7.1) | **Accept**, with the header note. It pins the identity source for any future wiring. The alternative, a source scan for `provided_user_id`, proves less than D-1's compile error plus T-Q1 |

---

## 12. Open questions for the user

| # | Question | Dev recommendation |
|---|---|---|
| Q-1 | ~~Only if SA rules D-4 (b)~~ | **Withdrawn** by SA: D-4 is (c), and RC-1 keeps the quota message |

F-1 went to the user through TL. The answer is recorded in the Implementation Notes.

---

## SA Review Notes

### SA Review (workplan)

**Reviewed by SA — 2026-11-29**, on `838ea65f`
**Status:** 🔄 Approved with changes. RC-1 to RC-8 go into the workplan before code starts. No second SA pass is needed unless the Dev disagrees with a ruling

#### Fact check

| # | Claim | Verdict | Evidence |
|---|---|---|---|
| FC-1 | The queue branch is unreachable | ✅ Confirmed | Pilot runs only when `shouldExecute` is cleared (`:325`). Otherwise AgentKit always runs (`:350`). `runAgentKit` catches its own errors and returns a result (`runAgentKit.ts:970`). `pilot.execute` returns an object or throws (`WorkflowPilot.ts:984`, `:1142`). So `executionResult` is always truthy at `:429`, and the block returns at `:756` / `:798` or rethrows at `:805`. `:809` onward and the legacy path never run |
| FC-2 | `ExecutionRepository` has no `create`, `findRunningByAgentId`, `findForStatusQuery` | ✅ Confirmed | Removed in `eb223116` (the diff deletes all three). No later commit adds them back, and `lib/repositories/index.ts:9` re-exports the same class |
| FC-3 | The consumer runs as `job.user_id` with that user's connections and output | ✅ Confirmed | `process-queue/route.ts:192-196`, `:274-283`; `runAgentWithContext.ts:250-256`; `PluginCoordinator.ts:123` |
| FC-4 | No live sender sends `user_id` | ✅ Confirmed | All 12 `fetch('/api/run-agent'` sites were read. Only `lib/hooks/useAgentExecution.ts:158` sends it, and nothing imports that hook. The `user_id` hits in `useAgentSandbox.ts:880` and `PilotTestButton.tsx:63` are direct table writes, not this body |
| FC-5 | The 401 change breaks no caller | ✅ Confirmed | No caller branches on the 401 body. Those that read it use `.error`, which stays `'Unauthorized'` |
| FC-6 | §4.1: "No client matches any specific error string from this route" | ❌ **Wrong** | `app/v2/agents/[id]/run/page.tsx:425` and `:1033` match `'execution limit'`, `'Upgrade your plan'`, `'quota'` and `'insufficient'` in the displayed `error`, and on a match show **Go to Billing**. That page reads `parsedError.error` from this route (`:757`). See D-4 |
| FC-7 | §9.1: `run-agent:886` is the only caller of `addManualExecution` | ⚠️ Nearly | There is also `agentQueue.add` (`lib/queues/qstashQueue.ts:303-311`), which nothing imports, and two `scripts/`. None of them is live, so the conclusion stands |
| FC-8 | D-1: once the field is gone, `parsed.data.user_id` "no longer compiles", so the read cannot drift back silently | ⚠️ Overstated | No CI job type-checks this file. `next.config.js:45` sets `ignoreBuildErrors`, and `typecheck:bos-llm` is scoped to BOS. The route already carries 5 tsc errors that nothing blocks. The compile error is a local signal only, not a guard (RC-4) |

#### Rulings

| # | Ruling | Reason |
|---|---|---|
| D-1 | ✅ **Approve** (drop the field). Remove the "cannot drift back" argument (FC-8) | Stripping keeps the hook body parsing, and `.strict()` stays rejected per F8-1 D-1. RC-4 is the real pin |
| D-2 | ✅ **Approve** (do not touch the hook) | It has no importer, and D-1 makes the field inert. Deleting it belongs to F-6 |
| D-3 | ✅ **Approve** | One greppable rule for the whole file. Removing the branch stays with S11.9, which the user parked |
| D-4 | ✅ **Approve (c), with RC-1 and RC-2** | See the D-4 analysis below |
| D-5 | ✅ **Approve** | This matches the brief. F-5 records the rest |
| D-6 | ❌ **Reject.** Replace it with a source guard (RC-4) | See the D-6 analysis below |

**D-4 analysis.** WorkflowError messages are **not** free of provider or database text in general. Step-time errors embed it: `ApprovalTracker.ts:105` and `:256` (database `error.message`), `StepExecutor.ts:1066` (the plugin's `result.error`), `ConditionalEvaluator.ts:153`, `WorkflowPilot.ts:2011`. Option (c) is safe today for a structural reason. `execute()` assigns `executionId` at `WorkflowPilot.ts:482`, before the step try at `:699`. That try's catch returns a result. Its only rethrow (`:1019`, `!executionId`) is unreachable. So the only WorkflowErrors that reach the route's catch are the pre-execution ones. Those are pilot disabled (handled at `:331`), no steps (`:338`), parser validation (`WorkflowParser.ts:42`) and pre-flight (`:457`). All four describe the owner's own agent. Plain Errors that reach the same catch include `StateManager.ts:229` (`Failed to create workflow execution: <database text>`, a real leak that (c) fixes) and **`StateManager.ts:157`**, the execution-limit message: "You've reached your execution limit (…). Upgrade your plan to continue running agents." The route's credit pre-check does not cover the execution quota, so that message is live. Under (c) as written it would turn into "Workflow pilot execution failed", and the run page would lose both the message and its billing button (FC-6). That would be a user-visible regression the slice was not asked for. A safe default exists, so this does **not** become a user question: keep the message reaching the client (RC-1). **Q-1 is withdrawn.** (c) keeps the pre-flight message, and RC-1 keeps the quota message.

**D-6 analysis.** `runAgentKit` cannot resolve `undefined`: it is typed `Promise<AgentKitExecutionResult>` and catches internally. The mocked `create` and `findRunningByAgentId` do not exist on the real class. So T-Q1, T-Q2 and T-E2 would run a branch that cannot be entered, against a repository that does not exist, and the branch would crash at its first repository call. A green "queues as the session user" test there misleads the next reader into thinking the queue works. It also pins nothing durable: S11.9 has to rewrite those calls to wire the queue back in, so these mocks would be discarded. A source guard pins the actual requirement, which is that no body value is an identity source, and CI runs it. The suite already has this pattern: `noCallerControlledDebugPath.guard.test.ts`, and `userSubscriptionsWriteLockdown.qa.test.ts:181-189` for the same property on `CreditService`.

**Typecheck ruling.** Leave the TS2339s at `:837` and `:860`, and also those at `:476` and `:1191` and the TS2345 at `:691`. They cannot be fixed without restoring `ExecutionRepository.create` / `findForStatusQuery` or changing `updateLogs`. That is F-1's work, in the billing follow-up slice (tracked privately). Restoring `create` changes live post-run behaviour, which the user has not decided on. Fixing the queue-branch errors would also mean choosing repository methods for a branch that S11.9 will redesign. One goal per PR: V-2 passes as written (these 5, shifted lines allowed, nothing new). The new import must add no error (RC-1 touches `StateManager.ts`, so it joins the touched-file filter).

**Scope.** Nothing in the plan goes past OF-1, OF-4 and the 401. RC-1 adds a one-line change in `lib/pilot/StateManager.ts`. It is not new scope: without it, S-2 would regress a user-facing message. It changes the error class only, and the message text stays byte-identical. No caller of `pilot.execute` checks error classes (grep: the only `instanceof ExecutionError` is `WorkflowPilot.ts:1918`, on the resume path). No V6 phase is involved, so CLAUDE.md rule 8 needs only the acknowledgement in §2. `StateManager.ts` has 0 `console.*`.

#### Required changes

| # | Change |
|---|---|
| RC-1 | **Keep the quota message.** In `StateManager.ts:157`, throw `new ExecutionError(<same message>, undefined, { reason: 'execution_quota_exceeded' })`, mirroring the `pilot_disabled` precedent (`WorkflowPilot.ts:240`). The `instanceof WorkflowError` allowlist then passes it. Add the file to §6, and amend the §2 sentence "Nothing in `lib/pilot/` … changes". T-E4 gains two cases. First, that `ExecutionError` with the quota text is shown verbatim. Second, a plain `Error('Failed to create workflow execution: <marker>')` is replaced, with the marker only in dev `details`. Add a source assertion that the quota throw in `StateManager.ts` is an `ExecutionError` |
| RC-2 | **Write down the invariant D-4 relies on.** A code comment at the L-1 catch should say: only pre-execution WorkflowErrors escape `execute()`; step-time errors, which can carry plugin or database text, come back inside the result; if `execute()` ever rethrows step errors, this allowlist must narrow. Correct D-4's list of escaping errors to the four above, plus the quota error after RC-1 |
| RC-3 | Fix FC-6 in §4.1: name the run page's string match, and state that no L-x rewrite changes a string it matches (only L-1 and the quota message reach it) |
| RC-4 | **Replace T-Q1, T-Q2 and T-E2 with a source guard on `route.ts`.** Strip comments first, and normalise `\r\n` before scanning: CRLF checkouts on Windows break literal-newline scans. It must assert that (a) there is no `provided_user_id`, `executionUserId`, `parsed.data.user_id` or `body.user_id`; (b) the second argument of `addManualExecution(` is `user.id`; (c) every `user_id:` value in the file is `user.id`; (d) no `NextResponse.json` body carries `<x>.message` in `error`, `message` or `details` unless it is behind the `NODE_ENV === 'development'` guard (the audit `details:` at `:712` is not a response body). The schema test asserts that `'user_id' in RunAgentRequestSchema.shape` is false, as well as the strip case. Drop the fictional repository methods from the mock refactor. Keep a header note saying the queue branch is dead and why it is pinned by source. V-5's mutation becomes: restore the body `user_id` read, and the guard goes red |
| RC-5 | T-E5: reach the GET catch with a marker error thrown by a mocked seam (for example, `createAuthenticatedServerClient` rejects), not with the missing `findForStatusQuery`. Otherwise F-1's bug becomes a precondition of the test |
| RC-6 | T-E3 and T-E4: give the mocked server client a `from()` chain for the `profiles` read (`:260-264`). Without one, the pilot path proceeds only because a `TypeError` was caught, which is a test passing because a call failed. Every seam stays mocked at module level. `@/lib/pilot/types` holds only type imports, so importing it for the error classes reaches nothing |
| RC-7 | Fix FC-7 and FC-8 in §9.1 and D-1 |
| RC-8 | Public repo: SA edited the Overview, §3, the F-1 cell and the §9.1 `x-user-id` bullet to remove walkthrough-style wording and the list of AgentKit triggers. Do not reintroduce them in code comments, tests, the PR body or commit messages |

#### F-1 core claim

✅ **Confirmed from the code path.** The detail is held for the billing follow-up slice (tracked privately) and is not repeated in this public doc. Not ruled on here (F-1, F-2, F-4, F-6, F-7 go to the user).

### Approval

[x] Workplan approved with RC-1 to RC-8. Proceed to implementation once they are applied

### SA Code Review

**Code Review by SA — 2026-11-29**, `git diff 838ea65f` plus the new guard file, uncommitted on `fix/run-agent-body-user-id`
**Status:** 🔄 **APPROVED WITH FIXES.** The code is approved for QA as it stands. Finding CR-1 (doc text only) blocked the commit and is now resolved. CR-2 is optional

#### RC-1 to RC-8

| RC | Verdict | Evidence |
|---|---|---|
| RC-1 | ✅ | `StateManager.ts:163-167` throws `new ExecutionError(<text>, undefined, { reason: 'execution_quota_exceeded' })`. SA compared the template literal with the one on `838ea65f` and it is byte-identical. Import at `:19`. T-E4c and T-E4d exist (`route.test.ts`), B-5 is the source assertion |
| RC-2 | ✅ | The comment at `route.ts:337-354` states the invariant and the narrowing condition |
| RC-3 | ✅ | §4.1 last bullet |
| RC-4 | ✅ | `runAgentBoundary.guard.test.ts` covers (a) to (d), normalises CRLF and strips comments. Schema test `'user_id' in RunAgentRequestSchema.shape` plus the strip cases. The fictional repository methods are gone from the mock. The header note is present |
| RC-5 | ✅ | T-E5 rejects `createAuthenticatedServerClient` with the marker |
| RC-6 | ✅ | T-E4a asserts that `profileRow` is called once and that `_user_timezone` reaches `execute` |
| RC-7 | ✅ | §9.1 `addManualExecution` row, D-1, §5.1 |
| RC-8 | ✅ Code and tests clean; the doc is clean after CR-1 | No code comment, test name or test text describes the out-of-scope finding, the path selection or any exploitation step (SA grepped every added line). This workplan still does: see CR-1 |

#### Standards

| Rule | Verdict |
|---|---|
| Rule 2 (Zod) | ✅ POST is unchanged from F8-1. `user_id` is now undeclared and stripped (default `z.object` mode; no `.passthrough()`). Nothing imports `RunAgentRequest` (grep) |
| Rule 3 (Pino) | ✅ 0 `console.*` in each of the 8 touched files |
| Rule 4 | ✅ No new query. Every `user_id:` value in `route.ts` is `user.id` except `:294` (DV-1) |
| Rule 6 | ✅ No new `any`. `error?.message` sits in the existing `catch (error: any)` blocks |
| Error Response Format | ✅ All 7 L-x sites use `details: process.env.NODE_ENV === 'development' ? … : undefined` with `success: false`. The 401 is standard |
| No network | ✅ The touched suites, run with `NO_NETWORK_RECORD_DIR` set, recorded 0 refusals. Every seam is mocked at module level |
| V6 Work Protocol (RC-1) | ✅ Runtime phase, error class only, no plugin-specific logic. Principle 2 (typed error). No WP or open item covers it. The record in the Implementation Notes is adequate |

#### D-4 (c): safety check

- **Only `WorkflowError` passes.** `route.ts:355` reads `error instanceof WorkflowError`, imported from `@/lib/pilot/types`. That is the same module `WorkflowPilot.ts:30` and `StateManager.ts:19` throw from, so the class identity matches. `types.ts` has only `import type` lines (`:35-39`).
- **The quota error** is an `ExecutionError` with byte-identical text. Its catch at `StateManager.ts:177-180` rethrows the same object. `run/page.tsx:425` and `:1033` match `'execution limit'` and `'Upgrade your plan'` in `parsedError.error` (`:757`). The route passes the text verbatim (T-E4c).
- **Nothing else that a page matches was hidden.** The plain Errors that can still escape `execute()` are internal: `createExecution`'s insert error (`StateManager.ts:237`), throws from structural repair, SystemConfig and the parser's `visualize`, and the awaited audit write on the disabled path. On a pilot 500, all of the callers in §4.1 showed `error` raw before this change and show `'Workflow pilot execution failed'` after it. That is the OF-4 fix itself. None of these errors carried `'execution limit'`, `'Upgrade your plan'`, `'quota'` or `'insufficient'`. `ExecutionService.getExecutionQuota` returns a default and does not throw. The `'… quota: …'` throws at `ExecutionService.ts:93` and `:206` are never called from this path. So the billing button is lost for no case except a database error, which it should never have matched. The pre-flight, no-steps and parser messages are `ValidationError` and still pass.
- **L-2 (AgentKit):** `runAgentKit` catches internally from `:345`. The awaits before that (memory config, run number, audit) are internal failures. A fixed sentence for those is correct.

#### Deviations

| # | Ruling |
|---|---|
| DV-1 | ✅ **Accepted.** `route.ts:199` is the route's only agent load: `agentRepository.findById(agent_id, user.id)`. `AgentRepository.ts:64-72` applies `.eq('user_id', userId)` and `.neq('status','deleted')` on the cookie client. `agent` is a `const` and is never reassigned (grep), so `pilotAgent.user_id` at `:294` is always the session user's own id |
| DV-2 | ✅ **Accepted**, with CR-2 |
| DV-3 | ✅ **Accepted.** `toEqual` on the production bodies is stronger, and it pins `success: false` |

#### SA mutation spot-check (item 5)

SA took a snapshot of `route.ts` (sha256 `96f02960…c32c4`) and applied each mutation on its own:

| # | Mutation (not in Dev's M-1 to M-5) | Result |
|---|---|---|
| SA-M1 | L-2 `error:` becomes a template literal with `${error?.message}` interpolated | **Red**: B-4, 1 failed. The scaffold keeps `${…}` as code, so interpolation cannot hide a leak |
| SA-M2 | `const isEngineError = error instanceof WorkflowError \|\| error instanceof Error;` | **Guard green**, `route.test.ts` red (2 failed: T-E4d, T-E4e). See CR-2 |

After each run, SA restored the file from the snapshot. `sha256sum -c` and `cmp` both passed, and `git status` is the same as before the review.

#### Other checks

- **Item 6, callers of the class change.** `createExecution` is called only at `WorkflowPilot.ts:482`, and no try wraps it inside `execute()`. Other class checks: `WorkflowPilot.ts:1918` (`instanceof ExecutionError`) and `:3131` (`.name === 'ExecutionError'`) are on step and resume paths and never see this throw. The `execute()` callers (`calibrate/resume`, `run-agent-sandbox`, `sentinel/webhook`, `v2/calibrate/batch`, `v6/execute-test`, `scheduledAgentRunner`, `DryRunValidator`) use `instanceof Error ? .message` or log the error. `ExecutionError` still passes `instanceof Error` and keeps `.message`, so they behave the same. `sentinel/webhook:374` matches only the disabled text. A grep of `app/`, `lib/` and `components/` for "execution limit" finds only the throw and the run page. No test asserted on the old class.
- **Item 7, quarantine.** `npx jest lib/pilot` gives 5 suites failed, 37 tests failed and 498 passed. The 5 are exactly the 5 `lib/pilot` entries in `.github/ci/jest-quarantine.json`: `StructuredTransforms`, `.wp33`, `.wp37`, `ConditionalEvaluator`, `.contains_any`. The touched set gives 8 suites, 143 of 143 passing.

#### Code Review Comments

| # | Where | Finding | Priority |
|---|---|---|---|
| CR-1 | This workplan: the §3 table, the §9 F-1 row, the "Typecheck ruling" paragraph, the "F-1 core claim" paragraph and the first paragraph of the Implementation Notes | **RC-8 was not met in the doc.** These passages gave more of the out-of-scope F-1 finding than RC-8 allows. ✅ **Resolved by SA on TL's word, 2026-11-29**, as items (a) to (e). Each passage now points to the billing follow-up slice (tracked privately). The doc still records that `executionRepository.create` and the 5 tsc errors in `route.ts` stay untouched on purpose. The PR body and commit message must follow the same rule | High (doc only), resolved |
| CR-2 | `app/api/run-agent/__tests__/runAgentBoundary.guard.test.ts:155` | The binding check is a substring match, so a widened allowlist still passes it (SA-M2). `route.test.ts` T-E4d and T-E4e catch the same mutation and run in the gate, so the property is held overall. To make the guard hold it alone, anchor the check, for example `expect(src).toMatch(/const isEngineError = error instanceof WorkflowError;/)` | Low (optional) |

#### Optimisation Suggestions

- `StateManager.ts:19` adds a second import from `./types` next to the `import type` block. `WorkflowPilot.ts:19-30` already does the same, so leave it.
- In development, the L-1 `details` repeats the `WorkflowError` text that `error` already shows. It is harmless.

#### Code Approved for QA: Yes

QA can start now. CR-1 is resolved. RM commits only after the user has seen the diff.

## Implementation Notes (Dev)

**Implemented 2026-11-29 on `fix/run-agent-body-user-id` at `838ea65f`. Not committed, not staged, nothing stashed, no `npm install`.** The user's answer on F-1 (via TL, verbatim): "F8-2 now, billing next (Recommended)". So F-1 goes to a separate billing slice after this one merges. This slice leaves `executionRepository.create`, the 5 pre-existing tsc errors in `route.ts` and the post-run path exactly as they were.

### What changed

| File | Change | Lines (`git diff --stat`, or `wc -l` for new files) |
|---|---|---|
| `lib/validation/run-agent-schema.ts` | `user_id` removed; header paragraph says why | 7 changed |
| `app/api/run-agent/route.ts` | 401 standard shape; `user_id` gone from the destructure; `executionUserId` gone, queue row and job use `user.id`; L-1 (WorkflowError allowlist + RC-2 comment), L-2 to L-7 dev-guarded with `success: false`; `WorkflowError` imported from `@/lib/pilot/types` | 72 changed |
| `lib/pilot/StateManager.ts` | RC-1: quota throw is `new ExecutionError(<same text>, undefined, { reason: 'execution_quota_exceeded' })`; value import of `ExecutionError` | 12 changed |
| `app/api/run-agent/__tests__/runAgentBoundary.guard.test.ts` | **new**: B-1 to B-5 (section 7.1) | 175 |
| `app/api/run-agent/__tests__/route.test.ts` | mock refactor; T-E1, T-E3, T-E4a to T-E4e, T-E5 (section 7.2) | 228 changed |
| `lib/validation/__tests__/run-agent-schema.test.ts` | `user_id` out of "keeps every declared field"; `shape` check; strip cases for another id and `null` | 19 changed |
| `lib/repositories/__tests__/userSubscriptionsWriteLockdown.qa.test.ts` | the stale comment at `:186`, assertions unchanged | 4 changed |

No new `console.*` (0 in every touched file). No new `any`: the route's existing `catch (error: any)` sites are unchanged.

### SA required changes

| RC | Done |
|---|---|
| RC-1 | ✅ `StateManager.ts` quota throw is an `ExecutionError`, the message template byte-identical (the diff changes `new Error(` to `new ExecutionError(`, adds the two trailing arguments, a comment and the import). T-E4c shows it verbatim, T-E4d hides a `Failed to create workflow execution: <marker>` plain Error. B-5 is the source assertion. §2 and §6 amended |
| RC-2 | ✅ The comment at the L-1 catch states the invariant and when the allowlist must narrow. D-4's list corrected |
| RC-3 | ✅ §4.1 names the run page's string match and says only L-1 / the quota message can reach it |
| RC-4 | ✅ Source guard B-1 to B-5. T-Q1, T-Q2, T-E2 and the fictional repository methods are gone. Schema test asserts `'user_id' in RunAgentRequestSchema.shape` is false plus the strip case. Header notes say why the queue branch is pinned by source |
| RC-5 | ✅ T-E5 reaches the GET catch through `createAuthenticatedServerClient` rejecting a marker |
| RC-6 | ✅ The mocked client has a `from().select().eq().single()` chain; T-E4a asserts the row was read once and its timezone reached `execute`, so no TypeError is being caught |
| RC-7 | ✅ §9.1 `addManualExecution` row (FC-7), D-1 and §5.1 (FC-8) |
| RC-8 | ✅ No exploitation detail, AgentKit trigger list or billing finding in code comments, tests, test names or this doc's new text. The old line under §12 that described F-1 is replaced by a pointer here |

### Deviations

| # | Deviation | Why |
|---|---|---|
| DV-1 | RC-4 (c) says every `user_id:` value is `user.id`. B-3 allows exactly one `agent.user_id`: the `pilotAgent` object handed to the engine (`route.ts:292` on the base) | That object copies the loaded agent, and the agent is loaded with `findById(agent_id, user.id)`, so it is the session user's own. Changing it to `user.id` would be a behaviour-neutral edit outside the brief. B-3 pins it to one occurrence and asserts the `findById(agent_id, user.id)` call is present, so a second or an unscoped load fails |
| DV-2 | B-4's one exception (the pilot catch) is matched by its exact source form `isEngineError && error.message ? error.message : '…'`, and the guard also asserts `isEngineError` is bound to `instanceof WorkflowError` | A looser pattern would let any `error: x && y.message ? …` through |
| DV-3 | The route test's guarded-path tests also assert the exact production body (`toEqual`) where it is small | Stronger than "marker absent", and pins `success: false` on L-1 and L-2 |

### V6 Work Protocol record (`v6-pipeline` skill § 4, § 9)

| Step | Result |
|---|---|
| Before: `V6_DOCS_INDEX.md` Tier 1, `V6_DESIGN_PRINCIPLES.md`, `V6_OPEN_ITEMS.md` | Read the Tier 1 order, the twelve principles' headings and Principle 2 in full. A grep of `V6_OPEN_ITEMS.md` and WEAK_POINTS for the quota error and `StateManager` finds nothing, so no open item or WP covers it. Principle 2 ("throw a typed error") is what RC-1 does |
| Phase | Runtime (`lib/pilot/StateManager.ts`), error class only. No IntentContract, binding, IR or compiler change, no plugin-specific logic |
| § 5 runtime invariants (WP-10, 13, 29..31, 42, 45, 50, 52, 54) | Untouched |
| § 9.1 tsc on touched files | Clean of new errors (V-2) |
| § 9.2 `npx jest lib/pilot` | 30/35 suites pass. The 5 failing suites (37 tests: `StructuredTransforms*`, `ConditionalEvaluator*`) fail **identically with `StateManager.ts` restored to HEAD** (A/B run, file restored, `cmp` OK). Pre-existing, unrelated |
| § 9.3 regression suite, § 9.4 smoke | Owed by QA, as in F8-1 (V-8). The change cannot alter a run that succeeds: it re-types one throw that already ended the run |
| After: WEAK_POINTS / OPEN_ITEMS / DESIGN_PRINCIPLES | Nothing to update: no WP was fixed or deferred, no new pattern |

### Verification

All outputs are in the scratchpad `f8-2/` folder.

| # | Result |
|---|---|
| V-2 tsc | Full run after the edit (`.next/types` deleted first) **before** any build: completed, `exit=2`, no heap/V8 trace, **1,839** errors (1,401 `TS2xxx`), the same as the baseline. Touched files (`StateManager.ts`, the guard and both tests included): the same **5** in `route.ts`, shifted to `:499`, `:714`, `:858`, `:885`, `:1225`; none in any other touched file. Whole-set diff with positions removed: only 5 `WorkflowOrchestrator.ts` messages differ, in the order tsc printed the members of one union type, so the errors are the same (`tsc-after.txt`, `tsc-diff.txt`) |
| V-3 build | `npm run build` with the `build.yml:140-150` placeholder env, run after V-2: `✓ Compiled successfully`, exit 0 (`build.txt`). The `DYNAMIC_SERVER_USAGE` log lines are the usual static-generation probes of other routes |
| V-4 `typecheck:bos-llm` | `NODE_OPTIONS=--max-old-space-size=6144`: 635 files in scope, 11 errors, **0 new**, passed, exit 0 (`bos-llm.txt`) |
| V-5 Jest, touched | 8 suites, **143/143** pass (`jest-after-touched.txt`; baseline 7 suites, 119/119) |
| V-5 Jest, `lib/pilot` | 535 tests: 498 pass, 37 fail, all pre-existing (above) |
| V-5 mutation | See below |
| V-6 `test:authz-guard` | 2 suites, 203/203 pass |
| V-7 `lint:hooks` | exit 0, no output |
| V-7 ESLint, touched files | 0 errors in every file. Warnings unchanged file by file against HEAD (`route.ts` 21 → 21, `StateManager.ts` 20 → 20, the rest 0 → 0; the new guard 0) (`eslint-compare.txt`) |

**Guard mutation check.** Snapshot taken (`sha256`), each mutation applied alone, then the guard run, then the file restored from the snapshot:

| # | Mutation | Guard |
|---|---|---|
| M-1 | The body `user_id` read restored (`user_id: provided_user_id` in the destructure, `provided_user_id \|\| user.id` as the queue user) | **Red**, 3 failed (B-1, B-2, B-3) |
| M-2 | L-3 back to `details: runningError.message` | **Red**, 1 failed (B-4) |
| M-3 | L-2 back to `error: error.message \|\| 'AgentKit execution failed'` | **Red**, 1 failed (B-4) |
| M-4 | The quota throw back to `new Error(` | **Red**, 1 failed (B-5) |
| M-5 | The queue row's `user_id: user.id` changed to `agent.user_id` | **Red**, 1 failed (B-3, second occurrence) |
| — | After restore | `sha256sum -c` OK for both files, `cmp` OK, guard 11/11 green (`mutation-guard.txt`) |

## QA Testing Report

**QA — 2026-11-29**, on `git diff 838ea65f` plus the untracked guard file, uncommitted on `fix/run-agent-body-user-id`
**Test mode:** full
**Strategy used:** A + B (Jest: schema, route, source guard, sandbox route, the F8-1 debug-path guard, the lockdown suites, `test:authz-guard`, `lib/pilot`), C (`npm run build`, `typecheck:bos-llm`, the V6 regression runner), D-lite (curl against a local `next dev` with the placeholder env. This slice has no browser flow)
**Focus:** api, security, pipeline (the one `lib/pilot` throw)
**Skipped:** a signed-in run against the dev server, and V6 regression Phase D. Neither can run with the placeholder env; reasons and substitute cover below. The full `tsc` was not repeated: Dev's V-2 stands, as the brief directed
**Input source:** prompt keywords (TL brief)

### Test Coverage

| # | Item | Result | Evidence |
|---|---|---|---|
| 1 | V-build: `npm run build`, CI placeholder env, `NODE_OPTIONS=--max-old-space-size=6144` | ✅ PASS | Exit 0, `✓ Compiled successfully`, 0 heap/V8/`Allocation failed` lines in the log. The route table lists `ƒ /api/run-agent`. The `DYNAMIC_SERVER_USAGE` lines are the usual static-generation probes of other routes |
| 2 | `npm run typecheck:bos-llm` (`NODE_OPTIONS=--max-old-space-size=6144`) | ✅ PASS | `635 files in scope, 11 errors, 0 new (230.9s)`, `passed`, npm exit 0, no OOM |
| 3a | Jest, touched and related: route test, boundary guard, schema test, sandbox route test, `noCallerControlledDebugPath.guard`, `userSubscriptionsWriteLockdown.qa`, `userSubscriptionsWriteLockdownMigration`, `paymentTablesWriteLockdownMigration` | ✅ PASS | 8 suites, **143/143**, exit 0. Includes B-1 to B-5, T-E1, T-E3, T-E4a to T-E4e, T-E5 and the schema's `does not declare user_id` plus both strip cases |
| 3b | `npm run test:authz-guard` | ✅ PASS | 2 suites, 203/203 |
| 3c | `npx jest lib/pilot` | ✅ PASS (no regression) | 35 suites: 30 pass, 5 fail (37 of 535 tests). The 5 are exactly the 5 `lib/pilot` entries in `.github/ci/jest-quarantine.json`: `StructuredTransforms.test`, `.wp33`, `.wp37`, `ConditionalEvaluator.test`, `.contains_any`. Same counts as Dev and SA |
| 4a | V-6: `POST /api/run-agent`, no session | ✅ PASS | Three bodies (a valid `agent_id`; one with `use_queue: true` and a body `user_id`; non-JSON) each returned **401** with exactly `{"success":false,"error":"Unauthorized"}`. The dev log shows `POST /api/run-agent 401` three times |
| 4b | V-6: `GET /api/run-agent`, no session | ✅ PASS | No params: **400** `{"error":"Must provide either agent_id or execution_id"}` (unchanged; F-5). `?agent_id=…` and `?execution_id=…&status_only=true`: **500** `{"success":false,"error":"Internal server error","details":"executionRepo.findForStatusQuery is not a function"}`. That is F-1 (2), already recorded. Under `next dev`, `NODE_ENV` is `development`, so `details` is expected. It is a one-line message: no stack, no `message` key. The production shape (no `details`) is pinned by T-E5 |
| 4c | V-6: signed-in run | ⚠️ Not runnable | The placeholder env has no auth backend. Cover: T-E3, T-E4a to T-E4e (the real route with mocked seams) |
| 4d | Server stopped | ✅ | The process on 3019 was killed. `netstat` shows no listener on 3019 |
| 5 | User-visible messages: `app/v2/agents/[id]/run/page.tsx` | ✅ PASS | The page throws `parsedError.error \|\| parsedError.message` (`:757`). The stale-error effect (`:425`) and the **Go to Billing** button (`:1033`) match `'execution limit'`, `'Upgrade your plan'`, `'quota'`, `'insufficient'`. T-E4c: the route returns the quota text verbatim as `error`, and it contains `'execution limit'` and `'Upgrade your plan'`. The `StateManager.ts` template literal is byte-identical to `838ea65f` (sha256 of the line matches on both). It is thrown by `new ExecutionError(` (`:163`), a `WorkflowError` subclass (`types.ts:1487`), so the route's allowlist (`route.ts:355`) passes it. The 403 credit pre-check bodies (`:174-190`, `'Insufficient Balance'`) are untouched |
| 6a | V6 regression: Compile and Phase A | ✅ Ran, no change attributable to this slice | Placeholder env, no `.env.local` in the worktree. Fake keys and an unresolvable Supabase host, so no real database and no spend were possible. Compile: **13/18**. The 5 failures are scenario data (4 `v2ui` scenarios have no `intent-contract.json`; `gmail-scatter-attachment-extract` is missing `enhanced-prompt.json`). Phase A: **8 PASS, 4 FAIL, 1 SKIP**. The SKIP is `drive-invoice-summary-extractor-asis` (`dsl_provided`, which skips Compile and Phase A by design). The 4 FAILs are `Unresolved variable reference` in compiled DSL (`complaint-email-logger`, `contract-enddate-summary`, `contracts-googledocs-v2ui-pipeline-a`, `expense-invoice-email-scanner`). The same failure classes appear in F8-1's run. The Compile and Phase A path does not import `StateManager`, the route or `@/lib/pilot` (only `pilot-dsl-types` and `SchemaAwareDataExtractor`, both untouched). `git diff --quiet 838ea65f` holds for `lib/agentkit`, `scripts/test-dsl-*`, `tests/v6-regression`, and no commit touched that path between F8-1's base and this one |
| 6b | V6 regression: Phase D | ⛔ Not runnable (pre-existing, unchanged) | 9 scenarios reach Phase D and all 9 crash with `Cannot find module 'server-only'` (layer 1 of F8-1 E-1). The other two layers still hold: the Phase D mock has 0 `maybeSingle` (needed by `SystemConfigService.ts:106`), and `StateManager.ts:29` still builds its own module-level client. This diff does not change that line. No shims were built |
| 6c | V6 regression: first attempt | ℹ️ | Run 1 aborted at the plugin smoke gate because the 60 s timeout ran out on a cold Jest cache (F8-1 E-2). Run on its own, the smoke command passed (27 suites, 276 tests, 12 skipped, 40 s wall). Run 2, with a warm cache, passed the gate and produced the results above |
| 7a | Diff review: no code path reads a body `user_id` | ✅ PASS | `user_id` is gone from `RunAgentRequestSchema`; default `z.object` mode strips it (no `.passthrough()`). The destructure from `parsed.data` (`route.ts:121-132`) has no `user_id`. Grep finds no `provided_user_id`, `executionUserId`, `body.` or `parsed.data.user_id` in the route |
| 7b | Diff review: queue row and queue job use `user.id` | ✅ PASS | Queue row `user_id: user.id` (`route.ts:887`). `addManualExecution(agent.id, user.id, …)` (`:917-919`), the only call site. Every `user_id:` in the file is `user.id`, except `agent.user_id` on the engine's agent copy (`:294`, DV-1). That agent is loaded with `findById(agent_id, user.id)` (`:199`) |
| 7c | Diff review: every response carrying `details` is development-guarded | ✅ PASS | All 24 `NextResponse.json` sites were reviewed. Every `details` value in a response starts with `process.env.NODE_ENV === 'development' ?`: `:105`, `:118` (F8-1), `:359` (L-1), `:444` (L-2), `:866` (L-3), `:908` (L-4), `:949` (L-5), `:1237` (L-6), `:1258` (L-7). The `details:` at `:735` is the audit payload, not a response. `message:` at `:1034` and `:1163` goes to the execution-log repository, not the client. Responses that carry `success: false` on the L-x sites and the 401 match the CLAUDE.md format |
| 8 | Working tree | ✅ | `git status --short` was identical before and after QA. Nothing committed, staged or stashed, and no `npm install`. Regression output went to the git-ignored `tests/v6-regression/output/` |

### Issues Found

#### Bugs (must fix before commit)

None.

#### Performance Issues (should fix)

None.

#### Edge Cases (nice to fix)

1. **B-4 recognises raw error text only by `.message`, under the keys `error`, `message` and `details`.** — File: `app/api/run-agent/__tests__/runAgentBoundary.guard.test.ts:141`, `:144` — Severity: Low
   - A future `details: String(err)`, `err.stack`, `JSON.stringify(error)`, or `reason: error.message` in a response body would pass the guard. The current source has none of these (item 7c), so this is about how far the guard pins the rule in future, not about a present leak. A follow-up could widen the value check to also flag `.stack`, `String(err…)` and `JSON.stringify(err…)`, and scan every key of a response body.
2. **T-E4c builds the quota `ExecutionError` in the test, not through `StateManager`.** — File: `app/api/run-agent/__tests__/route.test.ts:271-282` — Severity: Low (informational)
   - The two ends are pinned separately: B-5 (the source throws `ExecutionError` with this text) and T-E4c (the route shows such an error verbatim). Together they hold the property. A behavioural test of `StateManager.createExecution` would need the module-level client at `StateManager.ts:29` mocked, which is the same blocker as Phase D.

### Test Outputs / Logs

All outputs are in the session scratchpad folder `f8-2/qa/`: `build.log`, `bos-llm.txt`, `jest-touched.txt`, `authz.txt`, `jest-pilot.txt`, `dev.log`, `smoke.txt`, `v6-regression.log` (run 1), `v6-regression-2.log` (run 2). The runner's own logs are in `tests/v6-regression/output/2026-11-29T10-00-06/` and `…/2026-11-29T10-03-09/` (git-ignored).

```text
V-build  ✓ Compiled successfully ... ƒ /api/run-agent ... EXIT=0   (OOM markers: 0)
bos-llm  typecheck-bos-llm: 635 files in scope, 11 errors, 0 new (230.9s) / passed
Jest     Test Suites: 8 passed, 8 total / Tests: 143 passed, 143 total
authz    Test Suites: 2 passed, 2 total / Tests: 203 passed, 203 total
pilot    Test Suites: 5 failed, 30 passed, 35 total / Tests: 37 failed, 498 passed, 535 total  (5 = quarantine)
V-6      POST (x3) -> 401 {"success":false,"error":"Unauthorized"}
         GET ?agent_id / ?execution_id -> 500 {"success":false,"error":"Internal server error","details":"<one-line F-1 TypeError>"}  (dev)
V6 reg   Compile 13/18 · Phase A 8 PASS / 4 FAIL / 1 SKIP · Phase D: Cannot find module 'server-only' (9/9)
```

### Final Status

- [x] All acceptance criteria pass — ready for commit (after the user has seen the diff)
- [ ] Issues found — Dev must address before commit

No bug, and no High or Medium item, is open. The two edge cases are Low and do not block the commit. The signed-in run and Phase D are recorded above as not runnable in this environment, with the cover that stands in for them.

## Commit Info

| Item | Value |
|---|---|
| Branch | `fix/run-agent-body-user-id` |
| Slice commit | `12f17b8c` |
| Merge of `origin/main` | `901cb625` |
| PR | [#716](https://github.com/AgentsPilot/neuronforge/pull/716), not merged, auto-merge off |

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-11-29 | Created | Workplan for F8-2 (OF-1, OF-4, 401 shape) on `838ea65f`. Queue-consumer trace, caller table, sibling-route findings, D-1 to D-6. V-1 baseline taken. No code written |
| 2026-11-29 | SA workplan review | Approved with changes RC-1 to RC-8. D-4 (c) kept with the quota message preserved; D-6 rejected for a source guard; Q-1 withdrawn; public-repo wording trimmed in the Overview, §3, F-1 and §9.1. F-1 core claim confirmed from the code path |
| 2026-11-29 | Implemented | RC-1 to RC-8 applied. Schema drops `user_id`; route uses the session user only, 401 standard, L-1 to L-7 closed; StateManager quota throw is an `ExecutionError` (text unchanged); new source guard `runAgentBoundary.guard.test.ts`, mutation-checked 5/5 red; route test extended. tsc 1,839 → 1,839 (touched: same 5), build and `typecheck:bos-llm` pass, touched Jest 143/143, `test:authz-guard` 203/203, `lint:hooks` clean. Not committed |
| 2026-11-29 | SA code review | APPROVED WITH FIXES. RC-1 to RC-8 verified in code. D-4 (c) safety confirmed; DV-1 to DV-3 accepted; the `lib/pilot` failures are the 5 quarantined suites. CR-1 (doc text, RC-8) blocks the commit; CR-2 (guard anchoring) is optional. Code approved for QA |
| 2026-11-29 | CR-1 applied (SA) | Doc-only RC-8 pass on §3, §9 F-1, the typecheck ruling, the F-1 core claim and the Implementation Notes opening. Each now points to the billing follow-up slice (tracked privately) |
| 2026-11-29 | QA | Full QA: PASS, no bugs. Build exit 0, `typecheck:bos-llm` 0 new, touched Jest 143/143, `test:authz-guard` 203/203, `lib/pilot` failures = the 5 quarantined suites. Dev-server curl: the 401 is exactly `{"success":false,"error":"Unauthorized"}`; GET errors are dev-guarded. The run page's quota match is preserved. V6 Compile 13/18 and Phase A 8/4/1 skip, no change from this slice; Phase D not runnable (pre-existing). Two Low edge cases recorded |
| 2026-11-29 | Committed (RM) | Slice commit `12f17b8c` on `fix/run-agent-body-user-id`; `origin/main` merged in as `901cb625` (no conflicts); after the merge the slice suites pass 91/91 and `test:authz-guard` 203/203. PR #716 opened against `main`, not merged, auto-merge off |
