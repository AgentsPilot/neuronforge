# Workplan: ExecutionRepository user scope (X-6)

> **Last Updated**: 2026-12-01

## Overview

Item X-6 of the PROD-1c F8-3 workplan: four `ExecutionRepository` methods filtered on an agent or execution id alone, with no `user_id` filter (CLAUDE.md rule 4). The workplan said RLS was their scope. That holds only for callers that pass the cookie client. The executions route passes the service role, where RLS does not apply, so its ownership pre-check was the only guard on those reads. This slice makes the repository scope every read and write to the caller, so a future caller that forgets the pre-check still cannot reach another user's rows.

---

## 1. Scope

| Method | Before | After | Callers |
|---|---|---|---|
| `findByAgentId` | `agent_id` only | `agent_id` + `user_id`; new `userId` parameter (second) | executions route (service role) |
| `findById` | `id` only | `id` + `user_id`; new `userId` parameter | run-agent route (cookie client), calibration RCA service |
| `getTokenUsageByExecutionIds` | `execution_id in (…)` only | + `user_id`; new `userId` parameter | executions route (service role) |
| `getTokenUsageMapByExecutionIds` | passes ids through | passes `userId` through | none today |
| `updateLogs` | `id` only (a write) | `id` + `user_id`; new `userId` parameter (second) | run-agent route |
| `countByAgentId` | `agent_id` only | **removed**: no caller | — |
| `findRecentByAgentId` | `agent_id` only | **removed**: no caller | — |

`findByAgentId` and `getTokenUsageByExecutionIds` were not in the X-6 list but have the same gap, and they are the two that run with the service role. They are included.

Out of scope: the other `ExecutionRepository` methods already filter on `user_id` (`create`, `findRunningByAgentId`, `findForStatusQuery`).

---

## 2. Decisions

| # | Decision | Why |
|---|---|---|
| D-1 | Each scoped method takes `userId` as a required parameter and refuses an empty one before any query, returning `{ data: null, error }` | Same shape as `create` (F8-3). A caller that passes no user gets an error, never an unscoped read |
| D-2 | Remove `countByAgentId` and `findRecentByAgentId` instead of scoping them | No caller anywhere in the repo. Removing them takes away unscoped surface with no behaviour change. If one is needed later, it comes back scoped |
| D-3 | `updateLogs` logs the patch's field names, not the patch | The patch can carry the run's output (`logs.response`). Same rule as the WorkflowPilot logging slice |
| D-4 | Callers pass the session user (`user.id`) or the service's `userId` parameter; no caller logic changes | The calibration RCA service keeps its after-read owner check as a second guard |
| D-5 | Run rows whose `user_id` is not the agent's owner drop out of that owner's history | Pre-check on the live data: no row has a null `user_id`, and `token_usage` rows always match their execution's user. A small number of historical manual runs were started by a platform admin on another user's agent. Those rows belong to the admin who ran them, so they no longer show in the owner's history. **For SA to rule on** |

---

## 3. Files

| File | Change |
|---|---|
| `lib/repositories/ExecutionRepository.ts` | D-1 to D-3 |
| `app/api/agents/[id]/executions/route.ts` | Pass `user.id` to `findByAgentId` and `getTokenUsageByExecutionIds` |
| `app/api/run-agent/route.ts` | Pass `user.id` to `updateLogs` and `findById` |
| `lib/calibration/calibrationRcaService.ts` | Pass `userId` to `findById`; comment updated |
| `lib/repositories/__tests__/ExecutionRepository.ownerScope.test.ts` | New: O-1 to O-8 |
| `app/api/agents/[id]/executions/__tests__/auth.test.ts` | Assertions expect the user id |
| `app/api/run-agent/__tests__/route.test.ts` | T-5/T-5b read the new argument order; T-5 also pins the user id on `updateLogs` and `findById` |

---

## 4. Tests

| ID | Pins |
|---|---|
| O-1 to O-5 | Each scoped method filters on its id and `user_id` (chain-recording mock, no network) |
| O-6 | Each scoped method refuses an empty user id without calling `from` |
| O-7 | `countByAgentId` and `findRecentByAgentId` are gone |
| O-8 | Source scan, per query: every `.from(` in the file names `agent_executions` or `token_usage` as a literal, and the statement it starts filters on `user_id` (`.eq('user_id', …)`, or `user_id:` in an insert). It sees at least seven queries. A new unscoped query goes red however its method is declared, and so does a second query inside a scoped method or a table named through a variable |
| C-1 | `calibrationRcaService.test.ts`: the RCA reads the execution with the execution id and its own `userId` |

Mutation checks run by the implementer, each red then restored to green with the file byte-identical:

| # | Mutation | Result |
|---|---|---|
| M1 | Drop the `findByAgentId` user filter | 2 tests red |
| M2 | Drop the `findById` user filter | 2 red |
| M3 | Drop the `token_usage` user filter | 3 red |
| M4 | Drop the `updateLogs` user filter | 2 red |
| M5 | Disable the empty-user refusal in `findByAgentId` | 1 red |

After the review fixes (B-1, B-2), the survivors and two new shapes, each red then restored byte-identically:

| # | Mutation | Result |
|---|---|---|
| X16 | A new `private async` method with an unscoped read | Red (O-8) |
| X16b | A new method without `async`, unscoped | Red (O-8) |
| X17 | A second, unscoped query inside `findById` | Red (O-8) |
| X19 | A query whose table is named through a variable | Red (O-8) |
| X18 | Control: a plain `async` unscoped method | Red (O-8) |
| X8 | The calibration RCA passes `agentId` in place of `userId` | Red (C-1) |

---

## 5. Verification

- Affected suites, 13 suites and 276 tests, all pass after the review fixes. Command (a bracketed path is a regex, so it is escaped):
  `npx jest lib/repositories/__tests__/ExecutionRepository app/api/run-agent/__tests__ "app/api/agents/\[id\]/executions" lib/calibration/__tests__/calibrationRcaService.test.ts lib/repositories/__tests__/anon-default-repositories.guard.test.ts lib/execution/__tests__`
- Typecheck filtered to the touched files.
- After deploy: an agent's run history and the run-agent token figures look as before for the owner.

---

## 6. Reviews

_SA and QA sections are added below._

### SA review

**Reviewed by SA, 2026-12-01: plan and code in one pass.**
**Verdict: APPROVED WITH CHANGES.** Finding 1 is required before QA signs off; 2 to 4 are recommended in this slice; 5 to 8 are rulings and notes.

Checked: the diff, the new test file, every caller of `ExecutionRepository` in the tracked tree (`app/`, `lib/`, `components/`, `scripts/`, `tests/`, `hooks/`, plus `docs/` and `archive/` for the removed names), the owner policies on `agent_executions` and `token_usage`, and the run-agent pilot path that writes the row. The 6 affected suites give 96 tests, as §5 says (ownerScope, restored, executions auth, run-agent route, run-agent boundary guard, calibration RCA). One of SA's five runs of the run-agent route suite went red on T-5: `findById` received the agent id where the user id belongs. The files in this worktree were being changed by another session during the review (the repository file's modification time moved while SA was reading it), so that run most likely met a mutation in progress, which T-5 then caught as it should. The next runs were green and the repository diff is the one reviewed. Mutation runs should not share a worktree with other test runs. A full `tsc --noEmit` from this session (semantic pass ran; the repo's pre-existing errors are elsewhere) reports nothing in the touched files.

| # | Finding | Priority | Ruling |
|---|---|---|---|
| 1 | **O-8 can pass vacuously for exactly the case it exists to catch.** The chunk regex only starts a method at a line of the form two spaces then `async name(`. A new method declared `private async`, `public async`, `static async`, or without `async`, starts no chunk: its body is added to the method above it. If that method names `user_id` (the last method, `findForStatusQuery`, does), the scan stays green. SA ran the scan on copies of the file with an unscoped method appended: plain `async` goes red; `private async` and a non-`async` method stay green. The same rule lets a second, unscoped query inside an already-scoped method pass. The "sees all seven" check guards the existing methods only. | High (test) | **Required.** Scan per query, not per method: for each `.from('agent_executions'` or `.from('token_usage'` occurrence, take the chain up to the end of its statement and require `'user_id'` in that chain. Keep the "sees all seven" check as the count of matched queries (at least seven, one in each named method). Run the two mutations above (a `private async` method, and a non-`async` method, each with an unscoped query) and record them red in §4. Correct the §4 sentence "so it cannot pass vacuously" to say what is pinned. |
| 2 | No test pins the calibration RCA caller. `calibrationRcaService.test.ts` mocks `findById` and never checks its arguments, so passing `''` or a different id there stays green in Jest (only tsc would see a dropped argument, and only if the argument is removed). | Medium (test) | Recommended: assert `findById` is called with the execution id and the service's `userId`. |
| 3 | `docs/REPOSITORY_STRATEGY.md`, the `ExecutionRepository` "Key Methods" table, now lists the old signatures (`findById(id)`, `findByAgentId(agentId, options?)`, `updateLogs(id, logs)`, `getTokenUsageByExecutionIds(ids)`). | Low (doc) | Recommended: add `userId` to the four rows (and to `findRunningByAgentId`, already stale). |
| 4 | `getTokenUsageMapByExecutionIds` has no caller either. D-2's reasoning (no caller, so remove) applies to it as well. | Low | Optional. Scoping it is acceptable, since it now cannot read unscoped; removing it is also fine. Not blocking. |
| 5 | **Q1, correctness of the repository and the five call sites.** Each scoped method refuses an empty `userId` before `from`, then adds `.eq('user_id', userId)` to the same chain. The two executions-route reads pass `user.id`, which the ownership pre-check already ties to the agent. The run-agent `updateLogs` and `findById` pass `user.id`; the agent there is loaded with `findById(agent_id, user.id)` and the pilot writes its row with the session user, so the row and the filter agree. The calibration service passes its `userId` and keeps its after-read check. The `.eq().eq()` update has no `.or()`, so the known PostgREST update-with-or-and-select defect does not apply. **No caller missed:** the only callers of the changed methods are the five sites in the diff; nothing in `scripts/` or `tests/` calls them; the removed methods have no callers (the `countByAgentId` hits in docs are `MemoryRepository`). | — | Correct. |
| 6 | **Q2, D-2.** Removing `countByAgentId` and `findRecentByAgentId` is the right call: no caller anywhere, and removal leaves no unscoped surface for a future caller to reach for. O-7 pins it. | — | **Approved.** |
| 7 | **Q3, D-5.** Both tables already carry owner policies keyed on `auth.uid() = user_id`, so every cookie-client reader already hides runs whose `user_id` is not the reader. The filter makes the service-role executions route agree with that. The rows in question belong to the admin who ran them, and showing another user's run record (its logs can carry output) to the agent owner was itself a cross-user read. No back-fill or re-ownership of those rows. | — | **Accepted.** The PR body may say historical admin-started runs leave the owner's history; give no count, ids or names. |
| 8 | **Q4, `updateLogs` with `.select().single()` on no matching row.** It returns the PostgREST no-row error; step 5 logs it at error level and continues; step 6's `findById` then returns no data and the response falls back to the raw token figure. That is acceptable, and it is not new: the route uses the cookie client, whose owner UPDATE policy already matched zero rows for another user's id, and a missing row errored the same way before. The filter only changes the outcome if the client is ever switched to the service role, which is the point. | — | Acceptable. No change. |

**Q5, test quality.** O-1 to O-7 are sound: values are checked (not only column names), O-6 covers all five methods with a mock that would return data if reached, and M1 to M5 match the shapes. The one gap is O-8 (finding 1); finding 2 is the only caller left unpinned.

**Q6, public-repo rule.** The workplan, the new test file and the comments in the diff contain no project refs, local paths, real user ids (the test uses patterned placeholders), or keys. D-5 names a role ("a platform admin"), not a person. Clean.

**Optimisation suggestions (not blocking).**
- `findById` swallows its error without a log (pre-existing). A `warn` with the method and execution id would match the other methods.
- The executions route's `supabaseServer` comment says only "for server-side operations". Now that every read there is owner-scoped, a later slice could move it to the cookie client, or the comment could say why the service role is used (security rules: document intentional RLS bypass).
- §5: record the exact Jest command. A bracketed path such as `app/api/agents/[id]/...` is read as a regex and silently matches nothing, so name that suite by an unbracketed part of its path.

**Code approved for QA: Yes, once finding 1 is fixed and its two mutations are recorded red.**

### QA report

**QA, 2026-12-01.** Test mode: full. Strategy: A (Jest unit, chain-recording mocks, no network) plus mutation testing. Focus: security, api. Skipped: browser check (no UI change). Input source: TL prompt.

**Verdict (re-test after the review fixes): PASS, ready for commit.** B-1 and B-2 are fixed and their mutations now go red. B-3 is fixed. Two Low documentation and test-ergonomics items remain (E-4, E-5); neither blocks. See "Re-test after the review fixes" below.

_First pass: FAIL. B-1 (SA finding 1, required) was open: O-8 could pass vacuously. B-2 and B-3 were open too._

#### Runs

| Run | Result |
|---|---|
| Affected suites (`lib/repositories/__tests__/ExecutionRepository`, `app/api/run-agent/__tests__`, `app/api/agents/\[id\]/executions`, the calibration RCA test, `anon-default-repositories.guard`, `lib/execution/__tests__`) | 13 suites, 276 tests, all pass |
| Wider regression (`lib/repositories app/api/agents app/api/run-agent lib/calibration`), branch | 173 suites, 3694 tests, all pass |
| Same command on the base commit, extracted with `git archive` (not a git checkout) | 172 suites, 3682 tests, 1 fail |
| Difference | +1 suite, +12 tests: the new `ownerScope` file. The one base failure is `BusinessDataExportRepository` C-5 E-6, which shells out to `git grep` and fails only because the extracted copy is not a git repository. **No new failures.** |
| Typecheck: the 4 product files and 4 test files, through a temporary tsconfig that was deleted afterwards | 0 errors in those files. The 180 errors reported are all in other files they import, and those errors already exist. |

#### QA harness (37 cases, all pass)

These run against the real `ExecutionRepository`, using a proxy client that records every chained call.

| Check | Result |
|---|---|
| Each of the five scoped methods, plus `findByAgentId` with options, called as user A: exactly one `user_id` filter, its value is A, user B's id appears nowhere in the recorded chain, and there is no `or`, `filter` or `match` call. The same check run as B, with A absent. | Pass (12) |
| An empty user id, given as `''`, `undefined` or `null`, causes no `from` call and returns `{ data: null, error }` | Pass (18) |
| `findByAgentId` defaults (order by `started_at` descending, calibration excluded, no limit or range), and with options `limit` 3, `offset` 6, `includeCalibration`, `orderBy` and `ascending` (range 6 to 8, no `neq`). Offset alone still gives a page of 10. | Pass (3) |
| `getTokenUsageByExecutionIds([])` returns `[]` with no query, and the Map variant returns an empty Map with no query | Pass (2) |
| `findById` when no row matches gives null data and an error | Pass |
| `updateLogs` logs the patch's field names but not its content | Pass |

#### Mutations (each restored byte-identically, checked with cmp, with checksums confirmed at the end)

| # | Mutation | Result |
|---|---|---|
| X1 | Executions route `findByAgentId(agentId, agent.user_id)` | Green. Equivalent mutant: the agent is loaded scoped to `user.id`, so the two values are always the same. |
| X2 | Executions route, arguments swapped: `findByAgentId(user.id, agentId)` | Red (T3 + T4) |
| X3 | Executions route `findByAgentId(agentId, agentId)` | Red (T3 + T4) |
| X4 | Executions route `getTokenUsageByExecutionIds(ids, agentId)` | Red (T9) |
| X5 | Run-agent `updateLogs(id, agent_id, …)` | Red (T-5) |
| X6 | Run-agent `findById(id, agent_id)` | Red (T-5) |
| X7 | Run-agent `updateLogs(id, agent.user_id, …)` | Green. Equivalent mutant, same reason as X1. |
| X8 | Calibration RCA `findById(executionId, agentId)` | **Green: B-2** |
| X9 | `findByAgentId` filter changed from `user_id` to `agent_id`, value still the user id | Red (O-1, O-8) |
| X10 | Token-usage filter changed from `user_id` to `execution_id`, value still the user id | Red (O-3, O-4, O-8) |
| X11 | `updateLogs` empty-user refusal disabled | Red (O-6) |
| X12 | `findById` empty-user refusal disabled | Red (O-6) |
| X13 | The Map variant passes an execution id in place of the user id | Red (O-4, O-6) |
| X14 | `findByAgentId` filters `user_id` on the agent id | Red (O-1) |
| X15 | `updateLogs` filters `user_id` on the execution id | Red (O-5) |
| X16 | A new `private async` method with an unscoped `agent_executions` read | **Green: B-1** |
| X17 | A second, unscoped `token_usage` query inside `getTokenUsageByExecutionIds` | **Green in the repository suite: B-1.** The QA harness's empty-ids case catches this exact placement, but only because the query sits in the empty-ids branch. |
| X18 | Control: a plain `async` unscoped method | Red (O-8) |

**Callers.** No caller uses the old signatures anywhere in the tracked tree, including `scripts/` and `tests/`. The only callers are the five call sites in the diff. The one hit in `archive/` is a comment in an excluded file. `countByAgentId` and `findRecentByAgentId` have no remaining callers; the other `countByAgentId` hits are on `MemoryRepository`.

#### Issues found

**Bugs (must fix before commit)**

1. **B-1: O-8 can pass vacuously (SA finding 1, still open).** File: `lib/repositories/__tests__/ExecutionRepository.ownerScope.test.ts`. Severity: High (test). It blocks sign-off because SA made it a condition.
   - Steps to reproduce: add a `private async` method with an unscoped `.from('agent_executions')` read (X16), or add a second, unscoped query inside a scoped method (X17), then run the `ownerScope` suite.
   - Expected: O-8 goes red.
   - Actual: all 22 tests in the repository suites stay green.
   - Fix: as SA ruled, scan per query chain and not per `async` method chunk. Record X16 and X17 as red in §4.
2. **B-2: the calibration RCA call site is not pinned (SA finding 2, still open).** File: `lib/calibration/__tests__/calibrationRcaService.test.ts`. Severity: Medium (test).
   - Steps to reproduce: pass `agentId` in place of `userId` to `findById` (X8).
   - Expected: red.
   - Actual: all 18 tests stay green.
   - Fix: assert `findById` is called with the execution id and the service's `userId`.

**Edge cases (nice to fix)**

1. **B-3: `docs/REPOSITORY_STRATEGY.md` still lists the old signatures (SA finding 3, still open).** The `ExecutionRepository` method table still shows `findById(id)`, `findByAgentId(agentId, options?)`, `updateLogs(id, logs)`, `findRunningByAgentId(agentId)` and `getTokenUsageByExecutionIds(ids)`. Severity: Low (doc).
2. **Behaviour change:** `getTokenUsageByExecutionIds([], '')` now returns an error where it used to return `[]`, because the user check runs before the empty-list check. The executions route only calls it with a non-empty list, so nothing is affected today. Recorded only so it is not a surprise later.
3. **§5 count:** §5 says 6 suites and 96 tests. The command QA ran (above) gives 13 suites and 276 tests, because `lib/execution/__tests__` and the boundary guard are included. Record the exact command when §5 is updated.

#### Re-test after the review fixes

The four product files are byte-identical to the first pass, so the wider regression, the harness and the typecheck above still hold. Only tests and docs changed.

| Run | Result |
|---|---|
| The §5 command, run verbatim | 12 suites, 263 tests, all pass. **The executions auth suite is not in it:** see E-4 |
| The same command with the bracket escaped (`app/api/agents/\[id\]/executions`) | 13 suites, 276 tests, all pass |

Mutations, each restored byte-identically (cmp after each, checksums confirmed at the end):

| # | Mutation | Result |
|---|---|---|
| X8 | Calibration RCA `findById(executionId, agentId)` | Red (C-1). B-2 fixed |
| X16 | A new `private async` method with an unscoped read | Red (O-8). B-1 fixed |
| X17 | A second, unscoped `token_usage` query inside `getTokenUsageByExecutionIds`, in the empty-ids branch | Red (O-8). B-1 fixed |
| X20 | New placement: `findForStatusQuery`'s execution-id branch rebuilds the query from `.from('agent_executions')` without the user filter | Red (O-8, R-5) |
| X21 | New placement: `updateLogs` drops `.eq('user_id', …)` and writes `user_id: userId` into the patch | O-8 green, because it accepts `user_id:` anywhere in the statement. **O-5 red**, so the suite still catches it. A blind spot of the scan, covered by the behaviour test. Not a finding |

O-8 false-red probes, using legitimate code that should stay green:

| # | Legitimate change | Result |
|---|---|---|
| F1 | `Array.from(tokenMap.keys())` added in `getTokenUsageMapByExecutionIds` | O-8 red: the `.from(` pattern also matches `Array.from(`, and `tokenMap.keys(` is not a table literal. **E-5** |
| F2 | `findById` split into `let q = …from(…).eq('id', id);` then `q = q.eq('user_id', userId);` | O-8 red. QA accepts this as intended strictness: the owner filter is mandatory, so it belongs in the statement that opens the query. The file's existing conditional chains (`findByAgentId`, `findForStatusQuery`) already put it there. Not a finding |

**Edge cases added in the re-test (nice to fix, Low)**

4. **E-4: the §5 command does not run the executions auth suite.** §5 says the bracketed path is escaped, but the command shows `"app/api/agents/[id]/executions"` unescaped. Jest reads that path as a regex, `[id]` becomes a character class, and the suite matches nothing. Run verbatim, the command gives 12 suites and 263 tests, not the 13 and 276 recorded. Fix: write it as `"app/api/agents/\[id\]/executions"`. Severity: Low (doc).
5. **E-5: O-8 goes red on a legitimate `Array.from(`, `Buffer.from(` or similar.** Its pattern `\.from\(` also matches those calls, and a non-table argument then fails the literal-table check with an unclear message. It fails safe: a false red, never a false green. It is realistic for this file because `getTokenUsageMapByExecutionIds` already builds a `Map`. Fix if wanted: match `this.supabase` (or `supabase`) followed by `.from(`, or skip a `.from(` preceded by an identifier other than the client. Severity: Low (test).

**Final status**
- [x] All acceptance criteria pass, ready for commit. No bug is open. B-1 to B-3 are fixed; E-4 and E-5 are Low and optional.
- [ ] Issues found: Dev must address before commit

### Review fixes (implementer)

| Finding | Fix | Check |
|---|---|---|
| SA 1 / B-1 | O-8 rewritten to scan per query: every `.from(` must name one of the two tables as a literal, and its statement must filter on `user_id` | X16, X16b, X17 and X19 red; control X18 red; §4 |
| SA 2 / B-2 | C-1: the happy-path RCA test asserts `findById('exec-1', 'u1')` | X8 red |
| SA 3 / B-3 | `docs/REPOSITORY_STRATEGY.md`: method table shows the `userId` parameters and the rule; Change History row | — |
| SA 4 | `getTokenUsageMapByExecutionIds` kept, scoped (SA: either is fine) | O-4, O-6 |
| QA edge 2 | `getTokenUsageByExecutionIds([], '')` now returns an error: accepted, the empty user id is the caller fault | O-6 |
| QA edge 3 / SA note | §5 records the exact command and the 13 / 276 count | — |

Affected suites after the fixes: 13 suites, 276 tests, all pass. QA re-run of X8, X16 and X17 owed.

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-01 | Created | Scope, decisions D-1 to D-5, tests O-1 to O-8, mutation results |
| 2026-12-01 | QA report | FAIL: B-1 (SA finding 1 still open, O-8 can pass vacuously) and B-2 (calibration call site not pinned). No regressions. Harness 37/37 pass; mutations X1 to X18 |
| 2026-12-01 | Review fixes | B-1: O-8 scans per query; B-2: calibration call site pinned (C-1); B-3: REPOSITORY_STRATEGY method table. X8, X16, X16b, X17, X19 red; 13 suites / 276 tests pass |
| 2026-12-01 | QA re-test | PASS: B-1 to B-3 fixed. X8, X16, X17 and the new X20 red. 13 suites, 276 tests with the bracket escaped. Low items open: E-4 (the §5 command as written drops the executions auth suite) and E-5 (O-8 goes red on `Array.from(`) |
| 2026-12-01 | E-4, E-5 fixed | §5 command escapes the bracketed path (13 suites / 276 tests run verbatim); O-8 skips `Array.from(` and `Buffer.from(` (an `Array.from` helper stays green, X16 still red) |
