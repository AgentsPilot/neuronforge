# Workplan: Queue receiver hardening (`/api/cron/process-queue`)

> **Last Updated**: 2026-12-08

## Overview

`app/api/cron/process-queue/route.ts` is the Upstash QStash receiver that runs one agent job per request. It is reachable without a session by design: QStash calls it, and the job body (`agent_id`, `user_id`, `execution_id`, …) is trusted because `verifySignatureAppRouter` checks the QStash signature. The header comment from identity sweep B6 (PR #746) records that contract and says any change to how identity is derived here needs a new review — this workplan is that review's input.

This plan hardens the file in four ways, and nothing else:

1. **Scope the agent lookup to the job's owner**, and refuse a job whose agent does not belong to its user, before anything is written.
2. **Generic error body outside development**, in the CLAUDE.md error format.
3. **Verify the signature in every environment** (SA ruling 6: Option D, the wrapper is applied unconditionally).
4. **Structured Pino logging** in place of every `console.*` call, with a correlationId and no user-written content.

Plus, approved by the user as SQ-1: the owner filter on every `agent_executions` update and on the `agents` run-times update.

Repository migration (CLAUDE.md rule 1) is **a recorded follow-up, not done** (user answer SQ-2; §7). Removing the receiver is a separate parked decision and is out of scope.

**Developer:** Dev
**Requirement:** user-approved scope in the task brief (items 1–4 above); no separate requirement MD
**Branch:** `fix/process-queue-hardening` (off `main` 65734ab1)
**Date:** 2026-12-07
**Status:** Code complete; SA approved, QA PASS WITH NOTES (G-1/G-2 closed); awaiting the user's diff approval

---

## Table of Contents

1. [Analysis Summary](#1-analysis-summary)
2. [Item 1: owner-scoped agent lookup](#2-item-1-owner-scoped-agent-lookup)
3. [Item 2: generic error body](#3-item-2-generic-error-body)
4. [Item 3: signature check in every environment](#4-item-3-signature-check-in-every-environment)
5. [Item 4: Pino conversion](#5-item-4-pino-conversion)
6. [Files to Create / Modify](#6-files-to-create--modify)
7. [Follow-up, not done: rule-1 direct database calls](#7-follow-up-not-done-rule-1-direct-database-calls)
8. [Other observations (not in scope)](#8-other-observations-not-in-scope)
9. [Tests and mutation proofs](#9-tests-and-mutation-proofs)
10. [Task List](#10-task-list)
11. [Questions for SA](#11-questions-for-sa)
12. [Implementation](#12-implementation)
13. [SA Review Notes](#sa-review-notes)
14. [QA Testing Report](#qa-testing-report)
15. [Commit Info](#commit-info)
16. [Change History](#change-history)

---

## 1. Analysis Summary

| Aspect | Today (main 65734ab1) |
|---|---|
| Entry | `POST` = `verifySignatureAppRouter(handler)` when `NODE_ENV === 'production'`, otherwise the bare `handler` (`route.ts:438-440`) |
| Database client | Module-scope service-role client built with `createServerClient` from `@supabase/ssr` (`route.ts:26-36`) |
| Agent lookup | `agents.select('*').eq('id', agent_id).single()` — no owner filter (`route.ts:201-205`) |
| Writes before the lookup | `updateExecution(running)` and `insertExecutionLog` run **before** the lookup (`route.ts:185-198`); on a retry the handler also writes `retry_count` and a log row before calling `processAgentJob` (`route.ts:403-417`) |
| Writes on failure | The `catch` marks the execution failed, inserts a log row, updates the agent's `last_run`/`next_run` by `id` alone, and increments stats (`route.ts:355-376`) |
| Error reply | `500 { success: false, error: error.message }` — unguarded (`route.ts:427-433`) |
| Logging | 16 `console.*` calls (lines 49, 81, 84, 111, 114, 130, 133, 163, 166, 177, 227, 250, 332, 349, 394, 425) |
| Input validation | None: the body is cast to `AgentJobData` |

**Library behaviour (installed `@upstash/qstash` 2.8.4, `nextjs.js`):**

- `verifySignatureAppRouter(handler, config?)` reads `QSTASH_CURRENT_SIGNING_KEY` and `QSTASH_NEXT_SIGNING_KEY` **when it is called** and throws if either is missing. Called at module scope, that is a throw at module load. `next build` evaluates route modules, so a deployed build with a missing key fails the build; `build.yml` sets placeholder keys for that reason (`CI_BUILD_GATE_WORKPLAN.md` recorded the failure with the key absent).
- The returned wrapper answers `403` when the `Upstash-Signature` header is missing, and otherwise verifies the JWT (issuer, body hash) with the current key, then the next key.

**QStash status semantics (Upstash docs, "Retry" and "Dead Letter Queue"):**

- Any non-2xx reply is retried, up to the message's retry count. The publisher in `lib/queues/qstashQueue.ts` sets `retries: 3`; a schedule created in the Upstash console carries its own setting.
- A reply of **`489` with the header `Upstash-NonRetryable-Error: true`** marks the message failed at once, skips the remaining retries, and forwards it to the Dead Letter Queue for manual review.
- After the retries run out, the message also goes to the DLQ (and any failure callback fires).

**Guards that pin this file (must stay green):**

| Guard | What it requires of this file |
|---|---|
| `lib/security/__tests__/identity-surface.guard.test.ts` (I2) | A bare `verifySignatureAppRouter(` call stays in the file — it is the file's session source, because the handler reads `body.user_id` |
| `lib/__tests__/envConfigHardening.guard.test.ts` (G-6, `CRON_AUTH_EXEMPT`) | `stillHas: [/verifySignatureAppRouter\(/]` |
| `lib/admin/environment/__tests__/catalogueDrift.guard.test.ts` (G3-1c) | `QSTASH_CURRENT_SIGNING_KEY` / `QSTASH_NEXT_SIGNING_KEY` carry `consumedBy: 'sdk'` in the catalogue. **If app code reads either name from `process.env`, G3-1c fails** ("an entry carries a consumedBy marker although code does read it"). This rules out any option that tests the keys directly in the route. Option D (§4) reads neither name |

---

## 2. Item 1: owner-scoped agent lookup

**Change.** The agent is looked up by `agent_id` **and** `user_id` from the job body, and the lookup moves to the start of the handler, **before any write** — including the retry bookkeeping. This follows the `tenant-isolation-guard` skill: under the service role, the runner is the tenant boundary, so the ownership pre-check fails closed before any mutation.

```text
handler
  1. req.json() + Zod parse of the whole body         -> 489 if either fails, no database read
  2. look up agent by id + user_id (maybeSingle)
       - database error                              -> throw -> 500 (retryable)
       - no row                                      -> 489 (non-retryable), no writes
  3. retry bookkeeping (retry_count, log row)         -- only now
  4. processAgentJob(job, agent, log)                 -- receives the agent, no second lookup
```

**Schema (SA ruling 2), defined in the route file, applied to the whole body.** Unknown keys are stripped (the `z.object` default). The handler uses the parsed value only.

| Field | Rule |
|---|---|
| `agent_id`, `user_id`, `execution_id` | `z.string().uuid()` — the only sender is our own publisher, which always sends UUIDs; a malformed id would otherwise reach Postgres as a type error and be classed as retryable |
| `execution_type` | `z.enum(['manual', 'scheduled'])` |
| `use_agentkit` | optional boolean |
| `cron_expression`, `timezone`, `override_user_prompt` | optional strings |
| `input_variables` | optional `z.record(z.unknown())` |

A `req.json()` failure and a schema failure both answer `489` with the generic refusal body. The log line for a parse failure carries no Zod issue list and no body (RC-5), because Zod issues echo the received values.

**Query.** `.from('agents').select('*').eq('id', agent_id).eq('user_id', user_id).maybeSingle()`. `maybeSingle()` instead of `.single()` so "no row" (`data: null, error: null`) is told apart from a real database error. That split matters for the status code: a transient database error must stay **retryable**, or a legitimate job would be dropped to the DLQ.

**Status choice: `489` + `Upstash-NonRetryable-Error: true`** for "agent not found for this owner" and for a malformed job. **This is the SA-approved refusal convention for QStash receivers only** (SA ruling 7, RC-6), taken from the Upstash docs section *QStash › Features › Retry › "Non-Retryable Error"*. It is recorded in the route's header comment too. It is behaviour of the QStash service, not of the SDK, and it cannot be probed live while nothing publishes to the receiver. Reasons:

- The outcome is deterministic: retrying cannot change it, so each retry would only repeat the work and the log noise.
- It is the documented way to stop QStash retrying; the message lands in the DLQ, where it is visible for review rather than silently dropped.
- A `4xx` such as `403`/`404` would still be **retried** by QStash (any non-2xx is), so it does not achieve "non-retryable".
- A `2xx` would stop retries but would record the job as delivered successfully, hiding the refusal.

**Reply body (generic):** `{ success: false, error: 'Job refused' }` in every environment, never with `details`. No ids echoed, no reason given (not-found and not-owned are deliberately indistinguishable). A `log.warn({ event: 'process_queue_job_refused', reason, agentId, executionId }, …)` on the request's child logger records it server-side, ids only (RC-5). `reason` is a fixed code: `invalid_body` or `agent_not_found`.

**Refused safely means no writes (SA ruling 3).** On refusal nothing is written: no execution update, no execution log row, no `agents` update, no stats increment. The message stays visible in the DLQ.

**Agent status (SA ruling 4).** The existing archived/inactive check stays where it is, with today's behaviour (throws → marked failed → 500). After item 1 that agent is proven to belong to the job's owner, so its failure writes are on the owner's own rows.

**Owner filter on the other writes (SQ-1, approved by the user).** Every `agent_executions` update (`updateExecution`, including the retry bookkeeping) and the `agents` run-times update now also carry `.eq('user_id', user_id)`. After step 2 the agent is proven owned, but `execution_id` is not; the filter scopes that effect to the owner. **No "execution row exists" pre-check** is added (SA ruling 1): a scheduled message reuses one `execution_id` on every tick and no row is guaranteed to exist for it, so a pre-check would refuse legitimate jobs. A scoped update that matches no row is the correct outcome.

---

## 3. Item 2: generic error body

The `catch` in the handler replies:

```typescript
return NextResponse.json(
  {
    success: false,
    error: 'Failed to process job',
    details: process.env.NODE_ENV === 'development' ? message : undefined,
  },
  { status: 500 } // retryable: QStash retries non-2xx replies
);
```

`500` is kept on purpose: an unexpected failure (agent run error, database outage) is the case retries exist for. The full error goes to the log as `{ err }` (§5). The execution row's `error_message` and the execution log row keep the real message, as today: those are internal records, not the HTTP reply.

The `489` refusal body (§2) is generic in every environment and carries no `details`.

---

## 4. Item 3: signature check in every environment

**Choice: Option D, wrap unconditionally** (SA ruling 6).

```typescript
export const POST = verifySignatureAppRouter(handler);
```

The `NODE_ENV` branch, which was the cause of the gap, is gone. The wrapper is applied in every environment.

| Property | Result |
|---|---|
| Production / preview builds | Unchanged: wrapper applied; a missing key still throws at load and fails `next build` |
| CI build | Unchanged: `build.yml` sets placeholder keys |
| Local `next dev`, keys set | Signature verified, as in production. Local testing goes through the Upstash local QStash server, which signs with its own keys |
| Local `next dev`, keys absent | Only this route fails, when it is requested: the module error names the missing variable. The handler never runs |
| Jest | Tests set placeholder keys before importing the route; a test without keys proves the import throws (T-12) |
| Guards | `verifySignatureAppRouter(` stays; no `process.env.QSTASH_*` read, so G3-1c is untouched |
| Other files touched | None; `build.yml` unchanged |

The header comment now says the wrapper is applied in every environment, keeps the "needs a new review" sentence, and records the `489` convention (RC-6).

### Rejected alternatives

- **Option A — verify wherever keys exist, export a `503` refuser when the library throws.** Not approved (SA ruling 6). It fails closed too, but it would be the first "fallback export when the library throws" in the codebase (a new pattern under rule 7), and it keys off any throw.
- **Option B — refuse outside production unless an opt-in flag is set.** Not approved. It keeps an unverified path behind a flag, needs a new catalogue entry and its tests in two more files (drift guard G3-1a), and is a new pattern.

---

## 5. Item 4: Pino conversion

- `const logger = createLogger({ module: 'ProcessQueueAPI' })` from `@/lib/logger`.
- Per request: `correlationId = req.headers.get('x-correlation-id') || crypto.randomUUID()`, `log = logger.child({ correlationId, qstashMessageId })`, where `qstashMessageId` is the `Upstash-Message-Id` header (ties a log line to the message in the Upstash console). The helpers and `processAgentJob` take `log` as a parameter instead of using a module logger, so every line carries the correlationId.
- Context first, message second; errors always as `{ err }`.
- **Never logged:** the job body, `override_user_prompt`, `input_variables`, `agent.user_prompt` / `system_prompt`, input values, the agent's name, the execution result. Ids, counts, durations, flags and statuses only.

| Line | Today | Becomes |
|---|---|---|
| 49 | `console.error('Error parsing cron expression:', error)` | `log.warn({ err }, 'Invalid cron expression; next run falls back to one hour')`. The code does not log the expression as a field, but the `cron-parser` error inside `err` can quote the invalid token (for example `Invalid characters, got value: <token>`). That token is a schedule setting, not free text, and is accepted under SA ruling 10 |
| 81, 84 | execution update failed / threw | `log.error({ err, executionId }, 'Failed to update execution')` |
| 111, 114 | log insert failed / threw | `log.error({ err, executionId }, 'Failed to insert execution log')` |
| 130, 133 | stats RPC failed / threw | `log.error({ err, agentId }, 'Failed to update agent stats')` |
| 163, 166 | run-times update failed / threw | `log.error({ err, agentId }, 'Failed to update agent run times')` |
| 177 | start, with ids | `log.info({ agentId, executionId, userId, executionType }, 'Job started')` |
| 227 | logs `agent.agent_name` | `log.info({ agentId, useAgentKit }, 'Executing agent')` — **name dropped** (user-written) |
| 250 | count of input values | `log.debug({ inputCount }, 'AgentKit input values loaded')` |
| 332 | completed | `log.info({ agentId, executionId, durationMs }, 'Job completed')` |
| 349 | failed, logs `error.message` | `log.error({ err, agentId, executionId, durationMs }, 'Job failed')` |
| 394 | received, selected body fields | `log.info({ agentId, executionId, executionType, retryCount, isRetry }, 'Job received')` |
| 425 | handler catch | `log.error({ err, agentId, executionId }, 'Job processing error')` — ids only (RC-5) |
| new | refusal (§2) | `log.warn({ event: 'process_queue_job_refused', reason, agentId, executionId }, 'Job refused')` — ids only; on a parse failure the ids are omitted and no Zod issue list is logged (RC-5) |

16 `console.*` calls today; 0 after. Each helper keeps two log calls (Supabase error, thrown error), so each path keeps its own message.

Also: the `AgentJobData` import from the publisher module is dropped; the job type is `z.infer` of the in-file schema (SA ruling 2). The test therefore never loads the publisher module, which builds its own client at module scope.

---

## 6. Files to Create / Modify

| File | Action | Reason |
|---|---|---|
| `app/api/cron/process-queue/route.ts` | modify | Items 1–4 and SQ-1 |
| `app/api/cron/process-queue/__tests__/route.test.ts` | create | Route test, no network (§9) |
| `docs/workplans/process-queue-hardening-workplan.md` | create | This plan |

No other file. No migration, no catalogue change, no change to `build.yml` (Option D needs none).

---

## 7. Follow-up, not done: rule-1 direct database calls

CLAUDE.md rule 1 requires repositories. The file makes these direct calls through its own service-role client. **None is migrated in this change: the user chose a follow-up (SQ-2).** The follow-up is worth doing **only if the receiver is kept**; if the receiver is removed, the calls go with it. Beyond the table below, the follow-up must carry two points: the `UpdateAgentInput` type gap (no `last_run`, R-4) and the `findById` not-found-vs-error split (R-5). Line numbers are those of `main` 65734ab1.

| # | Line | Call | Existing repository | Coverage |
|---|---|---|---|---|
| R-0 | 26-36 | Module-scope `createServerClient(url, SERVICE_ROLE_KEY)` from `@supabase/ssr` | `supabaseServer` (`@/lib/supabaseServer`), the default client of every repository below | Full |
| R-1 | 72-78 | `agent_executions.update(...).eq('id', executionId)` (now also `.eq('user_id', …)`, SQ-1) | `ExecutionRepository.updateLogs(executionId, userId, patch)` | Full, same `user_id` scope. It uses `.select().single()`, so a scoped update that matches no row (a schedule's reused `execution_id`, SA ruling 1) comes back as an error; the follow-up must treat that as a non-event |
| R-2 | 100-108 | `agent_execution_logs.insert(...)` | `ExecutionLogRepository.create(input)` | Full, same columns |
| R-3 | 123-127 | `rpc('increment_agent_stats', ...)` | `AgentStatsRepository.incrementStats(agentId, userId, success)` | Full |
| R-4 | 157-160 | `agents.update({ last_run, next_run, updated_at }).eq('id', agentId)` | `AgentRepository.update(id, userId, input)` | Partial: `UpdateAgentInput` has `next_run` but **not `last_run`** — a type-only extension in `lib/repositories/types.ts` would be needed (another file). Also adds `user_id` scope and excludes deleted agents |
| R-5 | 201-205 | `agents.select('*').eq('id', agent_id).single()` | `AgentRepository.findById(id, userId)` | Full, and is item 1 itself. It also excludes `status = 'deleted'`. Caveat: it uses `.single()` and folds "no row" into `error`, so it cannot tell not-found from a database error — §2 needs that split. Using it would need either a `maybeSingle` variant or checking for `PGRST116` in the route |
| R-6 | 238-245 | `agent_configurations.select('input_values, input_schema')` scoped by agent and user | `AgentConfigurationRepository.getInputValues(agentId, userId)` | Full, same query |
| — | 285-291 | Passes the client into `runAgentWithContext({ supabase, ... })` | n/a | Not a direct call in this file; the callee's own access is out of scope |

When the follow-up lands, the test mocks `@/lib/supabaseServer` instead of `@supabase/ssr`; the assertions do not change.

---

## 8. Other observations (not in scope)

Recorded for SA; none is acted on here.

- **O-1 Receiver still deployed; no in-app sender (corrected per SA ruling 9).** `app/api/run-agent/route.ts` contains an `addManualExecution` call inside `if (use_queue)`, but that branch is unreachable: every earlier path either sets a non-null `executionResult` and returns from the `if (executionResult)` block, or returns `500`. The route's own test file records the same (SA ruling D-6). `app/api/run-scheduled-agents/route.ts` no longer sends to QStash either; it delegates to `lib/execution/scheduledAgentRunner`. The only remaining in-repo callers of the publisher are manual scripts under `scripts/`. So any message the receiver gets can come only from schedules that already exist on the QStash side; whether any exist is a configuration fact. This feeds the removal decision and does not change this plan.
- **O-2 A bad signature answers 500, not 403.** The library's `receiver.verify` throws a `SignatureError` instead of returning `false`, and the wrapper does not catch it, so Next.js answers `500`. Fails closed (the handler never runs), but the status is wrong and QStash-style retries would follow. Changing it means wrapping the library wrapper — a new pattern; left alone.
- **O-3 The signed URL is not checked.** The wrapper does not pass the request URL, so the JWT's `sub` claim is not compared. Library default; noted only.
- **O-4 The 200 reply echoes the full run result** (`result: executionResult`) back to QStash, where it is kept with the message. Minimising that body is a separate change.
- **O-5 No audit entry for a refused job.** The file records no audit today; a refusal adds a Pino warn only.
- **O-6 The local test script no longer reaches the handler unsigned.** `scripts/test-qstash-local.ts` posts unsigned requests to the local route. After item 3 it gets a `403` (keys set) or a module error (keys unset). This is a direct consequence of the approved item 3. Retiring or adapting the script belongs with the receiver-removal decision.
- **O-7 The in-file lookup does not exclude deleted agents.** Unlike `AgentRepository.findById`, the owner-scoped lookup does not filter `status = 'deleted'`. The rule-1 follow-up (R-5) brings that exclusion with it.

---

## 9. Tests and mutation proofs

**File:** `app/api/cron/process-queue/__tests__/route.test.ts`

**Conventions followed** (from `app/api/cron/check-free-tier-expiration/__tests__/route.test.ts` and the R7 health route test): `jest.mock('@/lib/logger')` with a recording fake whose `child` returns itself; module-level mocks declared before use; `NextRequest` built directly; the route re-imported per test inside `jest.isolateModules`, with no test-only export from the route. `testEnvironment: 'node'`. The file sits under `__tests__/`, so `jest.gate.config.js` collects it automatically; `tests/jest-no-network.ts` refuses any connection.

**Mocks (no network):**

- `@supabase/ssr` → `createServerClient` returns a **filter-honouring fake**: it records every `.from(table)` chain with its `.eq()` filters, operation and payload, and for an update it records how many fixture rows **every** filter matched. A read returns a fixture row only when every filter matches it. That is what lets "drop the owner filter" mutations turn a test red.
- `@/lib/utils/runAgentWithContext`, `@/lib/agentkit/runAgentKit` → spies.
- `@upstash/qstash/nextjs` → one mock whose `verifySignatureAppRouter` is a recorded pass-through for the behaviour tests, and delegates to `jest.requireActual` (the **real** library, 2.8.4) for the signature tests. The real library loads under Jest; nothing in it is mocked in those tests.
- `NODE_ENV` and the two signing keys are set per test and restored in `afterEach` (test files are outside the drift guard's scan).

**Fixtures.** Log-content sentinels (`SENTINEL-PROMPT`, `-INPUT`, `-NAME`, `-USERPROMPT`, `-RESULT`) sit in the job's prompt and inputs, the agent row and the run result. They are kept apart from `DETAIL-MARKER-500`, the 500-path error message, which is expected inside `err` and is not a leak (RC-4).

| # | Test |
|---|---|
| T-1 | Happy path, legacy runner: `200`; `runAgentWithContext` once with `userId` = job `user_id`; execution statuses `running` → `completed`; the wrapper was applied |
| T-2 | Happy path, AgentKit: `runAgentKit` once with the owner; the configuration read is filtered by agent **and** owner |
| T-3 | Agent belongs to another user → `489`, `Upstash-NonRetryable-Error: true`, body exactly `{ success: false, error: 'Job refused' }`; no runner; **zero writes**; the lookup filtered by id and owner |
| T-4 | Same refusal on a retry (`upstash-retried: 2`) → still zero writes |
| T-5 | Lookup database error → `500` (retryable), no non-retryable header, no write, no runner |
| T-6 | Malformed job (missing `user_id`; non-UUID `agent_id`; unknown `execution_type`) → `489` + header, generic body, **no database call** |
| T-7 | Runner throws; `NODE_ENV=test` → `500`, body exactly `{ success: false, error: 'Failed to process job' }`; raw text has neither the message nor a `details` key |
| T-8 | Same in `development` → `details` is the error message |
| ~~T-9~~ | Dropped with Option A (RC-1) |
| T-10 | Real library, keys set, no `Upstash-Signature` → `403`; no runner, no database call |
| T-11 | Real library, a correctly signed request (HS256 JWT built with `node:crypto`: issuer `Upstash`, `body` = base64url SHA-256 of the body) → `200`, runner once |
| T-11b | Real library, signed with another key → never `200`, no runner, no database call (the library throws, O-2, so both a non-200 and a throw are accepted) |
| T-12 | Real library, keys unset → importing the route **throws**, under `NODE_ENV` `test`, `development` and `production` |
| T-13 | Four requests (success, refusal, failure, AgentKit): `child` was called with each request's `correlationId` and the QStash message id; no logger call's arguments contain any log-content sentinel |
| T-14 | Source scan of `route.ts`: block and line comments stripped, split on `\r?\n` (CRLF-safe); no `console.` remains; `createLogger(` is present |
| T-15 | The three guards that pin this file, run unchanged (§12) |
| T-16 | A legitimate retry (`upstash-retried: 1`) writes `retry_count` exactly once, then the runner runs (positive control for T-4) |
| T-17 | A runner failure keeps its bookkeeping: execution `failed`, one error log row, one `agents` run-times update (filtered by id **and** owner), stats RPC with `success: false` |
| T-18 | Malformed JSON → `489` + header, no database call |
| T-19 | Inactive agent keeps today's behaviour: `500`, no runner, failure writes made (pins ruling 4) |
| T-20 | The refusal body has no `details`, even in `development` (both refusal kinds) |
| T-21 | The execution row belongs to another user → every `agent_executions` update is filtered by id **and** owner and matches **zero** rows (SQ-1) |

**How the mutations are proven:** a small Node script copies `route.ts` byte-for-byte to a backup, then for each mutation: checks that its search text occurs exactly once, writes the mutated file (temp file + rename, never truncate), runs the whole route test file, records every failing test, restores from the backup and byte-compares it with the original (`cmp`). Search texts carry explicit `\r\n` because the file is CRLF in the working tree. Results are in §12.

---

## 10. Task List

- ✅ T-0: SA reviewed this workplan; RC-1 to RC-7 folded in; the user answered SQ-1 (yes) and SQ-2 (follow-up)
- ✅ T-1a: Request logger and correlationId; helpers take `log`
- ✅ T-1b: In-file Zod schema on the whole body (ruling 2); malformed JSON and a schema failure both answer `489`
- ✅ T-1c: Owner-scoped agent lookup moved before every write; `489` + non-retryable header on no row; `500` on a lookup error; `processAgentJob` receives the agent
- ✅ T-1d: `.eq('user_id', user_id)` on every `agent_executions` update and on the `agents` run-times update (SQ-1)
- ✅ T-2: Generic `500` body with development-only `details`
- ✅ T-3: `POST = verifySignatureAppRouter(handler)` in every environment (Option D); header comment updated with the `489` convention
- ✅ T-4: All 16 `console.*` calls replaced per §5; the publisher-module type import dropped for `z.infer`
- ⬜ T-5: Repository migration R-0..R-6 — **follow-up** (SQ-2), only if the receiver is kept
- ✅ T-6: Route test (§9); T-15 guards run
- ✅ T-7: Mutation proofs recorded (§12)
- ✅ T-8: Typecheck (touched files), ESLint, `npm run build` (§12)
- ✅ T-9: Status → Code Complete; TL notified for SA code review

---

## 11. Questions for SA

All seven questions were ruled on (SA Review Notes, rulings 1-7). Scope answers from the user:

- **SQ-1 (owner filter on the other writes): YES.** Applied to every `agent_executions` update, the retry bookkeeping included, and to the `agents` run-times update; pinned by T-21 (and T-17 for the run-times filter). No "execution row exists" check was added, per ruling 1.
- **SQ-2 (rule-1 repository migration): FOLLOW-UP.** Not done here. Recorded in §7 with R-0 to R-6, the `UpdateAgentInput` `last_run` gap and the `findById` not-found-vs-error point; worth doing only if the receiver is kept.

No open question for SA.

---

## 12. Implementation

**Date:** 2026-12-08. **Files:** `app/api/cron/process-queue/route.ts` (modified; CRLF kept), `app/api/cron/process-queue/__tests__/route.test.ts` (new), this workplan. No other file.

### What changed in `route.ts`

| Change | Where |
|---|---|
| Header comment: wrapper applied in every environment; owner check; the `489` refusal convention with the Upstash docs section name; "needs a new review" kept | Lines 1-23 |
| `createLogger({ module: 'ProcessQueueAPI' })`; per-request child logger with `correlationId` (`x-correlation-id`, else `crypto.randomUUID()`) and `qstashMessageId`; every helper and `processAgentJob` take `log` | Module scope, `handler` |
| In-file `jobSchema` (ruling 2), `AgentJob = z.infer<…>`; the publisher-module type import removed | Module scope |
| `findOwnedAgent`: `select('*').eq('id').eq('user_id').maybeSingle()`; an error throws (→ `500`), no row → `null` (→ `489`) | New function |
| `handler`: `req.json()` failure or schema failure → `489`; ownership pre-check before any write; retry bookkeeping after it; `processAgentJob(job, agent, log)` | `handler` |
| `refuseJob()`: `489`, `Upstash-NonRetryable-Error: true`, body `{ success: false, error: 'Job refused' }` | New function |
| `500` body: `error: 'Failed to process job'`, `details` only in `development` | `handler` catch |
| `.eq('user_id', userId)` on every `agent_executions` update (`updateExecution`, used for the retry bookkeeping too) and on the `agents` run-times update (SQ-1) | `updateExecution`, `updateAgentRunTimes` |
| `export const POST = verifySignatureAppRouter(handler);` — no `NODE_ENV` branch (Option D) | Last line |
| 16 `console.*` → Pino per §5; the agent name dropped from the log; the three `any` types replaced (`unknown`, a typed run-times patch, `ExecutionOutcome`), which also cleared the file's three ESLint warnings | Throughout |

Unchanged on purpose: the archived/inactive check and its retryable `500` (ruling 4); the execution log rows' text (internal records); the success reply body (O-4); the direct database calls (SQ-2 follow-up).

### Test results

`npx jest app/api/cron/process-queue` → **24 passed / 24** (T-1 to T-8, T-10, T-11, T-11b, T-12 ×3, T-13, T-14, T-16 to T-21; T-6 ×3). The real `@upstash/qstash` 2.8.4 loads under Jest: T-10, T-11, T-11b and T-12 run against it with no mock.

### Mutation proofs

Each mutation was applied alone to a byte copy of `route.ts`; the whole route test file was run, and every failing test was recorded from Jest's JSON report. After each run the file was restored and byte-compared with the backup (`restored-cmp-ok` for all 26). The final `route.ts` is byte-identical to the backup taken before the run.

| # | Mutation | Target | Red (failing tests) |
|---|---|---|---|
| M-1 | Legacy runner gets `userId: agent.id` | T-1 | T-1 |
| M-2 | Drop the owner filter from the configuration read | T-2 | T-2 |
| M-3a | Drop `.eq('user_id', …)` from the agent lookup | T-3 | T-3, T-4 |
| M-3b | An execution write placed before the lookup | T-3 | T-3, T-4, T-5 |
| M-3c | Refusal status `500` instead of `489` | T-3 | T-3, T-4, T-6, T-18 |
| M-3d | Non-retryable header dropped | T-3 | T-3, T-6, T-18 |
| M-4 | Retry bookkeeping placed before the lookup | T-4 | T-4, T-16 |
| M-5 | A lookup database error treated as a refusal | T-5 | T-5 |
| M-6 | Schema check bypassed | T-6 | T-6 |
| M-7a | `500` body returns the error message | T-7 | T-7, T-8 |
| M-7b | `details` guard removed | T-7 | T-7 |
| M-8 | `details` guard inverted | T-8 | T-7, T-8 |
| M-10 | Today's `NODE_ENV === 'production' ? wrap : handler` restored | T-10, T-11b, T-12 | T-1, T-10, T-11b, T-12 (test, development) |
| M-11 | Wrapper wraps a stub that always answers `403` | T-11 | T-11 and every behaviour test; **T-10 stays green**, as designed |
| M-13a | Child logger removed | T-13 | T-13 |
| M-13b | Agent name added to a log line | T-13 | T-13 |
| M-13c | Parsed job added to the "Job received" line | T-13 | T-13 |
| M-14 | `console.log` added | T-14 | T-14 |
| M-16 | Retry bookkeeping never runs | T-16 | T-16 |
| M-17 | Rethrow before the failure writes | T-17 | T-17, T-19 |
| M-19 | Inactive agent refused with `489` | T-19 | T-19 |
| M-20 | `details` added to the refusal body in development | T-20 | T-20 |
| M-21a | Owner filter dropped from `updateExecution` | T-21 | T-21 |
| M-21b | Owner filter dropped from the run-times update | T-17 | T-17 |
| M-15a | `POST = handler` (wrapper removed) | T-15 | `identity-surface.guard` (`FINDING I2 … (handler) job.user_id`), `envConfigHardening.guard` |
| M-15b | Route reads `process.env.QSTASH_CURRENT_SIGNING_KEY` | T-15 | `catalogueDrift.guard` (G3-1c) |

### Verification

| Check | Result |
|---|---|
| New route tests | 24 / 24 pass |
| Guards that pin this file + the other cron suites (`identity-surface.guard`, `envConfigHardening.guard`, `catalogueDrift.guard`, `app/api/cron/__tests__/*`, the new file) | 9 suites, 624 tests, all pass |
| ESLint on both touched files | 0 errors, 0 warnings (the route had 3 `no-explicit-any` warnings before) |
| `tsc --noEmit` (`NODE_OPTIONS=--max-old-space-size=8192`) | Ran to completion, no out-of-memory crash. **0 errors in the touched files**; the repo's pre-existing total is unchanged at 1797 between a run before the test file existed and one after |
| `grep -c "console\." route.ts` | 0 |
| `npm run build` with the CI placeholder variables from `build.yml` | Exit 0: compiled successfully, page data collected, 332 static pages generated; `ƒ /api/cron/process-queue` listed. The route module loads with the placeholder keys, exactly as in CI |

### Deviations

- **Mutation parsing:** the first mutation run proved every mutation red by exit code, but its console parser missed the test names (Jest prints a different failure glyph on Windows). It was rerun with Jest's JSON report; the table above is from the rerun.
- **T-11b added** (a request signed with another key never reaches the handler). It is not in the SA list, but it exercises O-2 against the real library. It accepts both a non-200 reply and a throw, because the library throws.
- **Agent-name log line:** besides the `log.info` that is dropped per §5, the execution **log row** ("Executing agent: …") still stores the name, as today. That row is an internal record, not a log line.

### Post-review changes (2026-12-08)

After SA code approval and the QA report (PASS WITH NOTES), the two QA test gaps were closed. **Only the test file and this workplan changed; `route.ts` is byte-identical to the reviewed version** (`cmp` against the pre-change backup).

| Gap | New test | What it asserts |
|---|---|---|
| G-1 (Medium) | **T-13b** a schema-failing body with sentinels (one in an enum field) is refused, and no log line carries them | `execution_type: 'SENTINEL-ENUM'` plus the usual prompt and input sentinels → `489` + non-retryable header, no database call, an `invalid_body` warn was logged on the request's child logger, and no logger call's arguments contain any sentinel. Zod echoes a rejected enum value in its issues, so this pins both the raw body and the issue list (RC-5) |
| G-2 (Low) | **T-21b** when the runner throws, every execution update (the failed one included) is scoped to the owner | The execution row belongs to another user and the runner throws → `500`; a `failed` update was made; **every** `agent_executions` update is filtered by id **and** owner and matches 0 rows |

QA's three survivors, rerun against the new tests (byte backup → mutate → run the route test file → restore → `cmp`, all `restored-cmp-ok`):

| # | Mutation | Red (failing tests) |
|---|---|---|
| QM-2 | The `failed` update on the failure path replaced by an update filtered by id only (the other execution updates untouched) | T-21b |
| QM-4a | Raw body added to the schema-refusal log line | T-13b |
| QM-4b | Zod issue list added to the schema-refusal log line | T-13b |

Rerun after the change: the route test file **26 / 26**; the route suite plus the three guards (`identity-surface.guard`, `envConfigHardening.guard`, `catalogueDrift.guard`) all green (4 suites, 289 tests); ESLint on the test file 0 errors, 0 warnings. The other Low notes (NaN retry count, no AgentKit-throw route test, the duplicate error log, the uncapped correlation id) are left as recorded.

---

## SA Review Notes

**Reviewed by SA — 2026-12-07** (against `main` 65734ab1)
**Status:** ✅ Approved with changes. Implementation may start once RC-1 to RC-7 are folded into this plan. The two scope questions (SQ-1, SQ-2) go to the user. T-1d stays conditional on SQ-1, and T-5 stays out unless the user says otherwise.

### Claims checked

| Claim | Verdict | Evidence |
|---|---|---|
| `verifySignatureAppRouter` reads both keys when it is called and throws if either is missing; it answers `403` with no `Upstash-Signature` header | ✅ True | Installed `@upstash/qstash` 2.8.4, `nextjs.js`: the key checks are at the top of `verifySignatureAppRouter`, and the `403` comes before any verification |
| A bad signature answers `500`, not `403` (O-2) | ✅ True | `Receiver.verify` throws `SignatureError` and never returns `false`, and the wrapper does not catch it |
| The wrapper does not compare `sub` (O-3) | ✅ True | The wrapper calls `receiver.verify` without `url` |
| G3-1c fails if the route reads `QSTASH_*` from `process.env` | ✅ True | Both signing keys carry `consumedBy: { by: 'sdk' }` in `lib/admin/environment/catalogue.ts`. The drift guard scans `app/`, `lib/`, `components/` and `hooks/`, and skips `__tests__`. Its `staleMarkers` rule fails on any entry that has a marker and a reader. Passing the keys through the wrapper's `config` argument is also a read. Test files may set the keys |
| `489` + `Upstash-NonRetryable-Error: true` stops retries and sends the message to the DLQ; any other non-2xx is retried | ✅ True per the Upstash docs (QStash › Features › Retry › "Non-Retryable Error", read 2026-12-07) | The installed SDK 2.8.4 does not mention the header or `489`. This is behaviour of the QStash service, not of the SDK, so the SDK version does not affect it. It **cannot be probed live** while nothing publishes to the receiver. The evidence is the documentation only |
| §7 repository facts (R-1 `updateLogs` is user-scoped; R-4 `UpdateAgentInput` has `next_run` but not `last_run`; R-5 `findById` uses `.single()` and excludes `deleted`) | ✅ True | `lib/repositories/ExecutionRepository.ts`, `AgentRepository.ts`, `types.ts` |
| §8 O-1: `run-agent` still calls `addManualExecution` when QStash is configured | ❌ **Not true on 65734ab1**. See ruling 9 |

### Rulings

1. **Q-1 (owner filter on the other writes): this is a scope question for the user (SQ-1). SA recommends yes.** The `tenant-isolation-guard` checklist asks for "every caller-supplied id checked" and for a queue runner that "scopes each effect to the row's `user_id`". After item 1, `agent_id` is proven to belong to the job's owner, but `execution_id` is not. The `agents` run-times filter is defence in depth. The `agent_executions` filter is the one that matters. **Do not add an execution-row existence pre-check** in place of the filter. `addScheduledExecution` fixes one `execution_id` into a schedule's body and reuses it on every tick, and no execution row is guaranteed to exist for it. A pre-check would refuse legitimate jobs. A scoped update that matches no row is the correct behaviour. If the user approves, the filter goes on **every** `updateExecution` call, including the retry bookkeeping.
2. **Q-2 (Zod): define the schema in this file and validate the whole body, not only the ids.** CLAUDE.md rule 2 covers the whole input. The `new-api-route` template defines its schema in the route file, so `lib/validation/` is not needed, and the change stays in one file. Shape:
   - `agent_id`, `user_id`, `execution_id`: `z.string().uuid()`. The only sender is our own publisher, which always sends UUIDs (`uuidv4()` or an `agent_executions` row id). The `run-agent-schema` reason for plain strings (callers that work today must not start getting a 400) does not apply here. Without `.uuid()`, a malformed id reaches Postgres as a type error, which is a deterministic failure but would be classed as retryable.
   - `execution_type`: `z.enum(['manual', 'scheduled'])`.
   - `use_agentkit`: optional boolean. `cron_expression`, `timezone`, `override_user_prompt`: optional strings. `input_variables`: optional `z.record(z.unknown())`.
   - Unknown keys are stripped (the `z.object` default; no `.passthrough()`).
   - A `req.json()` failure and a schema failure both answer `489` with the generic refusal body. Neither one reads the database.
   - The handler uses the parsed value, never the raw body. Keep `import type { AgentJobData }` only if a type-level assignability check uses it. Otherwise use `z.infer`.
3. **Q-3 (write nothing on refusal): agreed.** A refusal (malformed job, or no agent for this owner) writes nothing: no execution update, no log row, no `agents` update, no RPC call. The message stays visible in the DLQ.
4. **Q-4 (inactive or archived agent): agreed, keep today's behaviour** (retryable `500`, with the failure writes). Changing it is outside the approved items. After item 1, the agent on this path is proven to belong to the job's owner, so its failure writes are on the owner's own rows.
5. **Q-5 (rule-1 repository migration): this is a scope question for the user (SQ-2). SA recommends a follow-up, not now.** Moving it in would widen the change. It needs a type change in `lib/repositories/types.ts` (R-4) and a not-found vs error split for `findById` (R-5). The receiver's future is also an open decision, so the migration is only worth doing if the receiver is kept. §7 is a correct inventory for that follow-up.
6. **Q-6 (item 3): Option D, wrap unconditionally. Option A is not approved.** Both options fail closed. D wins on proportionality and on CLAUDE.md rule 7:
   - D is one line. It removes the `NODE_ENV` branch that was the cause of the gap.
   - D adds no new export pattern. A's "fallback handler when the library throws" would be the first of its kind, and it keys off any throw, which the plan already lists as a weakness.
   - D behaves exactly as today in production and CI, where `build.yml` sets placeholder keys.
   - Without keys, `next dev` fails only when this one route is requested. The module error names the missing variable, which is clearer to a developer than a `503`.
   - The Developer's G3-1c reading is correct, and D does not read `QSTASH_*` in the route.
   - The `503` question does not arise under D.
   - The header comment (lines 4-11) must say the wrapper is applied in every environment, and must keep the "needs a new review" sentence.
7. **Q-7 (`489` + `Upstash-NonRetryable-Error: true`): confirmed against the Upstash docs. The installed SDK has no bearing on it** (see Claims checked). The reasoning in §2 is sound. Any other `4xx` would be retried, and a `2xx` would record a refusal as a success. `489` is inside the `Response` status range (200-599). The test asserts the exact status and header value. Under rule 7 this is a **new response convention**. SA approves it for QStash receivers only, because it is the mechanism the service documents. Record it in the header comment with the docs section name.
8. **Ordering and retry bookkeeping: correct.** These are the genuine failure paths after the move:
   - **A lookup database error** answers `500` before any write. QStash retries it, and `Upstash-Retried` still carries the count, so the next attempt records `retry_count` itself. If every attempt fails this way, the execution row stays in its earlier state and is not marked `failed`. While the database is unreachable, those writes would fail anyway, so this is acceptable.
   - **A runner failure after the lookup** keeps all of today's bookkeeping: the failed status, the log row, the run times and the stats call. The tests must pin this (RC-4).
   - The `Agent not found` throw inside `processAgentJob` goes away, because `processAgentJob` now receives the agent.
9. **§8 O-1 is wrong at code level and must be corrected (RC-3).** On 65734ab1, `app/api/run-agent/route.ts` contains the `addManualExecution` call inside `if (use_queue)`, but that branch is unreachable:
   - `shouldExecute` starts `true`.
   - A pilot run sets `executionResult` (`Promise<WorkflowExecutionResult>`, which is never null).
   - A pilot error returns `500`, except "pilot disabled", which falls through to AgentKit.
   - AgentKit sets `executionResult` (`Promise<AgentKitExecutionResult>`, which is never null), or returns `500`.
   - The `if (executionResult)` block then returns, or its `catch` rethrows.

   So no request reaches the queue branch. The route's own test file says the same (SA ruling D-6). `app/api/run-scheduled-agents/route.ts` no longer sends to QStash either; it delegates to `lib/execution/scheduledAgentRunner`. The only remaining in-repo callers of the publisher are manual scripts under `scripts/`. Any message the receiver gets can come only from schedules that already exist on the QStash side. Whether any exist is a configuration fact, not a code fact. This feeds the removal decision. It does not change this plan.
10. **Pino mapping: approved, with RC-5.** No job body, prompt, input value, agent name or run result is logged. Ids, counts, durations, flags and statuses only. Every request carries the correlationId and the QStash message id on a child logger, which is passed to the helpers. `{ err }` is the standard error shape. The thrown error's message is expected in logs; that is the CLAUDE.md standard.
11. **New patterns (rule 7):** the only new one is the `489` convention (ruling 7). The Zod schema in the file and the child logger with a correlationId follow existing practice. Choosing D avoids A's fallback-export pattern.
12. **Skills:** `tenant-isolation-guard` applies, and its Step 2 and Step 7 shape is followed: an ownership pre-check that fails closed on `!data` before any effect, tested with "foreign id refused, no write". The `new-api-route` template applies only to the Zod and logging parts; the route is a machine receiver and has no session. `durable-queue-drain` does not apply, because QStash delivers one message per request and nothing here claims rows. `bos-llm-call-standards` and `business-os-entitlements` do not apply. No environment change is involved.

### Required changes

- **RC-1 (item 3):** rewrite §4 to record Option D as the choice, with A and B as rejected alternatives and the reasons from ruling 6. Update §1 and §6 to match: the file list is unchanged and `build.yml` is unchanged. In §9, drop T-9 (the `503`). Restate T-12 as "keys unset → importing the route throws, under `NODE_ENV` test, development **and** production". Its mutation is "restore the `NODE_ENV` ternary"; then the test and development cases import cleanly and go red. Keep T-10 and T-11. If the real library cannot load under Jest (it pulls in `jose` and `crypto-js`), report that in the hand-off. Do not weaken the test into a mock.
- **RC-2 (Q-2):** write the schema shape from ruling 2 into §2 and T-1b. Malformed JSON answers `489` as well.
- **RC-3 (O-1):** replace O-1 with the finding from ruling 9, in neutral wording.
- **RC-4 (tests):** add these to §9:
  - **T-16, legitimate retry after the move:** an owned agent with `upstash-retried: 1` gets `retry_count` written once, then the runner runs. This is the positive control for T-4.
  - **T-17, a genuine failure keeps its bookkeeping:** the runner throws, and the reply is `500`. The execution is marked `failed`, one error log row is written, the `agents` run-times update runs, and the stats RPC is called with `success: false`. Mutation: return before the failure writes.
  - **T-18, malformed JSON:** answers `489` with no database call.
  - **T-19, inactive agent:** still answers `500` with today's writes. This pins Q-4.
  - **T-20, refusal body:** the `489` body has no `details` key even under `NODE_ENV=development`.
  - **T-21, only if SQ-1 is approved:** the fixture execution belongs to another user, so the fake updates no `agent_executions` row. Mutation: drop the new `.eq('user_id', …)`.
  - **T-13:** keep the log-content sentinels (prompt, input, agent name, run result) apart from T-7's `SENTINEL-DETAIL`. That one is expected inside `err` and is not a leak.
  - **T-14:** the comment-stripping scan must handle CRLF, because the file is CRLF in the working tree.
- **RC-5 (logging):** the `489` refusal and the `500` both log with the request's child logger. The refusal log carries ids only. Neither log line includes the parsed body or the Zod issue list, because Zod issues echo received values.
- **RC-6 (rule 7):** in the header comment and in §2, record `489` + `Upstash-NonRetryable-Error: true` as the SA-approved refusal convention for QStash receivers, with the docs section name.
- **RC-7 (§8 additions, observations only, nothing acted on):**
  - **O-6:** `scripts/test-qstash-local.ts` posts unsigned requests to the local route. After item 3 it gets a `403` (keys set) or a module error (keys unset). This is a direct consequence of the approved item 3. Retiring or adapting the script belongs with the receiver-removal decision.
  - **O-7:** the in-file lookup does not exclude `status = 'deleted'`, unlike `AgentRepository.findById`. The rule-1 follow-up (R-5) brings that exclusion with it.

### Scope questions for the user (not folded in)

- **SQ-1 (Q-1):** add `.eq('user_id', user_id)` to every `agent_executions` update and to the `agents` run-times update in this file? **SA recommends yes.** It is the same class of change as item 1, two filters in the same file plus one test, and it is what the `tenant-isolation-guard` checklist expects of a queue runner.
- **SQ-2 (Q-5):** move the file's direct database calls to repositories (rule 1) in this change? **SA recommends no, as a follow-up.** It needs a second file and a repository change, and it is only worth doing if the receiver is kept.

### Approval

[x] Workplan approved with changes. Proceed once RC-1 to RC-7 are folded in. T-1d waits for SQ-1. T-5 waits for SQ-2.

---

### SA Code Review

**Code Review by SA — 2026-12-08** (uncommitted working tree on `fix/process-queue-hardening`, off 65734ab1)
**Status:** ✅ Code Approved. No blocking items.

**Re-run by SA (read-only):** the route test file plus `identity-surface.guard`, `envConfigHardening.guard` and `catalogueDrift.guard`: 4 suites, 287 tests, all pass. ESLint on `app/api/cron/process-queue`: clean. No mutation was re-run (QA is testing in parallel); the §12 table is accepted on the Dev's record.

#### Required changes from the workplan review

| Item | Verdict | Evidence |
|---|---|---|
| RC-1 Option D | ✅ Done | `export const POST = verifySignatureAppRouter(handler);`, no `NODE_ENV` branch. §4 records D, with A and B rejected. T-9 dropped; T-12 covers test, development and production, against the real library |
| RC-2 full-body schema | ✅ Done | `jobSchema` matches ruling 2 field by field. No `.passthrough()`; the handler reads `parsed.data` only. Malformed JSON and a schema failure both go to `refuseJob()` before any database call (T-6, T-18) |
| RC-3 O-1 | ✅ Done | Neutral wording, matches ruling 9 |
| RC-4 tests | ✅ Done | T-16 to T-21 are present. The T-13 sentinels are kept apart from `DETAIL-MARKER-500`, and the T-14 scan splits on `\r?\n` |
| RC-5 logging | ✅ Done | Both refusal log lines carry the fixed `reason` code and, for `agent_not_found`, ids only. No body and no Zod issues. The 500 path logs through the child logger with `{ err }` |
| RC-6 489 convention | ✅ Done | Recorded in the header comment with the docs section name, and in §2 |
| RC-7 O-6, O-7 | ✅ Done | §8 |

#### Points checked

| Check | Verdict |
|---|---|
| **Order** | ✅ JSON, then Zod, then `findOwnedAgent`, then retry bookkeeping, then `processAgentJob`. Nothing is written before the ownership pre-check. `refuseJob()` is the only place that sets the 489 status and the non-retryable header, and it is called only on the three refusal paths |
| **A lookup database error** | ✅ `maybeSingle()` error leads to a throw, then the handler's catch, then a `500` without the header (T-5) |
| **An inactive or archived agent** | ✅ Still throws inside `processAgentJob`, makes the failure writes, and answers `500` (T-19) |
| **Retry bookkeeping** | ✅ Correct for genuine failures. A legitimate retry writes `retry_count` once (T-16). A runner failure keeps the failed status, the error log row, the run-times update and the stats RPC with `success: false` (T-17). After a lookup error, the next attempt records the count itself (ruling 8) |
| **SQ-1 filters** | ✅ `updateExecution` is used for all five execution writes: running, 25, 75, completed or failed, and the retry write. It carries `.eq('id').eq('user_id')`, and so does `updateAgentRunTimes`. Both run on the success and failure paths (T-17, T-21) |
| **Zero-row update** | ✅ No change in behaviour. None of the in-file updates chains `.select()` or `.single()`, so PostgREST answers `error: null` with zero rows affected. That logs nothing and throws nothing. The fake mirrors this (`then` resolves `{ error: null }` and records `matched`). The `.single()` caveat on `ExecutionRepository.updateLogs` applies only to the SQ-2 follow-up, as §7 R-1 says |
| **Pino** | ✅ Module logger, then a per-request `child({ correlationId, qstashMessageId })`, passed into every helper. Context comes first, and errors are always `{ err }`. No body, prompt, input value, agent name, Zod issue or run result is logged. `userId` appears once, as an id. `console.*` count is 0 (T-14) |
| **Header comment** | ✅ Accurate. The wrapper is applied in every environment, a missing key throws at load, and CI sets placeholder keys. It describes the owner check before writes, records the 489 convention with the docs section, and keeps "Changing how identity is derived here needs a new review" |
| **Tests are real** | ✅ The Supabase fake filters reads and updates on every `.eq()`. That is what turns the "drop the owner filter" mutations red. T-10, T-11, T-11b and T-12 call `jest.requireActual` on `@upstash/qstash/nextjs`. T-11 signs a real HS256 token, and T-11b signs with a wrong key |
| **New `any`** | ✅ None. The three earlier `any`s are now `unknown`, a typed patch and `ExecutionOutcome`. The test file uses `unknown` throughout. Its one `eslint-disable` (`no-require-imports` for the isolated re-import) is commented by its context |
| **CLAUDE.md** | ✅ Rule 2 (Zod on the whole input), rule 3 (Pino plus correlationId), rule 4 (owner filter on the lookup and every update), rule 6 (no implicit `any`) and the error format (development-only `details`) are all met. Rule 1 is the recorded SQ-2 follow-up, and the client comment says so. Rule 7: the 489 convention is the one approved new pattern. No guard file was touched; the three that pin this file stay green |
| **Public-repo wording** | ✅ Hardening language only. No "any caller" or "exploitable" phrasing, no private file names, no local paths, no project refs, no billing wording |

#### Code Review Comments

None blocking.

#### Optimisation Suggestions (non-blocking)

1. `route.ts`, the `processAgentJob` catch and the handler catch: a runner failure is logged twice with the same `err` ("Job failed", then "Job processing error"). The original code had the same doubling. One line could go, but leaving it is fine. — Low
2. `calculateNextRun`: the `cron-parser` error message can quote part of the expression. That is a schedule setting, not free text, so it is acceptable under ruling 10. Noted only, since §5 says "the expression itself is not logged". — Low
3. `x-correlation-id` is taken from the request unbounded. This matches the existing admin routes, and Pino escapes it. A length cap belongs to a repo-wide change, not this one. — Low
4. **O-8 (observation, for the receiver-removal decision):** the strict schema (ruling 2) now refuses an older QStash schedule body with `null` in an optional field or a non-UUID id. Such a message goes to the DLQ instead of running. This fails closed and stays visible. The repo has no live publisher (O-1), so the bodies of any schedules already on the QStash side are a configuration fact. Whoever takes the removal decision should read the DLQ after deploy, or the existing schedule bodies. — Low
5. The callee `lib/utils/runAgentWithContext.ts` still logs the agent name via `console.*`. It is not part of this diff, so the touched-file rule does not apply. T-13's guarantee covers this route's own log lines only. — Low
6. The workplan header still reads "Code Complete — awaiting SA code review"; TL updates it on hand-off to QA.

### Code Approved for QA: Yes

---

## QA Testing Report

**QA — 2026-12-08** (uncommitted working tree on `fix/process-queue-hardening`)
**Test mode:** full
**Strategy used:** A + B (Jest route test with the in-memory Supabase fake and the real QStash library), plus QA's own mutations and a temporary edge-case probe file (removed after the run). No browser check: the route has no UI.
**Focus:** api, security
**Skipped:** base-commit comparison. Every suite run passes on the branch, so a failure-set diff against the base adds nothing; this was the option chosen.
**Input source:** TL prompt (items 1–7 of the QA brief) + workplan §2, §4, §9, §12 and the SA notes

### Test Coverage

| Acceptance criterion | Tested? | Result | Notes |
|---|---|---|---|
| Item 1: agent looked up by id **and** owner, before any write; refusal writes nothing | ✅ | Pass | T-3, T-4 green; QA mutation QM-1 (owner filter dropped from the lookup) red on T-3, T-4; QM-13 (a retry row written before the lookup) red on T-4; probe E-4 (`Upstash-Retried` 1, 3, 10, non-owned agent): `489`, header `true`, 0 writes, 1 read |
| Item 1: refusal is `489` + `Upstash-NonRetryable-Error: true`, generic body | ✅ | Pass | QM-3 (`403`) red on T-3, T-4, T-6 ×3, T-18; QM-11 (header `false`) red on T-3, T-6 ×3, T-18 |
| Item 1: a lookup database error stays retryable (`500`) | ✅ | Pass | T-5 |
| Item 2: generic `500` body, `details` in development only | ✅ | Pass | T-7, T-8; QM-6 (`details` whenever not production) red on T-7; probe E-5 with `NODE_ENV=production`: body exactly `{ success: false, error: 'Failed to process job' }` |
| Item 3: signature verified in every environment | ✅ | Pass | T-10, T-11, T-11b, T-12 against the real library; QM-5 (the old `NODE_ENV === 'production'` conditional wrap) red on T-1, T-10, T-11b, T-12 (test), T-12 (development) |
| Item 4: Pino, correlationId, no user-written content in logs | ✅ | Pass, with a test gap | Code inspected line by line (below); `grep -c "console\."` = 0; QM-4c (job on "Job received"), QM-7 (job on the 500 log line), QM-9 (caller correlationId ignored) red on T-13. **Gap G-1:** the schema-refusal log line is not pinned (QM-4a, QM-4b survive) |
| SQ-1: owner filter on every `agent_executions` update and on the run-times update | ✅ | Pass, with a test gap | Code inspected: one helper, `updateExecution`, carries `.eq('id').eq('user_id')` for all execution writes; QM-8 (filter dropped on the retry write only) red on T-21. **Gap G-2:** the failure-path execution update is not pinned (QM-2 survives) |
| Zod on the whole body (ruling 2) | ✅ | Pass | T-6, T-18 and probes E-1 to E-3 (below) |
| Guards pinning this file stay green | ✅ | Pass | See outputs |
| No regression in the cron suites | ✅ | Pass | All 9 suites green on the branch |

### Edge cases (probe results, current code)

| # | Input | Result |
|---|---|---|
| E-1 | Valid job plus an unknown key | `200`; the key is stripped: it reaches neither the runner nor any log line |
| E-2 | Non-UUID `user_id`; non-UUID `execution_id`; numeric `agent_id`; `input_variables` as an array; `use_agentkit` as a string | Each `489` + header `true`, body `{ success: false, error: 'Job refused' }`, no database call |
| E-3 | Empty body; `{}`; `null`; `[job]` (valid JSON, an array); `[]`; `"x"` | Each `489` + header `true`, generic body, no database call (an empty body fails `req.json()`, the rest fail the schema) |
| E-4 | Retried job (`Upstash-Retried` 1, 3, 10) for an agent the user does not own | `489` + header, zero writes, runner not called |
| E-5 | AgentKit runner throws (retry 1, with a cron expression, production) | `500`, no non-retryable header, generic body; exactly one `failed` execution update filtered by id and owner; run-times update filtered by id and owner; stats RPC with `success: false`; no log sentinel in any log call |
| E-6 | Schema-failing body carrying sentinels | Only `{ event, reason: 'invalid_body' }` is logged |
| E-7 | Runner failure, execution row owned by another user | Every execution update (the `failed` one included) is filtered by id and owner and matches 0 rows |
| E-8 | `Upstash-Retried: abc` | `200`; treated as not a retry; `retryCount` is `NaN` in the "Job received" line (serialised as `null`) |
| E-9 | Owned agent with `status = 'deleted'` | Runs (`200`); this is the known O-7 |

### Logger calls inspected (item 7)

All 20 `log.*` calls in `route.ts`, plus the `child` bindings, carry ids, counts, durations, flags, statuses, fixed reason codes and `{ err }` only. No job body, prompt, input value, agent name, Zod issue or run result is logged. One qualification, already raised by SA (suggestion 2): the `cron-parser` error in `calculateNextRun` quotes the invalid token (checked: the message is `Invalid characters, got value: <token>`), so §5's "the expression itself is not logged" is not strictly true. It is a schedule setting, not free text. Low, accepted under ruling 10.

### QA mutations

Each mutation was applied alone to a byte copy of `route.ts` (exact search text found exactly once, CRLF-aware, written through a temp file + rename). The whole route test file was run with Jest's JSON report. Then the file was restored from the backup and byte-compared (`cmp`). All 16 restores matched; the final `route.ts` matches the pre-QA backup.

| # | Mutation | Red (failing tests) |
|---|---|---|
| QM-1 | Owner filter dropped from the agent lookup | T-3, T-4 |
| QM-2 | Owner filter dropped from the execution update on the failure path only (`status: 'failed'`) | **none: survives** (G-2) |
| QM-3 | Refusal answers `403` | T-3, T-4, T-6 ×3, T-18 |
| QM-4a | Raw body added to the schema-refusal log line | **none: survives** (G-1) |
| QM-4b | Zod issue list added to the schema-refusal log line | **none: survives** (G-1) |
| QM-4c | Parsed job added to the "Job received" line | T-13 |
| QM-5 | Old `NODE_ENV === 'production'` conditional wrap restored | T-1, T-10, T-11b, T-12 (test), T-12 (development) |
| QM-6 | `details` returned whenever `NODE_ENV !== 'production'` | T-7 |
| QM-7 | Job added to the 500-path log line | T-13 |
| QM-8 | Owner filter dropped from the retry-bookkeeping update only | T-21 |
| QM-9 | Caller `x-correlation-id` ignored | T-13 |
| QM-10 | Retry count read from the wrong header | T-16 |
| QM-11 | Non-retryable header value `false` | T-3, T-6 ×3, T-18 |
| QM-12 | AgentKit runner given the agent id as the user | T-2 |
| QM-13 | A retry log row written before the ownership lookup | T-4 |
| QM-X | Schema `.passthrough()` (informational, expected to survive) | none: an equivalent mutant, because the handler forwards no raw key |

The three survivors were rerun against the temporary probe file: QM-2 is red on E-5 and E-7; QM-4a is red on E-6 and E-6b (an `execution_type` carrying a sentinel); QM-4b is red on E-6b. So each gap closes with one small test.

### Issues Found

#### Bugs (must fix before commit)

None.

#### Test gaps (should fix; the code itself is correct)

1. **G-1 The schema-refusal log line is not pinned (RC-5).** — File: `app/api/cron/process-queue/__tests__/route.test.ts` — Severity: Medium
   - T-13 sends a success, an `agent_not_found` refusal, a failure and an AgentKit run, but no schema-failing body. Adding the raw body (QM-4a) or the Zod issue list (QM-4b) to the `invalid_body` warn keeps the suite green. RC-5 names both explicitly.
   - Suggested: a fifth T-13 request whose body fails the schema and carries sentinels, including one in an enum field (`execution_type: 'SENTINEL-PROMPT'`), because Zod echoes a rejected enum value in its issue list but not a rejected UUID.
2. **G-2 The failure-path execution update is not pinned for the owner filter (SQ-1).** — File: same — Severity: Low
   - T-21 runs the retry and success path only; T-17 checks that a `failed` update happens, not its filters. A mutation that drops the owner filter from the `failed` update alone (QM-2) keeps the suite green. Today the filter lives in one helper, so this protects against a future refactor rather than a present defect. The SA review's "both run on the success and failure paths (T-17, T-21)" is true of the run-times update, not of the execution updates.
   - Suggested: a T-21 variant with a runner throw that asserts every execution update (the `failed` one included) is filtered by id and owner and matches 0 rows.

#### Performance Issues (should fix)

None.

#### Edge Cases (nice to fix)

1. **E-8** A non-numeric `Upstash-Retried` header logs `retryCount: NaN` (serialised as `null`). Harmless: it is treated as not a retry. — Low
2. **AgentKit runner throw** has no route test (probe E-5 shows correct behaviour). Optional; G-2's suggested test could use the AgentKit runner to cover both. — Low
3. `cron-parser` error text quotes the invalid token (see "Logger calls inspected"). — Low, accepted

### Test Outputs / Logs

```text
npx jest app/api/cron/process-queue app/api/cron/__tests__ \
  lib/security/__tests__/identity-surface.guard.test.ts \
  lib/__tests__/envConfigHardening.guard.test.ts \
  lib/admin/environment/__tests__/catalogueDrift.guard.test.ts
PASS app/api/cron/process-queue/__tests__/route.test.ts
PASS app/api/cron/__tests__/drainLeaseInvariant.guard.test.ts
PASS app/api/cron/__tests__/freeTierExpiration.rd9.guard.test.ts
PASS app/api/cron/__tests__/cronAuth.failClosed.test.ts
PASS lib/admin/environment/__tests__/catalogueDrift.guard.test.ts
PASS lib/__tests__/envConfigHardening.guard.test.ts
PASS app/api/cron/__tests__/qa-slice5-pr2.baseCompare.test.ts
PASS lib/security/__tests__/identity-surface.guard.test.ts
PASS app/api/cron/__tests__/runRecord.adoption.test.ts
Test Suites: 9 passed, 9 total
Tests:       624 passed, 624 total

npm run test:security-guards
security-guards: expected 4 suites, 4 ran.
security-guards: OK. All 4 suites ran, 120 tests passed.

Edge-case probe file (temporary, removed): Tests: 20 passed, 20 total
Jest gate config (--listTests): collects app/api/cron/process-queue/__tests__/route.test.ts
ESLint on both touched files: exit 0, no output
```

| Check | Result |
|---|---|
| `route.ts` line endings in the working tree | CRLF: 547 CR for 547 LF; git records the index side as LF |
| `git diff --stat` (normalised) | 1 file, 217 insertions, 110 deletions: not a whole-file rewrite |
| `grep -c "console\." route.ts` | 0 |
| Files mutated by QA | `route.ts` only (16 + 3 mutation runs), each restored and byte-compared; the probe test file was created and deleted; the route test file was never edited |

### Final Status

- [x] All acceptance criteria pass; no bugs. **Verdict: PASS WITH NOTES.** G-1 (Medium) and G-2 (Low) are test-only gaps worth closing before commit; neither blocks it
- [ ] Issues found — Dev must address before commit

---

## Commit Info

*(RM populates this section.)*

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-07 | Created | Workplan for the queue receiver hardening: owner-scoped lookup, generic error body, signature check outside production, Pino conversion; rule-1 calls listed, not migrated |
| 2026-12-07 | SA workplan review | Approved with changes: Option D for item 3, the full-body Zod schema in this file, and `489` approved as the QStash refusal convention. O-1 corrected (the `run-agent` queue branch is unreachable). Tests T-16 to T-21 added. RC-1 to RC-7 are required. SQ-1 (owner filter on the other writes; SA: yes) and SQ-2 (rule-1 migration; SA: follow-up) go to the user |
| 2026-12-08 | RC-1 to RC-7 applied; implemented | Option D (wrapper in every environment), full-body Zod schema with `489` on a parse failure, owner-scoped lookup before any write, generic `500` body, Pino with correlationId; SQ-1 (owner filter on every execution and run-times update) applied, SQ-2 recorded as a follow-up; O-1 corrected, O-6/O-7 added; tests T-1 to T-21 (T-9 dropped, T-11b added) with 26 mutation proofs; verification in §12 |
| 2026-12-08 | SA code review | Code approved for QA, no blocking items. RC-1 to RC-7 confirmed. Order checked: parse, then ownership, then writes; 489 plus the non-retryable header on refusals only; a lookup error or an inactive agent stays a 500. SQ-1 filters are on every update, and a zero-row update is a non-event. Pino and tests confirmed. Five non-blocking notes, including O-8 (strict schema and older schedule bodies) for the receiver-removal decision |
| 2026-12-08 | QA testing report | PASS WITH NOTES. 9 suites / 624 tests and the 4 security-guard suites green; 16 QA mutations, 12 red, 3 survivors forming 2 test gaps (G-1 schema-refusal log line not pinned, Medium; G-2 failure-path execution update filter not pinned, Low), 1 equivalent mutant; edge cases E-1 to E-9 probed; CRLF and diff size confirmed; no bugs |
| 2026-12-08 | Post-review: QA gaps G-1 and G-2 closed | Test file and workplan only; route.ts unchanged. T-13b (schema-refusal log line carries no sentinel, enum field included) and T-21b (failure-path execution updates filtered by id and owner, 0 rows matched) added; QA survivors QM-2, QM-4a, QM-4b now red. Route tests 26/26; route suite + 3 guards: 4 suites, 289 tests green; ESLint clean. §5 cron-parser wording corrected; status set to awaiting the user diff approval |
