# Workplan: PROD-1c F8-3, `/api/run-agent` Restores Its Execution Record and Lets Server Config Alone Choose the Engine

> **Last Updated**: 2026-11-30

**Developer:** Dev
**Requirement:** Follow-up F8-3 of [PROD-1c F8-2](/docs/workplans/prod-1c-f8-2-run-agent-body-user-id-workplan.md): its section 9 findings F-1 and F-2, raised with the user through TL. Detail is in the private findings note (not in the repo). No GitHub issue was filed
**Branch:** `fix/run-agent-execution-record` (created by RM from `origin/main` `989a41ed`, which includes PR #716; confirmed by Dev with `git branch --show-current`)
**Baseline read:** `989a41ed`. Every file:line below is on that commit
**Date:** 2026-11-29
**Status:** Code Complete, not committed. SA approved the workplan with C-1 to C-8, all applied (see "Implementation Notes (Dev)")

## Overview

Commit `eb223116` (2026-04-10) removed three methods from `lib/repositories/ExecutionRepository.ts`: `create`, `findRunningByAgentId` and `findForStatusQuery`. `app/api/run-agent/route.ts` still calls all three. This slice restores the execution record and the post-run bookkeeping that `eb223116` left calling deleted repository methods, and brings `GET /api/run-agent` back to working, with a session check it never had. It also makes the execution engine chosen by server config only (`pilot_enabled`), with no request value able to override it. That is the same principle as F8-1 (no caller-controlled debug) and F8-2 (identity from the session only). Nothing in `lib/pilot/` or `lib/agentkit/` changes.

## Table of Contents

1. [Approved scope](#1-approved-scope)
2. [Analysis summary](#2-analysis-summary)
3. [Design](#3-design)
4. [Senders of the engine-override field](#4-senders-of-the-engine-override-field)
5. [Files to create / modify](#5-files-to-create--modify)
6. [Tests](#6-tests)
7. [Verification and baseline](#7-verification-and-baseline)
8. [Deferred, out of scope](#8-deferred-out-of-scope)
9. [Task list](#9-task-list)
10. [Decisions for SA](#10-decisions-for-sa)
11. [User decisions](#11-user-decisions)
12. [SA Review Notes](#sa-review-notes) · [QA Testing Report](#qa-testing-report) · [Commit Info](#commit-info) · [Change History](#change-history)

---

## 1. Approved scope

| # | In scope | Source |
|---|---|---|
| S-1 | Restore the execution record and post-run bookkeeping that `eb223116` left calling deleted repository methods, so the non-pilot path completes its post-run block (the execution row and every step after it) | F8-2 F-1 (1) |
| S-2 | The execution engine is chosen by server config only. The request schema stops declaring the engine-override field, and the route stops reading it | TL brief |
| S-3 | `GET /api/run-agent` works again, user-scoped, behind a session check | F8-2 F-1 (2), F-2 |
| S-4 | Zero typecheck errors in every touched file, none new anywhere | TL brief |
| S-5 | Route tests, repository unit tests and a source guard for S-1 to S-3 | TL brief |

---

## 2. Analysis summary

| # | Fact | Where |
|---|---|---|
| A-1 | `eb223116` deleted `create(input: CreateExecutionInput)`, `findRunningByAgentId(agentId)` and `findForStatusQuery({ executionId?, agentId?, limit? })`, and the `CreateExecutionInput` interface. None of the three filtered on `user_id`. The types `ExecutionLogs`, `ExecutionStatus` and `ExecutionStatusRecord` survived in `types.ts` | `git show eb223116 -- lib/repositories/ExecutionRepository.ts`; `lib/repositories/types.ts:235-298` |
| A-2 | The route calls `executionRepository.create` in the post-run block (`:499`) and in the queue branch (`:885`), `findRunningByAgentId` in the queue branch (`:858`), and `findForStatusQuery` in `GET` (`:1225`). At run time each is `undefined`, so the call throws a `TypeError` | `route.ts` |
| A-3 | The post-run `TypeError` at `:499` lands in the catch at `:817`. Detail: see the private findings note | `route.ts:452-830` |
| A-4 | The queue branch (`:833`) and the legacy path after it are unreachable, as F8-2 A-4 and SA D-6 established. `findRunningByAgentId` and the second `create` exist there only. The branch's removal is parked (S11.9) | F8-2 §2 A-4 |
| A-5 | `executionRepository.updateLogs(id, logsToUpdate)` (`:714`) passes a logs object where the method expects a row patch (`Partial<Execution>`), so the update targets non-columns and fails. This is the fifth tsc error. It runs on the pilot path only (`executionIdToUpdate` is null otherwise) | F8-2 F-1 (3); `ExecutionRepository.ts:194-219` |
| A-6 | How the route chose the engine before this slice: see the private findings note | `route.ts`, `run-agent-schema.ts` |
| A-7 | `GET` never calls `auth.getUser()`, does not validate its query with Zod (rule 2), and passes no `user_id` filter (rule 4). RLS on the cookie client is its only scope | `route.ts:1193-1265` |
| A-8 | `GET` has live callers: `components/agents/AgentList.tsx:336` (history) and `:660` (running badge, polled every 10 s), rendered by `app/(protected)/agents/page.tsx`. Both read `data.success`, `data.executions` and `data.error` | grep of `app`, `components`, `lib`, `hooks` |
| A-9 | `agent_executions` grants `authenticated` SELECT, INSERT and UPDATE under owner policies (`auth.uid() = user_id`, and the agent must be the caller's). So the restored insert works on the route's cookie client. Per the migration file only; the live check is V-4 | `supabase/migrations/20261062_rls_disabled_agent_tables_slice2c_owner_policies.sql:318-349` |
| A-10 | No CI job type-checks `route.ts` (F8-2 SA FC-8), which is how a deleted method stayed called for seven months. A test, not tsc, has to pin it | — |

**Phase being fixed (CLAUDE.md rule 8):** none of the V6 phases. This is the HTTP boundary of the run route and one repository. `lib/pilot/` and `lib/agentkit/` are read, not changed, so the V6 Work Protocol records "no pipeline file touched".

---

## 3. Design

### 3.1 S-1: restore the repository methods (recommended over reusing existing ones)

Restore all three in `ExecutionRepository`, through the repository pattern and the `new-repository` conventions: `AgentRepositoryResult<T>`, never throw, a `methodLogger` child, `{ err }` on failure. The constructor keeps its required client (RLS slice 2c-1, R-8).

| Method | Signature | Scope |
|---|---|---|
| `create` | `create(input: CreateExecutionInput)` with `user_id` required in the input type | Writes `input.user_id`. Refuses an empty `user_id` before the insert, returning `{ data: null, error }`. The owner insert policy is the second lock |
| `findRunningByAgentId` | `findRunningByAgentId(agentId, userId)` | `.eq('agent_id')`, `.eq('user_id', userId)`, `status in (pending, running)`, limit 5 |
| `findForStatusQuery` | `findForStatusQuery({ userId, executionId?, agentId?, limit? })` | `.eq('user_id', userId)` always. Returns `{ data: [], error }` if neither id is given (the route 400s first, but the method must not list every row a client can see). Same column list as before `eb223116` |

`CreateExecutionInput` goes into `lib/repositories/types.ts` next to `Execution`, not back into the repository file.

Why not reuse existing methods: there is no insert method on `ExecutionRepository` (the pilot writes its row in `StateManager`, which is out of scope), and `findRecentByAgentId` / `findById` select `*` with no `user_id` filter, so reusing them would widen the selected columns and keep the rule 4 gap.

The route call sites change only where the signature did: `findRunningByAgentId(agent_id, user.id)` and `findForStatusQuery({ userId: user.id, ... })`. The post-run `create` call at `:499` is unchanged. Its existing `if (insertError)` already logs and continues, so a refused insert no longer stops the steps after it.

**A-5, the pilot `updateLogs`:** fix the call site to `updateLogs(id, { logs: logsToUpdate })`, which is what the code around it intends (D-2). Effect: pilot rows store the adjusted figures, and the response's `tokens_used` becomes the adjusted value the comments at `:670` and `:758` describe, instead of falling back to raw.

### 3.2 S-2: server config is the only engine selector

- `lib/validation/run-agent-schema.ts`: remove the engine-override field, with a header note in the F8-1 / F8-2 style. Zod strips undeclared keys, so no sender gets a new 400.
- `route.ts`: stop destructuring it; the engine condition becomes `if (pilotEnabled)`. The `else if (!pilotEnabled)` fallback stays. Update the stale comment at `:1139`.
- A source guard pins that the route never reads the field (6.3).

What changes for a user: an agent with steps runs on the engine `pilot_enabled` selects, whichever screen started it.

### 3.3 S-3: `GET /api/run-agent`, kept and fixed (recommended over deleting)

Keep it, because `AgentList.tsx` calls it (A-8). Changes, in the `new-api-route` order:

1. `createAuthenticatedServerClient()` then `auth.getUser()` first; no user is `401 { success: false, error: 'Unauthorized' }`.
2. A Zod schema for the query (`agent_id`, `execution_id`, `status_only` as optional strings), placed in `run-agent-schema.ts`. The existing 400 messages stay.
3. A `correlationId` on the logger.
4. `findForStatusQuery({ userId: user.id, executionId, agentId, limit: 5 })`.
5. The response shape is unchanged, so `AgentList.tsx` needs no edit.

---

## 4. Senders of the engine-override field

| # | Sender | What happens |
|---|---|---|
| 1 | `components/agents/AgentList.tsx` (POST body) | **No edit.** The field becomes inert because the schema strips it. Editing the file would pull its 8 `console.*` calls under CLAUDE.md § Logging for no behaviour change, which is the F8-2 D-2 precedent (D-4) |
| 2 | `app/test-plugins-v2/page.tsx` (POST body, with its checkbox and state; lines in the private note) | **Remove** the checkbox, the state and the body field, if the user agrees (U-1). The page has no `console.*` |
| 3 | `lib/queues/qstashQueue.ts` | **No edit.** Not a sender to this route. It is an optional parameter of `addManualExecution` that no caller passes (the route passes 5 arguments, `agentQueue.add` passes 5). The job body is signed. Its future is the parked queue decision (S11.9). 9 `console.*` |
| 4 | `app/api/cron/process-queue/route.ts` | **No edit.** The queue consumer, not a sender. It reads the job field, which no publisher sets. Parked with S11.9. 16 `console.*` |
| 5 | `lib/validation/run-agent-schema.ts` | **Removed** (3.2) |

`components/dashboard/AgentSandBox/useAgentSandbox.ts` already stopped sending it (comment only). No other sender exists (grep of `app`, `components`, `lib`, `hooks`).

**Does the test page need an engine choice?** Recommendation: no. Its sandbox mode already exercises the pilot engine through `/api/run-agent-sandbox`. A saved agent should run there the way it runs for its owner, so that what the tester sees is production behaviour. An admin who needs the other engine can change `pilot_enabled` on a non-production environment. The alternative, honouring the field for admins only on the production route, keeps a request-controlled selector in the route and needs a `requireAdmin` branch in a user route, a new pattern (rule 7).

---

## 5. Files to create / modify

| File | Action | Reason |
|---|---|---|
| `lib/repositories/ExecutionRepository.ts` | modify | Restore the three methods, user-scoped (3.1) |
| `lib/repositories/types.ts` | modify | Add `CreateExecutionInput` |
| `lib/repositories/index.ts` | modify | Re-export `CreateExecutionInput` and `ExecutionStatusRecord` (SA C-6) |
| `docs/V2_TEST_PAGE_SCOPE.md` | modify | The test page no longer offers an engine choice (U-1) |
| `app/api/run-agent/route.ts` | modify | Call sites (3.1), `updateLogs` patch (A-5), engine selector (3.2), `GET` (3.3) |
| `lib/validation/run-agent-schema.ts` | modify | Remove the override field; add the `GET` query schema |
| `app/test-plugins-v2/page.tsx` | modify | U-1 decided: remove |
| `lib/repositories/__tests__/ExecutionRepository.restored.test.ts` | create | 6.1 |
| `app/api/run-agent/__tests__/route.test.ts` | modify | 6.2 |
| `app/api/run-agent/__tests__/runAgentBoundary.guard.test.ts` | modify | 6.3 |
| `lib/validation/__tests__/run-agent-schema.test.ts` | modify | The field is no longer declared; the `GET` query schema |

---

## 6. Tests

All seams are mocked at module level (the existing pattern in `route.test.ts`). No test reaches the network.

### 6.1 Repository unit tests (new file)

A chain-recording Supabase mock, as in `PaymentAutomationExecutionRepository.test.ts`.

| # | Test |
|---|---|
| R-1 | `create` inserts into `agent_executions` with the given `user_id`, returns `{ data, error: null }` |
| R-2 | `create` with an empty `user_id` returns an error and never calls `insert` |
| R-3 | `create` returns `{ data: null, error }` on a DB error and does not throw |
| R-4 | `findRunningByAgentId` filters on `agent_id`, `user_id` and `status in (pending, running)`, limit 5 |
| R-5 | `findForStatusQuery` always carries `.eq('user_id', userId)`, for both the `executionId` and the `agentId` branch |
| R-6 | `findForStatusQuery` with neither id returns `[]` and runs no query |
| R-7 | Each returns `{ data: null, error }` on a DB error |

### 6.2 Route tests (`route.test.ts`)

| # | Test |
|---|---|
| T-1 | Non-pilot run, happy path: `ExecutionRepository.create` is called once with `user_id: USER.id`, and every post-run step after it runs exactly once, as `USER.id`; the response has no `warning`. Exact assertions: see the private findings note |
| T-2 | `create` resolves `{ error }`: every later post-run step still runs once and the response is still a success (the refused insert is logged, not fatal) |
| T-3 | Config alone selects the engine: `pilot_enabled = true`, an agent with steps, and the override field set in the body. The pilot's `execute` is called and `runAgentKit` is not |
| T-4 | `pilot_enabled = false`, same body: the other engine runs. The body field changes nothing in either direction |
| T-5 | Pilot run: `updateLogs` is called with `{ logs: { ... } }`, not a bare logs object (A-5) |
| T-6 | `GET` with no session: 401 with the standard body, no repository built |
| T-7 | `GET` with a session: `findForStatusQuery` is called with `userId: USER.id`, and the 200 body is `{ success, executions, count }` |
| T-8 | `GET` with neither id: 400. The existing L-7 / RC-5 tests stay |

### 6.3 Source guard (`runAgentBoundary.guard.test.ts`, extended)

| # | Pin |
|---|---|
| B-6 | The route never names the override field, and the pilot condition reads `pilotEnabled` alone |
| B-7 | Every `executionRepository.<m>(` and `executionRepo.<m>(` the route calls is a function on `ExecutionRepository.prototype`. That catches an `eb223116` repeat that tsc in CI would not (A-10). Mutation check: rename one restored method and the guard goes red |
| B-8 | `GET` calls `auth.getUser()` before any repository is built |

---

## 7. Verification and baseline

Outputs go to the session scratchpad folder `f8-3/` (local only, never committed).

| # | Check | Done when |
|---|---|---|
| V-1 | Baseline: `rm -rf .next/types`, then `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p tsconfig.json` | Taken at planning time, 7.1 |
| V-2 | The same after the edit, filtered to the touched files and diffed | **Zero** errors in every touched file, total not higher than the baseline, run ended with diagnostics and no V8 trace |
| V-3 | `npm run build` with the CI placeholder env | Exit 0 |
| V-4 | `npm run schema:check` (read-only zero-row replay) covers the restored `findForStatusQuery` select. A read-only check of the live `agent_executions` columns named in the insert (`progress`, `cron_expression`, `error_message`) and the owner policies | All present. Measured ref stated (`business-os-schema-check` rule 2) |
| V-5 | `npx jest` on the suites in section 6, plus `npx jest lib/repositories` | All pass; B-6 and B-7 mutation-checked red then green |
| V-6 | `npm run test:authz-guard`, `npm run lint:hooks`, `npx eslint` on touched files | No new error |

### 7.1 Baseline (V-1)

Taken on `989a41ed`, before any edit, after deleting `.next/types`. Files in the scratchpad folder: `tsc-baseline.txt`, `touched-baseline.txt`.

| Measure | Value |
|---|---|
| Completed | Yes. Ended with diagnostics and `exit=2`; no heap or V8 trace (grep: 0), so no OOM |
| Total `error TS` | 1,839 (1,401 `TS2xxx`, so the semantic pass ran). Same as F8-2's after-count |
| `app/api/run-agent/route.ts` | **5:** TS2339 `create` at `:499` and `:885`, `findRunningByAgentId` at `:858`, `findForStatusQuery` at `:1225`; TS2345 `updateLogs` at `:714` (A-5) |
| `lib/repositories/ExecutionRepository.ts` | **0** |
| Other planned touched files (`types.ts`, `run-agent-schema.ts`, `test-plugins-v2/page.tsx`, the three test files) | 0 |

V-2 passes at 0 in every touched file and a total of at most 1,834.

---

## 8. Deferred, out of scope

| # | Item | Owner |
|---|---|---|
| X-1 | How runs started by the scheduler and by Business OS automations are accounted for. A product decision; it needs its own requirement. Detail: see the private findings note | User, through BA |
| X-2 | `console.*` in `lib/pilot/WorkflowPilot.ts` | TL, its own slice |
| X-3 | `/api/agents` routes that take identity from a request header | Identity sweep Slice B |
| X-4 | Removing the unreachable queue branch and legacy path, and the queue publisher and consumer (section 4, rows 3 and 4) | S11.9, parked |
| X-5 | The non-pilot row is written without its id being kept, so step 5 cannot add the adjusted figures to it (`:672-674`). Pre-existing, not part of what `eb223116` broke (D-3) | TL, low |
| X-6 | `ExecutionRepository.findById`, `countByAgentId`, `findRecentByAgentId`, `updateLogs` carry no `user_id` filter (rule 4; RLS is the scope today) | TL, a repository sweep |

---

## 9. Task list

| # | Task | Status |
|---|---|---|
| T-0 | SA reviews this workplan: APPROVED WITH CONDITIONS C-1 to C-8 | ✅ |
| T-1 | V-1 baseline | ✅ (7.1) |
| T-2 | `CreateExecutionInput` in `types.ts`, re-exported from `index.ts` (C-6); restore the three methods (3.1) | ✅ |
| T-3 | Repository tests R-1 to R-7 | ✅ |
| T-4 | Route: call sites, `updateLogs` patch from the real outcome (C-2), engine selector (3.2), comment reworded (C-8) | ✅ |
| T-5 | Route `GET`: auth inside the `try` (C-4), Zod query in strip mode (C-3), correlationId, user scope (3.3) | ✅ |
| T-6 | Schema and schema test | ✅ |
| T-7 | Test page (U-1 decided: remove), and `V2_TEST_PAGE_SCOPE.md` | ✅ |
| T-8 | Route tests T-1 to T-8 and T-5b; guard B-6 to B-8; mutation checks (a) to (f) (C-5) | ✅ |
| T-9 | V-2, V-3, V-5, V-6 done; V-4 owed (see Implementation Notes) | ✅ |
| T-10 | Hand to SA (code review), then QA | ⬜ |

---

## 10. Decisions for SA

| # | Decision | Dev recommendation |
|---|---|---|
| D-1 | Restore the three methods, or route through existing ones | **Restore**, user-scoped (3.1). No existing insert method; the existing reads are unscoped and select `*` |
| D-2 | Fix the pilot `updateLogs` call (A-5) in this slice | **Yes.** It is a tsc error in a touched file, and the fix is one argument. It changes the pilot response's `tokens_used` from raw to adjusted, which is what the surrounding code says it should be. SA to confirm the UI change is acceptable |
| D-3 | Also keep the non-pilot row id and add the adjusted figures to it (X-5) | **No.** That is new behaviour and changes the non-pilot response, not a restore |
| D-4 | Leave the inert field in `AgentList.tsx`, `qstashQueue.ts`, `process-queue` | **Yes** (section 4). F8-2 D-2 precedent: the schema makes it inert, and each file carries `console.*` the slice would then have to convert |
| D-5 | Restore `findRunningByAgentId` although only the unreachable queue branch calls it | **Yes.** It removes a tsc error, keeps the F8-2 guard B-2 intact, and leaves S11.9 a scoped method if it wires the queue back |
| D-6 | Put the `GET` query schema in `run-agent-schema.ts` | **Yes**, next to the `POST` schema, which a test already imports without server imports |

---

## 11. User decisions

| # | Decision | Dev recommendation |
|---|---|---|
| U-1 | The engine checkbox on `/test-plugins-v2` | **DECIDED 2026-11-30 by the user: remove it.** The saved-agent run follows server config like every other screen, and sandbox mode still runs the pilot engine. Alternative: keep it for admins only, which keeps a request-controlled selector on the production route and adds an admin branch to a user route (needs SA, rule 7) |

---

## SA Review Notes

### SA Review

**Reviewed by SA — 2026-11-29**, workplan only, on `989a41ed`
**Status:** ✅ APPROVED WITH CONDITIONS. Dev may start T-2 once conditions C-1 to C-8 are folded into the plan. No re-review of the plan is needed; SA checks them at code review.

**Verified against the code:** the five baseline errors in `route.ts` (TS2339 at `:499`, `:858`, `:885`, `:1225`; TS2345 at `:714`) and the total of 1,839 match the baseline files. The three methods and `CreateExecutionInput` that `eb223116` removed match A-1. The sender list in section 4 is complete (grep of `app`, `components`, `lib`, `hooks`, `scripts`, `tests`). Both queue publishers pass five arguments, and the consumer is signature-verified in production. No task touches `lib/pilot/` or `lib/agentkit/`, so the V6 Work Protocol entry "no pipeline file touched" stands.

#### Findings

| # | Severity | Finding | Condition |
|---|---|---|---|
| F-1 | **Critical** (fixed by SA) | Public-repo rule: SA neutralised S-1, A-6, 3.2, section 4, T-1 and T-2; detail in the private note | **C-1:** the same neutrality applies to everything this slice makes public: the schema header note, route comments, test names and comments, the commit message and the PR body. Say only that the engine is chosen by server config and that the execution record is restored |
| F-2 | **High** | D-2 as written writes wrong data. `{ logs: logsToUpdate }` replaces the whole `logs` value that `StateManager` wrote. The pilot patch hardcodes `success: true` and `response: 'Workflow completed'` and carries no `error`. A failed pilot run still reaches step 5, so once the call works, every failed pilot row would be rewritten as successful and lose `logs.error`. `SystemHealthAggregationService` reads only `logs.error` for failures, and `FailedOperationsDialog` falls back to it. Today the update fails, so those rows are correct. Code from before `eb223116` had the same hardcoded `true`, so calling this a restore does not make it safe | **C-2:** build the pilot patch from the run's real outcome: `success` and `error` from `normalizedResult`, and `response` from the run's output. Alternatively, merge onto the row the route already reads. Add **T-5b:** a failed pilot run's patch has `success: false` and keeps `error` |
| F-3 | Medium | The history call in `AgentList.tsx` sends `?agent_id=…&limit=5`. A strict `GET` query schema would turn that working caller into a 400 | **C-3:** use Zod's default strip mode, not `.strict()`, and keep the server-side limit at 5. Add a test that `limit=5` returns 200 |
| F-4 | Medium | The L-7 / RC-5 tests make the client factory reject and expect the standard 500 | **C-4:** client creation and `auth.getUser()` stay inside the handler's `try`. Auth comes before the 400 checks, and the 401 body is `{ success: false, error: 'Unauthorized' }` |
| F-5 | Medium | B-7 could pass vacuously if its regex matches nothing, or if a third variable name is ever used for the repository | **C-5:** collect the receivers from every `= new ExecutionRepository(` instead of two hardcoded names. Assert that the set of methods found contains at least `create`, `findRunningByAgentId`, `findForStatusQuery`, `updateLogs` and `findById`. Record these mutation checks in the QA report, each red then green: (a) rename `create` in the repository, B-7 goes red; (b) put the request value back into the engine condition, B-6 goes red; (c) declare the field in the schema again, the schema test goes red; (d) make the `create` mock throw, T-1 goes red; (e) move `getUser` after the repository is built in `GET`, B-8 goes red; (f) hardcode `success: true` again, T-5b goes red |
| F-6 | Low | `lib/repositories/index.ts` re-exports types from an explicit list (`new-repository` checklist) | **C-6:** add `CreateExecutionInput` and `ExecutionStatusRecord` to that list, and add `index.ts` to the files table in section 5 |
| F-7 | Low | V-4 names three columns only | **C-7:** V-4 covers every column the restored code names: the full select list of `findForStatusQuery`, its `created_at` order, and every column `create` inserts |
| F-8 | Low | The stale comment at `route.ts:1139` names the field. B-6 scans source with comments stripped, so it will not catch this. The public-repo rule still applies | **C-8:** reword the comment without naming the field |
| F-9 | Info | Tenant isolation holds. The route gives `ExecutionRepository` the cookie client, not the service role. The owner policies on `agent_executions` refuse an insert unless `user_id` is the caller and the agent is the caller's own, and F8-2 guard B-3 pins `user_id: user.id`. With RLS on, `create` cannot write a row for another user, and the restored reads add `.eq('user_id')` on top (rule 4). The scheduler's claim (`20261101`) applies only to `execution_type = 'scheduled'`; the restored writes are `'manual'`, so the two do not interact | — |
| F-10 | Info | Scope is clean. X-1 to X-3 stay deferred. The test-page edit follows directly from S-2, so it is not scope creep. Leaving `AgentList.tsx`, `qstashQueue.ts` and `process-queue` unedited is sound: no publisher sets the job field, and the consumer verifies signatures (D-4, S11.9) | — |

#### Rulings

- **D-1 Restore:** agreed. **D-3 No:** agreed (X-5). **D-4 Leave the inert senders:** agreed. **D-5 Restore `findRunningByAgentId`:** agreed. **D-6 Query schema in `run-agent-schema.ts`:** agreed.
- **D-2: fix in this slice, with C-2.** On the UI question: `AgentSandbox.tsx` divides `tokens_used` by 10 to show credits, and `/test-plugins-v2` shows it next to `raw_tokens` and `intensity_multiplier`. Both read the field as the amount the run cost, which is what the route's own comments say it is. The raw figure is still returned as `raw_tokens`. No screen depends on `tokens_used` being raw, so the change is accepted. The non-pilot response does not change (X-5).
- **U-1: remove the checkbox, its state, the body field and the "Execution Options" wrapper it leaves empty.** After S-2 the checkbox would do nothing while saying it chooses something. The admin-only alternative is rejected: it keeps a request-controlled selector on a production user route and adds an admin branch there, a new pattern (rule 7). SA recommends removal; the user confirms it because it is their test screen.

#### Optimisation suggestions (non-blocking)

- Once the request value is gone, `else if (!pilotEnabled)` can simply be `else`.
- `GET`: `agent_id` and `execution_id` as `.uuid()` would turn a malformed id into a 400 instead of a database 500. All current callers send UUIDs.
- `GET` 400 bodies could add `success: false` to match the standard shape. `AgentList.tsx` reads only `error`.
- B-7 could check every `new <X>Repository(` in the route against its own prototype. The reason in A-10 applies to every repository this route calls, and the check costs little.

#### Approval

[x] Workplan approved with conditions C-1 to C-8. Proceed to implementation

---

## Implementation Notes (Dev)

Implemented on `fix/run-agent-execution-record` over `989a41ed`. Not committed.

### What changed

| File | Change |
|---|---|
| `lib/repositories/ExecutionRepository.ts` | `create`, `findRunningByAgentId(agentId, userId)` and `findForStatusQuery({ userId, executionId?, agentId?, limit? })` restored. Both reads filter on `user_id`. `create` refuses an empty `user_id` before any query. `findForStatusQuery` returns `[]` with no query when the user or both ids are missing |
| `lib/repositories/types.ts`, `index.ts` | `CreateExecutionInput` added; it and `ExecutionStatusRecord` re-exported (C-6) |
| `lib/validation/run-agent-schema.ts` | The engine field is no longer declared, and the header note states only that config chooses the engine (C-1). `RunAgentStatusQuerySchema` added in strip mode (C-3) |
| `app/api/run-agent/route.ts` | The condition is `if (pilotEnabled)`, with a plain `else` (SA optimisation). The pilot logs patch is built from `normalizedResult`: `success`, `error` when present, and `response` only on success (C-2). It is sent as `{ logs }`. `findRunningByAgentId(agent_id, user.id)`. The comment at the legacy path is reworded (C-8). `GET`: client and `getUser()` first, inside the `try` (C-4); the standard 401; the Zod query; a `correlationId`; `userId: user.id`; `success: false` on its two 400s (SA optimisation) |
| `app/test-plugins-v2/page.tsx` | The checkbox, its state, the body field and the empty "Execution Options" wrapper are removed (U-1). The file has no `console.*` |
| `docs/V2_TEST_PAGE_SCOPE.md` | The test page's toggle line and state entry are replaced |
| Tests | New `ExecutionRepository.restored.test.ts` (R-1 to R-7, 9 tests). `route.test.ts` +11 (T-1 to T-8, T-5b), with the audit seam now a recorder. Guard +4 (B-6 ×2, B-7, B-8). Schema test: an exact-field-list test, a declared-fields-only test per sender, the `GET` query tests, and the test-page fixture updated |

### Deviations

| # | Deviation | Why |
|---|---|---|
| DV-1 | B-6 and the tests never name the removed field. B-6 instead checks that every name destructured from `parsed.data` is in `RunAgentRequestSchema.shape`, and that `pilotEnabled` appears on exactly two lines. The schema test pins the exact declared-field list. T-3 and T-4 send generic undeclared keys | TL brief: no tracked text names the field (C-1, stricter reading). Together, these cover the same ground: the field cannot be declared again (schema test), read again (B-6 destructure), or put back into the condition (B-6 lines). Mutations (b), (b2) and (c) prove it |
| DV-2 | The pre-existing `AgentList.tsx` fixture in the schema test still carries the field | It is the exact body that file sends today, and the file is unedited (D-4). The fixture predates this slice |
| DV-3 | B-7 checks only `ExecutionRepository`, not every repository (optional SA suggestion) | Importing every repository into a source guard pulls in modules that build clients at import. Left for a follow-up |
| DV-4 | V-4 (live schema check) is not run | This worktree has no `.env` file, so `npm run schema:check` cannot reach the project. The owner policies and columns are confirmed from migration `20261062` and from `StateManager`'s live insert of the same columns, not from the live database. **Done 2026-11-30 by the main session (read-only, the staging/live project):** all 15 columns the restored code names exist on `agent_executions` (`id, agent_id, user_id, execution_type, status, progress, scheduled_at, started_at, completed_at, error_message, execution_duration_ms, retry_count, logs, cron_expression, created_at`). `scheduled_at` is NOT NULL, and both `create` calls in the route set it. The only CHECK on a written column is `progress` 0–100, and the route writes 0. RLS is on, with exactly three policies for `authenticated`: owner insert (caller is `user_id` and owns the agent), owner select and owner update. V-4 passes |

### Mutation checks (C-5)

Each check applied one mutation, ran the named suite, then restored the file with `cp` from a snapshot. `cmp` confirmed it was identical, and the suite was green again.

| # | Mutation | Result |
|---|---|---|
| (a) | `create` renamed in the repository | B-7 **red** (1 failed); restored, 15/15 |
| (b) | A request value added to the engine condition (`pilotEnabled && !use_queue`) | B-6 "read alone" **red**; restored, 15/15 |
| (b2) | An extra undeclared name destructured from `parsed.data` | B-6 "declared field" **red**; restored, 15/15 |
| (c) | The field declared in the schema again | Schema test **red** (2 failed); restored, 46/46 |
| (d) | The `create` mock throws | T-1 **red**; restored, 27/27 |
| (e) | A repository built before `getUser()` in `GET` | B-8 **red**; restored, 15/15 |
| (f) | `success: true` hardcoded again in the pilot patch | T-5b **red**; restored, 27/27 |
| (g) | CR-1: a key read straight from `rawBody`, around the schema | B-6 "raw body" **red** (1 failed); restored with `cp`, `cmp` identical, 16/16 |
| (g2) | CR-1: a second read of the request (`req.clone().json()`) | B-6 "raw body" **red** (1 failed); restored with `cp`, `cmp` identical, 16/16. The first version of the check counted only `req.json(` and stayed green on this mutation, so it now pins every line that uses `req` |

### Verification

Outputs are in the scratchpad `f8-3/` folder.

| # | Result |
|---|---|
| V-2 tsc | `.next/types` deleted first. Completed with `exit=2` and no heap or V8 trace. **1,834** errors (1,396 `TS2xxx`), down from 1,839. Diffing by file and code, the only change is the 5 `route.ts` errors removed. The other message diffs are union members printed in a different order. Touched files: **0** errors in each (`tsc-after.txt`) |
| V-3 build | `npm run build` with the `build.yml` placeholder env: `✓ Compiled successfully`, exit 0 (`build.txt`) |
| V-5 Jest, slice | 5 suites (`app/api/run-agent` ×3, schema, repository), **105/105** |
| V-5 Jest, wide | `npx jest lib/security app/api/run-agent lib/validation lib/repositories/__tests__ --ci`: 172 suites, 3,985/3,988. The 3 failures are all in `publicEndpointsAreThrottled.guard.test.ts`, on backslash paths for `book/manage`, `public/consent-copy` and `public/invoice`. This is the known Windows-only failure and pre-existing; no run-agent path is involved (`jest-wide.txt`) |
| V-6 | `test:authz-guard` 2 suites, 203/203. `lint:hooks` exit 0. ESLint, touched files: 0 errors. Warnings match HEAD file by file (`route.ts` 21, `page.tsx` 82, `types.ts` 1, the rest 0) |

**`console.*` in touched files:** `route.ts` 0, `ExecutionRepository.ts` 0, `run-agent-schema.ts` 0, `page.tsx` 0. No file with `console.*` was edited.

**V6 Work Protocol record:** no file in `lib/pilot/` or `lib/agentkit/` was changed.

---

## SA Code Review

**Code Review by SA — 2026-11-30**, uncommitted diff over `989a41ed` (10 modified files, 1 new test file)
**Status:** ✅ Code Approved, with one Low condition (CR-1) to close before RM commits. QA can start now.

### Conditions, checked in the code

| # | Met | Where |
|---|---|---|
| C-1 | ✅ | Grep of the whole diff and the new test file: no wording links the engine, the record or any post-run step to an effect. The schema header, route comments, test names and the scope doc say only that config chooses the engine. Test assertions name the calls they pin, which is necessary and carries no narrative. No local paths, project refs or figures |
| C-2 | ✅ | `route.ts`, the pilot patch: `success: normalizedResult.success`, `error` spread in when present (the engine's `error?: string`, the same value `StateManager` writes on failure), `response` only on success, sent as `{ logs }`. T-5b asserts `success === false`, `error === 'step-1 failed'` and no `response`. Mutation (f) went red |
| C-3 | ✅ | `RunAgentStatusQuerySchema` uses default strip mode. The schema test strips `limit=5`; T-7 gets 200 with `limit: 5` on the server side |
| C-4 | ✅ | `GET`: the client and `getUser()` are the first statements inside the `try`; the standard 401; the L-7/RC-5 tests are unchanged and pass. B-8 pins the order |
| C-5 | ✅ | B-7 finds receivers from `= new ExecutionRepository(`, checks a floor of 5 method names, then checks the class prototype. Mutation checks (a) to (f) and (b2) are recorded |
| C-6 | ✅ | `index.ts` re-exports both types |
| C-7 | ✅ | DV-4: 15 columns, the NOT NULL `scheduled_at` set by both `create` calls, the `progress` CHECK, 3 owner policies |
| C-8 | ✅ | The legacy-path comment is reworded |

Also checked: every restored read filters on `user_id`. `create` refuses an empty owner, and on the cookie client the owner insert policy refuses any other user. All methods return `{ data, error }` and never throw, and log `{ err }`. No `console.*` in any touched file. Nothing in `lib/pilot/` or `lib/agentkit/` changed. No test reaches the network (module mocks plus a chain-recording client).

### Code Review Comments

1. `app/api/run-agent/__tests__/runAgentBoundary.guard.test.ts`, B-6. Priority: **Low (CR-1)**. B-6 closes the `parsed.data` route and the condition line. It does not close a read that skips the schema, such as a value taken from the raw body or a second `req.json()`. T-3 and T-4 send only generic keys, so no behavioural test covers that either. **Fix before commit:** B-6 also asserts that `rawBody` appears only where it is declared, assigned and passed to `safeParse`, and that `req.json(` appears once. Mutation check: read a key from `rawBody` and B-6 goes red. This needs no field name, so it stays within DV-1.
2. Workplan Change History, the 2026-11-30 "Implemented" row. Priority: Low. It still says "V-4 live schema check owed", which DV-4 now shows is done. TL or Dev should add a row and not edit the old one.

### Rulings on the deviations

- **DV-1: accepted, with CR-1.** For the realistic way the field could come back (declared in the schema, destructured, used in the condition), three layers catch it, and mutations (b), (b2) and (c) prove each one. The exact-field-list test fails if the field is declared again. B-6 fails if any undeclared name is destructured, or if anything is added beside `pilotEnabled`. The one gap is a read outside the schema, which CR-1 closes.
- **DV-2: accepted, no rewording.** The fixture is the exact body `AgentList.tsx` sends on `main` today, so the name is already public in the caller itself. Rewording it would make the fixture stop matching its caller and weaken the test. It is also the behavioural proof DV-1 lacks: the new "parses to declared fields only" test feeds that real body through the schema and shows the key is dropped. C-1 allows the name with no narrative next to it, and there is none.
- **DV-3: accepted.** B-7 was required for `ExecutionRepository` only. Extending it to every repository stays an optional follow-up.
- **DV-4: accepted.** V-4 was run read-only by the main session, and the results are recorded.

### Extras

- `docs/V2_TEST_PAGE_SCOPE.md`: **accepted and correct.** The doc described a control that no longer exists; keeping it in step with the page is required, and the wording is neutral.
- `success: false` on the two `GET` 400s: **accepted.** It matches the standard shape. `AgentList.tsx` reads `data.success` as falsy before and after, and then reads `data.error`, so its behaviour is the same.

### Optimisation Suggestions

- A follow-up could pass `AgentList.tsx`'s real body through T-3 by importing the schema-test fixture list instead of duplicating it. Not needed once CR-1 is in.

### Code Approved for QA: Yes. CR-1 must be closed before RM commits; SA checks it in the user-view diff.

---

## QA Testing Report

See [QA Report](#qa-report) below.

---

## QA Report

**QA — 2026-11-30**, uncommitted diff over `989a41ed` (10 modified files, 2 new), CR-1 included
**Test mode:** full
**Strategy used:** A (Jest unit: repository, schema, source guard) and B (route tests with module-level seams). Plus own mutation checks and a source review against section 6. D (browser) not possible, see "Not covered"
**Focus:** api, security, schema
**Skipped:** D (no `.env` in the worktree, so no signed-in run); `npm run build` (optional; Dev reports exit 0)
**Input source:** TL brief (prompt keywords)

### What was run (independently)

| # | Command | Result |
|---|---|---|
| Q-1 | `npx jest app/api/run-agent lib/validation/__tests__/run-agent-schema.test.ts lib/repositories/__tests__/ExecutionRepository.restored.test.ts --ci` | 5 suites, **106/106** pass |
| Q-2 | `npx jest lib/repositories/__tests__ lib/validation app/api/run-agent lib/security --ci` | 172 suites, **3,986/3,989**. The 3 failures are all `publicEndpointsAreThrottled.guard.test.ts` (backslash paths for `book/manage`, `public/consent-copy`, `public/invoice`): the known Windows-only F-9. Nothing else red. No quarantine entry is in this scope |
| Q-3 | `npm run test:authz-guard` | 2 suites, **203/203**, exit 0 |
| Q-4 | `npm run lint:hooks` | exit 0 |
| Q-5 | `rm -rf .next/types`, then `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p tsconfig.json` | exit 2 with diagnostics printed (2,698 lines). **1,834** `error TS` (1,396 `TS2xxx`, so the semantic pass ran). Heap / V8 / allocation trace: 0, so no OOM. **0** errors in every touched file (route, repository, types, index, schema, test page, the four test files) |

### Mutation checks (QA's own, none of them the Dev's (a)–(g2))

Each: one edit, the named suite run, then `cp` from a snapshot taken before the first edit, `cmp` identical, suite green. At the end all three source files were `cmp`-identical to the snapshot, the slice suites were 106/106 again and `git status --short` matched the starting state.

| # | Mutation | Red | Restored |
|---|---|---|---|
| M1 | `findForStatusQuery` loses `.eq('user_id', userId)` | Repository suite 2 failed (R-5 both branches) | 10/10 |
| M1b | `findRunningByAgentId` loses `.eq('user_id', userId)` | 1 failed (R-4) | 10/10 |
| M2 | `create` accepts an empty `user_id` (`if (false)`) | 1 failed (R-2) | 10/10 |
| M3 | Pilot logs patch drops the `error` spread | T-5b red | 27/27 |
| M3b | Pilot patch sent unwrapped (no `{ logs }`) | T-5 and T-5b red | 27/27 |
| M4 | A new request field that picks the engine: declared in the schema, destructured, and in the condition (`pilotEnabled && engine !== 'other'`) | 3 red: the exact-field-list schema test, B-6 "read alone", and **T-3 behaviourally** (the body's generic key now changes the engine) | 96/96 |
| M5 | `GET` passes a fixed `userId` instead of `user.id` | T-7 ×2 and B-8 red | 50/50 |
| M6 | `GET` skips the 401 | T-6 red | 27/27 |
| M7 | Status query schema made `.strict()` | T-7 (`limit=5`), and both schema `limit` tests red | 73/73 |

The brief's "hardcode `success: true`" is the Dev's (f), so M3 / M3b cover the same patch from two other sides.

### Test Coverage

| Acceptance criterion | Tested? | Result | Notes |
|---|---|---|---|
| S-1 happy path: the record is written once, user-scoped, and every later post-run step runs once as the session user | ✅ | Pass | T-1; M2 shows the empty-owner refusal is pinned |
| S-1 failure: a refused insert is logged and the run still completes its post-run block (T-2) | ✅ | Pass | T-2 |
| A-5 / C-2: a failed pilot run keeps `success: false` and its `error`, no "completed" text | ✅ | Pass | T-5b, M3, M3b. Source check: the patch has the same shape `StateManager` writes on its completed and failed inserts, and the engine's `error` is a `string` (`lib/pilot/types.ts`) |
| S-2: the engine is chosen by server config only | ✅ | Pass | T-3, T-4, B-6 ×3, schema exact-list; M4 proves the behavioural test catches a re-added selector |
| S-3: `GET` without a session → 401 `{ success: false, error: 'Unauthorized' }` | ✅ | Pass | T-6, M6 |
| S-3: `GET` with a bad query → 400 with `success: false` | ✅ | Pass | T-8 (no id; `status_only` with no id) |
| S-3: `GET` accepts `limit=5` (C-3), scoped to `user.id` | ✅ | Pass | T-7, M5, M7. Response shape matches both `AgentList.tsx` readers (`success`, `executions`, `error`) |
| S-3: restored reads user-scoped (rule 4) | ✅ | Pass | R-4, R-5, M1, M1b |
| S-4: 0 tsc errors in touched files, total ≤ 1,834 | ✅ | Pass | Q-5 |
| S-5: tests and guard present | ✅ | Pass | `new-repository` minimum (a test per method) met; `new-api-route` minimum for `GET` (happy, 401, 400) met |
| U-1: test-page checkbox, state, body field and wrapper gone | ✅ | Pass (source) | `grep` of `page.tsx` for the state names and "Execution Options": 0 hits; the prompt textarea is followed directly by the action buttons, no empty `div`. Not seen in a browser |
| Public-repo rule (C-1) | ✅ | **Fail** | Bug 1 below |

### Issues Found

#### Bugs (must fix before commit)

1. **Tracked workplan text states the consequence C-1 forbids** — Severity: Medium (blocking under the public-repo rule; documentation only, no code change). File: this workplan, the SA Review F-1 row (line 273), read with A-3 (line 51) and A-6 (line 54).
   - Expected (C-1): tracked text stays neutral.
   - Actual: those rows carried more detail than C-1 allows. Detail: see the private findings note.
   - Fix: reword F-1, A-3 and A-6 neutrally. **Fixed 2026-11-30 by the main session** (docs only, no code change).

#### Performance Issues

None. `findForStatusQuery` selects the narrow column list, not `*`.

#### Edge Cases (nice to fix)

1. **The intensity seam returns `undefined` in the post-run tests** (Low, `route.test.ts`). `work('intensity', …)` resolves `undefined`, so `aisResult.success` throws inside the route's non-fatal catch and every post-run test runs the default-score branch (the log shows "Failed to update intensity metrics"). T-1 still pins the call count, so nothing is wrong, but the success branch of the AIS step is not exercised. Mock it to `{ success: true, combined_score: … }`.
2. **The `GET` Zod "Invalid request" 400 is unreachable in practice** (Low, `route.ts` `GET`). `Object.fromEntries(searchParams)` only yields strings and every field is an optional string, so `safeParse` cannot fail. Rule 2 is met; the 400s callers see come from the missing-id checks. The SA's `.uuid()` suggestion would give the branch a purpose.
3. Deferred and unchanged: `updateLogs` still has no `user_id` filter (X-6; RLS is the scope).

### Not covered, and why

- **Signed-in browser run** of `/agents` (history and running badge) and `/test-plugins-v2`: no `.env` in this worktree, so no session and no database. Covered by the route tests and a source read only.
- **`npm run build`**: optional per brief, not run; Dev reports exit 0.
- **Live schema and policies**: not re-run by QA; relied on DV-4 (main session, read-only).

### Test Outputs / Logs

```text
Q-1  Test Suites: 5 passed, 5 total    Tests: 106 passed, 106 total
Q-2  Test Suites: 1 failed, 171 passed, 172 total    Tests: 3 failed, 3986 passed, 3989 total
     FAIL lib/security/__tests__/publicEndpointsAreThrottled.guard.test.ts (3 Windows-path cases)
Q-3  Test Suites: 2 passed, 2 total    Tests: 203 passed, 203 total
Q-4  lint:hooks exit=0
Q-5  tsc exit=2, error TS 1834, TS2xxx 1396, OOM markers 0, touched-file errors 0
```

Full outputs are in the session scratchpad `qa/` folder (local only).

### Final Status

- [ ] All acceptance criteria pass — ready for commit
- [x] Issues found — Bug 1 (documentation wording) must be addressed before commit. The code itself passes every check above

**Verdict: FAIL, documentation only.** The code is PASS (all criteria, 9 of 9 own mutations red then green, tsc at target). The blocker is the public-repo wording in this tracked workplan (Bug 1). Once SA or TL rewords those rows, the slice is PASS WITH NOTES (edge cases 1 and 2), and QA does not need to re-run the code checks.

---

## Commit Info

*RM to populate.*

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-11-29 | Created | Workplan for F8-3 on `989a41ed`: restore the three `ExecutionRepository` methods user-scoped, server config as the only engine selector, `GET` kept with a session check. Sender table, D-1 to D-6, U-1. V-1 baseline taken. No code written |
| 2026-11-29 | SA review | Approved with conditions C-1 to C-8. Public-repo wording neutralised in S-1, A-6, 3.2, section 4, T-1 and T-2. D-2 accepted with C-2. U-1: SA recommends removal |
| 2026-11-30 | U-1 decided | The user chose to remove the test-page engine checkbox; implementation started |
| 2026-11-30 | Implemented | C-1 to C-8 folded in. Three methods restored user-scoped; config-only engine selector; pilot logs patch from the real outcome; `GET` with session, Zod and scope; test-page toggle removed. tsc 1,839 → 1,834 (touched files 0), build exit 0, slice Jest 105/105, mutation checks (a)–(f) and (b2) red then green. DV-1 to DV-4; V-4 live schema check owed. Not committed |
| 2026-11-30 | SA code review | Code approved for QA. C-1 to C-8 met in code. DV-1 to DV-4 and the extras accepted. One Low condition before commit: CR-1, B-6 also pins the raw body to the schema parse. V-4 done (DV-4) |
| 2026-11-30 | CR-1 fixed; V-4 recorded | V-4 is done: the main session ran a read-only check, and all 15 columns and the 3 owner policies are confirmed (DV-4). This supersedes "V-4 owed" in the Implemented row. SA code review: approved for QA. CR-1: a new B-6 test checks that `rawBody` appears only at its declaration, its assignment and its `safeParse`, that `req.json(` is called once, and that every `req` line is the expected one. Mutations (g) and (g2) went red, then green after a `cp` restore with `cmp` identical. Guard 16/16, slice suites 106/106. Not committed |
| 2026-11-30 | QA | Independent re-run: slice 106/106, wide 3,986/3,989 (only the known Windows F-9), authz 203/203, lint:hooks 0, tsc 1,834 with touched files 0 and no OOM. Nine QA mutations red then green. Verdict FAIL, documentation only: Bug 1, public-repo wording in the SA Review F-1 row and A-3. Code passes |
| 2026-11-30 | QA + bug 1 fixed | QA: code PASS (106/106 slice, 3,986/3,989 wider with only F-9, authz 203/203, tsc 1,834 / 0 in touched files, 9 own mutations red then green). Bug 1 (tracked wording, docs only) fixed by rewording F-1, A-3 and A-6 |
